import { cdp, page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { englishLanguagePack } from '#lib/languages/en.js';
import { EditorView } from '@codemirror/view';
import { selectionAnchorForView } from './extensions/selection-anchor.js';
import { parseDocument } from '#lib/core/parser.js';
import type {
	Diagnostic,
	EditorHandle,
	PerformerRecord,
	SourceReference
} from '#lib/core/types.js';
import type { EditorDisplayContext, LyricEditorCallbacks } from './contracts.js';
import { metadataFromClipboardHtml } from './clipboard-metadata.js';
import { createLyricEditor } from './create-editor.js';
import { assignVoiceGroup, insertSectionHeader } from '#lib/performers/transform.js';
import EditorPane from './EditorPane.svelte';
import DiagnosticPopover from './overlays/DiagnosticPopover.svelte';
import PerformerPicker from './overlays/PerformerPicker.svelte';

function performers(): PerformerRecord[] {
	return ['Avery', 'Blair'].map((displayName, order) => ({
		id: displayName.toLocaleLowerCase(),
		displayName,
		normalizedKey: displayName.toLocaleLowerCase(),
		aliases: [],
		colorId: `color-${order}`,
		order
	}));
}

function context(overrides: Partial<EditorDisplayContext> = {}): EditorDisplayContext {
	return {
		language: 'en',
		performers: [],
		ruleSetVersion: 'test',
		...overrides
	};
}

function callbacks(): LyricEditorCallbacks {
	return {
		onSnapshot: vi.fn(),
		onAssignRequest: vi.fn(),
		onSectionHeaderRequest: vi.fn(),
		onDiagnosticActivate: vi.fn(),
		onDiagnosticHighlight: vi.fn(),
		onAnnouncement: vi.fn(),
		onPerformerRenamed: vi.fn()
	};
}

async function mountEditor(options?: {
	text?: string;
	selection?: { anchor: number; head: number };
	revision?: number;
	displayContext?: EditorDisplayContext;
	editorCallbacks?: LyricEditorCallbacks;
	sectionGhosts?: boolean;
	autoHeight?: boolean;
	windowFind?: boolean;
}): Promise<{ handle: EditorHandle; editorCallbacks: LyricEditorCallbacks }> {
	const editorCallbacks = options?.editorCallbacks ?? callbacks();
	let handle: EditorHandle | undefined;
	await render(EditorPane, {
		props: {
			initialText: options?.text ?? 'First line',
			initialSelection: options?.selection,
			initialRevision: options?.revision,
			context: options?.displayContext ?? context(),
			callbacks: editorCallbacks,
			sectionGhosts: options?.sectionGhosts,
			autoHeight: options?.autoHeight,
			windowFind: options?.windowFind,
			onready: (readyHandle: EditorHandle) => {
				handle = readyHandle;
			}
		}
	});
	await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
	await vi.waitFor(() => expect(handle).toBeDefined());
	if (!handle) {
		throw new Error('Editor did not expose its handle.');
	}
	return { handle, editorCallbacks };
}

function testDiagnostic(overrides: Partial<Diagnostic> = {}): Diagnostic {
	return {
		ruleId: 'test-rule',
		severity: 'warning',
		from: 0,
		to: 5,
		message: 'Test issue',
		explanation: 'This diagnostic needs attention.',
		sourceIds: [],
		...overrides
	};
}

async function pressMod(key: string, shift = false): Promise<void> {
	const modifier = navigator.platform.toLocaleLowerCase().includes('mac') ? 'Meta' : 'Control';
	const shiftDown = shift ? '{Shift>}' : '';
	const shiftUp = shift ? '{/Shift}' : '';
	await userEvent.keyboard(`{${modifier}>}${shiftDown}${key}${shiftUp}{/${modifier}}`);
}

afterEach(() => {
	document.querySelectorAll('[data-test-focus-return]').forEach((node) => node.remove());
});

describe('EditorPane', () => {
	for (const preference of ['system', 'editor']) {
		it(`applies virtual gap resizing synchronously with ${preference} reduced motion`, async () => {
			await cdp().send('Emulation.setEmulatedMedia', {
				features: [
					{
						name: 'prefers-reduced-motion',
						value: preference === 'system' ? 'reduce' : 'no-preference'
					}
				]
			});
			try {
				const text = Array.from(
					{ length: 220 },
					(_, index) => `Line ${index}: silver water carries every word home`
				).join('\n');
				const { handle } = await mountEditor({
					text,
					displayContext: context({ reducedMotion: preference === 'editor' })
				});
				const host = document.querySelector<HTMLElement>('.editor-pane');
				if (!host) throw new Error('Editor pane is missing.');
				host.style.height = '600px';
				handle.revealRange({ from: text.indexOf('Line 140:'), to: text.indexOf('Line 141:') });
				await new Promise<void>((resolve) =>
					requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
				);
				const gap = host.querySelector<HTMLElement>('.cm-gap');
				if (!gap) throw new Error('CodeMirror did not virtualize the long document.');
				const before = gap.getBoundingClientRect().height;
				expect(before).toBeGreaterThan(51);
				// Measurement must see the new height in this task, before the next frame.
				gap.style.height = `${before - 51}px`;
				expect(gap.getBoundingClientRect().height).toBeCloseTo(before - 51, 1);
			} finally {
				await cdp().send('Emulation.setEmulatedMedia', { features: [] });
			}
		});
	}

	it('mounts CodeMirror in the browser and preserves initial text', async () => {
		const { handle } = await mountEditor({ text: '[Verse]\nHello' });

		expect(handle.getSnapshot().text).toBe('[Verse]\nHello');
		await expect.element(page.getByText('[Verse]')).toBeVisible();
	});

	it('cancels pending editor creation when the pane unmounts', async () => {
		const onready = vi.fn();
		const editorCallbacks = callbacks();
		const view = await render(EditorPane, {
			props: {
				initialText: 'Retired draft',
				context: context(),
				callbacks: editorCallbacks,
				onready
			}
		});
		await view.unmount();
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
		expect(onready).not.toHaveBeenCalled();
		expect(editorCallbacks.onSnapshot).not.toHaveBeenCalled();
		expect(document.querySelector('.cm-editor')).toBeNull();
	});

	it('reads current initial props after yielding to the browser', async () => {
		const onready = vi.fn();
		const view = await render(EditorPane, {
			props: { initialText: 'Before', context: context(), callbacks: callbacks(), onready }
		});
		await view.rerender({ initialText: 'After', initialRevision: 3 });
		await vi.waitFor(() => expect(onready).toHaveBeenCalledTimes(1));
		const handle = onready.mock.calls[0][0] as EditorHandle;
		expect(handle.getSnapshot().text).toBe('After');
		expect(handle.getSnapshot().revision).toBe(3);
	});

	it('reports startup construction failures without publishing readiness', async () => {
		const onerror = vi.fn();
		const onready = vi.fn();
		const editorCallbacks = callbacks();
		await render(EditorPane, {
			props: {
				initialText: 'Keep these lyrics',
				initialRevision: -1,
				context: context(),
				callbacks: editorCallbacks,
				onerror,
				onready
			}
		});
		await vi.waitFor(() => expect(onerror).toHaveBeenCalledExactlyOnceWith(expect.any(RangeError)));
		expect(onready).not.toHaveBeenCalled();
		expect(editorCallbacks.onSnapshot).not.toHaveBeenCalled();
		expect(document.querySelector('.cm-editor')).toBeNull();
	});

	it('shows an announced startup failure when no parent handles the error', async () => {
		const report = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			await render(EditorPane, {
				props: {
					initialText: 'Keep these lyrics',
					initialRevision: -1,
					context: context(),
					callbacks: callbacks()
				}
			});
			await expect
				.element(page.getByRole('alert'))
				.toHaveTextContent('The editor could not start. Reload the page to try again.');
			expect(report).toHaveBeenCalledWith(
				'LyricLint failed to start the editor.',
				expect.any(RangeError)
			);
		} finally {
			report.mockRestore();
		}
	});

	it('preserves the current revision when the editor remounts', async () => {
		const { handle } = await mountEditor({ text: '“hello”', revision: 5 });

		expect(handle.getSnapshot().revision).toBe(5);
		handle.dispatchAtomic({
			baseRevision: 5,
			edits: [{ from: 0, to: 1, insert: '"' }]
		});
		expect(handle.getSnapshot().text).toBe('"hello”');
		expect(handle.getSnapshot().revision).toBe(6);
	});

	// The shell spends this on whether a document is being composed or was changed
	// by a press, which decides when the song's shape findings are worth drawing.
	// It used to be estimated from how much text moved, and that cannot be right:
	// a one-occurrence fix inserts one character at the caret exactly as typing one
	// there would, and `Fix all` over two verses is a net delta of zero.
	it('reports a dispatched edit as atomic and a keystroke as not', async () => {
		const { handle, editorCallbacks } = await mountEditor({ text: '[Verse]\nHello' });
		const snapshots = vi.mocked(editorCallbacks.onSnapshot);
		snapshots.mockClear();

		handle.dispatchAtomic({
			baseRevision: 0,
			edits: [{ from: 12, to: 13, insert: 'o' }]
		});
		expect(snapshots.mock.calls.at(-1)?.[0].atomic).toBe(true);

		const content = document.querySelector<HTMLElement>('.cm-content');
		if (!content) throw new Error('CodeMirror did not render its content.');
		content.focus();
		handle.setSelection({ anchor: 13, head: 13 });
		snapshots.mockClear();
		await userEvent.keyboard('!');
		expect(snapshots.mock.calls.at(-1)?.[0].text).toBe('[Verse]\nHello!');
		expect(snapshots.mock.calls.at(-1)?.[0].atomic).toBeUndefined();

		// A selection moving is not an edit, so it may not report one either.
		snapshots.mockClear();
		handle.setSelection({ anchor: 0, head: 0 });
		expect(snapshots.mock.calls.at(-1)?.[0].atomic).toBeUndefined();
	});

	it('reveals a selected line near the upper third of the editor', async () => {
		const lines = Array.from({ length: 80 }, (_, index) => `Line ${index + 1}`);
		const text = lines.join('\n');
		const target = 'Line 60';
		const from = text.indexOf(target);
		const { handle } = await mountEditor({ text });
		const editor = document.querySelector<HTMLElement>('[data-testid="lyric-editor"]');
		if (!editor) {
			throw new Error('Editor host was not mounted.');
		}
		editor.style.height = '600px';
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

		handle.setSelection({ anchor: from, head: from + target.length });
		handle.revealRange({ from, to: from + target.length });
		await new Promise<void>((resolve) =>
			requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
		);

		const scroller = editor.querySelector<HTMLElement>('.cm-scroller');
		const activeLine = editor.querySelector<HTMLElement>('.cm-activeLine');
		if (!scroller || !activeLine) {
			throw new Error('CodeMirror did not render the active line.');
		}
		const viewport = scroller.getBoundingClientRect();
		const line = activeLine.getBoundingClientRect();
		const verticalPosition = (line.top - viewport.top) / viewport.height;

		expect(verticalPosition).toBeGreaterThan(0.28);
		expect(verticalPosition).toBeLessThan(0.38);
	});

	it('canonicalizes a CRLF document to LF once, deterministically', async () => {
		const { handle } = await mountEditor({ text: 'First\r\nSecond\r\n' });
		expect(handle.getSnapshot().text).toBe('First\nSecond\n');
	});

	it('keeps an LF document unchanged', async () => {
		const { handle } = await mountEditor({ text: 'First\nSecond\n' });
		expect(handle.getSnapshot().text).toBe('First\nSecond\n');
	});

	it('does not emit snapshots for effects-only context updates', async () => {
		// Regression: context application dispatches CodeMirror effects; emitting
		// snapshots for those transactions forms an infinite shell↔editor cycle
		// (effect_update_depth_exceeded) because the shell re-derives context
		// from every snapshot.
		const editorCallbacks = callbacks();
		const screen = await render(EditorPane, {
			props: {
				initialText: '[Verse]\nHello',
				context: context(),
				callbacks: editorCallbacks
			}
		});
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
		const snapshotCalls = vi.mocked(editorCallbacks.onSnapshot).mock.calls.length;

		await screen.rerender({
			context: { ...context(), ruleSetVersion: 'context-change-only' }
		});
		await new Promise((resolve) => setTimeout(resolve, 150));

		expect(vi.mocked(editorCallbacks.onSnapshot).mock.calls.length).toBe(snapshotCalls);
	});

	it('sets content language and direction attributes and updates the language', async () => {
		let handle: EditorHandle | undefined;
		const editorCallbacks = callbacks();
		const screen = await render(EditorPane, {
			props: {
				initialText: 'مرحبا',
				context: context({ language: 'ar' }),
				callbacks: editorCallbacks,
				onready: (readyHandle: EditorHandle) => {
					handle = readyHandle;
				}
			}
		});
		const textbox = page.getByRole('textbox', { name: 'Lyrics editor' });
		await expect.element(textbox).toHaveAttribute('lang', 'ar');
		await expect.element(textbox).toHaveAttribute('dir', 'auto');
		// Update the mounted editor after its initial viewport measurement has finished.
		await vi.waitFor(() => expect(handle).toBeDefined());

		await screen.rerender({
			initialText: 'مرحبا',
			context: context({ language: 'he' }),
			callbacks: editorCallbacks,
			onready: (readyHandle: EditorHandle) => {
				handle = readyHandle;
			}
		});
		await expect.element(textbox).toHaveAttribute('lang', 'he');
	});

	it('applies a multi-change atomic edit as one undo step', async () => {
		const original = 'Verse\nhello world';
		const { handle } = await mountEditor({ text: original, selection: { anchor: 6, head: 11 } });

		handle.dispatchAtomic({
			baseRevision: 0,
			edits: [
				{ from: 0, to: 5, insert: '[Verse: Avery]' },
				{ from: 6, to: 11, insert: '<i>hello</i>' }
			],
			selectionAfter: { anchor: 18, head: 23 }
		});
		expect(handle.getSnapshot().text).toBe('[Verse: Avery]\n<i>hello</i> world');

		handle.undo();
		expect(handle.getSnapshot().text).toBe(original);
		expect(handle.getSnapshot().selection).toEqual({ anchor: 6, head: 11 });

		handle.undo();
		expect(handle.getSnapshot().text).toBe(original);
	});

	it('discards diagnostics tagged with a stale revision', async () => {
		const stale: Diagnostic = {
			ruleId: 'test-rule',
			severity: 'warning',
			from: 0,
			to: 5,
			message: 'Stale issue',
			explanation: 'This result belongs to revision zero.',
			sourceIds: []
		};
		let handle: EditorHandle | undefined;
		const editorCallbacks = callbacks();
		const screen = await render(EditorPane, {
			props: {
				initialText: 'hello',
				context: context({ diagnostics: { revision: 0, items: [stale] } }),
				callbacks: editorCallbacks,
				onready: (readyHandle: EditorHandle) => {
					handle = readyHandle;
				}
			}
		});
		// Single diagnostics render as an underlined range (count badges only
		// appear for lines with two or more diagnostics). The underline carries no
		// native tooltip (the hover popover is the tooltip), so it is found by the
		// label it exposes instead.
		await expect.element(page.getByLabelText('warning: Stale issue')).toBeVisible();
		await vi.waitFor(() => expect(handle).toBeDefined());
		if (!handle) {
			throw new Error('Editor did not expose its handle.');
		}

		handle.dispatchAtomic({
			baseRevision: 0,
			edits: [{ from: 0, to: 0, insert: '!' }]
		});
		await screen.rerender({
			initialText: 'hello',
			context: context({ diagnostics: { revision: 0, items: [stale] } }),
			callbacks: editorCallbacks,
			onready: (readyHandle: EditorHandle) => {
				handle = readyHandle;
			}
		});

		await expect.element(page.getByLabelText('warning: Stale issue')).not.toBeInTheDocument();
		expect(handle.getSnapshot().diagnostics).toEqual([]);
	});

	it('suppresses selection UI and diagnostic refresh during IME composition', async () => {
		const editorCallbacks = callbacks();
		const screen = await render(EditorPane, {
			props: {
				initialText: '日本語',
				initialSelection: { anchor: 0, head: 3 },
				context: context({ performers: performers() }),
				callbacks: editorCallbacks
			}
		});
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
		const content = document.querySelector<HTMLElement>('.cm-content');
		if (!content) {
			throw new Error('Missing CodeMirror content element.');
		}
		content.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'に' }));

		const pendingDiagnostic: Diagnostic = {
			ruleId: 'ime-rule',
			severity: 'error',
			from: 0,
			to: 1,
			message: 'Incomplete composition',
			explanation: 'Must not appear during composition.',
			sourceIds: []
		};
		await screen.rerender({
			initialText: '日本語',
			initialSelection: { anchor: 0, head: 3 },
			context: context({
				performers: performers(),
				diagnostics: { revision: 0, items: [pendingDiagnostic] }
			}),
			callbacks: editorCallbacks
		});
		await new Promise((resolve) => window.setTimeout(resolve, 100));

		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: /Incomplete composition/u }))
			.not.toBeInTheDocument();

		content.dispatchEvent(
			new CompositionEvent('compositionend', { bubbles: true, data: '日本語' })
		);
	});

	it('keeps settled performer decoration while a dead-key preedit is open', async () => {
		const text = '[Verse: Avery]\nAvery sings\n\n';
		const nextText = `${text}´`;
		const lineFrom = text.indexOf('Avery sings');
		const lineTo = lineFrom + 'Avery sings'.length;
		const roster = performers();
		const displayContext = (value: string): EditorDisplayContext =>
			context({
				performers: roster,
				parsed: parseDocument(value),
				voiceGroups: [
					{
						from: lineFrom,
						to: lineTo,
						group: { id: 'voice-avery', performerIds: ['avery'], styleSlot: 1 }
					}
				]
			});
		const editorCallbacks = callbacks();
		let handle: EditorHandle | undefined;
		const props = {
			initialText: text,
			context: displayContext(text),
			callbacks: editorCallbacks,
			onready: (readyHandle: EditorHandle) => {
				handle = readyHandle;
			}
		};
		const screen = await render(EditorPane, { props });
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
		await vi.waitFor(() => expect(handle).toBeDefined());
		if (!handle) throw new Error('Editor did not expose its handle.');
		expect(document.querySelector('.ll-performer-gutter-marker')).not.toBeNull();

		const textbox = page.getByRole('textbox', { name: 'Lyrics editor' }).element();
		textbox.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		textbox.dispatchEvent(
			new InputEvent('beforeinput', {
				bubbles: true,
				cancelable: true,
				data: '´',
				inputType: 'insertCompositionText'
			})
		);
		handle.dispatchAtomic({
			baseRevision: 0,
			edits: [{ from: text.length, to: text.length, insert: '´' }]
		});
		await new Promise((resolve) => window.setTimeout(resolve, 50));
		expect(handle.getSnapshot()).toMatchObject({ text: nextText, composing: true });
		expect(document.querySelector('.ll-performer-gutter-marker')).not.toBeNull();
		await expect
			.element(page.getByRole('button', { name: '+ Add section header' }))
			.not.toBeInTheDocument();

		textbox.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '´' }));
		await new Promise((resolve) => window.setTimeout(resolve, 20));
		await screen.rerender({ ...props, context: displayContext(nextText) });
		await new Promise((resolve) => window.setTimeout(resolve, 50));

		expect(document.querySelector('.ll-performer-gutter-marker')).not.toBeNull();
		await expect.element(page.getByRole('button', { name: '+ Add section header' })).toBeVisible();
		expect(handle.getSnapshot().text).toBe(nextText);
	});

	it('keeps every settled context decoration while a dead-key preedit is open', () => {
		const text = 'Intro line\n\n[Verse: Avery]\nhello!';
		const lyricFrom = text.indexOf('hello!');
		const roster = performers();
		const host = document.createElement('div');
		document.body.append(host);
		const instance = createLyricEditor(host, {
			initialText: text,
			initialSelection: { anchor: text.length, head: text.length },
			context: context({
				performers: roster,
				parsed: parseDocument(text),
				diagnostics: {
					revision: 0,
					items: [testDiagnostic({ from: lyricFrom, to: lyricFrom + 5 })]
				},
				voiceGroups: [
					{
						from: lyricFrom,
						to: lyricFrom + 'hello!'.length,
						group: { id: 'voice-avery', performerIds: ['avery'], styleSlot: 1 }
					}
				]
			}),
			callbacks: callbacks(),
			windowFind: false
		});

		try {
			instance.handle.previewAtomic?.({
				baseRevision: 0,
				edits: [{ from: lyricFrom, to: lyricFrom + 5, insert: 'Hello' }]
			});
			for (const selector of [
				'.ll-fix-preview-insert',
				'.ll-diagnostic-range',
				'.ll-performer-gutter-marker',
				'.ll-syntax-dim',
				'.ll-section-ghost-button'
			]) {
				expect(
					host.querySelector(selector),
					`missing ${selector} before composition`
				).not.toBeNull();
			}

			instance.view.contentDOM.dispatchEvent(
				new CompositionEvent('compositionstart', { bubbles: true })
			);
			instance.view.dispatch({
				changes: { from: text.length, to: text.length, insert: '´' }
			});

			expect(instance.handle.getSnapshot()).toMatchObject({
				text: `${text}´`,
				composing: true
			});
			for (const selector of [
				'.ll-fix-preview-insert',
				'.ll-diagnostic-range',
				'.ll-performer-gutter-marker',
				'.ll-syntax-dim',
				'.ll-section-ghost-button'
			]) {
				expect(host.querySelector(selector), `lost ${selector} during composition`).not.toBeNull();
			}
		} finally {
			instance.destroy();
			host.remove();
		}
	});

	it('mirrors a performer renamed in one header into the other headers', async () => {
		const text = [
			'[Verse 1: Avery]',
			'Avery opens the song',
			'',
			'[Chorus: Avery & Blair]',
			'Both of them together'
		].join('\n');
		const { handle, editorCallbacks } = await mountEditor({
			text,
			displayContext: context({ performers: performers() })
		});

		handle.setSelection({ anchor: 15, head: 15 });
		handle.focus();
		await userEvent.keyboard('n');

		expect(handle.getSnapshot().text).toBe(
			text.replace('[Verse 1: Avery]', '[Verse 1: Averyn]').replace('Avery &', 'Averyn &')
		);
		expect(editorCallbacks.onPerformerRenamed).toHaveBeenCalledWith(
			expect.objectContaining({
				performerId: 'avery',
				previousName: 'Avery',
				displayName: 'Averyn'
			})
		);
		expect(editorCallbacks.onAnnouncement).toHaveBeenCalledWith(
			'Renaming Avery in 1 other header. Undo and Only this header are beside the header.'
		);
		// The consequence is on screen beside the header that was typed in.
		const receipt = document.querySelector('.cm-line .ll-rename-receipt');
		expect(receipt?.closest('.cm-line')?.textContent).toContain('[Verse 1: Averyn]');
		expect(receipt?.querySelector('.ll-rename-receipt-text')?.textContent).toBe(
			'Renamed Avery to Averyn in 1 other header.'
		);

		// The mirrored headers are part of the same history event.
		handle.undo();
		expect(handle.getSnapshot().text).toBe(text);
		expect(document.querySelector('.ll-rename-receipt')).toBeNull();
	});

	it('renames a performer no other header names without a receipt or an announcement', async () => {
		const text = ['[Verse 1: Avery]', 'Avery opens the song', '', '[Chorus: Blair]', 'Again'].join(
			'\n'
		);
		const { handle, editorCallbacks } = await mountEditor({
			text,
			displayContext: context({ performers: performers() })
		});

		handle.setSelection({ anchor: 15, head: 15 });
		handle.focus();
		await userEvent.keyboard('n');

		expect(handle.getSnapshot().text).toBe(text.replace('[Verse 1: Avery]', '[Verse 1: Averyn]'));
		// The roster still follows the name.
		expect(editorCallbacks.onPerformerRenamed).toHaveBeenCalledWith(
			expect.objectContaining({
				performerId: 'avery',
				previousName: 'Avery',
				displayName: 'Averyn'
			})
		);
		// No other header changed: nothing to report, and nothing to answer.
		expect(document.querySelector('.ll-rename-receipt')).toBeNull();
		expect(editorCallbacks.onAnnouncement).not.toHaveBeenCalledWith(
			expect.stringContaining('other header')
		);
	});

	it('ends the first line where the floating action tray begins', async () => {
		// The shell measures the tray and hands its width down (`Workspace.svelte`).
		const root = document.documentElement;
		root.style.setProperty('--editor-actions-width', '168px');
		try {
			const { handle } = await mountEditor({
				text: ['[Verse 1: Avery]', 'Avery opens the song', '', '[Chorus: Avery]', 'Again'].join(
					'\n'
				),
				displayContext: context({ performers: performers() })
			});
			handle.setSelection({ anchor: 15, head: 15 });
			handle.focus();
			await userEvent.keyboard('n');

			const receipt = document.querySelector<HTMLElement>('.cm-line .ll-rename-receipt')!;
			const [first, second] = [...document.querySelectorAll<HTMLElement>('.cm-line')];
			expect(receipt.closest('.cm-line')).toBe(first);
			const room = parseFloat(getComputedStyle(first).paddingInlineEnd);
			// The tray's width and its inset on either side.
			expect(room).toBeGreaterThan(168);
			expect(receipt.getBoundingClientRect().right).toBeLessThanOrEqual(
				first.getBoundingClientRect().right - room + 0.5
			);
			// A line the tray does not float beside keeps its whole measure.
			expect(parseFloat(getComputedStyle(second).paddingInlineEnd)).toBeLessThan(room);
		} finally {
			root.style.removeProperty('--editor-actions-width');
		}
	});

	it('keeps the rename receipt until the next edit and answers Only this header', async () => {
		const text = [
			'[Verse 1: Avery]',
			'Avery opens the song',
			'',
			'[Chorus: Avery & Blair]',
			'Both of them together'
		].join('\n');
		const { handle, editorCallbacks } = await mountEditor({
			text,
			displayContext: context({ performers: performers() })
		});
		handle.setSelection({ anchor: 15, head: 15 });
		handle.focus();
		await userEvent.keyboard('n');

		// Moving the caret away ends the rename, and the receipt stays.
		handle.setSelection({ anchor: text.length + 2, head: text.length + 2 });
		await expect
			.element(page.getByText('Renamed Avery to Averyn in 1 other header.'))
			.toBeVisible();
		await expect
			.element(page.getByRole('button', { name: 'Undo rename', exact: true }))
			.toBeVisible();

		await userEvent.click(page.getByRole('button', { name: 'Only this header', exact: true }));
		expect(handle.getSnapshot().text).toBe(text.replace('[Verse 1: Avery]', '[Verse 1: Averyn]'));
		expect(document.querySelector('.ll-rename-receipt')).toBeNull();
		expect(editorCallbacks.onPerformerRenamed).toHaveBeenLastCalledWith(
			expect.objectContaining({ performerId: 'avery', displayName: 'Avery' })
		);
		expect(editorCallbacks.onAnnouncement).toHaveBeenLastCalledWith(
			'Only this header reads Averyn. Avery is back in 1 other header.'
		);
	});

	it('takes a typed rename back from its receipt and drops the receipt at the next edit', async () => {
		const text = [
			'[Verse 1: Avery]',
			'Avery opens the song',
			'',
			'[Chorus: Avery & Blair]',
			'Both of them together'
		].join('\n');
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers() })
		});
		handle.setSelection({ anchor: 15, head: 15 });
		handle.focus();
		await userEvent.keyboard('n');
		await userEvent.click(page.getByRole('button', { name: 'Undo rename', exact: true }));
		expect(handle.getSnapshot().text).toBe(text);

		handle.setSelection({ anchor: 15, head: 15 });
		handle.focus();
		await userEvent.keyboard('n');
		expect(document.querySelector('.ll-rename-receipt')).not.toBeNull();
		handle.setSelection({ anchor: 20, head: 20 });
		await userEvent.keyboard('x');
		expect(document.querySelector('.ll-rename-receipt')).toBeNull();
		expect(handle.getSnapshot().text).toContain('[Chorus: Averyn & Blair]');
	});

	it('reassigns one header when the typed name is another performer', async () => {
		const text = [
			'[Verse 1: Avery]',
			'Avery opens the song',
			'',
			'[Chorus: Avery & Blair]',
			'Both of them together'
		].join('\n');
		const { handle, editorCallbacks } = await mountEditor({
			text,
			displayContext: context({ performers: performers() })
		});
		handle.setSelection({ anchor: 10, head: 15 });
		handle.focus();
		await userEvent.keyboard('Blair');

		expect(handle.getSnapshot().text).toBe(text.replace('[Verse 1: Avery]', '[Verse 1: Blair]'));
		expect(editorCallbacks.onPerformerRenamed).toHaveBeenLastCalledWith(
			expect.objectContaining({ performerId: 'avery', displayName: 'Avery' })
		);
		const receipt = document.querySelector('.ll-rename-receipt');
		expect(receipt?.textContent).toBe('Blair is already a performer, so only this header changed.');
		expect(receipt?.querySelector('button')).toBeNull();
	});

	it("carries an ad-lib's singer through cut, copy and paste", async () => {
		const text = [
			'[Verse 1: Avery & <i>Blair</i>]',
			'First line (<i>Hey</i>)',
			'Second line',
			'',
			'[Verse 2: Avery]',
			'Third line'
		].join('\n');
		const adLib = ' (<i>Hey</i>)';
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers() })
		});
		const content = document.querySelector('.cm-content')!;
		const send = (type: 'cut' | 'copy' | 'paste', clipboardData: DataTransfer) =>
			content.dispatchEvent(
				new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true })
			);
		const caretAfter = (needle: string) => {
			const at = handle.getSnapshot().text.indexOf(needle) + needle.length;
			handle.setSelection({ anchor: at, head: at });
		};

		// Cut: the header drops the voice with its last lyrics, as before.
		const from = text.indexOf(adLib);
		handle.setSelection({ anchor: from, head: from + adLib.length });
		handle.focus();
		const cut = new DataTransfer();
		send('cut', cut);
		expect(cut.getData('text/plain')).toBe(adLib);
		const taken = text.replace(adLib, '').replace(' & <i>Blair</i>', '');
		expect(handle.getSnapshot().text).toBe(taken);

		// Paste in the same section: the name comes back in the same step.
		caretAfter('Second line');
		send('paste', cut);
		expect(handle.getSnapshot().text).toBe(
			text.replace(adLib, '').replace('Second line', `Second line${adLib}`)
		);
		handle.undo();
		expect(handle.getSnapshot().text).toBe(taken);

		// Paste in another section: its legend names the voice.
		caretAfter('Third line');
		send('paste', cut);
		expect(handle.getSnapshot().text).toContain('[Verse 2: Avery & <i>Blair</i>]');
		expect(handle.getSnapshot().text).toContain('[Verse 1: Avery]');

		// A copy carries the voice too and leaves its own section alone.
		const moved = handle.getSnapshot().text;
		const copyFrom = moved.indexOf(adLib);
		handle.setSelection({ anchor: copyFrom, head: copyFrom + adLib.length });
		const copy = new DataTransfer();
		send('copy', copy);
		caretAfter('Second line');
		send('paste', copy);
		expect(handle.getSnapshot().text).toContain('[Verse 1: Avery & <i>Blair</i>]');
		expect(handle.getSnapshot().text).toContain('[Verse 2: Avery & <i>Blair</i>]');
	});

	it('names nobody for an ad-lib pasted from somewhere else, and carries a line cut whole', async () => {
		const text = [
			'[Verse 1: Avery & <i>Blair</i>]',
			'First line (<i>Hey</i>)',
			'Second line',
			'',
			'[Verse 2: Avery]',
			'Third line'
		].join('\n');
		const adLib = ' (<i>Hey</i>)';
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers() })
		});
		const content = document.querySelector('.cm-content')!;
		const send = (type: 'cut' | 'copy' | 'paste', clipboardData: DataTransfer) =>
			content.dispatchEvent(
				new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true })
			);
		const caretAfter = (needle: string) => {
			const at = handle.getSnapshot().text.indexOf(needle) + needle.length;
			handle.setSelection({ anchor: at, head: at });
		};

		// The copy says who sang it in its own flavor, and nowhere else.
		const from = text.indexOf(adLib);
		handle.setSelection({ anchor: from, head: from + adLib.length });
		handle.focus();
		const copied = new DataTransfer();
		send('copy', copied);
		expect(copied.getData('text/plain')).toBe(adLib);
		expect(metadataFromClipboardHtml(copied.getData('text/html'))?.voices).toEqual([
			{ slot: 2, raw: '<i>Blair</i>', name: 'Blair' }
		]);

		// The same words copied on another page bring no singer with them.
		const foreign = new DataTransfer();
		foreign.setData('text/plain', adLib);
		caretAfter('Third line');
		send('paste', foreign);
		expect(handle.getSnapshot().text).toBe(`${text}${adLib}`);
		handle.undo();
		expect(handle.getSnapshot().text).toBe(text);

		// Nothing selected: the cut takes the caret's line, and its singer.
		caretAfter('First line');
		const line = new DataTransfer();
		send('cut', line);
		expect(line.getData('text/plain')).toBe('First line (<i>Hey</i>)');
		expect(handle.getSnapshot().text).toBe(
			['[Verse 1: Avery]', 'Second line', '', '[Verse 2: Avery]', 'Third line'].join('\n')
		);
		caretAfter('Third');
		send('paste', line);
		expect(handle.getSnapshot().text).toBe(
			[
				'[Verse 1: Avery]',
				'Second line',
				'',
				'[Verse 2: Avery & <i>Blair</i>]',
				'First line (<i>Hey</i>)',
				'Third line'
			].join('\n')
		);
	});

	it('applies a different performer to a whole section without renaming the previous voice', async () => {
		const text = '[Verse 1: Avery]\nFirst line\n\n[Verse 2: Avery]\nSecond line';
		const from = text.indexOf('Second line');
		const roster = performers();
		const editorCallbacks: LyricEditorCallbacks = {
			...callbacks(),
			createPerformerEdit(choice) {
				const result = assignVoiceGroup({
					revision: 0,
					text,
					document: parseDocument(text),
					roster,
					selection: { anchor: choice.range.from, head: choice.range.to },
					performerIds: choice.performerIds
				});
				if (result.status !== 'applied') throw new Error(result.reason);
				return result.edit;
			}
		};
		const { handle } = await mountEditor({
			text,
			displayContext: context({
				performers: roster,
				parsed: parseDocument(text),
				voiceGroups: [
					{
						from,
						to: text.length,
						group: { id: 'voice-avery', performerIds: ['avery'], styleSlot: 1 }
					}
				]
			}),
			editorCallbacks
		});

		handle.setSelection({ anchor: from, head: text.length });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');
		const avery = page.getByRole('button', { name: /Avery/u });
		await expect.element(avery).toHaveAttribute('aria-pressed', 'true');
		await userEvent.click(avery);
		await userEvent.click(page.getByRole('button', { name: /Blair/u }));
		await userEvent.click(page.getByRole('button', { name: /^Apply/u }));

		expect(handle.getSnapshot().text).toBe(text.replace('[Verse 2: Avery]', '[Verse 2: Blair]'));
		expect(editorCallbacks.onPerformerRenamed).not.toHaveBeenCalled();
		expect(editorCallbacks.onAnnouncement).not.toHaveBeenCalledWith(
			expect.stringContaining('Renaming')
		);
		handle.undo();
		expect(handle.getSnapshot().text).toBe(text);
	});

	it('opens assignment for a pointer selection of lyric text', async () => {
		const { handle } = await mountEditor({
			text: '[Verse]\nHello world',
			displayContext: context({ performers: performers() })
		});

		await page.getByText('Hello world').dblClick();

		await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
		const { selection } = handle.getSnapshot();
		expect(selection.anchor).not.toBe(selection.head);
	});

	it('reopens assignment when the same text is selected again after cancelling', async () => {
		await mountEditor({
			text: '[Verse]\nHello world',
			displayContext: context({ performers: performers() })
		});
		const lyrics = page.getByText('Hello world');

		await lyrics.dblClick();
		await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
		await lyrics.click();
		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();

		// Leaving the range makes a later selection of it a new request. The old
		// dismissal used to survive this collapse and blacklist the range until the
		// document revision changed.
		await new Promise((resolve) => window.setTimeout(resolve, 100));
		await lyrics.dblClick();

		await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
	});

	// The card opened itself; nobody asked it for anything, and what it would
	// have taken the focus away from is the word the user just double-clicked,
	// which is very often a word they are about to type over. Taking the caret
	// out of the document sent that keystroke to the roster, where it did
	// nothing at all, and the way back was a second double-click that only
	// worked because it dismissed the card first.
	it('leaves the caret in the document, so typing replaces the word it opened over', async () => {
		const { handle } = await mountEditor({
			text: '[Verse]\nHello world',
			displayContext: context({ performers: performers() })
		});

		await page.getByText('Hello world').dblClick();
		await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();

		const chip = document.querySelector<HTMLElement>('[data-picker-chip]');
		expect(chip).not.toBe(document.activeElement);
		// A promise about Enter is only honest while the card holds the focus.
		expect(document.querySelector('.apply__key')).toBeNull();

		await userEvent.keyboard('x');

		expect(handle.getSnapshot().text).toBe('[Verse]\nHello x');
		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
	});

	it('ignores a programmatic selection', async () => {
		const { handle } = await mountEditor({
			text: '[Verse]\nHello world',
			displayContext: context({ performers: performers() })
		});

		handle.setSelection({ anchor: 8, head: 13 });
		await new Promise((resolve) => window.setTimeout(resolve, 100));

		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
	});

	// Shift-arrow is a step inside an edit far more often than it is a request,
	// so the card would open over the caret in the middle of one. The keyboard
	// keeps the explicit way in that the test below pins.
	it('ignores a keyboard selection', async () => {
		const { handle } = await mountEditor({
			text: '[Verse]\nHello world',
			displayContext: context({ performers: performers() })
		});

		handle.setSelection({ anchor: 8, head: 8 });
		handle.focus();
		await userEvent.keyboard('{Shift>}{ArrowRight}{ArrowRight}{/Shift}');
		await new Promise((resolve) => window.setTimeout(resolve, 100));

		expect(handle.getSnapshot().selection).toEqual({ anchor: 8, head: 10 });
		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
	});

	// The header holds the legend the assignment would be written into, so a
	// selection inside it names no passage anybody sings.
	it('ignores a pointer selection inside a section header', async () => {
		await mountEditor({
			text: '[Verse]\nHello world',
			displayContext: context({ performers: performers() })
		});

		await page.getByText('[Verse]').dblClick();
		await new Promise((resolve) => window.setTimeout(resolve, 100));

		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
	});

	it('still opens assignment explicitly with Alt+P for a programmatic selection', async () => {
		const { handle } = await mountEditor({
			text: '[Verse]\nHello world',
			displayContext: context({ performers: performers() })
		});

		handle.setSelection({ anchor: 8, head: 13 });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
	});

	// The press was aimed at this command, so it is answered rather than
	// silently ignored the way an uninvited pointer selection is.
	it('says why Alt+P assigns nothing on a selection that cannot take one', async () => {
		const { handle, editorCallbacks } = await mountEditor({
			text: 'Hello world',
			displayContext: context({ performers: performers() })
		});

		handle.setSelection({ anchor: 0, head: 5 });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
		expect(editorCallbacks.onAnnouncement).toHaveBeenCalledWith(
			'Performers are assigned to lyric lines within one section that has a header.'
		);
	});

	it('preselects the performer covering the selection and submits an empty group to remove it', async () => {
		const text = '[Verse: Avery & <i>Blair</i>]\n<i>First line\nSecond line</i>';
		const from = text.indexOf('First line');
		const to = text.indexOf('Second line') + 'Second line'.length;
		const createPerformerEdit = vi.fn();
		const editorCallbacks: LyricEditorCallbacks = {
			...callbacks(),
			createPerformerEdit
		};
		const { handle } = await mountEditor({
			text,
			displayContext: context({
				performers: performers(),
				// The parse routes the pre-selection through the transform's own
				// `assignmentSelectionRange` rather than the raw-range fallback.
				parsed: parseDocument(text),
				voiceGroups: [
					{
						from,
						to,
						group: { id: 'voice-blair', performerIds: ['blair'], styleSlot: 2 }
					}
				]
			}),
			editorCallbacks
		});

		handle.setSelection({ anchor: from, head: to });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		const blair = page.getByRole('button', { name: /Blair/u });
		await expect.element(blair).toHaveAttribute('aria-pressed', 'true');
		await userEvent.keyboard('{ArrowRight} ');
		await expect.element(blair).toHaveAttribute('aria-pressed', 'false');
		await userEvent.click(page.getByRole('button', { name: /Remove formatting/u }));

		expect(createPerformerEdit).toHaveBeenCalledWith({
			range: { from, to },
			performerIds: []
		});
	});

	// Assigning part of an unlabelled section used to write `[Verse: <i>Blair</i>]`
	// on its own, a legend that does not begin at plain, which the linter flags
	// the next tick and cannot fix, because nothing in the document says who sings
	// the lines left behind. The picker asks before it writes.
	it('asks who sings the rest before opening a legend at italic', async () => {
		const text = '[Verse]\nFirst line\nSecond line';
		const from = text.indexOf('Second line');
		const to = from + 'Second line'.length;
		const createPerformerEdit = vi.fn();
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers(), parsed: parseDocument(text) }),
			editorCallbacks: { ...callbacks(), createPerformerEdit }
		});

		handle.setSelection({ anchor: from, head: to });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		await expect.element(page.getByText('Who sings this?')).toBeVisible();
		await userEvent.click(page.getByRole('button', { name: /Blair/u }));
		await userEvent.click(page.getByRole('button', { name: /Next/u }));

		expect(createPerformerEdit).not.toHaveBeenCalled();
		// The second question names its section and repeats the first answer:
		// the card has left the lines, and the question must not rest on memory.
		await expect.element(page.getByText('Who sings the rest of Verse?')).toBeVisible();
		const answered = document.querySelector('.picker__answered');
		expect(answered?.textContent?.replace(/\s+/gu, ' ').trim()).toBe('Blair sings “Second line”');
		await userEvent.click(page.getByRole('button', { name: /Avery/u }));
		await userEvent.click(page.getByRole('button', { name: /Apply/u }));

		expect(createPerformerEdit).toHaveBeenCalledWith({
			range: { from, to },
			performerIds: ['blair'],
			sectionPerformerIds: ['avery']
		});
	});

	// One singer for a whole section is the commonest answer, so it is one
	// press at the first question and never a second question.
	it('gives the whole section to the chosen voice in one press', async () => {
		const text = '[Verse]\nFirst line\nSecond line';
		const from = text.indexOf('Second line');
		const to = from + 'Second line'.length;
		const createPerformerEdit = vi.fn();
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers(), parsed: parseDocument(text) }),
			editorCallbacks: { ...callbacks(), createPerformerEdit }
		});

		handle.setSelection({ anchor: from, head: to });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		const whole = page.getByRole('button', { name: 'Whole section', exact: true });
		// Nobody is chosen yet, so there is no one to give the section to.
		await expect.element(whole).toBeDisabled();
		await userEvent.click(page.getByRole('button', { name: /Blair/u }));
		await userEvent.click(whole);

		expect(createPerformerEdit).toHaveBeenCalledExactlyOnceWith({
			range: { from, to },
			performerIds: ['blair'],
			sectionPerformerIds: ['blair']
		});
		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
	});

	it('offers Whole section only where a second question would follow', async () => {
		const text = '[Verse: Avery]\nFirst line\nSecond line';
		const from = text.indexOf('Second line');
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers(), parsed: parseDocument(text) })
		});

		handle.setSelection({ anchor: from, head: from + 'Second line'.length });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
		expect(document.querySelector('.whole-section')).toBeNull();
	});

	// The second question is about every line of the section, so the card that
	// asks it stands beside the section and covers none of it.
	it('opens the second question clear of the lines it asks about', async () => {
		const text = `Intro line\n\n[Verse]\n${Array.from({ length: 6 }, (_, index) => `Verse line ${index + 1}`).join('\n')}\n\n[Chorus]\nChorus line`;
		const from = text.indexOf('Verse line 3');
		const to = from + 'Verse line 3'.length;
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers(), parsed: parseDocument(text) })
		});

		handle.setSelection({ anchor: from, head: to });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');
		await userEvent.click(page.getByRole('button', { name: /Blair/u }));
		await userEvent.click(page.getByRole('button', { name: /Next/u }));
		await expect.element(page.getByText('Who sings the rest of Verse?')).toBeVisible();

		await vi.waitFor(() => {
			const card = document.querySelector<HTMLElement>('.picker')!.getBoundingClientRect();
			const lines = [...document.querySelectorAll<HTMLElement>('.cm-line')].filter((line) =>
				/^(?:\[Verse\]|Verse line \d)$/u.test(line.textContent ?? '')
			);
			expect(lines).toHaveLength(7);
			for (const line of lines) {
				const box = line.getBoundingClientRect();
				expect(card.bottom <= box.top || card.top >= box.bottom).toBe(true);
			}
		});
	});

	// A bare caret names no passage, so it asks about its section, and the one
	// answer is written into the header.
	it('asks who sings the section for a bare caret and writes its header', async () => {
		const text = '[Verse]\nFirst line\nSecond line\n\n[Verse]\nThird line';
		const caret = text.indexOf('Third') + 2;
		const createPerformerLegendEdit = vi.fn();
		const createPerformerEdit = vi.fn();
		const { handle, editorCallbacks } = await mountEditor({
			text,
			displayContext: context({ performers: performers(), parsed: parseDocument(text) }),
			editorCallbacks: { ...callbacks(), createPerformerLegendEdit, createPerformerEdit }
		});

		handle.setSelection({ anchor: caret, head: caret });
		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}p{/Alt}{/Control}');

		// Named as the Linking panel names it, so the second of two verses is
		// told apart from the first.
		await expect.element(page.getByText('Who sings Verse 2?')).toBeVisible();
		expect(editorCallbacks.onAnnouncement).not.toHaveBeenCalled();
		// One question, so no step bar, no second step and no unknown voices.
		expect(document.querySelector('.picker__steps')).toBeNull();
		expect(document.querySelector('.whole-section')).toBeNull();
		expect(document.querySelector('.unknown-voice')).toBeNull();
		await expect.element(page.getByRole('button', { name: /Apply/u })).toBeDisabled();

		await userEvent.keyboard(' {Enter}');

		expect(createPerformerLegendEdit).toHaveBeenCalledExactlyOnceWith({
			sectionFrom: text.lastIndexOf('[Verse]'),
			assignments: [{ styleSlot: 1, performerIds: ['avery'] }],
			unwrapSlots: []
		});
		expect(createPerformerEdit).not.toHaveBeenCalled();
		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
	});

	it('lights the section voice already written and waits for a different answer', async () => {
		const text = '[Verse: Avery]\nFirst line';
		const header = '[Verse: Avery]';
		const { handle } = await mountEditor({
			text,
			displayContext: context({
				performers: performers(),
				parsed: parseDocument(text),
				voiceGroups: [
					{
						from: header.indexOf('Avery'),
						to: header.indexOf('Avery') + 'Avery'.length,
						legend: true,
						group: { id: 'avery', performerIds: ['avery'], styleSlot: 1 }
					}
				]
			})
		});

		handle.setSelection({ anchor: text.length, head: text.length });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		await expect.element(page.getByText('Who sings Verse?')).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: /Avery/u }))
			.toHaveAttribute('aria-pressed', 'true');
		// Re-applying the name already there would write nothing.
		await expect.element(page.getByRole('button', { name: /Apply/u })).toBeDisabled();
		await userEvent.click(page.getByRole('button', { name: /Blair/u }));
		await expect.element(page.getByRole('button', { name: /Apply/u })).toBeEnabled();
	});

	// The other honest answer: name them later, and take the warning until then.
	it('commits the selection alone when the section voice is named later', async () => {
		const text = '[Verse]\nFirst line\nSecond line';
		const from = text.indexOf('Second line');
		const to = from + 'Second line'.length;
		const createPerformerEdit = vi.fn();
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers(), parsed: parseDocument(text) }),
			editorCallbacks: { ...callbacks(), createPerformerEdit }
		});

		handle.setSelection({ anchor: from, head: to });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');
		await userEvent.click(page.getByRole('button', { name: /Blair/u }));
		await userEvent.click(page.getByRole('button', { name: /Next/u }));
		await userEvent.click(page.getByRole('button', { name: /Skip/u }));

		expect(createPerformerEdit).toHaveBeenCalledWith({
			range: { from, to },
			performerIds: ['blair']
		});
	});

	// A distinct voice with nobody to name it yet: the unknown chips are whole
	// answers, so one press wraps the selection and skips the two-voice flow:
	// nothing is written to the header, so there is no second question to ask.
	it('applies an unknown voice in one press, existing slot or a fresh one', async () => {
		const text = '[Verse]\n<i>Ayy</i> hello\nSecond line';
		const from = text.indexOf('Second line');
		const to = from + 'Second line'.length;
		const createUnknownVoiceEdit = vi.fn();
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers(), parsed: parseDocument(text) }),
			editorCallbacks: { ...callbacks(), createUnknownVoiceEdit }
		});

		handle.setSelection({ anchor: from, head: to });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		// The two-voice flow is armed for a named answer, and the unknown chip
		// steps past it, because an unknown writes no legend.
		await expect.element(page.getByText('Who sings this?')).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Use new unknown voice' })).toBeVisible();
		await userEvent.click(page.getByRole('button', { name: 'Use unknown italic voice' }));

		expect(createUnknownVoiceEdit).toHaveBeenCalledWith({ range: { from, to }, styleSlot: 2 });
		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
	});

	it('offers no unknown chips on the rest-of-section question', async () => {
		const text = '[Verse]\nFirst line\nSecond line';
		const from = text.indexOf('Second line');
		const to = from + 'Second line'.length;
		const { handle } = await mountEditor({
			text,
			displayContext: context({ performers: performers(), parsed: parseDocument(text) }),
			editorCallbacks: { ...callbacks(), createUnknownVoiceEdit: vi.fn() }
		});

		handle.setSelection({ anchor: from, head: to });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');
		await expect.element(page.getByRole('button', { name: 'Use new unknown voice' })).toBeVisible();
		await userEvent.click(page.getByRole('button', { name: /Blair/u }));
		await userEvent.click(page.getByRole('button', { name: /Next/u }));

		await expect.element(page.getByText('Who sings the rest of Verse?')).toBeVisible();
		expect(document.querySelector('.unknown-voice')).toBeNull();
	});

	it('shows that the plain main performer has no formatting to remove', async () => {
		const text = '[Verse: Avery]\nAvery stays plain';
		const from = text.indexOf('Avery stays plain');
		const to = from + 'Avery stays plain'.length;
		const createPerformerEdit = vi.fn();
		const { handle } = await mountEditor({
			text,
			displayContext: context({
				performers: performers(),
				voiceGroups: [
					{
						from,
						to,
						group: { id: 'voice-avery', performerIds: ['avery'], styleSlot: 1 }
					}
				]
			}),
			editorCallbacks: {
				...callbacks(),
				createPerformerEdit
			}
		});

		handle.setSelection({ anchor: from, head: to });
		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');
		await expect.element(page.getByRole('button', { name: /^Apply/u })).toBeDisabled();
		await userEvent.keyboard(' ');

		await expect.element(page.getByRole('button', { name: 'Already plain text' })).toBeDisabled();
		await expect
			.element(page.getByRole('button', { name: /Remove formatting/u }))
			.not.toBeInTheDocument();
		expect(createPerformerEdit).not.toHaveBeenCalled();
	});

	it('keeps F2 diagnostic navigation visible when a performer roster exists', async () => {
		const issue = testDiagnostic();
		const { handle } = await mountEditor({
			text: 'hello world',
			selection: { anchor: 6, head: 6 },
			displayContext: context({
				performers: performers(),
				diagnostics: { revision: 0, items: [issue] }
			})
		});

		handle.focus();
		await userEvent.keyboard('{F2}');

		const popover = page.getByRole('dialog', { name: 'Diagnostic details' });
		await expect.element(popover).toBeVisible();
		await expect.element(popover).toHaveFocus();
		await expect.element(page.getByText('Test issue')).toBeVisible();
		await expect
			.element(page.getByRole('dialog', { name: 'Assign performers' }))
			.not.toBeInTheDocument();
	});

	it('assigns both the section voice and unresolved styled voice from the diagnostic', async () => {
		const text = '[Verse: Avery]\nAvery leads\n<i>Blair answers</i>';
		const styledFrom = text.indexOf('<i>');
		const styledTo = text.indexOf('</i>') + '</i>'.length;
		const legendFrom = text.indexOf('Avery');
		const createPerformerLegendEdit = vi.fn();
		const issue = testDiagnostic({
			ruleId: 'performer.inline-mismatch',
			from: styledFrom,
			to: styledTo,
			message: 'The section header does not name this italic or bold voice.'
		});
		const editorCallbacks: LyricEditorCallbacks = {
			...callbacks(),
			createPerformerLegendEdit
		};
		const { handle } = await mountEditor({
			text,
			displayContext: context({
				performers: performers(),
				diagnostics: { revision: 0, items: [issue] },
				voiceGroups: [
					{
						from: legendFrom,
						to: legendFrom + 'Avery'.length,
						group: { id: 'voice-avery', performerIds: ['avery'], styleSlot: 1 },
						legend: true
					}
				]
			}),
			editorCallbacks
		});

		handle.focus();
		await userEvent.keyboard('{F2}');
		await userEvent.click(page.getByRole('button', { name: 'Assign section performers' }));

		await expect.element(page.getByText('General section voice')).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: /Avery/u }))
			.toHaveAttribute('aria-pressed', 'true');
		await userEvent.click(page.getByRole('button', { name: /Next/u }));

		await expect.element(page.getByText('Styled passage')).toBeVisible();
		await userEvent.click(page.getByRole('button', { name: /Blair/u }));
		await userEvent.click(page.getByRole('button', { name: /^Apply/u }));

		expect(createPerformerLegendEdit).toHaveBeenCalledWith({
			sectionFrom: 0,
			assignments: [
				{ styleSlot: 1, performerIds: ['avery'] },
				{ styleSlot: 2, performerIds: ['blair'] }
			],
			unwrapSlots: []
		});
	});

	it('opens the section picker from the popover, as the linter panel card does', async () => {
		// Parity: a headerless section offers the same guided action wherever its
		// diagnostic is shown, and the popover hands off to the picker in place.
		const text = 'Snow on the wire';
		const issue = testDiagnostic({
			ruleId: 'section.header-missing',
			from: 0,
			to: 0,
			message: 'This lyric section has no header.'
		});
		const { handle } = await mountEditor({
			text,
			displayContext: context({ diagnostics: { revision: 0, items: [issue] } })
		});

		handle.focus();
		await userEvent.keyboard('{F2}');
		await userEvent.click(page.getByRole('button', { name: 'Choose header' }));

		await expect.element(page.getByRole('dialog', { name: 'Add section header' })).toBeVisible();
		// The popover made way for the picker rather than stacking behind it.
		await expect
			.element(page.getByRole('dialog', { name: 'Diagnostic details' }))
			.not.toBeInTheDocument();
	});

	it('assigns a styled-only section in one step and drops its formatting', async () => {
		// Nothing in the section is plain, so there is no voice to differentiate
		// from: the styled voice is the section's voice, and keeping the wrappers
		// would only leave an italic legend group with no plain group ahead of it.
		const text = '[Intro]\nSnow keeps falling\n\n[Verse]\n<i>Blair sings through the snow</i>';
		const sectionFrom = text.indexOf('[Verse]');
		const styledFrom = text.indexOf('<i>');
		const styledTo = text.indexOf('</i>') + '</i>'.length;
		const createPerformerLegendEdit = vi.fn();
		const issue = testDiagnostic({
			ruleId: 'performer.inline-mismatch',
			from: styledFrom,
			to: styledTo,
			message: 'The section header does not name this italic or bold voice.'
		});
		const editorCallbacks: LyricEditorCallbacks = {
			...callbacks(),
			createPerformerLegendEdit
		};
		const { handle } = await mountEditor({
			text,
			displayContext: context({
				performers: performers(),
				diagnostics: { revision: 0, items: [issue] }
			}),
			editorCallbacks
		});

		handle.focus();
		await userEvent.keyboard('{F2}');
		await userEvent.click(page.getByRole('button', { name: 'Assign section performers' }));

		await expect.element(page.getByText('Section voice · formatting removed')).toBeVisible();
		await expect.element(page.getByText('General section voice')).not.toBeInTheDocument();
		await userEvent.click(page.getByRole('button', { name: /Blair/u }));
		await userEvent.click(page.getByRole('button', { name: /^Apply/u }));

		expect(createPerformerLegendEdit).toHaveBeenCalledWith({
			sectionFrom,
			assignments: [{ styleSlot: 1, performerIds: ['blair'] }],
			unwrapSlots: [2]
		});
	});

	// A hover owns its popover and nothing else. Review opens the row the shell
	// is told about, so a pointer resting on its way across the lyrics would
	// take the panel off the finding being read.
	it('shows a hovered diagnostic in place and tells the shell only about a press', async () => {
		const issue = testDiagnostic({ from: 0, to: 5 });
		const other = testDiagnostic({ from: 6, to: 11, message: 'The other issue' });
		const editorCallbacks = callbacks();
		await mountEditor({
			text: 'hello world',
			displayContext: context({
				diagnostics: { revision: 0, items: [issue, other] }
			}),
			editorCallbacks
		});
		const underline = document.querySelector<HTMLElement>('.ll-diagnostic-range');
		const badge = document.querySelector<HTMLElement>('.ll-diagnostic-badge');
		if (!underline || !badge) {
			throw new Error('Diagnostic underline or badge was not rendered.');
		}

		await userEvent.hover(underline);

		await expect.element(page.getByText('Test issue', { exact: true })).toBeVisible();
		expect(editorCallbacks.onDiagnosticHighlight).not.toHaveBeenCalled();
		expect(editorCallbacks.onDiagnosticActivate).not.toHaveBeenCalled();

		// The badge serves the same wait, and a rest on it is no more a press.
		badge.dispatchEvent(new MouseEvent('mouseenter'));
		await new Promise((resolve) => setTimeout(resolve, 600));
		expect(editorCallbacks.onDiagnosticHighlight).not.toHaveBeenCalled();

		badge.click();
		const item = [
			...document.querySelectorAll<HTMLButtonElement>('.ll-diagnostic-cluster-item')
		].find((candidate) => candidate.textContent === 'Warning: The other issue');
		if (!item) {
			throw new Error('Cluster menu item was not rendered.');
		}
		item.click();

		await expect.element(page.getByText('The other issue', { exact: true })).toBeVisible();
		expect(editorCallbacks.onDiagnosticHighlight).toHaveBeenCalledExactlyOnceWith(other);
		// Opening the card, never navigation: the shell reveals a diagnostic by
		// scrolling its line to the upper third, which would drag the text just
		// pressed away.
		expect(editorCallbacks.onDiagnosticActivate).not.toHaveBeenCalled();
	});

	it('makes a blank-line diagnostic visible and hoverable before it is selected', async () => {
		const issue = testDiagnostic({
			ruleId: 'section.header-missing',
			from: 15,
			to: 15,
			message: 'This lyric section has no header.'
		});
		issue.relatedRanges = [{ from: 14, to: 15 }];
		issue.fixes = [
			{
				kind: 'preview',
				label: 'Remove blank line',
				edit: { baseRevision: 0, edits: [{ from: 14, to: 15, insert: '' }] }
			}
		];
		const editorCallbacks = callbacks();
		const { handle } = await mountEditor({
			text: '[Verse]\nFirst\n\nSecond',
			displayContext: context({
				diagnostics: { revision: 0, items: [issue] }
			}),
			editorCallbacks
		});

		const lines = [...document.querySelectorAll('.cm-line')];
		const marker = document.querySelector<HTMLElement>('.ll-diagnostic-blank-line');
		expect(marker?.closest('.cm-line')).toBe(lines[2]);
		expect(marker?.textContent).toBe('↵');

		await userEvent.hover(marker!);

		await expect.element(page.getByText(issue.message, { exact: true })).toBeVisible();

		const preview = document.querySelector<HTMLElement>('.ll-fix-preview-blank-line');
		if (!preview) {
			throw new Error('Blank-line fix preview was not rendered.');
		}
		handle.setSelection({ anchor: issue.from, head: issue.to });
		expect(document.querySelector('.ll-diagnostic-blank-line')).toBe(marker);
		expect(getComputedStyle(marker!).display).toBe('inline-block');
		expect(getComputedStyle(preview).display).toBe('none');

		await userEvent.keyboard('{Escape}');
		await expect.element(page.getByText(issue.message, { exact: true })).not.toBeInTheDocument();
		await userEvent.hover(marker!);

		await expect.element(page.getByText(issue.message, { exact: true })).toBeVisible();
	});

	it('underlines and highlights every range described by one diagnostic', async () => {
		const issue = testDiagnostic({ from: 0, to: 8 });
		issue.relatedRanges = [{ from: 14, to: 24 }];
		const { handle } = await mountEditor({
			text: '[Chorus]\nHold\n[Chorus 2]',
			displayContext: context({
				diagnostics: { revision: 0, items: [issue] }
			})
		});

		const underlines = () => [...document.querySelectorAll('.ll-diagnostic-range')];
		const underlinedText = () =>
			underlines()
				.map((range) => range.textContent)
				.join('');
		expect(underlinedText()).toBe('[Chorus][Chorus 2]');
		expect([
			...new Set(underlines().map((range) => range.getAttribute('data-ll-diagnostic-anchor')))
		]).toEqual(['0:8', '14:24']);

		const relatedUnderline = underlines().find(
			(range) => range.getAttribute('data-ll-diagnostic-anchor') === '14:24'
		);
		if (!relatedUnderline) throw new Error('Related diagnostic underline did not render.');
		await userEvent.hover(relatedUnderline);
		await expect.element(page.getByText(issue.message, { exact: true })).toBeVisible();
		const relatedRect = relatedUnderline.getBoundingClientRect();
		const popover = document.querySelector<HTMLElement>('.popover');
		if (!popover) throw new Error('Diagnostic popover did not render.');
		const anchoredBelow = popover.style.top.length > 0;
		expect(Number.parseFloat(anchoredBelow ? popover.style.top : popover.style.bottom)).toBeCloseTo(
			anchoredBelow ? relatedRect.bottom + 6 : window.innerHeight - relatedRect.top + 6,
			0
		);

		handle.setSelection({ anchor: issue.from, head: issue.to });
		expect(
			[...document.querySelectorAll('.ll-diagnostic-range--active')]
				.map((range) => range.textContent)
				.join('')
		).toBe('[Chorus][Chorus 2]');
	});

	it('edits at the tapped position instead of treating the first tap as a reveal', async () => {
		// Underlined text is still text: one tap puts the caret where it landed,
		// with no intervening step that has to be dismissed or repeated.
		const issue = testDiagnostic({ from: 0, to: 5 });
		const { handle } = await mountEditor({
			text: 'hello',
			displayContext: context({
				diagnostics: { revision: 0, items: [issue] }
			})
		});
		const underline = document.querySelector<HTMLElement>('.ll-diagnostic-range');
		if (!underline) {
			throw new Error('Diagnostic underline was not rendered.');
		}

		await userEvent.click(underline);

		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
		const selection = handle.getSnapshot().selection;
		expect(selection.anchor).toBe(selection.head);
		expect(selection.anchor).toBeGreaterThanOrEqual(issue.from);
		expect(selection.anchor).toBeLessThanOrEqual(issue.to);

		await userEvent.keyboard('X');
		expect(handle.getSnapshot().text).toHaveLength(6);
		expect(handle.getSnapshot().text).toContain('X');
	});

	it('activates a one-character underline hovered on its trailing half', async () => {
		// Lyric-line capitalization marks a single letter, so half the underline
		// resolves to the range's end offset rather than an interior position.
		const issue = testDiagnostic({ from: 0, to: 1 });
		const editorCallbacks = callbacks();
		await mountEditor({
			text: 'hello',
			displayContext: context({
				diagnostics: { revision: 0, items: [issue] }
			}),
			editorCallbacks
		});
		const underline = document.querySelector<HTMLElement>('.ll-diagnostic-range');
		if (!underline) {
			throw new Error('Diagnostic underline was not rendered.');
		}
		const box = underline.getBoundingClientRect();

		underline.dispatchEvent(
			new MouseEvent('mousemove', {
				bubbles: true,
				cancelable: true,
				clientX: box.right - 1,
				clientY: box.top + box.height / 2
			})
		);

		await expect.element(page.getByText('Test issue', { exact: true })).toBeVisible();
	});

	it('waits for the pointer to settle, and drops the reveal if it moves on', async () => {
		// A pointer crossing a lint-heavy verse on its way elsewhere passes over
		// every underline on the line; each one opening a card would strobe.
		const issue = testDiagnostic({ from: 0, to: 5 });
		const editorCallbacks = callbacks();
		await mountEditor({
			text: 'hello world',
			displayContext: context({
				diagnostics: { revision: 0, items: [issue] }
			}),
			editorCallbacks
		});
		const underline = document.querySelector<HTMLElement>('.ll-diagnostic-range');
		const content = document.querySelector<HTMLElement>('.cm-content');
		if (!underline || !content) {
			throw new Error('Diagnostic underline was not rendered.');
		}
		const box = underline.getBoundingClientRect();
		const passThrough = (target: HTMLElement, x: number) =>
			target.dispatchEvent(
				new MouseEvent('mousemove', {
					bubbles: true,
					cancelable: true,
					clientX: x,
					clientY: box.top + box.height / 2
				})
			);

		passThrough(underline, box.left + 1);
		// Off the underline again well inside the wait: nothing was ever revealed.
		passThrough(content, box.right + 200);
		await new Promise((resolve) => setTimeout(resolve, 300));

		await expect.element(page.getByText('Test issue', { exact: true })).not.toBeInTheDocument();

		// Settling on it does reveal it, without any further movement.
		passThrough(underline, box.left + 1);

		await expect.element(page.getByText('Test issue', { exact: true })).toBeVisible();
	});

	it('makes the count badge serve the same wait as the underline', async () => {
		// Two diagnostics on one line earn the circled count at the end of it, the
		// other pointer route to a card, and so the same wait.
		const warning = testDiagnostic({ from: 0, to: 5, message: 'The quieter issue' });
		const error = testDiagnostic({
			from: 6,
			to: 11,
			severity: 'error',
			message: 'The louder issue'
		});
		await mountEditor({
			text: 'hello world',
			displayContext: context({
				diagnostics: { revision: 0, items: [warning, error] }
			})
		});
		const badge = document.querySelector<HTMLElement>('.ll-diagnostic-badge');
		if (!badge) {
			throw new Error('Cluster badge was not rendered.');
		}
		// The badge leads with the line's highest severity.
		const led = page.getByText('The louder issue', { exact: true });

		badge.dispatchEvent(new MouseEvent('mouseenter'));
		badge.dispatchEvent(new MouseEvent('mouseleave'));
		await new Promise((resolve) => setTimeout(resolve, 300));

		await expect.element(led).not.toBeInTheDocument();

		badge.dispatchEvent(new MouseEvent('mouseenter'));

		await expect.element(led).toBeVisible();
	});

	// Bare focus previews and a press opens. Focus alone must not take the caret
	// (that is the loop a card opening on `focus` puts the keyboard in), but the
	// previewing card withholds `Close` and keeps the pointer-leave watcher armed,
	// so it is not somewhere the keyboard can be left either.
	it('gives the keyboard a card it can answer, and a preview a stray mouse cannot take away', async () => {
		const first = testDiagnostic({ from: 0, to: 5, severity: 'manual-review' });
		const second = testDiagnostic({
			from: 6,
			to: 11,
			severity: 'manual-review',
			message: 'The other issue'
		});
		await mountEditor({
			text: 'hello world',
			displayContext: context({ diagnostics: { revision: 0, items: [first, second] } })
		});
		const badge = document.querySelector<HTMLElement>('.ll-diagnostic-badge');
		const menu = document.querySelector<HTMLElement>('.ll-diagnostic-cluster-menu');
		if (!badge || !menu) {
			throw new Error('Cluster badge or its menu was not rendered.');
		}
		// Display words, not the raw severity id a screen reader would spell out.
		expect(badge.getAttribute('aria-label')).toBe(
			'2 diagnostics on this line, highest severity manual review'
		);
		// A group of buttons: `menu`/`menuitem` announced arrow-key navigation
		// this has never had.
		expect(menu.getAttribute('role')).toBe('group');
		expect(badge.getAttribute('aria-haspopup')).toBeNull();

		badge.focus();

		const preview = page.getByRole('group', { name: 'Diagnostic details' });
		await expect.element(preview).toBeVisible();
		// Arriving is not asking: the caret stays where the keyboard put it.
		expect(document.activeElement).toBe(badge);
		expect(page.getByRole('button', { name: 'Close' }).elements()).toHaveLength(0);

		// A mouse knocked on the way past used to close the preview out from under
		// the focus that was reading it.
		window.dispatchEvent(new PointerEvent('pointermove', { clientX: 0, clientY: 0 }));
		await new Promise((resolve) => setTimeout(resolve, 400));
		await expect.element(preview).toBeVisible();

		// Enter on the badge is the disclosure it already was; the card the keyboard
		// can answer is one press further in, on the finding it names.
		await userEvent.keyboard('{Enter}');
		expect(badge.getAttribute('aria-expanded')).toBe('true');

		const item = menu.querySelector<HTMLButtonElement>('.ll-diagnostic-cluster-item');
		if (!item) {
			throw new Error('Cluster menu item was not rendered.');
		}
		expect(item.textContent).toBe('Manual review: Test issue');
		item.focus();
		await userEvent.keyboard('{Enter}');

		await expect.element(page.getByRole('dialog', { name: 'Diagnostic details' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Close' })).toBeVisible();
	});

	// The rule every transient surface in the workbench follows. Selecting a
	// diagnostic and pressing the badge again already closed this menu; a press
	// into the text is a selection-only transaction, which nothing here hears
	// about, so the menu used to float open over the line the caret had just left.
	it('closes the cluster menu on a press outside it', async () => {
		const warning = testDiagnostic({ from: 0, to: 5, message: 'The quieter issue' });
		const error = testDiagnostic({
			from: 6,
			to: 11,
			severity: 'error',
			message: 'The louder issue'
		});
		await mountEditor({
			text: 'hello world',
			displayContext: context({
				diagnostics: { revision: 0, items: [warning, error] }
			})
		});
		const badge = document.querySelector<HTMLElement>('.ll-diagnostic-badge');
		const menu = document.querySelector<HTMLElement>('.ll-diagnostic-cluster-menu');
		const editorContent = document.querySelector<HTMLElement>('.cm-content');
		if (!badge || !menu || !editorContent) {
			throw new Error('Cluster badge, its menu, or the editor content was not rendered.');
		}

		badge.click();
		expect(menu.hidden).toBe(false);
		expect(badge.getAttribute('aria-expanded')).toBe('true');

		// The menu survives being pressed, or choosing one of its items would close
		// it out from under the press that was choosing.
		menu.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		expect(menu.hidden).toBe(false);

		editorContent.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

		expect(menu.hidden).toBe(true);
		expect(badge.getAttribute('aria-expanded')).toBe('false');
	});

	// The other two thirds of the same rule. A mouse press on the badge leaves
	// focus in the lyrics, so Escape arrives from the text rather than from the
	// menu, and the menu has to hear it there. It also has to be the only thing
	// that hears it: the same key plays and pauses the tape at rest.
	it('closes the cluster menu on Escape, with the caret still in the lyrics', async () => {
		const { handle } = await mountEditor({
			text: 'hello world',
			displayContext: context({
				diagnostics: {
					revision: 0,
					items: [
						testDiagnostic({ from: 0, to: 5 }),
						testDiagnostic({ from: 6, to: 11, message: 'The other issue' })
					]
				}
			})
		});
		const badge = document.querySelector<HTMLElement>('.ll-diagnostic-badge');
		const menu = document.querySelector<HTMLElement>('.ll-diagnostic-cluster-menu');
		if (!badge || !menu) {
			throw new Error('Cluster badge or its menu was not rendered.');
		}
		const beyondTheMenu = vi.fn();
		window.addEventListener('keydown', beyondTheMenu);
		try {
			handle.focus();
			badge.click();
			expect(menu.hidden).toBe(false);

			await userEvent.keyboard('{Escape}');

			expect(menu.hidden).toBe(true);
			expect(badge.getAttribute('aria-expanded')).toBe('false');
			expect(beyondTheMenu).not.toHaveBeenCalled();

			// From inside the menu, focus goes back to the badge that opened it: the
			// item it stood on is hidden now, and focus left there falls to the body.
			badge.focus();
			await userEvent.keyboard('{Enter}');
			expect(menu.hidden).toBe(false);
			menu.querySelector<HTMLButtonElement>('.ll-diagnostic-cluster-item')?.focus();

			await userEvent.keyboard('{Escape}');

			expect(menu.hidden).toBe(true);
			expect(document.activeElement).toBe(badge);
		} finally {
			window.removeEventListener('keydown', beyondTheMenu);
		}
	});

	// Lyric lines are short, so most badges sit near the sheet's leading edge. A
	// menu hung from the badge's trailing edge ran off that edge and was cut by
	// the scroller, with the line numbers drawn through what was left.
	it.each([
		['a short line', 'oh oh'],
		['a line that reaches the far edge', Array.from({ length: 30 }, () => 'hold on').join(' ')]
	])('keeps the cluster menu inside the sheet beside %s', async (_name, text) => {
		await page.viewport(900, 600);
		try {
			await mountEditor({
				text,
				displayContext: context({
					diagnostics: {
						revision: 0,
						items: [
							testDiagnostic({ from: 0, to: 2 }),
							testDiagnostic({ from: 3, to: 5, message: 'The other issue' })
						]
					}
				})
			});
			const badge = document.querySelector<HTMLElement>('.ll-diagnostic-badge');
			const menu = document.querySelector<HTMLElement>('.ll-diagnostic-cluster-menu');
			const sheet = document.querySelector<HTMLElement>('.cm-content');
			if (!badge || !menu || !sheet) {
				throw new Error('Cluster badge, its menu, or the editor content was not rendered.');
			}

			badge.click();

			const menuBox = menu.getBoundingClientRect();
			const sheetBox = sheet.getBoundingClientRect();
			expect(menuBox.width).toBeGreaterThan(0);
			expect(menuBox.left).toBeGreaterThanOrEqual(sheetBox.left);
			expect(menuBox.right).toBeLessThanOrEqual(sheetBox.right);
		} finally {
			await page.viewport(414, 896);
		}
	});

	it('dismisses a hovered diagnostic when the editor scrolls', async () => {
		// The line stays rendered, so this is the scroll itself closing the card
		// rather than the anchor disappearing from the viewport.
		const issue = testDiagnostic({ from: 0, to: 5 });
		await mountEditor({
			text: 'hello',
			displayContext: context({
				diagnostics: { revision: 0, items: [issue] }
			})
		});
		const underline = document.querySelector<HTMLElement>('.ll-diagnostic-range');
		if (!underline) {
			throw new Error('Diagnostic underline was not rendered.');
		}

		await userEvent.hover(underline);
		await expect.element(page.getByText('Test issue', { exact: true })).toBeVisible();

		const scroller = document.querySelector<HTMLElement>('.cm-scroller');
		if (!scroller) {
			throw new Error('Editor scroller was not rendered.');
		}
		scroller.dispatchEvent(new Event('scroll'));

		await expect.element(page.getByText('Test issue', { exact: true })).not.toBeInTheDocument();
	});

	it('leaves the caret out of the editor when a hovered popover applies a fix', async () => {
		// The shell moves the selection onto whatever finding it leads with next,
		// so the wash marks that finding rather than the caret. Pulling focus back
		// into the editor here would put a live caret on text the pointer user
		// never chose, the same reason a merely-hovered card does not return
		// focus when it closes.
		const issue = testDiagnostic({
			from: 0,
			to: 5,
			fixes: [
				{
					kind: 'safe',
					label: 'Replace greeting',
					edit: { baseRevision: 0, edits: [{ from: 0, to: 5, insert: 'hi' }] }
				}
			]
		});
		const editorCallbacks = callbacks();
		await mountEditor({
			text: 'hello world',
			displayContext: context({ diagnostics: { revision: 0, items: [issue] } }),
			editorCallbacks
		});
		const underline = document.querySelector<HTMLElement>('.ll-diagnostic-range');
		if (!underline) {
			throw new Error('Diagnostic underline was not rendered.');
		}

		await userEvent.hover(underline);
		await userEvent.click(page.getByRole('button', { name: /Replace greeting/u }));

		await expect
			.element(page.getByRole('dialog', { name: 'Diagnostic details' }))
			.not.toBeInTheDocument();
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).not.toHaveFocus();
	});

	// The same rule as applying a fix, and `Ignore` was the one control on the row
	// that did not follow it: it handed the caret back to the editor whichever way
	// the card had been opened.
	it('leaves the caret out of the editor when a hovered popover ignores a rule', async () => {
		const editorCallbacks = { ...callbacks(), onIgnoreDiagnostic: vi.fn() };
		const { handle } = await mountEditor({
			text: 'hello world',
			displayContext: context({
				diagnostics: { revision: 0, items: [testDiagnostic({ from: 0, to: 5 })] }
			}),
			editorCallbacks
		});
		const underline = document.querySelector<HTMLElement>('.ll-diagnostic-range');
		if (!underline) {
			throw new Error('Diagnostic underline was not rendered.');
		}
		handle.focus();
		await userEvent.hover(underline);
		await userEvent.click(page.getByRole('button', { name: 'Ignore' }));

		expect(editorCallbacks.onIgnoreDiagnostic).toHaveBeenCalledOnce();
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).not.toHaveFocus();
	});

	it('hands the caret back when a keyboard-opened popover ignores a rule', async () => {
		const editorCallbacks = { ...callbacks(), onIgnoreDiagnostic: vi.fn() };
		const { handle } = await mountEditor({
			text: 'hello world',
			displayContext: context({
				diagnostics: { revision: 0, items: [testDiagnostic({ from: 0, to: 5 })] }
			}),
			editorCallbacks
		});

		handle.focus();
		await userEvent.keyboard('{F2}');
		await userEvent.click(page.getByRole('button', { name: 'Ignore' }));

		expect(editorCallbacks.onIgnoreDiagnostic).toHaveBeenCalledOnce();
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
	});

	it('focuses keyboard-opened diagnostics and closes them with Escape from editor focus', async () => {
		const issue = testDiagnostic({
			fixes: [
				{
					kind: 'safe',
					label: 'Replace greeting',
					edit: {
						baseRevision: 0,
						edits: [{ from: 0, to: 5, insert: 'hi' }]
					}
				}
			]
		});
		const { handle } = await mountEditor({
			text: 'hello world',
			displayContext: context({ diagnostics: { revision: 0, items: [issue] } })
		});

		handle.focus();
		await pressMod('.');
		await expect.element(page.getByRole('button', { name: /Replace greeting/u })).toHaveFocus();

		handle.focus();
		await userEvent.keyboard('{Escape}');
		await expect
			.element(page.getByRole('dialog', { name: 'Diagnostic details' }))
			.not.toBeInTheDocument();
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toHaveFocus();
	});

	it('merges primary performer gutter runs and tints every voice on a mixed line', async () => {
		const text = 'Mein one\nMein two\nMein with Krissy\nKrissy one\nKrissy two';
		const roster: PerformerRecord[] = [
			{
				id: 'mein',
				displayName: 'Mein',
				normalizedKey: 'mein',
				aliases: [],
				colorId: 'indigo',
				order: 0
			},
			{
				id: 'krissy',
				displayName: 'Krissy',
				normalizedKey: 'krissy',
				aliases: [],
				colorId: 'teal',
				order: 1
			}
		];
		const range = (
			value: string,
			performerId: string,
			styleSlot: 1 | 2,
			from = text.indexOf(value)
		) => ({
			from,
			to: from + value.length,
			group: {
				id: `voice-${performerId}`,
				performerIds: [performerId],
				styleSlot
			}
		});
		await mountEditor({
			text,
			displayContext: context({
				performers: roster,
				voiceGroups: [
					range('Mein one', 'mein', 1),
					range('Mein two', 'mein', 1),
					range('Mein with ', 'mein', 1),
					range('Krissy', 'krissy', 2),
					range('Krissy one', 'krissy', 2),
					range('Krissy two', 'krissy', 2)
				]
			})
		});

		const markers = [...document.querySelectorAll<HTMLElement>('.ll-performer-gutter-marker')];
		expect(markers).toHaveLength(5);
		expect(markers[0]?.classList.contains('ll-performer-gutter-marker--start')).toBe(true);
		expect(markers[0]?.classList.contains('ll-performer-gutter-marker--end')).toBe(false);
		expect(markers[1]?.classList.contains('ll-performer-gutter-marker--start')).toBe(false);
		expect(markers[1]?.classList.contains('ll-performer-gutter-marker--end')).toBe(false);
		expect(markers[2]?.classList.contains('ll-performer-gutter-marker--start')).toBe(false);
		expect(markers[2]?.classList.contains('ll-performer-gutter-marker--end')).toBe(true);
		expect(markers[3]?.classList.contains('ll-performer-gutter-marker--start')).toBe(true);
		expect(markers[4]?.classList.contains('ll-performer-gutter-marker--end')).toBe(true);
		expect(markers[0]?.style.getPropertyValue('--ll-performer-solid')).toBe(
			'var(--performer-indigo)'
		);
		expect(markers[3]?.style.getPropertyValue('--ll-performer-solid')).toBe(
			'var(--performer-teal)'
		);
		// CodeMirror measures gutter row heights on its next animation frame.
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		const firstMarkerRect = markers[0]!.getBoundingClientRect();
		const firstLineRect = markers[0]!.parentElement!.getBoundingClientRect();
		const middleMarkerRect = markers[1]!.getBoundingClientRect();
		const middleLineRect = markers[1]!.parentElement!.getBoundingClientRect();
		const lastMarkerRect = markers[2]!.getBoundingClientRect();
		const lastLineRect = markers[2]!.parentElement!.getBoundingClientRect();
		const textHeight = Number.parseFloat(getComputedStyle(markers[0]!).fontSize);
		const leadingInset = (firstLineRect.height - textHeight) / 2;
		// Precision 1 (±0.05px), not the default ±0.005: the marker's inset is
		// `calc((1lh - 1em) / 2)` snapped to the layout grid, and the reference here
		// is a rect measured on a different element, so the two legitimately differ
		// by a subpixel of rounding. A twentieth of a pixel still pins alignment.
		expect(firstMarkerRect.top - firstLineRect.top).toBeCloseTo(leadingInset, 1);
		expect(middleMarkerRect.top).toBeCloseTo(middleLineRect.top, 1);
		expect(middleMarkerRect.bottom).toBeCloseTo(middleLineRect.bottom, 1);
		expect(lastLineRect.bottom - lastMarkerRect.bottom).toBeCloseTo(leadingInset, 1);
		expect(getComputedStyle(markers[0]!).borderTopLeftRadius).not.toContain('%');
		expect(getComputedStyle(markers[2]!).borderBottomLeftRadius).not.toContain('%');

		await userEvent.hover(markers[1]!);
		const tooltip = document.querySelector<HTMLElement>('.ll-performer-gutter-tooltip');
		expect(tooltip?.textContent).toBe('Performed by Mein');
		expect(tooltip?.getAttribute('aria-hidden')).toBe('true');
		expect(getComputedStyle(tooltip!).position).toBe('fixed');
		markers[1]!.dispatchEvent(new PointerEvent('pointerleave'));
		expect(document.querySelector('.ll-performer-gutter-tooltip')).toBeNull();

		const secondary = [...document.querySelectorAll<HTMLElement>('.ll-performer-secondary')];
		expect(secondary).toHaveLength(1);
		expect(secondary[0]?.textContent).toBe('Krissy');
		expect(secondary[0]?.style.getPropertyValue('--ll-performer-tint')).toBe(
			'var(--performer-teal-tint)'
		);
		const mixed = [...document.querySelectorAll<HTMLElement>('.ll-performer-mixed')];
		expect(mixed.map((highlight) => highlight.textContent)).toEqual(['Mein with ', 'Krissy']);
		expect(mixed[0]?.style.getPropertyValue('--ll-performer-tint')).toBe(
			'var(--performer-indigo-tint)'
		);
		expect(mixed[1]?.style.getPropertyValue('--ll-performer-tint')).toBe(
			'var(--performer-teal-tint)'
		);
		expect(
			[...document.querySelectorAll<HTMLElement>('.ll-performer-highlight')]
				.filter((highlight) => !highlight.classList.contains('ll-performer-mixed'))
				.every((highlight) => getComputedStyle(highlight).backgroundColor === 'rgba(0, 0, 0, 0)')
		).toBe(true);
	});

	it('shows performer title tooltips on legend names but not regular lyric text', async () => {
		const text = '[Verse: Avery]\nRegular lyric';
		const legendFrom = text.indexOf('Avery');
		const lyricFrom = text.indexOf('Regular lyric');
		await mountEditor({
			text,
			displayContext: context({
				performers: performers(),
				voiceGroups: [
					{
						from: legendFrom,
						to: legendFrom + 'Avery'.length,
						group: { id: 'voice-a-legend', performerIds: ['avery'], styleSlot: 1 },
						legend: true
					},
					{
						from: lyricFrom,
						to: lyricFrom + 'Regular lyric'.length,
						group: { id: 'voice-a-lyrics', performerIds: ['avery'], styleSlot: 1 }
					}
				]
			})
		});

		const legendName = document.querySelector<HTMLElement>('.ll-performer-legend-name');
		const lyricText = [...document.querySelectorAll<HTMLElement>('.ll-performer-highlight')].find(
			(highlight) => !highlight.classList.contains('ll-performer-legend-name')
		);
		expect(legendName?.getAttribute('title')).toBe('Performed by Avery');
		expect(lyricText?.hasAttribute('title')).toBe(false);
		expect(lyricText?.getAttribute('aria-label')).toBe('Performed by Avery');
	});

	it('announces performer identity only when the caret enters a highlighted range', async () => {
		const onAnnouncement = vi.fn();
		const editorCallbacks = { ...callbacks(), onAnnouncement };
		const { handle } = await mountEditor({
			text: 'hello x',
			selection: { anchor: 6, head: 6 },
			displayContext: context({
				performers: performers(),
				voiceGroups: [
					{
						from: 0,
						to: 5,
						group: { id: 'voice-a', performerIds: ['avery'], styleSlot: 3 }
					}
				]
			}),
			editorCallbacks
		});

		handle.setSelection({ anchor: 1, head: 1 });
		expect(editorCallbacks.onAnnouncement).toHaveBeenCalledWith('Performed by Avery');
		handle.setSelection({ anchor: 2, head: 2 });
		expect(editorCallbacks.onAnnouncement).toHaveBeenCalledTimes(1);

		const textbox = page.getByRole('textbox', { name: 'Lyrics editor' }).element();
		if (!(textbox instanceof HTMLElement)) throw new Error('Editor textbox is not HTML.');
		const view = EditorView.findFromDOM(textbox);
		if (!view) throw new Error('CodeMirror view was not found.');
		onAnnouncement.mockClear();
		textbox.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		view.dispatch({
			changes: { from: 2, to: 2, insert: '´' },
			selection: { anchor: 3 }
		});
		expect(onAnnouncement).not.toHaveBeenCalled();
		textbox.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '´' }));
		await new Promise((resolve) => window.setTimeout(resolve, 20));
		handle.setSelection({ anchor: 4, head: 4 });
		expect(onAnnouncement).not.toHaveBeenCalled();

		handle.setSelection({ anchor: 6, head: 6 });
		handle.setSelection({ anchor: 3, head: 3 });
		expect(onAnnouncement).toHaveBeenCalledOnce();

		const highlight = document.querySelector<HTMLElement>('.ll-performer-slot-3');
		expect(highlight).not.toBeNull();
		// Slot styling mirrors the markup (bold for slot 3); no underline ornament.
		expect(Number(getComputedStyle(highlight!).fontWeight)).toBeGreaterThanOrEqual(600);
		expect(getComputedStyle(highlight!).borderBottomStyle).toBe('none');
	});

	it('leaves the selection to the native highlight so a mixed-line performer tint cannot hide it', async () => {
		// Regression: with drawSelection the highlight lives in a layer pinned
		// behind inline backgrounds, so a secondary performer tint swallowed it.
		const { handle } = await mountEditor({
			text: 'hello world',
			displayContext: context({
				performers: performers(),
				voiceGroups: [
					{
						from: 0,
						to: 5,
						group: { id: 'voice-a', performerIds: ['avery'], styleSlot: 1 }
					},
					{
						from: 6,
						to: 11,
						group: { id: 'voice-b', performerIds: ['blair'], styleSlot: 2 }
					}
				]
			})
		});

		handle.focus();
		handle.setSelection({ anchor: 6, head: 11 });

		const highlight = document.querySelector<HTMLElement>('.ll-performer-secondary');
		expect(highlight).not.toBeNull();
		expect(document.querySelector('.cm-selectionLayer')).toBeNull();
		// The browser paints ::selection between an inline background and its glyphs,
		// the only place a selection survives an opaque tint. drawSelection hides it
		// there and repaints it behind the tint, where nothing shows.
		const selectionBackground = getComputedStyle(highlight!, '::selection').backgroundColor;
		expect(selectionBackground).not.toBe('transparent');
		expect(selectionBackground).not.toBe('rgba(0, 0, 0, 0)');
		expect(window.getSelection()?.isCollapsed).toBe(false);
	});

	it('uses the containing section start for the section shortcut and editor handle', async () => {
		const createSectionHeaderEdit = vi.fn(({ range }: { range: { from: number; to: number } }) =>
			range.from === 0
				? {
						baseRevision: 0,
						edits: [{ from: 0, to: 0, insert: '[Verse]\n' }]
					}
				: undefined
		);
		const editorCallbacks: LyricEditorCallbacks = {
			...callbacks(),
			createSectionHeaderEdit
		};
		const languagePack = {
			tag: 'en',
			displayName: 'English',
			policy: 'localized' as const,
			headers: [{ semanticPart: 'verse', terms: ['Verse'] }],
			sourceIds: [],
			reviewed: true
		};
		const { handle } = await mountEditor({
			text: 'first line\nsecond line',
			selection: { anchor: 14, head: 14 },
			displayContext: context({ languagePack }),
			editorCallbacks
		});

		handle.focus();
		await pressMod('h', true);
		await expect.element(page.getByRole('dialog', { name: 'Add section header' })).toBeVisible();
		await userEvent.click(page.getByRole('button', { name: 'Verse' }));
		expect(createSectionHeaderEdit).toHaveBeenCalledWith(
			expect.objectContaining({ range: expect.objectContaining({ from: 0 }) })
		);
		expect(handle.getSnapshot().text).toBe('[Verse]\nfirst line\nsecond line');

		handle.undo();
		handle.setSelection({ anchor: 14, head: 14 });
		handle.requestSectionHeader?.();
		await expect.element(page.getByRole('dialog', { name: 'Add section header' })).toBeVisible();
	});

	it('adds the first section header to an empty document', async () => {
		const languagePack = {
			tag: 'en',
			displayName: 'English',
			policy: 'localized' as const,
			headers: [{ semanticPart: 'verse', terms: ['Verse'] }],
			sourceIds: [],
			reviewed: true
		};
		const createSectionHeaderEdit = vi.fn(({ range, headerName, ordinal, numberedHeaderTerms }) => {
			const result = insertSectionHeader({
				revision: 0,
				text: '',
				document: parseDocument(''),
				sectionFrom: range.from,
				headerName,
				ordinal,
				numberedHeaderTerms
			});
			return result.status === 'applied' ? result.edit : undefined;
		});
		const { handle } = await mountEditor({
			text: '',
			displayContext: context({ languagePack }),
			editorCallbacks: { ...callbacks(), createSectionHeaderEdit }
		});

		handle.requestSectionHeader?.();
		await expect.element(page.getByRole('dialog', { name: 'Add section header' })).toBeVisible();
		await userEvent.click(page.getByRole('button', { name: 'Verse' }));

		expect(createSectionHeaderEdit).toHaveBeenCalledWith(
			expect.objectContaining({ range: { from: 0, to: 0 }, headerName: 'Verse' })
		);
		expect(handle.getSnapshot().text).toBe('[Verse]\n');
		expect(handle.getSnapshot().selection).toEqual({ anchor: 8, head: 8 });
	});

	it('targets the caret line when adding a header inside an already headed section', async () => {
		const text = '[Verse 1]\nFirst line\nNext part';
		const sectionFrom = text.indexOf('Next part');
		const languagePack = {
			tag: 'en',
			displayName: 'English',
			policy: 'localized' as const,
			headers: [{ semanticPart: 'verse', terms: ['Verse'] }],
			sourceIds: [],
			reviewed: true
		};
		const createSectionHeaderEdit = vi.fn(({ range, headerName, ordinal, numberedHeaderTerms }) => {
			const result = insertSectionHeader({
				revision: 0,
				text,
				document: parseDocument(text),
				sectionFrom: range.from,
				headerName,
				ordinal,
				numberedHeaderTerms
			});
			return result.status === 'applied' ? result.edit : undefined;
		});
		const { handle } = await mountEditor({
			text,
			selection: { anchor: sectionFrom + 3, head: sectionFrom + 3 },
			displayContext: context({ languagePack }),
			editorCallbacks: { ...callbacks(), createSectionHeaderEdit }
		});

		handle.requestSectionHeader?.();
		await userEvent.click(page.getByRole('button', { name: 'Verse 2' }));

		expect(createSectionHeaderEdit).toHaveBeenCalledWith(
			expect.objectContaining({
				range: { from: sectionFrom, to: text.length },
				headerName: 'Verse',
				ordinal: 2
			})
		);
		const output = '[Verse 1]\nFirst line\n[Verse 2]\nNext part';
		expect(handle.getSnapshot().text).toBe(output);
		const lyricLineFrom = output.indexOf('Next part');
		expect(handle.getSnapshot().selection).toEqual({
			anchor: lyricLineFrom,
			head: lyricLineFrom
		});
	});

	it('shows a non-document ghost row for a headerless section', async () => {
		const { handle } = await mountEditor({ text: 'A lyric line' });

		await expect.element(page.getByRole('button', { name: '+ Add section header' })).toBeVisible();
		expect(handle.getSnapshot().text).toBe('A lyric line');
	});

	it('does not offer a second header above a prose header awaiting its formatting fix', async () => {
		const text = 'Verse 1:\nA lyric line';
		const parsed = parseDocument(text);
		await mountEditor({
			text,
			displayContext: context({
				parsed,
				diagnostics: {
					revision: 0,
					items: [
						testDiagnostic({
							ruleId: 'section.header-prose',
							from: 0,
							to: 'Verse 1:'.length,
							message: 'Write this section header as [Verse 1].'
						})
					]
				}
			})
		});

		await expect
			.element(page.getByRole('button', { name: '+ Add section header' }))
			.not.toBeInTheDocument();
	});

	// Also the landing page's demo: a pane in an article rather than a column to
	// fill, so it is as tall as its verse and grows when one is typed into it. The
	// assertions are computed styles because that is where the whole feature lives:
	// a theme mounted over `editorTheme`, which it has to outrank.
	it('sizes an auto-height pane to its document instead of filling its host', async () => {
		await mountEditor({ text: 'A lyric line', autoHeight: true });

		const pane = document.querySelector<HTMLElement>('.editor-pane');
		const editor = document.querySelector<HTMLElement>('.cm-editor');
		const content = document.querySelector<HTMLElement>('.cm-content');
		expect(pane?.classList.contains('auto-height')).toBe(true);
		// The host owns no size and paints nothing: a `min-height` left standing
		// would floor the box, and a square fill behind a rounded editor paints
		// outside its corners.
		expect(getComputedStyle(pane!).minHeight).toBe('0px');
		expect(getComputedStyle(pane!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
		expect(getComputedStyle(editor!).minHeight).toBe('0px');
		// Room to scroll the last line clear of the bottom edge is not room a pane
		// that never scrolls has any use for, so it matches the space above.
		expect(getComputedStyle(content!).paddingBottom).toBe(getComputedStyle(content!).paddingTop);
	});

	// `Mod-F` is bound to the *window* in the workbench, which is right there and
	// wrong in an article: the landing page's demo is one figure on a page a reader
	// scrolls, and a pane that claimed the press would take find-in-page away from
	// every word around it. `search-replace.svelte.test.ts` pins the default, where
	// the same press is claimed from outside the editor.
	it('leaves the window’s find alone in a pane that did not ask for it', async () => {
		await mountEditor({ text: 'A lyric line', windowFind: false });

		const outsideEditor = document.createElement('button');
		document.body.append(outsideEditor);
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
			// Nothing swallowed it, so the browser's own find is still what it opens.
			expect(shortcut.defaultPrevented).toBe(false);

			// `Mod-.` rides the same gate: a marketing page popping a diagnostic
			// card for a stray press is the same wrong answer with a different key.
			const fixShortcut = new KeyboardEvent('keydown', {
				key: '.',
				bubbles: true,
				cancelable: true,
				metaKey: mac,
				ctrlKey: !mac
			});
			outsideEditor.dispatchEvent(fixShortcut);
			expect(fixShortcut.defaultPrevented).toBe(false);

			// And so does the window's undo.
			const undoShortcut = new KeyboardEvent('keydown', {
				key: 'z',
				bubbles: true,
				cancelable: true,
				metaKey: mac,
				ctrlKey: !mac
			});
			outsideEditor.dispatchEvent(undoShortcut);
			expect(undoShortcut.defaultPrevented).toBe(false);
		} finally {
			outsideEditor.remove();
		}
		expect(page.getByRole('textbox', { name: 'Find' }).query()).toBeNull();
		expect(page.getByRole('dialog', { name: 'Diagnostic details' }).query()).toBeNull();
	});

	// The landing page's demo mounts this way: a fixed box a few lines tall, where
	// the row costs a quarter of what there is to show. Absent from the document,
	// not painted over: a hidden control is still a control.
	it('omits the ghost row when the pane does not offer section ghosts', async () => {
		const { handle } = await mountEditor({ text: 'A lyric line', sectionGhosts: false });

		await expect
			.element(page.getByRole('button', { name: '+ Add section header' }))
			.not.toBeInTheDocument();
		expect(document.querySelector('.ll-section-ghost')).toBeNull();
		// The keyboard path is untouched, so the picker is still reachable.
		handle.focus();
		handle.requestSectionHeader?.();
		await expect.element(page.getByRole('dialog', { name: 'Add section header' })).toBeVisible();
	});

	it('keeps song order and positional numbering between a verse and refrain', async () => {
		const createSectionHeaderEdit = vi.fn();
		const languagePack = {
			tag: 'no',
			displayName: 'Norwegian',
			policy: 'localized' as const,
			headers: [
				{ semanticPart: 'Intro', terms: ['Intro'] },
				{ semanticPart: 'Verse', terms: ['Vers'] },
				{ semanticPart: 'Chorus', terms: ['Chorus', 'Refreng'] },
				{ semanticPart: 'Pre-Chorus', terms: ['Pre-Chorus'] },
				{ semanticPart: 'Post-Chorus', terms: ['Post-Chorus'] },
				{ semanticPart: 'Bridge', terms: ['Bro'] }
			],
			sourceIds: [],
			reviewed: true
		};
		await mountEditor({
			text: '[Vers 1]\nVerse line\n\nBuild line\n\n[Refreng]\nChorus line\n\n[Vers 2]\nLater verse',
			displayContext: context({ language: 'no', languagePack }),
			editorCallbacks: { ...callbacks(), createSectionHeaderEdit }
		});

		await userEvent.click(page.getByRole('button', { name: '+ Add section header' }));
		await expect.element(page.getByRole('dialog', { name: 'Add section header' })).toBeVisible();

		expect(
			Array.from(document.querySelectorAll('[role="option"] button'), (button) =>
				button.textContent?.trim()
			)
		).toEqual(['Intro', 'Vers 2', 'Pre-Chorus', 'Chorus', 'Refreng', 'Post-Chorus', 'Bro']);
		await expect.element(page.getByRole('button', { name: 'Vers 2' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Vers 3' })).not.toBeInTheDocument();

		await userEvent.click(page.getByRole('button', { name: 'Vers 2' }));
		expect(createSectionHeaderEdit).toHaveBeenCalledWith(
			expect.objectContaining({
				headerName: 'Vers',
				ordinal: 2,
				numberedHeaderTerms: ['Vers']
			})
		);
	});

	it('opens the header picker on the header of an identically worded section', async () => {
		const createSectionHeaderEdit = vi.fn(() => undefined);
		await mountEditor({
			text: '[Verse 1]\nVerse line\n\n[Chorus]\nHold on tight\nCarry me home\n\n[Verse 2]\nLater verse\n\nHold on tight\nCarry me home',
			displayContext: context({ languagePack: englishLanguagePack }),
			editorCallbacks: { ...callbacks(), createSectionHeaderEdit }
		});

		await userEvent.click(page.getByRole('button', { name: '+ Add section header' }));
		await expect.element(page.getByRole('dialog', { name: 'Add section header' })).toBeVisible();

		await expect
			.element(page.getByRole('option', { selected: true }))
			.toHaveTextContent('Chorus · suggested');
		await userEvent.keyboard('{Enter}');
		expect(createSectionHeaderEdit).toHaveBeenCalledWith(
			expect.objectContaining({ headerName: 'Chorus' })
		);
	});

	it('renders an atomic fix preview in the editor without changing the document', async () => {
		const { handle } = await mountEditor({ text: 'hello!' });

		handle.previewAtomic?.({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: 0, to: 5, insert: 'world' }]
		});

		await expect.element(page.getByText('world', { exact: true })).toBeVisible();
		expect(handle.getSnapshot().text).toBe('hello!');

		handle.clearPreview?.();
		await expect.element(page.getByText('world', { exact: true })).not.toBeInTheDocument();
		expect(handle.getSnapshot().text).toBe('hello!');
	});

	it('keeps an atomic fix preview when applying a stale edit is rejected', async () => {
		const { handle } = await mountEditor({ text: 'hello!' });

		handle.previewAtomic?.({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: 0, to: 5, insert: 'world' }]
		});

		expect(() =>
			handle.dispatchAtomic({
				baseRevision: handle.getSnapshot().revision + 1,
				edits: [{ from: 0, to: 5, insert: 'world' }]
			})
		).toThrow(/targets revision/);
		await expect.element(page.getByText('world', { exact: true })).toBeVisible();
		expect(handle.getSnapshot().text).toBe('hello!');
	});

	it('renders a replacement as a diff, keeping the outgoing text struck through', async () => {
		const { handle } = await mountEditor({ text: 'hello!' });

		handle.previewAtomic?.({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: 0, to: 5, insert: 'world' }]
		});

		// A replacement is not a swap. The text the fix would drop stays where it
		// is, marked for removal, and the replacement sits beside it, so the
		// preview reads as a change rather than as text that already changed.
		const removed = document.querySelector('.ll-fix-preview-remove');
		const added = document.querySelector('.ll-fix-preview-insert');
		expect(removed?.textContent).toBe('hello');
		expect(removed?.getAttribute('aria-label')).toBe('Suggested removal: hello');
		expect(added?.textContent).toBe('world');
		expect(added?.getAttribute('aria-label')).toBe('Suggested addition: world');
		expect(getComputedStyle(removed as Element).textDecorationLine).toContain('line-through');
	});

	it('opens the diagnostic from the replacement text as well as from the underline', async () => {
		// The diff is one object: the struck-through words carry the underline, but
		// the replacement beside them is a widget outside every mark, so pointing at
		// the more interesting half of the change used to reveal nothing.
		const issue = testDiagnostic({ from: 0, to: 5 });
		const editorCallbacks = callbacks();
		const { handle } = await mountEditor({
			text: 'hello!',
			displayContext: context({ diagnostics: { revision: 0, items: [issue] } }),
			editorCallbacks
		});

		handle.previewAtomic?.({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: 0, to: 5, insert: 'world' }]
		});
		const inserted = document.querySelector<HTMLElement>('.ll-fix-preview-insert');
		if (!inserted) {
			throw new Error('Fix preview was not rendered.');
		}

		await userEvent.hover(inserted);

		await expect.element(page.getByText('Test issue', { exact: true })).toBeVisible();
	});

	it('marks a pure deletion without inventing a replacement', async () => {
		const { handle } = await mountEditor({ text: 'hello!' });

		handle.previewAtomic?.({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: 5, to: 6, insert: '' }]
		});

		expect(document.querySelector('.ll-fix-preview-remove')?.textContent).toBe('!');
		expect(document.querySelector('.ll-fix-preview-insert')).toBeNull();
		expect(handle.getSnapshot().text).toBe('hello!');
	});

	it('draws a blank-line deletion on the blank line, not the lyric below it', async () => {
		const { handle } = await mountEditor({ text: '[Verse]\nFirst\n\nSecond' });

		handle.previewAtomic?.({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: 14, to: 15, insert: '' }]
		});

		const lines = [...document.querySelectorAll('.cm-line')];
		const removed = document.querySelector('.ll-fix-preview-blank-line');
		expect(removed?.closest('.cm-line')).toBe(lines[2]);
		expect(removed?.textContent).toBe('↵');
		expect(removed?.getAttribute('aria-label')).toBe('Suggested removal: blank line');
		expect(document.querySelector('.ll-fix-preview-insert')).toBeNull();
	});
});

describe('PerformerPicker keyboard flow', () => {
	it('picks with Space, joins with Shift+Space, applies with Enter, and returns focus', async () => {
		const focusTarget = document.createElement('button');
		focusTarget.dataset.testFocusReturn = 'true';
		focusTarget.textContent = 'Editor focus target';
		document.body.append(focusTarget);
		const onApply = vi.fn();
		const onCancel = vi.fn();

		await render(PerformerPicker, {
			performers: performers(),
			onApply,
			onCancel,
			returnFocus: () => focusTarget.focus()
		});
		await expect.element(page.getByRole('button', { name: 'Avery' })).toHaveFocus();

		await userEvent.keyboard(' ');
		await userEvent.keyboard('{ArrowRight}');
		// A plain Space here would pick Blair alone. Shift says "with Avery".
		await userEvent.keyboard('{Shift>} {/Shift}');
		await userEvent.keyboard('{Enter}');

		expect(onApply).toHaveBeenCalledWith(['avery', 'blair']);
		expect(focusTarget).toBe(document.activeElement);
		expect(onCancel).not.toHaveBeenCalled();
	});

	it('holds the focus ring back until the first keyboard navigation', async () => {
		const focusTarget = document.createElement('button');
		focusTarget.dataset.testFocusReturn = 'true';
		focusTarget.textContent = 'Editor focus target';
		document.body.append(focusTarget);

		await render(PerformerPicker, {
			performers: performers(),
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => focusTarget.focus()
		});
		const card = page.getByRole('dialog', { name: 'Assign performers' });
		await expect.element(page.getByRole('button', { name: 'Avery' })).toHaveFocus();
		await expect.element(card).not.toHaveClass('show-focus');

		await userEvent.keyboard('{ArrowRight}');

		await expect.element(card).toHaveClass('show-focus');
	});

	// A `toolbar`'s whole convention is that Tab leaves it, and this card holds
	// the keyboard until it is answered, so the role promised an exit that does
	// not exist. A dialog is what a surface that contains Tab actually is.
	it('keeps Tab inside the card instead of dropping focus onto the page behind it', async () => {
		const focusTarget = document.createElement('button');
		focusTarget.dataset.testFocusReturn = 'true';
		focusTarget.textContent = 'Editor focus target';
		document.body.append(focusTarget);

		await render(PerformerPicker, {
			performers: performers(),
			initialSelectedIds: ['avery'],
			onApply: vi.fn(),
			onCancel: vi.fn(),
			returnFocus: () => focusTarget.focus()
		});
		await expect.element(page.getByRole('button', { name: 'Avery' })).toHaveFocus();

		// Roving tabindex leaves one stop in the roster, so an untrapped Tab lands
		// on whatever follows the card in the document.
		await userEvent.keyboard('{ArrowRight} ');
		await userEvent.keyboard('{Tab}');
		await expect.element(page.getByRole('button', { name: /Apply/ })).toHaveFocus();

		await userEvent.keyboard('{Tab}');
		await expect.element(page.getByRole('button', { name: 'Blair' })).toHaveFocus();

		expect(focusTarget).not.toBe(document.activeElement);
		await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
		expect(page.getByRole('toolbar', { name: 'Assign performers' }).elements()).toHaveLength(0);
	});

	it('cancels with Escape and returns focus', async () => {
		const focusTarget = document.createElement('button');
		focusTarget.dataset.testFocusReturn = 'true';
		focusTarget.textContent = 'Editor focus target';
		document.body.append(focusTarget);
		const onCancel = vi.fn();

		await render(PerformerPicker, {
			performers: performers(),
			onApply: vi.fn(),
			onCancel,
			returnFocus: () => focusTarget.focus()
		});
		await userEvent.keyboard('{Escape}');

		expect(onCancel).toHaveBeenCalledOnce();
		expect(focusTarget).toBe(document.activeElement);
	});

	it('opens an empty roster on the name field and adds a performer inline', async () => {
		const focusTarget = document.createElement('button');
		focusTarget.dataset.testFocusReturn = 'true';
		focusTarget.textContent = 'Editor focus target';
		document.body.append(focusTarget);
		const onApply = vi.fn();
		const onAddPerformer = vi.fn();
		const roster = performers().slice(0, 1);

		const screen = await render(PerformerPicker, {
			performers: [],
			onApply,
			onCancel: vi.fn(),
			returnFocus: () => focusTarget.focus(),
			onAddPerformer
		});
		// No voice to pick, so the field is the answer and holds the focus.
		const nameInput = page.getByRole('textbox', { name: 'New performer name' });
		await expect.element(nameInput).toHaveFocus();
		await userEvent.keyboard('Avery{Enter}');
		expect(onAddPerformer).toHaveBeenCalledWith('Avery');

		// The shell adds the performer to the roster; the new chip arrives
		// pre-selected and focused so Enter immediately applies.
		await screen.rerender({ performers: roster });
		await expect.element(page.getByRole('button', { name: /Avery/u })).toHaveFocus();
		await userEvent.keyboard('{Enter}');
		expect(onApply).toHaveBeenCalledWith(['avery']);
	});

	it('draws the empty-roster field without focus when uninvited, and Add voice submits it', async () => {
		const onAddPerformer = vi.fn();
		const onCancel = vi.fn();
		const screen = await render(PerformerPicker, {
			performers: [],
			takesFocus: false,
			onApply: vi.fn(),
			onCancel,
			returnFocus: () => {},
			onAddPerformer
		});
		const nameInput = page.getByRole('textbox', { name: 'New performer name' });
		await expect.element(nameInput).toBeVisible();
		await expect.element(nameInput).not.toHaveFocus();

		// Empty, the press puts the caret in the field; with a name, it submits.
		const add = page.getByRole('button', { name: 'Add voice' });
		await userEvent.click(add);
		await expect.element(nameInput).toHaveFocus();
		expect(onAddPerformer).not.toHaveBeenCalled();
		await userEvent.keyboard('Blair');
		await userEvent.click(add);
		expect(onAddPerformer).toHaveBeenCalledWith('Blair');
		await screen.unmount();

		// The field is the resting state here, so Escape closes the card.
		await render(PerformerPicker, {
			performers: [],
			onApply: vi.fn(),
			onCancel,
			returnFocus: () => {},
			onAddPerformer
		});
		await expect.element(nameInput).toHaveFocus();
		await userEvent.keyboard('{Escape}');
		expect(onCancel).toHaveBeenCalledOnce();
	});

	it('backs out one level per Escape: input, then chips, then closed', async () => {
		const focusTarget = document.createElement('button');
		focusTarget.dataset.testFocusReturn = 'true';
		focusTarget.textContent = 'Editor focus target';
		document.body.append(focusTarget);
		const onCancel = vi.fn();

		const withoutAdd = await render(PerformerPicker, {
			performers: performers(),
			onApply: vi.fn(),
			onCancel,
			returnFocus: () => focusTarget.focus()
		});
		// No onAddPerformer means no Add voice action; with it, the input round-trips.
		await expect.element(page.getByRole('button', { name: 'Add voice' })).not.toBeInTheDocument();
		// One picker at a time, as in the pane: a press inside the second one is a
		// press outside the first, and the first would dismiss itself over it.
		await withoutAdd.unmount();

		const screen = await render(PerformerPicker, {
			performers: performers(),
			onApply: vi.fn(),
			onCancel,
			returnFocus: () => focusTarget.focus(),
			onAddPerformer: vi.fn()
		});
		await userEvent.click(page.getByRole('button', { name: 'Add voice' }));
		await expect.element(page.getByRole('textbox', { name: 'New performer name' })).toHaveFocus();

		await userEvent.keyboard('{Escape}');
		expect(onCancel).not.toHaveBeenCalled();
		await expect
			.element(page.getByRole('textbox', { name: 'New performer name' }))
			.not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Add voice' })).toHaveFocus();

		await userEvent.keyboard('{Escape}');
		expect(onCancel).toHaveBeenCalledOnce();
		expect(focusTarget).toBe(document.activeElement);
		await screen.unmount();
	});
});

describe('DiagnosticPopover fix flow', () => {
	it('previews the fix as soon as it opens and applies it in one click', async () => {
		const previewFix = {
			kind: 'preview' as const,
			label: 'Replace word',
			edit: {
				baseRevision: 0,
				edits: [{ from: 0, to: 5, insert: 'world' }]
			}
		};
		const safeFix = {
			kind: 'safe' as const,
			label: 'Remove mark',
			edit: {
				baseRevision: 0,
				edits: [{ from: 5, to: 6, insert: '' }]
			}
		};
		const onApplyFix = vi.fn();
		const onPreviewFix = vi.fn();
		const onCancelPreview = vi.fn();
		const screen = await render(DiagnosticPopover, {
			diagnostic: testDiagnostic({ to: 6, fixes: [previewFix, safeFix] }),
			onPreviewFix,
			onCancelPreview,
			onApplyFix,
			onIgnore: vi.fn()
		});

		// Opening the card is the preview. Nothing had to be clicked for the
		// editor to show the diff, so the two-step controls are gone.
		expect(onPreviewFix).toHaveBeenCalledWith(previewFix);
		await expect
			.element(page.getByRole('button', { name: 'Cancel preview' }))
			.not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: /Preview/u })).not.toBeInTheDocument();
		// The one competing decision stays available: there is no pending state
		// left for it to hide behind. It is worded exactly as it is in the linter
		// panel's card, because it is the same control.
		await expect.element(page.getByRole('button', { name: 'Ignore' })).toBeVisible();

		// Each fix is its own label and nothing else, no "Apply" in front of a
		// phrase that already reads as the command.
		const apply = page.getByRole('button', { name: 'Replace word' });
		await expect.element(apply).not.toHaveTextContent('Apply');
		await userEvent.click(apply);
		expect(onApplyFix).toHaveBeenCalledWith(previewFix);

		// A second fix moves the preview onto itself before it can be applied.
		await userEvent.click(page.getByRole('button', { name: 'Remove mark' }));
		expect(onPreviewFix).toHaveBeenCalledWith(safeFix);
		expect(onApplyFix).toHaveBeenCalledWith(safeFix);
		expect(onApplyFix).toHaveBeenCalledTimes(2);

		// Closing the card takes its preview with it.
		await screen.unmount();
		expect(onCancelPreview).toHaveBeenCalled();
	});

	it('folds several citations behind one control so the meta line stays one line', async () => {
		const sourceIds = ['primary', 'selected-language', 'supporting-a', 'supporting-b'];
		const sources: SourceReference[] = sourceIds.map((id, index) => ({
			id,
			url: `https://genius.com/${index + 1}`,
			pageTitle: `Source ${id}`,
			sectionTitle: `Section ${id}`,
			retrievedAt: '2026-07-24',
			lastVerifiedAt: '2026-07-24',
			reviewStatus: 'reviewed',
			authority: 'community'
		}));
		const screen = await render(DiagnosticPopover, {
			diagnostic: testDiagnostic({ sourceIds }),
			sources,
			onPreviewFix: vi.fn(),
			onCancelPreview: vi.fn(),
			onApplyFix: vi.fn(),
			onIgnore: vi.fn()
		});

		// Four links would wrap the meta line into four, so none of them is on it.
		expect(screen.container.querySelectorAll('.diagnostic-meta__row a')).toHaveLength(0);
		const disclosure = page.getByRole('button', { name: 'Sources' });
		await expect.element(disclosure).toHaveAttribute('aria-expanded', 'false');

		await userEvent.click(disclosure);

		expect(screen.container.querySelectorAll('ul[aria-label="Sources"] li')).toHaveLength(4);
		await expect.element(disclosure).toHaveAttribute('aria-expanded', 'true');
	});

	it('uses the affirmative manual-review action for an unrecognized header', async () => {
		const onIgnore = vi.fn();
		const screen = await render(DiagnosticPopover, {
			diagnostic: testDiagnostic({
				ruleId: 'section.header-unrecognized',
				severity: 'manual-review'
			}),
			onPreviewFix: vi.fn(),
			onCancelPreview: vi.fn(),
			onApplyFix: vi.fn(),
			onIgnore
		});

		const accept = page.getByRole('button', { name: "It's correct" });
		await expect.element(accept).toBeVisible();
		expect(accept.element().querySelector('svg')).not.toBeNull();
		await expect.element(page.getByRole('button', { name: 'Ignore' })).not.toBeInTheDocument();
		// Chromium 158 serializes the computed `flex-start` as `flow-start`.
		expect(['flex-start', 'flow-start']).toContain(
			getComputedStyle(screen.container.querySelector('.diagnostic-actions')!).justifyContent
		);

		await userEvent.click(accept);
		expect(onIgnore).toHaveBeenCalledOnce();
		expect(screen.container.querySelector('.diagnostic-actions__accept')).not.toBeNull();
	});
});

// Touch emulation is last: disabling it leaves Chromium with no primary pointer.
describe('EditorPane touch assignment', () => {
	it('keeps native touch selection free of assignment until Assign voices is requested', async () => {
		await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
		try {
			const { handle, editorCallbacks } = await mountEditor({
				text: '[Verse]\nHello world',
				displayContext: context({ performers: performers() })
			});
			const textbox = page.getByRole('textbox', { name: 'Lyrics editor' }).element();
			const view = EditorView.findFromDOM(textbox as HTMLElement)!;
			handle.focus();
			view.dispatch({ selection: { anchor: 8, head: 13 }, userEvent: 'select.pointer' });
			expect(selectionAnchorForView(view, true)?.offersAssignment).toBe(false);
			await new Promise((resolve) => window.setTimeout(resolve, 100));
			await expect
				.element(page.getByRole('dialog', { name: 'Assign performers' }))
				.not.toBeInTheDocument();
			expect(editorCallbacks.onAssignRequest).not.toHaveBeenCalled();
			expect(handle.getSnapshot().selection).toEqual({ anchor: 8, head: 13 });
			handle.requestPerformerAssignment?.();
			await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
			expect(handle.getSnapshot().selection).toEqual({ anchor: 8, head: 13 });
			expect(editorCallbacks.onAssignRequest).toHaveBeenCalledWith({
				range: { from: 8, to: 13 },
				prefer: 'above'
			});
		} finally {
			await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
		}
	});

	// The field's scoped class outranks the shared input floor, so the picker
	// has to repeat it. Under 16px, Safari on iOS zooms the page as the field
	// takes focus, which it does the moment an empty roster opens the picker.
	it('keeps the new performer name field at the touch floor', async () => {
		await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
		try {
			expect(matchMedia('(pointer: coarse)').matches).toBe(true);
			await render(PerformerPicker, {
				performers: [],
				onApply: vi.fn(),
				onCancel: vi.fn(),
				returnFocus: () => {},
				onAddPerformer: vi.fn()
			});
			const field = page.getByRole('textbox', { name: 'New performer name' });
			await expect.element(field).toBeVisible();
			const input = field.element() as HTMLInputElement;
			expect(Number.parseFloat(getComputedStyle(input).fontSize)).toBeGreaterThanOrEqual(16);
			expect(input.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		} finally {
			await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
		}
	});

	it('keeps automatic assignment on wide touch layouts without the Assign voices control', async () => {
		await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
		await page.viewport(1200, 800);
		try {
			const { handle } = await mountEditor({
				text: '[Verse]\nHello world',
				displayContext: context({ performers: performers() })
			});
			const textbox = page.getByRole('textbox', { name: 'Lyrics editor' }).element();
			const view = EditorView.findFromDOM(textbox as HTMLElement)!;
			handle.focus();
			view.dispatch({ selection: { anchor: 8, head: 13 }, userEvent: 'select.pointer' });
			expect(selectionAnchorForView(view, true)?.offersAssignment).toBe(true);
			await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
		} finally {
			await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
			await page.viewport(800, 600);
		}
	});
});
