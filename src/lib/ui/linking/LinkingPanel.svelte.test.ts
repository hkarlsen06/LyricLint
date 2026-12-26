import { fireEvent, waitFor, within } from '@testing-library/dom';
import { tick } from 'svelte';
import { userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import EditorPane from '#lib/editor/EditorPane.svelte';
import { englishLanguagePack } from '#lib/languages/en.js';
import { createTestWorkbench } from '../test-utils.js';
import LinkReviewHost from './LinkReviewHost.svelte';
import LinkingPanel from './LinkingPanel.svelte';

const SONG = [
	'[Chorus]',
	'Hold on tight',
	'And I will be there tonight',
	'Never let go (Yeah)',
	'',
	'[Verse]',
	'A second thing entirely',
	'',
	'[Chorus 2]',
	'Hold on tight',
	'And I will be there again',
	'Never let go (Woo)'
].join('\n');

const SAME = ['[Chorus]', '[Chorus 2]', '[Chorus 3]']
	.map((header) => `${header}\nHold on tight\nNever let go`)
	.join('\n\n');

/** The editor, the Linking panel and the review host, sharing one controller. */
async function setup(text = SONG) {
	const workbench = createTestWorkbench({
		text,
		revision: 0,
		selection: { anchor: 0, head: 0 }
	});
	let handle: EditorHandle | undefined;
	let publishSnapshots = true;
	await render(EditorPane, {
		props: {
			initialText: text,
			initialSelection: { anchor: 0, head: 0 },
			context: {
				language: 'en',
				languagePack: englishLanguagePack,
				performers: [],
				ruleSetVersion: 'linking-panel-test'
			},
			callbacks: {
				onSnapshot(snapshot) {
					if (publishSnapshots) workbench.controller.onSnapshot(snapshot);
				},
				onSectionLinksChanged: () => workbench.controller.onSectionLinksChanged(),
				onSectionLinkRequest: (request) => workbench.controller.openLinking(request.range.from),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement: workbench.feedback.announce
			},
			onready(ready) {
				handle = ready;
				workbench.controller.setEditorHandle(ready);
			}
		}
	});
	await waitFor(() => expect(handle).toBeDefined());
	const view = await render(LinkingPanel, { controller: workbench.controller });
	const host = await render(LinkReviewHost, { controller: workbench.controller });
	return {
		...workbench,
		handle: handle!,
		panel: within(view.container),
		view,
		container: view.container,
		host: host.container,
		pauseSnapshotPublication: () => (publishSnapshots = false)
	};
}

function openDialog(host: HTMLElement) {
	const dialog = host.querySelector('dialog');
	if (!dialog) throw new Error('The link review is not open.');
	return { dialog, review: within(dialog) };
}

describe('Linking overview with the real editor', () => {
	it('states what a set is and how much of it differs before anything is opened', async () => {
		const { panel, container, controller } = await setup();
		const groups = container.querySelectorAll('.linking-group');
		expect(groups).toHaveLength(1);
		expect(groups[0]?.classList.contains('linking-group--linked')).toBe(false);
		const members = within(panel.getByRole('list', { name: 'Sections to link' })).getAllByRole(
			'listitem'
		);
		expect(
			members.map((member) => member.querySelector('.linked-member__name')?.textContent)
		).toEqual(['Chorus', 'Chorus 2']);
		for (const member of members) {
			expect(getComputedStyle(member).borderInlineStartStyle).toBe('dashed');
		}
		expect(panel.getByText('2 choruses, 2 lines differ')).toBeTruthy();
		// A set that differs is reviewed; it is never linked blind.
		expect(panel.queryByRole('button', { name: /^Link Chorus/ })).toBeNull();
		expect(panel.getByRole('button', { name: 'Review and link Chorus & Chorus 2' })).toBeTruthy();
		expect(controller.linkReview).toBeUndefined();
	});

	it('keeps hidden analysis still and catches up to current ranges when activated', async () => {
		const { panel, view, handle, controller } = await setup();
		const firstLine = panel.getByRole('button', { name: 'Show Chorus, line 1' });
		await view.rerender({ controller, active: false });
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: 0, to: 0, insert: '[Intro]\nA new opening\n\n' }]
		});
		await tick();
		expect(panel.getByRole('button', { name: 'Show Chorus, line 1' })).toBe(firstLine);
		expect(panel.queryByRole('button', { name: 'Show Chorus, line 4' })).toBeNull();
		await view.rerender({ controller, active: true });
		await fireEvent.click(panel.getByRole('button', { name: 'Show Chorus, line 4' }));
		expect(handle.getSnapshot().selection.anchor).toBe(
			handle.getSnapshot().text.indexOf('[Chorus]')
		);
		expect(panel.getByRole('button', { name: 'Show Chorus 2, line 12' })).toBeTruthy();
	});

	it('jumps to a member without opening a review', async () => {
		const { panel, handle, controller, host } = await setup();
		await fireEvent.click(panel.getByRole('button', { name: 'Show Chorus 2, line 9' }));
		await waitFor(() =>
			expect(handle.getSnapshot().selection.anchor).toBe(SONG.indexOf('[Chorus 2]'))
		);
		expect(controller.linkReview).toBeUndefined();
		expect(host.querySelector('dialog')).toBeNull();
	});

	it('links an identical set in one press, with no review to read', async () => {
		const { panel, handle, host, feedback, container } = await setup(SAME);
		expect(panel.getByText('3 choruses, identical')).toBeTruthy();
		await fireEvent.click(panel.getByRole('button', { name: 'Link Chorus, Chorus 2 & Chorus 3' }));
		expect(host.querySelector('dialog')).toBeNull();
		expect(handle.getSectionLinks?.()[0]?.lines).toEqual([1, 5, 9]);
		expect(handle.getSnapshot().text).toBe(SAME);
		expect(feedback.announcement).toBe('Linked 3 choruses. No lyrics changed.');
		await waitFor(() =>
			expect(container.querySelectorAll('.linking-group--linked')).toHaveLength(1)
		);
		expect(panel.getByText('Linked: 3 choruses, all match')).toBeTruthy();
		// Nothing was written, so there is nothing to take back.
		expect(panel.queryByRole('group', { name: 'Last link change' })).toBeNull();
	});

	it('offers a copy pasted after linking as an addition to its link', async () => {
		const { panel, handle, host } = await setup(SAME);
		await fireEvent.click(panel.getByRole('button', { name: 'Link Chorus, Chorus 2 & Chorus 3' }));
		const end = handle.getSnapshot().text.length;
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: end, to: end, insert: '\n\n[Chorus 4]\nHold on tight\nNever let go' }]
		});
		await fireEvent.click(await waitFor(() => panel.getByRole('button', { name: 'Add Chorus 4' })));
		const { review } = openDialog(host);
		expect(review.getByRole('checkbox', { name: /^Chorus 4/ })).toBeChecked();
		expect(review.getByText('Will be added')).toBeTruthy();
		await fireEvent.click(review.getByRole('button', { name: 'Add Chorus 4' }));
		expect(handle.getSectionLinks?.()[0]?.lines).toEqual([1, 5, 9, 13]);
	});
});

describe('the link review over the editor', () => {
	it('opens focused on the action, and one press links without writing a word', async () => {
		const { panel, handle, host, feedback, container, controller } = await setup();
		await fireEvent.click(panel.getByRole('button', { name: 'Review and link Chorus & Chorus 2' }));
		const { dialog, review } = openDialog(host);
		expect(dialog.open).toBe(true);
		expect(dialog.matches(':modal')).toBe(true);
		expect(review.getByRole('heading', { name: 'Link 2 choruses' })).toBeTruthy();
		const action = review.getByRole('button', { name: 'Link 2 choruses' });
		expect(document.activeElement).toBe(action);
		expect(review.getByText('2 lines differ, none changing.')).toBeTruthy();
		// The whole lyric is on screen once: the shared line, and each wording of
		// the two that differ.
		expect(
			[...dialog.querySelectorAll('.line')].map((line) =>
				[...line.querySelectorAll('.wording')].map(
					(wording) =>
						wording.querySelector('.variant:not(.variant--hidden)')?.textContent?.trim() ?? ''
				)
			)
		).toEqual([
			['Hold on tight'],
			['And I will be there tonight', 'And I will be there again'],
			['Never let go (Yeah)', 'Never let go (Woo)']
		]);
		expect([...dialog.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
			'tonight',
			'again',
			'Yeah',
			'Woo'
		]);

		await fireEvent.click(action);
		expect(host.querySelector('dialog')).toBeNull();
		expect(controller.linkReview).toBeUndefined();
		expect(handle.getSnapshot().text).toBe(SONG);
		expect(handle.getSectionLinks?.()).toHaveLength(1);
		expect(feedback.announcement).toBe('Linked 2 choruses. No lyrics changed.');
		await waitFor(() =>
			expect(container.querySelectorAll('.linking-group--linked')).toHaveLength(1)
		);
		for (const member of container.querySelectorAll('.linking-group--linked .linked-member')) {
			expect(getComputedStyle(member).borderInlineStartStyle).toBe('solid');
		}
		expect(panel.getByText('Linked: 2 choruses, 2 lines differ')).toBeTruthy();

		const from = SONG.indexOf('tight');
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from, to: from + 'tight'.length, insert: 'close' }]
		});
		expect(handle.getSnapshot().text.split('Hold on close')).toHaveLength(3);
		expect(handle.getSnapshot().text).toContain('tonight');
		expect(handle.getSnapshot().text).toContain('again');
	});

	it('changes only the chosen line and leaves its line number and an Undo in Linking', async () => {
		const { panel, handle, host, feedback } = await setup();
		await fireEvent.click(panel.getByRole('button', { name: 'Review and link Chorus & Chorus 2' }));
		const { review } = openDialog(host);
		const use = review.getByRole('button', { name: 'Use Chorus 2 wording for line 2' });
		expect(use).toHaveAttribute('aria-pressed', 'false');
		expect(use).toHaveAccessibleDescription('And I will be there again');
		const before = use.getBoundingClientRect();
		await fireEvent.click(use);
		const chosen = review.getByRole('button', {
			name: 'Using Chorus 2 wording for line 2'
		});
		expect(chosen).toHaveAttribute('aria-pressed', 'true');
		// Choosing moves nothing: the pressed control is where the pointer left it.
		expect(chosen.getBoundingClientRect().top).toBe(before.top);
		expect(chosen.getBoundingClientRect().left).toBe(before.left);
		expect(review.getByRole('deletion').textContent).toBe('tonight');
		expect(review.getByRole('insertion').textContent).toBe('again');
		expect(review.getByText('1 line will change. 1 stays as written.')).toBeTruthy();
		expect(handle.getSnapshot().text).toBe(SONG);

		await fireEvent.click(review.getByRole('button', { name: 'Change 1 line and link' }));
		expect(handle.getSnapshot().text.split('And I will be there again')).toHaveLength(3);
		expect(handle.getSnapshot().text).toContain('(Yeah)');
		expect(handle.getSnapshot().text).toContain('(Woo)');
		expect(feedback.announcement).toBe('Linked 2 choruses. Changed 1 line.');
		expect(feedback.toasts.at(-1)).toEqual(
			expect.objectContaining({
				message: 'Linked 2 choruses. Changed 1 line.',
				actionLabel: 'Undo'
			})
		);

		const outcome = within(
			await waitFor(() => panel.getByRole('group', { name: 'Last link change' }))
		);
		expect(outcome.getByText('Linked 2 choruses. Changed 1 line.')).toBeTruthy();
		await fireEvent.click(outcome.getByRole('button', { name: 'Show changed line 3' }));
		expect(handle.getSnapshot().selection.anchor).toBe(SONG.indexOf('And I will be there'));

		await fireEvent.click(outcome.getByRole('button', { name: 'Undo' }));
		expect(handle.getSnapshot().text).toBe(SONG);
		expect(handle.getSectionLinks?.() ?? []).toEqual([]);
		await waitFor(() =>
			expect(panel.queryByRole('group', { name: 'Last link change' })).toBeNull()
		);
	});

	it('retires the receipt once a later step would be the one its Undo takes back', async () => {
		const { panel, handle, host, controller, feedback } = await setup();
		await fireEvent.click(panel.getByRole('button', { name: 'Review and link Chorus & Chorus 2' }));
		const { review } = openDialog(host);
		await fireEvent.click(review.getByRole('button', { name: 'Use Chorus 2 wording for line 2' }));
		await fireEvent.click(review.getByRole('button', { name: 'Change 1 line and link' }));
		const written = handle.getSnapshot().text;
		const undoToast = feedback.toasts.at(-1)!.action!;
		await waitFor(() => panel.getByRole('group', { name: 'Last link change' }));

		// Unlinking writes no lyric, so the text still reads as the review left it,
		// but the next undo step is now the unlink and not the review.
		handle.linkSections!({ headers: [0] });
		expect(handle.getSectionLinks?.() ?? []).toEqual([]);
		expect(handle.getSnapshot().text).toBe(written);
		await waitFor(() =>
			expect(panel.queryByRole('group', { name: 'Last link change' })).toBeNull()
		);
		expect(controller.linkOutcome).toBeUndefined();
		undoToast();
		expect(handle.getSnapshot().text).toBe(written);
		expect(handle.getSectionLinks?.() ?? []).toEqual([]);
		expect(feedback.announcement).toBe(
			'The lyrics or links changed since. Use Undo in the editor instead.'
		);

		// Taking the unlink back in the editor puts the review on top again.
		handle.undo();
		const outcome = within(
			await waitFor(() => panel.getByRole('group', { name: 'Last link change' }))
		);
		await fireEvent.click(outcome.getByRole('button', { name: 'Undo' }));
		expect(handle.getSnapshot().text).toBe(SONG);
		expect(handle.getSectionLinks?.() ?? []).toEqual([]);
	});

	it('refuses an older toast Undo once a newer review has rewritten lyrics', async () => {
		const verses = ['[Verse]', '[Verse 2]']
			.map(
				(header, index) =>
					`${header}\nA second thing entirely\nWalking through the city\nWaiting for the morning\nCalling out your ${index ? 'number' : 'name'}`
			)
			.join('\n\n');
		const chorus = SONG.replace('[Verse]\nA second thing entirely\n\n', '');
		const { panel, handle, host, feedback } = await setup(`${chorus}\n\n${verses}`);
		await fireEvent.click(panel.getByRole('button', { name: 'Review and link Chorus & Chorus 2' }));
		const first = openDialog(host).review;
		await fireEvent.click(first.getByRole('button', { name: 'Use Chorus 2 wording for line 2' }));
		await fireEvent.click(first.getByRole('button', { name: 'Change 1 line and link' }));
		const firstUndo = feedback.toasts.at(-1)!.action!;

		await fireEvent.click(
			await waitFor(() => panel.getByRole('button', { name: 'Review and link Verse & Verse 2' }))
		);
		const second = openDialog(host).review;
		await fireEvent.click(second.getByRole('button', { name: 'Use Verse 2 wording for line 4' }));
		await fireEvent.click(second.getByRole('button', { name: 'Change 1 line and link' }));
		const written = handle.getSnapshot().text;

		firstUndo();
		expect(handle.getSnapshot().text).toBe(written);
		expect(feedback.announcement).toBe(
			'The lyrics or links changed since. Use Undo in the editor instead.'
		);
	});

	it('closes on Escape, on its own control and on a press outside, changing nothing', async () => {
		const { panel, handle, host, controller } = await setup();
		const opener = panel.getByRole('button', { name: 'Review and link Chorus & Chorus 2' });
		for (const close of [
			() => userEvent.keyboard('{Escape}'),
			() => fireEvent.click(openDialog(host).review.getByRole('button', { name: 'Close' })),
			() => fireEvent.click(openDialog(host).review.getByRole('button', { name: 'Cancel' })),
			() => fireEvent.pointerDown(openDialog(host).dialog)
		]) {
			opener.focus();
			await fireEvent.click(opener);
			expect(openDialog(host).dialog.open).toBe(true);
			await close();
			await waitFor(() => expect(host.querySelector('dialog')).toBeNull());
			expect(controller.linkReview).toBeUndefined();
			expect(document.activeElement).toBe(opener);
		}
		expect(handle.getSnapshot().text).toBe(SONG);
		expect(handle.getSectionLinks?.() ?? []).toEqual([]);
	});

	it('manages a link: an unticked member is unlinked and the rest stay linked', async () => {
		const { panel, handle, host, feedback } = await setup(SAME);
		await fireEvent.click(panel.getByRole('button', { name: 'Link Chorus, Chorus 2 & Chorus 3' }));
		await fireEvent.click(
			await waitFor(() => panel.getByRole('button', { name: 'Manage Chorus, Chorus 2 & Chorus 3' }))
		);
		const { review } = openDialog(host);
		expect(review.getByRole('heading', { name: 'Linked choruses' })).toBeTruthy();
		// Nothing is pending, so the only action is to leave.
		expect(review.getByRole('button', { name: 'Done' })).toBeTruthy();
		expect(review.queryByRole('button', { name: 'Cancel' })).toBeNull();
		// Asked for from the list, the review is about the set, not one section.
		expect(review.queryByRole('switch')).toBeNull();

		await fireEvent.click(review.getByRole('checkbox', { name: /^Chorus 2/ }));
		expect(review.getByText('Will be unlinked')).toBeTruthy();
		await fireEvent.click(review.getByRole('button', { name: 'Unlink Chorus 2' }));
		expect(handle.getSectionLinks?.().map((link) => link.lines)).toEqual([[1, 9]]);
		expect(handle.getSnapshot().text).toBe(SAME);
		expect(feedback.announcement).toBe('Unlinked Chorus 2. Lyrics stayed as written.');
	});

	it('unlinks a whole link from its own control', async () => {
		const { panel, handle, host, feedback } = await setup(SAME);
		await fireEvent.click(panel.getByRole('button', { name: 'Link Chorus, Chorus 2 & Chorus 3' }));
		await fireEvent.click(
			await waitFor(() => panel.getByRole('button', { name: 'Manage Chorus, Chorus 2 & Chorus 3' }))
		);
		await fireEvent.click(openDialog(host).review.getByRole('button', { name: 'Unlink all' }));
		expect(handle.getSectionLinks?.() ?? []).toEqual([]);
		expect(feedback.announcement).toBe('Unlinked 3 choruses. Lyrics stayed as written.');
		handle.undo();
		expect(handle.getSectionLinks?.()[0]?.lines).toEqual([1, 5, 9]);
	});

	it('offers a section its own mode when the review was asked for on that section', async () => {
		const { panel, handle, host, controller } = await setup(SAME);
		await fireEvent.click(panel.getByRole('button', { name: 'Link Chorus, Chorus 2 & Chorus 3' }));
		const second = SAME.indexOf('[Chorus 2]');
		controller.openLinking(second);
		await waitFor(() => expect(host.querySelector('dialog')).not.toBeNull());
		const { review } = openDialog(host);
		const mode = review.getByRole('switch', { name: 'Edit Chorus 2 only' });
		expect(mode).toHaveAttribute('aria-checked', 'false');
		await fireEvent.click(mode);
		expect(handle.isTypeOnlyHere?.(second)).toBe(true);
		await waitFor(() =>
			expect(review.getByRole('switch', { name: 'Edit Chorus 2 only' })).toHaveAttribute(
				'aria-checked',
				'true'
			)
		);
	});

	it('refuses an answer when the editor holds newer lyrics than the review read', async () => {
		const { panel, handle, host, feedback, pauseSnapshotPublication } = await setup();
		await fireEvent.click(panel.getByRole('button', { name: 'Review and link Chorus & Chorus 2' }));
		pauseSnapshotPublication();
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: SONG.length, to: SONG.length, insert: '!' }]
		});
		await fireEvent.click(openDialog(host).review.getByRole('button', { name: 'Link 2 choruses' }));
		expect(handle.getSnapshot().text).toBe(`${SONG}!`);
		expect(handle.getSectionLinks?.() ?? []).toEqual([]);
		expect(feedback.announcement).toBe(
			'The lyrics or links changed. Review the sections again before applying.'
		);
		expect(host.querySelector('dialog')).toBeNull();
	});
});
