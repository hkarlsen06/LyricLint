/**
 * How words are said, for the clues about a `[?]`.
 *
 * A pronunciation is a string with one character per sound, and a stressed
 * vowel is followed by `1` or `2`: `street` is `strE1t`. The alphabet is
 * written down in `scripts/build-clue-lexicon.mjs`.
 */

/** A word somebody could have sung. */
export interface LexiconWord {
	word: string;
	/** How it is said. */
	said: string;
	/** 0 is the most common class of words, 3 the rarest the file holds. */
	rarity: number;
	/** Swearing, sex and the clinic: offered for a typed sound, never for a rhyme alone. */
	frank: boolean;
	syllables: number;
}

export interface Lexicon {
	words: readonly LexiconWord[];
	/** How a word is said, worked out from its spelling when the list lacks it. */
	say(word: string): string;
}

/** 3 is a full rhyme, 2 a near one, 1 the last syllable only, 0 none. */
export type RhymeStrength = 0 | 1 | 2 | 3;

const vowels = 'aquoWIeRAiEOYUx';
const isVowel = (sound: string): boolean => vowels.includes(sound);

/** Sounds a singer blurs into each other, and a listener mixes up. */
const alike = ['pb', 'td', 'kg', 'fv', 'TDfv', 'szSZ', 'cjSZ', 'mnN', 'lr', 'wy'];

export function syllableCount(said: string): number {
	let count = 0;
	for (const sound of said) if (isVowel(sound)) count += 1;
	return count;
}

function soundsAlike(left: string, right: string): boolean {
	return left === right || alike.some((group) => group.includes(left) && group.includes(right));
}

/**
 * The sounds from the last stressed vowel on, which is what a rhyme repeats.
 * American speech has mostly merged `caught` into `cot`, and the dictionary
 * writes either at random, so the two are one sound except before an R.
 */
function ending(written: string, from: 'stress' | 'last'): string {
	// The dictionary stresses the end of `tomorrow` and not of `sorrow`. Nobody
	// sings it: `shadow`, `follow` and `window` rhyme from their first syllable.
	const said = written.replace(/(?<=1[rldn]{1,2}O)2$/u, '');
	const stressed = Math.max(said.lastIndexOf('1'), said.lastIndexOf('2')) - 1;
	let start = from === 'stress' ? stressed : -1;
	if (start < 0) {
		start = said.length - 1;
		while (start > 0 && !isVowel(said[start]!)) start -= 1;
	}
	return said
		.slice(start)
		.replace(/[12]/gu, '')
		.replace(/o(?!r)/gu, 'a');
}

/** Whether two endings share their vowels and close on sounds that blur together. */
function nearly(left: string, right: string): boolean {
	const parts = (sounds: string) => sounds.split(/(?<=[aquoWIeRAiEOYUx])|(?=[aquoWIeRAiEOYUx])/u);
	const [one, other] = [parts(left), parts(right)];
	const vowelsOf = (list: string[]) => list.filter((part) => isVowel(part)).join('');
	if (vowelsOf(one) !== vowelsOf(other)) return false;
	const closing = (sounds: string) => /[^aquoWIeRAiEOYUx]*$/u.exec(sounds)![0];
	const [close, otherClose] = [closing(left), closing(right)];
	// `time` and `times`, `low` and `rose`: one sound more or less at the end.
	// After an open vowel it has to be a plural or a past tense, or every `the`
	// would rhyme with `love`.
	const [short, long] =
		close.length <= otherClose.length ? [close, otherClose] : [otherClose, close];
	if (long.length - short.length > 1) return false;
	if (short === '' && !/^[szd]?$/u.test(long)) return false;
	return [...short].every((sound, index) => soundsAlike(sound, long[index]!));
}

export function rhymeStrength(left: string, right: string): RhymeStrength {
	const [one, other] = [ending(left, 'stress'), ending(right, 'stress')];
	if (one === other) return 3;
	if (nearly(one, other)) return 2;
	return ending(left, 'last') === ending(right, 'last') ? 1 : 0;
}

/** Letters somebody typed for what they caught, as the sounds they stand for. */
function typedSounds(typed: string): string {
	return typed
		.toLocaleLowerCase()
		.replace(/[^a-z]/gu, '')
		.replace(/tch|ch/gu, 'C')
		.replace(/sh/gu, 'S')
		.replace(/th/gu, 'T')
		.replace(/ph/gu, 'f')
		.replace(/ck|q/gu, 'k')
		.replace(/ng$/u, 'N')
		.replace(/^kn/u, 'n')
		.replace(/^wr/u, 'r')
		.replace(/wh/gu, 'w')
		.replace(/c(?=[eiy])/gu, 's')
		.replace(/c/gu, 'k')
		.replace(/C/gu, 'c')
		.replace(/x/gu, 'ks')
		.replace(/(.)\1/gu, '$1');
}

const typedVowel = /[aeiouy]/u;

/**
 * How well a word fits the sounds somebody caught: 0 not at all, more is
 * better. The consonants have to come in the order they were typed, and a blur
 * (`d` for a `t`) counts for less. Vowels are not held against a word, because
 * a sung vowel is spelled five ways.
 */
export function heardFit(entry: LexiconWord, typed: string): number {
	const letters = typed.toLocaleLowerCase().replace(/[^a-z']/gu, '');
	if (!letters) return 1;
	if (entry.word.toLocaleLowerCase().startsWith(letters)) return 5;
	const caught = [...typedSounds(typed)].filter(
		(sound, index) => !typedVowel.test(sound) || (index === 0 && sound === 'y')
	);
	if (caught.length === 0) return entry.word.includes(letters) ? 3 : 0;
	const sounds = [...entry.said].filter((sound) => !/[12]/u.test(sound));
	// `R` is the vowel in `heard`, and it is an R to anybody listening.
	const consonants = sounds
		.map((sound) => (sound === 'R' ? 'r' : sound))
		.filter((sound) => !isVowel(sound));
	const vowelFirst = isVowel(sounds[0] ?? '');
	let at = 0;
	let blurred = 0;
	let skipped = 0;
	for (const sound of caught) {
		while (at < consonants.length && !soundsAlike(consonants[at]!, sound)) {
			at += 1;
			skipped += 1;
		}
		if (at === consonants.length) return 0;
		if (consonants[at] !== sound) blurred += 1;
		at += 1;
	}
	const startsThere = !typedVowel.test(letters[0]!) && !vowelFirst && skipped === 0;
	return Math.max(0.5, (startsThere ? 4 : 2) - blurred - 0.5 * skipped);
}

/** A rough reading of a spelling no list explains: one vowel per written vowel group. */
function spelledOut(word: string): string {
	const said = word
		.replace(/(?<=[^aeiouy])e$/u, '')
		.replace(/[aeiouy]+/gu, 'u')
		.replace(/[^a-z]/gu, '');
	const last = said.lastIndexOf('u');
	return last === -1 ? `${said}u1` : `${said.slice(0, last + 1)}1${said.slice(last + 1)}`;
}

/** The file's blocks after its notices: four classes of words by how common they are, then the frank ones. */
const frankBlock = 4;

/** Read the generated word file. */
export function parseLexicon(text: string): Lexicon {
	const words: LexiconWord[] = [];
	const said = new Map<string, string>();
	const [, ...blocks] = text.trim().split('\n\n');
	for (const [index, block] of blocks.entries()) {
		const frank = index === frankBlock;
		const rarity = frank ? 2 : index;
		for (const line of block.split('\n')) {
			const space = line.indexOf(' ');
			const word = line.slice(0, space);
			const sounds = line.slice(space + 1);
			words.push({ word, said: sounds, rarity, frank, syllables: syllableCount(sounds) });
			said.set(word.toLocaleLowerCase(), sounds);
		}
	}

	function known(word: string): string | undefined {
		const direct = said.get(word);
		if (direct) return direct;
		// `runnin'` is `running` with its last sound moved forward.
		if (/in'?$/u.test(word)) {
			const whole = said.get(word.replace(/in'?$/u, 'ing'));
			if (whole) return whole.replace(/N$/u, 'n');
		}
		const owner = /^(.+)'s$/u.exec(word)?.[1];
		const base = owner && said.get(owner);
		if (base) return `${base}z`;
		return said.get(word.replaceAll("'", ''));
	}

	/** The longest common word that ends this one: `rollercoaster` is said like `coaster`. */
	function byEnding(word: string): string | undefined {
		for (let start = 1; start <= word.length - 3; start += 1) {
			const tail = known(word.slice(start));
			if (tail) return `${spelledOut(word.slice(0, start)).replace(/\d/u, '')}${tail}`;
		}
		return undefined;
	}

	const answers = new Map<string, string>();
	return {
		words,
		say(written) {
			const word = written.toLocaleLowerCase().replaceAll('’', "'");
			let answer = answers.get(word);
			if (answer === undefined) {
				answer = known(word) ?? byEnding(word) ?? spelledOut(word);
				answers.set(word, answer);
			}
			return answer;
		}
	};
}
