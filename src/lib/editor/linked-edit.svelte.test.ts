import { waitFor } from '@testing-library/dom';
import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import EditorPane from './EditorPane.svelte';

const LINE = 'Carry me home through the afterglow';

function chorus(number: number, adLib = ''): string {
	return [`[Chorus ${number}]`, 'Hold on to the light', `${LINE}${adLib}`, 'Never let me go'].join(
		'\n'
	);
}

const VERSE = '[Verse]\nSomething else entirely';
/** Three identical linked choruses around a verse nothing is linked to. */
const SONG = [chorus(1), VERSE, chorus(2), chorus(3)].join('\n\n');
/** The third chorus trails one line with an ad-lib of its own. */
const VARIED = [chorus(1), VERSE, chorus(2), chorus(3, ' (Oh-oh)')].join('\n\n');

/** The first two choruses share a word the third sings differently. */
const PARTIAL = [chorus(1), VERSE, chorus(2), chorus(3).replace('let me go', 'let you go')].join(
	'\n\n'
);
/** Choruses long enough that a caret deep in one has scrolled its header away. */
const TALL = [1, 2, 3]
	.map((number) =>
		[
			`[Chorus ${number}]`,
			...Array.from({ length: 16 }, (_, line) => `Chorus line ${line + 1}`)
		].join('\n')
	)
	.join(`\n\n${VERSE}\n\n`);

const KEEP_ONLY_HERE = '{Control>}{Alt>}h{/Alt}{/Control}';
const UNDO = '{Control>}z{/Control}';
const REDO = '{Control>}y{/Control}';

async function setup(song = SONG) {
	let handle: EditorHandle | undefined;
	const onAnnouncement = vi.fn<(message: string) => void>();
	const onSectionLinksChanged = vi.fn();
	const view = await render(EditorPane, {
		props: {
			initialText: song,
			context: {
				language: 'en',
				languagePack: englishLanguagePack,
				performers: [],
				ruleSetVersion: 'linked-edit-test'
			},
			callbacks: {
				onSnapshot: vi.fn(),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement,
				onSectionLinksChanged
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
	// A long song draws only the headers in view; the link itself is the fact.
	await waitFor(() => {
		expect(editor.getSectionLinks?.()).toHaveLength(1);
		expect(view.container.querySelector('.ll-section-link-marker')).toBeTruthy();
	});
	const text = () => editor.getSnapshot().text;
	/** One chorus exactly as the document holds it. */
	const section = (number: number): string => {
		const from = text().indexOf(`[Chorus ${number}]`);
		const next = text().indexOf('\n\n[', from);
		return text().slice(from, next < 0 ? text().length : next);
	};
	const select = async (from: number, to = from) => {
		editor.focus();
		editor.setSelection({ anchor: from, head: to });
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
	};
	/** The end of the first chorus's middle line. */
	const lineEnd = () => text().indexOf(LINE) + LINE.length;
	/** A plain-text paste at the selection, as the clipboard delivers one. */
	const paste = (pasted: string) => {
		const transfer = new DataTransfer();
		transfer.setData('text/plain', pasted);
		view.container
			.querySelector('.cm-content')!
			.dispatchEvent(
				new ClipboardEvent('paste', { clipboardData: transfer, cancelable: true, bubbles: true })
			);
	};
	const type = async (keys: string) => {
		for (const key of keys) await userEvent.keyboard(key === '{' ? '{{' : key);
	};
	/** The receipt that is on screen, wherever it is seated. */
	const receipt = () =>
		[...view.container.querySelectorAll<HTMLElement>('.ll-linked-receipt')].find(
			(element) => element.checkVisibility({ visibilityProperty: true }) && element.textContent
		);
	const marked = () =>
		[...view.container.querySelectorAll('.cm-lineNumbers .ll-linked-change')].map((cell) =>
			Number(cell.textContent)
		);
	const lineOf = (needle: string, from = 0) =>
		text().slice(0, text().indexOf(needle, from)).split('\n').length;
	const dom = view.container.querySelector<HTMLElement>('.cm-editor')!;
	const scroller = view.container.querySelector<HTMLElement>('.cm-scroller')!;
	/** The bar over the lyrics, while it is showing. */
	const dock = () => {
		const bar = view.container.querySelector<HTMLElement>('.ll-link-dock');
		return bar && !bar.hidden ? bar : undefined;
	};
	/** The lyric line that holds this text, as drawn. */
	const lineElement = (needle: string) =>
		[...view.container.querySelectorAll<HTMLElement>('.cm-line')].find((line) =>
			line.textContent.includes(needle)
		);
	return {
		dom,
		scroller,
		dock,
		lineElement,
		view,
		editor,
		text,
		section,
		select,
		lineEnd,
		type,
		paste,
		receipt,
		marked,
		lineOf,
		onAnnouncement,
		onSectionLinksChanged
	};
}

describe('the receipt for a linked edit', () => {
	it('names the copies an ad-lib reached, once for the whole run', async () => {
		const { select, lineEnd, type, receipt, section, onAnnouncement } = await setup();
		await select(lineEnd());
		await type(' (Yeah)');

		for (const number of [1, 2, 3]) expect(section(number)).toContain(`${LINE} (Yeah)`);
		await waitFor(() =>
			expect(receipt()?.querySelector('.ll-linked-receipt__text')?.textContent).toBe(
				'Also changed Chorus 2 and Chorus 3'
			)
		);
		// Seven keys, one sentence.
		expect(
			onAnnouncement.mock.calls.filter(([message]) => message.startsWith('Also changed'))
		).toHaveLength(1);
		// It is drawn over the lyrics and never becomes the focused element.
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
		expect(receipt()!.querySelectorAll('button:not([tabindex="-1"])')).toHaveLength(0);
	});

	it('takes the ad-lib back out of the other choruses with one chord, and keeps it here', async () => {
		const { select, lineEnd, type, receipt, section, text, editor, onSectionLinksChanged } =
			await setup();
		const before = section(2);
		await select(lineEnd());
		await type(' (Yeah)');
		await waitFor(() => expect(receipt()).toBeTruthy());
		onSectionLinksChanged.mockClear();

		await userEvent.keyboard(KEEP_ONLY_HERE);

		expect(section(1)).toContain(`${LINE} (Yeah)`);
		expect(section(2)).toBe(before);
		expect(section(3)).toBe(before.replace('Chorus 2', 'Chorus 3'));
		expect(text().match(/\(Yeah\)/gu)).toHaveLength(1);
		await waitFor(() =>
			expect(receipt()?.querySelector('.ll-linked-receipt__text')?.textContent).toBe(
				'Kept only in Chorus 1'
			)
		);
		expect(receipt()!.querySelector('.ll-linked-receipt__keep')).toBeNull();
		expect(onSectionLinksChanged).toHaveBeenCalled();
		// The words are this copy's own now: stored as local, and typing on stays here.
		const detached = editor.getSectionLinks?.()[0]?.detached ?? [];
		expect(detached).toHaveLength(1);
		await type('!');
		expect(section(1)).toContain(`${LINE} (Yeah)!`);
		expect(section(2)).toBe(before);
		// A shared word elsewhere in the chorus still reaches every copy.
		await select(text().indexOf('Never let me go') + 'Never'.length);
		await type('s');
		for (const number of [1, 2, 3]) expect(section(number)).toContain('Nevers let me go');
	});

	it('follows undo and redo, and Keep only here is one undo step', async () => {
		const { select, lineEnd, type, receipt, text } = await setup();
		const original = text();
		await select(lineEnd());
		await type(' (Yeah)');
		await waitFor(() => expect(receipt()).toBeTruthy());
		const mirrored = text();

		await userEvent.keyboard(KEEP_ONLY_HERE);
		const kept = text();
		expect(kept.match(/\(Yeah\)/gu)).toHaveLength(1);

		await userEvent.keyboard(UNDO);
		expect(text()).toBe(mirrored);
		await waitFor(() =>
			expect(receipt()?.querySelector('.ll-linked-receipt__text')?.textContent).toBe(
				'Also changed Chorus 2 and Chorus 3'
			)
		);
		await userEvent.keyboard(UNDO);
		expect(text()).toBe(original);
		await waitFor(() => expect(receipt()).toBeUndefined());
		await userEvent.keyboard(REDO);
		expect(text()).toBe(mirrored);
		await waitFor(() => expect(receipt()).toBeTruthy());
		await userEvent.keyboard(REDO);
		expect(text()).toBe(kept);
		await waitFor(() =>
			expect(receipt()?.querySelector('.ll-linked-receipt__text')?.textContent).toBe(
				'Kept only in Chorus 1'
			)
		);
	});

	it('says its sentence again for a second run that reaches the same copies', async () => {
		const { select, lineEnd, type, text, section, onAnnouncement } = await setup();
		const said = () =>
			onAnnouncement.mock.calls.filter(([message]) => message.startsWith('Also changed'));
		await select(lineEnd());
		await type(' oh');
		await waitFor(() => expect(said()).toHaveLength(1));

		// The caret goes to another word of the chorus: what is typed there is a run of its own.
		await select(text().indexOf('Carry') + 'Carry'.length);
		await type('s');
		for (const number of [1, 2, 3]) expect(section(number)).toContain('Carrys me home');
		await waitFor(() => expect(said()).toHaveLength(2));
		// Still once per run, however many keys it has.
		await type('s');
		for (const number of [1, 2, 3]) expect(section(number)).toContain('Carryss me home');
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		expect(said()).toHaveLength(2);
	});

	it('stays through caret moves and leaves on the next edit outside the run', async () => {
		const { select, lineEnd, type, receipt, text } = await setup();
		await select(lineEnd());
		await type('s');
		await waitFor(() => expect(receipt()).toBeTruthy());

		await select(text().indexOf('Something'));
		expect(receipt()).toBeTruthy();
		await type('x');
		await waitFor(() => expect(receipt()).toBeUndefined());
	});

	it('names only the copies a deletion reached', async () => {
		const { select, receipt, text, section } = await setup(VARIED);
		// The whole middle line, break included: the third chorus words it differently.
		const from = text().indexOf(LINE);
		await select(from, from + LINE.length + 1);
		await userEvent.keyboard('{Backspace}');

		expect(section(1)).not.toContain(LINE);
		expect(section(2)).not.toContain(LINE);
		expect(section(3)).toContain(`${LINE} (Oh-oh)`);
		await waitFor(() =>
			expect(receipt()?.querySelector('.ll-linked-receipt__text')?.textContent).toBe(
				'Also changed Chorus 2'
			)
		);
		await userEvent.keyboard(KEEP_ONLY_HERE);
		expect(section(1)).not.toContain(LINE);
		expect(section(2)).toContain(LINE);
	});

	it('covers a paste, and counts a typed and deleted letter as no change', async () => {
		const { select, lineEnd, type, paste, receipt, section } = await setup();
		await select(lineEnd());
		paste(' (Hey)');
		for (const number of [1, 2, 3]) expect(section(number)).toContain(`${LINE} (Hey)`);
		await waitFor(() => expect(receipt()).toBeTruthy());

		await select(lineEnd() - ' (Hey)'.length);
		await type('s');
		await waitFor(() => expect(receipt()).toBeTruthy());
		await userEvent.keyboard('{Backspace}');
		await waitFor(() => expect(receipt()).toBeUndefined());
	});

	it('refuses out loud when there is nothing to keep', async () => {
		const { select, text, type, onAnnouncement } = await setup();
		await select(text().indexOf('Something'));
		await type('x');
		await userEvent.keyboard(KEEP_ONLY_HERE);
		expect(onAnnouncement).toHaveBeenCalledWith(
			'The last edit changed no other section, so there is nothing to keep here.'
		);
	});
});

describe('marks on the lines a linked edit changed', () => {
	it('dots the changed line in each other copy until the lyrics are handed off', async () => {
		const { select, lineEnd, type, marked, lineOf, text, editor } = await setup();
		await select(lineEnd());
		await type(' (Yeah)');

		const second = lineOf(LINE, text().indexOf('[Chorus 2]'));
		const third = lineOf(LINE, text().indexOf('[Chorus 3]'));
		await waitFor(() => expect(marked()).toEqual([second, third]));

		// A later edit elsewhere ends the receipt and leaves the marks.
		await select(text().indexOf('Something'));
		await type('x');
		expect(marked()).toEqual([second, third]);

		editor.settleLinkedEdits?.();
		await waitFor(() => expect(marked()).toEqual([]));
	});

	it('takes its marks back with Keep only here and with undo', async () => {
		const { select, lineEnd, type, marked, receipt } = await setup();
		await select(lineEnd());
		await type('s');
		await waitFor(() => expect(marked()).toHaveLength(2));
		await userEvent.keyboard(KEEP_ONLY_HERE);
		await waitFor(() => expect(marked()).toEqual([]));
		await userEvent.keyboard(UNDO);
		await waitFor(() => expect(marked()).toHaveLength(2));
		await userEvent.keyboard(UNDO);
		await waitFor(() => expect(marked()).toEqual([]));
		expect(receipt()).toBeUndefined();
	});
});

describe('the scope where the caret is', () => {
	it('pins the section and its scope over the lyrics once the header is out of view', async () => {
		const { dom, scroller, dock, select, text } = await setup(TALL);
		dom.style.height = '260px';
		scroller.style.overflow = 'auto';
		await waitFor(() => expect(scroller.clientHeight).toBeLessThanOrEqual(260));
		const content = dom.querySelector<HTMLElement>('.cm-content')!;

		// Near its header, the header's own label states the scope.
		await select(text().indexOf('Chorus line 1') + 3);
		await waitFor(() =>
			expect(dom.querySelector('.ll-section-link-status .ll-link-scope-label')?.textContent).toBe(
				'Also edits Chorus 2 and Chorus 3'
			)
		);
		expect(dock()).toBeUndefined();
		const laidOut = { height: content.offsetHeight, scroll: scroller.scrollHeight };

		// Deep in the second chorus its header is far above the window.
		const deep = text().indexOf('Chorus line 14', text().indexOf('[Chorus 2]')) + 3;
		await select(deep);
		const line = () =>
			[...dom.querySelectorAll<HTMLElement>('.cm-line')].find((element) =>
				element.classList.contains('cm-activeLine')
			);
		scroller.scrollTop = scroller.scrollHeight * (deep / text().length) - 100;
		await waitFor(() => expect(dock()).toBeTruthy());
		await waitFor(() =>
			expect(dock()!.querySelector('.ll-link-dock__name')?.textContent).toBe('Chorus 2')
		);
		expect(dock()!.querySelector('.ll-link-dock__scope .ll-link-scope-label')?.textContent).toBe(
			'Also edits Chorus 1 and Chorus 3'
		);
		// It is laid over the lyrics. Nothing in them is taller or lower for it.
		expect({ height: content.offsetHeight, scroll: scroller.scrollHeight }).toEqual(laidOut);
		// And never over the line holding the caret.
		const bar = dock()!.getBoundingClientRect();
		const caretLine = line()?.getBoundingClientRect();
		if (caretLine) expect(caretLine.bottom <= bar.top || caretLine.top >= bar.bottom).toBe(true);

		// An unlinked section has no scope to pin.
		await select(text().indexOf('Something'));
		await waitFor(() => expect(dock()).toBeUndefined());
	});

	it('underlines what the section under the caret shares, dashed where only some copies share it', async () => {
		const { view, select, text, editor } = await setup(PARTIAL);
		const shared = () => [...view.container.querySelectorAll<HTMLElement>('.ll-link-shared')];
		const sectionOf = (mark: HTMLElement) => {
			let line = mark.closest('.cm-line');
			while (line && !/^\[.*\]/u.test(line.textContent)) line = line.previousElementSibling;
			return line?.textContent.match(/^\[[^\]]*\]/u)?.[0];
		};

		await select(text().indexOf('Never let me go') + 2);
		await waitFor(() => expect(shared().length).toBeGreaterThan(0));
		// Only the section holding the caret is marked.
		expect(new Set(shared().map(sectionOf))).toEqual(new Set(['[Chorus 1]']));
		const some = shared().filter((mark) => mark.classList.contains('ll-link-shared--some'));
		const every = shared().filter((mark) => !mark.classList.contains('ll-link-shared--some'));
		// `me` is sung in the first two choruses and not in the third.
		expect(some.map((mark) => mark.textContent).join('')).toContain('me');
		expect(every.map((mark) => mark.textContent).join('|')).toContain(LINE);
		// The two read apart without their colour, and neither adds a character.
		expect(getComputedStyle(every[0]!).textDecorationStyle).toBe('solid');
		expect(getComputedStyle(some[0]!).textDecorationStyle).toBe('dashed');
		for (const mark of shared()) {
			expect(getComputedStyle(mark, '::before').content).toBe('none');
			expect(getComputedStyle(mark, '::after').content).toBe('none');
			expect(text()).toContain(mark.textContent);
		}
		// The third chorus's own word keeps the dotted line every linked section draws.
		const local = [...view.container.querySelectorAll<HTMLElement>('.ll-link-divergent')];
		expect(local.map((mark) => mark.textContent).join('')).toContain('you');
		expect(getComputedStyle(local[0]!).textDecorationStyle).toBe('dotted');

		// Nothing is shared from a section that is in no link, or from one edited alone.
		await select(text().indexOf('Something'));
		await waitFor(() => expect(shared()).toHaveLength(0));
		await select(text().indexOf('Never let me go') + 2);
		await waitFor(() => expect(shared().length).toBeGreaterThan(0));
		editor.typeOnlyHere?.(text().indexOf('[Chorus 1]'));
		await waitFor(() => expect(shared()).toHaveLength(0));
	});
});

describe('where the receipt sits', () => {
	it('sits beside the edited line with what fits, and stays with that line', async () => {
		await page.viewport(1440, 900);
		try {
			const { view, dock, select, lineEnd, type, text, lineElement } = await setup();
			view.container.style.width = '1300px';
			await select(lineEnd());
			await type('s');
			const seated = () =>
				view.container.querySelector<HTMLElement>(
					'.ll-linked-receipt--inline.ll-linked-receipt--seated'
				);
			await waitFor(() => expect(seated()).toBeTruthy());
			const visible = (selector: string) =>
				[...seated()!.querySelectorAll<HTMLElement>(selector)].filter((element) =>
					element.checkVisibility()
				);
			// With room, all of it: the sentence, a jump per copy, the key, Undo.
			expect(visible('.ll-linked-receipt__line').map((jump) => jump.textContent)).toHaveLength(2);
			expect(visible('.ll-linked-receipt__keep kbd')).toHaveLength(1);
			const besideLine = () => {
				const line = lineElement(`${LINE}s`)!.getBoundingClientRect();
				const box = seated()!.getBoundingClientRect();
				// On the line's own row, and clear of its words.
				expect(box.top).toBeGreaterThanOrEqual(line.top - 4);
				expect(box.bottom).toBeLessThanOrEqual(line.bottom + 4);
				const words = document.createRange();
				words.selectNodeContents(lineElement(`${LINE}s`)!);
				expect(box.left).toBeGreaterThan(words.getBoundingClientRect().right);
			};
			besideLine();
			expect(dock()).toBeUndefined();

			// The caret moves on; the receipt stays where the edit was made.
			await select(text().indexOf('Something'));
			await waitFor(() => expect(seated()).toBeTruthy());
			besideLine();

			// With less room it gives up its jumps before it gives up its place.
			view.container.style.width = '900px';
			await waitFor(() => expect(visible('.ll-linked-receipt__line')).toHaveLength(0));
			expect(seated()!.querySelector('.ll-linked-receipt__keep')?.textContent).toContain(
				'Keep only here'
			);
			besideLine();

			// With none, the bar on the editor's edge holds it whole.
			view.container.style.width = '420px';
			await waitFor(() => expect(dock()?.classList.contains('ll-link-dock--receipt')).toBe(true));
			expect(seated()).toBeNull();
			expect(dock()!.querySelector('.ll-linked-receipt__text')?.textContent).toBe(
				'Also changed Chorus 2 and Chorus 3'
			);
		} finally {
			await page.viewport(800, 600);
		}
	});

	it('jumps to a changed line without moving the caret', async () => {
		const { select, lineEnd, type, receipt, editor } = await setup();
		const at = lineEnd();
		await select(at);
		await type('s');
		await waitFor(() => expect(receipt()).toBeTruthy());
		const jump = receipt()!.querySelector<HTMLButtonElement>('.ll-linked-receipt__line')!;
		expect(jump.getAttribute('aria-label')).toMatch(/^Show changed line \d+ in Chorus 2$/u);
		jump.click();
		expect(editor.getSnapshot().selection.head).toBe(at + 1);
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
	});
});
