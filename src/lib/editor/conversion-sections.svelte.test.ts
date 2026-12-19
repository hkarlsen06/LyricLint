import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/dom';
import { cdp, page } from 'vitest/browser';
import { createLyricEditor, type LyricEditorInstance } from './create-editor.js';
import { conversionSectionAt } from './extensions/conversion-scope.js';

const editors: LyricEditorInstance[] = [];
afterEach(async () => {
	await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
	await page.viewport(800, 600);
	for (const editor of editors.splice(0)) {
		const host = editor.view.dom.parentElement;
		editor.destroy();
		host?.remove();
	}
});

function mount(text: string, width: number, switchToMusixmatch = true) {
	const host = document.createElement('div');
	host.style.width = `${width}px`;
	document.body.append(host);
	const request = vi.fn();
	const requestLink = vi.fn();
	const announce = vi.fn();
	const editor = createLyricEditor(host, {
		initialText: text,
		sectionGhosts: false,
		context: { language: 'en', performers: [], ruleSetVersion: 'test' },
		callbacks: {
			onSnapshot: vi.fn(),
			onAssignRequest: vi.fn(),
			onSectionHeaderRequest: vi.fn(),
			onDiagnosticActivate: vi.fn(),
			onAnnouncement: announce,
			onSectionDetailRequest: request,
			onSectionLinkRequest: requestLink
		}
	});
	editors.push(editor);
	if (switchToMusixmatch) editor.handle.switchProfile!('musixmatch');
	return { ...editor, request, requestLink, announce, host };
}

describe('retained section boundaries', () => {
	it.each([false, true])(
		'sets a retained heading at lyric row height, its number level with it (coarse pointer: %s)',
		async (coarse) => {
			await cdp().send('Emulation.setTouchEmulationEnabled', {
				enabled: coarse,
				maxTouchPoints: 1
			});
			const { view } = mount('Moon rises\n\n[Chorus: Frikk]\nStars fall', 800, false);
			await new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			);
			const row = (lineNumber: number) => {
				const at = view.domAtPos(view.state.doc.line(lineNumber).from).node;
				return (at instanceof HTMLElement ? at : at.parentElement)!.closest('.cm-line')!;
			};
			// How far each row's number sits below its own text's top edge.
			const numberOffset = (lineNumber: number) => {
				const number = [...view.dom.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find(
					(element) => element.textContent === String(lineNumber)
				)!;
				const range = document.createRange();
				range.selectNodeContents(number);
				const line = view.state.doc.line(lineNumber);
				return range.getBoundingClientRect().top - view.coordsAtPos(line.from + 1)!.top;
			};
			expect(row(3).classList.contains('ll-conversion-heading')).toBe(true);
			expect(row(3).getBoundingClientRect().height).toBe(row(4).getBoundingClientRect().height);
			// Line 1 holds the caret, whose number is drawn differently, so line 4 is the reference.
			expect(Math.abs(numberOffset(3) - numberOffset(4))).toBeLessThanOrEqual(1);
		}
	);

	it('replaces a retained Genius draft with shorter lyrics before projection ranges are refreshed', () => {
		const { handle, view } = mount(
			`[Verse]\n${'Moon rises\n'.repeat(10)}[Chorus]\nStars fall`,
			360
		);
		handle.switchProfile!('genius');
		view.dispatch({
			changes: { from: 0, to: view.state.doc.length, insert: '[Verse]\nFresh words' }
		});
		expect(handle.getSnapshot().text).toBe('[Verse]\nFresh words');
		expect(handle.getSnapshot().conversionRecovery).toBeUndefined();
	});

	it.each(['genius', 'musixmatch'] as const)(
		'keeps literal headers at lyric height when authored in %s',
		async (profile) => {
			const text =
				profile === 'genius'
					? '[]\nMoon rises\n\n[ ]\nStars fall\n\n[: Mira]\nMorning comes\n\n[Verse]\nSun shines'
					: '[Verse]\nMoon rises\n\n[Chorus]\nStars fall';
			const { handle, view } = mount(
				profile === 'genius' ? text : '',
				360,
				profile === 'musixmatch'
			);
			if (profile === 'musixmatch') view.dispatch({ changes: { from: 0, insert: text } });
			const frame = () =>
				new Promise<void>((resolve) =>
					requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
				);
			const positions = () =>
				['Moon rises', 'Stars fall'].map(
					(lyric) => view.coordsAtPos(view.state.doc.toString().indexOf(lyric))!.top
				);
			await frame();
			const original = positions();
			for (const target of profile === 'genius'
				? (['musixmatch', 'genius'] as const)
				: (['genius', 'musixmatch'] as const)) {
				handle.switchProfile!(target);
				await frame();
				expect(positions()).toEqual(original);
				expect(view.dom.querySelectorAll('.ll-conversion-heading')).toHaveLength(
					target === 'genius' && profile === 'genius' ? 1 : 0
				);
			}
			expect(handle.getSnapshot().text).toBe(text);
		}
	);

	it.each([360, 1280])(
		'keeps each Musixmatch section control at the pointer floor at %ipx',
		async (width) => {
			await page.viewport(width, 900);
			await cdp().send('Emulation.setTouchEmulationEnabled', {
				enabled: width < 500,
				maxTouchPoints: 1
			});
			const { view } = mount(
				'[Verse 1]\nMoon rises\n\n[Chorus]\n[Post-Chorus]\nStars fall\n\n' +
					'[A very long explicitly retained section label that wraps on narrow screens]\nMorning comes',
				width
			);
			await new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			);
			const buttons = view.dom.querySelectorAll('.ll-conversion-section');
			expect(buttons).toHaveLength(4);
			for (const button of buttons) {
				expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(
					matchMedia('(pointer: coarse)').matches ? 44 : 24
				);
			}
		}
	);

	it('keeps the lyric column fixed when hiding headings takes a long song below 100 lines', async () => {
		const text = Array.from(
			{ length: 10 },
			(_, section) =>
				`[Verse ${section + 1}]\n${Array.from({ length: 9 }, (_, line) => `Passage ${section} line ${line}`).join('\n')}`
		).join('\n\n');
		const { handle, view } = mount(text, 360, false);
		const frame = () =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			);
		await frame();
		const original = view.contentDOM.getBoundingClientRect().left;
		handle.switchProfile!('musixmatch');
		await frame();
		expect(Math.abs(view.contentDOM.getBoundingClientRect().left - original)).toBeLessThanOrEqual(
			1
		);
	});

	it('keeps a displaced hidden section out of the authored word and routes review through metadata', () => {
		const { handle, view } = mount('[Verse]\nOne\n[Chorus]\nTwo', 360);
		const id = handle.getSnapshot().conversion!.model.sections[1]!.id;
		view.dispatch({ changes: { from: 1, to: 5, insert: 'by' } });
		expect(handle.getSnapshot().text).toBe('Obywo');
		expect(view.dom.querySelector(`[data-section-id="${id}"]`)).toBeNull();
		expect(handle.getSnapshot().conversion!.model.sections[1]!.id).toBe(id);
	});
	it('shows local editing beside the retained boundary and clears the view-only cue on Escape and unlink', () => {
		const { handle, view } = mount('[Verse]\nMoon rises\n\n[Chorus]\nMoon rises', 360);
		const sections = handle.getSnapshot().conversion!.model.sections.map((section) => section.id);
		expect(
			handle.dispatchConversionAction!(
				{ kind: 'linkSections', sectionIds: sections },
				handle.getSnapshot().revision
			)
		).toEqual({ ok: true });
		const model = handle.getSnapshot().conversion!.model;
		expect(handle.toggleConversionSectionLocal!(sections[0]!)).toBe(true);
		const row = view.dom.querySelector<HTMLElement>('[data-local-editing]')!;
		expect(row.querySelector('.ll-conversion-link__status')!.textContent).toBe(
			'Editing this section only'
		);
		const button = row.querySelector<HTMLButtonElement>('.ll-conversion-section')!;
		expect(button.getAttribute('aria-label')).toContain('editing only here');
		expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(
			view.dom.getBoundingClientRect().right + 1
		);
		expect(handle.getSnapshot().conversion!.model).toBe(model);
		fireEvent.keyDown(view.contentDOM, { key: 'Escape' });
		expect(view.dom.querySelector('[data-local-editing]')).toBeNull();
		expect(handle.toggleConversionSectionLocal!(sections[0]!)).toBe(true);
		expect(
			handle.dispatchConversionAction!(
				{ kind: 'unlinkSection', sectionId: sections[0]! },
				handle.getSnapshot().revision
			)
		).toEqual({ ok: true });
		expect(view.dom.querySelector('[data-local-editing]')).toBeNull();
		expect(handle.getSnapshot().text).toBe('Moon rises\n\nMoon rises');
	});

	it('edits one section only from its own stanza, and refuses in the untagged stanza under it', () => {
		const { handle, view, announce } = mount(
			'[Chorus]\nHold on tight\n\nRadio is playing\n\n[Chorus]\nHold on tight',
			800
		);
		const sections = handle.getSnapshot().conversion!.model.sections.map((section) => section.id);
		expect(
			handle.dispatchConversionAction!(
				{ kind: 'linkSections', sectionIds: sections },
				handle.getSnapshot().revision
			)
		).toEqual({ ok: true });
		const caret = (word: string) => {
			const at = view.state.doc.toString().indexOf(word) + 2;
			return { from: at, to: at };
		};
		// The verse is owned by the chorus above it and is in no link.
		expect(conversionSectionAt(view.state, caret('Radio'))).toBeUndefined();
		expect(conversionSectionAt(view.state, caret('Radio'), 'owned')).toBe(sections[0]);
		expect(conversionSectionAt(view.state, caret('Hold'))).toBe(sections[0]);
		const mac = /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
		const chord = {
			key: 'L',
			code: 'KeyL',
			keyCode: 76,
			shiftKey: true,
			metaKey: mac,
			ctrlKey: !mac
		};
		view.dispatch({ selection: { anchor: caret('Radio').from } });
		fireEvent.keyDown(view.contentDOM, chord);
		expect(view.dom.querySelector('[data-local-editing]')).toBeNull();
		expect(announce).toHaveBeenLastCalledWith(
			'Place the cursor in a linked section before changing its editing scope.'
		);
		view.dispatch({ selection: { anchor: caret('Hold').from } });
		fireEvent.keyDown(view.contentDOM, chord);
		expect(view.dom.querySelector('[data-local-editing]')).not.toBeNull();
	});

	it('applies an assistant only-here operation to one Musixmatch member and resumes mirroring untouched words', () => {
		const { handle } = mount('[Verse]\nMoon rises\n\n[Chorus]\nMoon rises', 960);
		const sections = handle.getSnapshot().conversion!.model.sections.map((section) => section.id);
		handle.dispatchConversionAction!(
			{ kind: 'linkSections', sectionIds: sections },
			handle.getSnapshot().revision
		);
		handle.dispatchAtomicOnlyHere!(
			{ baseRevision: handle.getSnapshot().revision, edits: [{ from: 0, to: 4, insert: 'Stars' }] },
			{ from: 0, to: 4 }
		);
		expect(handle.getSnapshot().conversionRecovery).toBeUndefined();
		expect(handle.getSnapshot().text).toBe('Stars rises\n\nMoon rises');
		const state = handle.getSnapshot();
		const at = state.text.lastIndexOf('rises');
		handle.dispatchAtomic({
			baseRevision: state.revision,
			edits: [{ from: at, to: at + 5, insert: 'shine' }]
		});
		expect(handle.getSnapshot().text).toBe('Stars shine\n\nMoon shine');
		expect(() =>
			handle.dispatchAtomicOnlyHere!(
				{ baseRevision: handle.getSnapshot().revision, edits: [{ from: 0, to: 5, insert: 'Sun' }] },
				{ from: 0, to: 2 }
			)
		).toThrow();
		expect(handle.getSnapshot().text).toBe('Stars shine\n\nMoon shine');
	});

	it('opens Linking from a Musixmatch lyric selection without requiring a Genius header', () => {
		const { handle, view, requestLink } = mount('[Verse]\nMoon rises', 960);
		view.dispatch({ selection: { anchor: 2, head: 5 } });
		handle.requestSectionLink!();
		expect(requestLink).toHaveBeenCalledWith(
			{ range: { from: 2, to: 5 }, selection: { from: 2, to: 5 }, prefer: 'above' },
			undefined
		);
		expect(handle.getSnapshot().text).toBe('Moon rises');
	});
	it('makes coincident empty sections individually reachable without adding copied lyrics', () => {
		const { handle, view, request } = mount('[Verse]\n[Chorus]\n[Outro]', 960);
		const buttons = [...view.dom.querySelectorAll<HTMLButtonElement>('.ll-conversion-section')];
		expect(buttons).toHaveLength(3);
		expect(buttons.map((button) => button.textContent)).toEqual([
			'Verse · Empty section',
			'Chorus · Empty section',
			'Outro · Empty section'
		]);
		const model = handle.getSnapshot().conversion!.model;
		fireEvent.click(buttons[1]!);
		expect(request).toHaveBeenCalledWith(model.sections[1]!.id);
		expect(handle.getSnapshot().text).toBe('');
		fireEvent.keyDown(buttons[2]!, { key: 'Enter' });
		expect(request).toHaveBeenLastCalledWith(model.sections[2]!.id);
		fireEvent.keyDown(buttons[0]!, { key: ' ' });
		expect(request).toHaveBeenLastCalledWith(model.sections[0]!.id);
		expect(handle.getSnapshot().conversion!.model).toBe(model);
	});

	it.each([360, 960])(
		'keeps long section controls inside a %ipx editor and retains lyric geometry on activation',
		(width) => {
			const label =
				'A very long explicitly retained section label that remains readable on a narrow phone viewport';
			const { handle, view, request } = mount(
				`[${label}]\nMoon rises\n[Chorus]\nStars fall`,
				width
			);
			const button = view.dom.querySelector<HTMLButtonElement>('.ll-conversion-section')!;
			const lyric = [...view.dom.querySelectorAll<HTMLElement>('.cm-line')].find(
				(line) => line.textContent === 'Moon rises'
			)!;
			const before = lyric.getBoundingClientRect();
			const box = button.getBoundingClientRect();
			expect(box.right).toBeLessThanOrEqual(view.dom.getBoundingClientRect().right + 1);
			expect(button.getAttribute('aria-label')).toBe(`Edit ${label} details`);
			button.focus();
			fireEvent.keyDown(button, { key: 'Enter' });
			expect(request).toHaveBeenCalledTimes(1);
			expect(lyric.getBoundingClientRect().top).toBe(before.top);
			expect(handle.getSnapshot().text).toBe('Moon rises\nStars fall');
			handle.switchProfile!('genius');
			expect(view.dom.querySelector('.ll-conversion-section')).toBeNull();
			expect(handle.getSnapshot().text).toBe(`[${label}]\nMoon rises\n[Chorus]\nStars fall`);
		}
	);
});

describe('link controls on a section rule', () => {
	const SONG = [
		'[Chorus]\nHold on tight\nCarry me home',
		'[Verse]\nRadio is playing',
		'[Chorus]\nHold on tight\nCarry me home again',
		'[Bridge]\nNothing left to say'
	].join('\n\n');
	const rowOf = (view: { dom: HTMLElement }, id: string) =>
		view.dom.querySelector<HTMLElement>(`[data-section-id="${id}"]`)!.parentElement!;
	const frame = () =>
		new Promise<void>((resolve) =>
			requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
		);
	function linked(width = 800) {
		const mounted = mount(SONG, width);
		const ids = mounted.handle
			.getSnapshot()
			.conversion!.model.sections.map((section) => section.id);
		const [first, verse, second, bridge] = ids as [string, string, string, string];
		const link = () =>
			mounted.handle.dispatchConversionAction!(
				{ kind: 'linkSections', sectionIds: [first, second] },
				mounted.handle.getSnapshot().revision
			);
		return { ...mounted, first, verse, second, bridge, link };
	}

	it('offers a link on a section with a copy, and nothing where there is none', () => {
		const { view, first, verse, second, bridge } = linked();
		for (const id of [first, second]) {
			const row = rowOf(view, id);
			expect(row.dataset.link).toBe('available');
			const setup = row.querySelector<HTMLButtonElement>('.ll-conversion-link__setup')!;
			expect(setup.textContent).toBe('Link repeats');
			expect(setup.getAttribute('aria-label')).toMatch(/^Link repeats of Chorus [12]$/u);
		}
		for (const id of [verse, bridge]) {
			const row = rowOf(view, id);
			expect(row.dataset.link).toBeUndefined();
			expect(row.querySelector('.ll-conversion-link')!.childElementCount).toBe(0);
		}
		// The name keeps its one line beside the controls and without them.
		for (const id of [first, verse]) {
			const name = document.createRange();
			name.selectNodeContents(view.dom.querySelector(`[data-section-id="${id}"]`)!);
			expect(name.getClientRects()).toHaveLength(1);
		}
	});

	it('asks for the section’s own review from the pointer and from the keyboard', () => {
		const { view, requestLink, second } = linked();
		const setup = rowOf(view, second).querySelector<HTMLButtonElement>(
			'.ll-conversion-link__setup'
		)!;
		setup.click();
		expect(requestLink).toHaveBeenCalledTimes(1);
		expect(requestLink.mock.calls[0]![0]).toMatchObject({ sectionId: second, prefer: 'above' });
		const before = view.state.doc.toString();
		setup.focus();
		fireEvent.keyDown(setup, { key: 'Enter' });
		expect(requestLink).toHaveBeenCalledTimes(2);
		// The key was the control's, not a line break in the lyrics under it.
		expect(view.state.doc.toString()).toBe(before);
	});

	it('tells a linked rule from an unlinked one by a glyph and a word, and keeps the row its size', async () => {
		const { view, link, first, verse, requestLink } = linked();
		// The rule of the section holding the caret states its scope in place of
		// the word, so the caret waits in the verse.
		view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('Radio') } });
		await frame();
		const height = rowOf(view, first).getBoundingClientRect().height;
		const lyricTop = view.coordsAtPos(view.state.doc.line(1).from)!.top;
		expect(link()).toEqual({ ok: true });
		await frame();
		const row = rowOf(view, first);
		expect(row.dataset.link).toBe('linked');
		expect(row.querySelector('.ll-conversion-link__status')!.textContent).toBe('Linked');
		const manage = row.querySelector<HTMLButtonElement>('.ll-conversion-link__open')!;
		expect(manage.getAttribute('aria-label')).toBe('Manage linking for Chorus 1, linked');
		expect(manage.querySelector('svg')).not.toBeNull();
		expect(row.getBoundingClientRect().height).toBe(height);
		expect(view.coordsAtPos(view.state.doc.line(1).from)!.top).toBe(lyricTop);
		expect(rowOf(view, verse).dataset.link).toBeUndefined();
		manage.click();
		expect(requestLink.mock.calls.at(-1)![0]).toMatchObject({ sectionId: first });
	});

	it('edits one section alone from its rule, keeps the focus there and says so in words', async () => {
		const { view, handle, link, first, second } = linked();
		link();
		await frame();
		const row = rowOf(view, first);
		const height = row.getBoundingClientRect().height;
		const mode = row.querySelector<HTMLButtonElement>('.ll-conversion-link__mode')!;
		expect(mode.getAttribute('aria-label')).toBe('Edit this section only');
		expect(mode.getAttribute('aria-pressed')).toBe('false');
		mode.focus();
		fireEvent.keyDown(mode, { key: ' ' });
		await frame();
		expect(handle.isConversionSectionLocal!(first)).toBe(true);
		expect(document.activeElement).toBe(mode);
		expect(mode.isConnected).toBe(true);
		expect(mode.getAttribute('aria-pressed')).toBe('true');
		expect(row.dataset.localEditing).toBe('true');
		expect(row.querySelector('.ll-conversion-link__status')!.textContent).toBe(
			'Editing this section only'
		);
		expect(row.querySelector('.ll-conversion-link__open')!.getAttribute('aria-label')).toBe(
			'Manage linking for Chorus 1, editing this section only'
		);
		// The pressed state draws another glyph, not the same one in another colour.
		const shown = [...mode.querySelectorAll('svg')].filter(
			(icon) => getComputedStyle(icon).display !== 'none'
		);
		expect(shown).toHaveLength(1);
		expect(shown[0]!.classList.contains('ll-local-icon')).toBe(true);
		expect(row.getBoundingClientRect().height).toBe(height);
		expect(rowOf(view, second).dataset.localEditing).toBeUndefined();
		mode.click();
		expect(handle.isConversionSectionLocal!(first)).toBe(false);
		expect(row.dataset.localEditing).toBeUndefined();
	});

	it('gives every link control a finger-sized target on a coarse pointer', async () => {
		await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
		const { view, link, first, second } = linked();
		await frame();
		const sized = (control: Element) => {
			const box = control.getBoundingClientRect();
			expect(box.width).toBeGreaterThanOrEqual(44);
			expect(box.height).toBeGreaterThanOrEqual(44);
		};
		sized(rowOf(view, second).querySelector('.ll-conversion-link__setup')!);
		link();
		await frame();
		const row = rowOf(view, first);
		sized(row.querySelector('.ll-conversion-link__open')!);
		sized(row.querySelector('.ll-conversion-link__mode')!);
		expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(
			view.dom.getBoundingClientRect().right + 1
		);
	});

	it('keeps the name on its line and the row its height at phone width when the mode changes', async () => {
		await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
		const { view, link, first } = linked(280);
		link();
		await frame();
		const row = rowOf(view, first);
		const height = row.getBoundingClientRect().height;
		const oneLine = () => {
			const name = document.createRange();
			name.selectNodeContents(row.querySelector('.ll-conversion-section')!);
			expect(name.getClientRects()).toHaveLength(1);
		};
		oneLine();
		row.querySelector<HTMLButtonElement>('.ll-conversion-link__mode')!.click();
		await frame();
		expect(row.dataset.localEditing).toBe('true');
		// The longer sentence gives way; the name and the controls do not.
		oneLine();
		expect(row.getBoundingClientRect().height).toBe(height);
		const edge = view.dom.getBoundingClientRect().right + 1;
		for (const control of row.querySelectorAll('button')) {
			const box = control.getBoundingClientRect();
			expect(box.right).toBeLessThanOrEqual(edge);
			expect(box.width).toBeGreaterThanOrEqual(44);
		}
		expect(
			row.querySelector('.ll-conversion-link__status')!.getBoundingClientRect().right
		).toBeLessThanOrEqual(edge);
	});

	it('draws no link control where the host takes no link request', () => {
		const host = document.createElement('div');
		document.body.append(host);
		const editor = createLyricEditor(host, {
			initialText: SONG,
			sectionGhosts: false,
			context: { language: 'en', performers: [], ruleSetVersion: 'test' },
			callbacks: {
				onSnapshot: vi.fn(),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement: vi.fn(),
				onSectionDetailRequest: vi.fn()
			}
		});
		editors.push(editor);
		editor.handle.switchProfile!('musixmatch');
		expect(editor.view.dom.querySelectorAll('.ll-conversion-section')).toHaveLength(4);
		expect(editor.view.dom.querySelector('[data-section-link]')).toBeNull();
	});
});
