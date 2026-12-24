import { fireEvent, waitFor } from '@testing-library/dom';
import { cdp, page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import type { LyricEditorCallbacks } from './contracts.js';
import EditorPane from './EditorPane.svelte';

const LINE = 'Carry me home through the afterglow';

function chorus(number: number, adLib = ''): string {
	return [`[Chorus ${number}]`, 'Hold on to the light', `${LINE}${adLib}`, 'Never let me go'].join(
		'\n'
	);
}

const VERSE = '[Verse]\nSomething else entirely';
/** Three linked choruses; the third trails one line with an ad-lib of its own. */
const SONG = [chorus(1), VERSE, chorus(2), chorus(3, ' (Oh-oh)')].join('\n\n');

beforeEach(async () => {
	await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
	await page.viewport(390, 664);
});

afterEach(async () => {
	await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
	await cleanup();
	await page.viewport(800, 600);
});

async function setup() {
	let handle: EditorHandle | undefined;
	const onAnnouncement = vi.fn<(message: string) => void>();
	const onSectionLinkRequest = vi.fn<NonNullable<LyricEditorCallbacks['onSectionLinkRequest']>>();
	const view = await render(EditorPane, {
		props: {
			initialText: SONG,
			context: {
				language: 'en',
				languagePack: englishLanguagePack,
				performers: [],
				ruleSetVersion: 'linked-scope-phone-test'
			},
			callbacks: {
				onSnapshot: vi.fn(),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement,
				onSectionLinksChanged: vi.fn(),
				onSectionLinkRequest
			},
			onready: (ready: EditorHandle) => {
				handle = ready;
			}
		}
	});
	await waitFor(() => expect(handle).toBeDefined());
	const editor = handle!;
	const headers = [...SONG.matchAll(/^\[Chorus \d\]/gm)].map((match) => match.index);
	editor.linkSections?.({ headers });
	await waitFor(() =>
		expect(view.container.querySelectorAll('.ll-section-link-marker')).toHaveLength(3)
	);
	// A late font swap changes every line's height, which these tests compare.
	await document.fonts.ready;
	const text = () => editor.getSnapshot().text;
	const select = async (from: number) => {
		editor.focus();
		editor.setSelection({ anchor: from, head: from });
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
	};
	/** The bar under the strip, while it is showing. */
	const bar = () => {
		const dock = view.container.querySelector<HTMLElement>('.ll-link-dock');
		return dock && !dock.hidden ? dock : undefined;
	};
	const chooser = () => view.container.querySelector<HTMLButtonElement>('.ll-link-dock__chooser')!;
	const choice = (name: string) =>
		[...view.container.querySelectorAll<HTMLButtonElement>('.ll-link-dock__choices button')].find(
			(button) => button.textContent === name
		)!;
	const section = (number: number): string => {
		const from = text().indexOf(`[Chorus ${number}]`);
		const next = text().indexOf('\n\n[', from);
		return text().slice(from, next < 0 ? text().length : next);
	};
	return {
		view,
		editor,
		text,
		select,
		bar,
		chooser,
		choice,
		section,
		onAnnouncement,
		onSectionLinkRequest
	};
}

describe('the scope bar on a phone', () => {
	it('states the scope as one full-size control that cannot be clipped', async () => {
		const { view, select, text, bar, chooser } = await setup();
		const content = view.container.querySelector<HTMLElement>('.cm-content')!;
		await select(text().indexOf('Something'));
		await waitFor(() => expect(bar()).toBeUndefined());
		const height = content.offsetHeight;

		await select(text().indexOf(LINE) + 5);
		await waitFor(() => expect(bar()).toBeTruthy());
		expect(chooser().querySelector('.ll-link-dock__name')?.textContent).toBe('Chorus 1');
		expect(chooser().querySelector('.ll-link-dock__label')?.textContent).toBe('Editing 3 choruses');
		const box = chooser().getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(box.left).toBeGreaterThanOrEqual(0);
		expect(box.right).toBeLessThanOrEqual(390);
		// The whole sentence is drawn: nothing in it is cut short.
		for (const part of chooser().querySelectorAll<HTMLElement>('span'))
			expect(part.scrollWidth).toBeLessThanOrEqual(part.clientWidth + 1);
		// The bar lies over the lyrics; they are no taller for it.
		expect(content.offsetHeight).toBe(height);

		// The header keeps its link mark. The label that used to be cut short and
		// the second small target beside it are gone from a phone.
		const header = view.container.querySelector<HTMLElement>('.ll-section-link-controls')!;
		expect(header.querySelector('.ll-section-link-marker')!.checkVisibility()).toBe(true);
		expect(header.querySelector('.ll-section-local-toggle')!.checkVisibility()).toBe(false);
		expect(header.querySelector('.ll-section-link-status')!.checkVisibility()).toBe(false);

		// Words only this copy sings.
		await select(text().indexOf('(Oh-oh)') + 3);
		await waitFor(() =>
			expect(chooser().querySelector('.ll-link-dock__label')?.textContent).toBe(
				'Editing 1 of 3 choruses'
			)
		);
		expect(chooser().querySelector('.ll-link-dock__name')?.textContent).toBe('Chorus 3');
	});

	it('opens both ways of typing, and switches between them', async () => {
		const { select, text, bar, chooser, choice, section, onAnnouncement } = await setup();
		await select(text().indexOf(LINE) + LINE.length);
		await waitFor(() => expect(bar()).toBeTruthy());
		expect(chooser().getAttribute('aria-expanded')).toBe('false');

		await userEvent.click(chooser());
		expect(chooser().getAttribute('aria-expanded')).toBe('true');
		// Opening it never takes the caret out of the lyrics.
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
		expect(bar()!.querySelector('.ll-link-dock__detail')?.textContent).toContain(
			'Chorus 2 and Chorus 3'
		);
		const together = choice('Edit linked sections together');
		const alone = choice('Edit this section only');
		expect(together.getAttribute('aria-checked')).toBe('true');
		expect(alone.getAttribute('aria-checked')).toBe('false');
		for (const button of [together, alone, choice('Manage linking')])
			expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);

		await userEvent.click(alone);
		expect(chooser().getAttribute('aria-expanded')).toBe('false');
		await waitFor(() =>
			expect(chooser().querySelector('.ll-link-dock__label')?.textContent).toBe(
				'Editing this section only'
			)
		);
		expect(onAnnouncement).toHaveBeenCalledWith(
			'Editing only this section. Changes anywhere in it stay here until you turn this off.'
		);
		await userEvent.keyboard('!');
		expect(section(1)).toContain(`${LINE}!`);
		expect(section(2)).not.toContain('!');

		await userEvent.click(chooser());
		expect(choice('Edit this section only').getAttribute('aria-checked')).toBe('true');
		await userEvent.click(choice('Edit linked sections together'));
		await waitFor(() =>
			expect(chooser().querySelector('.ll-link-dock__label')?.textContent).not.toBe(
				'Editing this section only'
			)
		);
		expect(onAnnouncement).toHaveBeenCalledWith(
			'Editing only this section turned off. Future edits to shared words will update the linked sections.'
		);
	});

	it('closes on Escape and on a press outside, and opens the link it belongs to', async () => {
		const { view, select, text, bar, chooser, choice, onSectionLinkRequest } = await setup();
		await select(text().indexOf(LINE) + 5);
		await waitFor(() => expect(bar()).toBeTruthy());

		await userEvent.click(chooser());
		expect(chooser().getAttribute('aria-expanded')).toBe('true');
		await userEvent.keyboard('{Escape}');
		expect(chooser().getAttribute('aria-expanded')).toBe('false');

		await userEvent.click(chooser());
		await fireEvent.pointerDown(view.container.querySelector('.cm-gutters')!);
		expect(chooser().getAttribute('aria-expanded')).toBe('false');

		await userEvent.click(chooser());
		await userEvent.click(choice('Manage linking'));
		expect(chooser().getAttribute('aria-expanded')).toBe('false');
		const header = text().indexOf('[Chorus 1]');
		expect(onSectionLinkRequest).toHaveBeenCalledWith(
			{ range: { from: header, to: header + '[Chorus 1]'.length }, prefer: 'above' },
			expect.objectContaining({ takesFocus: true })
		);
	});

	it('holds the receipt in the same bar, with both answers at touch size', async () => {
		const { select, text, bar, chooser, section } = await setup();
		await select(text().indexOf(LINE) + LINE.length);
		await userEvent.keyboard('s');

		await waitFor(() => expect(bar()?.classList.contains('ll-link-dock--receipt')).toBe(true));
		const receipt = bar()!.querySelector<HTMLElement>(':scope > .ll-linked-receipt')!;
		expect(receipt.querySelector('.ll-linked-receipt__text')?.textContent).toBe(
			'Also changed Chorus 2 and Chorus 3'
		);
		// One sentence while the caret stands where the edit left it.
		expect(chooser().checkVisibility()).toBe(false);
		const keep = receipt.querySelector<HTMLButtonElement>('.ll-linked-receipt__keep')!;
		const undo = receipt.querySelector<HTMLButtonElement>('.ll-linked-receipt__undo')!;
		for (const button of [keep, undo]) {
			const box = button.getBoundingClientRect();
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(box.right).toBeLessThanOrEqual(390);
		}

		await userEvent.click(keep);
		expect(section(1)).toContain(`${LINE}s`);
		expect(section(2)).not.toContain(`${LINE}s`);
		await waitFor(() =>
			expect(bar()!.querySelector('.ll-linked-receipt__text')?.textContent).toBe(
				'Kept only in Chorus 1'
			)
		);
		// The caret moves on: the scope is about a new place, and the receipt stays below it.
		await select(text().indexOf('Never let me go') + 2);
		await waitFor(() => expect(chooser().checkVisibility()).toBe(true));
		expect(bar()!.classList.contains('ll-link-dock--receipt')).toBe(true);
	});
});
