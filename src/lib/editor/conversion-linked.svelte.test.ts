import { EditorView } from '@codemirror/view';
import { waitFor } from '@testing-library/dom';
import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import {
	importDocument,
	renderProfile,
	resolveDecision,
	type ConversionDocument
} from '#lib/conversion/index.js';
import { resolveLinkDecision } from '#lib/conversion/links.js';
import type { SectionType } from '#lib/conversion/section-types.js';
import type { EditorHandle } from '#lib/core/types.js';
import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import type { LyricEditorCallbacks } from './contracts.js';
import EditorPane from './EditorPane.svelte';
import { setComposingEffect } from './extensions/editor-state.js';

const LINE = 'Carry me home through the afterglow';

function chorus(adLib = ''): string {
	return ['Hold on to the light', `${LINE}${adLib}`, 'Never let me go'].join('\n');
}

const VERSE = 'Something else entirely';
/** Three identical choruses around a verse nothing is linked to. */
const SONG = [chorus(), VERSE, chorus(), chorus()].join('\n\n');
/** The third chorus trails one line with an ad-lib of its own. */
const VARIED = [chorus(), VERSE, chorus(), chorus(' (Oh-oh)')].join('\n\n');
/** The first two choruses share a word the third sings differently. */
const PARTIAL = [chorus(), VERSE, chorus(), chorus().replace('let me go', 'let you go')].join(
	'\n\n'
);
const TALL_CHORUS = Array.from({ length: 16 }, (_, line) => `Chorus line ${line + 1}`).join('\n');
/** Choruses long enough that a caret deep in one has scrolled its rule away. */
const TALL = [TALL_CHORUS, VERSE, TALL_CHORUS, VERSE, TALL_CHORUS].join('\n\n');

const KEEP_ONLY_HERE = '{Control>}{Alt>}h{/Alt}{/Control}';
const UNDO = '{Control>}z{/Control}';
const REDO = '{Control>}y{/Control}';

/**
 * A Musixmatch draft as Song and Linking leave it: every stanza that opens with
 * `opening` tagged Chorus and linked, and the verse tagged Verse.
 */
function linkedDraft(text: string, opening: string) {
	const imported = importDocument({ text, profile: 'musixmatch', language: 'en' });
	if (!imported.ok) throw new Error(imported.refusal.message);
	let document: ConversionDocument = imported.value;
	const projected = () => {
		const projection = renderProfile(document, 'musixmatch');
		if (!projection.ok) throw new Error(projection.refusal.message);
		return projection.value;
	};
	const tag = (at: number, type: SectionType) => {
		const next = resolveDecision(document, projected(), { kind: 'insertSection', at, type });
		if (!next.ok) throw new Error(next.refusal.message);
		document = next.value.document;
	};
	for (let at = text.indexOf(opening); at >= 0; at = text.indexOf(opening, at + 1))
		if (at === 0 || text.slice(at - 2, at) === '\n\n') tag(at, 'Chorus');
	for (let at = text.indexOf(VERSE); at >= 0; at = text.indexOf(VERSE, at + 1)) tag(at, 'Verse');
	const choruses = document.sections
		.filter((section) => section.type === 'Chorus')
		.map((section) => section.id);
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

afterEach(async () => {
	await cleanup();
	await page.viewport(800, 600);
});

async function setup(song = SONG, opening = song.split('\n')[0]!) {
	const { conversion, choruses } = linkedDraft(song, opening);
	let handle: EditorHandle | undefined;
	const onAnnouncement = vi.fn<(message: string) => void>();
	const onRefusal = vi.fn<(message: string) => void>();
	const onSectionLinksChanged = vi.fn();
	const onSectionLinkRequest = vi.fn<NonNullable<LyricEditorCallbacks['onSectionLinkRequest']>>();
	const view = await render(EditorPane, {
		props: {
			initialText: conversion.projectionText,
			initialConversion: conversion,
			context: { language: 'en', performers: [], ruleSetVersion: 'conversion-linked-test' },
			callbacks: {
				onSnapshot: vi.fn(),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement,
				onRefusal,
				onSectionLinksChanged,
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
		expect(view.container.querySelector('.ll-conversion-link__status')).toBeTruthy()
	);
	const dom = view.container.querySelector<HTMLElement>('.cm-editor')!;
	const scroller = view.container.querySelector<HTMLElement>('.cm-scroller')!;
	const cm = EditorView.findFromDOM(dom)!;
	const text = () => editor.getSnapshot().text;
	const model = () => editor.getSnapshot().conversion!.model;
	/** One stanza exactly as the document holds it, counted from one among the choruses. */
	const section = (number: number): string => {
		const stanzas = text().split('\n\n');
		return stanzas.filter((stanza) => stanza.startsWith(opening))[number - 1]!;
	};
	/** Where the `number`th chorus starts in the lyrics. */
	const startOf = (number: number): number => {
		let at = -1;
		for (let index = 0; index < number; index++) {
			at = text().indexOf(opening, at + 1);
			while (at > 0 && text().slice(at - 2, at) !== '\n\n') at = text().indexOf(opening, at + 1);
		}
		return at;
	};
	const select = async (from: number, to = from) => {
		editor.focus();
		editor.setSelection({ anchor: from, head: to });
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
	};
	/** The end of the `number`th chorus's middle line. */
	const lineEnd = (number = 1) => text().indexOf(LINE, startOf(number)) + LINE.length;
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
	/** The rule of the `number`th chorus. */
	const rule = (number: number) =>
		view.container.querySelector<HTMLElement>(`[data-section-id="${choruses[number - 1]}"]`)!
			.parentElement!;
	const status = (number: number) =>
		rule(number).querySelector<HTMLElement>('.ll-conversion-link__status')!;
	const label = (number: number) =>
		status(number).querySelector('.ll-link-scope-label')?.textContent;
	const receipt = () =>
		[...view.container.querySelectorAll<HTMLElement>('.ll-linked-receipt')].find(
			(element) => element.checkVisibility({ visibilityProperty: true }) && element.textContent
		);
	const sentence = () => receipt()?.querySelector('.ll-linked-receipt__text')?.textContent;
	const marked = () =>
		[...view.container.querySelectorAll('.cm-lineNumbers .ll-linked-change')].map((cell) =>
			Number(cell.textContent)
		);
	const lineOf = (needle: string, from = 0) =>
		text().slice(0, text().indexOf(needle, from)).split('\n').length;
	const dock = () => {
		const bar = view.container.querySelector<HTMLElement>('.ll-link-dock');
		return bar && !bar.hidden ? bar : undefined;
	};
	/** How tall the lyrics are and where the window stands in them. */
	const layout = () => ({
		height: cm.contentHeight,
		scroll: scroller.scrollHeight,
		top: scroller.scrollTop
	});
	/** Resolves once the editor has drawn and measured what a scroll or the caret brought in. */
	const laidOut = async () => {
		let last = '';
		await waitFor(async () => {
			await new Promise(requestAnimationFrame);
			await new Promise(requestAnimationFrame);
			const now = JSON.stringify(layout());
			const settled = now === last;
			last = now;
			expect(settled).toBe(true);
		});
	};
	return {
		view,
		dom,
		scroller,
		cm,
		editor,
		choruses,
		conversion,
		text,
		model,
		section,
		startOf,
		select,
		lineEnd,
		paste,
		type,
		rule,
		status,
		label,
		receipt,
		sentence,
		marked,
		lineOf,
		dock,
		layout,
		laidOut,
		onAnnouncement,
		onRefusal,
		onSectionLinksChanged,
		onSectionLinkRequest
	};
}

describe('the scope on a Musixmatch section rule', () => {
	it('states the reach where the caret is, and keeps Linked on the other rules', async () => {
		const { select, text, lineEnd, rule, label, status, cm, onAnnouncement } = await setup();
		await select(text().indexOf(VERSE) + 3);
		await waitFor(() => expect([1, 2, 3].map(label)).toEqual(['Linked', 'Linked', 'Linked']));
		const height = rule(2).getBoundingClientRect().height;
		const lyricTop = () => cm.coordsAtPos(lineEnd(2))!.top;
		const top = lyricTop();

		await select(lineEnd(2) - 4);
		await waitFor(() => expect(label(2)).toBe('Also edits Chorus 1 and Chorus 3'));
		expect([label(1), label(3)]).toEqual(['Linked', 'Linked']);
		expect(rule(2).querySelector('.ll-conversion-link__open')!.getAttribute('aria-label')).toBe(
			'Manage linking for Chorus 2, also edits Chorus 1 and Chorus 3'
		);
		expect(rule(1).querySelector('.ll-conversion-link__open')!.getAttribute('aria-label')).toBe(
			'Manage linking for Chorus 1, linked'
		);
		// The words are there to be read: the visible label is not announced twice by the rule.
		expect(status(2).getAttribute('aria-hidden')).toBe('true');
		expect(onAnnouncement).toHaveBeenCalledWith('Also edits Chorus 1 and Chorus 3');
		// The sentence takes the word's place. Nothing on the rule or under it moves.
		expect(rule(2).getBoundingClientRect().height).toBe(height);
		expect(lyricTop()).toBe(top);

		await select(lineEnd(3) - 4);
		await waitFor(() => expect(label(3)).toBe('Also edits Chorus 1 and Chorus 2'));
		expect(label(2)).toBe('Linked');
	});

	it('says what the mirror will do: one copy’s own words, a selection, and each key', async () => {
		const { select, text, lineEnd, label, status, rule, type, section } = await setup(VARIED);
		// Words only the third chorus sings.
		await select(text().indexOf('(Oh-oh)') + 3);
		await waitFor(() => expect(label(3)).toBe('Only this section'));
		// A selection reports who replacing it reaches.
		const shared = text().indexOf('home', text().indexOf('(Oh-oh)') - LINE.length);
		await select(shared, shared + 'home'.length);
		await waitFor(() => expect(label(3)).toBe('Also edits Chorus 1 and Chorus 2'));
		await select(shared, text().indexOf('(Oh-oh)') + 4);
		await waitFor(() => expect(label(3)).toBe('Only this section'));
		expect(rule(3).querySelector('.ll-conversion-link__open')!.getAttribute('aria-label')).toBe(
			'Manage linking for Chorus 3, only this section. The selection includes wording that is independent in the other sections.'
		);

		// Where the shared line meets the ad-lib, Backspace takes a shared letter
		// and Delete one of this copy's own. The rule names each key that parts
		// from typing, and the keys then do what it says.
		await select(lineEnd(3));
		await waitFor(() => expect(status(3).querySelectorAll('.ll-link-scope-key').length).toBe(1));
		const keys = [...status(3).querySelectorAll('.ll-link-scope-key')].map(
			(key) => key.textContent
		);
		const typingReaches = label(3)!.startsWith('Typing also edits');
		expect(label(3)).toMatch(/^Typing (also edits Chorus 1 and Chorus 2|only in this section)$/u);
		expect(keys).toEqual([
			typingReaches ? 'Delete only this section' : 'Backspace also edits Chorus 1 and Chorus 2'
		]);
		await userEvent.keyboard('{Delete}');
		expect(section(3)).toContain(`${LINE}(Oh-oh)`);
		expect(section(1)).toContain(`${LINE}\n`);
		await userEvent.keyboard('{Backspace}');
		for (const number of [1, 2, 3]) expect(section(number)).toContain('afterglo');
		for (const number of [1, 2, 3]) expect(section(number)).not.toContain('afterglow');
		await type('w');
		const reached = [1, 2].every((number) => section(number).includes('afterglow'));
		expect(reached).toBe(typingReaches);
	});

	it('says Editing this section only while the mode is on, from the rule and from its key', async () => {
		const { select, lineEnd, label, rule, editor, choruses, type, section } = await setup();
		await select(lineEnd(1));
		await waitFor(() => expect(label(1)).toBe('Also edits Chorus 2 and Chorus 3'));
		const height = rule(1).getBoundingClientRect().height;
		rule(1).querySelector<HTMLButtonElement>('.ll-conversion-link__mode')!.click();
		await waitFor(() => expect(label(1)).toBe('Editing this section only'));
		expect(editor.isConversionSectionLocal!(choruses[0]!)).toBe(true);
		expect(rule(1).getBoundingClientRect().height).toBe(height);
		expect([label(2), label(3)]).toEqual(['Linked', 'Linked']);
		await select(lineEnd(1));
		await type(' (Hey)');
		expect(section(1)).toContain(`${LINE} (Hey)`);
		expect(section(2)).not.toContain('(Hey)');
		rule(1).querySelector<HTMLButtonElement>('.ll-conversion-link__mode')!.click();
		// The typed words are this chorus's own now, and the rule says so inside them.
		await select(lineEnd(1) + 3);
		await waitFor(() => expect(label(1)).toBe('Only this section'));
	});

	it.each([300, 460, 800, 1280])(
		'keeps the rule its height and the name its line at %ipx, whatever it states',
		async (width) => {
			await page.viewport(Math.max(width, 500), 700);
			const { view, select, text, lineEnd, rule, label, status } = await setup(VARIED);
			view.container.style.width = `${width}px`;
			await select(text().indexOf(VERSE) + 3);
			await waitFor(() => expect(label(3)).toBe('Linked'));
			const height = rule(3).getBoundingClientRect().height;
			const settled = () => {
				expect(rule(3).getBoundingClientRect().height).toBe(height);
				const name = document.createRange();
				name.selectNodeContents(rule(3).querySelector('.ll-conversion-section')!);
				expect(name.getClientRects()).toHaveLength(1);
				const edge = view.container.querySelector('.cm-editor')!.getBoundingClientRect().right + 1;
				expect(status(3).getBoundingClientRect().right).toBeLessThanOrEqual(edge);
				for (const control of rule(3).querySelectorAll('button'))
					expect(control.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
			};
			settled();
			await select(lineEnd(3) - 4);
			await waitFor(() => expect(label(3)).toBe('Also edits Chorus 1 and Chorus 2'));
			settled();
			// The longest thing a rule states: a sentence and a named key.
			await select(lineEnd(3));
			await waitFor(() => expect(status(3).querySelector('.ll-link-scope-key')).toBeTruthy());
			settled();
			rule(3).querySelector<HTMLButtonElement>('.ll-conversion-link__mode')!.click();
			await waitFor(() => expect(label(3)).toBe('Editing this section only'));
			settled();
		}
	);
});

describe('the bar that keeps a Musixmatch section’s scope on screen', () => {
	it('pins the section and its scope over the lyrics once its rule is out of view', async () => {
		const { dom, scroller, dock, select, text, label, cm, layout, laidOut } = await setup(
			TALL,
			'Chorus line 1'
		);
		dom.style.height = '260px';
		scroller.style.overflow = 'auto';
		await waitFor(() => expect(scroller.clientHeight).toBeLessThanOrEqual(260));
		// Near its rule, the rule states the scope.
		await select(text().indexOf('Chorus line 2') + 3);
		await waitFor(() => expect(label(1)).toBe('Also edits Chorus 2 and Chorus 3'));
		expect(dock()).toBeUndefined();

		// Deep in the second chorus its rule is far above the window. The caret
		// waits in the verse while the window moves there, so the lyrics are
		// measured as they lie with no bar over them.
		const second = text().indexOf('Chorus line 1\n', text().indexOf(VERSE));
		const deep = text().indexOf('Chorus line 14', second) + 3;
		await select(text().indexOf(VERSE) + 3);
		// Twice: the first move draws rules the editor had only estimated.
		for (let pass = 0; pass < 2; pass++) {
			scroller.scrollTop = cm.lineBlockAt(deep).top - 100;
			await laidOut();
		}
		expect(dock()).toBeUndefined();
		const bare = layout();
		await select(deep);
		await waitFor(() => expect(dock()).toBeTruthy());
		await waitFor(() =>
			expect(dock()!.querySelector('.ll-link-dock__name')?.textContent).toBe('Chorus 2')
		);
		expect(dock()!.querySelector('.ll-link-dock__scope .ll-link-scope-label')?.textContent).toBe(
			'Also edits Chorus 1 and Chorus 3'
		);
		// It is laid over the lyrics. Nothing in them is taller or lower for it.
		await laidOut();
		expect(layout()).toEqual(bare);
		// And never over the line holding the caret.
		const bar = dock()!.getBoundingClientRect();
		const caretLine = dom.querySelector('.cm-activeLine')?.getBoundingClientRect();
		if (caretLine) expect(caretLine.bottom <= bar.top || caretLine.top >= bar.bottom).toBe(true);

		// With the rule back in view the rule says it and the bar goes.
		scroller.scrollTop = cm.lineBlockAt(second).top - 40;
		await select(second + 3);
		await waitFor(() => expect(dock()).toBeUndefined());
		expect(label(2)).toBe('Also edits Chorus 1 and Chorus 3');

		// An unlinked section has no scope to pin.
		await select(text().indexOf(VERSE) + 3);
		await waitFor(() => expect(dock()).toBeUndefined());
	});

	it('keeps the lyrics where they lie when the caret changes a rule that is out of view', async () => {
		const { dom, scroller, text, startOf, label, cm, layout, laidOut, dock } = await setup(
			TALL,
			'Chorus line 1'
		);
		dom.style.height = '260px';
		scroller.style.overflow = 'auto';
		await waitFor(() => expect(scroller.clientHeight).toBeLessThanOrEqual(260));
		// The first chorus's rule is drawn, then left so far above the window
		// that the editor stops drawing it.
		cm.dispatch({ selection: { anchor: text().lastIndexOf(VERSE) + 3 } });
		await laidOut();
		expect(label(1)).toBe('Linked');
		scroller.scrollTop = scroller.scrollHeight;
		await laidOut();
		expect(cm.viewport.from).toBeGreaterThan(0);
		const below = layout();

		// The caret enters that chorus, some lines down, so nothing draws its rule.
		// The rule now states a scope, unseen, and a rule that fell back to one
		// line's height there would move everything under it.
		cm.dispatch({ selection: { anchor: text().indexOf('Chorus line 8', startOf(1)) + 3 } });
		await waitFor(() => expect(dock()).toBeTruthy());
		await laidOut();
		expect(layout()).toEqual(below);
	});
});

describe('what a Musixmatch section shares, drawn in its lyrics', () => {
	it('underlines what the stanza under the caret shares, dashed where only some copies share it', async () => {
		const { view, select, text, lineEnd, rule, startOf } = await setup(PARTIAL);
		const shared = () => [...view.container.querySelectorAll<HTMLElement>('.ll-link-shared')];
		const firstChorus = () => {
			const from = view.container.querySelector('.cm-content')!.getBoundingClientRect().top;
			return { from, to: rule(2).getBoundingClientRect().top };
		};

		await select(text().indexOf('Never let me go') + 2);
		await waitFor(() => expect(shared().length).toBeGreaterThan(0));
		// Only the stanza holding the caret is marked.
		for (const mark of shared()) {
			const box = mark.getBoundingClientRect();
			expect(box.top).toBeGreaterThanOrEqual(firstChorus().from);
			expect(box.bottom).toBeLessThanOrEqual(firstChorus().to);
		}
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

		// What is drawn is what the keys do: a dashed word reaches some copies, a solid one all.
		const dashed = text().indexOf('me go') + 1;
		await select(dashed);
		await waitFor(() =>
			expect(rule(1).querySelector('.ll-link-scope-label')?.textContent).toBe('Also edits Chorus 2')
		);
		await select(lineEnd(1) - 3);
		await waitFor(() =>
			expect(rule(1).querySelector('.ll-link-scope-label')?.textContent).toBe(
				'Also edits Chorus 2 and Chorus 3'
			)
		);

		// Nothing is shared from a stanza that is in no link, or from one edited alone.
		await select(text().indexOf(VERSE) + 3);
		await waitFor(() => expect(shared()).toHaveLength(0));
		await select(startOf(1) + 2);
		await waitFor(() => expect(shared().length).toBeGreaterThan(0));
		rule(1).querySelector<HTMLButtonElement>('.ll-conversion-link__mode')!.click();
		await waitFor(() => expect(shared()).toHaveLength(0));
	});
});

describe('the receipt for a linked Musixmatch edit', () => {
	it('names the copies an ad-lib reached, once for the whole run', async () => {
		const { select, lineEnd, type, receipt, sentence, section, onAnnouncement } = await setup();
		await select(lineEnd());
		await type(' (Yeah)');

		for (const number of [1, 2, 3]) expect(section(number)).toContain(`${LINE} (Yeah)`);
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2 and Chorus 3'));
		// Seven keys, one sentence.
		expect(
			onAnnouncement.mock.calls.filter(([message]) => message.startsWith('Also changed'))
		).toHaveLength(1);
		// It is drawn over the lyrics and never becomes the focused element.
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
		expect(receipt()!.querySelectorAll('button:not([tabindex="-1"])')).toHaveLength(0);
		const jump = receipt()!.querySelector<HTMLButtonElement>('.ll-linked-receipt__line')!;
		expect(jump.getAttribute('aria-label')).toMatch(/^Show changed line \d+ in Chorus 2$/u);
	});

	it('takes the ad-lib back out of the other choruses with one chord, and keeps it here', async () => {
		const {
			select,
			lineEnd,
			type,
			receipt,
			sentence,
			section,
			text,
			label,
			onSectionLinksChanged
		} = await setup();
		const before = section(2);
		await select(lineEnd());
		await type(' (Yeah)');
		await waitFor(() => expect(receipt()).toBeTruthy());
		onSectionLinksChanged.mockClear();

		await userEvent.keyboard(KEEP_ONLY_HERE);

		expect(section(1)).toContain(`${LINE} (Yeah)`);
		expect(section(2)).toBe(before);
		expect(section(3)).toBe(before);
		expect(text().match(/\(Yeah\)/gu)).toHaveLength(1);
		await waitFor(() => expect(sentence()).toBe('Kept only in Chorus 1'));
		expect(receipt()!.querySelector('.ll-linked-receipt__keep')).toBeNull();
		expect(onSectionLinksChanged).toHaveBeenCalled();
		// The words are this copy's own now: the rule says so inside them, and a
		// letter typed there stays here.
		await select(lineEnd() + 4);
		await waitFor(() => expect(label(1)).toBe('Only this section'));
		await type('a');
		expect(section(1)).toContain(`${LINE} (Yeaah)`);
		expect(section(2)).toBe(before);
		expect(section(3)).toBe(before);
		// A shared word elsewhere in the chorus still reaches every copy.
		await select(text().indexOf('Never let me go') + 'Never'.length);
		await type('s');
		for (const number of [1, 2, 3]) expect(section(number)).toContain('Nevers let me go');
	});

	it('follows undo and redo, and Keep only here is one undo step', async () => {
		const { select, lineEnd, type, receipt, sentence, text, model, marked } = await setup();
		const original = text();
		const originalModel = structuredClone(model());
		await select(lineEnd());
		await type(' (Yeah)');
		await waitFor(() => expect(receipt()).toBeTruthy());
		const mirrored = text();
		const mirroredModel = structuredClone(model());
		// Keys typed slowly are more than one step of history. Keep only here is always one.
		const press = async (key: string, until: string) => {
			for (let step = 0; step < 8 && text() !== until; step++) await userEvent.keyboard(key);
			expect(text()).toBe(until);
		};

		await userEvent.keyboard(KEEP_ONLY_HERE);
		const kept = text();
		const keptModel = structuredClone(model());
		expect(kept.match(/\(Yeah\)/gu)).toHaveLength(1);
		await waitFor(() => expect(marked()).toEqual([]));

		await userEvent.keyboard(UNDO);
		expect(text()).toBe(mirrored);
		expect(model()).toEqual(mirroredModel);
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2 and Chorus 3'));
		await waitFor(() => expect(marked()).toHaveLength(2));
		await press(UNDO, original);
		expect(model()).toEqual(originalModel);
		await waitFor(() => expect(receipt()).toBeUndefined());
		expect(marked()).toEqual([]);
		await press(REDO, mirrored);
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2 and Chorus 3'));
		await waitFor(() => expect(marked()).toHaveLength(2));
		await userEvent.keyboard(REDO);
		expect(text()).toBe(kept);
		expect(model()).toEqual(keptModel);
		await waitFor(() => expect(sentence()).toBe('Kept only in Chorus 1'));
	});

	it('stays through caret moves and leaves on the next edit outside the run', async () => {
		const { select, lineEnd, type, receipt, text } = await setup();
		await select(lineEnd());
		await type('s');
		await waitFor(() => expect(receipt()).toBeTruthy());

		await select(text().indexOf(VERSE));
		expect(receipt()).toBeTruthy();
		await type('x');
		await waitFor(() => expect(receipt()).toBeUndefined());
	});

	it('names only the copies a deletion reached', async () => {
		const { select, sentence, text, section } = await setup(VARIED);
		// A word of the middle line: the third chorus trails that line with its own.
		const from = text().indexOf('home');
		await select(from, from + 'home '.length);
		await userEvent.keyboard('{Backspace}');
		for (const number of [1, 2, 3]) expect(section(number)).toContain('Carry me through');
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2 and Chorus 3'));

		// The whole line with its break: the third chorus words it differently.
		const line = text().indexOf('Carry me through');
		await select(line, text().indexOf('\n', line) + 1);
		await userEvent.keyboard('{Delete}');
		expect(section(1)).not.toContain('Carry');
		expect(section(2)).not.toContain('Carry');
		expect(section(3)).toContain('Carry me through the afterglow (Oh-oh)');
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2'));
		await userEvent.keyboard(KEEP_ONLY_HERE);
		expect(section(1)).not.toContain('Carry');
		expect(section(2)).toContain('Carry me through the afterglow');
	});

	it('covers a replaced selection and a paste, and counts a typed and deleted letter as no change', async () => {
		const { select, lineEnd, type, paste, receipt, sentence, section, text } = await setup();
		const word = text().indexOf('home');
		await select(word, word + 'home'.length);
		await type('back');
		for (const number of [1, 2, 3]) expect(section(number)).toContain('Carry me back through');
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2 and Chorus 3'));
		await userEvent.keyboard(KEEP_ONLY_HERE);
		expect(section(1)).toContain('Carry me back through');
		for (const number of [2, 3]) expect(section(number)).toContain('Carry me home through');

		await select(text().indexOf('Never let me go') + 'Never let me go'.length);
		paste(' (Hey)');
		for (const number of [1, 2, 3]) expect(section(number)).toContain('Never let me go (Hey)');
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2 and Chorus 3'));
		await userEvent.keyboard(KEEP_ONLY_HERE);
		expect(text().match(/\(Hey\)/gu)).toHaveLength(1);
		expect(section(1)).toContain('Never let me go (Hey)');

		await select(lineEnd(2) - 3);
		await type('s');
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 1 and Chorus 3'));
		await userEvent.keyboard('{Backspace}');
		await waitFor(() => expect(receipt()).toBeUndefined());
	});

	it('covers a composed character, and keeps it here like a typed one', async () => {
		const { cm, select, lineEnd, sentence, section, text } = await setup();
		const at = lineEnd();
		await select(at);
		// An IME writes provisional text into the lyrics and commits it afterwards.
		cm.dispatch({ effects: setComposingEffect.of(true) });
		cm.dispatch({
			changes: { from: at, insert: 'e' },
			selection: { anchor: at + 1 },
			userEvent: 'input.type.compose'
		});
		cm.dispatch({
			changes: { from: at, to: at + 1, insert: 'é' },
			selection: { anchor: at + 1 },
			userEvent: 'input.type.compose'
		});
		expect(text().match(/afterglowé/gu)).toHaveLength(1);
		cm.dispatch({ effects: setComposingEffect.of(false) });

		for (const number of [1, 2, 3]) expect(section(number)).toContain(`${LINE}é`);
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2 and Chorus 3'));
		await userEvent.keyboard(KEEP_ONLY_HERE);
		expect(text().match(/afterglowé/gu)).toHaveLength(1);
		expect(section(1)).toContain(`${LINE}é`);
		await waitFor(() => expect(sentence()).toBe('Kept only in Chorus 1'));
	});

	it('refuses out loud when there is nothing to keep, and when the lyrics moved on under it', async () => {
		const { cm, select, text, lineEnd, type, section, sentence, receipt, onRefusal } =
			await setup();
		await select(text().indexOf(VERSE));
		await type('x');
		await userEvent.keyboard(KEEP_ONLY_HERE);
		expect(onRefusal).toHaveBeenLastCalledWith(
			'The last edit changed no other section, so there is nothing to keep here.'
		);

		// A character still being composed is in the lyrics and in no settled edit.
		const at = lineEnd();
		await select(at);
		await type('s');
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2 and Chorus 3'));
		cm.dispatch({ effects: setComposingEffect.of(true) });
		cm.dispatch({
			changes: { from: at + 1, insert: 'e' },
			selection: { anchor: at + 2 },
			userEvent: 'input.type.compose'
		});
		const before = text();
		// The chord is the composition's own key while one is open; the receipt's
		// button still answers.
		receipt()!.querySelector<HTMLButtonElement>('.ll-linked-receipt__keep')!.click();
		expect(onRefusal).toHaveBeenLastCalledWith(
			'The lyrics changed since that edit. Use Undo to take it back.'
		);
		expect(text()).toBe(before);
		cm.dispatch({ effects: setComposingEffect.of(false) });
		for (const number of [1, 2, 3]) expect(section(number)).toContain(`${LINE}se`);
	});

	it('drops the receipt when the links change under it, so it offers nothing it cannot do', async () => {
		const { select, lineEnd, type, receipt, sentence, editor, choruses, onRefusal, text } =
			await setup();
		await select(lineEnd());
		await type('s');
		await waitFor(() => expect(sentence()).toBe('Also changed Chorus 2 and Chorus 3'));
		expect(
			editor.dispatchConversionAction!(
				{ kind: 'unlinkSection', sectionId: choruses[2]! },
				editor.getSnapshot().revision
			)
		).toEqual({ ok: true });
		await waitFor(() => expect(receipt()).toBeUndefined());
		const before = text();
		await userEvent.keyboard(KEEP_ONLY_HERE);
		expect(onRefusal).toHaveBeenCalledTimes(1);
		expect(text()).toBe(before);
	});
});

describe('Keep only here and the conversion model', () => {
	/** Ids allocated in a different order name the same records: number them by first use. */
	const canonical = (model: ConversionDocument) => {
		const ranks = new Map<string, number>();
		const json = JSON.stringify({ ...model, nextId: 0 }).replace(
			/"([a-z]+):(\d+)"/giu,
			(_match, kind: string, id: string) => {
				if (!ranks.has(id)) ranks.set(id, ranks.size);
				return `"${kind}:#${ranks.get(id)}"`;
			}
		);
		return JSON.parse(json) as unknown;
	};

	it.each([
		['an ad-lib at a line end', ' (Yeah)'],
		['letters inside a shared word', 'xy']
	])(
		'leaves the model that typing with Edit this section only on leaves: %s',
		async (_name, typed) => {
			const mirrored = await setup();
			const at = typed === 'xy' ? mirrored.lineEnd() - 4 : mirrored.lineEnd();
			await mirrored.select(at);
			await mirrored.type(typed);
			await waitFor(() => expect(mirrored.receipt()).toBeTruthy());
			expect(mirrored.text().split(typed).length - 1).toBe(3);
			await userEvent.keyboard(KEEP_ONLY_HERE);
			const kept = structuredClone(mirrored.editor.getSnapshot().conversion!);
			await cleanup();

			const alone = await setup();
			expect(alone.editor.toggleConversionSectionLocal!(alone.choruses[0]!)).toBe(true);
			await alone.select(at);
			await alone.type(typed);
			const local = alone.editor.getSnapshot().conversion!;

			expect(kept.projectionText).toBe(local.projectionText);
			expect(kept.projectionText.split(typed).length - 1).toBe(1);
			// The whole model, record for record: owners, lines, forms and the link's passages.
			expect(kept.model).toEqual(local.model);
			expect(kept).toEqual(local);
		}
	);

	it('leaves that model for a run that adds a line, whose records are numbered afresh', async () => {
		const mirrored = await setup();
		const at = mirrored.lineEnd();
		await mirrored.select(at);
		await userEvent.keyboard('{Enter}');
		await mirrored.type('Oh');
		await waitFor(() => expect(mirrored.receipt()).toBeTruthy());
		// The mirror gives the break to every chorus and the words to this one.
		expect(mirrored.section(1)).toContain(`${LINE}\nOh\n`);
		expect(mirrored.text().split(`${LINE}\n\n`).length - 1).toBe(2);
		await userEvent.keyboard(KEEP_ONLY_HERE);
		expect(mirrored.text().split(`${LINE}\nNever let me go`).length - 1).toBe(2);
		const kept = structuredClone(mirrored.editor.getSnapshot().conversion!);
		await cleanup();

		const alone = await setup();
		expect(alone.editor.toggleConversionSectionLocal!(alone.choruses[0]!)).toBe(true);
		await alone.select(at);
		await userEvent.keyboard('{Enter}');
		await alone.type('Oh');
		const local = alone.editor.getSnapshot().conversion!;

		expect(kept.projectionText).toBe(local.projectionText);
		expect(kept.projectionText.match(/\nOh\n/gu)).toHaveLength(1);
		// The mirrored run numbered a line in every chorus, and an allocator never
		// hands a number out twice, so the kept line carries a later one.
		expect(kept.model.nextId).toBeGreaterThanOrEqual(local.model.nextId);
		expect(canonical(kept.model)).toEqual(canonical(local.model));
	});
});

describe('marks on the lines a linked Musixmatch edit changed', () => {
	it('dots the changed line in each other copy until the lyrics are handed off', async () => {
		const { select, lineEnd, type, marked, lineOf, text, editor, startOf } = await setup();
		await select(lineEnd());
		await type(' (Yeah)');

		const second = lineOf(LINE, startOf(2));
		const third = lineOf(LINE, startOf(3));
		await waitFor(() => expect(marked()).toEqual([second, third]));

		// A later edit elsewhere ends the receipt and leaves the marks.
		await select(text().indexOf(VERSE));
		await type('x');
		expect(marked()).toEqual([second, third]);

		// Copying or exporting the lyrics settles them.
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
