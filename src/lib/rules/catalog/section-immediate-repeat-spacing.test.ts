import { describe, expect, it } from 'vitest';
import { checkRule, markedText } from '../rule-test-utils.js';
import { sectionImmediateRepeatSpacingRule as rule } from './section-immediate-repeat-spacing.js';

describe('section.immediate-repeat-spacing', () => {
	it('marks the separator for an exact headerless repeat', () => {
		const text = '[Chorus]\nAgain\nTonight\n\nAgain\nTonight';
		expect(markedText(text, checkRule(rule, text))).toEqual(['\n\n']);
	});

	it('accepts changed bodies, differing headers, and unsupported markup', () => {
		expect(checkRule(rule, '[Chorus]\nAgain\nTonight\n\n[Chorus]\nAgain\nTomorrow')).toEqual([]);
		expect(checkRule(rule, '[Chorus]\nAgain\n\n[Verse]\nAgain')).toEqual([]);
		expect(checkRule(rule, '[Chorus]\n<u>Again</u>\n\n[Chorus]\n<u>Again</u>')).toEqual([]);
	});
});
