import { describe, expect, it } from 'vitest';
import {
	fixabilityLabel,
	fixabilityOrder,
	foldForSearch,
	highlightSegments,
	searchTokens
} from './reference-search.js';
import { ruleReferences } from './reference.js';

describe('rule reference search', () => {
	it('folds to one normal form on both sides of the comparison', () => {
		expect(foldForSearch('Ça Va')).toBe('ca va');
		expect(foldForSearch('“Don’t”')).toBe('"don\'t"');
		expect(foldForSearch('word—, then')).toBe('word-, then');
		// Hangul decomposes to jamo rather than to combining marks, so it survives
		// the strip as its own decomposed form, which is what a typed query
		// decomposes to as well.
		expect(foldForSearch('됐')).toBe('됐'.normalize('NFD'));
	});

	it('names a fixability in the words the rule’s own page uses', () => {
		expect(fixabilityOrder.map(fixabilityLabel)).toEqual([
			'Automatic fix',
			'Previewed fix',
			'No automatic fix'
		]);
	});
});

/** The segments as one string again, which has to be what went in. */
function rejoin(segments: readonly { text: string }[]): string {
	return segments.map((segment) => segment.text).join('');
}

/** Only the marked runs, in order, which is what a reader would see marked. */
function marked(text: string, query: string): string[] {
	return highlightSegments(text, searchTokens(query))
		.filter((segment) => segment.match)
		.map((segment) => segment.text);
}

describe('marking the query inside the rule it opened', () => {
	it('marks nothing while nothing has been asked for', () => {
		expect(highlightSegments('Use song part headers', [])).toEqual([
			{ text: 'Use song part headers', match: false }
		]);
		// Nothing at all rather than one empty segment, so a component drawing
		// these puts no element on the page for a field the rule does not carry.
		expect(highlightSegments('', searchTokens('header'))).toEqual([]);
	});

	it('marks every term, because every term is why the rule was listed', () => {
		expect(marked('Use [Verse 1] rather than Verse 1:', 'verse bracket')).toEqual([
			'Verse',
			'Verse'
		]);
		expect(marked('Wrap the ad-lib in parentheses', 'ad-lib parentheses')).toEqual([
			'ad-lib',
			'parentheses'
		]);
	});

	it('marks whole characters where the fold changed the string’s length', () => {
		// The whole reason the fold is run one character at a time: `Ça` folds to
		// `ca`, so an offset taken from the folded text names a different run of
		// the text on screen. Half a `Ç` is not something a mark can hold.
		expect(marked('Ça va bien', 'ca va')).toEqual(['Ça', 'va']);
		expect(rejoin(highlightSegments('Ça va bien', searchTokens('ca va')))).toBe('Ça va bien');
		// And the same in the other direction: the reader types the apostrophe
		// their keyboard has and the page is written with the curly one.
		expect(marked('Don’t stop', "don't")).toEqual(['Don’t']);
	});

	it('marks a Greek word whose last letter the case fold spells two ways', () => {
		// `toLowerCase` is the one fold here that is not a per-character
		// operation: it implements `Final_Sigma`, so a whole string ends in `ς`
		// and the same string folded a character at a time ends in `σ`. The
		// filter runs the first and the marker runs the second, so without the
		// sigma fold this query narrows the list to a page that draws no mark at
		// all, a search whose answer is a page saying nothing matched.
		expect(searchTokens('λογος')).toEqual([foldForSearch('ΛΟΓΟΣ')]);
		expect(marked('ΛΟΓΟΣ', 'λογος')).toEqual(['ΛΟΓΟΣ']);
		expect(marked('λογος', 'λογοσ')).toEqual(['λογος']);
	});

	it('merges runs that overlap rather than drawing a seam through a word', () => {
		expect(marked('apostrophe', 'apo ost')).toEqual(['apost']);
		// Two occurrences of one term stay two marks, because they are two.
		expect(marked('la la la', 'la')).toEqual(['la', 'la', 'la']);
	});

	it('never changes the text it is marking', () => {
		// The segments are rendered in place of the string, examples included,
		// and those are set in a `<pre>`, where a character gained or lost is a
		// transcription nobody typed.
		for (const rule of ruleReferences()) {
			for (const text of [rule.title, rule.message, rule.explanation, rule.invalid, rule.valid]) {
				for (const query of ['e', 'the verse', 'don’t', 'ça']) {
					expect(rejoin(highlightSegments(text, searchTokens(query))), `${rule.id}: ${text}`).toBe(
						text
					);
				}
			}
		}
	});
});
