import { describe, expect, test } from 'vitest';
import {
	accountConflict,
	conflictRange,
	followConflicts,
	mergeExport,
	type ExportConflict
} from './export-merge.js';

const base = ['Hold on tight', 'Carry me home', '', 'Radio is playing', 'Hands are warm'].join(
	'\n'
);

describe('bringing a draft change into an edited export', () => {
	test('takes a line only the draft changed and keeps a line only the output changed', () => {
		const mine = base.replace('Hold on tight', 'EDITED IN EXPORT');
		const theirs = base.replace('Hands are warm', 'Hands are warm!');
		const merged = mergeExport(base, mine, theirs);
		expect(merged?.text).toBe(
			['EDITED IN EXPORT', 'Carry me home', '', 'Radio is playing', 'Hands are warm!'].join('\n')
		);
		expect(merged?.lines).toEqual([5]);
		expect(merged?.conflicts).toEqual([]);
		expect(merged?.accounted).toBe(theirs);
	});

	test('answers neighbouring lines one by one', () => {
		const mine = base.replace('Hold on tight', 'Hold on tight (Yeah)');
		const theirs = base.replace('Carry me home', 'Carry me home again');
		const merged = mergeExport(base, mine, theirs);
		expect(merged?.text.split('\n').slice(0, 2)).toEqual([
			'Hold on tight (Yeah)',
			'Carry me home again'
		]);
		expect(merged?.lines).toEqual([2]);
		expect(merged?.conflicts).toEqual([]);
	});

	test('brings in lines the draft added and drops lines the draft removed', () => {
		const mine = base.replace('Radio is playing', 'Radio is playing something old');
		const theirs = ['Hold on tight', 'A new second line', '', 'Radio is playing', 'Hands are warm']
			.join('\n')
			.replace('Hands are warm', 'Hands are warm\nOne more line');
		const merged = mergeExport(base, mine, theirs);
		expect(merged?.text).toBe(
			[
				'Hold on tight',
				'A new second line',
				'',
				'Radio is playing something old',
				'Hands are warm',
				'One more line'
			].join('\n')
		);
		expect(merged?.lines).toEqual([2, 6]);
		expect(merged?.conflicts).toEqual([]);
	});

	test('counts lines the draft dropped', () => {
		const theirs = ['Hold on tight', '', 'Radio is playing', 'Hands are warm'].join('\n');
		const merged = mergeExport(base, base.replace('Hands', 'hands'), theirs);
		expect(merged?.text).toBe(
			['Hold on tight', '', 'Radio is playing', 'hands are warm'].join('\n')
		);
		expect(merged?.removed).toBe(1);
		expect(merged?.lines).toEqual([]);
	});

	test('a line added beside a changed line is not a disagreement', () => {
		const mine = `${base.replace('Hold on tight', 'HOLD ON TIGHT')}\nMore`;
		const theirs = base.replace('Hands are warm', 'Hands are cold');
		const merged = mergeExport(base, mine, theirs);
		expect(merged?.text).toBe(
			['HOLD ON TIGHT', 'Carry me home', '', 'Radio is playing', 'Hands are cold', 'More'].join(
				'\n'
			)
		);
		expect(merged?.lines).toEqual([5]);
		expect(merged?.conflicts).toEqual([]);
		expect(merged?.accounted).toBe(theirs);
	});

	test('two lines added at one point keep the output and hold the draft back', () => {
		const merged = mergeExport('One\nTwo', 'One\nMine\nTwo', 'One\nTheirs\nTwo');
		expect(merged?.text).toBe('One\nMine\nTwo');
		expect(merged?.conflicts).toEqual([
			{ mine: ['Mine'], theirs: ['Theirs'], line: 1, at: 1, held: 0 }
		]);
		expect(merged?.accounted).toBe('One\nTwo');
	});

	test('merges two changes to one line that keep clear of each other', () => {
		const merged = mergeExport('i dont know', 'I dont know', "i don't know");
		expect(merged?.text).toBe("I don't know");
		expect(merged?.lines).toEqual([1]);
		expect(merged?.conflicts).toEqual([]);
	});

	test('keeps the output where both changed the same words, and holds the conflict back', () => {
		const mine = base.replace('Carry me home', 'Carry me home (Yeah)');
		const theirs = base.replace('Carry me home', 'Carry me home!');
		const merged = mergeExport(base, mine, theirs);
		expect(merged?.text).toBe(mine);
		expect(merged?.lines).toEqual([]);
		expect(merged?.conflicts).toEqual([
			{ mine: ['Carry me home (Yeah)'], theirs: ['Carry me home!'], line: 1, at: 1, held: 1 }
		]);
		// The same conflict is found again from what was answered for.
		expect(merged?.accounted).toBe(base);
		expect(mergeExport(merged!.accounted, merged!.text, theirs)?.conflicts).toHaveLength(1);
	});

	test('asks nothing about lines the output removed on purpose', () => {
		const mine = ['Hold on tight', '', 'Radio is playing', 'Hands are warm'].join('\n');
		const theirs = base.replace('Carry me home', 'Carry me home!');
		const merged = mergeExport(base, mine, theirs);
		expect(merged?.text).toBe(mine);
		expect(merged?.conflicts).toEqual([]);
		expect(merged?.accounted).toBe(theirs);
	});

	test('reports a line the output edited and the draft dropped', () => {
		const mine = base.replace('Carry me home', 'Carry me back home');
		const theirs = ['Hold on tight', '', 'Radio is playing', 'Hands are warm'].join('\n');
		const merged = mergeExport(base, mine, theirs);
		expect(merged?.text).toBe(mine);
		expect(merged?.conflicts).toEqual([
			{ mine: ['Carry me back home'], theirs: [], line: 1, at: 1, held: 1 }
		]);
	});

	test('changes nothing when the draft generates what it did before', () => {
		const mine = base.replace('Hold', 'HOLD');
		const merged = mergeExport(base, mine, base);
		expect(merged).toMatchObject({ text: mine, lines: [], removed: 0, conflicts: [] });
	});

	test('keeps a final line break and the same change made on both sides', () => {
		const merged = mergeExport('One\nTwo\n', 'One!\nTwo\n', 'One!\nTwo\nThree\n');
		expect(merged?.text).toBe('One!\nTwo\nThree\n');
		expect(merged?.lines).toEqual([3]);
	});

	test('asks only about the edited line when the output added a line beside it', () => {
		const mine = base.replace('Carry me home', 'Carry me home (Yeah)\nMy new line');
		const theirs = base.replace('Carry me home', 'Carry me home!');
		const merged = mergeExport(base, mine, theirs);
		expect(merged?.text).toBe(mine);
		// Taking the draft's wording replaces one line, and the added one stays.
		expect(merged?.conflicts).toEqual([
			{ mine: ['Carry me home (Yeah)'], theirs: ['Carry me home!'], line: 1, at: 1, held: 1 }
		]);
		const above = mergeExport(
			base,
			base.replace('Carry me home', 'An opening line\nCarry me home (Yeah)'),
			theirs
		);
		expect(above?.conflicts).toEqual([
			{ mine: ['Carry me home (Yeah)'], theirs: ['Carry me home!'], line: 2, at: 1, held: 1 }
		]);
	});

	test('brings in a line the draft added beside a line both sides edited', () => {
		const mine = base.replace('Carry me home', 'Carry me home (Yeah)');
		const theirs = base.replace('Carry me home', 'Carry me home!\nA line the draft added');
		const merged = mergeExport(base, mine, theirs)!;
		expect(merged.text).toBe(
			base.replace('Carry me home', 'Carry me home (Yeah)\nA line the draft added')
		);
		expect(merged.lines).toEqual([3]);
		expect(merged.conflicts).toEqual([
			{ mine: ['Carry me home (Yeah)'], theirs: ['Carry me home!'], line: 1, at: 1, held: 1 }
		]);
		// Keeping the output's line is an answer about that line alone.
		expect(
			accountConflict(merged.accounted, merged.conflicts, merged.conflicts[0]!).accounted
		).toBe(theirs);
	});

	test('merges an edit into the half of a split line it belongs to', () => {
		const merged = mergeExport(
			'Hold on, hold on tight',
			'Hold on,\nhold on tight',
			'Hold on, hold on tight!'
		);
		expect(merged?.text).toBe('Hold on,\nhold on tight!');
		expect(merged?.conflicts).toEqual([]);
	});

	test('asks about the whole stretch when nothing says which line is the old one', () => {
		// Lines added by both sides at one point.
		const both = mergeExport(
			'Carry me home',
			'Carry me home (Yeah)\nMine below',
			'Carry me home!\nTheirs below'
		);
		expect(both?.conflicts).toEqual([
			{
				mine: ['Carry me home (Yeah)', 'Mine below'],
				theirs: ['Carry me home!', 'Theirs below'],
				line: 0,
				at: 0,
				held: 1
			}
		]);
		// A line rewritten past recognition, with one added beside it.
		const rewritten = mergeExport(
			'Carry me home',
			'Something else entirely\nAnd another',
			'Carry me home!'
		);
		expect(rewritten?.conflicts[0]?.mine).toEqual(['Something else entirely', 'And another']);
	});

	test('refuses a draft that now holds another song', () => {
		const other = [
			'Monday morning traffic',
			'Every single billboard',
			'',
			'Gone like summer',
			'Running down the interstate'
		].join('\n');
		// Lined up by position, the line added for the old song would be carried
		// into the new one.
		expect(mergeExport(base, `${base}\n(Spoken outro)`, other)).toBeUndefined();
		// The same song with a verse added or cut is still that song.
		expect(mergeExport(base, base.replace('Hold', 'HOLD'), `${base}\n\n${other}`)).toBeDefined();
		expect(mergeExport(`${base}\n\n${other}`, `${base}!\n\n${other}`, base)).toBeDefined();
		expect(mergeExport(base, base.replace('Hold', 'HOLD'), '')).toBeUndefined();
	});

	test('refuses texts too far apart to line up', () => {
		const far = (seed: string) =>
			Array.from({ length: 2000 }, (_value, index) => `${seed} ${index}`).join('\n');
		expect(mergeExport(far('a'), far('b'), far('c'))).toBeUndefined();
	});
});

describe('answering a conflict', () => {
	const mine = [
		'Hold on tight (Yeah)',
		'Carry me home',
		'',
		'Radio is playing',
		'Hands are warm (Oh)'
	].join('\n');
	const theirs = [
		'Hold on tight!',
		'A new line',
		'Carry me home',
		'',
		'Radio',
		'Hands are cold'
	].join('\n');

	test('moves the conflicts after it and stops asking about it', () => {
		const merged = mergeExport(base, mine, theirs)!;
		expect(merged.conflicts.map((conflict) => conflict.mine[0])).toEqual([
			'Hold on tight (Yeah)',
			'Hands are warm (Oh)'
		]);
		const [first, second] = merged.conflicts;
		const answered = accountConflict(merged.accounted, merged.conflicts, first!);
		expect(answered.conflicts).toHaveLength(1);
		const again = mergeExport(answered.accounted, merged.text, theirs)!;
		expect(again.conflicts.map((conflict) => conflict.mine[0])).toEqual(['Hands are warm (Oh)']);
		const done = accountConflict(answered.accounted, answered.conflicts, answered.conflicts[0]!);
		expect(done.accounted).toBe(theirs);
		expect(second).toBeDefined();
	});

	test('stays with its own line when the same words stand on another', () => {
		const before = ['Verse one', 'Echo (Yeah)', '', 'Verse two', 'Echo (Yeah)'].join('\n');
		const conflict: ExportConflict = {
			mine: ['Echo (Yeah)'],
			theirs: ['Echo tonight'],
			line: 1,
			at: 1,
			held: 1
		};
		expect(conflictRange(before, conflict)).toEqual({ from: 10, to: 21 });
		// Its line reworded, taken from the draft, or deleted: answered, and the
		// identical line further down is not asked about in its place.
		for (const after of [
			before.replace('Echo (Yeah)', 'Echo (Yeah, yeah)'),
			before.replace('Echo (Yeah)', 'Echo tonight'),
			before.replace('Echo (Yeah)\n', '')
		])
			expect(followConflicts(before, after, [conflict])).toEqual([undefined]);
		// Edits around it move it and leave it standing.
		const above = `New first line\n${before}`;
		expect(followConflicts(before, above, [conflict])).toEqual([{ ...conflict, line: 2 }]);
		expect(conflictRange(above, { ...conflict, line: 2 })).toEqual({ from: 25, to: 36 });
		const elsewhere = before.replace('Verse two', 'Verse 2').replace(/Echo \(Yeah\)$/u, 'Echo');
		expect(followConflicts(before, elsewhere, [conflict])).toEqual([conflict]);
		expect(followConflicts(before, before, [conflict])).toEqual([conflict]);
	});

	test('follows a conflict of several lines only while every line stands', () => {
		const before = ['One', 'Two', 'Three', 'Four'].join('\n');
		const conflict: ExportConflict = {
			mine: ['Two', 'Three'],
			theirs: ['2'],
			line: 1,
			at: 1,
			held: 2
		};
		expect(followConflicts(before, `Zero\n${before}`, [conflict])).toEqual([
			{ ...conflict, line: 2 }
		]);
		expect(followConflicts(before, before.replace('Three', 'Three!'), [conflict])).toEqual([
			undefined
		]);
		expect(followConflicts(before, before.replace('Two\n', 'Two\nBetween\n'), [conflict])).toEqual([
			undefined
		]);
		expect(conflictRange('One\nTwo', { ...conflict, line: 4 })).toBeUndefined();
	});
});
