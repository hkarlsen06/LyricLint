import { fireEvent, screen, waitFor, within } from '@testing-library/dom';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { HarperDiagnosticProvider } from '#lib/rules/index.js';
import { createTestWorkbench } from '../test-utils.js';
import MockEditorPane from './MockEditorPane.svelte';
import Workspace from './Workspace.svelte';

const noHarper: HarperDiagnosticProvider = { lint: async () => [], dispose: async () => {} };
const lyrics = '[Verse]\nImma go\nImma stay';

async function mount(text = lyrics) {
	const { controller, feedback } = createTestWorkbench({ text });
	await render(Workspace, {
		controller,
		editorComponent: MockEditorPane,
		harperProvider: noHarper
	});
	await screen.findByRole('tab', { name: /Review/ });
	await screen.findAllByRole('button', { name: /^Go to / });
	return { controller, feedback };
}

const receipt = () => screen.queryByRole('group', { name: 'Last fix' });
const inReview = (element: Element | null) => Boolean(element?.closest('.right-panel'));
const inLyrics = (element: Element | null) => Boolean(element?.closest('.editor-region'));

// Rules: docs/subsystems/diagnostics.md (*Every fix leaves a receipt where it was pressed*).
describe('the receipt a fix leaves in the workbench', () => {
	beforeEach(async () => {
		await page.viewport(1200, 800);
	});
	afterEach(async () => {
		await cleanup();
		await page.viewport(800, 600);
	});

	test('a fix pressed in Review leaves its receipt under the list and moves no row', async () => {
		const { controller } = await mount();
		const row = document.querySelector<HTMLElement>('.diagnostic-list > li')!;
		const list = document.querySelector<HTMLElement>('.right-panel__body')!;
		const before = { row: row.getBoundingClientRect().top, list: list.getBoundingClientRect().top };
		expect(receipt()).toBeNull();

		await userEvent.click(screen.getByRole('button', { name: "Replace with I'ma" }));
		const group = await screen.findByRole('group', { name: 'Last fix' });
		expect(controller.snapshot.text).toBe("[Verse]\nI'ma go\nImma stay");
		expect(inReview(group)).toBe(true);
		expect(within(group).getByText("Applied “Replace with I'ma”.")).toBeVisible();

		// Under the list, never in it: the rows read where they did.
		expect(list.contains(group)).toBe(false);
		expect(group.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			list.getBoundingClientRect().bottom - 1
		);
		expect(list.getBoundingClientRect().top).toBe(before.list);
		expect(
			document.querySelector<HTMLElement>('.diagnostic-list > li')!.getBoundingClientRect().top
		).toBe(before.row);

		// The line it changed is a jump to that line of the lyrics.
		await userEvent.click(within(group).getByRole('button', { name: 'Show changed line 2' }));
		expect(controller.editor.getSnapshot().selection).toEqual({ anchor: 8, head: 15 });
	});

	test('Undo takes the fix back and the receipt with it, redo returns both, typing retires it', async () => {
		const { controller, feedback } = await mount();
		await userEvent.click(screen.getByRole('button', { name: "Replace with I'ma" }));
		const group = await screen.findByRole('group', { name: 'Last fix' });

		await userEvent.click(within(group).getByRole('button', { name: 'Undo' }));
		await waitFor(() => expect(receipt()).toBeNull());
		expect(controller.snapshot.text).toBe(lyrics);
		expect(feedback.announcement).toBe('Undone. The lyrics read as they did before the fix.');
		// Its button left with it: the keyboard lands on a row of the list.
		await waitFor(() =>
			expect(document.activeElement?.classList.contains('diagnostic-list__navigate')).toBe(true)
		);

		controller.editor.redo();
		await waitFor(() => expect(inReview(receipt())).toBe(true));

		const editor = screen.getByRole('textbox', { name: 'Lyrics editor' });
		await fireEvent.input(editor, { target: { value: `${controller.snapshot.text}\nMore` } });
		await waitFor(() => expect(receipt()).toBeNull());
	});

	test('the batch names every line it changed', async () => {
		const { controller } = await mount();
		await userEvent.click(screen.getByRole('button', { name: /^Fix all 2/ }));
		const group = await screen.findByRole('group', { name: 'Last fix' });
		expect(controller.snapshot.text).toBe("[Verse]\nI'ma go\nI'ma stay");
		expect(within(group).getByText("Applied “Replace with I'ma” to 2 places.")).toBeVisible();
		expect(
			within(group)
				.getAllByRole('button')
				.map((button) => button.textContent.trim())
		).toEqual(['Line 2', 'Line 3', 'Undo']);
	});

	test('a fix pressed in the lyrics leaves its receipt at the foot of the lyrics', async () => {
		const { controller } = await mount();
		const finding = controller.unignoredDiagnostics.find((entry) => entry.fixes?.length)!;
		const host = screen.getByTestId('editor-region');
		const height = host.getBoundingClientRect().height;

		// What the hover popover's press calls.
		controller.applyFix(finding, finding.fixes![0]!, 'lyrics');
		const group = await screen.findByRole('group', { name: 'Last fix' });
		expect(inLyrics(group)).toBe(true);
		expect(inReview(group)).toBe(false);
		// The lyrics give up a strip at their foot and keep their top edge.
		expect(group.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			host.getBoundingClientRect().bottom - 1
		);
		expect(host.getBoundingClientRect().height).toBeLessThan(height);

		// Undo hands the keys back to the lyrics it just changed.
		await userEvent.click(within(group).getByRole('button', { name: 'Undo' }));
		await waitFor(() => expect(receipt()).toBeNull());
		expect(screen.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
	});

	test('follows the reader to the lyrics when Review stops being the open tab', async () => {
		await mount();
		await userEvent.click(screen.getByRole('button', { name: "Replace with I'ma" }));
		await waitFor(() => expect(inReview(receipt())).toBe(true));

		await userEvent.click(screen.getByRole('tab', { name: /Performers/ }));
		await waitFor(() => expect(inLyrics(receipt())).toBe(true));
		expect(screen.getAllByRole('group', { name: 'Last fix' })).toHaveLength(1);

		await userEvent.click(screen.getByRole('tab', { name: /Review/ }));
		await waitFor(() => expect(inReview(receipt())).toBe(true));
	});
});
