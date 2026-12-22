/**
 * The Harper lints LyricLint runs. Every other lint is off, including any a
 * Harper upgrade adds.
 *
 * Harper proofreads prose, where the writer owns every word. A transcriber owns
 * only the spelling: the words, the grammar and the dialect belong to the
 * singer, and the guidelines keep them as sung. So a lint is listed only when
 * the mistake it finds is one a typist makes and a listener cannot hear: two
 * words that sound alike (`your` / `you're`), or a slip of the keys. A lint
 * whose correction would be sung differently (`a hour`, `he pull up`), or that
 * prefers one style over another, stays off however well it works on prose.
 *
 * `harper.test.ts` checks every name against the real engine.
 */
export const lyricHarperLints: readonly string[] = [
	'SpellCheck',

	// A slip that repeats, splits or joins a word, or misses a capital.
	'IAm',
	'OpenCompounds',
	'OnTopOf',
	'AsLongAs',
	'ForALongTime',
	'ALongTime',
	'AfterAll',
	'EveryTime',
	'Everyday',
	'AllThough',
	'The',
	'TheMy',
	'RepeatedWords',
	'TransposedSpace',
	'CapitalizePersonalPronouns',
	'CommaFixes',
	'Holidays',
	'Months',
	'WrongApostrophe',
	'Anybody',
	'Anywhere',
	'Everybody',
	'Everywhere',
	'InThe',
	'Instead',
	'Itself',
	'Myself',
	'Nobody',
	'Nothing',
	'Nowhere',
	'Somebody',
	'Somehow',
	'Someone',
	'Somewhere',
	'Without',
	'Yourself',

	// A slip that lands on another real word.
	'ApartFrom',
	'AtLeasToLeast',
	'AtLestToLeast',
	'BeenThere',
	'BetterOffPhrase',
	'BetterOffWith',
	'Bought',
	'CanBeSeen',
	'Cant',
	'CantWay',
	'ColdModalTypo',
	'Didnt',
	'EverEvery',
	'EverSince',
	'FindFine',
	'ForNoun',
	'GoingTo',
	'HowMach',
	'MoreThatLikely',
	'MyHouse',
	'NeedHelp',
	'NotIn',
	'NotTo',
	'NowWay',
	'OnSecondThought',
	'PleasRequestVerb',
	'PronounVerbAgreement',
	'QuiteQuiet',
	'RallyToReally',
	'ThatThan',
	'ThesesThese',
	'ThingThink',
	'ThoughThought',
	'ThoughtProcess',
	'WereWhere',
	'WokVerbTypo',

	// Two words that sound alike.
	'APart',
	'AllIntentsAndPurposes',
	'AllReady',
	'BanTogether',
	'BareInMind',
	'BatedBreath',
	'BeckAndCall',
	'BoarderBorder',
	'CaseInPoint',
	'CautionaryTale',
	'CoursingThroughVeins',
	'DoToDueTo',
	'DoesOrDose',
	'DueDiligence',
	'EachAndEveryOne',
	'EachOthersPossessive',
	'EggYolk',
	'ElsePossessive',
	'ExtendOrExtent',
	'FreeRein',
	'HadOf',
	'HalfAnHour',
	'Haphazard',
	'HavePassed',
	'HeartToHeard',
	'InDueCourse',
	'ItsContraction',
	'KindSortOf',
	'KnowNothingVerb',
	'MakeDoWith',
	'MayOfPronoun',
	'ModalOf',
	'NounVerbConfusion',
	'OfCourse',
	'OutOfSync',
	'Payed',
	'PeaceOfMind',
	'PedalToTheMetal',
	'PeekBehindTheCurtain',
	'PiqueInterest',
	'PrayingMantis',
	'SeamToSeem',
	'SneakPeekPreview',
	'SomebodyElses',
	'SoughtAfter',
	'SpinalChord',
	'StrikeChord',
	'SupposedTo',
	'TheWhetherWeather',
	'TheirToThere',
	'TheirToTheyre',
	'ThenThan',
	'ThereOwn',
	'ThereToTheir',
	'Theres',
	'TheyreConfusions',
	'TheyreToTheir',
	'ThrowAway',
	'ToLoseTooLoose',
	'ToTooIdioms',
	'TooTo',
	'UseToUsedTo',
	'WasAloud',
	'WayTooAdjective',
	'WhetYourAppetite',
	'WinPrize',
	'WreakHavoc',
	'YourOutClauseAgreement',
	'YourPredicateAdjective'
];

/**
 * Words nobody repeats for effect, so a pair is a slip. Any other repeat (`na na`,
 * `run run`, `a a`) is as likely sung.
 */
const functionWords = new Set('the of to in on at for from with by and or my your'.split(' '));

export function isAccidentalRepeat(text: string): boolean {
	const [first, second, ...rest] = text.toLocaleLowerCase('en').split(/\s+/u);
	return rest.length === 0 && first === second && functionWords.has(first!);
}

const vowels = 'aeiouy';

/** Doubled vowels stay: `looove` is a drawn-out word, not a slip. */
function withoutDoubledConsonants(word: string): string {
	return word.replace(/([^aeiouy])\1+/gu, '$1');
}

/** The one letter `longer` has and `shorter` lacks, or `undefined` when they differ by more. */
function extraLetterIndex(longer: string, shorter: string): number | undefined {
	if (longer.length !== shorter.length + 1) return undefined;
	let index = 0;
	while (index < shorter.length && longer[index] === shorter[index]) index += 1;
	return longer.slice(index + 1) === shorter.slice(index) ? index : undefined;
}

/**
 * Whether `typed` is `known` with the kind of slip fingers make.
 *
 * An unknown word in a lyric is usually slang, a name or a sound, and those have
 * no list. What sets them apart is where they differ from the nearest known
 * word: a respelling changes how the word sounds, so it swaps a consonant
 * (`greazy`), adds one (`spitter`), changes the first vowel (`repping`) or the
 * ending (`hustla`), or draws a letter out (`soo`). A slip swaps two neighbours
 * (`freind`), drops or doubles a letter inside the word (`goverment`,
 * `tommorow`), keeps a silent `e` (`truely`), or confuses an unstressed vowel in
 * a long word (`seperate`). Short words are left alone unless two letters are
 * swapped: too many real words sit one letter away.
 */
export function isTypingSlip(typed: string, known: string): boolean {
	const word = typed.replaceAll('’', "'").toLocaleLowerCase('en');
	const target = known.replaceAll('’', "'").toLocaleLowerCase('en');
	// `december` for `December`. Short ones are more often a word in its own right.
	if (word === target) return typed === word && word.length >= 5;

	if (target.includes("'")) {
		// `dont`, `youre`, `thats`: a contraction without its apostrophe. A plain
		// possessive is a guess about grammar, not about this word.
		return (
			target.replaceAll("'", '') === word &&
			/(?:n't|'(?:re|ve|ll|d|m)|^(?:that|it|what|he|she|there|where|who|how|here|let)'s)$/u.test(
				target
			)
		);
	}
	if (word.length < 4 || !/^\p{L}+$/u.test(word) || !/^\p{L}+$/u.test(target)) return false;
	if (word.endsWith('in') && target === `${word}g`) return true;

	const differing = [...word].flatMap((letter, index) => (letter === target[index] ? [] : [index]));
	const [first = 0, second] = differing;
	const swapped =
		word.length === target.length &&
		differing.length === 2 &&
		second === first + 1 &&
		word[first] === target[second] &&
		word[second] === target[first];
	if (swapped) return true;

	if (word.length < 6 || word[0] !== target[0] || word.at(-1) !== target.at(-1)) return false;
	if (withoutDoubledConsonants(word) === withoutDoubledConsonants(target)) return true;
	if (extraLetterIndex(target, word) !== undefined) return true;
	const extra = extraLetterIndex(word, target);
	if (extra !== undefined) return word[extra] === 'e' && word[extra - 1] !== 'e';
	return (
		word.length === target.length &&
		word.length >= 7 &&
		differing.length === 1 &&
		vowels.includes(word[first]!) &&
		vowels.includes(target[first]!) &&
		/[aeiouy][^aeiouy]/u.test(word.slice(0, first))
	);
}
