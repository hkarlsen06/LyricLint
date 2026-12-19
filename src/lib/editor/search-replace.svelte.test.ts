import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import type { LyricEditorCallbacks } from './contracts.js';
import EditorPane from './EditorPane.svelte';

function callbacks(overrides: Partial<LyricEditorCallbacks> = {}): LyricEditorCallbacks {
	return {
		onSnapshot: vi.fn(),
		onAssignRequest: vi.fn(),
		onSectionHeaderRequest: vi.fn(),
		onDiagnosticActivate: vi.fn(),
		onDiagnosticHighlight: vi.fn(),
		onAnnouncement: vi.fn(),
		onPerformerRenamed: vi.fn(),
		...overrides
	};
}

async function mount(
	overrides: Partial<LyricEditorCallbacks> = {},
	text = 'Echo one\nEcho two\nEcho three'
): Promise<EditorHandle> {
	let handle: EditorHandle | undefined;
	await render(EditorPane, {
		props: {
			initialText: text,
			context: { language: 'en', performers: [], ruleSetVersion: 'test' },
			callbacks: callbacks(overrides),
			onready: (readyHandle: EditorHandle) => {
				handle = readyHandle;
			}
		}
	});
	await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
	await vi.waitFor(() => expect(handle).toBeDefined());
	if (!handle) throw new Error('Editor did not expose its handle.');
	return handle;
}

/** The shortcut is bound to the window, so it opens the bar from outside the editor too. */
function openFind(): void {
	const outsideEditor = document.createElement('button');
	document.body.append(outsideEditor);
	outsideEditor.focus();
	try {
		const mac = /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
		const shortcut = new KeyboardEvent('keydown', {
			key: 'f',
			bubbles: true,
			cancelable: true,
			metaKey: mac,
			ctrlKey: !mac
		});
		outsideEditor.dispatchEvent(shortcut);
		expect(shortcut.defaultPrevented).toBe(true);
	} finally {
		outsideEditor.remove();
	}
}

describe('find and replace', () => {
	it('finds every match and replaces one chosen instance or all remaining instances', async () => {
		const handle = await mount();
		openFind();

		const find = page.getByRole('textbox', { name: 'Find' });
		await expect.element(find).toBeVisible();
		await find.fill('echo');
		await expect.poll(() => document.querySelectorAll('.cm-searchMatch').length).toBe(3);
		await expect.poll(() => document.querySelector('.ll-find__status')?.textContent).toBe('1 of 3');

		// A lower-case query matches either case; a capital in it means the user meant one.
		await find.fill('Echo one');
		await expect.poll(() => document.querySelectorAll('.cm-searchMatch').length).toBe(1);
		await find.fill('echo');

		// The current match previews its replacement as a diff, and only that one.
		const replace = page.getByRole('textbox', { name: 'Replace with' });
		await expect.element(replace).toBeVisible();
		await replace.fill('Song');
		await expect.poll(() => document.querySelectorAll('.ll-fix-preview-insert').length).toBe(1);
		expect(document.querySelector('.ll-fix-preview-insert')?.textContent).toBe('Song');
		expect(document.querySelector('.ll-find-preview-remove')?.textContent).toBe('Echo');

		await page.getByRole('button', { name: 'Replace', exact: true }).click();
		expect(handle.getSnapshot().text).toBe('Song one\nEcho two\nEcho three');
		await expect.poll(() => document.querySelector('.ll-find__status')?.textContent).toBe('1 of 2');

		await page.getByRole('button', { name: 'Replace all 2' }).click();
		expect(handle.getSnapshot().text).toBe('Song one\nSong two\nSong three');
	});

	// The action tray's magnifier and `Mod-F` are the same command, because the
	// handle runs the bar's own `openFind`: the shortcut was folklore until the tray
	// drew it, and two implementations of one command is how they come to disagree
	// about which field ends up focused.
	//
	// It toggles, because the tray glyph is a pressed-state button sitting directly
	// over the row's own way out: the bar runs under the tray, so a second press on
	// the thing that opened it has to be a way back.
	it('toggles the same panel from the handle as the shortcut opens', async () => {
		const handle = await mount();

		expect(handle.toggleSearch).toBeTypeOf('function');
		handle.toggleSearch!();

		await expect.element(page.getByRole('textbox', { name: 'Find' })).toBeVisible();
		// It focuses the field it opened, which is the whole point of the press.
		expect(document.activeElement?.getAttribute('aria-label')).toBe('Find');

		handle.toggleSearch!();
		expect(page.getByRole('textbox', { name: 'Find' }).query()).toBeNull();
	});

	// Three things open and close this panel and only one is the tray's own press,
	// so the panel reports rather than being asked: a glyph that only knew about
	// its own presses would burn accent over a bar `Escape` had already closed.
	it('reports every open and close to the shell', async () => {
		const openStates: boolean[] = [];
		const handle = await mount({ onSearchOpenChange: (open: boolean) => openStates.push(open) });

		handle.toggleSearch!();
		await expect.element(page.getByRole('textbox', { name: 'Find' })).toBeVisible();
		expect(openStates).toEqual([true]);

		handle.toggleSearch!();
		expect(openStates).toEqual([true, false]);
	});

	// The tray's magnifier is this bar's visible way out (it toggles, it sits over
	// the row's own right end, and it draws accent while the bar is open), so an
	// `✕` here would be a second control for a press the user already has, in the
	// row with least space for one. Re-adding it is the regression this pins.
	it('carries no close button, and still closes on Escape', async () => {
		const handle = await mount();
		handle.toggleSearch!();
		const find = page.getByRole('textbox', { name: 'Find' });
		await expect.element(find).toBeVisible();

		expect(page.getByRole('button', { name: 'Close find' }).elements()).toHaveLength(0);
		expect(document.querySelector('.ll-find__close')).toBeNull();

		await find.fill('echo');
		await userEvent.keyboard('{Escape}');
		await expect.poll(() => document.querySelectorAll('.ll-find').length).toBe(0);
	});

	it('offers only what it can carry out', async () => {
		await mount();
		openFind();
		const find = page.getByRole('textbox', { name: 'Find' });
		await expect.element(find).toBeVisible();

		// Nothing to step through, nothing to replace, and no count worth stating.
		expect(document.querySelector('.ll-find__status')?.textContent).toBe('');
		expect(page.getByRole('button', { name: 'Replace', exact: true }).elements()).toHaveLength(0);

		await find.fill('nothing here');
		await expect
			.poll(() => document.querySelector('.ll-find__status')?.textContent)
			.toBe('No matches');
		expect(page.getByRole('button', { name: 'Next match' }).elements()).toHaveLength(0);

		// One match is one press: no step controls, and no `Replace all 1`.
		await find.fill('Echo one');
		await expect.poll(() => document.querySelector('.ll-find__status')?.textContent).toBe('1 of 1');
		expect(page.getByRole('button', { name: 'Next match' }).elements()).toHaveLength(0);
		// The commands arrive with the diff that explains them, so an empty
		// replacement offers nothing, and one match is one press, never `all 1`.
		expect(page.getByRole('button', { name: 'Replace', exact: true }).elements()).toHaveLength(0);
		await page.getByRole('textbox', { name: 'Replace with' }).fill('Song');
		await expect
			.poll(() => page.getByRole('button', { name: 'Replace', exact: true }).elements().length)
			.toBe(1);
		expect(page.getByRole('button', { name: 'Replace all 1' }).elements()).toHaveLength(0);
	});

	// `Replace` is not drawn beside an empty replacement, and Enter in the field
	// used to run it all the same: the current match was deleted.
	it('changes nothing for Enter in an empty Replace with field', async () => {
		const handle = await mount();
		openFind();
		await page.getByRole('textbox', { name: 'Find' }).fill('echo');
		await expect.poll(() => document.querySelector('.ll-find__status')?.textContent).toBe('1 of 3');

		const replace = page.getByRole('textbox', { name: 'Replace with' });
		await replace.click();
		await userEvent.keyboard('{Enter}');
		expect(handle.getSnapshot().text).toBe('Echo one\nEcho two\nEcho three');
		expect(document.querySelector('.ll-find__status')?.textContent).toBe('1 of 3');

		// With a replacement to write, Enter is the `Replace` it sits beside.
		await replace.fill('Song');
		await userEvent.keyboard('{Enter}');
		expect(handle.getSnapshot().text).toBe('Song one\nEcho two\nEcho three');
	});

	// `Replace all` hides itself once nothing matches, and a hidden control drops
	// its focus onto the page, where Escape no longer closes the bar.
	it('hands focus to Find when a replace command removes itself', async () => {
		const handle = await mount();
		openFind();
		await page.getByRole('textbox', { name: 'Find' }).fill('echo');
		await page.getByRole('textbox', { name: 'Replace with' }).fill('Song');

		const every = page.getByRole('button', { name: 'Replace all 3' });
		await expect.element(every).toBeVisible();
		(every.element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');

		expect(handle.getSnapshot().text).toBe('Song one\nSong two\nSong three');
		await expect.element(page.getByRole('textbox', { name: 'Find' })).toHaveFocus();
		await userEvent.keyboard('{Escape}');
		expect(page.getByRole('textbox', { name: 'Find' }).query()).toBeNull();
	});

	// The count and the diff describe the current match, which follows the caret
	// and not the scroll position, so in a long song it can sit screens away.
	it('reveals the current match, and replaces it only once it is in view', async () => {
		const lines = Array.from({ length: 120 }, (_, index) => `Line ${index + 1}`);
		lines[1] = 'Echo early';
		lines[99] = 'Echo late';
		const text = lines.join('\n');
		const handle = await mount({}, text);
		const editor = document.querySelector<HTMLElement>('[data-testid="lyric-editor"]');
		const scroller = editor?.querySelector<HTMLElement>('.cm-scroller');
		if (!editor || !scroller) throw new Error('Editor host was not mounted.');
		editor.style.height = '400px';
		const frames = () =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			);
		const previewInView = (): boolean => {
			const mark = editor.querySelector('.ll-find-preview-remove');
			if (!mark) return false;
			const port = scroller.getBoundingClientRect();
			const box = mark.getBoundingClientRect();
			return box.top >= port.top && box.bottom <= port.bottom;
		};
		await frames();

		// The caret rests on the last line, so the current match wraps to line 2.
		handle.setSelection({ anchor: text.length, head: text.length });
		scroller.scrollTop = scroller.scrollHeight;
		await frames();
		expect(scroller.scrollTop).toBeGreaterThan(1000);

		openFind();
		await page.getByRole('textbox', { name: 'Find' }).fill('echo');
		await page.getByRole('textbox', { name: 'Replace with' }).fill('Song');
		await expect.poll(previewInView).toBe(true);
		expect(document.querySelector('.ll-find-preview-remove')?.textContent).toBe('Echo');
		// Revealing is a scroll, never a selection.
		expect(handle.getSnapshot().selection).toMatchObject({
			anchor: text.length,
			head: text.length
		});

		// Scrolled away again, `Replace` shows the match first and changes nothing.
		scroller.scrollTop = scroller.scrollHeight;
		await frames();
		expect(previewInView()).toBe(false);
		await page.getByRole('button', { name: 'Replace', exact: true }).click();
		expect(handle.getSnapshot().text).toBe(text);
		await expect.poll(previewInView).toBe(true);

		await page.getByRole('button', { name: 'Replace', exact: true }).click();
		expect(handle.getSnapshot().text).toBe(text.replace('Echo early', 'Song early'));
	});

	const SONG = [
		'Hold me close',
		'Carry me home',
		'The morning comes too soon',
		'HOLD ON, hold on',
		'playing something old for me'
	].join('\n');
	const status = () => document.querySelector('.ll-find__status')?.textContent;
	const washed = () =>
		[...document.querySelectorAll('.cm-searchMatch')].map((match) => match.textContent);

	// A search for a word used to count the same letters inside longer words, and
	// `Replace all` wrote `hoyou`, `coyous` and `soyouthing` with only the number
	// to hint at it.
	it('searches for whole words and says what it left out', async () => {
		const handle = await mount({}, SONG);
		openFind();
		await page.getByRole('textbox', { name: 'Find' }).fill('me');
		await expect.poll(status).toBe('1 of 3');
		// The wash is the count: the three words, and none of the three inside others.
		expect(washed()).toEqual(['me', 'me', 'me']);
		const include = page.getByRole('button', { name: 'Include 3 inside other words' });
		await expect.element(include).toBeVisible();

		await page.getByRole('textbox', { name: 'Replace with' }).fill('you');
		await page.getByRole('button', { name: 'Replace all 3' }).click();
		expect(handle.getSnapshot().text).toBe(
			[
				'Hold you close',
				'Carry you home',
				'The morning comes too soon',
				'HOLD ON, hold on',
				'playing something old for you'
			].join('\n')
		);
		// What was skipped is still on offer, and nothing else is.
		await expect.poll(status).toBe('No matches');
		await expect.element(include).toBeVisible();

		// One undo restores the whole batch.
		handle.undo();
		expect(handle.getSnapshot().text).toBe(SONG);
	});

	it('counts the matches inside other words in when asked, and out again', async () => {
		const handle = await mount({}, SONG);
		openFind();
		await page.getByRole('textbox', { name: 'Find' }).fill('me');
		await page.getByRole('textbox', { name: 'Replace with' }).fill('you');
		await expect.element(page.getByRole('button', { name: 'Replace all 3' })).toBeVisible();

		await page.getByRole('button', { name: 'Include 3 inside other words' }).click();
		await expect.poll(status).toBe('1 of 6');
		expect(washed()).toHaveLength(6);
		await expect.element(page.getByRole('button', { name: 'Replace all 6' })).toBeVisible();

		// The same command is the way back, and the count follows it.
		await page.getByRole('button', { name: 'Leave out 3 inside other words' }).click();
		await expect.poll(status).toBe('1 of 3');
		expect(washed()).toHaveLength(3);

		// Counted in, `Replace all` changes exactly what the wash covered.
		await page.getByRole('button', { name: 'Include 3 inside other words' }).click();
		await page.getByRole('button', { name: 'Replace all 6' }).click();
		expect(handle.getSnapshot().text).toBe(
			[
				'Hold you close',
				'Carry you hoyou',
				'The morning coyous too soon',
				'HOLD ON, hold on',
				'playing soyouthing old for you'
			].join('\n')
		);
	});

	it('goes back to whole words for a new search', async () => {
		await mount({}, SONG);
		openFind();
		const find = page.getByRole('textbox', { name: 'Find' });
		await find.fill('me');
		await page.getByRole('button', { name: 'Include 3 inside other words' }).click();
		await expect.poll(status).toBe('1 of 6');

		await find.fill('old');
		// `Hold`, `HOLD` and `hold` hold the letters; only the last line has the word.
		await expect.poll(status).toBe('1 of 1');
		await expect
			.element(page.getByRole('button', { name: 'Include 3 inside other words' }))
			.toBeVisible();
		// A search that names its own edge leaves nothing out, so nothing is offered.
		await find.fill('me ');
		await expect.poll(status).toBe('1 of 2');
		expect(page.getByRole('button', { name: /inside other words/u }).elements()).toHaveLength(0);
	});

	// Every line that began `Hold` used to begin lower-case `wait` afterwards.
	it("writes each replacement in its match's capitals, and previews it that way", async () => {
		const handle = await mount({}, ['Hold me close', 'HOLD ON, HOLD TIGHT', 'hold on'].join('\n'));
		openFind();
		await page.getByRole('textbox', { name: 'Find' }).fill('hold');
		await expect.poll(status).toBe('1 of 4');
		await page.getByRole('textbox', { name: 'Replace with' }).fill('wait');
		// The diff shows what the press will write, capital included.
		await expect
			.poll(() => document.querySelector('.ll-fix-preview-insert')?.textContent)
			.toBe('Wait');

		await page.getByRole('button', { name: 'Replace', exact: true }).click();
		expect(handle.getSnapshot().text.split('\n')[0]).toBe('Wait me close');
		await expect
			.poll(() => document.querySelector('.ll-fix-preview-insert')?.textContent)
			.toBe('WAIT');

		await page.getByRole('button', { name: 'Replace all 3' }).click();
		expect(handle.getSnapshot().text).toBe('Wait me close\nWAIT ON, WAIT TIGHT\nwait on');
	});

	// `OKAY` in a line that was not shouted, and `Los angeles` for a city.
	it('reads capitals as a shout only in a shouted line, and carries one for each word', async () => {
		const handle = await mount(
			{},
			["It's gonna be OK", 'OK, OK', 'From New York to new york'].join('\n')
		);
		openFind();
		const find = page.getByRole('textbox', { name: 'Find' });
		const replace = page.getByRole('textbox', { name: 'Replace with' });
		await find.fill('ok');
		await expect.poll(status).toBe('1 of 3');
		await replace.fill('okay');
		await expect
			.poll(() => document.querySelector('.ll-fix-preview-insert')?.textContent)
			.toBe('okay');
		await page.getByRole('button', { name: 'Replace all 3' }).click();
		expect(handle.getSnapshot().text.split('\n').slice(0, 2)).toEqual([
			"It's gonna be okay",
			'Okay, okay'
		]);

		await find.fill('new york');
		await expect.poll(status).toBe('1 of 2');
		await replace.fill('los angeles');
		await page.getByRole('button', { name: 'Replace all 2' }).click();
		expect(handle.getSnapshot().text.split('\n')[2]).toBe('From Los Angeles to los angeles');
	});

	it('writes the replacement as typed when the search has a capital', async () => {
		const handle = await mount({}, SONG);
		openFind();
		await page.getByRole('textbox', { name: 'Find' }).fill('Hold');
		await expect.poll(status).toBe('1 of 1');
		await page.getByRole('textbox', { name: 'Replace with' }).fill('wait');
		await page.getByRole('button', { name: 'Replace', exact: true }).click();
		expect(handle.getSnapshot().text.split('\n')[0]).toBe('wait me close');
	});

	// Escape leaves the match selected, so the next `Mod-f` used to search for
	// that match as written, capital and all, and drop the typed replacement.
	it('reopens on the search and replacement it was closed with', async () => {
		await mount({}, SONG);
		openFind();
		const find = page.getByRole('textbox', { name: 'Find' });
		await find.fill('hold');
		await page.getByRole('textbox', { name: 'Replace with' }).fill('wait');
		await page.getByRole('button', { name: 'Next match' }).click();
		(find.element() as HTMLElement).focus();
		await userEvent.keyboard('{Escape}');
		await expect.poll(() => document.querySelectorAll('.ll-find').length).toBe(0);

		openFind();
		await expect.element(page.getByRole('textbox', { name: 'Find' })).toHaveValue('hold');
		await expect.element(page.getByRole('textbox', { name: 'Replace with' })).toHaveValue('wait');
		await expect.poll(status).toBe('1 of 3');
	});

	it('reveals the current match when the matches inside other words are counted in', async () => {
		const lines = Array.from({ length: 120 }, (_, index) => `Line ${index + 1}`);
		lines[1] = 'Come home';
		lines[118] = 'Carry me';
		const text = lines.join('\n');
		const handle = await mount({}, text);
		const editor = document.querySelector<HTMLElement>('[data-testid="lyric-editor"]');
		const scroller = editor?.querySelector<HTMLElement>('.cm-scroller');
		if (!editor || !scroller) throw new Error('Editor host was not mounted.');
		editor.style.height = '400px';
		const frames = () =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			);
		await frames();
		handle.setSelection({ anchor: text.length, head: text.length });
		scroller.scrollTop = scroller.scrollHeight;
		await frames();

		openFind();
		await page.getByRole('textbox', { name: 'Find' }).fill('me');
		await expect.poll(status).toBe('1 of 1');
		expect(scroller.scrollTop).toBeGreaterThan(1000);

		// Counted in, the current match is the one on line 2, screens above.
		await page.getByRole('button', { name: 'Include 2 inside other words' }).click();
		await expect.poll(status).toBe('1 of 3');
		await expect.poll(() => scroller.scrollTop).toBeLessThan(400);
	});

	// The shortcut is bound to the window in the capture phase, so over the audio
	// picker it took a press aimed at a field inside the modal, opened a find bar
	// behind the dialog, and left that field with no Find of its own.
	it('stands down for a press inside a modal', async () => {
		await mount();
		const dialog = document.createElement('dialog');
		const field = document.createElement('input');
		dialog.append(field);
		document.body.append(dialog);
		dialog.showModal();
		field.focus();
		try {
			const mac = /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
			const shortcut = new KeyboardEvent('keydown', {
				key: 'f',
				bubbles: true,
				cancelable: true,
				metaKey: mac,
				ctrlKey: !mac
			});
			field.dispatchEvent(shortcut);

			expect(shortcut.defaultPrevented).toBe(false);
			expect(document.querySelectorAll('.ll-find')).toHaveLength(0);
		} finally {
			dialog.close();
			dialog.remove();
		}
	});
});
