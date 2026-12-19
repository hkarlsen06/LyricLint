import { describe, expect, it } from 'vitest';
import type { AtomicDocumentEdit, Diagnostic, DiagnosticFix, TextEdit } from '#lib/core/types.js';
import { carryToLinkedCopies, describeFixBatch, linkPlaces } from './fix-batch.js';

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

	it('counts a linked copy its press writes on a line the row does not list', () => {
		expect(describeFixBatch(fix('safe'), 2, 2, { count: 1, total: 1 })?.label).toBe('Fix all 3');
		expect(describeFixBatch(fix('safe'), 1, 2, { count: 0, total: 1 })).toEqual({
			count: 1,
			label: 'Fix 1',
			widest: 'Fix all 3'
		});
		// The copy rides on a lone place's own fix and makes no batch of it.
		expect(describeFixBatch(fix('safe'), 1, 1, { count: 1, total: 1 })).toBeUndefined();
	});
});

// Rules: docs/subsystems/diagnostics.md (*Lines a section link ties are ticked, drawn and
// written together*).
describe('the lines of a row that a section link ties', () => {
	const at = (from: number): Diagnostic => ({
		from,
		to: from + 4,
		ruleId: 'contraction.apostrophe',
		severity: 'warning',
		message: '“dont” looks like a contraction missing an apostrophe.',
		explanation: 'Contractions take an apostrophe.',
		sourceIds: [],
		fixes: [
			{
				kind: 'preview',
				label: "Replace with don't",
				edit: { baseRevision: 1, edits: [{ from, to: from + 4, insert: "don't" }] }
			}
		]
	});
	const change = (place: Diagnostic) => place.fixes![0]!.edit.edits[0]!;
	/** A document where the places at these offsets are copies of one another. */
	const linking =
		(...sets: number[][]) =>
		(edit: AtomicDocumentEdit): TextEdit[] => {
			const from = edit.edits[0]!.from;
			const copies = sets.find((set) => set.includes(from)) ?? [];
			return copies
				.filter((other) => other !== from)
				.map((other) => ({ from: other, to: other + 4, insert: "don't" }));
		};

	it('ties the places whose fixes one press writes, and leaves the rest alone', () => {
		const [first, verse, second] = [at(10), at(50), at(90)];
		const links = linkPlaces([first, verse, second], first.fixes![0]!, linking([10, 90]));

		expect(links.partners.get(first)).toEqual([second]);
		expect(links.partners.get(second)).toEqual([first]);
		expect(links.partners.has(verse)).toBe(false);
		expect(links.carried.size).toBe(0);
	});

	it('makes one set of three copies', () => {
		const places = [at(10), at(50), at(90)];
		const links = linkPlaces(places, places[0]!.fixes![0]!, linking([10, 50, 90]));

		expect(links.partners.get(places[1]!)).toEqual([places[0], places[2]]);
	});

	it('reports a copy that no listed place answers for', () => {
		const [first, verse] = [at(10), at(50)];
		const links = linkPlaces([first, verse], first.fixes![0]!, linking([10, 90]));

		expect(links.partners.size).toBe(0);
		expect(links.carried.get(first)).toEqual([{ from: 90, to: 94, insert: "don't" }]);
	});

	it('writes each copy once, in document order, beside the fixes that were chosen', () => {
		const [first, verse, second] = [at(10), at(50), at(90)];
		const fixes = [first, verse].map((place) => place.fixes![0]!);
		const merged = { baseRevision: 1, edits: fixes.map((entry) => entry.edit.edits[0]!) };

		const carried = carryToLinkedCopies(merged, fixes, linking([10, 90]));
		expect(carried.edit.edits).toEqual([change(first), change(verse), change(second)]);
		expect(carried.carried).toEqual([change(second)]);

		// Every copy chosen: nothing is added, and nothing is written twice.
		const all = [first, verse, second].map((place) => place.fixes![0]!);
		const whole = { baseRevision: 1, edits: all.map((entry) => entry.edit.edits[0]!) };
		expect(carryToLinkedCopies(whole, all, linking([10, 90])).edit).toBe(whole);
	});

	it('gives way to a fix already written where a copy would land', () => {
		const [first, other] = [at(10), at(90)];
		const fixes = [first.fixes![0]!, { ...other.fixes![0]! }];
		fixes[1]!.edit = { baseRevision: 1, edits: [{ from: 88, to: 96, insert: 'do not' }] };
		const merged = { baseRevision: 1, edits: fixes.map((entry) => entry.edit.edits[0]!) };

		expect(carryToLinkedCopies(merged, fixes, linking([10, 90])).edit).toBe(merged);
	});
});
