import { describe, expect, it } from 'vitest';
import { lineNumberAt } from '#lib/core/line-numbers.js';
import { parseDocument } from '#lib/core/parser.js';
import type { SectionLink } from '#lib/core/types.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import { norwegianLanguagePack } from '#lib/languages/no.js';
import { reviewFact, reviewModel, reviewState, type ReviewModel } from './review.js';

const CHORUS = [
	'Hold on tight, don’t let me go',
	'Carry me home through the afterglow',
	'Every mile is a mile too slow',
	'Hold on tight, don’t let me go'
];
const SONG = [
	'[Intro]',
	'Oh-oh, hold on tight',
	'Carry me home',
	'',
	'[Verse 1]',
	'Streetlights hum a tune I used to know',
	'Counting every crack along the road',
	'',
	'[Chorus]',
	...CHORUS,
	'',
	'[Verse 2]',
	'Radio is playing something old',
	'Hands are warm although the air is cold',
	'',
	'[Chorus]',
	`${CHORUS[0]} (Don’t let go)`,
	CHORUS[1],
	'Every mile is a mile to slow',
	CHORUS[3],
	'',
	'[Bridge]',
	'Nothing left to say, nothing left to prove',
	'',
	'[Chorus]',
	CHORUS[0],
	`${CHORUS[1]} (Oh-oh)`,
	CHORUS[2],
	'Hold on tight, I won’t let you go',
	'',
	'[Outro]',
	'Hold on tight',
	'Carry me home'
].join('\n');

function header(text: string, name: string, nth = 1): number {
	let at = -1;
	for (let seen = 0; seen < nth; seen += 1) at = text.indexOf(`[${name}]`, at + 1);
	if (at < 0) throw new Error(`${name} ${nth} is not in the song.`);
	return at;
}

function link(text: string, headers: readonly number[]): SectionLink {
	return { lines: headers.map((from) => lineNumberAt(text, from)) };
}

function model(text: string, from: number, links: SectionLink[] = [], add?: number[]): ReviewModel {
	const result = reviewModel(parseDocument(text), englishLanguagePack, links, {
		headerFrom: from,
		add
	});
	if (!result) throw new Error('No review for that header.');
	return result;
}

const ticked = (review: ReviewModel): string[] =>
	review.units.filter((unit) => review.initial.includes(unit.key)).map((unit) => unit.label);

describe('reviewModel', () => {
	it('ticks the opened section’s own kind and lists merely similar sections unticked', () => {
		const review = model(SONG, header(SONG, 'Chorus'));
		expect(ticked(review)).toEqual(['Chorus 1', 'Chorus 2', 'Chorus 3']);
		expect(review.units.filter((unit) => !unit.primary).map((unit) => unit.label)).toEqual([
			'Intro',
			'Outro'
		]);
	});

	it('gives the same set whichever chorus opened it', () => {
		const first = model(SONG, header(SONG, 'Chorus', 1));
		const last = model(SONG, header(SONG, 'Chorus', 3));
		expect(ticked(last)).toEqual(ticked(first));
	});

	it('reaches for the choruses from an intro that quotes them, and leaves the outro unticked', () => {
		const review = model(SONG, header(SONG, 'Intro'));
		expect(ticked(review)).toEqual(['Intro', 'Chorus 1', 'Chorus 2', 'Chorus 3']);
		const quiet = reviewModel(parseDocument(SONG), englishLanguagePack, [], {
			headerFrom: header(SONG, 'Intro'),
			reach: false
		});
		expect(quiet && ticked(quiet)).toEqual(['Intro']);
	});

	it('does not tick a chorus with unrelated lyrics', () => {
		const song = `${SONG}\n\n[Chorus]\nSomething else entirely here\nNothing shared with the rest`;
		const review = model(song, header(song, 'Chorus'));
		expect(ticked(review)).toEqual(['Chorus 1', 'Chorus 2', 'Chorus 3']);
		expect(review.units.find((unit) => unit.label === 'Chorus 4')).toMatchObject({
			primary: true,
			unlike: true
		});
	});

	it('ticks an empty section of the same kind so it can be filled', () => {
		const song = `${SONG}\n\n[Chorus]`;
		const review = model(song, header(song, 'Chorus', 4));
		expect(ticked(review)).toEqual(['Chorus 1', 'Chorus 2', 'Chorus 3', 'Chorus 4']);
		expect(review.units.at(-1)).toMatchObject({ empty: true });
	});

	it('manages an existing link with its members ticked and candidates listed unticked', () => {
		const song = `${SONG}\n\n[Chorus]\n${CHORUS.join('\n')}`;
		const choruses = [1, 2, 3].map((nth) => header(song, 'Chorus', nth));
		const review = model(song, choruses[1]!, [link(song, choruses)]);
		expect(review.home).toEqual(choruses);
		expect(ticked(review)).toEqual(['Chorus 1', 'Chorus 2', 'Chorus 3']);
		expect(review.units.map((unit) => [unit.label, unit.home, unit.primary])).toEqual([
			['Intro', false, false],
			['Chorus 1', true, true],
			['Chorus 2', true, true],
			['Chorus 3', true, true],
			['Outro', false, false],
			['Chorus 4', false, true]
		]);
		const adding = model(song, choruses[0]!, [link(song, choruses)], [header(song, 'Chorus', 4)]);
		expect(ticked(adding)).toEqual(['Chorus 1', 'Chorus 2', 'Chorus 3', 'Chorus 4']);
	});

	it('offers another link as one box that joins whole', () => {
		const song = `${SONG}\n\n[Chorus]\n${CHORUS.join('\n')}`;
		const first = [1, 2].map((nth) => header(song, 'Chorus', nth));
		const second = [3, 4].map((nth) => header(song, 'Chorus', nth));
		const links = [link(song, first), link(song, second)];
		const review = model(song, first[0]!, links);
		expect(review.units.find((unit) => unit.elsewhere)).toMatchObject({
			label: 'Chorus 3 & 4',
			ids: second,
			primary: true
		});
		expect(ticked(review)).toEqual(['Chorus 1', 'Chorus 2']);
	});

	it('names localized choruses as choruses', () => {
		const song = SONG.replaceAll('[Chorus]', '[Refreng]');
		const review = reviewModel(parseDocument(song), norwegianLanguagePack, [], {
			headerFrom: header(song, 'Refreng')
		})!;
		expect(reviewState(review, review.initial).title).toBe('Link 3 choruses');
	});
});

describe('reviewState', () => {
	const review = model(SONG, header(SONG, 'Chorus'));

	it('reads three choruses as four differing lines with nothing changing', () => {
		const state = reviewState(review, review.initial);
		expect(state.title).toBe('Link 3 choruses');
		expect(state.action).toBe('Link 3 choruses');
		expect(state.summary).toBe('4 lines differ, none changing.');
		expect(state.rows.map((row) => row.wordings.map((wording) => wording.label))).toEqual([
			['Chorus 1 & 3', 'Chorus 2'],
			['Chorus 1 & 2', 'Chorus 3'],
			['Chorus 1 & 3', 'Chorus 2'],
			['Chorus 1 & 2', 'Chorus 3']
		]);
		expect(state.plan).toMatchObject({ unify: [], fills: [], unlink: [], edits: false });
		expect(state.plan.headers).toHaveLength(3);
		expect(state.outcome).toBe('Linked 3 choruses. No lyrics changed.');
	});

	it('turns one chosen wording into one named edit', () => {
		const open = reviewState(review, review.initial);
		const typo = open.rows[2]!;
		const state = reviewState(review, review.initial, { [typo.key]: typo.wordings[0]!.text });
		expect(state.rows[2]!.chosen).toBe(0);
		expect(state.action).toBe('Change 1 line and link');
		expect(state.summary).toBe('1 line will change. 3 stay as written.');
		expect(state.plan.unify).toHaveLength(1);
		expect(state.plan.unify[0]).toMatchObject({ text: 'too' });
		expect(state.plan.edits).toBe(true);
		expect(state.outcome).toBe('Linked 3 choruses. Changed 1 line.');
	});

	it('lets a choice lapse when its line no longer reads the same', () => {
		const open = reviewState(review, review.initial);
		const typo = open.rows[2]!;
		const choices = { [typo.key]: typo.wordings[0]!.text };
		const without = review.initial.filter((key) => key !== String(header(SONG, 'Chorus', 2)));
		const state = reviewState(review, without, choices);
		expect(state.changing).toBe(0);
		expect(state.plan.unify).toEqual([]);
	});

	it('notes a line a short section lacks without offering to add it', () => {
		const all = review.units.map((unit) => unit.key);
		const state = reviewState(review, all);
		expect(state.title).toBe('Link 5 sections');
		const typo = state.rows.find((row) =>
			row.wordings.some((wording) => wording.text.includes('to slow'))
		)!;
		expect(typo.note).toBe('Not in Intro & Outro');
		expect(typo.wordings.map((wording) => wording.label)).toEqual(['Chorus 1 & 3', 'Chorus 2']);
	});

	it('refuses a single section', () => {
		const state = reviewState(review, [review.initial[0]!]);
		expect(state.valid).toBe(false);
		expect(state.summary).toBe('Select at least 2 sections to link.');
	});

	it('refuses another link ticked on its own, because it is linked already', () => {
		const song = `${SONG}\n\n[Chorus]\n${CHORUS.join('\n')}`;
		const linked = [1, 2].map((nth) => header(song, 'Chorus', nth));
		const opened = model(song, header(song, 'Chorus', 3), [link(song, linked)]);
		const other = opened.units.find((unit) => unit.elsewhere)!;
		const alone = reviewState(opened, [other.key]);
		expect(alone.selected.map((section) => section.id)).toEqual(linked);
		expect(alone.valid).toBe(false);
		expect(alone.summary).toBe(
			'These 2 choruses are already linked. Select another section to add.'
		);
		// With the opened section beside it there is a link to make again.
		const own = opened.units.find((unit) => unit.label === 'Chorus 3')!;
		const joined = reviewState(opened, [other.key, own.key]);
		expect(joined.valid).toBe(true);
		expect(joined.action).toBe('Link 3 choruses');
	});

	it('fills an empty chorus from the copies that agree', () => {
		const song = [
			'[Chorus]',
			...CHORUS,
			'',
			'[Verse]',
			'Something else',
			'',
			'[Chorus]',
			...CHORUS,
			'',
			'[Chorus]'
		].join('\n');
		const filling = model(song, header(song, 'Chorus', 3));
		const state = reviewState(filling, filling.initial);
		expect(state.action).toBe('Fill Chorus 3 and link');
		expect(state.fillSources).toEqual([]);
		expect(state.plan.fills).toEqual([
			{ header: header(song, 'Chorus', 3), from: header(song, 'Chorus', 1) }
		]);
		expect(state.summary).toBe('All 2 choruses match. Chorus 3 will be filled.');
	});

	it('asks whose lyrics fill an empty chorus while the others still differ', () => {
		const song = `${SONG}\n\n[Chorus]`;
		const filling = model(song, header(song, 'Chorus', 4));
		const state = reviewState(filling, filling.initial);
		expect(state.fillSources.map((source) => source.label)).toEqual([
			'Chorus 1',
			'Chorus 2',
			'Chorus 3'
		]);
		expect(state.fillFrom).toBe(header(song, 'Chorus', 1));
		const chosen = reviewState(filling, filling.initial, {}, header(song, 'Chorus', 3));
		expect(chosen.plan.fills[0]).toMatchObject({ from: header(song, 'Chorus', 3) });
	});

	describe('managing a link', () => {
		const song = `${SONG}\n\n[Chorus]\n${CHORUS.join('\n')}`;
		const choruses = [1, 2, 3].map((nth) => header(song, 'Chorus', nth));
		const managed = model(song, choruses[0]!, [link(song, choruses)]);
		const keys = managed.initial;

		it('has nothing to commit until something changes', () => {
			const state = reviewState(managed, keys);
			expect(state.title).toBe('Linked choruses');
			expect(state.idle).toBe(true);
			expect(state.action).toBe('Done');
			expect(state.summary).toBe('4 lines differ, none changing.');
		});

		it('names an addition, a removal and a combination', () => {
			const fourth = String(header(song, 'Chorus', 4));
			const adding = reviewState(managed, [...keys, fourth]);
			expect(adding.action).toBe('Add Chorus 4');
			expect(adding.plan.headers).toHaveLength(4);
			expect(adding.outcome).toBe('Added Chorus 4. No lyrics changed.');

			const removing = reviewState(managed, keys.slice(0, 2));
			expect(removing.action).toBe('Unlink Chorus 3');
			expect(removing.plan).toMatchObject({ headers: [], unlink: [choruses[2]] });
			expect(removing.summary).toContain('Chorus 3 will be unlinked.');
			expect(removing.outcome).toBe('Unlinked Chorus 3. Lyrics stayed as written.');

			const both = reviewState(managed, [...keys.slice(0, 2), fourth]);
			expect(both.action).toBe('Apply changes');
			expect(both.plan.headers).toHaveLength(3);
			expect(both.plan.unlink).toEqual([choruses[2]]);
		});

		it('unlinks the whole link when fewer than two members stay', () => {
			const state = reviewState(managed, keys.slice(0, 1));
			expect(state.action).toBe('Unlink all');
			expect(state.valid).toBe(true);
			expect(state.plan).toMatchObject({ headers: [], unlink: choruses, edits: false });
			expect(state.summary).toBe(
				'Fewer than 2 sections selected. This unlinks all 3 choruses; lyrics stay as written.'
			);
		});

		it('leaves a linked section that has no lyrics alone', () => {
			const emptied = ['[Chorus]', ...CHORUS, '', '[Verse]', 'Else', '', '[Chorus]'].join('\n');
			const members = [1, 2].map((nth) => header(emptied, 'Chorus', nth));
			const review = model(emptied, members[0]!, [link(emptied, members)]);
			const state = reviewState(review, review.initial);
			expect(state.idle).toBe(true);
			expect(state.action).toBe('Done');
			expect(state.filled).toEqual([]);
			expect(state.summary).toBe('Chorus 2 has no lyrics.');
			expect(state.plan).toMatchObject({ headers: [], fills: [], unify: [], unlink: [] });
		});

		it('changes a line without touching membership', () => {
			const open = reviewState(managed, keys);
			const typo = open.rows[2]!;
			const state = reviewState(managed, keys, { [typo.key]: typo.wordings[0]!.text });
			expect(state.action).toBe('Change 1 line');
			expect(state.plan.headers).toHaveLength(3);
			expect(state.plan.unlink).toEqual([]);
		});
	});
});

describe('reviewFact', () => {
	it('states how a set compares in one line', () => {
		const review = model(SONG, header(SONG, 'Chorus'));
		expect(reviewFact(review, false)).toEqual({
			text: '3 choruses, 4 lines differ',
			identical: false
		});
		const same = ['[Chorus]', ...CHORUS, '', '[Chorus]', ...CHORUS].join('\n');
		expect(reviewFact(model(same, 0), false)).toEqual({
			text: '2 choruses, identical',
			identical: true
		});
	});
});
