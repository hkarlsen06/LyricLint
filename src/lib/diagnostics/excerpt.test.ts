import { describe, expect, it } from 'vitest';
import { lyricExcerpt, repeatSummary } from './excerpt.js';

const text = 'Hold on tight\nWe will hide behind the afternoon.\n\nCarry me home';
const at = (needle: string) => {
	const from = text.indexOf(needle);
	return { from, to: from + needle.length };
};

describe('lyricExcerpt', () => {
	it('marks the flagged range on its own line when there is no fix', () => {
		expect(lyricExcerpt(text, at('behind'))).toEqual([
			{ text: 'We will hide ', kind: 'context' },
			{ text: 'behind', kind: 'mark' },
			{ text: ' the afternoon.', kind: 'context' }
		]);
	});

	it('draws a fix as what it drops followed by what it writes', () => {
		const range = at('will');
		expect(lyricExcerpt(text, range, [{ ...range, insert: "'ll" }])).toEqual([
			{ text: 'We ', kind: 'context' },
			{ text: 'will', kind: 'del' },
			{ text: "'ll", kind: 'ins' },
			{ text: ' hide behind the afternoon.', kind: 'context' }
		]);
	});

	it('draws a removal at the end of the line with nothing after it', () => {
		const range = at('.');
		expect(lyricExcerpt(text, range, [{ ...range, insert: '' }])).toEqual([
			{ text: 'We will hide behind the afternoon', kind: 'context' },
			{ text: '.', kind: 'del' }
		]);
	});

	it('draws every edit of one fix that lands on the line, in order', () => {
		const range = at('Carry me home');
		expect(
			lyricExcerpt(text, range, [
				{ from: range.to, to: range.to, insert: ')' },
				{ from: range.from, to: range.from, insert: '(' }
			])
		).toEqual([
			{ text: '(', kind: 'ins' },
			{ text: 'Carry me home', kind: 'context' },
			{ text: ')', kind: 'ins' }
		]);
	});

	it('draws a removed blank line as a line break mark', () => {
		const blank = text.indexOf('\n\n') + 1;
		expect(
			lyricExcerpt(text, { from: blank, to: blank }, [{ from: blank, to: blank + 1, insert: '' }])
		).toEqual([{ text: '↵', kind: 'del' }]);
	});

	it('writes an inserted line break as a mark, so the excerpt stays one line', () => {
		const range = at('Hold on tight');
		expect(
			lyricExcerpt(text, range, [{ from: range.from, to: range.from, insert: '[Chorus]\n' }])
		).toEqual([
			{ text: '[Chorus]↵', kind: 'ins' },
			{ text: 'Hold on tight', kind: 'context' }
		]);
	});

	it('cuts a range and an edit that run past the line at its end', () => {
		const from = text.indexOf('afternoon');
		expect(lyricExcerpt(text, { from, to: text.length })).toEqual([
			{ text: 'We will hide behind the ', kind: 'context' },
			{ text: 'afternoon.', kind: 'mark' }
		]);
		expect(
			lyricExcerpt(text, { from, to: from }, [{ from, to: text.length, insert: 'x' }])
		).toEqual([
			{ text: 'We will hide behind the ', kind: 'context' },
			{ text: 'afternoon.', kind: 'del' },
			{ text: 'x', kind: 'ins' }
		]);
	});

	it('marks the range when the fix writes on another line', () => {
		const range = at('Carry');
		expect(lyricExcerpt(text, range, [{ from: 0, to: 4, insert: 'Held' }])).toEqual([
			{ text: 'Carry', kind: 'mark' },
			{ text: ' me home', kind: 'context' }
		]);
	});

	it('answers an empty line with no parts', () => {
		const blank = text.indexOf('\n\n') + 1;
		expect(lyricExcerpt(text, { from: blank, to: blank })).toEqual([]);
	});
});

describe('repeatSummary', () => {
	const song = '[Chorus 2: Mara]\nHold on\n\n[Verse]\nGo\n\n[Chorus]\nHold on\n\n[Chorus]\nHold on';
	const header = (from: number, raw: string) => ({ from, to: from + raw.length });
	const finding = {
		ruleId: 'section.unlinked-repeat',
		...header(0, '[Chorus 2: Mara]'),
		relatedRanges: [
			header(song.indexOf('[Chorus]'), '[Chorus]'),
			header(song.lastIndexOf('[Chorus]'), '[Chorus]')
		]
	};

	it('names the song part and counts every copy', () => {
		expect(repeatSummary(song, finding)).toBe('Chorus, 3 copies');
	});

	it('still counts the copies when the header names nothing', () => {
		expect(
			repeatSummary('[]\nla\n\n[]\nla', { ...finding, to: 2, relatedRanges: [header(7, '[]')] })
		).toBe('2 copies');
	});

	it('is nothing for any other finding', () => {
		expect(repeatSummary(song, { ...finding, ruleId: 'punctuation.line-ending' })).toBeUndefined();
	});
});
