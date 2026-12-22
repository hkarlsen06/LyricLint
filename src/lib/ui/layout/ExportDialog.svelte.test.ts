import { screen, waitFor, within } from '@testing-library/dom';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, test } from 'vitest';
import { createTestWorkbench } from '../test-utils.js';
import DocumentToolbar from './DocumentToolbar.svelte';

const lyrics = '[Verse 1]\nShe said hold on.\nevery window I pass\n\n[Chorus]\nHold the line';

async function openExport(text = lyrics) {
	const workbench = createTestWorkbench({ text });
	workbench.controller.setMusixmatchToolsEnabled(true);
	await render(DocumentToolbar, { controller: workbench.controller });
	await userEvent.click(screen.getByRole('button', { name: 'Export to Musixmatch' }));
	const review = await screen.findByRole('region', { name: 'Musixmatch review' });
	const output = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Musixmatch output' });
	await waitFor(() =>
		expect(within(review).getByRole('status').textContent).not.toMatch(/Checking/)
	);
	return { ...workbench, review, output };
}

describe('the export review', () => {
	afterEach(async () => {
		await cleanup();
		await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
		await page.viewport(800, 600);
	});

	test('checks the output against the destination, not the draft’s own format', async () => {
		const { review, output } = await openExport();

		expect(output).toHaveValue('She said hold on.\nevery window I pass\n\nHold the line');
		expect(within(review).getByRole('status')).toHaveTextContent('2 to review');
		expect(
			within(review).getByRole('button', { name: 'This line ends with a period.' })
		).toBeVisible();
		expect(
			within(review).getByRole('button', { name: 'This line starts with a lowercase letter.' })
		).toBeVisible();
	});

	test('fixes a finding in the output and leaves the draft alone', async () => {
		const { controller, review, output } = await openExport();
		const original = controller.snapshot;
		const row = within(review).getByRole('button', { name: 'This line ends with a period.' });
		await userEvent.click(row);
		expect(row).toHaveAttribute('aria-expanded', 'true');
		// The open finding is washed in the output as well as underlined.
		expect(document.querySelector('.export-marks [data-open]')?.textContent).toBe('.');

		await userEvent.click(within(review).getByRole('button', { name: 'Remove the period' }));

		expect(output).toHaveValue('She said hold on\nevery window I pass\n\nHold the line');
		expect(within(review).getByRole('status')).toHaveTextContent('1 to review');
		expect(
			within(review).queryByRole('button', { name: 'This line ends with a period.' })
		).toBeNull();
		expect(controller.snapshot).toBe(original);
		expect(controller.getExport()).toBe(output.value);
	});

	test('sets a finding aside for this export without changing the output', async () => {
		const { review, output } = await openExport();
		const before = output.value;
		await userEvent.click(
			within(review).getByRole('button', { name: 'This line starts with a lowercase letter.' })
		);

		await userEvent.click(within(review).getByRole('button', { name: 'Ignore' }));

		expect(output).toHaveValue(before);
		expect(within(review).getByRole('status')).toHaveTextContent('1 to review');
	});

	test('settles a fix against what was typed since the last check', async () => {
		const { review, output } = await openExport();
		await userEvent.click(
			within(review).getByRole('button', { name: 'This line ends with a period.' })
		);
		const fix = within(review).getByRole('button', { name: 'Remove the period' });

		// A line above the finding, and the press before the debounced re-check.
		output.value = `A new opening\n${output.value}`;
		output.dispatchEvent(new InputEvent('input', { bubbles: true }));
		fix.click();

		await waitFor(() =>
			expect(output).toHaveValue(
				'A new opening\nShe said hold on\nevery window I pass\n\nHold the line'
			)
		);
	});

	test('keeps a keyboard walk in place when a row leaves', async () => {
		const { review } = await openExport();
		await userEvent.click(
			within(review).getByRole('button', { name: 'This line ends with a period.' })
		);
		const ignore = within(review).getByRole('button', { name: 'Ignore' });
		ignore.focus();

		await userEvent.keyboard('{Enter}');

		const next = within(review).getByRole('button', {
			name: 'This line starts with a lowercase letter.'
		});
		await waitFor(() => expect(document.activeElement).toBe(next));
		await userEvent.click(next);
		within(review).getByRole('button', { name: 'Ignore' }).focus();
		await userEvent.keyboard('{Enter}');
		await waitFor(() =>
			expect(document.activeElement).toBe(
				within(review).getByRole('heading', { name: 'Musixmatch review' })
			)
		);
	});

	test('ignores one of two identical lines without answering the other', async () => {
		const { review } = await openExport('[Chorus]\nHold on.\nHold on.');
		const rows = within(review).getAllByRole('button', { name: 'This line ends with a period.' });
		expect(rows).toHaveLength(2);
		await userEvent.click(rows[0]!);

		await userEvent.click(within(review).getByRole('button', { name: 'Ignore' }));

		expect(
			within(review).getAllByRole('button', { name: 'This line ends with a period.' })
		).toHaveLength(1);
		expect(within(review).getByRole('status')).toHaveTextContent('1 to review');
	});

	test('re-checks what is typed into the output', async () => {
		const { review, output } = await openExport();

		await userEvent.fill(output, 'Hold the line');

		await waitFor(() =>
			expect(within(review).getByRole('status')).toHaveTextContent('Nothing to review')
		);
		expect(
			within(review).getByText('This output raises none of the reviewed Musixmatch checks.')
		).toBeVisible();
	});

	test('lists the structure tags a Musixmatch export leaves out of its text', async () => {
		const { review } = await openExport();

		const tags = within(review).getByRole('heading', { name: 'Section tags' }).parentElement!;
		expect(
			within(tags)
				.getAllByRole('listitem')
				.map((item) => item.textContent)
		).toEqual(['Verse', 'Chorus']);
	});

	test.each([
		[1280, false],
		[390, true]
	])('keeps the marks under their words at %ipx', async (width, touch) => {
		await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: 1 });
		await page.viewport(width, 700);
		const { review, output } = await openExport(
			`[Verse 1]\n${'A long lyric line that has to wrap on a phone before it ends.\n'.repeat(48)}`
		);
		const marks = document.querySelector<HTMLElement>('.export-marks')!;

		// Same box and same wrap, so a mark's line is the word's line.
		expect(marks.getBoundingClientRect()).toEqual(output.getBoundingClientRect());
		expect(marks.scrollHeight).toBe(output.scrollHeight);
		const rows = within(review).getAllByRole('button', { name: 'This line ends with a period.' });
		await userEvent.click(rows.at(-1)!);
		await waitFor(() => expect(output.scrollTop).toBeGreaterThan(0));
		await waitFor(() => expect(marks.scrollTop).toBe(output.scrollTop));
		// The review never pushes the dialog or its actions off screen.
		const copy = screen.getByRole('button', { name: 'Copy' }).getBoundingClientRect();
		expect(copy.bottom).toBeLessThanOrEqual(700);
		expect(review.getBoundingClientRect().right).toBeLessThanOrEqual(width);
		if (touch)
			for (const control of within(review).getAllByRole('button'))
				expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
	});
});

describe('an edited export and a draft that changed afterwards', () => {
	const generated = 'She said hold on.\nevery window I pass\n\nHold the line';
	const opener = () => screen.getByRole('button', { name: /^Export to Musixmatch/u });
	const notice = () => screen.getByRole('group', { name: 'Changes from your Genius draft' });

	afterEach(async () => {
		await cleanup();
	});

	/** Edit the output, go back to the lyrics, change them, and open Export again. */
	async function editThenChange(edited: string, draft: string, text = lyrics) {
		const workbench = await openExport(text);
		await userEvent.fill(workbench.output, edited);
		await userEvent.click(screen.getByRole('button', { name: 'Edit lyrics' }));
		workbench.controller.onSnapshot({
			...workbench.controller.snapshot,
			revision: workbench.controller.snapshot.revision + 1,
			text: draft
		});
		await userEvent.click(opener());
		const output = await screen.findByRole<HTMLTextAreaElement>('textbox', {
			name: 'Musixmatch output'
		});
		return {
			...workbench,
			output,
			review: screen.getByRole('region', { name: 'Musixmatch review' })
		};
	}

	test('marks the toolbar button while an edited export is kept', async () => {
		const { output } = await openExport();
		expect(opener()).toHaveAccessibleName('Export to Musixmatch');

		await userEvent.fill(output, `${generated} (Yeah)`);
		await userEvent.click(screen.getByRole('button', { name: 'Edit lyrics' }));

		expect(opener()).toHaveAccessibleName('Export to Musixmatch');
		expect(opener()).toHaveAccessibleDescription('Edited copy kept');
		expect(opener().querySelector('.export-kept')).toBeVisible();
	});

	test('keeps the edits and brings the draft change in, with the line and the way back', async () => {
		const edited = generated.replace('I pass', 'I pass (Yeah)');
		const { controller, output } = await editThenChange(
			edited,
			lyrics.replace('Hold the line', 'Hold the line again')
		);

		const merged = edited.replace('Hold the line', 'Hold the line again');
		expect(output).toHaveValue(merged);
		expect(within(notice()).getByRole('status')).toHaveTextContent(
			'Updated 1 line from your Genius draft.'
		);
		// The dialog reads the sentence out as it opens.
		expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
			'Updated 1 line from your Genius draft.'
		);
		expect(document.querySelector('.export-marks [data-updated]')?.textContent).toBe(
			'Hold the line again'
		);
		// What the field shows is what is kept, so Copy and Download use it.
		expect(controller.getExport()).toBe(merged);

		await userEvent.click(within(notice()).getByRole('button', { name: 'Show updated line 4' }));
		expect(document.querySelector('.export-marks [data-open]')?.textContent).toBe(
			'Hold the line again'
		);

		await userEvent.click(within(notice()).getByRole('button', { name: 'Undo' }));
		expect(output).toHaveValue(edited);
		expect(within(notice()).getByRole('status')).toHaveTextContent(
			'Your edited export is back as you left it.'
		);
		expect(within(notice()).getByRole('status')).toHaveFocus();
		expect(within(notice()).queryByRole('button')).toBeNull();
		expect(controller.getExport()).toBe(edited);

		// Taking it back declined it: the same change is not brought in again.
		await userEvent.click(screen.getByRole('button', { name: 'Edit lyrics' }));
		await userEvent.click(opener());
		expect(await screen.findByRole('textbox', { name: 'Musixmatch output' })).toHaveValue(edited);
		expect(screen.queryByRole('group', { name: 'Changes from your Genius draft' })).toBeNull();
	});

	test('keeps the output in place when the row’s actions go', async () => {
		const { output } = await editThenChange(
			generated.replace('I pass', 'I pass (Yeah)'),
			lyrics.replace('Hold the line', 'Hold the line again')
		);
		const top = output.getBoundingClientRect().top;
		expect(within(notice()).getByRole('button', { name: 'Undo' })).toBeVisible();

		await userEvent.type(output, '!');

		// Line numbers and Undo are only true of the text they were written for.
		expect(within(notice()).queryByRole('button')).toBeNull();
		expect(within(notice()).getByRole('status')).toHaveTextContent(
			'Updated 1 line from your Genius draft.'
		);
		expect(output.getBoundingClientRect().top).toBe(top);
	});

	test('keeps a line edited on both sides and offers the draft’s wording in the review', async () => {
		const edited = generated.replace('Hold the line', 'Hold the line (Yeah)');
		const { controller, output, review } = await editThenChange(
			edited,
			lyrics.replace('Hold the line', 'Hold the line!')
		);

		expect(output).toHaveValue(edited);
		expect(within(notice()).getByRole('status')).toHaveTextContent(
			'Your Genius draft changed since you edited this export. 1 line you had edited is kept as you wrote it, with the draft’s wording under Musixmatch review.'.replace(
				'’',
				"'"
			)
		);
		const row = within(review).getByRole('button', {
			name: 'Your Genius draft changed here too. It now reads: Hold the line!'
		});
		await userEvent.click(row);
		// The destination's own findings may cut the wash into runs; together they are the line.
		expect(
			[...document.querySelectorAll('.export-marks [data-open]')]
				.map((mark) => mark.textContent)
				.join('')
		).toBe('Hold the line (Yeah)');

		await userEvent.click(within(review).getByRole('button', { name: "Use the draft's wording" }));

		expect(output).toHaveValue(generated.replace('Hold the line', 'Hold the line!'));
		expect(
			within(review).queryByRole('button', { name: /Your Genius draft changed here too/u })
		).toBeNull();
		expect(controller.exportUpdate()).toBeUndefined();
	});

	test('asks about a line again until it is answered, and not after', async () => {
		const edited = generated.replace('Hold the line', 'Hold the line (Yeah)');
		const { controller } = await editThenChange(
			edited,
			lyrics.replace('Hold the line', 'Hold the line!')
		);
		// Each opening draws the dialog afresh.
		const review = () => within(screen.getByRole('region', { name: 'Musixmatch review' }));
		const asked = () =>
			review().queryByRole('button', { name: /Your Genius draft changed here too/u });
		expect(asked()).toBeVisible();

		// Closed without an answer, the line is asked about again.
		await userEvent.click(screen.getByRole('button', { name: 'Edit lyrics' }));
		await userEvent.click(opener());
		await screen.findByRole('textbox', { name: 'Musixmatch output' });
		expect(asked()).toBeVisible();

		await userEvent.click(asked()!);
		await userEvent.click(review().getByRole('button', { name: 'Ignore' }));
		expect(asked()).toBeNull();
		expect(controller.getExport()).toBe(edited);
		expect(controller.exportUpdate()).toBeUndefined();

		await userEvent.click(screen.getByRole('button', { name: 'Edit lyrics' }));
		await userEvent.click(opener());
		await screen.findByRole('textbox', { name: 'Musixmatch output' });
		expect(asked()).toBeNull();
		expect(screen.queryByRole('group', { name: 'Changes from your Genius draft' })).toBeNull();
	});

	test('keeps a row with its own line when the same words stand on another', async () => {
		const repeated =
			'[Verse 1]\nShe said hold on.\nCarry me home\n\n[Chorus]\nHold the line\nCarry me home';
		const output = 'She said hold on.\nCarry me home\n\nHold the line\nCarry me home';
		const {
			controller,
			output: field,
			review
		} = await editThenChange(
			output.replaceAll('Carry me home', 'Carry me home (Yeah)'),
			repeated.replace('Carry me home', 'Carry me home tonight'),
			repeated
		);
		const asked = () =>
			within(review).queryByRole('button', { name: /Your Genius draft changed here too/u });

		await userEvent.click(asked()!);
		await userEvent.click(within(review).getByRole('button', { name: "Use the draft's wording" }));

		// The second chorus line reads the same and was never asked about.
		expect(field).toHaveValue(
			'She said hold on.\nCarry me home tonight\n\nHold the line\nCarry me home (Yeah)'
		);
		expect(asked()).toBeNull();
		expect(controller.exportUpdate()).toBeUndefined();
	});

	test('leaves a line added beside the edited one when the draft’s wording is taken', async () => {
		const { output, review } = await editThenChange(
			generated.replace('Hold the line', 'Hold the line (Yeah)\nMy new line'),
			lyrics.replace('Hold the line', 'Hold the line!')
		);

		await userEvent.click(
			within(review).getByRole('button', {
				name: 'Your Genius draft changed here too. It now reads: Hold the line!'
			})
		);
		await userEvent.click(within(review).getByRole('button', { name: "Use the draft's wording" }));

		expect(output).toHaveValue(generated.replace('Hold the line', 'Hold the line!\nMy new line'));
	});

	test('takes an edit typed just before leaving as the answer', async () => {
		const edited = generated.replace('Hold the line', 'Hold the line (Yeah)');
		const { controller, output } = await editThenChange(
			edited,
			lyrics.replace('Hold the line', 'Hold the line!')
		);

		await userEvent.fill(output, edited.replace('(Yeah)', '(Yeah, yeah)'));
		await userEvent.click(screen.getByRole('button', { name: 'Edit lyrics' }));

		expect(controller.exportUpdate()).toBeUndefined();
		await userEvent.click(opener());
		await screen.findByRole('textbox', { name: 'Musixmatch output' });
		expect(screen.queryByRole('group', { name: 'Changes from your Genius draft' })).toBeNull();
	});

	test('keeps no copy of an output that reads as the draft generates it', async () => {
		const { controller, output } = await openExport();
		await userEvent.fill(output, `${generated}!`);
		expect(controller.getExport()).toBe(`${generated}!`);

		await userEvent.fill(output, generated);
		await userEvent.click(screen.getByRole('button', { name: 'Edit lyrics' }));

		expect(controller.writing).toEqual({ schema: 1, phase: 'writing', profile: 'genius' });
		expect(opener()).not.toHaveAccessibleDescription('Edited copy kept');
		expect(opener().querySelector('.export-kept')).toBeNull();
	});

	test('keeps the edited export as it is when the draft now holds another song', async () => {
		const edited = `${generated}\n(Spoken outro)`;
		const { output } = await editThenChange(
			edited,
			'[Verse 1]\nMonday morning traffic\nBillboards on the interstate\n\n[Chorus]\nGone like summer'
		);

		// Lined up by position, the outro written for the old song would have
		// been carried into the new one.
		expect(output).toHaveValue(edited);
		expect(within(notice()).getByRole('status')).toHaveTextContent(
			'Your Genius draft changed too much to update this export line by line. Your edited export is kept.'
		);
		expect(screen.getByRole('button', { name: 'Start over from your Genius draft' })).toBeVisible();
	});

	test('starts over from the draft, with the way back', async () => {
		const edited = generated.replace('I pass', 'I pass (Yeah)');
		const { controller, output } = await openExport();
		expect(screen.queryByRole('button', { name: 'Start over from your Genius draft' })).toBeNull();

		await userEvent.fill(output, edited);
		await userEvent.click(
			screen.getByRole('button', { name: 'Start over from your Genius draft' })
		);

		expect(output).toHaveValue(generated);
		expect(within(notice()).getByRole('status')).toHaveTextContent(
			'Started over from your Genius draft.'
		);
		expect(controller.writing).toEqual({ schema: 1, phase: 'writing', profile: 'genius' });

		await userEvent.click(within(notice()).getByRole('button', { name: 'Undo' }));
		expect(output).toHaveValue(edited);
		expect(controller.getExport()).toBe(edited);
		expect(controller.exportUpdate()).toBeUndefined();
	});
});
