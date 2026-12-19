import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import type { EditorHandle } from '#lib/core/types.js';
import EditorPane from './EditorPane.svelte';

// Rules: docs/subsystems/diagnostics.md (*A fix pressed for a line that is off screen shows the line first*).
const lines = Array.from({ length: 160 }, (_, index) => `Line ${index + 1}`);
const at = (line: number) => {
	const from = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
	return { from, to: from };
};
const frames = () =>
	new Promise<void>((resolve) =>
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
	);

/** A 160-line song in an editor `height` pixels tall. */
async function mount(height: number) {
	let handle: EditorHandle | undefined;
	await render(EditorPane, {
		props: {
			initialText: lines.join('\n'),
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
	editor.style.height = `${height}px`;
	await frames();
	return { handle: handle!, scroller };
}

describe('whether a place in the lyrics is on screen', () => {
	afterEach(cleanup);

	it('answers for the part of the lyrics that is drawn inside the scroller, and follows a reveal', async () => {
		const { handle, scroller } = await mount(400);
		const visible = (line: number) => handle.isRangeVisible!(at(line));

		expect(visible(2)).toBe(true);
		// Far below: CodeMirror has not drawn it at all.
		expect(visible(150)).toBe(false);

		scroller.scrollTop = scroller.scrollHeight;
		await frames();
		expect(visible(2)).toBe(false);
		expect(visible(159)).toBe(true);

		// A reveal is a scroll and nothing else, and the answer follows it.
		const selection = handle.getSnapshot().selection;
		handle.revealRange(at(2));
		await expect.poll(() => visible(2)).toBe(true);
		expect(handle.getSnapshot().selection).toEqual(selection);
	});

	// What tells a line the reader scrolled away from apart from one a reveal
	// could bring no further into view.
	it('counts each scroll of the lyrics, and none for a reveal that moves nothing', async () => {
		const { handle, scroller } = await mount(400);
		const count = () => handle.getScrollCount!();
		const start = count();

		scroller.scrollTop = 600;
		await expect.poll(count).toBe(start + 1);

		// A reveal that has to move the lyrics is a scroll like any other.
		handle.revealRange(at(120));
		await expect.poll(count).toBeGreaterThan(start + 1);
		await frames();
		const shown = count();

		// Shown again where it already stands: nothing moves, nothing is counted.
		handle.revealRange(at(120));
		await frames();
		await frames();
		expect(count()).toBe(shown);

		// The page scrolling under the editor moves the lyrics on screen too.
		const page = document.scrollingElement!;
		const spacer = document.body.appendChild(document.createElement('div'));
		spacer.style.height = '3000px';
		try {
			page.scrollTop = 40;
			await expect.poll(count).toBe(shown + 1);
		} finally {
			page.scrollTop = 0;
			spacer.remove();
		}
	});

	// What a press accepts for a line it has already shown: any of it on screen.
	it('tells a line the edge of the lyrics cuts from one that is wholly out of view', async () => {
		const { handle, scroller } = await mount(400);
		scroller.scrollTop = 1000;
		await frames();
		const port = scroller.getBoundingClientRect();
		const drawn = Array.from(scroller.querySelectorAll<HTMLElement>('.cm-line'));
		// The line whose box the top edge runs through, by more than a pixel each way.
		const cut = drawn.find((line) => {
			const box = line.getBoundingClientRect();
			return box.top < port.top - 4 && box.bottom > port.top + 4;
		});
		if (!cut) {
			// The edge fell between two lines. Half a line further cuts one.
			scroller.scrollTop += 12;
			await frames();
		}
		const edge = scroller.getBoundingClientRect().top;
		const line = Number(
			Array.from(scroller.querySelectorAll<HTMLElement>('.cm-line'))
				.find((candidate) => {
					const box = candidate.getBoundingClientRect();
					return box.top < edge - 4 && box.bottom > edge + 4;
				})!
				.textContent.replace('Line ', '')
		);

		expect(handle.isRangeVisible!(at(line))).toBe(false);
		expect(handle.isRangeVisible!(at(line), { partly: true })).toBe(true);
		expect(handle.isRangeVisible!(at(line + 1), { partly: true })).toBe(true);
		expect(handle.isRangeVisible!(at(line - 1), { partly: true })).toBe(false);
		// Not drawn at all.
		expect(handle.isRangeVisible!(at(2), { partly: true })).toBe(false);
	});
});
