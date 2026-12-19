import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, expect, test, vi } from 'vitest';
import type { DraftRecord } from '#lib/core/types.js';
import { createTestWorkbench } from '../test-utils.js';
import DocumentToolbar from './DocumentToolbar.svelte';

const LONG_TITLE = 'Hold On Tight (feat. Mira & Noor) [Acoustic Version] Live at the Garden 2026';
const FOLDED = ['Undo', 'Redo', 'Compare'];

afterEach(async () => {
	await cleanup();
	await page.viewport(800, 600);
});

async function mount(width: number, options: { tools?: boolean } = {}) {
	await page.viewport(width, 800);
	const workbench = createTestWorkbench({ text: '[Verse]\nThe words' });
	if (options.tools) workbench.controller.setMusixmatchToolsEnabled(true);
	await render(DocumentToolbar, { controller: workbench.controller });
	const toolbar = await screen.findByRole('banner', { name: 'Document controls' });
	await screen.findByRole('button', { name: options.tools ? 'Copy Genius' : 'Copy lyrics' });
	return { ...workbench, toolbar };
}

/** Where every drawn control sits, so a second reading can be compared to it. */
function drawn(toolbar: HTMLElement) {
	return [...toolbar.querySelectorAll<HTMLElement>('button, summary, a')]
		.filter((control) => control.checkVisibility())
		.map((control) => {
			const box = control.getBoundingClientRect();
			return {
				name: control.getAttribute('aria-label') ?? control.textContent?.trim() ?? '',
				left: Math.round(box.left),
				right: Math.round(box.right)
			};
		});
}

function expectOnOneRowInside(toolbar: HTMLElement, width: number) {
	expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
	expect(getComputedStyle(toolbar).overflowX).toBe('visible');
	for (const control of drawn(toolbar)) {
		expect(control.left, control.name).toBeGreaterThanOrEqual(0);
		expect(control.right, control.name).toBeLessThanOrEqual(width);
	}
	const tops = [...toolbar.querySelectorAll<HTMLElement>('.button--contrast, .draft-title')].map(
		(control) => Math.round(control.getBoundingClientRect().top / 20)
	);
	expect(new Set(tops).size).toBe(1);
}

test.each([1247, 1100, 1000, 900])(
	'folds the document commands into Document beside the outputs at %ipx',
	async (width) => {
		const { controller, toolbar } = await mount(width, { tools: true });
		const trigger = screen.getByRole('button', { name: 'Document' });
		expect(trigger.getAttribute('aria-expanded')).toBe('false');
		for (const name of FOLDED) expect(screen.queryByRole('button', { name })).toBeNull();
		expect(screen.queryByRole('button', { name: /Document language/ })).toBeNull();
		// The outputs are the last controls to leave, so they end the row.
		expect(drawn(toolbar).slice(-3)).toMatchObject([
			{ name: 'Document' },
			{ name: 'Export to Musixmatch' },
			{ name: expect.stringContaining('Copy Genius') }
		]);
		expectOnOneRowInside(toolbar, width);

		// A longer name shortens itself and moves nothing that acts on the document.
		const before = drawn(toolbar).slice(-3);
		const height = toolbar.getBoundingClientRect().height;
		controller.setTitle(LONG_TITLE);
		const title = screen.getByLabelText("'Scribe title") as HTMLInputElement;
		await waitFor(() => expect(title.value).toBe(LONG_TITLE));
		expect(drawn(toolbar).slice(-3)).toEqual(before);
		expect(toolbar.getBoundingClientRect().height).toBe(height);
		expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
		expectOnOneRowInside(toolbar, width);
	}
);

test.each([1100, 1000, 900])(
	'keeps the document commands in the bar at %ipx when no export draws',
	async (width) => {
		const { controller, toolbar } = await mount(width);
		expect(screen.queryByRole('button', { name: 'Document' })).toBeNull();
		for (const name of FOLDED) expect(screen.getByRole('button', { name })).toBeTruthy();
		expect(screen.getByRole('button', { name: /Document language/ })).toBeTruthy();
		controller.setTitle(LONG_TITLE);
		const title = screen.getByLabelText("'Scribe title") as HTMLInputElement;
		await waitFor(() => expect(title.value).toBe(LONG_TITLE));
		expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
		expectOnOneRowInside(toolbar, width);
	}
);

test('draws every command in the bar once the window has room for the export too', async () => {
	const { toolbar } = await mount(1440, { tools: true });
	expect(screen.queryByRole('button', { name: 'Document' })).toBeNull();
	for (const name of FOLDED) expect(screen.getByRole('button', { name })).toBeTruthy();
	expectOnOneRowInside(toolbar, 1440);
});

// Under 56rem the bar takes a second row, which has room for all of it, so
// nothing folds on a mouse-driven window that narrow.
test.each([896, 800, 737])('takes a second row instead of folding at %ipx', async (width) => {
	const { controller, toolbar } = await mount(width, { tools: true });
	controller.setTitle(LONG_TITLE);
	const title = screen.getByLabelText("'Scribe title") as HTMLInputElement;
	await waitFor(() => expect(title.value).toBe(LONG_TITLE));
	expect(screen.queryByRole('button', { name: 'Document' })).toBeNull();
	for (const name of FOLDED) expect(screen.getByRole('button', { name })).toBeTruthy();
	expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
	for (const control of drawn(toolbar)) {
		expect(control.left, control.name).toBeGreaterThanOrEqual(0);
		expect(control.right, control.name).toBeLessThanOrEqual(width);
	}
	const copy = screen.getByRole('button', { name: 'Copy Genius' });
	expect(copy.getBoundingClientRect().top).toBeGreaterThan(title.getBoundingClientRect().bottom);
});

test('runs the folded commands from Document and dismisses three ways', async () => {
	const { controller, calls } = await mount(1100, { tools: true });
	controller.onSnapshot({ ...controller.snapshot, canUndo: true, canRedo: true });
	const trigger = screen.getByRole('button', { name: 'Document' });
	await userEvent.click(trigger);
	expect(trigger.getAttribute('aria-expanded')).toBe('true');
	const menu = document.getElementById('document-commands')!;
	expect(
		[...menu.querySelectorAll('button')]
			.filter((button) => button.checkVisibility())
			.map((button) => button.textContent?.trim())
	).toEqual(['Undo', 'Redo', 'Document language: en', 'Compare']);
	// The phone's menu also starts a draft; the desktop bar keeps its plus.
	expect(screen.getAllByRole('button', { name: "New 'scribe" })).toHaveLength(1);
	const box = menu.getBoundingClientRect();
	expect(box.left).toBeGreaterThanOrEqual(0);
	expect(box.right).toBeLessThanOrEqual(1100);
	expect(box.top).toBeGreaterThanOrEqual(trigger.getBoundingClientRect().bottom - 1);

	// A history command leaves the menu open: the next press is often its twin.
	await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
	expect(calls.undoCount).toBe(1);
	await userEvent.click(screen.getByRole('button', { name: 'Redo' }));
	expect(calls.redoCount).toBe(1);
	expect(screen.getByRole('button', { name: 'Compare' })).toBeTruthy();

	await userEvent.keyboard('{Escape}');
	expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
	expect(document.activeElement).toBe(trigger);

	await userEvent.click(trigger);
	await fireEvent.pointerDown(screen.getByRole('button', { name: 'Copy Genius' }));
	expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();

	await userEvent.click(trigger);
	await userEvent.click(trigger);
	expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
});

test('returns focus to Document when Compare, opened from it, closes', async () => {
	await mount(1000, { tools: true });
	const trigger = screen.getByRole('button', { name: 'Document' });
	await userEvent.click(trigger);
	await userEvent.click(screen.getByRole('button', { name: 'Compare' }));
	const dialog = await screen.findByRole('dialog');
	await userEvent.keyboard('{Escape}');
	await waitFor(() => expect(dialog.isConnected && (dialog as HTMLDialogElement).open).toBe(false));
	await waitFor(() => expect(document.activeElement).toBe(trigger));
	expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

test('a window that grows past the fold closes the menu it left open', async () => {
	await mount(1100, { tools: true });
	await userEvent.click(screen.getByRole('button', { name: 'Document' }));
	expect(screen.getByRole('button', { name: 'Compare' })).toBeTruthy();
	await page.viewport(1440, 800);
	await waitFor(() => expect(screen.queryByRole('button', { name: 'Document' })).toBeNull());
	expect(screen.getByRole('button', { name: 'Compare' })).toBeTruthy();
	await page.viewport(1100, 800);
	const trigger = await screen.findByRole('button', { name: 'Document' });
	expect(trigger.getAttribute('aria-expanded')).toBe('false');
	expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
});

test('a failed save takes its room from the title and never pushes the outputs out', async () => {
	const { controller, toolbar } = await mount(900, { tools: true });
	controller.setTitle(LONG_TITLE);
	controller.setSaveStatus('failed');
	const status = screen.getByRole('img', { name: /^Autosave status/ });
	await waitFor(() => expect(status.textContent).toContain('Save failed'));
	const title = screen.getByLabelText("'Scribe title") as HTMLInputElement;
	const trigger = screen.getByRole('button', { name: 'Document' });
	// The name gives way first, so the readout still says its two words.
	expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
	const words = status.querySelector<HTMLElement>('.save-status__words')!;
	expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth);
	expect(status.querySelector('svg')!.getBoundingClientRect().width).toBeGreaterThan(0);
	expect(status.getBoundingClientRect().right).toBeLessThanOrEqual(
		trigger.getBoundingClientRect().left
	);
	expectOnOneRowInside(toolbar, 900);
});

function savedDraft(index: number): DraftRecord {
	return {
		id: `saved-${index}`,
		title: `Saved song ${index}`,
		text: '[Verse]\nA line',
		language: 'en',
		performers: [],
		createdAt: '2026-07-20T10:00:00.000Z',
		updatedAt: `2026-07-2${index}T10:00:00.000Z`,
		ruleSetVersion: '2026.7',
		editorSelection: { anchor: 0, head: 0 }
	};
}

/** The chord as a keyboard sends it, heard wherever focus happens to be. */
function chord(letter: 'n' | 'o', init: KeyboardEventInit = {}): KeyboardEvent {
	const event = new KeyboardEvent('keydown', {
		key: letter,
		code: `Key${letter.toUpperCase()}`,
		ctrlKey: true,
		altKey: true,
		bubbles: true,
		cancelable: true,
		...init
	});
	(document.activeElement ?? document.body).dispatchEvent(event);
	return event;
}

test('Ctrl-Alt-N starts a draft from a field, the page and a control, and the plus names it', async () => {
	const { controller } = await mount(1440);
	const created = vi.fn(async () => {});
	controller.createDraft = created;
	const plus = screen.getByRole('button', { name: "New 'scribe" });
	expect(plus.getAttribute('aria-keyshortcuts')).toBe('Control+Alt+N');

	(screen.getByLabelText("'Scribe title") as HTMLInputElement).focus();
	expect(chord('n').defaultPrevented).toBe(true);
	expect(created).toHaveBeenCalledTimes(1);

	(document.activeElement as HTMLElement).blur();
	expect(chord('n').defaultPrevented).toBe(true);
	screen.getByRole('button', { name: 'Compare' }).focus();
	expect(chord('n').defaultPrevented).toBe(true);
	expect(created).toHaveBeenCalledTimes(3);

	// The bare letter is the browser's, and AltGr is a hand writing a character.
	expect(chord('n', { altKey: false }).defaultPrevented).toBe(false);
	expect(chord('n', { shiftKey: true }).defaultPrevented).toBe(false);
	const altGraph = chord('n', { modifierAltGraph: true });
	expect(altGraph.defaultPrevented).toBe(false);
	expect(created).toHaveBeenCalledTimes(3);
});

test('Ctrl-Alt-O opens the saved list with the keyboard on its first row', async () => {
	await page.viewport(1440, 800);
	const { controller } = createTestWorkbench({
		text: '[Verse]\nThe words',
		drafts: [savedDraft(1), savedDraft(2)]
	});
	await controller.refreshDrafts();
	await render(DocumentToolbar, { controller });
	const trigger = await screen.findByRole('button', { name: "Open saved 'scribes" });
	expect(trigger.getAttribute('aria-keyshortcuts')).toBe('Control+Alt+O');
	expect(trigger.getAttribute('aria-expanded')).toBe('false');

	screen.getByRole('button', { name: 'Compare' }).focus();
	expect(chord('o').defaultPrevented).toBe(true);

	await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('true'));
	await waitFor(() =>
		expect(document.activeElement?.classList.contains('list-row__action')).toBe(true)
	);
	expect(document.activeElement?.closest('.draft-menu__row')).toBe(
		document.querySelector('.draft-menu__row')
	);
	// Escape hands the keyboard back to the trigger, as it does after a press.
	await userEvent.keyboard('{Escape}');
	expect(trigger.getAttribute('aria-expanded')).toBe('false');
	expect(document.activeElement).toBe(trigger);
});

test('Ctrl-Alt-O lands on the search once there are enough saved drafts to have one', async () => {
	await page.viewport(1440, 800);
	const { controller } = createTestWorkbench({
		text: '[Verse]\nThe words',
		drafts: [1, 2, 3, 4, 5].map(savedDraft)
	});
	await controller.refreshDrafts();
	await render(DocumentToolbar, { controller });
	await screen.findByRole('button', { name: "Open saved 'scribes" });

	chord('o');

	await waitFor(() => expect(document.activeElement?.id).toBe('draft-search'));
});

// A held key repeats, and each repeat used to start another draft and remount
// the editor, or pull the keyboard back off the list it had just been given.
test('a held draft chord asks once and keeps its repeats from the page', async () => {
	await page.viewport(1440, 800);
	const { controller } = createTestWorkbench({
		text: '[Verse]\nThe words',
		drafts: [savedDraft(1), savedDraft(2)]
	});
	await controller.refreshDrafts();
	await render(DocumentToolbar, { controller });
	const created = vi.fn(async () => {});
	controller.createDraft = created;
	const trigger = await screen.findByRole('button', { name: "Open saved 'scribes" });
	screen.getByRole('button', { name: 'Compare' }).focus();

	expect(chord('n').defaultPrevented).toBe(true);
	expect(chord('n', { repeat: true }).defaultPrevented).toBe(true);
	expect(chord('n', { repeat: true }).defaultPrevented).toBe(true);
	expect(created).toHaveBeenCalledTimes(1);

	expect(chord('o').defaultPrevented).toBe(true);
	await waitFor(() =>
		expect(document.activeElement?.classList.contains('list-row__action')).toBe(true)
	);
	const row = document.activeElement;
	expect(chord('o', { repeat: true }).defaultPrevented).toBe(true);
	expect(document.activeElement).toBe(row);
	expect(trigger.getAttribute('aria-expanded')).toBe('true');
});

test('the draft chords stand down for an open modal', async () => {
	const { controller } = await mount(1440);
	const created = vi.fn(async () => {});
	controller.createDraft = created;
	const dialog = document.createElement('dialog');
	const field = document.createElement('input');
	dialog.append(field);
	document.body.append(dialog);
	dialog.showModal();
	field.focus();
	try {
		expect(chord('n').defaultPrevented).toBe(false);
		expect(chord('o').defaultPrevented).toBe(false);
		expect(created).not.toHaveBeenCalled();
		expect(
			screen
				.getByRole('button', { name: "Open saved 'scribes", hidden: true })
				.getAttribute('aria-expanded')
		).toBe('false');
	} finally {
		dialog.close();
		dialog.remove();
	}
});
