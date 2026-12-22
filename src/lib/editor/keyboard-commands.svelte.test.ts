import { cdp, page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { EditorView } from '@codemirror/view';
import type { Diagnostic, EditorHandle } from '#lib/core/types.js';
import type { EditorDisplayContext, LyricEditorCallbacks } from './contracts.js';
import EditorPane from './EditorPane.svelte';

function callbacks(overrides: Partial<LyricEditorCallbacks> = {}): LyricEditorCallbacks {
	return {
		onSnapshot: vi.fn(),
		onAssignRequest: vi.fn(),
		onSectionHeaderRequest: vi.fn(),
		onDiagnosticActivate: vi.fn(),
		onAnnouncement: vi.fn(),
		...overrides
	};
}

function context(diagnostics: readonly Diagnostic[] = []): EditorDisplayContext {
	return {
		language: 'en',
		performers: [],
		ruleSetVersion: 'keyboard-test',
		diagnostics: { revision: 0, items: diagnostics },
		languagePack: {
			tag: 'en',
			displayName: 'English',
			policy: 'localized',
			headers: [{ semanticPart: 'Verse', terms: ['Verse', 'Chorus'] }],
			sourceIds: [],
			reviewed: true
		}
	};
}

async function mount(options: {
	text: string;
	selection?: { anchor: number; head: number };
	diagnostics?: readonly Diagnostic[];
	editorCallbacks?: LyricEditorCallbacks;
}): Promise<{ handle: EditorHandle; editorCallbacks: LyricEditorCallbacks }> {
	let handle: EditorHandle | undefined;
	const editorCallbacks = options.editorCallbacks ?? callbacks();
	await render(EditorPane, {
		props: {
			initialText: options.text,
			initialSelection: options.selection,
			context: context(options.diagnostics),
			callbacks: editorCallbacks,
			onready: (ready: EditorHandle) => {
				handle = ready;
			}
		}
	});
	await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
	await vi.waitFor(() => expect(handle).toBeDefined());
	if (!handle) throw new Error('CodeMirror did not publish its editor handle.');
	return { handle, editorCallbacks };
}

async function pressMod(key: string, shift = false): Promise<void> {
	const modifier = navigator.platform.toLocaleLowerCase().includes('mac') ? 'Meta' : 'Control';
	const shiftDown = shift ? '{Shift>}' : '';
	const shiftUp = shift ? '{/Shift}' : '';
	await userEvent.keyboard(`{${modifier}>}${shiftDown}${key}${shiftUp}{/${modifier}}`);
}

function diagnostic(from: number, to: number, message: string, withFix = false): Diagnostic {
	const finding: Diagnostic = {
		ruleId: `test.${from}`,
		severity: 'warning',
		from,
		to,
		message,
		explanation: `${message} explanation`,
		sourceIds: []
	};
	if (withFix) {
		finding.fixes = [
			{
				kind: 'safe',
				label: 'Replace word',
				edit: {
					baseRevision: 0,
					edits: [{ from, to, insert: 'fixed' }]
				}
			}
		];
	}
	return finding;
}

describe('LyricLint keyboard commands through CodeMirror', () => {
	it('opens the section picker at the caret line when its section already has a header', async () => {
		const text = '[Verse]\nFirst\n\n[Chorus]\nSecond';
		const caretLineFrom = text.indexOf('Second');
		const editorCallbacks = callbacks();
		const { handle } = await mount({
			text,
			selection: { anchor: text.indexOf('Second') + 2, head: text.indexOf('Second') + 2 },
			editorCallbacks
		});

		handle.focus();
		await pressMod('h', true);

		await expect.element(page.getByRole('dialog', { name: 'Add section header' })).toBeVisible();
		expect(editorCallbacks.onSectionHeaderRequest).toHaveBeenCalledOnce();
		expect(editorCallbacks.onSectionHeaderRequest).toHaveBeenCalledWith({
			range: { from: caretLineFrom, to: text.length },
			prefer: 'above'
		});
	});

	// `Ctrl-Alt` is the modifier that survives macOS, where a bare Alt-letter
	// binding never resolves; `Alt-P` is kept for the platforms it always worked
	// on, so both have to be asserted.
	it('opens performer assignment with Ctrl+Alt+P', async () => {
		const editorCallbacks = callbacks();
		const { handle } = await mount({
			// Headed, because assignment refuses a range with no legend to write
			// into: the binding is what these two pin, not the refusal.
			text: '[Verse]\none two three',
			selection: { anchor: 8, head: 11 },
			editorCallbacks
		});

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}p{/Alt}{/Control}');

		expect(editorCallbacks.onAssignRequest).toHaveBeenCalledOnce();
		expect(editorCallbacks.onAssignRequest).toHaveBeenCalledWith({
			range: { from: 8, to: 11 },
			prefer: 'above'
		});
	});

	it('keeps phone search and replacement controls readable, touchable, and within the editor', async () => {
		await page.viewport(320, 740);
		await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
		try {
			const { handle } = await mount({ text: '[Verse]\nWords here\nWords again' });
			handle.toggleSearch?.();
			await page.getByRole('textbox', { name: 'Find', exact: true }).fill('Words');
			await page.getByRole('textbox', { name: 'Replace with' }).fill('Lines');
			await expect.element(page.getByRole('button', { name: 'Replace all 2' })).toBeVisible();
			const panel = document.querySelector<HTMLElement>('.ll-find')!;
			const bounds = panel.getBoundingClientRect();
			for (const control of panel.querySelectorAll<HTMLElement>('input, button')) {
				const box = control.getBoundingClientRect();
				if (box.width === 0) continue;
				expect(box.height).toBeGreaterThanOrEqual(44);
				expect(box.width).toBeGreaterThanOrEqual(44);
				expect(box.left).toBeGreaterThanOrEqual(bounds.left);
				expect(box.right).toBeLessThanOrEqual(bounds.right);
				if (control instanceof HTMLInputElement) {
					expect(parseFloat(getComputedStyle(control).fontSize)).toBeGreaterThanOrEqual(16);
				}
			}
		} finally {
			await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
			await page.viewport(800, 600);
		}
	});

	it('opens the same performer picker from the touch command without changing the selection', async () => {
		const { handle, editorCallbacks } = await mount({
			text: '[Verse]\nFirst line',
			selection: { anchor: 8, head: 13 }
		});
		handle.requestPerformerAssignment?.();
		expect(editorCallbacks.onAssignRequest).toHaveBeenCalledWith({
			range: { from: 8, to: 13 },
			prefer: 'above'
		});
		expect(handle.getSnapshot().selection).toEqual({ anchor: 8, head: 13 });
		await expect.element(page.getByRole('dialog', { name: 'Assign performers' })).toBeVisible();
	});

	// With no selection the tray's command and the chord ask about the caret's
	// section, so the way in works from where the caret already is.
	it('asks about the section from the touch command with a bare caret', async () => {
		const text = '[Verse]\nFirst line\n\n[Chorus]\nSecond line';
		const caret = text.indexOf('Second') + 3;
		const { handle, editorCallbacks } = await mount({
			text,
			selection: { anchor: caret, head: caret }
		});
		handle.requestPerformerAssignment?.();
		expect(editorCallbacks.onAssignRequest).toHaveBeenCalledWith({
			range: { from: caret, to: caret },
			prefer: 'above',
			sectionFrom: text.indexOf('[Chorus]')
		});
		expect(editorCallbacks.onAnnouncement).not.toHaveBeenCalled();
		expect(handle.getSnapshot().selection).toEqual({ anchor: caret, head: caret });
		await expect.element(page.getByText('Who sings Chorus?')).toBeVisible();
	});

	// A header whose section is styled all the way through has no plain lyrics
	// for a section voice to describe, so the caret is sent to the selection.
	it('sends a caret to the selection where the section has no question to ask', async () => {
		const text = '[Verse]\n<i>Every line styled</i>';
		const onRefusal = vi.fn();
		const { handle } = await mount({
			text,
			selection: { anchor: text.length, head: text.length },
			editorCallbacks: callbacks({ onRefusal })
		});

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}p{/Alt}{/Control}');

		expect(onRefusal).toHaveBeenCalledExactlyOnceWith(
			'Select lyric text before assigning performers.'
		);
	});

	// An announcement reaches a screen reader and changes nothing on screen, so
	// a chord that declines goes out as a refusal the shell can show.
	it('reports a chord that declines as a refusal, and falls back to announcing', async () => {
		const text = 'A clean line';
		const onRefusal = vi.fn();
		const editorCallbacks = callbacks({ onRefusal });
		const { handle } = await mount({
			text,
			selection: { anchor: text.length, head: text.length },
			editorCallbacks
		});

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}p{/Alt}{/Control}');
		expect(onRefusal).toHaveBeenLastCalledWith(
			'Put the caret in a section that has a header, or select its lyrics, before assigning performers.'
		);
		await pressMod('.');
		expect(onRefusal).toHaveBeenLastCalledWith('No fixes are available at the current position.');
		await pressMod('l', true);
		expect(onRefusal).toHaveBeenLastCalledWith(
			'Place the caret or a selection in a linked section before toggling Edit this section only.'
		);
		expect(onRefusal).toHaveBeenCalledTimes(3);
		expect(editorCallbacks.onAnnouncement).not.toHaveBeenCalled();
		expect(editorCallbacks.onAssignRequest).not.toHaveBeenCalled();
	});

	it('announces a refusal when the host has no refusal surface', async () => {
		const editorCallbacks = callbacks();
		const { handle } = await mount({ text: 'A clean line', editorCallbacks });

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}p{/Alt}{/Control}');

		expect(editorCallbacks.onAnnouncement).toHaveBeenCalledExactlyOnceWith(
			'Put the caret in a section that has a header, or select its lyrics, before assigning performers.'
		);
	});

	it('keeps Alt+P as an alias for performer assignment', async () => {
		const editorCallbacks = callbacks();
		const { handle } = await mount({
			// Headed, because assignment refuses a range with no legend to write
			// into: the binding is what these two pin, not the refusal.
			text: '[Verse]\none two three',
			selection: { anchor: 8, head: 11 },
			editorCallbacks
		});

		handle.focus();
		await userEvent.keyboard('{Alt>}p{/Alt}');

		expect(editorCallbacks.onAssignRequest).toHaveBeenCalledOnce();
		expect(editorCallbacks.onAssignRequest).toHaveBeenCalledWith({
			range: { from: 8, to: 11 },
			prefer: 'above'
		});
	});

	// The action bar prints this keystroke under its own button, so the binding
	// has to exist for the caption to be true. The shell owns the edit: this asks
	// and nothing else, which is why the assertion is on the hook rather than on
	// the document.
	it('asks the shell for the unknown-lyric marker with Ctrl+Alt+U', async () => {
		const onUnknownMarkerRequest = vi.fn(() => true);
		const editorCallbacks = callbacks({ onUnknownMarkerRequest });
		const { handle } = await mount({
			text: '[Verse]\nI heard something',
			selection: { anchor: 8, head: 13 },
			editorCallbacks
		});

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}u{/Alt}{/Control}');

		expect(onUnknownMarkerRequest).toHaveBeenCalledOnce();
		// The editor wrote nothing itself.
		expect(handle.getSnapshot().text).toBe('[Verse]\nI heard something');
	});

	// No `preventDefault: true` on that binding, because the option prevents the
	// default even when the command returns false, and it returns false whenever
	// no shell is listening, which would swallow the keystroke in an editor that
	// never bound it. This is the same trap the sync-mode bindings document.
	it('lets Ctrl+Alt+U through when no shell is listening', async () => {
		const { handle } = await mount({
			text: '[Verse]\nI heard something',
			selection: { anchor: 8, head: 8 },
			editorCallbacks: callbacks()
		});

		handle.focus();
		const event = new KeyboardEvent('keydown', {
			key: 'u',
			code: 'KeyU',
			ctrlKey: true,
			altKey: true,
			bubbles: true,
			cancelable: true
		});
		document.activeElement?.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	// The events carry no `keyCode`, so CodeMirror cannot look past the letter to
	// the key, which is what it does on Windows while Ctrl and Alt are held.
	describe('with Caps Lock on, as Windows reports it', () => {
		const press = (init: KeyboardEventInit) => {
			const event = new KeyboardEvent('keydown', {
				ctrlKey: true,
				altKey: true,
				modifierCapsLock: true,
				bubbles: true,
				cancelable: true,
				...init
			});
			document.querySelector('.cm-content')!.dispatchEvent(event);
			return event.defaultPrevented;
		};

		it('answers every Ctrl+Alt letter', async () => {
			const onUnknownMarkerRequest = vi.fn(() => true);
			const onRequestMediaTime = vi.fn(() => 4);
			const editorCallbacks = callbacks({ onUnknownMarkerRequest, onRequestMediaTime });
			const { handle } = await mount({
				text: '[Verse]\none two [?] three',
				selection: { anchor: 8, head: 11 },
				editorCallbacks
			});
			handle.focus();

			expect(press({ key: 'P', code: 'KeyP' })).toBe(true);
			expect(editorCallbacks.onAssignRequest).toHaveBeenCalledOnce();
			expect(press({ key: 'U', code: 'KeyU' })).toBe(true);
			expect(onUnknownMarkerRequest).toHaveBeenCalledOnce();
			expect(press({ key: 'M', code: 'KeyM' })).toBe(true);
			expect(handle.getLineAnchors?.()).toEqual([{ line: 2, time: 4 }]);
			expect(press({ key: 'B', code: 'KeyB' })).toBe(true);
			expect(handle.getSnapshot().selection).toEqual({ anchor: 16, head: 19 });
			expect(press({ key: 'H', code: 'KeyH' })).toBe(true);
			// Go to line is Mod-Alt-G, which is this chord off the Mac alone.
			expect(press({ key: 'G', code: 'KeyG' })).toBe(!/Mac/u.test(navigator.platform));
		});

		it('goes back, not forward, with Shift', async () => {
			const { handle } = await mount({ text: '[?] one [?] two [?]' });
			handle.focus();
			expect(press({ key: 'b', code: 'KeyB', shiftKey: true })).toBe(true);
			expect(handle.getSnapshot().selection).toEqual({ anchor: 16, head: 19 });
			expect(press({ key: 'b', code: 'KeyB', shiftKey: true })).toBe(true);
			expect(handle.getSnapshot().selection).toEqual({ anchor: 8, head: 11 });
		});
	});

	// Chrome and Firefox on Windows report a letter written with AltGr, or with
	// Ctrl and Alt standing in for it, as AltGraph with neither Ctrl nor Alt.
	// Older browsers left both set.
	it('leaves every letter AltGr types alone, and writes [?] with Alt+U', async () => {
		const onUnknownMarkerRequest = vi.fn(() => true);
		const { handle } = await mount({
			text: '[Verse]\none two',
			selection: { anchor: 8, head: 8 },
			editorCallbacks: callbacks({ onUnknownMarkerRequest, onRequestMediaTime: () => 4 })
		});
		handle.focus();
		const press = (init: KeyboardEventInit) => {
			const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
			document.querySelector('.cm-content')!.dispatchEvent(event);
			return event.defaultPrevented;
		};

		for (const [key, code] of [
			['ú', 'KeyU'], // US-International
			['Ú', 'KeyU'],
			['€', 'KeyU'], // Polish
			['µ', 'KeyM'], // Norwegian, German, US-International
			['€', 'KeyE'], // Norwegian, German
			['ń', 'KeyN'], // Polish
			['ł', 'KeyL'] // Polish
		]) {
			expect(press({ key, code, modifierAltGraph: true }), `${key} alone`).toBe(false);
			expect(
				press({ key, code, modifierAltGraph: true, ctrlKey: true, altKey: true }),
				`${key} with Ctrl and Alt`
			).toBe(false);
		}
		expect(onUnknownMarkerRequest).not.toHaveBeenCalled();
		expect(handle.getLineAnchors?.()).toEqual([]);

		expect(press({ key: 'u', code: 'KeyU', altKey: true })).toBe(true);
		expect(onUnknownMarkerRequest).toHaveBeenCalledOnce();
	});

	it('cycles forward and backward diagnostics with Ctrl+Alt+. and Ctrl+Alt+,', async () => {
		const issues = [diagnostic(0, 3, 'First issue'), diagnostic(4, 7, 'Second issue')];
		const { handle } = await mount({
			text: 'one two',
			selection: { anchor: 3, head: 3 },
			diagnostics: issues
		});

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}.{/Alt}{/Control}');
		expect(handle.getSnapshot().selection).toEqual({ anchor: 4, head: 7 });
		await expect.element(page.getByText('Second issue', { exact: true })).toBeVisible();

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>},{/Alt}{/Control}');
		expect(handle.getSnapshot().selection).toEqual({ anchor: 0, head: 3 });
		await expect.element(page.getByText('First issue', { exact: true })).toBeVisible();
		expect(handle.getSnapshot().text).toBe('one two');
	});

	it('cycles forward and backward diagnostics with F2 and Shift+F2', async () => {
		const issues = [diagnostic(0, 3, 'First issue'), diagnostic(4, 7, 'Second issue')];
		const { handle } = await mount({
			text: 'one two',
			selection: { anchor: 3, head: 3 },
			diagnostics: issues
		});

		handle.focus();
		await userEvent.keyboard('{F2}');
		expect(handle.getSnapshot().selection).toEqual({ anchor: 4, head: 7 });
		await expect.element(page.getByText('Second issue', { exact: true })).toBeVisible();

		handle.focus();
		await userEvent.keyboard('{Shift>}{F2}{/Shift}');
		expect(handle.getSnapshot().selection).toEqual({ anchor: 0, head: 3 });
		await expect.element(page.getByText('First issue', { exact: true })).toBeVisible();
	});

	// `Mod-Shift-.` is `Mod-.` one modifier up: the unshifted chord opens the
	// nearest fix, the shifted one walks the findings, and it wraps, because a
	// "next" that dead-ends on the last row is a press that reads as broken. It
	// rides the same window listener as its unshifted sibling, so it answers
	// from the panel as well as the document.
	it('cycles to the next issue with Mod+Shift+., wrapping past the last one', async () => {
		const issues = [diagnostic(0, 3, 'First issue'), diagnostic(4, 7, 'Second issue')];
		const { handle } = await mount({
			text: 'one two',
			selection: { anchor: 3, head: 3 },
			diagnostics: issues
		});

		handle.focus();
		await pressMod('.', true);
		expect(handle.getSnapshot().selection).toEqual({ anchor: 4, head: 7 });
		await expect.element(page.getByText('Second issue', { exact: true })).toBeVisible();

		// On the last issue the same press comes back around to the first.
		await pressMod('.', true);
		expect(handle.getSnapshot().selection).toEqual({ anchor: 0, head: 3 });
		await expect.element(page.getByText('First issue', { exact: true })).toBeVisible();
	});

	it('opens the available fix with Mod+.', async () => {
		const { handle } = await mount({
			text: 'bad word',
			selection: { anchor: 1, head: 1 },
			diagnostics: [diagnostic(0, 3, 'Fixable issue', true)]
		});

		handle.focus();
		await pressMod('.');

		await expect.element(page.getByRole('dialog', { name: 'Diagnostic details' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: /Replace word/u })).toHaveFocus();
	});

	// The first press lands focus on the leading fix and draws a box over it
	// naming `⌘.` as that control's own keystroke, so the second press has to
	// apply, or the disclosure is a lie exposed by the very keystroke it
	// teaches. The apply is bound on the button itself and the window's listener
	// stands down for a press landing on the claimant, so it stays one
	// implementation.
	it('applies the focused fix with a second Mod+.', async () => {
		const { handle } = await mount({
			text: 'bad word',
			selection: { anchor: 1, head: 1 },
			diagnostics: [diagnostic(0, 3, 'Fixable issue', true)]
		});

		handle.focus();
		await pressMod('.');
		await expect.element(page.getByRole('button', { name: /Replace word/u })).toHaveFocus();

		await pressMod('.');

		expect(handle.getSnapshot().text).toBe('fixed word');
		expect(page.getByRole('dialog', { name: 'Diagnostic details' }).query()).toBeNull();
	});

	// The keystroke is taught on the diagnostic row, and the row lives in the
	// panel, where the caret is not. So `Mod-.` is bound to the window beside
	// `Mod-F` and answers wherever it is pressed; an editor-only binding answered
	// exactly where the tooltip was not being read.
	it('opens the available fix with Mod+. from outside the editor', async () => {
		await mount({
			text: 'bad word',
			selection: { anchor: 1, head: 1 },
			diagnostics: [diagnostic(0, 3, 'Fixable issue', true)]
		});

		const outsideEditor = document.createElement('button');
		document.body.append(outsideEditor);
		try {
			outsideEditor.focus();
			const mac = /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
			const shortcut = new KeyboardEvent('keydown', {
				key: '.',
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

		await expect.element(page.getByRole('dialog', { name: 'Diagnostic details' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: /Replace word/u })).toHaveFocus();
	});

	// The same modal deferral the window's `Mod-F` makes: a dialog owns every
	// key that lands in it, and a popover opening behind the audio picker would
	// be an answer nobody can see.
	it('stands down for Mod+. pressed inside a modal', async () => {
		await mount({
			text: 'bad word',
			selection: { anchor: 1, head: 1 },
			diagnostics: [diagnostic(0, 3, 'Fixable issue', true)]
		});

		const dialog = document.createElement('dialog');
		const field = document.createElement('input');
		dialog.append(field);
		document.body.append(dialog);
		try {
			dialog.show();
			field.focus();
			const mac = /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
			const shortcut = new KeyboardEvent('keydown', {
				key: '.',
				bubbles: true,
				cancelable: true,
				metaKey: mac,
				ctrlKey: !mac
			});
			field.dispatchEvent(shortcut);
			expect(shortcut.defaultPrevented).toBe(false);
		} finally {
			dialog.remove();
		}
		expect(page.getByRole('dialog', { name: 'Diagnostic details' }).query()).toBeNull();
	});

	// A fix pressed in Review, a batch and `Replace all` all leave focus outside
	// the lyrics, so the history chords are bound to the window beside `Mod-F`.
	it('undoes and redoes from outside the lyrics, leaving fields and modals their own keys', async () => {
		const text = 'bad word';
		const { handle } = await mount({ text });
		handle.dispatchAtomic({ baseRevision: 0, edits: [{ from: 0, to: 3, insert: 'fixed' }] });
		expect(handle.getSnapshot().text).toBe('fixed word');

		const mac = /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
		const press = (target: HTMLElement, key: string, shiftKey = false): boolean => {
			target.focus();
			const chord = new KeyboardEvent('keydown', {
				key,
				shiftKey,
				bubbles: true,
				cancelable: true,
				metaKey: mac,
				ctrlKey: !mac
			});
			target.dispatchEvent(chord);
			return chord.defaultPrevented;
		};

		const button = document.createElement('button');
		const field = document.createElement('input');
		const dialog = document.createElement('dialog');
		const dialogButton = document.createElement('button');
		dialog.append(dialogButton);
		document.body.append(button, field, dialog);
		try {
			// A text field keeps its native undo.
			expect(press(field, 'z')).toBe(false);
			expect(handle.getSnapshot().text).toBe('fixed word');

			expect(press(button, 'z')).toBe(true);
			expect(handle.getSnapshot().text).toBe(text);
			// The editor did not take the focus to answer.
			expect(document.activeElement).toBe(button);

			expect(press(button, 'Z', true)).toBe(true);
			expect(handle.getSnapshot().text).toBe('fixed word');

			dialog.showModal();
			expect(press(dialogButton, 'z')).toBe(false);
			expect(handle.getSnapshot().text).toBe('fixed word');
			dialog.close();

			if (!mac) {
				expect(press(button, 'z')).toBe(true);
				expect(press(button, 'y')).toBe(true);
				expect(handle.getSnapshot().text).toBe('fixed word');
			}
		} finally {
			button.remove();
			field.remove();
			dialog.remove();
		}
	});

	it('prunes an unused legend slot in the same transaction and restores it with one undo', async () => {
		const text = '[Verse: Mara, <i>Jun</i>]\nMara sings\n<i>Jun sings</i>';
		const { handle } = await mount({ text });
		const spanFrom = text.indexOf('<i>Jun sings</i>');

		handle.dispatchAtomic({
			baseRevision: 0,
			edits: [{ from: spanFrom, to: spanFrom + '<i>Jun sings</i>'.length, insert: '' }]
		});
		expect(handle.getSnapshot().text).toBe('[Verse: Mara]\nMara sings\n');

		handle.undo();
		expect(handle.getSnapshot().text).toBe(text);
	});

	it('withholds composition snapshots and resumes lint exactly once after compositionend', async () => {
		const lint = vi.fn();
		const editorCallbacks = callbacks({
			onSnapshot: (snapshot) => {
				if (!snapshot.composing) lint(snapshot.text);
			}
		});
		await mount({ text: '日本語', editorCallbacks });
		const textbox = page.getByRole('textbox', { name: 'Lyrics editor' }).element();
		// The editor emits one snapshot at mount (lint-on-load); composition
		// suppression is measured relative to that baseline.
		lint.mockClear();

		textbox.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'に' }));
		await new Promise((resolve) => window.setTimeout(resolve, 20));
		expect(lint).not.toHaveBeenCalled();

		textbox.dispatchEvent(
			new CompositionEvent('compositionend', { bubbles: true, data: '日本語' })
		);
		await new Promise((resolve) => window.setTimeout(resolve, 50));
		expect(lint).toHaveBeenCalledOnce();
		expect(lint).toHaveBeenCalledWith('日本語');
	});

	it('composes the exact withheld edits into the resumed snapshot', async () => {
		const snapshots = vi.fn();
		await mount({ text: 'Imma\nImma', editorCallbacks: callbacks({ onSnapshot: snapshots }) });
		const textbox = page.getByRole('textbox', { name: 'Lyrics editor' }).element() as HTMLElement;
		const view = EditorView.findFromDOM(textbox);
		if (!view) throw new Error('CodeMirror view was not found.');
		snapshots.mockClear();
		textbox.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		view.dispatch({ changes: { from: 0, to: 0, insert: 'に' } });
		view.dispatch({ changes: { from: 0, to: 1, insert: '日本\n' } });
		expect(snapshots).not.toHaveBeenCalled();
		textbox.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本' }));
		await vi.waitFor(() => expect(snapshots).toHaveBeenCalledOnce());
		expect(snapshots.mock.calls[0]?.[0]).toMatchObject({
			revision: 2,
			text: '日本\nImma\nImma',
			documentChange: { baseRevision: 0, edits: [{ from: 0, to: 0, insert: '日本\n' }] }
		});
		view.dispatch({ selection: { anchor: 3 } });
		expect(snapshots.mock.calls.at(-1)?.[0].documentChange).toBeUndefined();
	});

	it('does not treat insertText as an ended composition while CodeMirror remains composing', async () => {
		const snapshots = vi.fn();
		const { handle } = await mount({
			text: 'Accent',
			editorCallbacks: callbacks({ onSnapshot: snapshots })
		});
		const textbox = page.getByRole('textbox', { name: 'Lyrics editor' }).element();
		snapshots.mockClear();

		textbox.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		textbox.dispatchEvent(
			new InputEvent('beforeinput', {
				bubbles: true,
				cancelable: true,
				isComposing: true,
				data: '´',
				inputType: 'insertCompositionText'
			})
		);
		await new Promise((resolve) => window.setTimeout(resolve, 30));
		expect(snapshots).not.toHaveBeenCalled();

		textbox.dispatchEvent(
			new InputEvent('beforeinput', {
				bubbles: true,
				cancelable: true,
				isComposing: true,
				data: '´',
				inputType: 'insertText'
			})
		);
		handle.dispatchAtomic({
			baseRevision: 0,
			edits: [{ from: 6, to: 6, insert: '´' }]
		});
		expect(snapshots).not.toHaveBeenCalled();
		await new Promise((resolve) => window.setTimeout(resolve, 50));
		expect(snapshots).not.toHaveBeenCalled();
		expect(handle.getSnapshot()).toMatchObject({ text: 'Accent´', composing: true });

		textbox.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '´' }));
		await new Promise((resolve) => window.setTimeout(resolve, 20));

		expect(snapshots).toHaveBeenCalledOnce();
		expect(snapshots.mock.calls[0]?.[0]).toMatchObject({
			text: 'Accent´',
			composing: false
		});
	});

	it('resumes snapshots after CodeMirror recovers a dead key without compositionend', async () => {
		const snapshots = vi.fn();
		const { handle } = await mount({
			text: 'Accent',
			editorCallbacks: callbacks({ onSnapshot: snapshots })
		});
		const textbox = page.getByRole('textbox', { name: 'Lyrics editor' }).element();
		if (!(textbox instanceof HTMLElement)) throw new Error('Editor textbox is not HTML.');
		const view = EditorView.findFromDOM(textbox);
		if (!view) throw new Error('CodeMirror view was not found.');
		let codeMirrorCompositionStarted = true;
		const compositionStarted = vi
			.spyOn(view, 'compositionStarted', 'get')
			.mockImplementation(() => codeMirrorCompositionStarted);
		snapshots.mockClear();

		// Keep both recovery timers on the same clock, even when dispatch is slow on CI.
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			textbox.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
			textbox.dispatchEvent(
				new InputEvent('beforeinput', {
					bubbles: true,
					cancelable: true,
					data: '´',
					inputType: 'insertText'
				})
			);
			handle.dispatchAtomic({
				baseRevision: 0,
				edits: [{ from: 6, to: 6, insert: '´' }]
			});
			window.setTimeout(() => {
				codeMirrorCompositionStarted = false;
			}, 20);
			await vi.advanceTimersByTimeAsync(20);
			expect(snapshots).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(1);
			expect(snapshots).toHaveBeenCalledOnce();
			expect(snapshots.mock.calls[0]?.[0]).toMatchObject({
				text: 'Accent´',
				composing: false
			});
		} finally {
			vi.useRealTimers();
			compositionStarted.mockRestore();
			textbox.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '´' }));
		}
	});

	// The transport triad is the shell's, bound to the window so it answers while
	// the caret is anywhere, including here. What the editor owes it is passage:
	// the keystroke has to reach the window unclaimed, leaving the document and
	// the caret exactly where they were, because a transport key is pressed
	// mid-word.
	it('lets the transport triad through to the window, mid-word and unclaimed', async () => {
		const { handle } = await mount({
			text: 'one two three',
			selection: { anchor: 5, head: 5 }
		});
		const seen: KeyboardEvent[] = [];
		const watch = (event: Event): void => void seen.push(event as KeyboardEvent);
		window.addEventListener('keydown', watch);

		try {
			handle.focus();
			await userEvent.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
			await userEvent.keyboard('{Control>}{Alt>}j{/Alt}{/Control}');
			await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
		} finally {
			window.removeEventListener('keydown', watch);
		}

		const triad = seen.filter((event) => ['j', 'k', 'l'].includes(event.key.toLowerCase()));
		expect(triad).toHaveLength(3);
		// Unclaimed: nothing in the editor may prevent a key it no longer binds, or
		// the shell's listener would be handling an event someone else had answered.
		expect(triad.every((event) => !event.defaultPrevented)).toBe(true);
		expect(handle.getSnapshot().selection).toEqual({ anchor: 5, head: 5 });
		expect(handle.getSnapshot().text).toBe('one two three');
	});
});
