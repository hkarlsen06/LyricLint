import { describe, expect, it } from 'vitest';
import { changedLines, fixReceiptHome, lineRange } from './fix-receipt.js';

describe('changedLines', () => {
	const song = 'one\ntwo\nthree\nfour\nfive';

	it('names each line a fix rewrote, not only where a run starts', () => {
		expect(changedLines(song, 'one\nTWO\nTHREE\nfour\nFIVE')).toEqual([2, 3, 5]);
	});

	it('names nothing when the lyrics read the same', () => {
		expect(changedLines(song, song)).toEqual([]);
	});

	it('reports a removed line as the line now standing in its place', () => {
		expect(changedLines(song, 'one\ntwo\nfour\nfive')).toEqual([3]);
		// The last line left: the new last line is where to look.
		expect(changedLines(song, 'one\ntwo\nthree\nfour')).toEqual([4]);
	});

	it('names an added line, and a line split in two', () => {
		expect(changedLines(song, 'one\ntwo\nextra\nthree\nfour\nfive')).toEqual([3]);
		expect(changedLines(song, 'one\ntw\no\nthree\nfour\nfive')).toEqual([2, 3]);
	});

	it('names the mirrored copy of a linked section too', () => {
		const before = '[Chorus]\nhold on, dont go\n\n[Verse]\nla\n\n[Chorus]\nhold on, dont go';
		const after = "[Chorus]\nhold on, don't go\n\n[Verse]\nla\n\n[Chorus]\nhold on, don't go";
		expect(changedLines(before, after)).toEqual([2, 8]);
	});
});

describe('lineRange', () => {
	it('spans the line without its break', () => {
		expect(lineRange('one\ntwo\nthree', 2)).toEqual({ from: 4, to: 7 });
		expect(lineRange('one\ntwo\nthree', 3)).toEqual({ from: 8, to: 13 });
	});

	it('is nothing for a line the lyrics do not have', () => {
		expect(lineRange('one', 0)).toBeUndefined();
		expect(lineRange('one', 2)).toBeUndefined();
	});
});

describe('fixReceiptHome', () => {
	const desktop = { phone: false, editorHidden: false };
	const phone = { phone: true, editorHidden: false };

	it('draws where the fix was pressed while that surface is on screen', () => {
		expect(fixReceiptHome('review', { ...desktop, reviewOpen: true })).toBe('review');
		expect(fixReceiptHome('lyrics', { ...desktop, reviewOpen: true })).toBe('lyrics');
	});

	it('moves to the lyrics when Review is not showing', () => {
		expect(fixReceiptHome('review', { ...desktop, reviewOpen: false })).toBe('lyrics');
	});

	it('rides the lyrics above a phone’s open finding, and the list when the lyrics are hidden', () => {
		expect(fixReceiptHome('review', { ...phone, reviewOpen: true })).toBe('lyrics');
		expect(fixReceiptHome('review', { ...phone, reviewOpen: false })).toBe('lyrics');
		expect(fixReceiptHome('review', { phone: true, editorHidden: true, reviewOpen: true })).toBe(
			'review'
		);
		expect(
			fixReceiptHome('lyrics', { phone: true, editorHidden: true, reviewOpen: false })
		).toBeUndefined();
	});
});
