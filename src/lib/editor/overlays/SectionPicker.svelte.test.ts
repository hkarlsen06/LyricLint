import { tick } from 'svelte';
import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '#lib/ui/styles/global.css';
import type { LanguagePack } from '#lib/core/types.js';
import { englishLanguagePack } from '#lib/languages/en.js';
import SectionPicker from './SectionPicker.svelte';

const languagePack: LanguagePack = {
	tag: 'en',
	displayName: 'English',
	policy: 'localized',
	headers: [{ semanticPart: 'verse', terms: ['Verse'] }],
	sourceIds: [],
	reviewed: true
};

/** Something to press that is unmistakably not part of the picker. */
function outside(): HTMLButtonElement {
	const button = document.createElement('button');
	button.type = 'button';
	button.textContent = 'Elsewhere';
	button.dataset.outside = '';
	// Pinned to a corner so the picker cannot sit under the pointer instead.
	button.style.cssText = 'position: fixed; right: 0; bottom: 0; z-index: 100;';
	document.body.append(button);
	return button;
}

afterEach(() => {
	for (const node of document.querySelectorAll('[data-outside]')) {
		node.remove();
	}
});

describe('SectionPicker dismissal', () => {
	it('cancels on a press outside, without pulling focus back to the editor', async () => {
		const onCancel = vi.fn();
		const returnFocus = vi.fn();
		await render(SectionPicker, {
			languagePack,
			range: { from: 0, to: 0 },
			onChoose: vi.fn(),
			onCancel,
			returnFocus
		});

		await userEvent.click(outside());

		expect(onCancel).toHaveBeenCalledTimes(1);
		// The press already chose where the user is working; returning focus here
		// would drag the caret out of it.
		expect(returnFocus).not.toHaveBeenCalled();
	});

	it('stays open for a press inside itself', async () => {
		const onCancel = vi.fn();
		await render(SectionPicker, {
			languagePack,
			range: { from: 0, to: 0 },
			onChoose: vi.fn(),
			onCancel,
			returnFocus: vi.fn()
		});

		await userEvent.click(document.querySelector<HTMLInputElement>('#ll-section-search')!);

		expect(onCancel).not.toHaveBeenCalled();
	});

	// Escape belongs to the card, not to the field inside it: bound to the input
	// alone it was dead the moment Tab reached Cancel, which is the one place in
	// this card somebody is most likely to reach for it.
	it('closes on Escape from anywhere inside it, and Enter still presses Cancel', async () => {
		const onCancel = vi.fn();
		const onChoose = vi.fn();
		await render(SectionPicker, {
			languagePack,
			range: { from: 0, to: 0 },
			onChoose,
			onCancel,
			returnFocus: vi.fn()
		});
		const cancel = document.querySelector<HTMLButtonElement>('.picker > button.button')!;
		cancel.focus();

		await userEvent.keyboard('{Enter}');

		expect(onChoose).not.toHaveBeenCalled();
		expect(onCancel).toHaveBeenCalledTimes(1);

		await userEvent.keyboard('{Escape}');

		expect(onCancel).toHaveBeenCalledTimes(2);
	});
});

describe('SectionPicker choice', () => {
	const field = () => document.querySelector<HTMLInputElement>('#ll-section-search')!;
	/** The row Enter would take, as the field's own `aria-activedescendant` names it. */
	const active = () =>
		document
			.getElementById(field().getAttribute('aria-activedescendant') ?? '')
			?.textContent?.trim();
	const open = async (props: { suggested?: string } = {}) => {
		const onChoose = vi.fn();
		await render(SectionPicker, {
			languagePack: englishLanguagePack,
			range: { from: 0, to: 0 },
			onChoose,
			onCancel: vi.fn(),
			returnFocus: vi.fn(),
			...props
		});
		return onChoose;
	};

	it('writes the header that was typed, not the first one that contains it', async () => {
		const onChoose = await open();

		await userEvent.keyboard('chorus');
		expect(active()).toBe('Chorus');
		await userEvent.keyboard('{Enter}');

		expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ headerName: 'Chorus' }));
	});

	it('leaves the Enter that accepts an IME candidate to the IME', async () => {
		const onChoose = await open();

		field().dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
		);
		await tick();

		expect(onChoose).not.toHaveBeenCalled();
	});

	// A row reached under the earlier letters belongs to a list that is gone.
	it('starts over from the best match with every letter', async () => {
		await open();

		await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
		expect(active()).not.toBe('Intro');
		await userEvent.keyboard('chorus');

		expect(active()).toBe('Chorus');
	});

	it('opens on the header of an identically worded section and says so', async () => {
		const onChoose = await open({ suggested: 'Chorus' });

		expect(active()).toBe('Chorus · suggested');
		// A search leaves the suggestion for the best match, and clearing it returns.
		await userEvent.keyboard('v');
		expect(active()).toBe('Verse');
		await userEvent.keyboard('{Backspace}');
		expect(active()).toBe('Chorus · suggested');
		await userEvent.keyboard('{Enter}');

		expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ headerName: 'Chorus' }));
	});

	it('keeps the suggested row inside the list it scrolls in', async () => {
		await open({ suggested: 'Outro' });

		const list = document
			.querySelector<HTMLElement>('#ll-section-results')!
			.getBoundingClientRect();
		const row = document
			.getElementById(field().getAttribute('aria-activedescendant')!)!
			.getBoundingClientRect();
		expect(row.top).toBeGreaterThanOrEqual(list.top - 1);
		expect(row.bottom).toBeLessThanOrEqual(list.bottom + 1);
	});

	// The browser reports a row that slid under a pointer nobody moved. Enter
	// must still go to what was typed.
	it('leaves the choice alone when the list moves under a resting pointer', async () => {
		await open();
		const rows = document.querySelectorAll<HTMLElement>('#ll-section-results [role="option"]');

		await userEvent.hover(rows[2]!);
		expect(active()).toBe(rows[2]!.textContent?.trim());
		await userEvent.keyboard('chorus');

		expect(active()).toBe('Chorus');
	});

	// The card can hang above its stanza by its bottom edge. A list that shrank
	// with each letter moved the field being typed into.
	it('keeps the height of the list while a search narrows it', async () => {
		await open();
		const list = document.querySelector<HTMLElement>('#ll-section-results')!;
		const before = list.getBoundingClientRect().height;

		await userEvent.keyboard('chorus');

		expect(list.querySelectorAll('[role="option"]')).toHaveLength(3);
		expect(list.getBoundingClientRect().height).toBe(before);
	});
});
