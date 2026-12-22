import { languageOwnership } from './language-ownership.js';
// Rules: docs/subsystems/rules-catalog.md. Read it before changing this file, and update it with any behavior change.
import type {
	Diagnostic,
	DiagnosticFix,
	ParsedDocument,
	PerformerRecord,
	TextEdit,
	TextRange,
	RuleContext
} from '#lib/core/types.js';
import { HarperInitializationCanceled } from './harper-cancellation.js';
import { resolveLanguageTag } from '#lib/languages/registry.js';
import { decadeApostropheTokenPattern } from './catalog/numbers-decade-apostrophe.js';
import { standardizedSpellings } from './data/spelling.js';
import { musixmatchStandardizedForms } from './musixmatch.js';
import { sortDiagnostics } from './results.js';
export { mergeHarperDiagnostics } from './results.js';

const harperSourceId = 'T-HARPER';
const maximumFixes = 3;

/**
 * Every rule ID a Harper finding can arrive under. These are the one set of
 * rules in the shipped rule set with no catalog entry and no reference page
 * (Harper's suggestions cite Harper), so the rule-set manifest is checked against
 * the registry plus exactly these, and `ruleIdFor` may return nothing else.
 *
 * They are declared in `harper-ids.ts` and re-exported here, so that a module
 * that only needs to *recognise* one, as the panel's sort does, can ask without
 * importing this file's WASM bridge. Every existing importer still reads them
 * from here.
 */
export { harperRuleIds, isHarperRuleId, type HarperRuleId } from './harper-ids.js';

import type { HarperRuleId } from './harper-ids.js';

interface HarperSpan {
	start: number;
	end: number;
	free?: () => void;
}

interface HarperSuggestion {
	get_replacement_text(): string;
	kind(): number;
	free?: () => void;
}

interface HarperLint {
	lint_kind(): string;
	lint_kind_pretty(): string;
	message(): string;
	span(): HarperSpan;
	suggestions(): HarperSuggestion[];
	free?: () => void;
}

interface HarperEngine {
	lint(text: string, options: { language: 'plaintext'; dedup: boolean }): Promise<HarperLint[]>;
	setLintConfig(config: Record<string, boolean>): Promise<void>;
	clearWords(): Promise<void>;
	importWords(words: string[]): Promise<void>;
	dispose(): Promise<void>;
}

interface HarperDiagnosticRequest {
	text: string;
	document: ParsedDocument;
	profile?: RuleContext['profile'];
	language: string;
	languageRanges?: RuleContext['languageRanges'];
	performers: readonly PerformerRecord[];
	revision: number;
}

export interface HarperDiagnosticProvider {
	lint(request: HarperDiagnosticRequest): Promise<Diagnostic[]>;
	dispose(): Promise<void>;
}

type HarperEngineFactory = (signal: AbortSignal) => Promise<HarperEngine | undefined>;

/**
 * Harper lints switched off because what they advise is what the reviewed
 * Genius guidance refuses. This is a curated refusal, not a tuning: every
 * entry names a rule whose *purpose* contradicts transcription policy, and a
 * rule that merely misfires sometimes stays on behind the preview tier and
 * the card's own review-in-context explanation.
 *
 * - `AvoidCurses` censors. Its leading suggestions for an uncensored vocal
 *   are `****` and euphemisms, and lyrics are transcribed exactly as
 *   performed, censored only where the recording itself censors.
 * - The expanders rewrite informal register into prose. The catalog owns
 *   that decision per token: `spelling.texting-shorthand` expands only what
 *   nobody sings the letters of, and `spelling.standardized` answers `cuz`
 *   and `tho` behind reviewed gates. Harper's blanket family therefore
 *   either duplicates a native rule, which already wins the shared range,
 *   or contradicts a reviewed refusal: `OMG` stays as sung, and a `cuz` that
 *   means cousin is not `because`.
 * - `CauseItIsBecause` fires on the *preferred* form. `'Cause it is` reaches
 *   Harper with its elision apostrophe tokenized away as punctuation and
 *   comes back `Prefer because it is`, a finding on the exact spelling the
 *   reviewed data standardizes toward.
 * - `FootInchMinuteSecondSymbols` wants Unicode primes in `5'2"`. Lyric
 *   typography belongs to the quotes rules, and Genius lyrics are plain
 *   text. `UnclosedQuotes` falls with it: the inch mark that refusal keeps
 *   in the document is a quotation mark Harper can never see closed, so
 *   every height in a lyric would be reported as sloppy quoting.
 * - `FedUpWith` and `InOnTheCards` prefer one dialect's idiom over
 *   another's without arriving under the `Regionalism` kind that
 *   `appliesToLyrics` drops whole, so they are named here instead.
 *
 * Every name is pinned against the real engine's own config in
 * `harper.test.ts`, so a Harper upgrade that renames one fails loudly there
 * instead of silently re-enabling it.
 *
 * That pin catches a rename and not an addition. Harper 3.2.0 adds `Gonna`,
 * `Gotta`, `Wanna` and `WillGonna`, on by default, and each rewrites a
 * spelling the lyric guidance keeps as sung. They do not exist in the 2.7.0
 * this ships, so the pin refuses them today: they join this list in the same
 * commit as the upgrade.
 */
export const disabledHarperLints: readonly string[] = [
	'AvoidCurses',
	// Initialism expanders.
	'AsFarAsIKnow',
	'AsSoonAsPossible',
	'BeRightBack',
	'ByTheWay',
	'ExplainLikeImFive',
	'ForWhatItsWorth',
	'ForYourInformation',
	'IDontKnow',
	'IfIRecallCorrectly',
	'IfIUnderstandCorrectly',
	'IfYouKnowYouKnow',
	'InCaseYouMissedIt',
	'InMyHumbleOpinion',
	'InMyOpinion',
	'InRealLife',
	'LetMeKnow',
	'NeverMind',
	'OhMyGod',
	'PleaseTakeALook',
	'Really',
	'TalkToYouLater',
	'ToBeHonest',
	// Informal-register expanders.
	'Cybersec',
	'ExpandBecause',
	'ExpandControl',
	'ExpandThough',
	'ExpandThrough',
	// Fires on the reviewed-preferred `'Cause`.
	'CauseItIsBecause',
	// Measurement primes are not lyric typography, and the inch mark that
	// refusal keeps is a quote Harper can never see closed.
	'FootInchMinuteSecondSymbols',
	'UnclosedQuotes',
	// Dialect preference outside the Regionalism kind.
	'FedUpWith',
	'InOnTheCards'
];

const harperLintConfig: Record<string, boolean> = Object.fromEntries(
	disabledHarperLints.map((name) => [name, false])
);

interface HarperProjection {
	text: string;
	/** Original UTF-16 offset at each projected UTF-16 boundary. */
	originalOffsets: number[];
	/** Whether each projected UTF-16 unit stands in for masked document structure. */
	maskedUnits: boolean[];
}

const foreignLanguageMask = 2;

function markRange(mask: Uint8Array, range: TextRange, value = 1): void {
	const from = Math.max(0, Math.min(mask.length, range.from));
	const to = Math.max(from, Math.min(mask.length, range.to));
	mask.fill(value, from, to);
}

/**
 * Give Harper the complete lyric flow, masking structure only in Genius.
 *
 * Harper reports UTF-16 indices, as do LyricLint and CodeMirror. Each masked
 * scalar becomes a space or paragraph boundary; `originalOffsets` maps results
 * back to the unchanged canonical document.
 */
export function projectLyricsForHarper(
	document: ParsedDocument,
	context?: Pick<RuleContext, 'profile' | 'language' | 'languageRanges'>
): HarperProjection {
	const mask = new Uint8Array(document.text.length);

	for (const section of document.sections) {
		if (context?.profile !== 'musixmatch' && section.header) {
			markRange(mask, {
				from: section.from,
				to: section.lines[0]?.from ?? section.to
			});
		}

		for (const line of section.lines) {
			for (const span of context?.profile === 'musixmatch' ? [] : line.styleSpans) {
				if ('unsupported' in span) {
					markRange(mask, span);
					continue;
				}
				markRange(mask, { from: span.from, to: span.contentFrom });
				markRange(mask, { from: span.contentTo, to: span.to });
			}

			// The one masked thing that is lyric content rather than Genius
			// structure. Harper tokenizes `'90s` as a number followed by a
			// one-letter word and spell-checks the `s`, so every decade-shaped
			// token with an apostrophe, right or wrong, belongs to the catalog:
			// `numbers.decade-apostrophe` reports the wrong forms and nothing
			// needs to report the right ones.
			if (context?.profile !== 'musixmatch') {
				decadeApostropheTokenPattern.lastIndex = 0;
				for (const match of line.text.matchAll(decadeApostropheTokenPattern)) {
					markRange(mask, {
						from: line.from + match.index,
						to: line.from + match.index + match[0].length
					});
				}
			}
		}
	}

	// Language boundaries take precedence over overlapping structural masks.
	if (context) {
		const { ranges, languageAt, withinLanguage } = languageOwnership(document.text, context);
		for (const range of ranges) {
			if (resolveLanguageTag(range.language) !== 'en') markRange(mask, range, foreignLanguageMask);
		}
		// A masked half-word must not become a new English spelling candidate.
		for (const token of document.text.matchAll(/[\p{L}\p{M}\p{N}'’]+/gu)) {
			const range = { from: token.index, to: token.index + token[0].length };
			if (!withinLanguage(range.from, range.to, languageAt(range.from)))
				markRange(mask, range, foreignLanguageMask);
		}
	}

	let projected = '';
	const originalOffsets = [0];
	const maskedUnits: boolean[] = [];

	for (let offset = 0; offset < document.text.length;) {
		const codePoint = document.text.codePointAt(offset);
		const width = codePoint !== undefined && codePoint > 0xffff ? 2 : 1;
		const scalar = document.text.slice(offset, offset + width);
		let masked = false;
		let foreignLanguage = false;
		for (let unit = offset; unit < offset + width; unit += 1) {
			masked ||= mask[unit] !== 0;
			foreignLanguage ||= mask[unit] === foreignLanguageMask;
		}

		// Physical line endings still delimit Harper's sentences and paragraphs.
		// An excluded phrase must not join its English neighbors into a new clause.
		const replacement =
			masked && scalar !== '\r' && scalar !== '\n' ? (foreignLanguage ? '\u2029' : ' ') : scalar;
		projected += replacement;
		for (let unit = 1; unit <= replacement.length; unit += 1) {
			maskedUnits.push(masked && (replacement === ' ' || replacement === '\u2029'));
			originalOffsets.push(offset + (unit === replacement.length ? width : unit));
		}
		offset += width;
	}

	return { text: projected, originalOffsets, maskedUnits };
}

function originalRange(projection: HarperProjection, span: HarperSpan): TextRange | undefined {
	if (
		!Number.isSafeInteger(span.start) ||
		!Number.isSafeInteger(span.end) ||
		span.start < 0 ||
		span.start > span.end ||
		span.end >= projection.originalOffsets.length
	) {
		return undefined;
	}

	for (let index = span.start; index < span.end; index += 1) {
		if (projection.maskedUnits[index]) return undefined;
	}

	const from = projection.originalOffsets[span.start];
	const to = projection.originalOffsets[span.end];
	return from === undefined || to === undefined ? undefined : { from, to };
}

function ruleIdFor(kind: string): HarperRuleId {
	switch (kind) {
		case 'Spelling':
		case 'Typo':
			return 'spelling.harper';
		case 'Enhancement':
		case 'Formatting':
		case 'Readability':
		case 'Redundancy':
		case 'Style':
			return 'style.harper';
		default:
			return 'grammar.harper';
	}
}

function plainMessage(message: string): string {
	return message.replace(/`([^`]*)`/gu, '$1');
}

function appliesToLyrics(lint: HarperLint): boolean {
	// Readability measures such as sentence length assume prose. A lyric can run
	// through many physical lines without sentence punctuation, so those findings
	// describe the transcription form rather than a problem in the lyrics.
	//
	// Regionalism prefers one dialect's form over another's (`take a look`
	// over `have a look`, `to date` over `till date`), and a lyric performed
	// in a dialect is transcribed in it. The kind is dropped whole rather than
	// rule by rule, so a Harper upgrade that adds a new dialect preference
	// stays quiet without an edit to `disabledHarperLints`.
	const kind = lint.lint_kind();
	return kind !== 'Readability' && kind !== 'Regionalism';
}

function rangesOverlap(left: TextRange, right: TextRange): boolean {
	return left.from < right.to && right.from < left.to;
}

/** A spelling guess at the letter suffix of an alphanumeric token cannot replace its word. */
function isDigitAttachedSpellingFragment(text: string, range: TextRange): boolean {
	return (
		/^[\p{L}\p{M}]+$/u.test(text.slice(range.from, range.to)) &&
		(/\p{Nd}$/u.test(text.slice(Math.max(0, range.from - 2), range.from)) ||
			/^\p{Nd}/u.test(text.slice(range.to, range.to + 2)))
	);
}

const edgeApostrophes = new Set(["'", '’']);

function foldApostrophes(word: string): string {
	return word.replaceAll('’', "'").toLocaleLowerCase('en');
}

/**
 * Harper tokenizes a word's edge apostrophes as punctuation, so a form its own
 * imported dictionary endorses (`lil'`, `'til`) reaches it as the bare token
 * and comes back as a spelling finding whose leading suggestion is the very
 * word already in the document. Applying that fix rewrites only the token and
 * leaves the document's apostrophe outside the edit, which re-creates the
 * finding: an infinite loop, one appended apostrophe per press. A token that
 * spells a dictionary word once its neighbouring apostrophe is read with it is
 * already correct, so the finding is dropped rather than re-ranged.
 */
function isApostropheEdgedDictionaryWord(
	text: string,
	range: TextRange,
	dictionary: ReadonlySet<string>
): boolean {
	const token = text.slice(range.from, range.to);
	const before = text[range.from - 1];
	const after = text[range.to];
	return (
		(after !== undefined &&
			edgeApostrophes.has(after) &&
			dictionary.has(foldApostrophes(`${token}'`))) ||
		(before !== undefined &&
			edgeApostrophes.has(before) &&
			dictionary.has(foldApostrophes(`'${token}`)))
	);
}

/**
 * A trailing elision apostrophe after an `-in` token is a g-dropped form the
 * transcriber marked deliberately (`runnin'`, `sippin'`, `somethin'`), and
 * the as-spoken guideline keeps it. Harper's dictionary cannot hold every
 * dropped `g`, and what it guesses instead is never the word being sung
 * (measured: `Lovin` → `Loin`, `rollin` → `roll in`, `somethin` →
 * `some thin`). The apostrophe is required: a bare `somethin` with no elision
 * mark is a misspelling Harper is right to question. The length floor keeps
 * two-letter stems (`doin'`) while leaving short quoted words alone.
 */
function isMarkedGDrop(text: string, range: TextRange): boolean {
	const token = text.slice(range.from, range.to);
	const after = text[range.to];
	return (
		token.length >= 4 &&
		token.toLocaleLowerCase('en').endsWith('in') &&
		after !== undefined &&
		edgeApostrophes.has(after)
	);
}

/** Contractions sung short and marked with an apostrophe, absent from Harper's dictionary. */
const markedElisions = new Set(["gon'", "hol'"]);

function isMarkedElision(text: string, range: TextRange): boolean {
	return isApostropheEdgedDictionaryWord(text, range, markedElisions);
}

/**
 * A word broken off by a dash (`f- the world`, `I need your mothe\u2014`) is a
 * fragment by design, so a nearest-word guess at it is never the lyric. A dash
 * that joins two words (`oh-ohh`) is followed by a letter and keeps its finding.
 */
function isCutOffWord(text: string, range: TextRange): boolean {
	return /^[-\u2013\u2014](?![\p{L}\p{M}\p{N}])/u.test(text.slice(range.to, range.to + 3));
}

/**
 * Lyric lines are separate phrases, but without end punctuation Harper reads on
 * into the next one and sees a repeated word (`yeah` / `Yeah`) or a split one
 * (`up` / `Turn`).
 */
function crossesLineBreak(text: string, range: TextRange): boolean {
	return /[\r\n]/u.test(text.slice(range.from, range.to));
}

/**
 * Apply Harper's overlap removal only after LyricLint has removed findings that
 * do not apply to lyrics.
 *
 * Harper deduplicates before returning its results. A long transcription with
 * no terminal punctuation produces one document-wide Readability finding, and
 * that finding used to swallow every useful finding inside it before
 * `appliesToLyrics` could discard the prose-only result. Preserve Harper's
 * first-finding-wins ordering among the diagnostics that survive our filter.
 */
function deduplicateApplicableDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
	const accepted: Diagnostic[] = [];
	for (const diagnostic of diagnostics) {
		if (accepted.some((existing) => rangesOverlap(existing, diagnostic))) continue;
		accepted.push(diagnostic);
	}
	return accepted;
}

function fixForSuggestion(
	suggestion: HarperSuggestion,
	range: TextRange,
	problemText: string
): { label: string; edit: TextEdit } | undefined {
	const replacement = suggestion.get_replacement_text();
	switch (suggestion.kind()) {
		case 0:
			if (replacement === problemText) return undefined;
			return {
				label: `Replace with ${replacement}`,
				edit: { ...range, insert: replacement }
			};
		case 1:
			return {
				label: problemText.length > 0 ? `Remove ${problemText}` : 'Remove text',
				edit: { ...range, insert: '' }
			};
		case 2:
			return {
				label: `Insert ${replacement}`,
				edit: { from: range.to, to: range.to, insert: replacement }
			};
		default:
			return undefined;
	}
}

/**
 * A flagged `-in` token whose own suggestion list carries the `-ing` form is a
 * g-drop typed without its elision mark: Harper's dictionary has endorsed
 * `Killing`, so `Killin` is that word as sung. The transcription-first repair
 * is the apostrophe, not the `g`, because the as-spoken guideline keeps the dropped
 * `g` and marks it, so the fix Harper cannot know to offer leads the row,
 * the `-ing` form stays second for the vocal that really sang it, and the
 * dictionary's remaining nearest-word guesses (`Kill's`, `Kelvin`) are noise
 * once the token is understood. Synthesis happens only on the dictionary's
 * own endorsement: `chillin`, which Harper answers with `chill in` and no
 * `-ing` form, keeps its ordinary fixes rather than a guess of ours.
 */
function elisionMarkFixes(
	suggestions: readonly HarperSuggestion[],
	range: TextRange,
	problemText: string,
	revision: number
): DiagnosticFix[] | undefined {
	const folded = problemText.toLocaleLowerCase('en');
	if (folded.length < 4 || !folded.endsWith('in')) return undefined;
	const gForm = suggestions.find(
		(suggestion) =>
			suggestion.kind() === 0 &&
			suggestion.get_replacement_text().toLocaleLowerCase('en') === `${folded}g`
	);
	if (!gForm) return undefined;
	const fixFor = (insert: string): DiagnosticFix => ({
		kind: 'preview',
		label: `Replace with ${insert}`,
		edit: { baseRevision: revision, edits: [{ ...range, insert }] }
	});
	return [fixFor(`${problemText}'`), fixFor(gForm.get_replacement_text())];
}

function convertLint(
	lint: HarperLint,
	projection: HarperProjection,
	original: string,
	revision: number
): Diagnostic | undefined {
	const span = lint.span();
	try {
		const range = originalRange(projection, span);
		if (!range) return undefined;

		const problemText = original.slice(range.from, range.to);
		const kind = lint.lint_kind();
		let fixes: DiagnosticFix[] = [];
		const seenEdits = new Set<string>();
		const suggestions = lint.suggestions();
		try {
			for (const suggestion of suggestions) {
				const fix = fixForSuggestion(suggestion, range, problemText);
				if (!fix) continue;
				const key = `${fix.edit.from}:${fix.edit.to}:${fix.edit.insert}`;
				if (seenEdits.has(key)) continue;
				seenEdits.add(key);
				fixes.push({
					kind: 'preview' as const,
					label: fix.label,
					edit: {
						baseRevision: revision,
						edits: [fix.edit]
					}
				});
				if (fixes.length === maximumFixes) break;
			}
			// Read off the raw suggestions rather than the capped fixes: `Lovin`
			// carries its `-ing` form third, behind two guesses.
			if (ruleIdFor(kind) === 'spelling.harper') {
				fixes = elisionMarkFixes(suggestions, range, problemText, revision) ?? fixes;
			}
		} finally {
			for (const suggestion of suggestions) suggestion.free?.();
		}

		const kindLabel = lint.lint_kind_pretty().trim() || kind;
		const finding: Diagnostic = {
			...range,
			ruleId: ruleIdFor(kind),
			severity: 'suggestion',
			// The one diagnostic constructor outside `rules/catalog/utils.ts`, so it
			// states the tier rather than inheriting the default by omission. `line`
			// is right and is the loudest case the deferral exists for: a dictionary
			// meeting a half-typed word looks for the nearest words it knows, so
			// Harper misfires on the way through almost every long one.
			settlesOn: 'line' as const,
			message: plainMessage(lint.message()),
			explanation: `${kindLabel} detected by Harper's local English proofreader. Lyrics often use deliberate fragments, dialect, repetition, and nonstandard spelling, so review this suggestion in context.`,
			sourceIds: [harperSourceId]
		};
		if (fixes.length > 0) finding.fixes = fixes;
		return finding;
	} finally {
		span.free?.();
	}
}

const reviewedSpellingWords = standardizedSpellings.flatMap((spelling) => spelling.preferred);

function dictionaryWords(
	performers: readonly PerformerRecord[],
	profile: RuleContext['profile']
): string[] {
	const words = new Set(
		profile === 'musixmatch' ? musixmatchStandardizedForms.values() : reviewedSpellingWords
	);
	for (const name of performers.flatMap((performer) => [
		performer.displayName,
		...performer.aliases
	])) {
		for (const match of name.matchAll(/[\p{L}\p{M}]+(?:[’'-][\p{L}\p{M}]+)*/gu)) {
			if (match[0]) words.add(match[0]);
		}
	}
	return [...words].sort((left, right) => left.localeCompare(right));
}

export async function createWorkerEngine(
	signal: AbortSignal,
	loadWorker: (canceled: () => boolean) => Promise<(() => HarperEngine) | undefined> = async (
		canceled
	) => {
		const [{ WorkerLinter }, { binary }] = await Promise.all([
			import('harper.js'),
			import('harper.js/binary')
		]);
		if (canceled()) return undefined;
		// Serializer starts setup without awaiting it. Own that initialization so
		// navigation cancellation cannot escape as an unhandled rejection.
		await binary.setup();
		return () => new WorkerLinter({ binary });
	}
): Promise<HarperEngine | undefined> {
	// A reload can finish these imports after WebKit has stopped allowing the
	// departing document to start workers or fetch WASM, even before pagehide.
	let leaving = false;
	const onBeforeUnload = (): void => {
		leaving = true;
	};
	const canceled = (): boolean => signal.aborted || leaving;
	window.addEventListener('beforeunload', onBeforeUnload);
	try {
		if (canceled()) return undefined;
		const construct = await loadWorker(canceled);
		if (!construct || canceled()) return undefined;
		return construct();
	} catch (error: unknown) {
		if (canceled()) return undefined;
		throw error;
	} finally {
		window.removeEventListener('beforeunload', onBeforeUnload);
	}
}

/**
 * Create one browser-worker-backed Harper provider.
 *
 * Construction does not fetch or instantiate the WASM module. The first
 * eligible English document triggers that work, so every other language keeps
 * the existing lightweight local rule path.
 */
export function createHarperDiagnosticProvider(
	createEngine: HarperEngineFactory = createWorkerEngine,
	ownerSignal?: () => AbortSignal
): HarperDiagnosticProvider {
	const lifetime = new AbortController();
	let enginePromise: Promise<HarperEngine | undefined> | undefined;
	let importedWordKey: string | undefined;
	let lintTail = Promise.resolve();

	function engine(): Promise<HarperEngine | undefined> {
		// The audited refusals are applied before the first lint ever runs: the
		// config is a property of the engine, not of any one document, and a
		// finding produced under the default config would censor or formalize a
		// lyric on the engine's very first answer.
		enginePromise ??= createEngine(
			ownerSignal ? AbortSignal.any([lifetime.signal, ownerSignal()]) : lifetime.signal
		).then(async (harper) => {
			if (!harper) {
				enginePromise = undefined;
				return undefined;
			}
			await harper.setLintConfig(harperLintConfig);
			return harper;
		});
		return enginePromise;
	}

	return {
		lint(request) {
			const result = lintTail.then(async () => {
				if (
					lifetime.signal.aborted ||
					resolveLanguageTag(request.language) !== 'en' ||
					request.text.trim().length === 0
				) {
					return [];
				}

				const ownership = languageOwnership(request.text, request);
				const harper = await engine();
				if (!harper || lifetime.signal.aborted) throw new HarperInitializationCanceled();
				// The active profile's reviewed spelling policy is authoritative. Teaching
				// Harper the preferred forms prevents its general-purpose dictionary
				// from contradicting spellings such as "ayy"; native rules still
				// diagnose the reviewed non-preferred forms.
				const words = dictionaryWords(request.performers, request.profile);
				const wordKey = words.join('\u0000');
				if (wordKey !== importedWordKey) {
					await harper.clearWords();
					if (words.length > 0) await harper.importWords(words);
					importedWordKey = wordKey;
				}

				const projection = projectLyricsForHarper(request.document, request);
				const lints = await harper.lint(projection.text, {
					language: 'plaintext',
					// Harper's overlap removal has to run after LyricLint drops prose-only
					// findings, or one document-wide Readability lint hides everything in it.
					dedup: false
				});

				const dictionary = new Set(words.map(foldApostrophes));
				const diagnostics: Diagnostic[] = [];
				for (const lint of lints) {
					try {
						if (!appliesToLyrics(lint)) continue;
						const diagnostic = convertLint(lint, projection, request.text, request.revision);
						if (!diagnostic || crossesLineBreak(request.text, diagnostic)) continue;
						const owner = ownership.languageAt(diagnostic.from);
						if (
							resolveLanguageTag(owner) !== 'en' ||
							!ownership.withinLanguage(diagnostic.from, diagnostic.to, owner) ||
							diagnostic.fixes?.some((fix) =>
								fix.edit.edits.some((edit) => !ownership.withinLanguage(edit.from, edit.to, owner))
							)
						)
							continue;
						if (
							diagnostic.ruleId === 'spelling.harper' &&
							(isDigitAttachedSpellingFragment(request.text, diagnostic) ||
								isApostropheEdgedDictionaryWord(request.text, diagnostic, dictionary) ||
								isMarkedGDrop(request.text, diagnostic) ||
								isMarkedElision(request.text, diagnostic) ||
								isCutOffWord(request.text, diagnostic))
						) {
							continue;
						}
						diagnostics.push(diagnostic);
					} finally {
						lint.free?.();
					}
				}
				return sortDiagnostics(deduplicateApplicableDiagnostics(diagnostics));
			});
			// One engine owns a mutable dictionary. Keep its replacement and lint in one turn.
			lintTail = result.then(
				() => undefined,
				() => undefined
			);
			return result;
		},
		async dispose() {
			lifetime.abort();
			const pending = enginePromise;
			enginePromise = undefined;
			if (!pending) return;
			const harper = await pending;
			await harper?.dispose();
		}
	};
}
