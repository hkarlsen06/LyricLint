import { describe, expect, it } from 'vitest';
import {
	compareSections,
	rowDiffers,
	unifyRow,
	wordingChange,
	type CompareRow,
	type SectionComparison
} from './link-compare.js';

/** Sections laid out as a document, so every offset the comparison reports is a real one. */
function song(bodies: readonly string[]) {
	let text = '';
	const members = bodies.map((body, index) => {
		const header = text.length;
		text += `[Part ${index + 1}]`;
		const from = text.length;
		text += `${body ? `\n${body}` : ''}\n\n`;
		return { header, from, text: text.slice(from, text.length - 2) };
	});
	return { text, members, headers: members.map((member) => member.header) };
}

const CHORUS = [
	'Hold on, hold on, don’t let me go',
	'The night is long but we both know',
	'Every mile is a mile too slow',
	'Hold on, hold on, don’t let me go'
].join('\n');
const TYPO = CHORUS.replace('too slow', 'to slow').replace(
	'The night is long but we both know',
	'The night is long but we both know (Don’t let go)'
);
const LAST = [
	'Hold on, hold on, don’t let me go (Oh-oh)',
	'The night is long but we both know',
	'Every mile is a mile too slow',
	'Hold on tight, I won’t let you go'
].join('\n');
const INTRO = ['Hold on, hold on, don’t let me go', 'Hold on, hold on'].join('\n');

function shape(comparison: SectionComparison, headers: readonly number[]) {
	const name = (header: number) => headers.indexOf(header) + 1;
	return comparison.rows.map((row) => ({
		wordings: row.wordings.map((wording) => [wording.text, wording.headers.map(name)]),
		missing: row.missing.map(name)
	}));
}

function marked(row: CompareRow): string[] {
	return row.wordings.map((wording) =>
		wording.parts.map((part) => (part.differs ? `[${part.text}]` : part.text)).join('')
	);
}

/** The document after a unification, the way the link action applies one. */
function unified(text: string, row: CompareRow, chosen: number): string {
	const plan = unifyRow(row, chosen)!;
	let result = text;
	for (const range of [...plan.ranges].sort((left, right) => right.from - left.from)) {
		result = result.slice(0, range.from) + plan.text + result.slice(range.to);
	}
	return result;
}

describe('compareSections', () => {
	it('draws a line every copy sings once and a differing line as its distinct wordings', () => {
		const { members, headers } = song([CHORUS, TYPO, LAST]);
		const comparison = compareSections(members);
		expect(comparison.comparable).toBe(true);
		expect(comparison.empty).toEqual([]);
		expect(shape(comparison, headers)).toEqual([
			{
				wordings: [
					['Hold on, hold on, don’t let me go', [1, 2]],
					['Hold on, hold on, don’t let me go (Oh-oh)', [3]]
				],
				missing: []
			},
			{
				wordings: [
					['The night is long but we both know', [1, 3]],
					['The night is long but we both know (Don’t let go)', [2]]
				],
				missing: []
			},
			{
				wordings: [
					['Every mile is a mile too slow', [1, 3]],
					['Every mile is a mile to slow', [2]]
				],
				missing: []
			},
			{
				wordings: [
					['Hold on, hold on, don’t let me go', [1, 2]],
					['Hold on tight, I won’t let you go', [3]]
				],
				missing: []
			}
		]);
		expect(comparison.rows.every(rowDiffers)).toBe(true);
	});

	it('reports where each line stands, with its ends trimmed', () => {
		const { text, members } = song(['  Hold on  \n\nNever let go', 'Hold on\nNever let go']);
		const comparison = compareSections(members);
		expect(
			comparison.rows.map((row) =>
				row.wordings.flatMap((wording) =>
					wording.lines.map((line) => text.slice(line.from, line.to))
				)
			)
		).toEqual([
			['Hold on', 'Hold on'],
			['Never let go', 'Never let go']
		]);
		expect(comparison.rows.some(rowDiffers)).toBe(false);
	});

	it('keeps a one-word typo its own row when a short section joins', () => {
		const { members, headers } = song([INTRO, CHORUS, TYPO, CHORUS]);
		const rows = shape(compareSections(members), headers);
		expect(rows).toContainEqual({
			wordings: [
				['Every mile is a mile too slow', [2, 4]],
				['Every mile is a mile to slow', [3]]
			],
			missing: [1]
		});
		// The intro's two lines sit on chorus rows; neither opens a row of its own.
		expect(rows).toHaveLength(4);
		expect(rows[0]).toEqual({
			wordings: [['Hold on, hold on, don’t let me go', [1, 2, 3, 4]]],
			missing: []
		});
	});

	it('seats a rewritten line beside the line it replaced', () => {
		const { members, headers } = song([
			'Hold on tight\nNever let go',
			'Hold on tight\nSomething else entirely'
		]);
		expect(shape(compareSections(members), headers)).toEqual([
			{ wordings: [['Hold on tight', [1, 2]]], missing: [] },
			{
				wordings: [
					['Never let go', [1]],
					['Something else entirely', [2]]
				],
				missing: []
			}
		]);
	});

	it('leaves a line only one copy has as a row the others are missing from', () => {
		const { members, headers } = song([
			'Hold on tight\nNever let go',
			'Hold on tight\nNever let go\nOne more time'
		]);
		const rows = shape(compareSections(members), headers);
		expect(rows.at(-1)).toEqual({ wordings: [['One more time', [2]]], missing: [1] });
		expect(rowDiffers(compareSections(members).rows.at(-1)!)).toBe(true);
	});

	it('sets a section with no lyrics aside instead of comparing it', () => {
		const { members, headers } = song(['Hold on tight', '', 'Hold on tight']);
		const comparison = compareSections(members);
		expect(comparison.empty).toEqual([headers[1]]);
		expect(shape(comparison, headers)).toEqual([
			{ wordings: [['Hold on tight', [1, 3]]], missing: [] }
		]);
	});

	it('marks exactly the words a wording does not share with every other', () => {
		const { members } = song([CHORUS, TYPO, LAST]);
		const rows = compareSections(members).rows;
		expect(marked(rows[0]!)).toEqual([
			'Hold on, hold on, don’t let me go',
			'Hold on, hold on, don’t let me go [(Oh-oh)]'
		]);
		expect(marked(rows[2]!)).toEqual([
			'Every mile is a mile [too] slow',
			'Every mile is a mile [to] slow'
		]);
		expect(marked(rows[3]!)).toEqual([
			'Hold on, [hold on, don’t] let [me] go',
			'Hold on [tight], [I won’t] let [you] go'
		]);
	});

	it('measures three wordings against what all of them share', () => {
		const { members } = song([
			'Hold on, let me go',
			'Hold on, let me go now',
			'Hold on, set me free'
		]);
		expect(marked(compareSections(members).rows[0]!)).toEqual([
			'Hold on, [let] me [go]',
			'Hold on, [let] me [go now]',
			'Hold on, [set] me [free]'
		]);
	});

	it('reads unspaced scripts a character at a time', () => {
		const { members } = song(['我爱你一万年', '我爱你一千年']);
		expect(marked(compareSections(members).rows[0]!)).toEqual(['我爱你一[万]年', '我爱你一[千]年']);
	});

	it('says a spacing-only difference differs', () => {
		const { members } = song(['Hold  on', 'Hold on']);
		const row = compareSections(members).rows[0]!;
		expect(row.wordings).toHaveLength(2);
		expect(marked(row)).toEqual(['[Hold  on]', '[Hold on]']);
	});

	it('refuses a pasted document instead of arranging it', () => {
		const long = Array.from({ length: 401 }, (_, index) => `line ${index}`).join('\n');
		const { members } = song([long, long]);
		expect(compareSections(members)).toEqual({ rows: [], empty: [], comparable: false });
	});
});

describe('wordingChange', () => {
	const written = (from: string, to: string) =>
		wordingChange(from, to)
			.map((change) =>
				change.kind === 'same'
					? change.text
					: change.kind === 'del'
						? `{-${change.text}-}`
						: `{+${change.text}+}`
			)
			.join('');

	it('strikes a replaced word and inserts its correction in place', () => {
		expect(written('Every mile is a mile to slow', 'Every mile is a mile too slow')).toBe(
			'Every mile is a mile {-to-}{+too+} slow'
		);
	});

	it('replaces each rewritten stretch as one piece and keeps shared words standing', () => {
		expect(written('Hold on, don’t let me go', 'Hold on tight, I won’t let you go')).toBe(
			'Hold on{+ tight+}, {-don’t-}{+I won’t+} let {-me-}{+you+} go'
		);
	});

	it('adds and removes an ad-lib with its own space', () => {
		expect(written('We both know', 'We both know (Oh-oh)')).toBe('We both know{+ (Oh-oh)+}');
		expect(written('Oh, we both know', 'We both know')).toBe('{-Oh, we-}{+We+} both know');
	});

	it('reads the same forwards as the target and backwards as the source', () => {
		const from = 'Hold on tight, I won’t let you go';
		const to = 'Hold on, hold on, don’t let me go';
		const changes = wordingChange(from, to);
		const join = (skip: string) =>
			changes
				.filter((change) => change.kind !== skip)
				.map((change) => change.text)
				.join('');
		expect(join('del')).toBe(to);
		expect(join('ins')).toBe(from);
	});
});

describe('unifyRow', () => {
	it('names the whole word that changes, in every copy that has the line', () => {
		const { text, members } = song([CHORUS, TYPO, CHORUS]);
		const row = compareSections(members).rows[2]!;
		const plan = unifyRow(row, 0)!;
		expect(plan.text).toBe('too');
		expect(plan.ranges.map((range) => text.slice(range.from, range.to))).toEqual([
			'too',
			'too',
			'to'
		]);
		expect(unified(text, row, 0)).toBe(
			song([CHORUS, TYPO.replace('to slow', 'too slow'), CHORUS]).text
		);
	});

	it('adds an ad-lib at the end of the copies that lack it, and removes it from the one that has it', () => {
		const { text, members } = song([CHORUS, TYPO]);
		const row = compareSections(members).rows[1]!;
		expect(unifyRow(row, 1)).toMatchObject({ text: ' (Don’t let go)' });
		expect(unified(text, row, 1)).toBe(
			song([CHORUS.replace('both know', 'both know (Don’t let go)'), TYPO]).text
		);
		expect(unified(text, row, 0)).toBe(song([CHORUS, TYPO.replace(' (Don’t let go)', '')]).text);
	});

	it('gives every copy one range trimmed to what all the wordings share at both ends', () => {
		const { text, members } = song([
			CHORUS,
			TYPO.replace('don’t let me go', 'don’t let me go, no'),
			LAST
		]);
		const row = compareSections(members).rows[0]!;
		expect(row.wordings).toHaveLength(3);
		const plan = unifyRow(row, 0)!;
		expect(plan.ranges).toHaveLength(3);
		const after = unified(text, row, 0);
		const lines = compareSections(song([CHORUS, CHORUS, CHORUS]).members).rows[0]!.wordings[0]!
			.text;
		expect(after.split(lines).length - 1).toBeGreaterThanOrEqual(3);
	});

	it('never starts a range inside a word', () => {
		const { text, members } = song(['Hold on tighter', 'Hold on tight']);
		const row = compareSections(members).rows[0]!;
		const plan = unifyRow(row, 0)!;
		expect(plan.text).toBe('tighter');
		expect(plan.ranges.map((range) => text.slice(range.from, range.to))).toEqual([
			'tighter',
			'tight'
		]);
	});

	it('has nothing to offer where every copy agrees', () => {
		const { members } = song(['Hold on', 'Hold on']);
		expect(unifyRow(compareSections(members).rows[0]!, 0)).toBeUndefined();
	});
});
