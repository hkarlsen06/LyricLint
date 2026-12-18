import { waitFor } from '@testing-library/dom';
import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import EditorPane from './EditorPane.svelte';

const LINE = 'Carry me home through the afterglow';
const AD_LIB = ' (Oh-oh)';

function chorus(number: number, adLib = ''): string {
	return [`[Chorus ${number}]`, 'Hold on to the light', `${LINE}${adLib}`, 'Never let me go'].join(
		'\n'
	);
}

/** Three linked choruses; only the third trails one line with its own ad-lib. */
const SONG = [chorus(1), '[Verse]\nSomething else entirely', chorus(2), chorus(3, AD_LIB)].join(
	'\n\n'
);

async function setup() {
	let handle: EditorHandle | undefined;
	const view = await render(EditorPane, {
		props: {
			initialText: SONG,
			context: {
				language: 'en',
				languagePack: englishLanguagePack,
				performers: [],
				ruleSetVersion: 'passage-typing-run-test'
			},
			callbacks: {
				onSnapshot: vi.fn(),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement: vi.fn()
			},
			onready: (ready: EditorHandle) => {
				handle = ready;
			}
		}
	});
	await waitFor(() => expect(handle).toBeDefined());
	const editor = handle!;
	editor.linkSections?.({
		headers: [...SONG.matchAll(/^\[Chorus \d\]/gm)].map((match) => match.index)
	});
	expect(editor.getSnapshot().text).toBe(SONG);
	await waitFor(() =>
		expect(view.container.querySelectorAll('.ll-section-link-marker')).toHaveLength(3)
	);
	/** The lyric lines of one chorus, read from the live document. */
	const lines = (number: number): string[] => {
		const text = editor.getSnapshot().text;
		const from = text.indexOf(`[Chorus ${number}]`);
		const next = text.indexOf('\n[', from + 1);
		return text
			.slice(from, next < 0 ? text.length : next)
			.trimEnd()
			.split('\n')
			.slice(1);
	};
	/** The scope readout beside the first chorus header, where every test types. */
	const scope = () =>
		view.container
			.querySelector('.ll-section-link-marker')!
			.parentElement!.querySelector('.ll-section-link-status')!.textContent;
	const select = async (from: number, to = from) => {
		// Focus first, then place the selection, and wait for focus to settle: a
		// keystroke that races the focus handler can land before the caret syncs.
		editor.focus();
		editor.setSelection({ anchor: from, head: to });
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
	};
	return { handle: editor, lines, scope, select };
}

const EVERY_COPY = 'Typing also edits Chorus 2 and Chorus 3';

describe('a typing run through linked choruses, one key at a time', () => {
	it('rewrites a line in every copy and keeps the scope readout true for each key', async () => {
		const { lines, scope, select } = await setup();
		const from = SONG.indexOf(LINE);
		await select(from, from + LINE.length);
		let typed = '';
		for (const key of 'Take me back') {
			await userEvent.keyboard(key);
			typed += key;
			// Every key reaches the copies the readout named before it was pressed.
			expect(lines(1)[1], typed).toBe(typed);
			expect(lines(2)[1], typed).toBe(typed);
			expect(lines(3)[1], typed).toBe(`${typed}${AD_LIB}`);
			await waitFor(() => expect(scope(), typed).toBe(EVERY_COPY));
		}
		expect(lines(1)).toEqual(['Hold on to the light', 'Take me back', 'Never let me go']);
		expect(lines(2)).toEqual(lines(1));
		expect(lines(3)).toEqual(['Hold on to the light', 'Take me back (Oh-oh)', 'Never let me go']);
	});

	it('adds a line below each copy’s own version of the line it follows', async () => {
		const { lines, scope, select } = await setup();
		await select(SONG.indexOf(LINE) + LINE.length);
		await waitFor(() => expect(scope()).toBe(EVERY_COPY));
		await userEvent.keyboard('{Enter}');
		// The break follows the third chorus's ad-lib instead of cutting it loose.
		expect(lines(3).slice(0, 3)).toEqual(['Hold on to the light', `${LINE}${AD_LIB}`, '']);
		let typed = '';
		for (const key of 'Brand new line') {
			await userEvent.keyboard(key);
			typed += key;
			expect(lines(2)[2], typed).toBe(typed);
			expect(lines(3)[2], typed).toBe(typed);
		}
		const added = ['Hold on to the light', LINE, 'Brand new line', 'Never let me go'];
		expect(lines(1)).toEqual(added);
		expect(lines(2)).toEqual(added);
		expect(lines(3)).toEqual([
			'Hold on to the light',
			`${LINE}${AD_LIB}`,
			'Brand new line',
			'Never let me go'
		]);
	});

	it('keeps the run through a corrected typo', async () => {
		const { lines, select } = await setup();
		const from = SONG.indexOf(LINE);
		await select(from, from + LINE.length);
		for (const key of 'Take m') await userEvent.keyboard(key);
		await userEvent.keyboard('{Backspace}');
		for (const key of 'you back') await userEvent.keyboard(key);
		expect(lines(1)[1]).toBe('Take you back');
		expect(lines(2)[1]).toBe('Take you back');
		expect(lines(3)[1]).toBe(`Take you back${AD_LIB}`);
	});

	it('resumes the rewrite in every copy after the caret leaves and returns', async () => {
		const { lines, scope, select } = await setup();
		const from = SONG.indexOf(LINE);
		await select(from, from + LINE.length);
		for (const key of 'Take ') await userEvent.keyboard(key);
		await userEvent.keyboard('{ArrowLeft}');
		await userEvent.keyboard('{ArrowRight}');
		// With the run over, the readout still names the copies the next key reaches.
		await waitFor(() => expect(scope()).toBe(EVERY_COPY));
		for (const key of 'me back') await userEvent.keyboard(key);
		expect(lines(2)[1]).toBe('Take me back');
		expect(lines(3)[1]).toBe(`Take me back${AD_LIB}`);
	});

	it('undoes and redoes the run in every copy together', async () => {
		const { handle, lines, select } = await setup();
		const from = SONG.indexOf(LINE);
		await select(from, from + LINE.length);
		for (const key of 'Take me back') await userEvent.keyboard(key);
		const typed = handle.getSnapshot().text;
		for (let step = 0; step < 20 && handle.getSnapshot().text !== SONG; step++) {
			handle.undo();
			// No undo step leaves one copy holding part of what another lost.
			expect(lines(2)[1]).toBe(lines(1)[1]);
			expect(lines(3)[1]).toBe(`${lines(1)[1]}${AD_LIB}`);
		}
		expect(handle.getSnapshot().text).toBe(SONG);
		for (let step = 0; step < 20 && handle.getSnapshot().text !== typed; step++) handle.redo();
		expect(handle.getSnapshot().text).toBe(typed);
		// The restored connections still carry a later edit of the rewritten words.
		const back = typed.indexOf('back');
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: back, to: back + 4, insert: 'home' }]
		});
		expect(lines(3)[1]).toBe(`Take me home${AD_LIB}`);
	});

	it('ends the run when the caret leaves, so a blank line above still fills in every copy', async () => {
		const { lines, select } = await setup();
		await select(SONG.indexOf('Never let me go'));
		await userEvent.keyboard('{Enter}');
		await userEvent.keyboard('{ArrowUp}');
		for (const key of 'New') await userEvent.keyboard(key);
		expect(lines(1)).toEqual(['Hold on to the light', LINE, 'New', 'Never let me go']);
		expect(lines(2)).toEqual(lines(1));
		expect(lines(3)).toEqual([
			'Hold on to the light',
			`${LINE}${AD_LIB}`,
			'New',
			'Never let me go'
		]);
	});
});
