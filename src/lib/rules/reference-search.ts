import type { Fixability, Severity } from '#lib/core/types.js';

/**
 * The small pure helpers browser pages need about a rule, plus the fold and
 * highlighting that reference search shares. It imports no rules, so a page can
 * use them without pulling in the parser and the registry.
 */

/**
 * Severity and fixability in the order the chips offer them, worst-first and
 * most-automatic-first. Hard-coded rather than collected from the set: the two
 * axes have a canonical order that a run over the registry would replace with
 * whatever order the rules happen to be declared in.
 */
export const severityOrder: readonly Severity[] = [
	'error',
	'warning',
	'suggestion',
	'manual-review'
];

export const fixabilityOrder: readonly Fixability[] = ['safe', 'preview', 'none'];

/**
 * Dots cannot appear in a static-adapter path segment: the adapter writes the
 * page to disk and `adlib.parentheses` reads as a file named `adlib` with the
 * extension `parentheses`. Hyphens also match the catalog filenames, so a slug
 * doubles as the name of the module implementing it. Here rather than in
 * `reference.ts` because the guidelines pages link rules from the browser, and
 * that module pulls the parser and the whole registry with it.
 */
export function ruleSlug(id: string): string {
	return id.replaceAll('.', '-');
}

/**
 * One normal form for the query and for what it is matched against, so the
 * reader gets to type on the keyboard they have.
 *
 * Three folds, and each one answers a way this page's own text would otherwise
 * refuse an honest search:
 *
 * - **Combining marks come off.** `ça va` is the French rule's whole example,
 *   and nobody types the cedilla to look it up. Under NFD the mark is a
 *   separate character, so stripping `\p{M}` leaves `ca va` on both sides of
 *   the comparison. Hangul decomposes to jamo rather than to marks, so Korean
 *   survives this as its own decomposed form, which the query decomposes to as
 *   well, and the two still meet.
 * - **Typographic punctuation folds to the typewriter kind.** Half the messages
 *   here quote a word in curly quotes and several rules are *about* the
 *   apostrophe, so a reader typing `don't` on a plain keyboard has to be able
 *   to find `don’t`.
 * - **Case goes last**, and with `toLowerCase` rather than a locale-aware
 *   fold: the pages carry nine languages between them and there is no one
 *   locale to be right for.
 * - **And the Greek final sigma folds to the ordinary one**, which is the one
 *   place `toLowerCase` is not a per-character operation: it implements
 *   `Final_Sigma`, so `ΛΟΓΟΣ` lowercases to `λογος` as a whole string and to
 *   `λογοσ` a character at a time. `foldWithOffsets` below runs it a character
 *   at a time by construction, so without this the two folds disagree: the
 *   query matches the filter and the page it opens draws no `<mark>`, which is
 *   the failure marking the query exists to prevent. It runs after the case
 *   fold, where both spellings have arrived, and costs the offsets nothing:
 *   one code unit for one.
 */
export function foldForSearch(value: string): string {
	return value
		.normalize('NFD')
		.replace(/\p{M}+/gu, '')
		.replaceAll('’', "'")
		.replaceAll('‘', "'")
		.replaceAll('“', '"')
		.replaceAll('”', '"')
		.replaceAll('—', '-')
		.replaceAll('–', '-')
		.toLowerCase()
		.replaceAll('ς', 'σ');
}

/**
 * The query as terms, all of which have to match. A reader typing two words
 * means both: `chorus link` is a request for the linking rule, not for every
 * rule that mentions a chorus.
 */
export function searchTokens(query: string): readonly string[] {
	return foldForSearch(query)
		.split(/\s+/u)
		.filter((token) => token.length > 0);
}

/**
 * The same fold, kept alongside where each of its characters came from.
 *
 * Marking the query inside the page it opened is the one job the plain fold
 * cannot do: it changes the string's length in three separate ways: NFD splits
 * a letter into a letter and a mark, the mark is then dropped, and a few
 * characters lowercase to more than one. An offset found in the folded text
 * names nothing in the text on screen. `ça` folds to `ca`, and a match at
 * folded 0..2 is two characters of a three-character string.
 *
 * So the fold runs one source character at a time and records, per folded code
 * unit, the span of the character that produced it. A match then resolves to
 * the first source character's start and the last one's end, which is what
 * makes a highlight land on whole characters: half of a `ç` is not a thing a
 * `<mark>` can hold, and a combining mark between two matched letters is
 * carried along by the range being contiguous rather than by being matched.
 *
 * Code units rather than code points, because `indexOf` counts in code units
 * and the two disagree the moment an example carries an emoji or a rare CJK
 * character.
 */
interface FoldedWithOffsets {
	folded: string;
	/** Where in the original the character behind each folded unit begins. */
	starts: number[];
	/** Where that character ends. */
	ends: number[];
}

function foldWithOffsets(text: string): FoldedWithOffsets {
	const starts: number[] = [];
	const ends: number[] = [];
	let folded = '';
	let at = 0;
	while (at < text.length) {
		const source = String.fromCodePoint(text.codePointAt(at)!);
		const end = at + source.length;
		const piece = foldForSearch(source);
		for (let unit = 0; unit < piece.length; unit += 1) {
			starts.push(at);
			ends.push(end);
		}
		folded += piece;
		at = end;
	}
	return { folded, starts, ends };
}

/** A run of the original text that one of the query's terms matched. */
export interface TextRange {
	from: number;
	to: number;
}

/**
 * Where the query's terms sit in a piece of the page, merged.
 *
 * Every term is marked rather than only the first, because every term had to
 * match for the rule to be listed at all. Showing one of them would answer
 * half the question the reader is asking by having the page open. Overlapping
 * and touching runs are merged so two terms that met in the middle of a word
 * are one mark rather than two abutting ones with a seam between them.
 */
function highlightRanges(text: string, tokens: readonly string[]): TextRange[] {
	if (tokens.length === 0 || text.length === 0) return [];
	const { folded, starts, ends } = foldWithOffsets(text);
	const found: TextRange[] = [];
	for (const token of tokens) {
		let at = folded.indexOf(token);
		while (at >= 0) {
			found.push({ from: starts[at]!, to: ends[at + token.length - 1]! });
			// From the next unit rather than past the match, so `aa` in `aaa` is
			// found twice and the two are merged into the one run they look like.
			at = folded.indexOf(token, at + 1);
		}
	}
	if (found.length === 0) return [];
	found.sort((a, b) => a.from - b.from || a.to - b.to);
	const merged: TextRange[] = [found[0]!];
	for (const range of found.slice(1)) {
		const last = merged[merged.length - 1]!;
		if (range.from <= last.to) last.to = Math.max(last.to, range.to);
		else merged.push(range);
	}
	return merged;
}

/** A piece of text, and whether the query is why it is being pointed at. */
interface TextSegment {
	text: string;
	match: boolean;
}

/**
 * A string cut into what the query matched and what it did not, ready to be
 * rendered as text and `<mark>`s.
 *
 * Empty text produces no segments at all rather than one empty one, so a
 * component rendering these draws nothing for a field a rule does not carry.
 */
export function highlightSegments(text: string, tokens: readonly string[]): TextSegment[] {
	if (text.length === 0) return [];
	const ranges = highlightRanges(text, tokens);
	if (ranges.length === 0) return [{ text, match: false }];
	const segments: TextSegment[] = [];
	let at = 0;
	for (const range of ranges) {
		if (range.from > at) segments.push({ text: text.slice(at, range.from), match: false });
		segments.push({ text: text.slice(range.from, range.to), match: true });
		at = range.to;
	}
	if (at < text.length) segments.push({ text: text.slice(at), match: false });
	return segments;
}

/** What a fixability is called, in the words the rule's own page uses. */
export function fixabilityLabel(fixability: Fixability): string {
	switch (fixability) {
		case 'safe':
			return 'Automatic fix';
		case 'preview':
			return 'Previewed fix';
		case 'none':
			return 'No automatic fix';
	}
}
