import { profileLanguage } from '#lib/profiles/languages.js';
import {
	englishQuantityPattern,
	hasWholeEnglishQuantityWordEdges,
	isEnglishQuantityPhrase,
	quantityLanguageScopes,
	needsEnglishQuantityReview
} from '#lib/profiles/quantity-ranges.js';
import { hasConfirmedFact } from '#lib/profiles/confirmed-facts.js';
import {
	censoredWordCandidate,
	isInsideStarWrappedPhrase,
	isMaskedCensorCandidate
} from '#lib/profiles/censorship.js';
import type {
	Diagnostic,
	LyricLine,
	ParsedDocument,
	RuleContext,
	RuleDefinition,
	TextRange
} from '#lib/core/types.js';
import { parseDocument } from '#lib/core/parser.js';
import { recognizedSectionHeaders } from '#lib/conversion/section-types.js';
import {
	diagnostic,
	maskedMarkupText,
	matchesOutsideMarkup,
	replacementFix
} from './catalog/utils.js';
import { capitalizedFollowers } from './catalog/capitalization-title-case.js';
import { endsWithAbbreviation } from './catalog/punctuation-line-ending.js';
import { repeatPlaceholderRule } from './catalog/repeat-placeholder.js';
import {
	frenchQuestionSpacingEdits,
	englishBackingVocalCaseEdits,
	japanesePunctuationEdits
} from '#lib/profiles/representation.js';
import { startsWithLowercaseEnglishPronounI } from './catalog/grammar-english-pronoun-i.js';
export { japanesePunctuationWidth } from '#lib/profiles/representation.js';

const general = ['MXM-MAIN'];
const latinLanguages = ['en', 'no', 'de', 'es', 'fr'];

function startsWithRetainedCase(text: string): boolean {
	const word = /^\s*["“«「『]*(\p{L}[\p{L}\p{M}'’-]*)/u.exec(text)?.[1] ?? '';
	return /\p{Ll}\p{Lu}/u.test(word) || /^\s*["“«「『]*e\.e\./u.test(text);
}

function language(context: RuleContext): string {
	return profileLanguage(context.language);
}

function lyrics(document: ParsedDocument): LyricLine[] {
	return document.sections
		.flatMap((section) => section.lines)
		.filter((line) => line.text.trim() !== '' && line.text.trim() !== '#INSTRUMENTAL');
}

function review(
	rule: RuleDefinition,
	range: TextRange,
	message: string,
	explanation: string,
	sourceIds: string[] = rule.sourceIds
): Diagnostic {
	return {
		...diagnostic(rule, range, message, explanation, undefined, sourceIds),
		severity: 'manual-review'
	};
}

function preview(
	rule: RuleDefinition,
	context: RuleContext,
	range: TextRange,
	message: string,
	explanation: string,
	label: string,
	insert: string
): Diagnostic {
	return diagnostic(rule, range, message, explanation, [
		replacementFix(context, 'preview', label, range, insert)
	]);
}

/** Physical layout is independent of the parser's Genius section-header interpretation. */
function physicalLines(document: ParsedDocument): LyricLine[] {
	const lines: LyricLine[] = [];
	const pattern = /([^\r\n]*)(\r\n|\r|\n|$)/gu;
	for (const match of document.text.matchAll(pattern)) {
		if (match[0] === '') continue;
		const from = match.index;
		const to = from + match[1].length;
		const ending = match[2];
		lines.push({
			from,
			to,
			text: match[1],
			styleSpans: [],
			lineEnding:
				ending === '\r\n' ? 'crlf' : ending === '\n' ? 'lf' : ending === '\r' ? 'cr' : 'none',
			lineEndingRange: { from: to, to: from + match[0].length }
		});
	}
	return lines;
}

const labelsRule: RuleDefinition = {
	id: 'mxm.transcription.labels',
	version: 1,
	defaultSeverity: 'warning',
	sourceIds: general,
	check(document, context) {
		return physicalLines(document).flatMap((line) => {
			if (!/^\s*\[[^\]\r\n]+\]\s*$/u.test(line.text) || /^\s*\[\?+\]\s*$/u.test(line.text))
				return [];
			const finding = review(
				this,
				line,
				'This line in brackets looks like a label, not a lyric.',
				'Musixmatch keeps section and performer names outside the lyrics. If this is a label, take it out of the text. If it is sung, or marks words you are unsure of, leave it until you know.'
			);
			if (recognizedSectionHeaders(parseDocument(line.text), context.language))
				finding.readableAsSection = true;
			return [finding];
		});
	}
};

const repetitionRule: RuleDefinition = {
	...repeatPlaceholderRule,
	id: 'mxm.transcription.repeat-placeholder',
	sourceIds: general
};

const censorRule: RuleDefinition = {
	id: 'mxm.transcription.censor-mask',
	version: 3,
	defaultSeverity: 'manual-review',
	sourceIds: general,
	check(document) {
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, censoredWordCandidate)
				.filter(
					(match) =>
						isMaskedCensorCandidate(match.text) &&
						!isInsideStarWrappedPhrase(maskedMarkupText(line), {
							from: match.from - line.from,
							to: match.to - line.from
						})
				)
				.map((match) =>
					review(
						this,
						match,
						'Listen for how much of this censored word you can hear.',
						'Musixmatch writes swear words out when you can hear them. If the recording cuts the word off, write the part you hear and end it with a hyphen.'
					)
				)
		);
	}
};

const soundRule: RuleDefinition = {
	id: 'mxm.transcription.sound-description',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: general,
	check(document) {
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, /(?<!\*)\*[^*\r\n]+\*(?!\*)/gu).map((match) =>
				review(
					this,
					match,
					'Check whether this is a sound effect or something sung.',
					'Musixmatch leaves out descriptions of sounds in the production, but keeps sounds that are sung. Keep the text until you know which one this is.'
				)
			)
		);
	}
};

const unknownRule: RuleDefinition = {
	id: 'mxm.transcription.unknown',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: ['MXM-EN-Q'],
	check(document, context) {
		if (language(context) !== 'en') return [];
		const findings: Diagnostic[] = [];
		for (const match of document.text.matchAll(/\[\?+\]|\(\?+\)|(?<=^|\s)\?+(?=$|\s)/gu)) {
			findings.push(
				review(
					this,
					{ from: match.index, to: match.index + match[0].length },
					'This word still needs transcription.',
					'Musixmatch does not accept question marks in place of a word in English lyrics. Listen again or look the word up. Leave the mark until you know the word, and do not guess.'
				)
			);
		}
		return findings;
	}
};

const stanzaRule: RuleDefinition = {
	id: 'mxm.format.stanza-length',
	version: 1,
	defaultSeverity: 'warning',
	sourceIds: general,
	settlesOn: 'document',
	check(document) {
		const findings: Diagnostic[] = [];
		let block: LyricLine[] = [];
		const flush = () => {
			if (block.length > 10)
				findings.push(
					diagnostic(
						this,
						{ from: block[0].from, to: block[block.length - 1].to },
						'This lyric block has more than ten lines.',
						'Musixmatch allows at most ten lines together. Add a blank line where the music and the meaning have a natural break. A long line that wraps on your screen counts as one line.'
					)
				);
			block = [];
		};
		const headers = new Set(
			document.sections.flatMap(({ header }) => (header ? [header.from] : []))
		);
		for (const line of physicalLines(document)) {
			if (!line.text.trim() || line.text.trim() === '#INSTRUMENTAL' || headers.has(line.from))
				flush();
			else block.push(line);
		}
		flush();
		return findings;
	}
};

const lineInitialRule: RuleDefinition = {
	id: 'mxm.format.line-initial',
	version: 1,
	defaultSeverity: 'suggestion',
	sourceIds: general,
	fixability: 'preview',
	check(document, context) {
		if (![...latinLanguages, 'ja'].includes(language(context))) return [];
		return lyrics(document).flatMap((line) => {
			const match = /^\s*["“«「『]*(\p{Ll})/u.exec(line.text);
			if (!match || /^\s*(?:iPhone|iPad|iOS|e\.e\.)/u.test(line.text)) return [];
			if (
				language(context) === 'en' &&
				startsWithLowercaseEnglishPronounI(line.text.slice(match[0].length - match[1].length))
			)
				return [];
			if (startsWithRetainedCase(line.text)) return [];
			const from = line.from + match[0].length - match[1].length;
			const range = { from, to: from + match[1].length };
			return [
				preview(
					this,
					context,
					range,
					'This line starts with a lowercase letter.',
					'Musixmatch starts lyric lines with a capital letter. Keep the lowercase letter if a name is written that way, and take care with lines in several languages.',
					`Capitalize ${match[1]}`,
					match[1].toLocaleUpperCase(context.language)
				)
			];
		});
	}
};

const sentenceRule: RuleDefinition = {
	id: 'mxm.format.sentence-case',
	version: 1,
	defaultSeverity: 'suggestion',
	sourceIds: general,
	fixability: 'preview',
	check(document, context) {
		if (!latinLanguages.includes(language(context))) return [];
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, /[?!]\s+["“«]?(?<letter>\p{Ll})/gu).flatMap((match) => {
				const letter = match.groups.letter!;
				const range = { from: match.to - letter.length, to: match.to };
				if (startsWithRetainedCase(line.text.slice(range.from - line.from))) return [];
				return preview(
					this,
					context,
					range,
					'This sentence starts with a lowercase letter.',
					'Use a capital letter if a new sentence starts after the question mark or exclamation mark. Check names and quoted words before you change them.',
					`Capitalize ${letter}`,
					letter.toLocaleUpperCase(context.language)
				);
			})
		);
	}
};

const expressiveCaseRule: RuleDefinition = {
	id: 'mxm.format.expressive-case',
	version: 2,
	defaultSeverity: 'manual-review',
	sourceIds: general,
	settlesOn: 'document',
	check(document, context) {
		if (![...latinLanguages, 'ja'].includes(language(context))) return [];
		return lyrics(document).flatMap((line) => {
			const words = line.text.match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];
			// A chanted acronym and a list of names are capitalized as written.
			const shouting =
				words.length >= 3 &&
				words.every((word) => /^\p{Lu}+$/u.test(word)) &&
				(new Set(words).size >= 3 || !/[,;.!?]/u.test(line.text));
			const title =
				words.length >= 4 &&
				language(context) !== 'de' &&
				words.every((word) => /^\p{Lu}\p{Ll}+$/u.test(word)) &&
				capitalizedFollowers(line.text).distinct >= 3;
			return shouting || title
				? [
						review(
							this,
							line,
							'This line may have too many capital letters.',
							'Musixmatch does not use all capitals for shouting, or a capital letter on every word. Keep the capitals that belong to names, acronyms, German nouns or words in another language, and change the rest yourself.'
						)
					]
				: [];
		});
	}
};

const parentheticalRule: RuleDefinition = {
	id: 'mxm.format.parenthetical-case',
	version: 4,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['MXM-MAIN', 'MXM-EN-Q', 'MXM-ES-I', 'MXM-JA-Q'],
	check(document, context) {
		const lang = language(context);
		if (!['en', 'es', 'ja'].includes(lang)) return [];
		return lyrics(document).flatMap((line) => {
			const edits = new Map(
				(lang === 'en' ? englishBackingVocalCaseEdits(line.text, line.from) : []).map((edit) => [
					edit.from,
					edit
				])
			);
			return matchesOutsideMarkup(line, /\([^()\r\n]*\)/gu).flatMap((match) => {
				const edit = edits.get(match.from + 1);
				if (edit)
					return [
						preview(
							this,
							context,
							edit,
							'Check the capital letters in these backing vocals.',
							'In English, backing vocals inside a line start in lowercase. The word “I,” names and new sentences keep their capital letter.',
							`Lowercase “${document.text.slice(edit.from, edit.to)}”`,
							edit.insert
						)
					];
				if (lang === 'ja' && /\p{L}/u.test(match.text))
					return [
						review(
							this,
							match,
							'Musixmatch’s guides disagree about capital letters in these parentheses.',
							'The Japanese FAQ asks for a capital letter at the start of parentheses, while the main page follows normal grammar. Keep what you have written.',
							['MXM-MAIN', 'MXM-JA-Q']
						)
					];
				if (
					!/^\(\p{Lu}/u.test(match.text) ||
					/^\((?:I(?:['’]|\s|\))|[A-Z]{2,}\b)/u.test(match.text)
				)
					return [];
				// A capital is grammatical where the parentheses open the line or
				// follow a finished sentence, and where they echo a name the lead
				// already capitalized in the middle of the line.
				const before = maskedMarkupText(line)
					.slice(0, match.from - line.from)
					.trimEnd();
				if (!before || /[.!?]["”’']?$/u.test(before)) return [];
				const opening = /^\((\p{Lu}[\p{L}\p{M}\p{N}'’-]*)/u.exec(match.text)?.[1];
				if (
					opening &&
					Array.from(before.matchAll(/(?<=[\p{L}\p{M}\p{N},'’-]\s+)[\p{L}\p{M}\p{N}'’-]+/gu)).some(
						(word) => word[0] === opening
					)
				)
					return [];
				return [
					review(
						this,
						match,
						'Check the capital letters in these backing vocals.',
						'Musixmatch follows normal grammar for backing vocals in parentheses. The capital letter is right for a name, a new sentence or another singer’s part. Otherwise, use lowercase.',
						[lang === 'en' ? 'MXM-EN-Q' : 'MXM-ES-I']
					)
				];
			});
		});
	}
};

const terminalRule: RuleDefinition = {
	id: 'mxm.punctuation.line-ending',
	version: 2,
	defaultSeverity: 'warning',
	sourceIds: general,
	fixability: 'preview',
	check(document, context) {
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, /[,.](?=["'“”‘’)\]}」』]*\s*$)/gu).flatMap((match) => {
				const offset = match.from - line.from;
				if (
					match.text === '.' &&
					(line.text[offset - 1] === '.' || endsWithAbbreviation(line.text.slice(0, offset + 1)))
				)
					return [];
				// A decimal, a name, or an abbreviation is not settled by a terminal mark.
				const name = match.text === ',' ? 'comma' : 'period';
				return [
					preview(
						this,
						context,
						match,
						`This line ends with a ${name}.`,
						'Musixmatch leaves commas and periods off the end of a line. Keep a period that belongs to an acronym, and check names and abbreviations before you remove it.',
						`Remove the ${name}`,
						''
					)
				];
			})
		);
	}
};

const repeatedMarksRule: RuleDefinition = {
	id: 'mxm.punctuation.repeated-marks',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: general,
	check(document) {
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, /[!?！？]{2,}/gu).map((match) =>
				review(
					this,
					match,
					'There are several question or exclamation marks in a row.',
					'Musixmatch asks you to use these marks sparingly. Keep the one that the grammar or the singing needs. Leave them all if they belong to a title.'
				)
			)
		);
	}
};

const interruptionRule: RuleDefinition = {
	id: 'mxm.punctuation.interruption',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: general,
	check(document) {
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, /(?:…|\.{3,}|—)(?=["'“”‘’)]*\s*$)/gu).map((match) =>
				review(
					this,
					match,
					'Check why this line breaks off.',
					'Musixmatch uses a hyphen for a word that is cut off, and three dots for a sentence that is not finished or fades out. A pause in the music needs neither. Listen before you change the mark.'
				)
			)
		);
	}
};

/**
 * Digits the main page prints as correct in every reading: an exact time
 * (`4:32`, `9 a.m.`) and a phone number. Neither is a quantity anyone could
 * confirm or respell, so there is nothing to review.
 */
function isExactTimeOrPhoneNumber(text: string, from: number, to: number): boolean {
	const digits = text.slice(from, to);
	return (
		/^(?:[01]?\d|2[0-4]):[0-5]\d$/u.test(digits) ||
		/^\d{7,}$/u.test(digits) ||
		(/^\d{1,2}$/u.test(digits) && /^\s*[ap]\.m\./iu.test(text.slice(to)))
	);
}

const numericRule: RuleDefinition = {
	id: 'mxm.numbers.context',
	version: 3,
	defaultSeverity: 'manual-review',
	sourceIds: general,
	check(document, context) {
		const lang = language(context);
		const scopes =
			lang === 'en'
				? quantityLanguageScopes(document.text.length, context.languageRanges ?? [])
				: [];
		let firstScope = 0;
		return lyrics(document).flatMap((line) => {
			// Most lyric lines contain no digits. Avoid testing Unicode word boundaries at
			// every character, and search English number words only in English scope.
			const candidates = /\p{Nd}/u.test(line.text)
				? matchesOutsideMarkup(
						line,
						/(?<![\p{L}\p{N}])[\p{Nd}]+(?:[.,:/][\p{Nd}]+)*(?![\p{L}\p{N}])/gu
					)
				: [];
			if (lang === 'en') {
				while (firstScope < scopes.length && scopes[firstScope]!.to <= line.from) firstScope++;
				for (
					let index = firstScope;
					index < scopes.length && scopes[index]!.from < line.to;
					index++
				) {
					candidates.push(
						...matchesOutsideMarkup(line, englishQuantityPattern, scopes[index]).filter(
							(match) =>
								needsEnglishQuantityReview(match.text) &&
								isEnglishQuantityPhrase(match.text) &&
								hasWholeEnglishQuantityWordEdges(line.text, {
									from: match.from - line.from,
									to: match.to - line.from
								})
						)
					);
				}
			}
			return candidates.flatMap((match) => {
				if (hasConfirmedFact(context, 'quantity', match, match.text)) return [];
				const from = match.from - line.from;
				const to = match.to - line.from;
				if (isExactTimeOrPhoneNumber(line.text, from, to)) return [];
				// The main page spells the hour of an o'clock time: `Eleven o'clock`.
				if (/^\p{L}/u.test(match.text) && /^\s+o['’]clock\b/iu.test(line.text.slice(to))) return [];
				const sources =
					lang === 'fr'
						? ['MXM-MAIN', 'MXM-FR-I', 'MXM-FR-Q']
						: lang === 'es'
							? ['MXM-MAIN', 'MXM-ES-Q']
							: general;
				return [
					review(
						this,
						match,
						lang === 'fr'
							? 'Check how to write this number in French.'
							: 'Check whether this number should be a word or digits.',
						'Musixmatch usually writes amounts up to ten as words and higher ones as digits. Dates, phone numbers, decades, names, fixed expressions and times have their own rules, and an exact time is written differently from one with o’clock. Check what the number means here and how it is sung.' +
							(lang === 'fr'
								? ' The French guide is unclear about exact times and about the number ten, so keep what you have written in those cases.'
								: ''),
						sources
					)
				];
			});
		});
	}
};

export const musixmatchStandardizedForms = new Map([
	['imma', "I'ma"],
	['ima', "I'ma"],
	['outa', 'outta'],
	['ballin', "ballin'"],
	['gon', "gon'"],
	['til', "'til"]
]);

const standardizedRule: RuleDefinition = {
	id: 'mxm.spelling.standardized',
	version: 1,
	defaultSeverity: 'suggestion',
	sourceIds: general,
	fixability: 'preview',
	check(document, context) {
		if (language(context) !== 'en') return [];
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(
				line,
				/(?<![\p{L}'’])(?:imma|ima|outa|outta|ballin|gon|til)(?![\p{L}'’])/giu
			).flatMap((match) => {
				const form = match.text.toLowerCase();
				const replacement = musixmatchStandardizedForms.get(form);
				if (!replacement) return [];
				const insert =
					match.text[0] === match.text[0].toUpperCase() && form !== 'imma' && form !== 'ima'
						? replacement.replace(/\p{L}/u, (letter) => letter.toUpperCase())
						: replacement;
				return [
					preview(
						this,
						context,
						match,
						'Musixmatch spells this slang word differently.',
						'Use the Musixmatch spelling if this is the word that is sung. Keep yours if it is a name, a dialect word or spelled out letter by letter.',
						`Use ${insert}`,
						insert
					)
				];
			})
		);
	}
};

const speechRule: RuleDefinition = {
	id: 'mxm.punctuation.direct-speech',
	version: 2,
	defaultSeverity: 'manual-review',
	sourceIds: general,
	check(document, context) {
		const lang = language(context);
		if (!latinLanguages.includes(lang)) return [];
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, /[,;:]\s*["“«]/gu)
				// Written the way the guideline prints it, the speech needs no review:
				// `She said, "Do it"`, and in Spanish `Dije: "Vuelve"`.
				.filter(
					(match) =>
						lang === 'fr' ||
						!(lang === 'es' ? /^:\s+["“«]$/u : /^,\s+["“«]$/u).test(match.text) ||
						/^\p{Ll}/u.test(line.text.slice(match.to - line.from))
				)
				.map((match) =>
					review(
						this,
						match,
						'Check the punctuation before this quotation.',
						lang === 'es'
							? 'In Spanish, words that someone says come after a colon, a space and an opening quotation mark, unless the colon would end the line. This is not for reported or imagined speech, and names of artists, songs or albums in quotation marks are usually not speech.'
							: lang === 'fr'
								? 'In French, Musixmatch leaves out colons and semicolons unless they are part of a song title that is sung. The comma it puts before speech in other languages may not fit here, so check the line before you change it.'
								: 'Words that someone says come after a comma, in quotation marks, and start with a capital letter. Quoted names and phrases do not follow this rule. The German community guide has other advice, so leave the text if you are unsure.',
						lang === 'es' ? ['MXM-ES-I', 'MXM-ES-Q'] : lang === 'fr' ? ['MXM-FR-I'] : general
					)
				)
		);
	}
};

const instrumentalRule: RuleDefinition = {
	id: 'mxm.structure.instrumental',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: general,
	settlesOn: 'document',
	check(document, context) {
		const lines = physicalLines(document);
		return lines.flatMap((line, index) => {
			if (line.text.trim() !== '#INSTRUMENTAL') return [];
			const lang = language(context);
			const hasBefore = lines
				.slice(0, index)
				.some((item) => item.text.trim() && item.text.trim() !== '#INSTRUMENTAL');
			const hasAfter = lines
				.slice(index + 1)
				.some((item) => item.text.trim() && item.text.trim() !== '#INSTRUMENTAL');
			const findings: Diagnostic[] = [];
			if (
				!hasBefore ||
				!hasAfter ||
				!hasConfirmedFact(context, 'instrumental-interval', line, line.text)
			)
				findings.push(
					review(
						this,
						line,
						!hasBefore || !hasAfter
							? '#INSTRUMENTAL belongs between two sections with lyrics.'
							: 'Check how long this instrumental break is.',
						'Musixmatch uses this marker only between two sections, when there are more than fifteen seconds in a row without lyrics. It never goes inside a section or at the start or end of the song. A song with no lyrics at all is marked in another way. Listen to check the length, because LyricLint cannot tell from the text.'
					)
				);
			if (lang === 'ja')
				findings.push(
					review(
						this,
						line,
						'Musixmatch’s guides disagree about a blank line after #INSTRUMENTAL.',
						'The main page asks for a blank line, while the Japanese FAQ says it is not needed. Keep what you have written.',
						['MXM-MAIN', 'MXM-JA-Q']
					)
				);
			else if (hasAfter && lines[index + 1]?.text.trim())
				findings.push(
					diagnostic(
						this,
						line,
						'There is no blank line after #INSTRUMENTAL.',
						'Musixmatch puts a blank line after the marker when it stands between lyrics. Check that the break belongs here before you add one.',
						[
							replacementFix(
								context,
								'preview',
								'Add a blank line',
								{ from: line.lineEndingRange.to, to: line.lineEndingRange.to },
								document.text.slice(line.lineEndingRange.from, line.lineEndingRange.to) || '\n'
							)
						]
					)
				);
			return findings;
		});
	}
};

const spanishPlacementRule: RuleDefinition = {
	id: 'mxm.vocals.spanish-placement',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: ['MXM-ES-I'],
	check(document, context) {
		if (language(context) !== 'es') return [];
		return lyrics(document).flatMap((line) =>
			/^\s*\(/u.test(line.text) || /[.,;:!?]\s*\(/u.test(line.text)
				? [
						review(
							this,
							line,
							'Check where these backing vocals are placed.',
							'In Spanish, Musixmatch avoids backing vocals in parentheses at the start of a line or on a line of their own, and punctuation right before them. Listen for who sings what before you move them, because the change can affect the timing.'
						)
					]
				: []
		);
	}
};

const spanishAcronymRule: RuleDefinition = {
	id: 'mxm.spelling.spanish-acronym',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: ['MXM-ES-Q'],
	check(document, context) {
		if (language(context) !== 'es') return [];
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, /(?<!\p{L})(?:\p{Lu}\.){2,}/gu).map((match) =>
				review(
					this,
					match,
					'Check whether these letters are an acronym.',
					'In Spanish, Musixmatch writes acronyms in capitals without dots or spaces. Leave the dots if these are single letters that are sung, an abbreviation or a name.'
				)
			)
		);
	}
};

const spanishAccentsRule: RuleDefinition = {
	id: 'mxm.spelling.spanish-accents',
	version: 1,
	defaultSeverity: 'suggestion',
	sourceIds: ['MXM-ES-Q'],
	fixability: 'preview',
	check(document, context) {
		if (language(context) !== 'es') return [];
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(
				line,
				/(?<!\p{L})(?:sólo|éste|ésta|éstos|éstas|ése|ésa|ésos|ésas|aquél|aquélla|aquéllos|aquéllas|fué|fuí|dió|vió)(?!\p{L})/giu
			).map((match) => {
				const insert = match.text.replace(
					/[áéíóÁÉÍÓ]/gu,
					(character) => character.normalize('NFD')[0]
				);
				return preview(
					this,
					context,
					match,
					'Musixmatch writes this Spanish word without an accent.',
					'This word is on a short list in the Spanish FAQ, and other Spanish accents stay. Keep the accent if the word is part of a quoted name or in another language.',
					`Use ${insert}`,
					insert
				);
			})
		);
	}
};

/** The FAQ does not say how it counts, so both counts are given where they differ. */
function lineLengthText(text: string): string {
	const characters = Array.from(text).length;
	return characters === text.length
		? `This line has ${characters}.`
		: `This line has ${characters} or ${text.length}, because the FAQ does not say how to count special characters.`;
}

const lineLengthRule: RuleDefinition = {
	id: 'mxm.format.line-length',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: ['MXM-ES-Q'],
	check(document, context) {
		if (language(context) !== 'es') return [];
		return lyrics(document).flatMap((line) =>
			line.text.length > 70
				? [
						review(
							this,
							line,
							'This line may be too long for Musixmatch.',
							`The Spanish FAQ limits lines to 70 characters. ${lineLengthText(line.text)} Listen for a natural place to split it, instead of cutting it at the limit.`
						)
					]
				: []
		);
	}
};

const frenchMarksRule: RuleDefinition = {
	id: 'mxm.punctuation.french-marks',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: ['MXM-FR-I'],
	check(document, context) {
		if (language(context) !== 'fr') return [];
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, /[!:;]/gu).map((match) =>
				review(
					this,
					match,
					'Musixmatch does not use this mark in French lyrics.',
					'The French guide leaves out exclamation marks, colons and semicolons. Keep the mark only if it is part of a song title that is sung.'
				)
			)
		);
	}
};

const frenchQuestionSpaceRule: RuleDefinition = {
	id: 'mxm.punctuation.french-question-space',
	version: 1,
	defaultSeverity: 'warning',
	sourceIds: ['MXM-FR-I'],
	fixability: 'preview',
	check(document, context) {
		if (language(context) !== 'fr') return [];
		return lyrics(document).flatMap((line) =>
			frenchQuestionSpacingEdits(line.text, line.from).map((match) =>
				preview(
					this,
					context,
					match,
					'Remove the space before this question mark.',
					'In French, Musixmatch puts the question mark right after the word. Other French texts often have a space there.',
					'Remove the space',
					''
				)
			)
		);
	}
};

const frenchElisionRule: RuleDefinition = {
	id: 'mxm.spelling.french-elision',
	version: 1,
	defaultSeverity: 'suggestion',
	sourceIds: ['MXM-FR-Q'],
	fixability: 'preview',
	check(document, context) {
		if (language(context) !== 'fr') return [];
		return lyrics(document).flatMap((line) =>
			matchesOutsideMarkup(line, /(?<!\p{L})y['’]\s*a(?!\p{L})/giu).map((match) =>
				preview(
					this,
					context,
					match,
					'Write “y a” without an apostrophe.',
					'The French FAQ writes this spoken form as “y a.” Keep the apostrophe if it is part of a quoted name or in another language.',
					'Use y a',
					match.text[0] === 'Y' ? 'Y a' : 'y a'
				)
			)
		);
	}
};

const japaneseWidthRule: RuleDefinition = {
	id: 'mxm.punctuation.japanese-width',
	version: 1,
	defaultSeverity: 'suggestion',
	sourceIds: ['MXM-JA-Q'],
	fixability: 'preview',
	check(document, context) {
		if (language(context) !== 'ja') return [];
		return lyrics(document).flatMap((line) =>
			japanesePunctuationEdits(line.text, line.from).flatMap((match) => {
				const insert = match.insert;
				return [
					preview(
						this,
						context,
						match,
						'This mark has a different width from the character before it.',
						'In Japanese, Musixmatch uses full-width marks (！ ？) after full-width characters and half-width marks (! ?) after half-width characters. The fix changes only this mark.',
						`Use ${insert}`,
						insert
					)
				];
			})
		);
	}
};

/** What `languagePolicyGaps` records for the assistant, in a transcriber's words. */
const uncheckedDetails = {
	ar: 'how to write numbers, dialect words and special spellings in Arabic',
	ko: 'how to write numbers, spaces, shortened words and Latin letters in Korean'
} as const;

const sourceCoverageRule: RuleDefinition = {
	id: 'mxm.policy.language-coverage',
	version: 1,
	defaultSeverity: 'manual-review',
	sourceIds: ['MXM-INSIGHTS', 'MXM-FAQ', 'MXM-ROM'],
	settlesOn: 'document',
	check(document, context) {
		const lang = language(context);
		if ((lang !== 'ar' && lang !== 'ko') || !document.text.trim()) return [];
		const ranges = [...(context.languageRanges ?? [])].sort((a, b) => a.from - b.from);
		const declared = ranges.find((range) => profileLanguage(range.language) === lang);
		let anchor = declared ? { from: declared.from, to: declared.to } : undefined;
		if (!anchor) {
			for (const line of lyrics(document)) {
				let from = line.from;
				for (const range of ranges) {
					if (range.from <= from && from < range.to) from = range.to;
				}
				if (from < line.to) {
					anchor = {
						from,
						to: Math.min(line.to, ranges.find((range) => from < range.from)?.from ?? line.to)
					};
					break;
				}
			}
		}
		if (!anchor) return [];
		return [
			review(
				this,
				anchor,
				'LyricLint has fewer Musixmatch checks for this language.',
				`LyricLint has not found Musixmatch rules for ${uncheckedDetails[lang]}, so check those yourself. The general Musixmatch checks still run. This does not mean that something is wrong with your lyrics.`
			)
		];
	}
};

/** These checks have identical policy, wording and edits in every language family. */
export const languageIndependentMusixmatchRules: ReadonlySet<RuleDefinition> = new Set([
	labelsRule,
	repetitionRule,
	censorRule,
	soundRule,
	stanzaRule,
	terminalRule,
	repeatedMarksRule,
	interruptionRule
]);

export const musixmatchRules: readonly RuleDefinition[] = [
	labelsRule,
	repetitionRule,
	censorRule,
	soundRule,
	unknownRule,
	stanzaRule,
	lineInitialRule,
	sentenceRule,
	expressiveCaseRule,
	parentheticalRule,
	terminalRule,
	repeatedMarksRule,
	interruptionRule,
	numericRule,
	standardizedRule,
	speechRule,
	instrumentalRule,
	spanishPlacementRule,
	spanishAcronymRule,
	spanishAccentsRule,
	lineLengthRule,
	frenchMarksRule,
	frenchQuestionSpaceRule,
	frenchElisionRule,
	japaneseWidthRule,
	sourceCoverageRule
];
