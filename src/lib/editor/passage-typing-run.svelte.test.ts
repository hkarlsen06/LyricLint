import { waitFor } from '@testing-library/dom';
import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import { copySectionLinks } from '#lib/persistence/copy.js';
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

afterEach(() => {
	vi.useRealTimers();
});

/** Three identical linked choruses, for an ad-lib typed with `Edit this section only`. */
const SAME = [chorus(1), '[Verse]\nSomething else entirely', chorus(2), chorus(3)].join('\n\n');

/** `Mod-Shift-L`, the `Edit this section only` chord. */
const SECTION_ONLY = '{Control>}{Shift>}l{/Shift}{/Control}';

async function setup(song = SONG) {
	let handle: EditorHandle | undefined;
	const view = await render(EditorPane, {
		props: {
			initialText: song,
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
	const headers = [...song.matchAll(/^\[Chorus \d\]/gm)].map((match) => match.index);
	editor.linkSections?.({ headers });
	expect(editor.getSnapshot().text).toBe(song);
	await waitFor(() =>
		expect(view.container.querySelectorAll('.ll-section-link-marker')).toHaveLength(headers.length)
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
	/** One chorus exactly as the document holds it, trailing spaces included. */
	const section = (number: number): string => {
		const text = editor.getSnapshot().text;
		const from = text.indexOf(`[Chorus ${number}]`);
		const next = text.indexOf('\n\n[', from);
		return text.slice(from, next < 0 ? text.length : next);
	};
	/** The scope readout beside the header of the chorus being typed in. */
	const scope = (number = 1) =>
		view.container
			.querySelectorAll('.ll-section-link-marker')
			[number - 1]!.parentElement!.querySelector('.ll-section-link-status .ll-link-scope-label')
			?.textContent ?? '';
	const select = async (from: number, to = from) => {
		// Focus first, then place the selection, and wait for focus to settle: a
		// keystroke that races the focus handler can land before the caret syncs.
		editor.focus();
		editor.setSelection({ anchor: from, head: to });
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
	};
	/** Types words into the copy at `at` alone, with the mode on, then turns it off. */
	const typeOnlyHere = async (at: number, words: string) => {
		await select(at);
		await userEvent.keyboard(SECTION_ONLY);
		await waitFor(() =>
			expect(view.container.querySelector('.ll-section-only-header')).toBeTruthy()
		);
		for (const key of words) await userEvent.keyboard(key);
		await userEvent.keyboard(SECTION_ONLY);
		await waitFor(() => expect(view.container.querySelector('.ll-section-only-header')).toBeNull());
	};
	/** The words stored as typed only in one copy, read back from the saved link. */
	const localWords = (): string[] => {
		const rows = editor.getSnapshot().text.split('\n');
		return (editor.getSectionLinks?.()[0]?.detached ?? []).map((range) => {
			const selected = rows.slice(range.line - 1, range.endLine);
			selected[selected.length - 1] = selected.at(-1)!.slice(0, range.endColumn);
			selected[0] = selected[0]!.slice(range.column);
			return selected.join('\n');
		});
	};
	return { handle: editor, lines, section, scope, select, typeOnlyHere, localWords, view };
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

/** Two linked choruses that share a line behind an opening word of their own. */
const OPENINGS = ['[Chorus 1]\nOh Take me back', '[Chorus 2]\nYeah Take me back'].join('\n\n');

describe('a typing run after undo', () => {
	it('retypes in every copy once undo has taken back the first key', async () => {
		const { handle, lines, scope, select } = await setup(OPENINGS);
		await select(OPENINGS.indexOf('Take'));
		await waitFor(() => expect(scope()).toBe('Typing also edits Chorus 2'));
		await userEvent.keyboard('x');
		expect(lines(1)).toEqual(['Oh xTake me back']);
		expect(lines(2)).toEqual(['Yeah xTake me back']);
		handle.undo();
		expect(lines(1)).toEqual(['Oh Take me back']);
		expect(lines(2)).toEqual(['Yeah Take me back']);
		// The caret is back where `x` was typed, and the readout names the same copy again.
		await waitFor(() => expect(scope()).toBe('Typing also edits Chorus 2'));
		let typed = '';
		for (const key of 'yes ') {
			await userEvent.keyboard(key);
			typed += key;
			expect(lines(1), typed).toEqual([`Oh ${typed}Take me back`]);
			expect(lines(2), typed).toEqual([`Yeah ${typed}Take me back`]);
		}
	});

	it('keeps a retyped key in the copy whose own words the run began over', async () => {
		const { handle, lines, scope, select } = await setup(OPENINGS);
		const own = OPENINGS.indexOf('Oh ');
		await select(own, own + 'Oh '.length);
		for (const key of 'Ah ') await userEvent.keyboard(key);
		// A pause: the next key is an undo step of its own.
		vi.setSystemTime(Date.now() + 600);
		await userEvent.keyboard('x');
		expect(lines(1)).toEqual(['Ah xTake me back']);
		expect(lines(2)).toEqual(['Yeah Take me back']);
		handle.undo();
		expect(lines(1)).toEqual(['Ah Take me back']);
		// The caret stands before a shared word, in the run `Ah ` left there.
		await waitFor(() => expect(scope()).toBe('Typing only in this section'));
		let typed = '';
		for (const key of 'yes ') {
			await userEvent.keyboard(key);
			typed += key;
			expect(lines(1), typed).toEqual([`Ah ${typed}Take me back`]);
			expect(lines(2), typed).toEqual(['Yeah Take me back']);
		}
	});
});

const EVERY_SHARED_COPY = 'Also edits Chorus 2 and Chorus 3';
/** Read in the third chorus, where Delete would reach into its own ad-lib. */
const OTHER_COPIES = 'Typing also edits Chorus 1 and Chorus 2';

describe('a typing run beside an ad-lib typed with Edit this section only', () => {
	/** The third chorus gains ` (Oh-oh)` after the shared line, typed there alone. */
	async function withLocalAdLib() {
		const editor = await setup(SAME);
		await editor.typeOnlyHere(SAME.lastIndexOf(LINE) + LINE.length, AD_LIB);
		expect(editor.lines(3)[1]).toBe(`${LINE}${AD_LIB}`);
		expect(editor.localWords()).toEqual([AD_LIB]);
		// History groups by timestamp within 500ms, and the run's first key touches
		// the ad-lib's line. Move only Date on, so the run is an undo event of its own.
		vi.setSystemTime(Date.now() + 600);
		return editor;
	}

	it('rewrites the line in every copy and leaves the ad-lib local, key by key', async () => {
		const { handle, lines, scope, select, localWords, view } = await withLocalAdLib();
		const from = SAME.indexOf(LINE);
		await select(from, from + LINE.length);
		await waitFor(() => expect(scope()).toBe(EVERY_SHARED_COPY));
		let typed = '';
		for (const key of 'Take me back') {
			await userEvent.keyboard(key);
			typed += key;
			// No key leaves the third chorus with part of what the others hold.
			expect(lines(1)[1], typed).toBe(typed);
			expect(lines(2)[1], typed).toBe(typed);
			expect(lines(3)[1], typed).toBe(`${typed}${AD_LIB}`);
			expect(localWords(), typed).toEqual([AD_LIB]);
			await waitFor(() => expect(scope(), typed).toBe(EVERY_SHARED_COPY));
		}
		// Only the ad-lib is drawn as this copy's own wording.
		await waitFor(() =>
			expect(
				[...view.container.querySelectorAll('.ll-link-divergent')].map((mark) => mark.textContent)
			).toEqual([AD_LIB])
		);
		// A letter typed inside it later still stays in the third chorus.
		const text = handle.getSnapshot().text;
		await select(text.indexOf('(Oh') + '(Oh'.length);
		await userEvent.keyboard('h');
		expect(lines(1)[1]).toBe('Take me back');
		expect(lines(2)[1]).toBe('Take me back');
		expect(lines(3)[1]).toBe('Take me back (Ohh-oh)');
		expect(localWords()).toEqual([' (Ohh-oh)']);
	});

	it('keeps the copies together through Backspace to the ad-lib and the words typed after', async () => {
		const { handle, lines, select, localWords } = await withLocalAdLib();
		const from = SAME.indexOf(LINE);
		await select(from, from + LINE.length);
		const together = (label: string) => {
			expect(lines(2)[1], label).toBe(lines(1)[1]);
			expect(lines(3)[1], label).toBe(`${lines(1)[1]}${AD_LIB}`);
			expect(localWords(), label).toEqual([AD_LIB]);
		};
		for (const key of 'Take me') {
			await userEvent.keyboard(key);
			together(`typed ${key}`);
		}
		for (let press = 1; press <= 'Take me'.length; press++) {
			await userEvent.keyboard('{Backspace}');
			together(`Backspace ${press}`);
		}
		expect(lines(1)[1]).toBe('');
		expect(lines(3)[1]).toBe(AD_LIB);
		// The position emptied beside the ad-lib is a link the autosave copier keeps whole.
		const stored = handle.getSectionLinks?.() ?? [];
		expect(stored[0]?.passages?.length).toBeGreaterThan(0);
		expect(copySectionLinks(stored)).toEqual(stored);
		for (const key of 'Stay here') {
			await userEvent.keyboard(key);
			together(`retyped ${key}`);
		}
		expect(lines(3)[1]).toBe(`Stay here${AD_LIB}`);
	});

	it('gives the ad-lib copy none of a run that starts as an insertion at its edge', async () => {
		const { lines, scope, select, localWords } = await withLocalAdLib();
		await select(SAME.indexOf(LINE) + LINE.length);
		// The readout leaves the third chorus out before the first key, and for each one.
		await waitFor(() => expect(scope()).toBe('Typing also edits Chorus 2'));
		let typed = '';
		for (const key of ' tonight') {
			await userEvent.keyboard(key);
			typed += key;
			expect(lines(1)[1], typed).toBe(`${LINE}${typed}`);
			expect(lines(2)[1], typed).toBe(`${LINE}${typed}`);
			expect(lines(3)[1], typed).toBe(`${LINE}${AD_LIB}`);
			await waitFor(() => expect(scope(), typed).toBe('Typing also edits Chorus 2'));
		}
		expect(localWords()).toEqual([AD_LIB]);
	});

	it('keeps typing at the ad-lib’s own edges local to the chorus that holds it', async () => {
		const { handle, lines, select, localWords } = await withLocalAdLib();
		const from = SAME.indexOf(LINE);
		await select(from, from + LINE.length);
		for (const key of 'Take') await userEvent.keyboard(key);
		const line = () => lines(3)[1]!;
		const text = handle.getSnapshot().text;
		const lineStart = text.indexOf('Take', text.indexOf('[Chorus 3]'));
		expect(line()).toBe(`Take${AD_LIB}`);
		// Before the ad-lib, where the run's words landed from the first chorus.
		await select(lineStart + 'Take'.length);
		await userEvent.keyboard('n');
		expect(line()).toBe(`Taken${AD_LIB}`);
		// After it, at the end of the line.
		await select(lineStart + line().length);
		await userEvent.keyboard('!');
		expect(line()).toBe(`Taken${AD_LIB}!`);
		expect(lines(1)[1]).toBe('Take');
		expect(lines(2)[1]).toBe('Take');
		expect(localWords()).toEqual([`n${AD_LIB}!`]);
	});

	it('rewrites the last shared word from the chorus that holds the ad-lib, key by key', async () => {
		const { handle, lines, scope, select, localWords } = await withLocalAdLib();
		const word = handle.getSnapshot().text.lastIndexOf('afterglow');
		await select(word, word + 'afterglow'.length);
		await waitFor(() => expect(scope(3)).toBe('Also edits Chorus 1 and Chorus 2'));
		let typed = '';
		for (const key of 'dawn') {
			await userEvent.keyboard(key);
			typed += key;
			// The caret now stands where the ad-lib begins. Each key still reaches the
			// copies the first one reached, and the readout says so before it is pressed.
			const line = `Carry me home through the ${typed}`;
			expect(lines(1)[1], typed).toBe(line);
			expect(lines(2)[1], typed).toBe(line);
			expect(lines(3)[1], typed).toBe(`${line}${AD_LIB}`);
			expect(localWords(), typed).toEqual([AD_LIB]);
			await waitFor(() => expect(scope(3), typed).toBe(OTHER_COPIES));
		}
	});

	it('retypes in every copy a word Backspace removed from the chorus that holds the ad-lib', async () => {
		const { handle, lines, scope, select, localWords } = await withLocalAdLib();
		await select(handle.getSnapshot().text.lastIndexOf('afterglow') + 'afterglow'.length);
		// A newly placed caret at the ad-lib's edge types into the ad-lib.
		await waitFor(() => expect(scope(3)).toBe('Typing only in this section'));
		const together = (label: string) => {
			expect(lines(2)[1], label).toBe(lines(1)[1]);
			expect(lines(3)[1], label).toBe(`${lines(1)[1]}${AD_LIB}`);
			expect(localWords(), label).toEqual([AD_LIB]);
		};
		for (let press = 1; press <= 'afterglow'.length; press++) {
			await userEvent.keyboard('{Backspace}');
			together(`Backspace ${press}`);
			expect(lines(1)[1]).toBe(LINE.slice(0, -press));
		}
		// The position the three copies emptied together takes the retype in all three.
		await waitFor(() => expect(scope(3)).toBe(OTHER_COPIES));
		let typed = '';
		for (const key of 'dawn') {
			await userEvent.keyboard(key);
			typed += key;
			together(`retyped ${key}`);
			expect(lines(1)[1], typed).toBe(`Carry me home through the ${typed}`);
		}
	});

	it('undoes and redoes the run with the ad-lib copy, restoring the stored link exactly', async () => {
		const { handle, lines, select, localWords } = await withLocalAdLib();
		const before = { text: handle.getSnapshot().text, links: handle.getSectionLinks?.() };
		const from = SAME.indexOf(LINE);
		await select(from, from + LINE.length);
		for (const key of 'Take me back') await userEvent.keyboard(key);
		const after = { text: handle.getSnapshot().text, links: handle.getSectionLinks?.() };
		expect(lines(3)[1]).toBe(`Take me back${AD_LIB}`);
		let undone = 0;
		while (handle.getSnapshot().text !== before.text && undone < 20) {
			handle.undo();
			undone++;
			// No undo step leaves one copy holding part of what another lost.
			expect(lines(2)[1]).toBe(lines(1)[1]);
			expect(lines(3)[1]).toBe(`${lines(1)[1]}${AD_LIB}`);
			expect(localWords()).toEqual([AD_LIB]);
		}
		// The whole run is one undo step, as it is beside wording found at linking.
		expect(undone).toBe(1);
		expect(handle.getSnapshot().text).toBe(before.text);
		expect(handle.getSectionLinks?.()).toEqual(before.links);
		let redone = 0;
		while (handle.getSnapshot().text !== after.text && redone < 20) {
			handle.redo();
			redone++;
			expect(lines(3)[1]).toBe(`${lines(1)[1]}${AD_LIB}`);
		}
		// Redo walks the same steps back, to the same words and the same stored link.
		expect(redone).toBe(undone);
		expect(handle.getSnapshot().text).toBe(after.text);
		expect(handle.getSectionLinks?.()).toEqual(after.links);
	});

	it('resumes the run in every copy after undo takes back its last words', async () => {
		const { handle, lines, scope, select, localWords } = await withLocalAdLib();
		const from = SAME.indexOf(LINE);
		await select(from, from + LINE.length);
		const together = (label: string) => {
			expect(lines(2)[1], label).toBe(lines(1)[1]);
			expect(lines(3)[1], label).toBe(`${lines(1)[1]}${AD_LIB}`);
			expect(localWords(), label).toEqual([AD_LIB]);
		};
		for (const key of 'Take ') await userEvent.keyboard(key);
		// A pause: the next words are an undo step of their own.
		vi.setSystemTime(Date.now() + 600);
		for (const key of 'me') {
			await userEvent.keyboard(key);
			together(`typed ${key}`);
		}
		handle.undo();
		expect(lines(1)[1]).toBe('Take ');
		together('undo');
		// Undo returned the caret and the run `Take ` left there, ad-lib copy included.
		await waitFor(() => expect(scope()).toBe(EVERY_SHARED_COPY));
		for (const key of 'you back') {
			await userEvent.keyboard(key);
			together(`retyped ${key}`);
		}
		expect(lines(1)[1]).toBe('Take you back');
		expect(lines(3)[1]).toBe(`Take you back${AD_LIB}`);
	});

	it('continues the run in every copy after undo and redo of its last words', async () => {
		const { handle, lines, scope, select, localWords } = await withLocalAdLib();
		const from = SAME.indexOf(LINE);
		await select(from, from + LINE.length);
		for (const key of 'Take ') await userEvent.keyboard(key);
		// A pause: the next words are an undo step of their own.
		vi.setSystemTime(Date.now() + 600);
		for (const key of 'me') await userEvent.keyboard(key);
		handle.undo();
		expect(lines(1)[1]).toBe('Take ');
		handle.redo();
		expect(lines(1)[1]).toBe('Take me');
		expect(lines(3)[1]).toBe(`Take me${AD_LIB}`);
		await waitFor(() => expect(scope()).toBe(EVERY_SHARED_COPY));
		let typed = 'Take me';
		for (const key of ' back') {
			await userEvent.keyboard(key);
			typed += key;
			expect(lines(1)[1], typed).toBe(typed);
			expect(lines(2)[1], typed).toBe(typed);
			expect(lines(3)[1], typed).toBe(`${typed}${AD_LIB}`);
		}
		expect(localWords()).toEqual([AD_LIB]);
	});

	it('puts Enter in the run below the ad-lib and the next line below that', async () => {
		const { lines, select, localWords } = await withLocalAdLib();
		const from = SAME.indexOf(LINE);
		await select(from, from + LINE.length);
		for (const key of 'Take') await userEvent.keyboard(key);
		await userEvent.keyboard('{Enter}');
		expect(lines(3).slice(0, 3)).toEqual(['Hold on to the light', `Take${AD_LIB}`, '']);
		for (const key of 'New line') await userEvent.keyboard(key);
		expect(lines(1)).toEqual(['Hold on to the light', 'Take', 'New line', 'Never let me go']);
		expect(lines(2)).toEqual(lines(1));
		expect(lines(3)).toEqual([
			'Hold on to the light',
			`Take${AD_LIB}`,
			'New line',
			'Never let me go'
		]);
		expect(localWords()).toEqual([AD_LIB]);
	});
});

describe('a typing run beside local words that open the line', () => {
	const HEY = '(Hey) ';

	/** The third chorus gains `(Hey) ` before the shared line, typed there alone. */
	async function withLocalOpening() {
		const editor = await setup(SAME);
		await editor.typeOnlyHere(SAME.lastIndexOf(LINE), HEY);
		expect(editor.lines(3)[1]).toBe(`${HEY}${LINE}`);
		expect(editor.localWords()).toEqual([HEY]);
		return editor;
	}

	it('rewrites the first word, takes it back and retypes it in every copy', async () => {
		const { lines, scope, select, localWords } = await withLocalOpening();
		const from = SAME.indexOf(LINE);
		await select(from, from + 'Carry'.length);
		const together = (label: string) => {
			expect(lines(2)[1], label).toBe(lines(1)[1]);
			expect(lines(3)[1], label).toBe(`${HEY}${lines(1)[1]}`);
			expect(localWords(), label).toEqual([HEY]);
		};
		for (const key of 'Take') {
			await userEvent.keyboard(key);
			together(`typed ${key}`);
		}
		expect(lines(1)[1]).toBe('Take me home through the afterglow');
		for (let press = 1; press <= 'Take'.length; press++) {
			await userEvent.keyboard('{Backspace}');
			together(`Backspace ${press}`);
		}
		// The caret now stands where the local words end in the third chorus.
		await waitFor(() => expect(scope()).toBe(EVERY_SHARED_COPY));
		for (const key of 'Lead') {
			await userEvent.keyboard(key);
			together(`retyped ${key}`);
		}
		expect(lines(3)[1]).toBe(`${HEY}Lead me home through the afterglow`);
	});

	it('gives that copy none of a run that starts as an insertion at the line start', async () => {
		const { lines, scope, select, localWords } = await withLocalOpening();
		await select(SAME.indexOf(LINE));
		await waitFor(() => expect(scope()).toBe('Typing also edits Chorus 2'));
		let typed = '';
		for (const key of 'Oh, ') {
			await userEvent.keyboard(key);
			typed += key;
			expect(lines(1)[1], typed).toBe(`${typed}${LINE}`);
			expect(lines(2)[1], typed).toBe(`${typed}${LINE}`);
			expect(lines(3)[1], typed).toBe(`${HEY}${LINE}`);
		}
		expect(localWords()).toEqual([HEY]);
	});
});

describe('a typing run over a line that holds the chorus’s own words', () => {
	const OWN_LINE = 'Yeah, Oh oh oh';
	/** Three linked choruses; the first opens its last line with a word of its own. */
	const OWN_OPENING = [
		`[Chorus 1]\nla la la\n${OWN_LINE}`,
		'[Chorus 2]\nla la la\nOh oh oh',
		'[Chorus 3]\nla la la\nOh oh oh'
	].join('\n\n');

	it('keeps every key of the rewrite in that chorus after another gained words of its own', async () => {
		const { section, scope, select, typeOnlyHere, localWords } = await setup(OWN_OPENING);
		// Words typed only in the third chorus leave the first two a stored position
		// at their own line ends, where the selection below ends.
		await typeOnlyHere(OWN_OPENING.length, 'Hey ');
		expect(section(3)).toBe('[Chorus 3]\nla la la\nOh oh ohHey ');
		expect(localWords()).toEqual(['Hey ']);
		const line = OWN_OPENING.indexOf(OWN_LINE);
		await select(line, line + OWN_LINE.length);
		await waitFor(() => expect(scope()).toBe('Only this section'));
		let typed = '';
		for (const key of 'New line') {
			await userEvent.keyboard(key);
			typed += key;
			expect(section(1), typed).toBe(`[Chorus 1]\nla la la\n${typed}`);
			expect(section(2), typed).toBe('[Chorus 2]\nla la la\nOh oh oh');
			expect(section(3), typed).toBe('[Chorus 3]\nla la la\nOh oh ohHey ');
			// The readout names no other chorus before any key of the run.
			await waitFor(() => expect(scope(), typed).toBe('Only this section'));
		}
	});

	it('retypes in every chorus what Backspace removed at the stored position', async () => {
		const { section, scope, select, typeOnlyHere } = await setup(OWN_OPENING);
		await typeOnlyHere(OWN_OPENING.length, 'Hey ');
		await select(OWN_OPENING.indexOf(OWN_LINE) + OWN_LINE.length);
		await waitFor(() => expect(scope()).toBe('Typing also edits Chorus 2'));
		for (const left of ['Oh oh o', 'Oh oh ']) {
			await userEvent.keyboard('{Backspace}');
			expect(section(1), left).toBe(`[Chorus 1]\nla la la\nYeah, ${left}`);
			expect(section(2), left).toBe(`[Chorus 2]\nla la la\n${left}`);
			expect(section(3), left).toBe(`[Chorus 3]\nla la la\n${left}Hey `);
		}
		for (const typed of ['a', 'ah']) {
			await userEvent.keyboard(typed.at(-1)!);
			expect(section(1), typed).toBe(`[Chorus 1]\nla la la\nYeah, Oh oh ${typed}`);
			expect(section(2), typed).toBe(`[Chorus 2]\nla la la\nOh oh ${typed}`);
			expect(section(3), typed).toBe(`[Chorus 3]\nla la la\nOh oh ${typed}Hey `);
		}
	});
});
