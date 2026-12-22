import { fireEvent, screen, waitFor, within } from '@testing-library/dom';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { MediaPlayer } from '../state/media-player.svelte.js';
import type { MediaStore } from '../state/media-store.svelte.js';
import type { WorkbenchController } from '../state/workbench.svelte.js';
import { createTestWorkbench } from '../test-utils.js';
import UnclearLyrics from './UnclearLyrics.svelte';

const text = '[Verse]\nI was talking to myself the way a lonely [?] can\nSeven silver [?]';
const first = text.indexOf('[?]');

function withAudio(controller: WorkbenchController) {
	const player: Partial<MediaPlayer> = { attached: true };
	const media: Partial<MediaStore> = { player: player as MediaPlayer };
	const play = vi.fn();
	return {
		play,
		controller: {
			...controller,
			media: media as MediaStore,
			unclearLyrics: controller.unclearLyrics.map((lyric, index) =>
				index === 0 ? { ...lyric, start: 34 } : lyric
			),
			playUnclearLyric: play
		}
	};
}

describe('UnclearLyrics', () => {
	afterEach(cleanup);

	test('draws nothing for lyrics with no [?]', async () => {
		const { controller } = createTestWorkbench({ text: '[Verse]\nAll of it heard (?)' });
		await render(UnclearLyrics, { controller });
		expect(screen.queryByRole('heading', { name: 'Unclear lyrics' })).toBeNull();
	});

	test('lists each gap with the words around it, and selects the one pressed', async () => {
		const { controller, calls } = createTestWorkbench({ text });
		await render(UnclearLyrics, { controller });

		const rows = within(screen.getByRole('list'))
			.getAllByRole('button')
			.filter((button) => button.textContent.trim() !== 'Clues');
		expect(rows).toHaveLength(2);
		expect(rows[0]!.textContent?.replace(/\s+/gu, ' ')).toContain('[?] can');
		// Words ahead of a late gap give way so the gap stays in the row.
		expect(rows[0]!.textContent).not.toContain('I was talking');
		expect(rows[1]!.textContent).toContain('Seven silver [?]');

		await fireEvent.click(rows[0]!);
		expect(calls.selections.at(-1)).toEqual({ anchor: first, head: first + 3 });
	});

	test('offers clues on each gap of English lyrics, and on no other', async () => {
		const { controller } = createTestWorkbench({ text });
		await render(UnclearLyrics, { controller });
		expect(screen.getAllByRole('button', { name: /^Clues for line \d+$/u })).toHaveLength(2);

		controller.setLanguage('no');
		await waitFor(() => expect(screen.queryByRole('button', { name: /^Clues/u })).toBeNull());
	});

	test('offers to play only a gap whose place is known, and says how to keep one', async () => {
		const { controller, play } = withAudio(createTestWorkbench({ text }).controller);
		await render(UnclearLyrics, { controller });

		await fireEvent.click(screen.getByRole('button', { name: 'Play line 2 from 0:34' }));
		expect(play).toHaveBeenCalledWith(expect.objectContaining({ line: 2, start: 34 }));
		expect(screen.queryByRole('button', { name: /^Play line 3/u })).toBeNull();
		expect(screen.getByText(/while you listen to keep its place/u).textContent).toMatch(
			/Write \[\?\] with \S+U while you listen/u
		);
	});

	test('copies the list and confirms on the button without resizing it', async () => {
		const copyLog: string[] = [];
		const { controller } = createTestWorkbench({ text, copyLog });
		await render(UnclearLyrics, { controller });

		const copy = screen.getByRole('button', { name: 'Copy list' });
		const { width } = copy.getBoundingClientRect();
		await fireEvent.click(copy);
		await waitFor(() => expect(screen.getByRole('button', { name: 'List copied' })).toBe(copy));
		expect(copy.getBoundingClientRect().width).toBe(width);
		expect(copyLog).toEqual([
			'Unclear lyrics in Test draft\nLine 2: I was talking to myself the way a lonely [?] can\nLine 3: Seven silver [?]'
		]);
	});
});
