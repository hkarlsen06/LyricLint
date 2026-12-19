import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import type { LyricEditorCallbacks } from './contracts.js';
import EditorPane from './EditorPane.svelte';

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

async function mount(props: { windowFind?: boolean } = {}): Promise<EditorHandle> {
	let handle: EditorHandle | undefined;
	await render(EditorPane, {
		props: {
			initialText: 'First line\nSecond line\nThird line',
			initialSelection: { anchor: 15, head: 15 },
			context: { language: 'en', performers: [], ruleSetVersion: 'test' },
			callbacks: callbacks(),
			...props,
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

function lyrics(): HTMLElement {
	return document.querySelector<HTMLElement>('.cm-content')!;
}

/** Press a key on a control outside the lyrics, the way a panel or the toolbar would hear it. */
function pressOutside(
	init: KeyboardEventInit,
	element: HTMLElement = document.createElement('button')
) {
	const added = !element.isConnected;
	if (added) document.body.append(element);
	element.focus();
	const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
	element.dispatchEvent(event);
	return { event, release: () => added && element.remove() };
}

describe('the key that returns to the lyrics', () => {
	it('brings the keyboard back from a control, a field and the page, at the caret', async () => {
		const handle = await mount();
		expect(lyrics().getAttribute('aria-keyshortcuts')).toBe('F6 Control+Alt+E');

		const fromButton = pressOutside({ key: 'F6', code: 'F6' });
		expect(fromButton.event.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(lyrics());
		expect(handle.getSnapshot().selection).toEqual({ anchor: 15, head: 15 });
		fromButton.release();

		const fromField = pressOutside({ key: 'F6', code: 'F6' }, document.createElement('input'));
		expect(fromField.event.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(lyrics());
		fromField.release();

		lyrics().blur();
		const fromPage = new KeyboardEvent('keydown', {
			key: 'e',
			code: 'KeyE',
			ctrlKey: true,
			altKey: true,
			bubbles: true,
			cancelable: true
		});
		document.body.dispatchEvent(fromPage);
		expect(fromPage.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(lyrics());
	});

	// There is nowhere to return to, and F6 in the lyrics is still the browser's.
	it('leaves the key alone while the lyrics have the keyboard', async () => {
		await mount();
		lyrics().focus();
		const event = new KeyboardEvent('keydown', {
			key: 'F6',
			code: 'F6',
			bubbles: true,
			cancelable: true
		});
		lyrics().dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	it('stands down for an open modal', async () => {
		await mount();
		const dialog = document.createElement('dialog');
		const field = document.createElement('input');
		dialog.append(field);
		document.body.append(dialog);
		dialog.showModal();
		try {
			const { event } = pressOutside({ key: 'F6', code: 'F6' }, field);
			expect(event.defaultPrevented).toBe(false);
			expect(document.activeElement).toBe(field);
		} finally {
			dialog.close();
			dialog.remove();
		}
	});

	// A figure in an article binds no window keys, so it offers none either.
	it('is not bound, or named, where the window chords are off', async () => {
		await mount({ windowFind: false });
		expect(lyrics().hasAttribute('aria-keyshortcuts')).toBe(false);
		const { event, release } = pressOutside({ key: 'F6', code: 'F6' });
		expect(event.defaultPrevented).toBe(false);
		expect(document.activeElement).not.toBe(lyrics());
		release();
	});
});
