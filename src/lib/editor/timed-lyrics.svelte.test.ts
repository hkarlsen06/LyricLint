import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditorHandle, TextRange } from '#lib/core/types.js';
import { readLrc } from '#lib/core/read-lrc.js';
import { importDocument } from '#lib/conversion/import.js';
import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import type { ProfileId } from '#lib/profiles/types.js';
import EditorPane from './EditorPane.svelte';

/*
 * The text of an LRC file lands exactly as it was copied, and its times come
 * out of the lines in a second step, so the first undo gives the paste back.
 */

async function mount(options: { text: string; caret?: number; rich?: ProfileId }) {
	let handle: EditorHandle | undefined;
	const pasted = vi.fn((range: TextRange) => {
		const text = handle!.getSnapshot().text;
		return handle!.seatTimedLyrics!(range, readLrc(text.slice(range.from, range.to)));
	});
	const dropped = vi.fn(() => true);
	const model = options.rich
		? importDocument({ text: options.text, profile: options.rich, language: 'en' })
		: undefined;
	if (model && !model.ok) throw new Error(model.refusal.message);
	const caret = options.caret ?? 0;
	await render(EditorPane, {
		props: {
			initialText: options.text,
			initialConversion:
				model && createConversionEnvelope(model.value, options.rich!, profilePolicyVersions),
			initialSelection: { anchor: caret, head: caret },
			context: {
				language: 'en',
				performers: [],
				ruleSetVersion: 'timed-lyrics-test',
				diagnostics: { revision: 0, items: [] }
			},
			callbacks: {
				onSnapshot: vi.fn(),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement: vi.fn(),
				onTimedLyricsPasted: pasted,
				onTimedLyricsFileDropped: dropped,
				onAudioFileDropped: vi.fn(() => true)
			},
			onready: (ready: EditorHandle) => {
				handle = ready;
			}
		}
	});
	await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
	await vi.waitFor(() => expect(handle).toBeDefined());
	return { handle: handle!, pasted, dropped, text: () => handle!.getSnapshot().text };
}

function send(type: 'paste' | 'drop', transfer: DataTransfer): Event {
	const init = { bubbles: true, cancelable: true };
	const event =
		type === 'paste'
			? new ClipboardEvent(type, { ...init, clipboardData: transfer })
			: new DragEvent(type, { ...init, dataTransfer: transfer });
	document.querySelector('.cm-content')!.dispatchEvent(event);
	return event;
}

function paste(text: string): void {
	const transfer = new DataTransfer();
	transfer.setData('text/plain', text);
	send('paste', transfer);
}

const lrc = '[00:12.00]Paper lanterns\n[00:16.40]On the water';

describe('pasting the text of an LRC file', () => {
	it.each([undefined, 'genius', 'musixmatch'] as const)(
		'puts the times on the lines, and one undo returns the exact paste (%s draft)',
		async (rich) => {
			const { handle, pasted, text } = await mount({ text: '', rich });
			paste(lrc);
			expect(text()).toBe(lrc);
			await vi.waitFor(() => expect(pasted).toHaveBeenCalledOnce());
			expect(text()).toBe('Paper lanterns\nOn the water');
			expect(handle.getLineAnchors!()).toEqual([
				{ line: 1, time: 12 },
				{ line: 2, time: 16.4 }
			]);
			handle.undo();
			expect(text()).toBe(lrc);
			expect(handle.getLineAnchors!()).toEqual([]);
			handle.redo();
			expect(handle.getLineAnchors!()).toHaveLength(2);
			handle.undo();
			handle.undo();
			expect(text()).toBe('');
		}
	);

	it('keeps the lines around it apart, and leaves off a time that would run backwards', async () => {
		const { handle, pasted, text } = await mount({ text: 'Before\nAfter', caret: 7 });
		handle.setLineAnchors!([{ line: 1, time: 14 }]);
		paste(`${lrc}\n`);
		await vi.waitFor(() => expect(pasted).toHaveBeenCalledOnce());
		expect(text()).toBe('Before\nPaper lanterns\nOn the water\nAfter');
		expect(pasted).toHaveReturnedWith({ unseated: 1 });
		expect(handle.getLineAnchors!()).toEqual([
			{ line: 1, time: 14 },
			{ line: 3, time: 16.4 }
		]);
	});

	it('leaves lyrics that only mention a time alone', async () => {
		const { pasted, text } = await mount({ text: '' });
		const note = 'One\nTwo\nThree\nFour\n[1:23] what is this\nFive';
		paste(note);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(pasted).not.toHaveBeenCalled();
		expect(text()).toBe(note);
	});
});

describe('dropping an .lrc file', () => {
	it('hands the file over with the song beside it, and types nothing', async () => {
		const { dropped, text } = await mount({ text: 'Mine' });
		const lyrics = new File([lrc], 'Song.LRC');
		const audio = new File(['x'], 'Song.mp3', { type: 'audio/mpeg' });
		const transfer = new DataTransfer();
		transfer.items.add(audio);
		transfer.items.add(lyrics);
		expect(send('drop', transfer).defaultPrevented).toBe(true);
		expect(dropped).toHaveBeenCalledExactlyOnceWith(lyrics, audio);
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(text()).toBe('Mine');
	});
});
