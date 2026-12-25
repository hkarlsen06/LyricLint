import { describe, expect, it } from 'vitest';
import { corpus } from '../../../services/rules-assistant/generated/rules-context-data.js';
import { loadRulePreviews } from './rule-previews.js';

describe('loadRulePreviews', () => {
	it('loads again after a failed load instead of keeping the rejection', async () => {
		const rules = corpus.rules;
		let reads = 0;
		Object.defineProperty(corpus, 'rules', {
			configurable: true,
			enumerable: true,
			get() {
				if (reads++ === 0) throw new Error('corpus unavailable');
				return rules;
			}
		});
		try {
			await expect(loadRulePreviews()).rejects.toThrow('corpus unavailable');
			await expect(loadRulePreviews()).resolves.toHaveProperty(
				'ruleSetVersion',
				corpus.ruleSetVersion
			);
		} finally {
			Object.defineProperty(corpus, 'rules', {
				configurable: true,
				enumerable: true,
				writable: true,
				value: rules
			});
		}
	});
});
