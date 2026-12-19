import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import EditorPane from './EditorPane.svelte';

// Rules: docs/subsystems/diagnostics.md (*A fix pressed for a line that is off screen shows the line first*).
describe('whether a place in the lyrics is on screen', () => {
	it('answers for the part of the lyrics that is drawn inside the scroller, and follows a reveal', async () => {
		const lines = Array.from({ length: 160 }, (_, index) => `Line ${index + 1}`);
		const text = lines.join('\n');
		let handle: EditorHandle | undefined;
		await render(EditorPane, {
			props: {
				initialText: text,
				context: { language: 'en', performers: [], ruleSetVersion: 'test' },
				callbacks: {
					onSnapshot: vi.fn(),
					onAssignRequest: vi.fn(),
					onSectionHeaderRequest: vi.fn(),
					onDiagnosticActivate: vi.fn(),
					onDiagnosticHighlight: vi.fn(),
					onAnnouncement: vi.fn(),
					onPerformerRenamed: vi.fn()
				},
				onready: (ready: EditorHandle) => {
					handle = ready;
				}
			}
		});
		await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
		await vi.waitFor(() => expect(handle).toBeDefined());
		const editor = document.querySelector<HTMLElement>('[data-testid="lyric-editor"]')!;
		const scroller = editor.querySelector<HTMLElement>('.cm-scroller')!;
		editor.style.height = '400px';
		const frames = () =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			);
		await frames();
		const at = (line: number) => {
			const from = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
			return { from, to: from };
		};
		const visible = (line: number) => handle!.isRangeVisible!(at(line));

		expect(visible(2)).toBe(true);
		// Far below: CodeMirror has not drawn it at all.
		expect(visible(150)).toBe(false);

		scroller.scrollTop = scroller.scrollHeight;
		await frames();
		expect(visible(2)).toBe(false);
		expect(visible(159)).toBe(true);

		// A reveal is a scroll and nothing else, and the answer follows it.
		const selection = handle!.getSnapshot().selection;
		handle!.revealRange(at(2));
		await expect.poll(() => visible(2)).toBe(true);
		expect(handle!.getSnapshot().selection).toEqual(selection);
	});
});
