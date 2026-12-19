import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createTestWorkbench } from '../test-utils.js';
import { createFeedbackState } from '../state/feedback.svelte.js';
import { createInMemoryMediaRepository } from '../state/in-memory.js';
import { createMediaPlayer } from '../state/media-player.svelte.js';
import { StubAudio } from '../state/media-test-audio.js';
import { createStubPoll, createStubYouTubeApi } from '../state/media-test-youtube.js';
import EditorPane from '#lib/editor/EditorPane.svelte';
import Workspace from './Workspace.svelte';

const lyrics = ['[Verse 1]', 'first line', 'second line', 'third line'].join('\n');
const finished = [
	{ line: 2, time: 10 },
	{ line: 3, time: 20 },
	{ line: 4, time: 30 }
];

/** The real editor in the real shell, with a song attached and every line timed. */
async function timedSong() {
	const audio = new StubAudio();
	const player = createMediaPlayer({
		feedback: createFeedbackState(),
		createAudio: () => audio.asMediaElement(),
		createObjectUrl: () => 'blob:test',
		revokeObjectUrl: () => {},
		loadYouTubeApi: createStubYouTubeApi().load,
		scheduleYouTubePoll: createStubPoll().schedule
	});
	const { controller, feedback } = createTestWorkbench({
		text: lyrics,
		selection: { anchor: 0, head: 0 },
		media: { repository: createInMemoryMediaRepository([]), player }
	});
	// The controller opens the initial draft's media on construction, and that
	// call detaches whatever was loaded before it looks for a record.
	await new Promise((resolve) => setTimeout(resolve, 0));
	await controller.media!.attachFile(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
	audio.setDuration(200);
	const view = await render(Workspace, {
		controller,
		editorComponent: EditorPane,
		harperProvider: { lint: async () => [], dispose: async () => {} }
	});
	await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
	await waitFor(() => expect(controller.editor.setLyricSync).toBeTypeOf('function'));
	controller.editor.setLineAnchors?.(finished);
	await screen.findByRole('button', { name: /^(Sync|Retime) lyrics$/ });
	const editor = view.container.querySelector<HTMLElement>('.cm-editor')!;
	const syncing = () => editor.classList.contains('ll-syncing');
	return { controller, feedback, player, view, syncing };
}

describe('a sync run in the workbench', () => {
	beforeEach(async () => {
		await page.viewport(1200, 800);
	});
	afterEach(async () => {
		await cleanup();
	});

	// Detaching is done from the audio dialog, which stays reachable mid-run.
	// The strip and the transport keys leave with the audio, so a run that
	// outlived it would have no way out on screen while the lyric refuses
	// every key typed at it.
	test('ends the run when its audio is detached, and takes typing again', async () => {
		const { controller, feedback, player, syncing } = await timedSong();
		await fireEvent.click(await screen.findByRole('button', { name: /^(Sync|Retime) lyrics$/ }));
		await waitFor(() => expect(syncing()).toBe(true));
		await fireEvent.click(await screen.findByRole('button', { name: 'Tap each line' }));

		await controller.media!.detach();

		await waitFor(() => expect(syncing()).toBe(false));
		expect(player.attached).toBe(false);
		const stopped = 'Sync stopped: the audio was detached.';
		expect(feedback.toasts.map((toast) => toast.message)).toContain(stopped);
		expect(screen.queryByRole('button', { name: 'Stop syncing' })).toBeNull();
		controller.editor.focus();
		await userEvent.keyboard('x');
		await waitFor(() => expect(controller.snapshot.text).toContain('x'));
		expect(feedback.toasts.map((toast) => toast.message)).not.toContain('Stop syncing to type.');

		// The question is the player's to draw and the player was gone, so the
		// stop was clean: the song coming back offers a run and asks nothing.
		await controller.media!.attachFile(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		expect(await screen.findByRole('button', { name: /^(Sync|Retime) lyrics$/ })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Restore previous' })).toBeNull();
	});
});
