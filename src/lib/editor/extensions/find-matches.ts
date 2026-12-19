import { SearchCursor } from '@codemirror/search';
import { findClusterBreak, type Text } from '@codemirror/state';

export interface MatchRange {
	from: number;
	to: number;
}

export interface FindScan {
	/**
	 * Every range the bar acts on, in document order. The count, the wash, the
	 * diff, `Replace` and `Replace all` all read this one list, so none of them
	 * can describe a change another would not make.
	 */
	matches: readonly MatchRange[];
	/**
	 * How many matches sit inside other words. They are left out of `matches`
	 * unless `includeInside` asked for them, and counted here either way, so the
	 * bar can say what a whole-word search skipped and offer the way back.
	 */
	inside: number;
}

const NO_MATCHES: FindScan = { matches: [], inside: 0 };

/** A query typed in lower case matches either case; a capital in it means the user meant one. */
export function isCaseSensitive(search: string): boolean {
	return search !== search.toLowerCase();
}

const WORD = /[\p{L}\p{M}\p{N}]/u;
const MARK = /\p{M}/u;
/*
 * Scripts written without spaces between words. A word there has no typed
 * edge to test, so each of their characters counts as a boundary: `愛` is found
 * wherever it is written, and a Latin word set against kana is still a word.
 */
const UNSPACED =
	/[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}\p{scx=Tibetan}]/u;
const APOSTROPHE = /['\u2019\u02bc\uff07]/u;
/**
 * The English endings an apostrophe attaches to a whole word: `girl's`,
 * `you'll`, `we've`, and the `'n` that stands for `and` in `rock'n'roll`.
 */
const ENCLITIC = /^(?:s|d|m|n|ll|re|ve)$/iu;
/**
 * The elided words French, Italian and Catalan put in front of a whole word:
 * `l'amour`, `c'est`, `qu'il`, `un'altra`. A list and not a length, because
 * `ma'am`, `y'all` and `o'clock` begin just as short and are one word each.
 */
const PROCLITIC = /^(?:[cdjlmnstv]|qu|un)$/iu;

function isWordChar(char: string): boolean {
	return char !== '' && WORD.test(char) && !UNSPACED.test(char);
}

function firstChar(text: string): string {
	const point = text.codePointAt(0);
	return point === undefined ? '' : String.fromCodePoint(point);
}

function lastChar(text: string): string {
	if (text.length > 1) {
		const pair = text.slice(-2);
		if (pair.codePointAt(0)! > 0xffff) return pair;
	}
	return text.slice(-1);
}

/** The unbroken run of word characters that ends at `text`'s end. */
function wordRunBefore(text: string): string {
	let run = '';
	let rest = text;
	for (let char = lastChar(rest); isWordChar(char); char = lastChar(rest)) {
		run = char + run;
		rest = rest.slice(0, rest.length - char.length);
	}
	return run;
}

/** The unbroken run of word characters that starts `text`. */
function wordRunAfter(text: string): string {
	let run = '';
	for (let char = firstChar(text); isWordChar(char); char = firstChar(text.slice(run.length))) {
		run += char;
	}
	return run;
}

/**
 * Whether the apostrophe between two runs of letters makes one word of them.
 *
 * It does (`don't`, `ma'am`, `y'all`, `aujourd'hui`), so `don` is not a word
 * in `don't` and `am` is not one in `ma'am`, unless one side is a clitic the
 * language attaches to a whole word: one of the English endings after it
 * (`girl's`, `you'll`, `I'm`), or an elided word in front (`l'amour`, `qu'il`,
 * `un'altra`). Those leave the word beside them standing as a word, and stand
 * as one themselves, so `rock'n'roll` is three.
 */
function apostropheJoins(before: string, after: string): boolean {
	if (!before || !after) return false;
	return !PROCLITIC.test(before) && !ENCLITIC.test(after);
}

/** How far the edge tests read around a match: an apostrophe and the word beside it. */
const CONTEXT = 32;

/**
 * Whether a match is a whole word (or whole words) where it stands.
 *
 * Only an edge of the query that is itself a letter or a digit is tested: a
 * search for `'t` or `me,` already says where its own edge is.
 */
function standsAlone(doc: Text, match: MatchRange): boolean {
	const found = doc.sliceString(match.from, match.to);
	if (isWordChar(firstChar(found))) {
		const lead = doc.sliceString(Math.max(0, match.from - CONTEXT), match.from);
		const previous = lastChar(lead);
		if (isWordChar(previous)) return false;
		if (
			APOSTROPHE.test(previous) &&
			apostropheJoins(wordRunBefore(lead.slice(0, -previous.length)), wordRunAfter(found))
		) {
			return false;
		}
	}
	if (isWordChar(lastChar(found))) {
		const tail = doc.sliceString(match.to, Math.min(doc.length, match.to + CONTEXT));
		const next = firstChar(tail);
		if (isWordChar(next)) return false;
		if (
			APOSTROPHE.test(next) &&
			apostropheJoins(wordRunBefore(found), wordRunAfter(tail.slice(next.length)))
		) {
			return false;
		}
	}
	return true;
}

/**
 * Whether `pos` falls between two characters as a reader sees them, and not
 * inside one: an emoji and its skin tone, the people of a joined family and
 * the two halves of a flag are each one character.
 */
function isClusterBreak(doc: Text, pos: number): boolean {
	const line = doc.lineAt(pos);
	const at = pos - line.from;
	if (at === 0 || at === line.length) return true;
	return findClusterBreak(line.text, findClusterBreak(line.text, at, false)) === at;
}

/**
 * Every place the search text occurs, as the find bar counts them.
 *
 * A search that starts or ends on a letter or a digit is a search for a word,
 * and a word is not found inside a longer one: `me` skips `come` and
 * `something`. Those are counted in `inside` and join `matches` only when
 * `includeInside` asks. Letters are Unicode letters with their marks, so an
 * accented or non-Latin neighbour is a letter like any other.
 *
 * A range that would cut a character in two is never a match: the base letter
 * under a combining accent, half of a ligature, or part of an emoji.
 */
export function scanFind(doc: Text, search: string, includeInside = false): FindScan {
	if (!search) return NO_MATCHES;
	const fold = isCaseSensitive(search) ? undefined : (text: string) => text.toLowerCase();
	const matches: MatchRange[] = [];
	let inside = 0;
	// SearchCursor reuses one `value` object, so every range is copied out.
	const cursor = new SearchCursor(doc, search, 0, doc.length, fold);
	for (let step = cursor.next(); !step.done; step = cursor.next()) {
		const { from, to, precise } = step.value;
		if (!precise || from === to) continue;
		if (MARK.test(firstChar(doc.sliceString(to, Math.min(doc.length, to + 2))))) continue;
		if (!isClusterBreak(doc, from) || !isClusterBreak(doc, to)) continue;
		const range = { from, to };
		if (standsAlone(doc, range)) {
			matches.push(range);
		} else {
			inside += 1;
			if (includeInside) matches.push(range);
		}
	}
	return { matches, inside };
}

function isUpper(char: string): boolean {
	return char !== char.toLowerCase() && char === char.toUpperCase();
}

function isLower(char: string): boolean {
	return char !== char.toUpperCase() && char === char.toLowerCase();
}

/** Raise the first letter, unless a digit comes before any letter does. */
function capitalize(text: string): string {
	let index = 0;
	for (const char of text) {
		if (WORD.test(char) && !MARK.test(char)) {
			return isLower(char)
				? text.slice(0, index) + char.toUpperCase() + text.slice(index + char.length)
				: text;
		}
		index += char.length;
	}
	return text;
}

/** The text of a match's line on either side of the match. */
export interface MatchLine {
	before: string;
	after: string;
}

const NO_LINE: MatchLine = { before: '', after: '' };
const TAG = /<[^<>]*>/gu;
const WORDS = /[\p{L}\p{M}\p{N}'\u2019\u02bc\uff07]+/gu;

function casedLetters(text: string): string[] {
	return [...text].filter((char) => isUpper(char) || isLower(char));
}

/**
 * Whether the line around a match in capitals is itself in capitals.
 *
 * Markup is not lyrics, and the match's own repeats on the line are no
 * evidence either way: `OK, OK, OK` is three words spelled in capitals.
 */
function isShouted(found: string, line: MatchLine): boolean {
	const rest = casedLetters(`${line.before} ${line.after}`.replace(TAG, '').split(found).join(''));
	return rest.length > 0 && rest.every(isUpper);
}

/** Whether no lyric comes before the match on its line. */
function beginsLine(before: string): boolean {
	return !WORD.test(before.replace(TAG, ''));
}

/** Whether a match of two or more words begins every one of them with a capital. */
function isCapitalizedByWord(found: string): boolean {
	const initials = (found.match(WORDS) ?? [])
		.map((word) => casedLetters(word)[0])
		.filter((initial) => initial !== undefined);
	return initials.length > 1 && initials.every(isUpper);
}

/**
 * What one match is replaced with.
 *
 * A search typed in lower case finds `hold`, `Hold` and `HOLD` alike, so the
 * replacement takes the capitals of the match it lands on:
 *
 * - `Hold` gives `Wait`. Without that, every line that began with the word
 *   would begin in lower case afterwards. The pronoun `I` is one capital too.
 * - A match capitalised word by word gives a capital for each word of the
 *   replacement: `New York` gives `Los Angeles`.
 * - A match all in capitals gives a replacement all in capitals only where the
 *   rest of its line is in capitals as well: `HOLD` gives `WAIT` in `NOW HOLD
 *   ME`. In a line with lower-case words the capitals are how the word is
 *   spelled (`OK`, `DJ`) and say nothing of the word that replaces it, which is
 *   written as typed, with a capital only where the match begins its line.
 *
 * A search with a capital in it matched only that exact spelling, so its
 * replacement is written exactly as typed.
 */
export function replacementFor(
	found: string,
	search: string,
	replace: string,
	line: MatchLine = NO_LINE
): string {
	if (isCaseSensitive(search)) return replace;
	const cased = casedLetters(found);
	if (cased.length === 0 || !isUpper(cased[0]!)) return replace;
	if (cased.length > 1 && cased.every(isUpper)) {
		if (isShouted(found, line)) return replace.toUpperCase();
		return beginsLine(line.before) ? capitalize(replace) : replace;
	}
	return isCapitalizedByWord(found) ? replace.replace(WORDS, capitalize) : capitalize(replace);
}
