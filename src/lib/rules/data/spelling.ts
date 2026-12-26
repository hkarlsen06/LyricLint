import { isEnglishLanguage, resolveLanguageTag } from '#lib/languages/registry.js';

export type SpellingContextGate =
	| 'general'
	| 'american-english'
	| 'cousin-meaning'
	| 'because-meaning'
	| 'tool-meaning'
	| 'you-or-your-meaning'
	| 'percocet-meaning'
	| 'pronunciation'
	| 'line-position'
	| 'money-meaning'
	| 'accepted-variant';

interface SpellingLookupContext {
	language: string;
}

interface SpellingMatchContext extends SpellingLookupContext {
	text: string;
	from: number;
	to: number;
	match: string;
}

export interface StandardizedSpelling {
	preferred: readonly string[];
	alternates: readonly string[];
	/**
	 * Curated, unambiguous transcription mistakes that are not themselves
	 * listed as alternates in the reviewed Genius guidance.
	 */
	commonMisspellings?: readonly string[];
	/**
	 * Detect a single insertion, deletion, substitution, or adjacent
	 * transposition around this preferred form. This is deliberately opt-in:
	 * short forms and preferred words with common one-edit neighbours would
	 * otherwise turn ordinary lyrics into spelling findings.
	 */
	fuzzy?: boolean;
	/** Real or intentionally stylized one-edit neighbours that must stay untouched. */
	fuzzyExceptions?: readonly string[];
	contextGate: SpellingContextGate;
	safe: boolean;
	pattern?: RegExp;
	exceptionDescription?: string;
	isException?: (context: SpellingMatchContext) => boolean;
	isSufficientContext?: (context: SpellingMatchContext) => boolean;
	resolvePreferred?: (context: SpellingMatchContext) => string;
	/** The gate for one occurrence that could mean something else, so its fix asks. */
	uncertainMeaning?: (context: SpellingMatchContext) => SpellingContextGate | undefined;
}

interface SpellingCandidate {
	from: number;
	to: number;
	found: string;
	replacement: string;
	contextGate: SpellingContextGate;
	safe: boolean;
	fuzzy: boolean;
}

const word = (source: string): RegExp =>
	new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`, 'giu');

function nearby(context: SpellingMatchContext, radius = 36): string {
	return context.text
		.slice(Math.max(0, context.from - radius), Math.min(context.text.length, context.to + radius))
		.toLowerCase();
}

function isLineStart(context: SpellingMatchContext): boolean {
	return /(?:^|\n)[\s([{"“”«»„']*$/u.test(textBefore(context));
}

export function preserveSimpleCase(found: string, preferred: string): string {
	if (found === found.toUpperCase() && /\p{L}/u.test(found)) {
		return preferred.toUpperCase();
	}
	const first = found.match(/\p{L}/u)?.[0];
	if (first && first === first.toUpperCase()) {
		const index = preferred.search(/\p{L}/u);
		return index < 0
			? preferred
			: `${preferred.slice(0, index)}${preferred[index]?.toUpperCase()}${preferred.slice(index + 1)}`;
	}
	return preferred;
}

function normalizedSpelling(value: string): string {
	return value.normalize('NFC').toLocaleLowerCase('en').replaceAll('’', "'");
}

/** Languages whose dictionaries list the form as a word or interjection of their own. */
const ownInterjections = new Map([
	['ay', ['es']],
	['ei', ['de', 'pt']],
	['ey', ['de', 'es', 'sv']]
]);

/**
 * Whether a short `ayy`-family form is sufficiently certain in this language.
 * German `ey` and Portuguese `ei` are those languages' own interjections, so
 * rewriting them would replace a correct word. `ei` is also the Norwegian
 * article, where a comma immediately after it supplies the missing interjection
 * context. A form joined by a hyphen is one syllable of a longer run, as in the
 * yodel `lay-ee-ay`, and `Aye aye, captain` is the sailor's yes.
 */
function hasSufficientAyyContext(context: SpellingMatchContext): boolean {
	const found = normalizedSpelling(context.match);
	const language = resolveLanguageTag(context.language);
	const before = context.text.slice(0, context.from);
	const after = context.text.slice(context.to);

	if (before.endsWith('-') || after.startsWith('-')) return false;
	if (ownInterjections.get(found)?.includes(language)) return false;
	if (found === 'ei' && language === 'no') return after.startsWith(',');
	if (found === 'aye') {
		return !/^(?:,?\s+aye)?,?\s+(?:captain|cap'n|sir|skipper)(?![\p{L}\p{N}_])/iu.test(after);
	}
	return true;
}

const contractedSubject =
	"(?:i|you|we|they|he|she|it|that|there|what|who|nobody|everybody|everything|nothing)['’](?:m|re|ve|ll|d|s)";
/** The line before the match, with markup blanked and offsets kept. */
function textBefore(context: SpellingMatchContext): string {
	return context.text.slice(0, context.from).replace(/<[^>]*>/gu, (tag) => ' '.repeat(tag.length));
}

const opensClause = /(?:^|[,;:.!?\u2014\u2013([{"“«„])\s*$/u;
/** Words that can only open a clause, so `cause` in front of them is “because.” */
const subjectFollows = new RegExp(
	`^\\s+(?:${contractedSubject}|i|we|they|he|she)(?![\\p{L}\\p{N}_'’])`,
	'iu'
);
/** Words that open a clause after `Cause` where the line or phrase starts with it. */
const clauseFollows =
	/^\s+(?:you(?!\s+(?:pain|harm|trouble|grief|hurt|to|no|so|such|any|nothing)(?![\p{L}\p{N}_]))|it(?!\s+to(?![\p{L}\p{N}_]))|there|if|when|nobody|everybody|baby)(?![\p{L}\p{N}_'’])/iu;
/** What the verb does to someone at the start of a phrase: `cause you tears`, `cause there to be`. */
const verbObjectFollows =
	/^\s+(?:you|it|there|nobody|everybody|baby)\s+(?:to|an?|the|more|less|much|endless|all\s+(?:this|that|these|those|the|kinds?|sorts?)|pain|harm|trouble|grief|sorrow|heartaches?|heartbreak|misery|problems?|shame|tears|stress|damage|distress|suffering|anguish|agony|sadness|worry)(?![\p{L}\p{N}_'’])/iu;
/** `Give me cause`, where the word after the person is the noun. */
const giftPrecedes = /(?<![\p{L}\p{N}_'’])(?:give|gives|gave|given|giving)\s+\p{L}+\s+$/iu;
/** What stands in front of the noun or the verb: `the cause we share`, `they cause it`. */
const nounOrVerbPrecedes =
	/(?<![\p{L}\p{N}_'’])(?:the|a|an|my|your|his|her|its|our|their|this|that|no|any|every|each|one|some|same|good|great|just|lost|worthy|noble|common|main|only|real|root|whose|which|what|of|for|to|do|does|did|not|never|will|would|can|could|may|might|must|shall|should|\p{L}+n['’]t)\s+$/iu;

/** A described noun: `a righteous cause I'd die for`, `this truly hopeless cause`. */
const describedNounPrecedes =
	/(?<![\p{L}\p{N}_'’])(?:the|a|an|my|your|his|her|its|our|their|this|that|any|every|each|one|some)\s+(?:[\p{L}'’-]+\s+)?(?:\p{L}{3,}(?:ous|ful|less|able|ible)|holy|sacred|losing|higher|greater|bigger|better)\s+$/iu;
/** Words that neither describe the noun nor govern the verb, so only “because” is left. */
const rulesOutNounAndVerb =
	/(?<![\p{L}\p{N}_'’])(?:me|him|them|us|it|mine|yours|hers|ours|theirs|\p{L}+sel(?:f|ves)|now|then|here|too|though|tonight|today|tomorrow|yesterday|night|day|again|away|down|up|out|off|in|on|over|back|home|around|alone|anymore|anyway)\s+$/iu;

/**
 * Whether `cause` stands for “because.” The word is also an everyday noun and
 * verb, so a line has to show the conjunction: a subject after it, and nothing
 * in front that makes it a noun or a verb.
 */
function isCauseConjunction(context: SpellingMatchContext): boolean {
	const before = textBefore(context);
	const after = context.text.slice(context.to);
	if (opensClause.test(before)) return subjectFollows.test(after) || clauseFollows.test(after);
	return (
		subjectFollows.test(after) &&
		!nounOrVerbPrecedes.test(before) &&
		!describedNounPrecedes.test(before)
	);
}

/**
 * Whether `cause` could still be the noun or the verb: `a burning cause we
 * share`, `the trouble you cause I forgive`. No list of adjectives is complete,
 * and a safe fix is applied in bulk, so it takes a word that rules both out.
 * At the start of a phrase only the verb is left to rule out.
 */
function isCauseUncertain(context: SpellingMatchContext): boolean {
	const before = textBefore(context);
	if (opensClause.test(before)) return verbObjectFollows.test(context.text.slice(context.to));
	return !rulesOutNounAndVerb.test(before) || giftPrecedes.test(before);
}

/** Whether two strings are one typo apart, including an adjacent transposition. */
function isSingleEditApart(source: readonly string[], target: readonly string[]): boolean {
	const lengthDifference = source.length - target.length;
	if (Math.abs(lengthDifference) > 1 || (source.length === 0 && target.length === 0)) {
		return false;
	}

	if (lengthDifference === 0) {
		const differences: number[] = [];
		for (let index = 0; index < source.length; index += 1) {
			if (source[index] !== target[index]) {
				differences.push(index);
				if (differences.length > 2) {
					return false;
				}
			}
		}
		if (differences.length === 1) {
			return true;
		}
		return (
			differences.length === 2 &&
			differences[1] === differences[0] + 1 &&
			source[differences[0]] === target[differences[1]] &&
			source[differences[1]] === target[differences[0]]
		);
	}

	const longer = lengthDifference > 0 ? source : target;
	const shorter = lengthDifference > 0 ? target : source;
	let longerIndex = 0;
	let shorterIndex = 0;
	let skipped = false;
	while (longerIndex < longer.length && shorterIndex < shorter.length) {
		if (longer[longerIndex] === shorter[shorterIndex]) {
			longerIndex += 1;
			shorterIndex += 1;
			continue;
		}
		if (skipped) {
			return false;
		}
		skipped = true;
		longerIndex += 1;
	}
	return true;
}

const fuzzyWord = /['’]?[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*'?/gu;

/**
 * Reviewed spelling table. Empty alternate lists intentionally encode accepted,
 * pronunciation-dependent forms so callers do not infer a replacement.
 */
export const standardizedSpellings: readonly StandardizedSpelling[] = [
	{
		preferred: ["I'ma"],
		alternates: ["I'mma", 'Ima', 'Imma'],
		commonMisspellings: ["im'a"],
		fuzzy: true,
		fuzzyExceptions: ["I'm", 'Irma'],
		contextGate: 'general',
		safe: true,
		pattern: word("I'mma|Im'a|Ima|Imma"),
		// `imma` is Swedish for the fog on a window, and `ima` is an Italian and
		// Danish dictionary word. Elsewhere the form is only ever the English one.
		isSufficientContext: (context) =>
			context.match.includes("'") ||
			!['sv', 'it', 'da'].includes(resolveLanguageTag(context.language))
	},
	{
		preferred: ["'cause"],
		alternates: ['cause', 'cos'],
		commonMisspellings: ['coz', 'couse'],
		fuzzy: true,
		contextGate: 'general',
		safe: true,
		// The trailing lookahead refuses an apostrophe as well as a letter, so the
		// Italian elision `cos'è` is excluded by shape rather than by the language
		// gate below: a token that carries its own apostrophe is not this word.
		pattern: new RegExp(
			"(?<![\\p{L}\\p{N}_'’])(?:cause|couse|cos|coz)(?![\\p{L}\\p{N}_'’])",
			'giu'
		),
		// English only. This is a safe fix, so an ungated match rewrites correct
		// lyrics mechanically: `cause` is an ordinary French noun (`à cause de`),
		// and what the entry states is an English elision spelling rather than a
		// transcription convention that holds in every language.
		exceptionDescription: '`cause` remains valid as the noun or the verb.',
		isSufficientContext: (context) =>
			isEnglishLanguage(context.language) &&
			(normalizedSpelling(context.match) !== 'cause' || isCauseConjunction(context)),
		uncertainMeaning: (context) =>
			normalizedSpelling(context.match) === 'cause' && isCauseUncertain(context)
				? 'because-meaning'
				: undefined
	},
	{
		preferred: ["'cause"],
		alternates: ['cuz'],
		contextGate: 'cousin-meaning',
		safe: false,
		pattern: word('cuz'),
		exceptionDescription: '`cuz` remains valid when it means cousin.',
		isException: (context) =>
			/\b(?:my|your|his|her|our|their|little|big|favorite|favourite)\s+$/iu.test(
				context.text.slice(0, context.from)
			),
		isSufficientContext: (context) =>
			isEnglishLanguage(context.language) &&
			/^cuz\s+(?:i|you|we|they|he|she|it|the|a|an)\b/iu.test(context.text.slice(context.from))
	},
	{
		preferred: ['okay'],
		alternates: ['ok', 'O.K.'],
		commonMisspellings: ['okey'],
		fuzzy: true,
		fuzzyExceptions: ['kay', 'oaky', 'oka', 'tokay'],
		contextGate: 'general',
		safe: true,
		pattern: word('O\\.K\\.|okey|ok'),
		// English only, for `'cause`'s reason: `ok` is written as `ok` in every
		// reviewed pack and `okey` is an accepted Spanish spelling, so a safe fix
		// here rewrites lyrics that were already right.
		isSufficientContext: (context) => isEnglishLanguage(context.language),
		resolvePreferred: (context) => (isLineStart(context) ? 'Okay' : 'okay')
	},
	{
		preferred: ["'til"],
		alternates: ['til'],
		contextGate: 'american-english',
		safe: false,
		pattern: new RegExp("(?<![\\p{L}\\p{N}_'’])til(?![\\p{L}\\p{N}_])", 'giu'),
		exceptionDescription: 'British English uses `till` and is not rewritten.',
		isSufficientContext: (context) => /^en-us$/iu.test(context.language)
	},
	{
		preferred: ['tryna'],
		alternates: ['trynna'],
		commonMisspellings: ['tryina'],
		fuzzy: true,
		fuzzyExceptions: ['Trina'],
		contextGate: 'general',
		safe: true,
		pattern: word('trynna|tryina')
	},
	{
		preferred: ['ayy'],
		alternates: ['aye', 'ay'],
		commonMisspellings: ['ey', 'eyy', 'ei', 'eii', 'ayee', 'ayyy'],
		contextGate: 'general',
		safe: true,
		pattern: word('ay{3,}|ayee|aye|ay|e(?:y+|i+)'),
		// Per match rather than per entry: only actual language collisions are
		// withheld. Ungated, this safe fix turned Norwegian `ei jente` into
		// `ayy jente` under `Fix N automatically`.
		isSufficientContext: hasSufficientAyyContext
	},
	{
		preferred: ['ho'],
		alternates: ['hoe'],
		contextGate: 'tool-meaning',
		safe: false,
		pattern: word('hoe'),
		exceptionDescription: '`hoe` remains valid for the gardening tool or its use.',
		isException: (context) =>
			/\b(?:garden|gardening|soil|weeds?|handle|blade|dig|row|field|farm)\b/u.test(nearby(context)),
		isSufficientContext: (context) =>
			/\b(?:know|hate|love|see|saw|with)\s+(?:that|this)\s+hoe\b/u.test(nearby(context)) ||
			/\bcall(?:ed|ing)?\s+\S+\s+(?:a|the)\s+hoe\b/u.test(nearby(context))
	},
	{
		preferred: ['though'],
		alternates: ['tho'],
		commonMisspellings: ['thoe', 'thogh', 'thoug'],
		contextGate: 'general',
		safe: true,
		pattern: word('thoe|thogh|thoug|tho')
	},
	{
		preferred: ['ya'],
		alternates: ['yah'],
		contextGate: 'you-or-your-meaning',
		safe: false,
		pattern: word('yah'),
		exceptionDescription: '`yah` remains valid when it means yeah or yes.',
		isSufficientContext: (context) =>
			/\b(?:tell|told|see|saw|hear|heard|love|need|want|miss|got|with|for)\s+yah\b/u.test(
				nearby(context)
			)
	},
	{
		preferred: ["y'all"],
		alternates: ['ya’ll'],
		commonMisspellings: ['yall', "ya'll"],
		fuzzy: true,
		contextGate: 'general',
		safe: true,
		pattern: word("ya’ll|ya'll|yall")
	},
	{
		preferred: ['skrrt'],
		alternates: ['skrt'],
		fuzzy: true,
		fuzzyExceptions: ['skirt'],
		contextGate: 'general',
		safe: true,
		pattern: word('skrt')
	},
	{
		preferred: ["Perc'", 'Perky'],
		alternates: ['Perk', 'Percy'],
		contextGate: 'percocet-meaning',
		safe: false,
		pattern: word('Perk|Percy'),
		exceptionDescription: 'The replacement applies only when the word refers to Percocet.',
		isSufficientContext: (context) =>
			/\b(?:percocet|pill|pills|pop|popped|dose|high)\b/u.test(nearby(context))
	},
	{
		preferred: ['bougie'],
		alternates: ['boujee', 'boujie'],
		commonMisspellings: ['bougi', 'bougy', 'bouji', 'bourgie'],
		fuzzy: true,
		fuzzyExceptions: ['boogie', 'bogie', 'bouge'],
		contextGate: 'general',
		safe: true,
		pattern: word('boujee|boujie|bourgie|bougi|bougy|bouji')
	},
	{
		preferred: ['shawty', 'shorty'],
		alternates: [],
		contextGate: 'pronunciation',
		safe: false,
		exceptionDescription: 'Both forms are accepted according to pronunciation.'
	},
	{
		preferred: ["lil'"],
		alternates: ['lil', "li'l"],
		contextGate: 'general',
		safe: true,
		// An elision apostrophe on either side belongs to the form: `'lil` is
		// matched whole so the fix rewrites it to `lil'` instead of stacking a
		// second apostrophe beside one the pattern could not see, and `lil'` is
		// already the preferred spelling.
		pattern: new RegExp("(?<![\\p{L}\\p{N}_'’])['’]?(?:li'l|lil)(?![\\p{L}\\p{N}_'’])", 'giu')
	},
	{
		preferred: ['woah'],
		alternates: ['whoa'],
		commonMisspellings: ['whoah', 'whao', 'woa'],
		contextGate: 'general',
		safe: true,
		pattern: word('whoah|whoa|whao|woa')
	},
	{
		preferred: ['dog'],
		alternates: ['dawg'],
		contextGate: 'pronunciation',
		safe: false,
		pattern: word('dawg')
	},
	{
		preferred: ['chopper'],
		alternates: ['choppa'],
		commonMisspellings: ['choper'],
		fuzzy: true,
		fuzzyExceptions: ['chopped', 'shopper', 'copper', 'hopper', 'chipper', 'cropper', 'whopper'],
		contextGate: 'pronunciation',
		safe: false,
		pattern: word('choppa|choper'),
		// French `choper` is the verb for catching or grabbing something.
		isSufficientContext: (context) =>
			normalizedSpelling(context.match) !== 'choper' || isEnglishLanguage(context.language)
	},
	{
		preferred: ['oughta'],
		alternates: ['oughtta'],
		fuzzy: true,
		fuzzyExceptions: ['ought', 'oughts'],
		contextGate: 'general',
		safe: true,
		pattern: word('oughtta')
	},
	{
		preferred: ['naive'],
		alternates: ['naïve'],
		commonMisspellings: ['naieve', 'niaive', 'neive'],
		fuzzy: true,
		fuzzyExceptions: ['waive', 'native', 'nave'],
		contextGate: 'general',
		safe: true,
		pattern: word('naïve|naieve|niaive|neive'),
		// English only. Dropping the diaeresis is an English preference, and the
		// form this entry rewrites first, `naïve`, is the correct French
		// spelling, so a safe fix in a French draft is the corruption itself.
		isSufficientContext: (context) => isEnglishLanguage(context.language)
	},
	{
		preferred: ['cliché'],
		alternates: ['cliche'],
		commonMisspellings: ['clichè', 'clichê', 'clichee'],
		fuzzy: true,
		contextGate: 'general',
		safe: true,
		pattern: word('clichee|cliche|clichè|clichê'),
		// `clichê` is the Brazilian Portuguese spelling.
		isSufficientContext: (context) => resolveLanguageTag(context.language) !== 'pt'
	},
	{
		preferred: ['alright', 'all right'],
		alternates: [],
		contextGate: 'accepted-variant',
		safe: false,
		exceptionDescription: 'Both forms are accepted.'
	},
	{
		preferred: ['a.k.a.', 'a.k.a.s'],
		alternates: ['AKA', 'AKAs', 'A.K.A', 'A.K.A.s'],
		contextGate: 'line-position',
		safe: false,
		pattern: new RegExp(
			'(?<![\\p{L}\\p{N}_])(?:A\\.K\\.A\\.s|A\\.K\\.A|AKAs|AKA)(?![\\p{L}\\p{N}_.])',
			'giu'
		),
		resolvePreferred: (context) => {
			if (isLineStart(context)) {
				return context.match.toLowerCase().endsWith('s') ? 'A.K.A.s' : 'A.K.A.';
			}
			return context.match.toLowerCase().endsWith('s') ? 'a.k.a.s' : 'a.k.a.';
		}
	},
	{
		preferred: ['GOAT', 'GOATs'],
		alternates: ['G.O.A.T.', 'G.O.A.T.s'],
		commonMisspellings: ['G.O.A.T', 'G.O.A.Ts'],
		contextGate: 'general',
		safe: true,
		pattern: word('G\\.O\\.A\\.T(?:\\.s|s|\\.)?'),
		resolvePreferred: (context) => (context.match.toLowerCase().endsWith('s') ? 'GOATs' : 'GOAT')
	},
	{
		preferred: ['VIP', 'VIPs'],
		alternates: ['V.I.P.', 'V.I.P.s'],
		commonMisspellings: ['vip', 'vips', 'V.I.P', 'V.I.Ps'],
		contextGate: 'general',
		safe: true,
		pattern: word('V\\.I\\.P(?:\\.s|s|\\.)?|VIPs?'),
		resolvePreferred: (context) => (context.match.toLowerCase().endsWith('s') ? 'VIPs' : 'VIP')
	},
	{
		preferred: ['ASAP'],
		alternates: ['A.S.A.P.'],
		commonMisspellings: ['asap', 'A.S.A.P'],
		contextGate: 'general',
		safe: true,
		pattern: word('A\\.S\\.A\\.P\\.?|ASAP'),
		exceptionDescription: 'A$AP performer names remain unchanged.',
		isException: (context) => /\ba\$ap\b/iu.test(nearby(context)),
		resolvePreferred: (context) =>
			/^\s+(?:rocky|ferg|mob|nast|twelvyy|ant|illz)\b/iu.test(context.text.slice(context.to))
				? 'A$AP'
				: 'ASAP'
	},
	{
		preferred: ['cream'],
		alternates: ['CREAM', 'C.R.E.A.M.'],
		commonMisspellings: ['creem'],
		contextGate: 'money-meaning',
		safe: false,
		pattern: new RegExp(
			'(?<![\\p{L}\\p{N}_])(?:C\\.R\\.E\\.A\\.M\\.|CREAM|creem)(?![\\p{L}\\p{N}_])',
			'giu'
		),
		exceptionDescription: 'Keep C.R.E.A.M. when naming the Wu-Tang Clan song.',
		isException: (context) => /\b(?:wu-tang|wu tang|song|track)\b/u.test(nearby(context)),
		isSufficientContext: (context) =>
			/\b(?:money|cash|dollars?|bands?|stacks?|paid|pay|rich)\b/u.test(nearby(context)),
		resolvePreferred: (context) => (/^Cre[ae]m$/u.test(context.match) ? 'Cream' : 'cream')
	},
	{
		preferred: ['HAM'],
		alternates: ['H.A.M.'],
		commonMisspellings: ['H.A.M'],
		contextGate: 'general',
		safe: true,
		pattern: word('H\\.A\\.M\\.?')
	}
];

const fuzzySpellings = standardizedSpellings.flatMap((spelling) => {
	if (!spelling.fuzzy) return [];
	return [
		{
			spelling,
			preferred: spelling.preferred.map((value) => ({
				value,
				characters: Array.from(normalizedSpelling(value))
			})),
			excluded: new Set(
				[...spelling.preferred, ...spelling.alternates, ...(spelling.fuzzyExceptions ?? [])].map(
					normalizedSpelling
				)
			)
		}
	];
});

// A one-edit candidate can differ by at most one Unicode code point. Index
// once so a cold token visits only the preferred forms it can possibly match.
const fuzzySpellingsByLength = new Map<
	number,
	{ spelling: StandardizedSpelling; value: string; characters: string[]; excluded: Set<string> }[]
>();
for (const { spelling, preferred, excluded } of fuzzySpellings) {
	for (const candidate of preferred) {
		for (
			let length = candidate.characters.length - 1;
			length <= candidate.characters.length + 1;
			length += 1
		) {
			const bucket = fuzzySpellingsByLength.get(length) ?? [];
			bucket.push({ spelling, ...candidate, excluded });
			fuzzySpellingsByLength.set(length, bucket);
		}
	}
}

interface FuzzyMatch {
	spelling: StandardizedSpelling;
	preferred: string;
}

function uniqueFuzzyMatch(word: string): FuzzyMatch | null {
	const normalized = normalizedSpelling(word);
	const characters = Array.from(normalized);
	let found: FuzzyMatch | null = null;
	for (const candidate of fuzzySpellingsByLength.get(characters.length) ?? []) {
		if (candidate.excluded.has(normalized)) continue;
		// `choppers` and `clichés` are the preferred word in the plural.
		if (normalized === `${normalizedSpelling(candidate.value)}s`) continue;
		if (!isSingleEditApart(characters, candidate.characters)) continue;
		if (found) return null;
		found = { spelling: candidate.spelling, preferred: candidate.value };
	}
	return found;
}

function htmlTokenRanges(text: string): Array<{ from: number; to: number }> {
	return Array.from(text.matchAll(/<[^>]*>/gu), (match) => ({
		from: match.index,
		to: match.index + match[0].length
	}));
}

function intersectsHtml(
	range: { from: number; to: number },
	htmlRanges: readonly { from: number; to: number }[]
): boolean {
	return htmlRanges.some((html) => range.from < html.to && html.from < range.to);
}

// Each lookup depends only on this line and its language. Keep the stored
// candidates private: callers receive fresh objects so edits to their result
// cannot poison the next revision. Both entry count and line length are bounded.
const spellingCandidateCache = new Map<string, readonly SpellingCandidate[]>();
const SPELLING_CACHE_LIMIT = 1_000;
const SPELLING_CACHE_MAX_LINE_LENGTH = 2_048;

/** Find sufficiently certain reviewed spelling candidates without touching literal HTML tags. */
export function lookupSpellingCandidates(
	text: string,
	context: SpellingLookupContext
): SpellingCandidate[] {
	const cacheable = text.length <= SPELLING_CACHE_MAX_LINE_LENGTH && context.language.length <= 64;
	const key = cacheable ? JSON.stringify([context.language, text]) : '';
	const cached = cacheable ? spellingCandidateCache.get(key) : undefined;
	if (cached) return cached.map((candidate) => ({ ...candidate }));
	const candidates = computeSpellingCandidates(text, context);
	if (cacheable) {
		if (spellingCandidateCache.size >= SPELLING_CACHE_LIMIT) spellingCandidateCache.clear();
		spellingCandidateCache.set(
			key,
			candidates.map((candidate) => ({ ...candidate }))
		);
	}
	return candidates;
}

function computeSpellingCandidates(
	text: string,
	context: SpellingLookupContext
): SpellingCandidate[] {
	const candidates: SpellingCandidate[] = [];
	const htmlRanges = htmlTokenRanges(text);

	for (const spelling of standardizedSpellings) {
		if (!spelling.pattern) {
			continue;
		}

		for (const match of text.matchAll(spelling.pattern)) {
			const from = match.index;
			const to = from + match[0].length;
			if (intersectsHtml({ from, to }, htmlRanges)) {
				continue;
			}

			const matchContext: SpellingMatchContext = {
				...context,
				text,
				from,
				to,
				match: match[0]
			};
			if (spelling.isException?.(matchContext)) {
				continue;
			}
			if (spelling.isSufficientContext && !spelling.isSufficientContext(matchContext)) {
				continue;
			}

			const preferred =
				spelling.resolvePreferred?.(matchContext) ??
				preserveSimpleCase(match[0], spelling.preferred[0] ?? match[0]);
			if (preferred === match[0]) {
				continue;
			}
			const uncertain = spelling.uncertainMeaning?.(matchContext);
			candidates.push({
				from,
				to,
				found: match[0],
				replacement: preferred,
				contextGate: uncertain ?? spelling.contextGate,
				safe: spelling.safe && uncertain === undefined,
				fuzzy: false
			});
		}
	}

	// A fuzzy candidate is a guess that a word is a one-edit typo of an English
	// form, and the guess only holds where the selected language says the words
	// are English. Norwegian “tryne” is one edit from “tryna” and a typo of
	// nothing. The exact patterns above still match in every language, because
	// somebody who typed “trynna” typed the English form wherever they typed it.
	if (isEnglishLanguage(context.language)) {
		const occupiedRanges = new Set(
			candidates.map((candidate) => `${candidate.from}:${candidate.to}`)
		);
		for (const match of text.matchAll(fuzzyWord)) {
			const from = match.index;
			const to = from + match[0].length;
			if (intersectsHtml({ from, to }, htmlRanges) || occupiedRanges.has(`${from}:${to}`)) {
				continue;
			}

			const matchResult = uniqueFuzzyMatch(match[0]);
			if (!matchResult) continue;
			const { spelling, preferred } = matchResult;
			const replacement = preserveSimpleCase(match[0], preferred);
			candidates.push({
				from,
				to,
				found: match[0],
				replacement,
				contextGate: spelling.contextGate,
				safe: false,
				fuzzy: true
			});
		}
	}

	return candidates.sort((left, right) => left.from - right.from || left.to - right.to);
}
