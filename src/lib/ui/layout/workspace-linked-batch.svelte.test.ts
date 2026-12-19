import { screen, waitFor, within } from '@testing-library/dom';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import EditorPane from '#lib/editor/EditorPane.svelte';
import type { HarperDiagnosticProvider } from '#lib/rules/index.js';
import { createTestWorkbench } from '../test-utils.js';
import Workspace from './Workspace.svelte';

const noHarper: HarperDiagnosticProvider = { lint: async () => [], dispose: async () => {} };
// Long enough to read as English: a short lyric raises a language finding
// that takes the lead from the row under test.
const know = 'I dont know where the morning went';
const care = 'You dont care about the things we said';
const mind = 'She dont mind the rain on the window';
const fixed = (line: string) => line.replace('dont', "don't");
const song = (first: string[], verse: string, second: string[]) =>
	[['[Chorus]', ...first].join('\n'), `[Verse]\n${verse}`, ['[Chorus]', ...second].join('\n')].join(
		'\n\n'
	);
// Lines 2 and 3 are the first chorus, 6 the verse, 9 and 10 the second chorus.
const lyrics = song([know, care], mind, [know, care]);
const finding = '“dont” looks like a contraction missing an apostrophe.';

/** The workbench on real lyrics with both choruses linked, and the row of the finding open. */
async function mount() {
	const { controller, feedback } = createTestWorkbench({ text: lyrics });
	await render(Workspace, { controller, editorComponent: EditorPane, harperProvider: noHarper });
	await waitFor(() => expect(controller.editor.linkSections).toBeTypeOf('function'));
	controller.editor.linkSections!({
		headers: [...lyrics.matchAll(/^\[Chorus\]/gmu)].map((match) => match.index)
	});
	await waitFor(() => expect(controller.editor.getSectionLinks?.()).toHaveLength(1));
	const head = await screen.findByRole('button', { name: `Go to ${finding}` });
	if (head.getAttribute('aria-expanded') !== 'true') await userEvent.click(head);
	const row = head.closest('li')!;
	await within(row).findByRole('list', { name: 'Lyric lines' });
	const tick = (line: number) =>
		within(row).getByRole<HTMLInputElement>('checkbox', {
			name: new RegExp(`^Include line ${line}(,|$)`, 'u')
		});
	const ticked = () =>
		within(row)
			.getAllByRole<HTMLInputElement>('checkbox')
			.filter((box) => box.checked)
			.map((box) => Number(/line (\d+)/u.exec(box.getAttribute('aria-label')!)![1]));
	const batch = () =>
		within(row).getByRole<HTMLButtonElement>('button', { name: /^Apply to (all )?\d+$/u });
	/** The lines the lyrics draw a pending change on. */
	const previewed = () =>
		[...document.querySelectorAll('.cm-content .cm-line')]
			.map((line, index) => (line.querySelector('.ll-fix-preview-insert') ? index + 1 : 0))
			.filter(Boolean);
	return { controller, feedback, row, tick, ticked, batch, previewed };
}

// Rules: docs/subsystems/diagnostics.md (*Lines a section link ties are ticked, drawn and
// written together*).
describe('a batch over lines that a section link ties', () => {
	beforeEach(async () => {
		await page.viewport(1200, 800);
	});
	afterEach(async () => {
		await cleanup();
		await page.viewport(800, 600);
	});

	test('says which lines are linked, and ticks them together', async () => {
		const { feedback, row, tick, ticked, batch } = await mount();
		expect(ticked()).toEqual([2, 3, 6, 9, 10]);
		expect(within(row).getByText('Linked lines change together: 2 and 9; 3 and 10.')).toBeVisible();
		expect(tick(2).getAttribute('aria-label')).toBe('Include line 2, linked with line 9');
		expect(tick(9).getAttribute('aria-label')).toBe('Include line 9, linked with line 2');
		expect(tick(6).getAttribute('aria-label')).toBe('Include line 6');

		await userEvent.click(tick(9));
		expect(ticked()).toEqual([3, 6, 10]);
		expect(feedback.announcement).toBe(
			'Lines 2 and 9 are linked and change together. Both left out.'
		);
		expect(batch().textContent).toContain('Apply to 3');

		await userEvent.click(tick(2));
		expect(ticked()).toEqual([2, 3, 6, 9, 10]);
		expect(feedback.announcement).toBe(
			'Lines 2 and 9 are linked and change together. Both included.'
		);
	});

	// A batch left to one chorus was carried into the other, whose lines the row
	// showed unticked.
	test('writes no copy of a line the reader unticked', async () => {
		const { controller, tick, ticked, batch } = await mount();
		await userEvent.click(tick(9));
		await userEvent.click(tick(10));
		await userEvent.click(tick(6));

		expect(ticked()).toEqual([]);
		expect(batch().disabled).toBe(true);
		batch().click();
		expect(controller.snapshot.text).toBe(lyrics);
	});

	// One linked line and the verse's: the batch crossed sections, so nothing
	// carried it, and the copy the row showed unticked was left behind as a
	// wording of its own.
	test('draws and writes the ticked lines and no others when the batch crosses sections', async () => {
		const { controller, tick, ticked, batch, previewed } = await mount();
		await userEvent.click(tick(3));
		expect(ticked()).toEqual([2, 6, 9]);

		await userEvent.hover(batch());
		await waitFor(() => expect(previewed()).toEqual([2, 6, 9]));
		await userEvent.click(batch());

		const changed = song([fixed(know), care], fixed(mind), [fixed(know), care]);
		await waitFor(() => expect(controller.snapshot.text).toBe(changed));
		expect(
			within(await screen.findByRole('group', { name: 'Last fix' })).getByText(
				"Applied “Replace with don't” to 3 places."
			)
		).toBeVisible();

		// The choruses are still one: a word typed into the first reaches the second.
		const at = changed.indexOf("I don't know") + "I don't".length;
		controller.editor.setSelection({ anchor: at, head: at });
		controller.editor.focus();
		await userEvent.keyboard(' even');
		await waitFor(() =>
			expect(controller.snapshot.text).toBe(changed.replaceAll("I don't know", "I don't even know"))
		);
	});

	test('writes each line once when every copy is ticked, in one undo step', async () => {
		const { controller, ticked, batch, previewed } = await mount();
		expect(ticked()).toEqual([2, 3, 6, 9, 10]);
		expect(batch().textContent).toBe('Apply to all 5');

		await userEvent.hover(batch());
		await waitFor(() => expect(previewed()).toEqual([2, 3, 6, 9, 10]));
		await userEvent.click(batch());
		await waitFor(() => expect(controller.snapshot.text).toBe(lyrics.replaceAll('dont', "don't")));

		controller.editor.undo();
		await waitFor(() => expect(controller.snapshot.text).toBe(lyrics));
	});

	// A finding the reader set aside is not listed, and its line is still a copy.
	test('names and counts a linked copy the row does not list', async () => {
		const { controller, row, ticked, batch, previewed } = await mount();
		controller.ignoreDiagnostic(
			controller.unignoredDiagnostics.find((entry) => entry.from === lyrics.lastIndexOf(know) + 2)!
		);
		await waitFor(() => expect(ticked()).toEqual([2, 3, 6, 10]));

		expect(
			within(row).getByText(
				'Linked lines change together: 3 and 10. Line 9 is not listed here. It is linked to line 2 and changes with it.'
			)
		).toBeVisible();
		expect(batch().textContent).toBe('Apply to all 5');
		await userEvent.hover(batch());
		await waitFor(() => expect(previewed()).toEqual([2, 3, 6, 9, 10]));

		await userEvent.click(batch());
		await waitFor(() => expect(controller.snapshot.text).toBe(lyrics.replaceAll('dont', "don't")));
		expect(
			within(await screen.findByRole('group', { name: 'Last fix' })).getByText(
				"Applied “Replace with don't” to 5 places."
			)
		).toBeVisible();
	});

	test('leaves a line a copy words its own way out of the tie', async () => {
		const { controller, row, tick, ticked, batch } = await mount();
		// The second chorus sings its last line differently, and only there.
		const from = lyrics.lastIndexOf(care);
		const range = { from, to: from + care.length };
		const own = care.replace('care', 'dare');
		controller.editor.dispatchAtomicOnlyHere!(
			{ baseRevision: controller.snapshot.revision, edits: [{ ...range, insert: own }] },
			range
		);
		await waitFor(() =>
			expect(within(row).getByText('Linked lines change together: 2 and 9.')).toBeVisible()
		);
		expect(tick(3).getAttribute('aria-label')).toBe('Include line 3');

		await userEvent.click(tick(10));
		expect(ticked()).toEqual([2, 3, 6, 9]);
		await userEvent.click(batch());
		await waitFor(() =>
			expect(controller.snapshot.text).toBe(
				song([fixed(know), fixed(care)], fixed(mind), [fixed(know), own])
			)
		);
	});
});
