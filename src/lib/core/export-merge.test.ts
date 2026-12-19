import { describe, expect, test } from 'vitest';
import { accountConflict, locateConflict, mergeExport } from './export-merge.js';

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

	test('finds its lines again nearest where they were, and not once they are edited', () => {
		const text = ['Echo', 'Other', 'Echo', 'Last'].join('\n');
		const conflict = { mine: ['Echo'], theirs: ['Echo!'], line: 2, at: 2, held: 1 };
		expect(locateConflict(text, conflict)).toEqual({ from: 11, to: 15, line: 2 });
		expect(locateConflict(text, { ...conflict, line: 0 })).toEqual({ from: 0, to: 4, line: 0 });
		expect(locateConflict(text.replaceAll('Echo', 'Echoes'), conflict)).toBeUndefined();
	});
});
