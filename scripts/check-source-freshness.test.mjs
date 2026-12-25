import { describe, expect, test } from 'bun:test';
import { newestOf } from './check-source-freshness.ts';

describe('newestOf', () => {
	test('throws on an answer it cannot read, so the annotation counts as unread', () => {
		expect(() => newestOf({ response: {} })).toThrow();
		expect(() => newestOf({ response: { versions: [{ createdAt: 1800000000 }] } })).toThrow();
		expect(newestOf({ response: { versions: [] } })).toBeUndefined();
	});
});
