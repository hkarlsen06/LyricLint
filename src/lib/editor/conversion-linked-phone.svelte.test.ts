import { fireEvent, waitFor } from '@testing-library/dom';
import { cdp, page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import {
	importDocument,
	renderProfile,
	resolveDecision,
	type ConversionDocument
} from '#lib/conversion/index.js';
import { resolveLinkDecision } from '#lib/conversion/links.js';
import type { EditorHandle } from '#lib/core/types.js';
import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import type { LyricEditorCallbacks } from './contracts.js';
import EditorPane from './EditorPane.svelte';

const LINE = 'Carry me home through the afterglow';

function chorus(adLib = ''): string {
	return ['Hold on to the light', `${LINE}${adLib}`, 'Never let me go'].join('\n');
}

const VERSE = 'Something else entirely';
/** Three linked choruses; the third trails one line with an ad-lib of its own. */
const SONG = [chorus(), VERSE, chorus(), chorus(' (Oh-oh)')].join('\n\n');

/** The song as a Musixmatch draft: its choruses tagged and linked, its verse left untagged. */
function linkedDraft() {
	const imported = importDocument({ text: SONG, profile: 'musixmatch', language: 'en' });
	if (!imported.ok) throw new Error(imported.refusal.message);
	let document: ConversionDocument = imported.value;
	const projected = () => {
		const projection = renderProfile(document, 'musixmatch');
		if (!projection.ok) throw new Error(projection.refusal.message);
		return projection.value;
	};
	for (let at = SONG.indexOf('Hold on'); at >= 0; at = SONG.indexOf('Hold on', at + 1)) {
		const next = resolveDecision(document, projected(), {
			kind: 'insertSection',
			at,
			type: 'Chorus'
		});
		if (!next.ok) throw new Error(next.refusal.message);
		document = next.value.document;
	}
	const choruses = document.sections.map((section) => section.id);
	const linked = resolveLinkDecision(document, projected(), {
		kind: 'linkSections',
		sectionIds: choruses
	});
	if (!linked.ok) throw new Error(linked.refusal.message);
	return {
		conversion: createConversionEnvelope(
			linked.value.document,
			'musixmatch',
			profilePolicyVersions
		),
		choruses
	};
}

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
	const { conversion, choruses } = linkedDraft();
	let handle: EditorHandle | undefined;
	const onAnnouncement = vi.fn<(message: string) => void>();
	const onSectionLinkRequest = vi.fn<NonNullable<LyricEditorCallbacks['onSectionLinkRequest']>>();
	const view = await render(EditorPane, {
		props: {
			initialText: conversion.projectionText,
			initialConversion: conversion,
			context: { language: 'en', performers: [], ruleSetVersion: 'conversion-linked-phone-test' },
			callbacks: {
				onSnapshot: vi.fn(),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement,
				onSectionLinksChanged: vi.fn(),
				onSectionDetailRequest: vi.fn(),
				onSectionLinkRequest
			},
			onready: (ready: EditorHandle) => {
				handle = ready;
			}
		}
	});
	await waitFor(() => expect(handle).toBeDefined());
	const editor = handle!;
	await waitFor(() =>
		expect(view.container.querySelectorAll('.ll-conversion-link__status')).toHaveLength(3)
	);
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
	/** The `number`th chorus exactly as the document holds it. */
	const section = (number: number): string =>
		text()
			.split('\n\n')
			.filter((stanza) => stanza.startsWith('Hold on'))[number - 1]!;
	const rules = () =>
		[...view.container.querySelectorAll<HTMLElement>('.ll-conversion-link__status')].map(
			(status) => status.textContent
		);
	return {
		view,
		editor,
		choruses,
		text,
		select,
		bar,
		chooser,
		choice,
		section,
		rules,
		onAnnouncement,
		onSectionLinkRequest
	};
}

describe('the scope bar on a phone, in a Musixmatch draft', () => {
	it('states the scope as one full-size control, and leaves the rules their word', async () => {
		const { view, select, text, bar, chooser, rules } = await setup();
		const content = view.container.querySelector<HTMLElement>('.cm-content')!;
		await select(text().indexOf(VERSE));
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
		// A rule cut to this width would say less than its word: the bar has the sentence.
		expect(rules()).toEqual(['Linked', 'Linked', 'Linked']);
		for (const status of view.container.querySelectorAll<HTMLElement>(
			'.ll-conversion-link__status'
		))
			expect(status.scrollWidth).toBeLessThanOrEqual(status.clientWidth + 1);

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
		const { select, text, bar, chooser, choice, section, rules, onAnnouncement } = await setup();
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
			'Editing only this section. Changes here stay local.'
		);
		expect(rules()).toEqual(['Editing this section only', 'Linked', 'Linked']);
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
		expect(onAnnouncement).toHaveBeenCalledWith('Matching linked passages will update together.');
	});

	it('closes on Escape and on a press outside, and opens the link it belongs to', async () => {
		const { view, select, text, bar, chooser, choice, choruses, onSectionLinkRequest } =
			await setup();
		await select(text().indexOf(LINE, text().indexOf(VERSE)) + 5);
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
		// A tagged stanza has no header to point at: the request names the section.
		expect(onSectionLinkRequest).toHaveBeenCalledWith(
			expect.objectContaining({ sectionId: choruses[1], prefer: 'above' }),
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
