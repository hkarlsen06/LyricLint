import { describe, expect, it } from 'vitest';
import type { DiagnosticFix } from '#lib/core/types.js';
import { describeFixBatch } from './fix-batch.js';

const fix = (kind: DiagnosticFix['kind']): DiagnosticFix => ({
	kind,
	label: "Replace with don't",
	edit: { baseRevision: 1, edits: [{ from: 0, to: 4, insert: "don't" }] }
});

describe('the batch button names what its press changes', () => {
	it('reads `Fix all` for a reviewed-safe fix and `Apply to all` for any other', () => {
		expect(describeFixBatch(fix('safe'), 5, 5)?.label).toBe('Fix all 5');
		expect(describeFixBatch(fix('preview'), 5, 5)?.label).toBe('Apply to all 5');
	});

	it('counts the lines still ticked and keeps the width of its longest label', () => {
		expect(describeFixBatch(fix('safe'), 3, 5)).toEqual({
			count: 3,
			label: 'Fix 3',
			widest: 'Fix all 5'
		});
		expect(describeFixBatch(fix('preview'), 0, 5)).toEqual({
			count: 0,
			label: 'Apply to 0',
			widest: 'Apply to all 5'
		});
	});

	it('is nothing for a lone place, which the fix beside it already is', () => {
		expect(describeFixBatch(fix('safe'), 1, 1)).toBeUndefined();
		expect(describeFixBatch(fix('preview'), 0, 0)).toBeUndefined();
	});
});
