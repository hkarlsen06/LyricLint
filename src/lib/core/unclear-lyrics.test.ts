import { describe, expect, it } from 'vitest';
import {
	findUnclearLyrics,
	formatUnclearLyrics,
	placeUnclearLyrics,
	unclearStart
} from './unclear-lyrics.js';

const text = '[Verse 1]\nFirst line\n  Seven silver [?] at [?]\n\n[?]\nLast';

describe('findUnclearLyrics', () => {
	it('names every marker by its line and its place on the trimmed line', () => {
		expect(findUnclearLyrics(text)).toEqual([
			{ from: 36, to: 39, line: 3, text: 'Seven silver [?] at [?]', column: 13 },
			{ from: 43, to: 46, line: 3, text: 'Seven silver [?] at [?]', column: 20 },
			{ from: 48, to: 51, line: 5, text: '[?]', column: 0 }
		]);
	});

	it('leaves other markers and an annotated question mark alone', () => {
		expect(findUnclearLyrics('(?) [??] ??? [?](123456)')).toEqual([]);
	});
});

describe('placeUnclearLyrics', () => {
	it('starts a run-in before the marker’s moment, and on a timed line at the line', () => {
		const starts = placeUnclearLyrics(
			text,
			[
				{ from: 36, time: 40 },
				{ from: 48, time: 4 }
			],
			[]
		).map((lyric) => lyric.start);
		expect(starts).toEqual([34, undefined, 0]);
		expect(
			placeUnclearLyrics(text, [{ from: 36, time: 40 }], [{ line: 3, time: 37.5 }]).map(
				(lyric) => lyric.start
			)
		).toEqual([37.5, 37.5, undefined]);
	});

	it('knows no start where nothing says one', () => {
		expect(unclearStart(undefined, undefined)).toBeUndefined();
	});
});

it('writes the gaps out as plain lines with the times that are known', () => {
	const lyrics = placeUnclearLyrics('<i>I was [?]</i>\n[?]', [{ from: 9, time: 46 }], []);
	expect(formatUnclearLyrics('Paper Maps', lyrics, (seconds) => `0:${seconds}`)).toBe(
		'Unclear lyrics in Paper Maps\nLine 1 (from 0:40): I was [?]\nLine 2: [?]'
	);
});
