import { fireEvent, waitFor, within } from '@testing-library/dom';
import type { ComponentProps } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import { parseDocument } from '#lib/core/parser.js';
import type { SectionLink } from '#lib/core/types.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import LinkReviewDialog from './LinkReviewDialog.svelte';
import { reviewModel, type ReviewModel } from './review.js';

const SONG = [
	'[Chorus]',
	'Hold on tight, do not let me go',
	'Carry me home through the afterglow',
	'Every mile is a mile too slow',
	'',
	'[Chorus]',
	'Hold on tight, do not let me go (Hey)',
	'Carry me home through the afterglow',
	'Every mile is a mile to slow',
	'',
	'[Chorus]',
	'Hold on tight, do not let me go',
	'Carry me home through the afterglow',
	'Every mile is a mile too slow',
	'',
	'[Outro]',
	'Carry me home through the afterglow'
].join('\n');

function modelOf(text: string, headerFrom = 0, links: SectionLink[] = []): ReviewModel {
	const model = reviewModel(parseDocument(text), englishLanguagePack, links, { headerFrom });
	if (!model) throw new Error('No review for that header.');
	return model;
}

async function open(
	model: ReviewModel,
	props: Partial<ComponentProps<typeof LinkReviewDialog>> = {}
) {
	const onApply = vi.fn();
	const onClose = vi.fn();
	const view = await render(LinkReviewDialog, { model, onApply, onClose, ...props });
	const dialog = view.container.querySelector('dialog')!;
	return { view, dialog, review: within(dialog), onApply, onClose };
}

afterEach(async () => {
	await cleanup();
	await page.viewport(1280, 720);
});

describe('link review dialog', () => {
	it('draws one lyric: shared lines once, and each wording of a differing line with who sings it', async () => {
		const { dialog, review } = await open(modelOf(SONG));
		expect(review.getByRole('heading', { name: 'Link 3 choruses' })).toBeTruthy();
		const lines = [...dialog.querySelectorAll('.line')];
		expect(lines).toHaveLength(3);
		expect(lines.map((line) => line.classList.contains('line--differs'))).toEqual([
			true,
			false,
			true
		]);
		// Identical copies are one wording, named together.
		expect([...lines[0]!.querySelectorAll('.wording__who')].map((who) => who.textContent)).toEqual([
			'Chorus 1 & 3',
			'Chorus 2'
		]);
		expect([...dialog.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
			'(Hey)',
			'too',
			'to'
		]);
		// A line every copy shares offers nothing to decide.
		expect(within(lines[1] as HTMLElement).queryAllByRole('button')).toHaveLength(0);
		// A section that only quotes the chorus is offered, never preselected.
		expect(review.getByRole('checkbox', { name: /^Outro/ })).not.toBeChecked();
		expect(review.getByText('Also similar:')).toBeTruthy();
	});

	it('commits the ticked sections and the chosen wordings in one answer', async () => {
		const { review, onApply } = await open(modelOf(SONG));
		await fireEvent.click(
			review.getByRole('button', { name: 'Use Chorus 1 & 3 wording for line 3' })
		);
		expect(review.getByText('1 line will change. 1 stays as written.')).toBeTruthy();
		await fireEvent.click(review.getByRole('button', { name: 'Change 1 line and link' }));
		expect(onApply).toHaveBeenCalledOnce();
		const [plan, outcome] = onApply.mock.calls[0]!;
		expect(plan.headers).toHaveLength(3);
		expect(plan.edits).toBe(true);
		expect(plan.unify).toHaveLength(1);
		expect(plan.unify[0].text).toBe('too');
		expect(outcome).toBe('Linked 3 choruses. Changed 1 line.');
	});

	it('takes a choice back on a second press and lets a stale choice lapse with its section', async () => {
		const { review, onApply } = await open(modelOf(SONG));
		const use = () =>
			review.getByRole('button', { name: /^Us(e|ing) Chorus 2 wording for line 3$/u });
		await fireEvent.click(use());
		expect(use()).toHaveAttribute('aria-pressed', 'true');
		await fireEvent.click(use());
		expect(use()).toHaveAttribute('aria-pressed', 'false');
		await fireEvent.click(use());

		// Without Chorus 2 nothing differs, so there is nothing left to change.
		await fireEvent.click(review.getByRole('checkbox', { name: /^Chorus 2/ }));
		expect(review.getByRole('heading', { name: 'Link 2 choruses' })).toBeTruthy();
		expect(review.getByText('All 2 choruses match.')).toBeTruthy();
		await fireEvent.click(review.getByRole('button', { name: 'Link 2 choruses' }));
		expect(onApply.mock.calls[0]![0]).toEqual(expect.objectContaining({ unify: [], edits: false }));
	});

	it('refuses to link fewer than two sections and says why', async () => {
		const { review, onApply } = await open(modelOf(SONG));
		await fireEvent.click(review.getByRole('checkbox', { name: /^Chorus 2/ }));
		await fireEvent.click(review.getByRole('checkbox', { name: /^Chorus 3/ }));
		const action = review.getByRole('button', { name: 'Link sections' });
		expect(action).toBeDisabled();
		expect(review.getByText('Select at least 2 sections to link.')).toBeTruthy();
		await userEvent.keyboard('{Control>}{Enter}{/Control}');
		expect(onApply).not.toHaveBeenCalled();
	});

	it('moves between choices with the arrow keys and commits with the platform shortcut', async () => {
		const { dialog, review, onApply } = await open(modelOf(SONG));
		const uses = [...dialog.querySelectorAll<HTMLElement>('[data-use]')];
		expect(uses).toHaveLength(4);
		uses[0]!.focus();
		await userEvent.keyboard('{ArrowDown}');
		expect(document.activeElement).toBe(uses[1]);
		await userEvent.keyboard('{ArrowDown}{ArrowDown}');
		expect(document.activeElement).toBe(uses[3]);
		await userEvent.keyboard('{ArrowDown}');
		expect(document.activeElement).toBe(uses[3]);
		await userEvent.keyboard('{ArrowUp}');
		expect(document.activeElement).toBe(uses[2]);
		await userEvent.keyboard(' ');
		expect(review.getByRole('button', { name: 'Using Chorus 1 & 3 wording for line 3' })).toBe(
			uses[2]
		);
		await userEvent.keyboard('{Control>}{Enter}{/Control}');
		expect(onApply).toHaveBeenCalledOnce();
	});

	it('states the fill of an empty copy and lets the writer say whose lyrics it takes', async () => {
		const text = `${SONG.split('\n\n[Outro]')[0]}\n\n[Chorus]\n`;
		const { review, onApply } = await open(modelOf(text));
		expect(review.getByRole('checkbox', { name: /^Chorus 4/ })).toBeChecked();
		expect(review.getByText('No lyrics yet')).toBeTruthy();
		expect(
			review.getByText(/Chorus 4\s+has no lyrics yet and will be filled with\s+the lyrics of/u)
		).toBeTruthy();
		const sources = within(review.getByRole('group', { name: 'Lyrics to fill with' }));
		expect(sources.getByRole('button', { name: 'Chorus 1 & 3' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await fireEvent.click(sources.getByRole('button', { name: 'Chorus 2' }));
		await fireEvent.click(review.getByRole('button', { name: 'Fill Chorus 4 and link' }));
		const [plan] = onApply.mock.calls[0]!;
		expect(plan.fills).toHaveLength(1);
		expect(plan.fills[0].from).toBe(text.indexOf('[Chorus]', 1));
	});

	it('filters a long lyric down to its differences without losing the count of what matches', async () => {
		const verse = Array.from({ length: 9 }, (_, index) => `Shared line number ${index + 1}`);
		const text = `[Chorus]\n${verse.join('\n')}\nEvery mile too slow\n\n[Chorus]\n${verse.join('\n')}\nEvery mile to slow`;
		const { dialog, review } = await open(modelOf(text));
		const filter = within(review.getByRole('group', { name: 'Lines shown' }));
		expect(filter.getByRole('button', { name: 'All 10 lines' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await fireEvent.click(filter.getByRole('button', { name: '1 difference' }));
		expect(dialog.querySelectorAll('.line')).toHaveLength(1);
		expect(review.getByText('9 matching lines')).toBeTruthy();
		// A short lyric is read whole; a filter there would be one more thing to learn.
		await cleanup();
		const short = await open(modelOf(SONG));
		expect(short.review.queryByRole('group', { name: 'Lines shown' })).toBeNull();
	});

	it('keeps membership fixed where the caller manages it elsewhere', async () => {
		const model = modelOf(SONG, 0, [{ lines: [1, 6, 11] }]);
		const { review } = await open({ ...model, locked: true });
		expect(review.queryAllByRole('checkbox')).toHaveLength(0);
		expect(review.queryByRole('button', { name: 'Unlink all' })).toBeNull();
		expect(review.getByRole('button', { name: 'Done' })).toBeTruthy();
	});

	it('offers matching lyrics again only while nothing else is pending', async () => {
		const model = modelOf(SONG, 0, [{ lines: [1, 6, 11] }]);
		const onReconnect = vi.fn();
		const { review } = await open(model, {
			connections: {
				documentText: SONG,
				connectionsFor: () => [
					{
						text: 'Carry me home through the afterglow',
						from: SONG.indexOf('Carry'),
						headers: model.home,
						added: true
					}
				],
				onReconnect
			}
		});
		const disclosure = review.getByRole('button', { name: 'Link matching lyrics again' });
		await fireEvent.click(disclosure);
		await fireEvent.click(review.getByRole('button', { name: 'Link these lyrics again' }));
		expect(onReconnect).toHaveBeenCalledWith(model.home);
		// A pending change makes the offer stale, so it stands down.
		await fireEvent.click(review.getByRole('button', { name: 'Use Chorus 2 wording for line 3' }));
		expect(review.queryByRole('button', { name: 'Link matching lyrics again' })).toBeNull();
	});

	it("answers the editor's key for a section's own mode while the dialog holds the keyboard", async () => {
		const model = modelOf(SONG, 0, [{ lines: [1, 6, 11] }]);
		const onToggle = vi.fn();
		const { review } = await open(model, {
			sectionOnly: { name: 'Chorus 1', active: false, onToggle }
		});
		expect(review.getByRole('switch', { name: 'Edit Chorus 1 only' })).toBeEnabled();
		await userEvent.keyboard('{Control>}{Shift>}l{/Shift}{/Control}');
		expect(onToggle).toHaveBeenCalledOnce();
		// Mid-change the switch waits: it would act on lyrics about to be rewritten.
		await fireEvent.click(review.getByRole('button', { name: 'Use Chorus 2 wording for line 3' }));
		expect(review.getByRole('switch', { name: 'Edit Chorus 1 only' })).toBeDisabled();
		await userEvent.keyboard('{Control>}{Shift>}l{/Shift}{/Control}');
		expect(onToggle).toHaveBeenCalledOnce();
	});

	it.each([
		[390, 844],
		[1280, 720]
	])(
		'fits a %ipx viewport with long lyrics and never moves a line on choice',
		async (width, height) => {
			await page.viewport(width, height);
			const long = 'Supercalifragilistic'.repeat(6);
			const text = SONG.replaceAll('Carry me home through the afterglow', `Carry ${long} home`);
			const { dialog, review } = await open(modelOf(text));
			await waitFor(() => expect(dialog.open).toBe(true));
			const box = dialog.getBoundingClientRect();
			expect(box.left).toBeGreaterThanOrEqual(0);
			expect(box.right).toBeLessThanOrEqual(width);
			expect(box.bottom).toBeLessThanOrEqual(height);
			expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
			const body = dialog.querySelector('.link-review__body')!;
			expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
			// The action stays in view however long the lyric is.
			const action = review.getByRole('button', { name: 'Link 3 choruses' });
			expect(action.getBoundingClientRect().bottom).toBeLessThanOrEqual(height);

			const tops = () =>
				[...dialog.querySelectorAll('.wording')].map((row) => row.getBoundingClientRect().top);
			const before = tops();
			await fireEvent.click(
				review.getByRole('button', { name: 'Use Chorus 2 wording for line 1' })
			);
			expect(tops()).toEqual(before);
			for (const use of dialog.querySelectorAll('[data-use]')) {
				const target = use.getBoundingClientRect();
				expect(target.right).toBeLessThanOrEqual(width);
			}
		}
	);
	it('scrolls a phone sheet as one page under its title and action', async () => {
		await page.viewport(390, 420);
		const { dialog, review } = await open(modelOf(SONG));
		await waitFor(() => expect(dialog.open).toBe(true));
		const surface = dialog.querySelector('.link-review__surface')!;
		const body = dialog.querySelector('.link-review__body')!;
		// No scroller inside a scroller: the lyric is part of the page.
		expect(getComputedStyle(body).overflowY).toBe('visible');
		expect(surface.scrollHeight).toBeGreaterThan(surface.clientHeight);
		surface.scrollTop = surface.scrollHeight;
		const title = review.getByRole('heading', { name: 'Link 3 choruses' });
		const action = review.getByRole('button', { name: 'Link 3 choruses' });
		expect(title.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
		expect(action.getBoundingClientRect().bottom).toBeLessThanOrEqual(420);
		// The tick boxes left with the scroll, so the lyric has the height.
		expect(review.getAllByRole('checkbox')[0]!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
			dialog.querySelector('.link-review__header')!.getBoundingClientRect().bottom
		);
		const last = [...dialog.querySelectorAll('[data-use]')].at(-1)!;
		expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
			action.closest('.link-review__actions')!.getBoundingClientRect().top
		);
	});
});
