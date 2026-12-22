import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createTestWorkbench } from '../test-utils.js';
import DocumentToolbar from './DocumentToolbar.svelte';
import EditorActions from './EditorActions.svelte';
import Workspace from './Workspace.svelte';
import MockEditorPane from './MockEditorPane.svelte';

beforeEach(async () => {
	await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
});

afterEach(async () => {
	await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
	await cleanup();
	await page.viewport(800, 600);
});

test('keeps phone identity and copy visible while document commands dismiss three ways', async () => {
	await page.viewport(320, 844);
	const { controller } = createTestWorkbench({ text: '[Verse]\nThe words' });
	await render(DocumentToolbar, { controller });
	const trigger = await screen.findByRole('button', { name: 'Document' });
	const copy = screen.getByRole('button', { name: 'Copy lyrics' });
	expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
	for (const control of [trigger, copy, screen.getByLabelText("'Scribe title")]) {
		const rect = control.getBoundingClientRect();
		expect(rect.left).toBeGreaterThanOrEqual(0);
		expect(rect.right).toBeLessThanOrEqual(320);
		expect(rect.height).toBeGreaterThanOrEqual(44);
	}
	await fireEvent.click(trigger);
	expect(screen.getByRole('button', { name: 'Compare' })).toBeTruthy();
	expect(screen.getByRole('button', { name: "New 'scribe" })).toBeTruthy();
	await fireEvent.click(trigger);
	expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
	await fireEvent.click(trigger);
	await fireEvent.keyDown(window, { key: 'Escape' });
	expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
	expect(document.activeElement).toBe(trigger);
	await fireEvent.click(trigger);
	await fireEvent.pointerDown(copy);
	expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
});

async function phoneHeader(width: number, tools: boolean) {
	await page.viewport(width, 844);
	const { controller } = createTestWorkbench({ text: '[Verse]\nThe words' });
	controller.setTitle('Long Way Home');
	controller.setMusixmatchToolsEnabled(tools);
	await render(DocumentToolbar, { controller });
	const copy = await screen.findByRole('button', { name: tools ? 'Copy Genius' : 'Copy lyrics' });
	const box = (element: Element) => element.getBoundingClientRect();
	const title = screen.getByLabelText("'Scribe title");
	const open = screen.getByText('Open');
	const trigger = screen.getByRole('button', { name: 'Document' });
	return { controller, copy, box, title, open, trigger };
}

// With the format tag and Export hidden, the copy sat alone on the second row.
test.each([360, 390, 430])('puts the copy on the title row of a %ipx phone', async (width) => {
	const { controller, copy, box, title, open, trigger } = await phoneHeader(width, false);
	const before = box(copy).toJSON();
	const middle = (element: Element) => box(element).top + box(element).height / 2;
	expect(Math.abs(middle(copy) - middle(title))).toBeLessThan(1);
	expect(box(copy).left).toBeGreaterThanOrEqual(box(trigger).right);
	expect(box(copy).right).toBeLessThanOrEqual(width);
	expect(box(title).width).toBeGreaterThan(80);

	// A failed save gets its own line, so nothing in the row runs together.
	controller.setSaveStatus('failed');
	const status = screen.getByRole('img', { name: /^Autosave status/ });
	await waitFor(() => expect(status.textContent).toContain('Save failed'));
	expect(box(status).top).toBeGreaterThanOrEqual(box(title).bottom);
	expect(box(open).right).toBeLessThanOrEqual(box(trigger).left);
	expect(box(title).width).toBeGreaterThan(80);
	expect(box(copy).toJSON()).toEqual(before);
});

test.each([
	{ width: 390, tools: true, why: 'the format tag and Export draw' },
	{ width: 320, tools: false, why: 'the title would be cut to a few letters' }
])('keeps a command row at $width px when $why', async ({ width, tools }) => {
	const { copy, box, title } = await phoneHeader(width, tools);
	expect(box(copy).top).toBeGreaterThanOrEqual(box(title).bottom);
	expect(box(copy).right).toBeLessThanOrEqual(width);
});

// Focusing the lyrics on a phone raises the keyboard, and a rename asked for none.
test('commits a phone title with Enter without focusing the lyrics', async () => {
	await page.viewport(390, 844);
	const { controller, calls } = createTestWorkbench({ text: '[Verse]\nThe words' });
	await render(DocumentToolbar, { controller });
	await screen.findByRole('button', { name: 'Document' });

	const title = screen.getByLabelText("'Scribe title") as HTMLInputElement;
	await userEvent.fill(title, 'Night drive');
	await userEvent.keyboard('{Enter}');

	await waitFor(() => expect(controller.title).toBe('Night drive'));
	expect(document.activeElement).not.toBe(title);
	expect(calls.focusCount).toBe(0);
});

test.each([360, 390])('keeps history focus on the usable command at %ipx', async (width) => {
	await page.viewport(width, 844);
	const { controller, calls } = createTestWorkbench({ text: '[Verse]\nThe words' });
	controller.editor.undo = () =>
		controller.onSnapshot({ ...controller.snapshot, canUndo: false, canRedo: true });
	controller.editor.redo = () =>
		controller.onSnapshot({ ...controller.snapshot, canUndo: true, canRedo: false });
	await render(DocumentToolbar, { controller });
	await userEvent.click(await screen.findByRole('button', { name: 'Document' }));
	const undo = screen.getByRole('button', { name: 'Undo' });
	const redo = screen.getByRole('button', { name: 'Redo' });
	const copy = screen.getByRole('button', { name: 'Copy lyrics' });
	const before = copy.getBoundingClientRect();
	await userEvent.click(undo);
	await waitFor(() => expect(document.activeElement).toBe(redo));
	await userEvent.keyboard('{Enter}');
	await waitFor(() => expect(document.activeElement).toBe(undo));
	expect(screen.getByRole('button', { name: 'Document' }).getAttribute('aria-expanded')).toBe(
		'true'
	);
	expect(copy.getBoundingClientRect().toJSON()).toEqual(before.toJSON());
	expect(calls.focusCount).toBe(0);
	await userEvent.keyboard('{Escape}');
	expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Document' }));
});

test('leaves Escape to the active modal even when its focused content has disappeared', async () => {
	await page.viewport(360, 844);
	const { controller } = createTestWorkbench({ text: '[Verse]\nThe words' });
	controller.setCompareBaseline('[Verse]\nOther words');
	await render(DocumentToolbar, { controller });
	const documentControl = await screen.findByRole('button', { name: 'Document' });
	await userEvent.click(documentControl);
	await userEvent.click(screen.getByRole('button', { name: 'Compare' }));
	const dialog = screen.getByRole('dialog', { name: /^Compare with/ }) as HTMLDialogElement;
	const change = await screen.findByRole('button', { name: 'Change baseline' });
	change.focus();
	change.blur();
	expect(document.activeElement).toBe(document.body);
	const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
	document.body.dispatchEvent(escape);
	expect(escape.defaultPrevented).toBe(false);
	expect(documentControl.getAttribute('aria-expanded')).toBe('true');
	expect(dialog.matches(':modal')).toBe(true);
	dialog.close();
	await waitFor(() => expect(documentControl.getAttribute('aria-expanded')).toBe('false'));
	expect(document.activeElement).toBe(documentControl);
	await userEvent.click(documentControl);
	expect(documentControl.getAttribute('aria-expanded')).toBe('true');
});

test.each([
	{ width: 360, command: 'Compare' },
	{ width: 390, command: 'Document language: English' }
])('keeps the Document menu out of an active $command dialog', async ({ width, command }) => {
	await page.viewport(width, 844);
	const { controller } = createTestWorkbench({ text: '[Verse]\nThe words' });
	controller.setCompareBaseline('[Verse]\nOther words');
	await render(DocumentToolbar, { controller });
	const documentControl = await screen.findByRole('button', { name: 'Document' });
	await userEvent.click(documentControl);
	const menu = document.querySelector<HTMLElement>('#document-commands')!;
	const copy = screen.getByRole('button', { name: 'Copy lyrics' });
	const copyBox = copy.getBoundingClientRect().toJSON();
	await userEvent.click(screen.getByRole('button', { name: command }));
	const dialog = screen.getByRole('dialog');
	await waitFor(() => expect(getComputedStyle(menu).visibility).toBe('hidden'));
	expect(getComputedStyle(dialog).visibility).toBe('visible');
	expect(dialog.getBoundingClientRect().width).toBeGreaterThan(0);
	expect(dialog.matches(':modal')).toBe(true);
	expect(copy.getBoundingClientRect().toJSON()).toEqual(copyBox);
	await userEvent.keyboard('{Escape}');
	await waitFor(() => expect(document.querySelector('dialog:modal')).toBeNull());
	if (command === 'Compare') {
		expect(documentControl.getAttribute('aria-expanded')).toBe('false');
		expect(document.activeElement).toBe(documentControl);
	} else {
		expect(getComputedStyle(menu).visibility).toBe('visible');
		expect(document.activeElement).toBe(
			screen.getByRole('button', { name: 'Document language: English' })
		);
	}
});

test.each(['Document language: English', 'Selection language: English'])(
	'native option Escape restores the nested %s trigger before closing Document',
	async (command) => {
		await page.viewport(390, 844);
		const { controller } = createTestWorkbench({
			text: 'The words',
			selection: { anchor: 0, head: 3 }
		});
		await render(DocumentToolbar, { controller });
		const documentControl = await screen.findByRole('button', { name: 'Document' });
		await userEvent.click(documentControl);
		const trigger = screen.getByRole('button', { name: command });
		await userEvent.click(trigger);
		await userEvent.keyboard('{ArrowDown}');
		expect(document.activeElement?.classList.contains('language-option')).toBe(true);
		await userEvent.keyboard('{Escape}');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(document.activeElement).toBe(trigger);
		expect(documentControl).toHaveAttribute('aria-expanded', 'true');
		await userEvent.keyboard('{Escape}');
		expect(documentControl).toHaveAttribute('aria-expanded', 'false');
		expect(documentControl).toHaveFocus();
	}
);

test('names touch editing actions and preserves the selection before opening assignment', async () => {
	await page.viewport(390, 844);
	const { controller, calls } = createTestWorkbench({
		text: '[Verse]\nThe words',
		selection: { anchor: 8, head: 17 }
	});
	const assign = vi.fn();
	controller.editor.requestPerformerAssignment = assign;
	await render(EditorActions, { controller, onToggleEditor: vi.fn() });
	const section = await screen.findByRole('button', { name: 'Section header' });
	expect(section.textContent?.trim()).toBe('Section');
	const voices = screen.getByRole('button', { name: 'Assign voices' });
	for (const command of [
		section,
		voices,
		screen.getByRole('button', { name: 'Unknown lyric [?]' }),
		screen.getByRole('button', { name: 'Find and replace' })
	]) {
		const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true });
		command.dispatchEvent(down);
		expect(down.defaultPrevented).toBe(false);
		const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
		command.dispatchEvent(mouseDown);
		expect(mouseDown.defaultPrevented).toBe(true);
	}
	await fireEvent.click(voices);
	expect(assign).toHaveBeenCalledOnce();
	expect(controller.snapshot.selection).toEqual({ anchor: 8, head: 17 });
	expect(calls.selections).toEqual([]);
	expect(screen.queryByRole('button', { name: 'Expand editor' })).toBeNull();
	controller.onSnapshot({ ...controller.snapshot, selection: { anchor: 0, head: 7 } });
	await waitFor(() => expect(screen.queryByRole('button', { name: 'Assign voices' })).toBeNull());
});

test('keeps shared writing commands fixed when selection actions appear or disappear', async () => {
	await page.viewport(360, 844);
	const { controller } = createTestWorkbench({
		text: '[Verse]\nThe words',
		selection: { anchor: 8, head: 17 }
	});
	controller.editor.requestPerformerAssignment = vi.fn();
	await render(EditorActions, { controller });
	const controls = ['Section header', 'Find and replace', 'Unknown lyric [?]'].map((name) =>
		screen.getByRole('button', { name })
	);
	const before = controls.map((control) => control.getBoundingClientRect().toJSON());
	expect(screen.getByRole('button', { name: 'Assign voices' })).toBeTruthy();
	// A selected header is nothing a performer can be assigned to.
	controller.onSnapshot({ ...controller.snapshot, selection: { anchor: 0, head: 7 } });
	await waitFor(() => expect(screen.queryByRole('button', { name: 'Assign voices' })).toBeNull());
	expect(controls.map((control) => control.getBoundingClientRect().toJSON())).toEqual(before);
});

// With no selection the button asks about the caret's section, so it draws
// wherever that question can be answered and nowhere it would refuse.
test('offers Assign voices for a bare caret in a section it can ask about', async () => {
	await page.viewport(390, 844);
	const text = 'Loose line\n\n[Verse]\nThe words';
	const caret = text.length - 2;
	const { controller } = createTestWorkbench({ text, selection: { anchor: caret, head: caret } });
	const assign = vi.fn();
	controller.editor.requestPerformerAssignment = assign;
	await render(EditorActions, { controller });
	const voices = await screen.findByRole('button', { name: 'Assign voices' });
	await fireEvent.click(voices);
	expect(assign).toHaveBeenCalledOnce();
	expect(controller.snapshot.selection).toEqual({ anchor: caret, head: caret });
	// Lyrics under no header have no section to name a singer for.
	controller.onSnapshot({ ...controller.snapshot, selection: { anchor: 3, head: 3 } });
	await waitFor(() => expect(screen.queryByRole('button', { name: 'Assign voices' })).toBeNull());
});

test.each([320, 390])(
	'keeps every named document-menu row above the workspace tray at %ipx',
	async (width) => {
		await page.viewport(width, 844);
		const { controller } = createTestWorkbench({ text: '[Verse]\nThe words' });
		await render(Workspace, {
			controller,
			editorComponent: MockEditorPane,
			harperProvider: { lint: async () => [], dispose: async () => {} }
		});
		await fireEvent.click(await screen.findByRole('button', { name: 'Document' }));
		const menu = document.querySelector<HTMLElement>('#document-commands')!;
		const tray = document.querySelector<HTMLElement>('.editor-actions')!;
		const menuBox = menu.getBoundingClientRect();
		const trayBox = tray.getBoundingClientRect();
		expect(menuBox.top).toBeLessThan(trayBox.bottom);
		expect(menuBox.bottom).toBeGreaterThan(trayBox.top);
		const labels = [
			"New 'scribe",
			'Undo',
			'Redo',
			'Document language',
			'Selection language',
			'Compare'
		];
		const rows = [...menu.querySelectorAll<HTMLButtonElement>(':scope > button')];
		expect(rows.map((row) => row.textContent?.trim())).toEqual(labels);
		for (const row of rows) {
			const box = row.getBoundingClientRect();
			expect(box.left).toBeGreaterThanOrEqual(0);
			expect(box.right).toBeLessThanOrEqual(width);
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
			expect(
				row.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
			).toBe(true);
			expect(box.width).toBe(rows[0].getBoundingClientRect().width);
		}
		await fireEvent.click(screen.getByRole('button', { name: 'Document language: English' }));
		expect(screen.getByRole('dialog', { name: 'Document language' })).toBeTruthy();
	}
);
