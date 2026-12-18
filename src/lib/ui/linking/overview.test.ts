import { describe, expect, it } from 'vitest';
import { parseDocument } from '#lib/core/parser.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import { linkingOverview } from './overview.js';

const overviewOf = (text: string, links: Parameters<typeof linkingOverview>[2] = []) =>
	linkingOverview(parseDocument(text), englishLanguagePack, links);

describe('linking overview', () => {
	it('offers identical choruses once, with one press that links them', () => {
		const overview = overviewOf('[Chorus]\nHold on tight\n\n[Chorus]\nHold on tight');
		expect(overview.linked).toEqual([]);
		expect(overview.available).toHaveLength(1);
		const row = overview.available[0]!;
		expect(row.headerFrom).toBe(0);
		expect(row.names).toBe('Chorus 1 & 2');
		expect(row.members.map((member) => member.line)).toEqual([1, 4]);
		expect(row.fact).toBe('2 choruses, identical');
		expect(row.quick?.plan).toEqual({
			headers: row.members.map((member) => member.id),
			unify: [],
			fills: [],
			unlink: [],
			edits: false
		});
		expect(row.quick?.outcome).toBe('Linked 2 choruses. No lyrics changed.');
	});

	it('counts the differing lines and offers a review instead of a blind link', () => {
		const row = overviewOf(
			'[Chorus]\nHold on tight\nDo not let go\n\n[Chorus]\nHold on tight\nDo not let me go'
		).available[0]!;
		expect(row.fact).toBe('2 choruses, 1 line differs');
		expect(row.identical).toBe(false);
		expect(row.quick).toBeUndefined();
	});

	it('sends a set with an empty copy to the review, where the fill is shown', () => {
		const row = overviewOf('[Chorus]\nHold on tight\n\n[Chorus]\nHold on tight\n\n[Chorus]\n')
			.available[0]!;
		expect(row.members).toHaveLength(3);
		expect(row.fact).toBe('3 choruses, Chorus 3 has no lyrics yet');
		expect(row.quick).toBeUndefined();
	});

	it('retains a stored cross-name link after its lyrics diverge completely', () => {
		const overview = overviewOf('[Intro]\nHold on tight\n\n[Outro]\nEvery road ends somewhere', [
			{
				lines: [1, 4],
				holes: [
					{ line: 2, column: 0, endLine: 2, endColumn: 13 },
					{ line: 5, column: 0, endLine: 5, endColumn: 25 }
				]
			}
		]);
		expect(overview.available).toEqual([]);
		expect(overview.linked).toHaveLength(1);
		expect(overview.linked[0]?.members.map((member) => member.name)).toEqual(['Intro', 'Outro']);
	});

	it('keeps stored membership out of the available list when the words agree', () => {
		const overview = overviewOf('[Chorus]\nHold on tight\n\n[Chorus]\nHold on tight', [
			{ lines: [1, 4] }
		]);
		expect(overview.available).toEqual([]);
		expect(overview.linked[0]?.fact).toBe('2 choruses, all match');
	});

	it('offers a newly pasted copy as an addition to the link it matches', () => {
		const overview = overviewOf(
			'[Chorus 1]\nHold on tight\n\n[Chorus 2]\nHold on tight\n\n[Chorus 3]\nHold on tight',
			[{ lines: [1, 4] }]
		);
		expect(overview.available).toEqual([]);
		const row = overview.linked[0]!;
		expect(row.members.map((member) => member.line)).toEqual([1, 4]);
		expect(row.addable?.names).toBe('Chorus 3');
		expect(row.addable?.ids).toHaveLength(1);
	});

	it('names another link that shares these lyrics without offering to take it apart', () => {
		const overview = overviewOf(
			'[Intro]\nHold on tight\n\n[Chorus]\nHold on tight\n\n[Chorus]\nHold on tight\n\n[Outro]\nHold on tight',
			[{ lines: [1, 10] }, { lines: [4, 7] }]
		);
		expect(overview.available).toEqual([]);
		expect(overview.linked.map((row) => row.names)).toEqual(['Intro & Outro', 'Chorus 1 & 2']);
		expect(overview.linked[0]?.similar).toBe('Chorus 1 & 2');
		expect(overview.linked[0]?.addable).toBeUndefined();
	});

	it('names a section that only quotes the set beside it, never as a member', () => {
		const overview = overviewOf(
			'[Intro]\nHold on tight, never let go\n\n[Chorus]\nHold on tight, never let go\nWe ride tonight\n\n[Chorus]\nHold on tight, never let go\nWe ride tonight'
		);
		expect(overview.available).toHaveLength(1);
		const row = overview.available[0]!;
		expect(row.names).toBe('Chorus 1 & 2');
		expect(row.similar).toBe('Intro');
	});

	it('offers a section repeated under another name once', () => {
		const overview = overviewOf('[Intro]\nHold on tight\n\n[Outro]\nHold on tight');
		expect(overview.available).toHaveLength(1);
		expect(overview.available[0]?.names).toBe('Intro & Outro');
		expect(overview.available[0]?.fact).toBe('2 sections, identical');
	});
});
