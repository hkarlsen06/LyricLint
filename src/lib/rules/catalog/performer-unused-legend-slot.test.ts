import { describe, expect, it } from 'vitest';
import { applyEdits, checkRule } from '../rule-test-utils.js';
import { performerUnusedLegendSlotRule as rule } from './performer-unused-legend-slot.js';

describe('performer.unused-legend-slot', () => {
	it('removes the complete legend when no declared slot is used', () => {
		const text = '[Verse: <i>B</i>]\nPlain voice';
		const [finding] = checkRule(rule, text);
		expect(applyEdits(text, finding?.fixes?.[0]?.edit.edits ?? [])).toBe('[Verse]\nPlain voice');
	});

	it('accepts used slots and avoids pruning unsafe or empty sections', () => {
		expect(checkRule(rule, '[Verse: A & <i>B</i>]\nA sings\n<i>B sings</i>')).toEqual([]);
		expect(checkRule(rule, '[Verse: A & <i>B</i>]\n<u>Unknown markup</u>')).toEqual([]);
		expect(checkRule(rule, '[Verse: A & <i>B</i>]')).toEqual([]);
	});
});
