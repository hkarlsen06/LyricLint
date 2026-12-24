import { describe, expect, it } from 'vitest';
import { applyEdits, checkRule, markedText } from '../rule-test-utils.js';
import { performerLineLabelForbiddenRule as rule } from './performer-line-label-forbidden.js';

describe('performer.line-label-forbidden', () => {
	it('recognizes roster aliases and preserves indentation before the label', () => {
		const text = '[Verse]\n  [Both] Together now';
		const [finding] = checkRule(rule, text);
		expect(markedText(text, [finding!])).toEqual(['[Both]']);
		expect(applyEdits(text, finding?.fixes?.[0]?.edit.edits ?? [])).toBe('[Verse]\n  Together now');
	});
});
