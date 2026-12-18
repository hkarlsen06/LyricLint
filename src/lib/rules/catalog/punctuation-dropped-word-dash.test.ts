import { describe, expect, it } from 'vitest';
import { punctuationDroppedWordDashRule as rule } from './punctuation-dropped-word-dash.js';
import {
	applyRuleFixes,
	checkRule,
	fixInserts,
	markedText,
	testRevision
} from '../rule-test-utils.js';

describe('punctuation.dropped-word-dash', () => {
	it('covers the em dash and its comma together and offers a preview replacement', () => {
		const text = '[Verse]\nA word—, then silence';
		const [finding] = checkRule(rule, text);

		expect(markedText(text, [finding!])).toEqual(['—,']);
		expect(finding?.fixes?.[0]).toMatchObject({
			kind: 'preview',
			label: 'Remove the comma',
			edit: { baseRevision: testRevision }
		});
		expect(applyRuleFixes(rule, text)).toBe('[Verse]\nA word— then silence');
	});

	it('reports every em-dash comma on a line', () => {
		const text = '[Verse]\nword—, and more—, yes';
		expect(markedText(text, checkRule(rule, text))).toEqual(['—,', '—,']);
		expect(applyRuleFixes(rule, text)).toBe('[Verse]\nword— and more— yes');
	});

	it('reads a double hyphen only when it follows a letter and ends the word', () => {
		expect(markedText('[Verse]\nA word--', checkRule(rule, '[Verse]\nA word--'))).toEqual(['--']);
		expect(markedText('[Verse]\nA word-- then', checkRule(rule, '[Verse]\nA word-- then'))).toEqual(
			['--']
		);
		expect(checkRule(rule, '[Verse]\nA well--being note')).toEqual([]);
		expect(checkRule(rule, '[Verse]\n--start')).toEqual([]);
		expect(checkRule(rule, '[Verse]\n5--')).toEqual([]);
	});

	it('applies the letter boundary to any script', () => {
		const arabic = '[Verse]\nكلمة--';
		expect(fixInserts(checkRule(rule, arabic))).toEqual(['—']);

		const arabicComma = '[Verse]\nكلمة—, ثم';
		expect(markedText(arabicComma, checkRule(rule, arabicComma))).toEqual(['—,']);
	});

	it('ignores an en dash or a hyphen that does not end the line', () => {
		expect(checkRule(rule, '[Verse]\nword–, en dash')).toEqual([]);
		expect(checkRule(rule, '[Verse]\nword-, single hyphen')).toEqual([]);
		expect(checkRule(rule, '[Verse]\nPre- and post-game')).toEqual([]);
		expect(checkRule(rule, '[Verse]\nEn linje – og en til')).toEqual([]);
		expect(checkRule(rule, '[Verse]\nD-d-d-don’t do it')).toEqual([]);
	});

	it('reads an en dash or a hyphen that ends the line as a word cut short', () => {
		for (const text of ['[Verse]\nChromako–', '[Verse]\nChromako-', '[Verse]\n<i>Chromako-</i>']) {
			const [finding] = checkRule(rule, text);
			expect(finding?.message, text).toBe('Review this dash as a dropped-word dash.');
			expect(finding?.fixes?.[0]?.kind).toBe('preview');
			expect(applyRuleFixes(rule, text), text).toBe(text.replace(/[–-](?=<|$)/u, '—'));
		}
		expect(checkRule(rule, '[Verse]\nChromako—')).toEqual([]);
	});

	it('asks for an apostrophe where an em dash opens a contraction', () => {
		const text = '[Verse]\nBlow the whole spot up, —cause I ain’t';
		const [finding] = checkRule(rule, text);
		expect(markedText(text, [finding!])).toEqual(['—']);
		expect(finding?.message).toBe('Open this contraction with an apostrophe, not an em dash.');
		expect(applyRuleFixes(rule, text)).toBe("[Verse]\nBlow the whole spot up, 'cause I ain’t");
		// A dash that follows a word, or opens any other word, is not an elision.
		expect(checkRule(rule, '[Verse]\nI ain’t—cause for alarm')).toEqual([]);
		expect(checkRule(rule, '[Verse]\n—and then she left')).toEqual([]);
	});

	it('groups the two patterns rather than interleaving them by offset', () => {
		// The engine sorts diagnostics globally, so the per-rule grouping here is
		// only what a direct `check` call returns.
		const text = '[Verse]\nword-- and more—, yes';
		expect(markedText(text, checkRule(rule, text))).toEqual(['—,', '--']);
	});

	it('reads inside supported markup, skips unsupported markup, and ignores headers', () => {
		const supported = '[Verse]\n<i>A word—,</i> tail';
		expect(markedText(supported, checkRule(rule, supported))).toEqual(['—,']);
		expect(checkRule(rule, '[Verse]\n<u>A word—,</u> tail')).toEqual([]);
		expect(checkRule(rule, '[Verse--]\nGo now')).toEqual([]);
	});

	it('reports each affected line separately', () => {
		const text = '[Verse]\nword--\nnext--';
		expect(markedText(text, checkRule(rule, text))).toEqual(['--', '--']);
		expect(applyRuleFixes(rule, text)).toBe('[Verse]\nword—\nnext—');
	});
});
