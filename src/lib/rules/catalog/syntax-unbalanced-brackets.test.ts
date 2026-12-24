import { describe, expect, it } from 'vitest';
import { checkRule, markedText } from '../rule-test-utils.js';
import { syntaxUnbalancedBracketsRule as rule } from './syntax-unbalanced-brackets.js';

describe('syntax.unbalanced-brackets', () => {
	it('reports an uneven delimiter count in a closed parsed header without guessing a fix', () => {
		const text = '[[Verse]\nLine';
		const [finding] = checkRule(rule, text);
		expect(markedText(text, [finding!])).toEqual(['[[Verse]']);
		expect(finding?.message).toBe('The brackets in this section header do not match.');
		expect(finding?.fixes).toBeUndefined();
	});
});
