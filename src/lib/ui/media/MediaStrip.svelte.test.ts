import { cdp, page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { createInMemoryMediaRepository } from '../state/in-memory.js';
import { createFeedbackState } from '../state/feedback.svelte.js';
import { createMediaPlayer } from '../state/media-player.svelte.js';
import { createMediaStore } from '../state/media-store.svelte.js';
import { bindTransportShortcuts } from '../state/media-shortcuts.js';
import { StubAudio } from '../state/media-test-audio.js';
import { createStubPoll, createStubYouTubeApi } from '../state/media-test-youtube.js';
import { appleStore, spotifyStore } from '../state/media-test-stores.js';
import type { MediaHandleRecord } from '#lib/persistence/index.js';
import ControlTooltip from '../primitives/ControlTooltip.svelte';
import ToastRegion from '../primitives/ToastRegion.svelte';
import MediaStrip from './MediaStrip.svelte';

function store(
	options: {
		records?: MediaHandleRecord[];
		file?: File;
		/** Injectable so a test can hold a reconnect open while it looks at the row. */
		pickFile?: () => Promise<{ file: File; handle?: FileSystemFileHandle } | undefined>;
		/** What reading the file finds: the gain for its sides, or nothing for mono. */
		sides?: number;
		/** Injectable so a test can keep the sides from getting ready. */
		makeSides?: () => Promise<Blob>;
	} = {}
) {
	const audio = new StubAudio();
	const feedback = createFeedbackState();
	// Nothing in this file reaches Google: the API is a stub and the poll is a
	// function the test would have to call.
	const youtube = createStubYouTubeApi();
	const poll = createStubPoll();
	const player = createMediaPlayer({
		feedback,
		createAudio: () => audio.asMediaElement(),
		sides: {
			measure: async () => options.sides,
			make: options.makeSides ?? (async () => new Blob())
		},
		createObjectUrl: () => 'blob:test',
		revokeObjectUrl: () => {},
		loadYouTubeApi: youtube.load,
		scheduleYouTubePoll: poll.schedule
	});
	const file = options.file ?? new File([''], 'track.mp3', { type: 'audio/mpeg' });
	const media = createMediaStore({
		repository: createInMemoryMediaRepository(options.records ?? []),
		feedback,
		draftId: () => 'draft-1',
		player,
		pickFile: options.pickFile ?? (async () => ({ file }))
	});

	return { audio, media, player, youtube };
}

/**
 * Fonts settled, before a box is measured.
 *
 * `vitest-setup-client.ts` loads `global.css`, which declares the Plex faces
 * `font-display: swap`, so a row drawn here is laid out in the fallback face
 * and laid out again when Plex decodes. The two assertions below take a
 * measurement and compare a later one against it, which a swap landing between
 * them turns into a comparison across two typefaces. It holds on a quiet
 * machine, where the swap falls outside the pair, and fails under load, where
 * it falls inside.
 *
 * Awaited after the render, not in a `beforeAll`: a face is only fetched once
 * something needs its glyphs, so asked for before anything is on screen this
 * resolves immediately and buys nothing.
 */
async function fontsSettled(): Promise<void> {
	await document.fonts.ready;
}

describe('MediaStrip', () => {
	it('runs the Escape family immediately from a focused control while dismissing its hint', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(125);
		player.seek(30);
		await render(MediaStrip, { props: { media } });
		await render(ControlTooltip, { props: {} });
		const stop = bindTransportShortcuts({
			mediaSession: null,
			transport: (action) => {
				player.transport(action);
				return true;
			}
		});
		try {
			const play = page.getByRole('button', { name: 'Play', exact: true }).element();
			play.focus();
			await expect
				.poll(() => document.querySelector('.control-tooltip')?.textContent)
				.toContain('Play');
			await userEvent.keyboard('{Escape}');
			expect(player.playing).toBe(true);
			await expect.poll(() => document.querySelector('.control-tooltip')).toBeNull();
			for (const [name, chord, position] of [
				['Back 2 seconds', '{Shift>}{Escape}{/Shift}', 28],
				['Forward 2 seconds', '{Alt>}{Escape}{/Alt}', 30]
			] as const) {
				page.getByRole('button', { name, exact: true }).element().focus();
				await expect
					.poll(() => document.querySelector('.control-tooltip')?.textContent)
					.toContain(name);
				await userEvent.keyboard(chord);
				expect(player.currentTime).toBe(position);
				await expect.poll(() => document.querySelector('.control-tooltip')).toBeNull();
			}
		} finally {
			stop();
			media.destroy();
		}
	});

	it('keeps a remembered source and its load control without an edit action', async () => {
		const { media } = store({
			records: [{ draftId: 'draft-1', name: 'sensommer.mp3', attachedAt: '2026-07-01T00:00:00Z' }]
		});
		await media.openFor('draft-1');

		await render(MediaStrip, { props: { media } });
		const controls = [...document.querySelector('.media-strip__controls')!.children];
		expect(controls[0]).toHaveClass('media-strip__pending-name');
		expect(controls[1]).toHaveClass('media-strip__reconnect');
		expect(page.getByRole('button', { name: 'Change audio source' }).elements()).toHaveLength(0);
	});

	/*
	 * The three transport controls name themselves through the same box the
	 * editor's action tray uses: one `describeControl` and one `ControlTooltip`,
	 * rather than the native `title` each of them carried, which is slow, unstyled,
	 * and worded differently on every platform.
	 *
	 * The caption under the glyph keeps the one keystroke worth learning; the box
	 * adds the label and the function-row key beside it, which is the split
	 * "The audio is a transport" already described and this is what implements it.
	 *
	 * The layer is rendered alongside rather than by the strip, the way these tests
	 * already render `LiveRegion` beside a toolbar: there is one box for the whole
	 * application and the strip is not where it lives.
	 */
	it('names each transport control and its keystroke without touching the row', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(125);

		await render(MediaStrip, { props: { media } });
		await render(ControlTooltip, { props: {} });

		const play = page.getByRole('button', { name: 'Play' });
		await expect.element(play).toBeVisible();
		await fontsSettled();
		const before = play.element().getBoundingClientRect().height;

		play.element().dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
		await expect
			.poll(() => document.querySelector('.control-tooltip')?.textContent)
			.toContain('Play');
		const tooltip = document.querySelector('.control-tooltip')!;
		// One keystroke, the one a transcriber's hands actually reach for: Escape,
		// the large key that cannot write into the document. `F8`, Space and the
		// chords stay in `aria-keyshortcuts`, because a control listing every way
		// to press it is a legend rather than a name.
		expect(tooltip.querySelector('kbd')?.textContent).toBe('Esc');
		expect(tooltip.textContent).not.toContain('F8');
		expect(tooltip.getAttribute('aria-hidden')).toBe('true');
		// `title` is gone: two tooltips for one control is the platform's and ours
		// disagreeing in front of the user.
		expect(play.element().hasAttribute('title')).toBe(false);

		// An attachment, not a wrapper: this row's height is budgeted to the pixel.
		expect(play.element().getBoundingClientRect().height).toBe(before);

		play.element().dispatchEvent(new PointerEvent('pointerleave', { bubbles: false }));
		await expect.poll(() => document.querySelectorAll('.control-tooltip').length).toBe(0);
	});

	it('offers the transport, the elapsed time, and the track at both ends', async () => {
		await page.viewport(800, 600);
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(125);

		await render(MediaStrip, { props: { media } });
		const modifier = navigator.platform.toLocaleLowerCase().includes('mac') ? 'Control' : 'Alt';

		const back = page.getByRole('button', { name: 'Back 2 seconds' });
		const play = page.getByRole('button', { name: 'Play' });
		const forward = page.getByRole('button', { name: 'Forward 2 seconds' });

		await expect.element(play).toBeVisible();
		await expect.element(back).toBeVisible();
		await expect.element(forward).toBeVisible();
		await expect
			.element(back)
			.toHaveAttribute('aria-keyshortcuts', `Shift+Escape F7 ${modifier}+J Control+Alt+J`);
		await expect
			.element(play)
			.toHaveAttribute('aria-keyshortcuts', `Escape F8 Space ${modifier}+K Control+Alt+K`);
		await expect
			.element(forward)
			.toHaveAttribute('aria-keyshortcuts', `Alt+Escape F9 ${modifier}+L Control+Alt+L`);
		// Nothing is printed under the glyphs. The keystroke was a caption for as
		// long as it had nowhere else to live; it lives in the shared tooltip now,
		// and drawn in both places it was the same fact twice, six pixels apart, in
		// the shortest row in the window. Re-adding a caption is the regression.
		for (const control of [back, play, forward]) {
			expect(control.element().querySelectorAll('kbd')).toHaveLength(0);
		}

		// The height rule the caption was written for still governs whatever is put
		// in this row next, so it is measured rather than deleted with it: the
		// control's *content* has to fit the height the row's other controls already
		// set, or the strip grows and every pixel it takes is a pixel off the
		// document. Content and not the box, because at narrow widths
		// `responsive.css` raises every `.button` to `lg` and the box stops
		// reporting what is inside it.
		const rate = page.getByRole('combobox');
		await fontsSettled();
		const parts = [...play.element().children].map((part) => part.getBoundingClientRect());
		const stack =
			Math.max(...parts.map((part) => part.bottom)) - Math.min(...parts.map((part) => part.top));
		expect(stack).toBeLessThanOrEqual((rate.element() as HTMLElement).offsetHeight);
		await expect.element(page.getByTestId('media-elapsed')).toHaveTextContent('0:00');
		await expect.element(page.getByText('2:05')).toBeVisible();
		await expect.element(page.getByText('track.mp3')).toBeVisible();
		await expect.element(page.getByRole('slider', { name: 'Seek' })).toBeEnabled();
	});

	// A timed song moves the side keys off seconds and onto lines, so a control
	// still naming a number of seconds would be naming something it no longer does.
	it('names the side controls after the lines once the song is timed', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(125);
		player.setCuePoints([12, 30]);
		player.seek(21);

		await render(MediaStrip, { props: { media } });

		await expect.element(page.getByRole('button', { name: 'Previous line' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Next line' })).toBeVisible();
		expect(page.getByRole('button', { name: 'Back 2 seconds' }).elements()).toHaveLength(0);
		player.seek(0);
		await expect.element(page.getByRole('button', { name: 'Back 2 seconds' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Forward 2 seconds' })).toBeVisible();
	});

	it('swaps the middle control to Pause while playing, keeping its slot', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(60);

		await render(MediaStrip, { props: { media } });

		await page.getByRole('button', { name: 'Play' }).click();
		await expect.element(page.getByRole('button', { name: 'Pause' })).toBeVisible();
		expect(page.getByRole('button', { name: 'Play' }).elements()).toHaveLength(0);

		await page.getByRole('button', { name: 'Pause' }).click();
		await expect.element(page.getByRole('button', { name: 'Play' })).toBeVisible();
	});

	// A scrubber that spans an unknown range is a control that cannot be aimed.
	it('holds the scrubber until the browser has read the duration', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));

		await render(MediaStrip, { props: { media } });

		await expect.element(page.getByRole('slider', { name: 'Seek' })).toBeDisabled();
	});

	// A reopened draft reports its position before the metadata that says how long
	// the song is, so the value is handed to a range still spanning one second. The
	// browser clamps it, and Svelte will not push it again, because `currentTime`
	// has not changed since the value it cached, so the thumb stays at the clamp beside a
	// readout printing the truth.
	it('moves the thumb to a restored position once the duration arrives', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }), {
			name: 'track.mp3',
			startAt: 112
		});

		await render(MediaStrip, { props: { media } });

		const seek = page.getByRole('slider', { name: 'Seek' });
		await expect.element(page.getByTestId('media-elapsed')).toHaveTextContent('1:52');
		audio.setDuration(161);
		await expect.element(seek).toHaveValue('112');
		// The shared input shadow must not draw a rounded box around the timeline.
		expect(getComputedStyle(seek.element()).boxShadow).toBe('none');
	});

	/*
	 * What the raw value pair says out loud is `112.35 of 241.4`, several times a
	 * second while the track runs: the step is a hundredth of a second and the
	 * range is the song's length in seconds. The readouts either side of the
	 * control already say the two facts in `m:ss`; this says the same.
	 */
	it('reads the playhead out in minutes and seconds rather than in raw steps', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }), {
			name: 'track.mp3',
			startAt: 112
		});

		await render(MediaStrip, { props: { media } });

		const seek = page.getByRole('slider', { name: 'Seek' });
		// Before the metadata, the control cannot be aimed and says so rather than
		// reporting a range that is not the song's.
		await expect.element(seek).toHaveAttribute('aria-valuetext', 'Not seekable yet');

		audio.setDuration(241);
		await expect.element(seek).toHaveAttribute('aria-valuetext', '1:52 of 4:01');
	});

	it.each([390, 640, 641, 800, 1496])(
		'keeps pending transport to one row and grows only for wrapped playback at %ipx',
		async (width) => {
			await page.viewport(width, 844);
			try {
				const { media } = store({
					records: [
						{ draftId: 'draft-1', name: 'sensommer.mp3', attachedAt: '2026-07-01T00:00:00Z' }
					]
				});
				await media.openFor('draft-1');

				await render(MediaStrip, { props: { media } });
				await render(ControlTooltip, { props: {} });

				const reconnect = page.getByRole('button', { name: 'Reconnect audio: sensommer.mp3' });
				await expect.element(reconnect).toBeVisible();
				expect(reconnect.element().textContent?.trim()).toBe('Reconnect audio');
				// Forgetting a remembered source lives in the audio dialog beside every
				// other answer to what the draft's song is; re-adding it here is the
				// regression. The song holds the row's start while the Load control keeps
				// the far end, so the action sits still whatever the name measures.
				expect(page.getByRole('button', { name: 'Forget sensommer.mp3' }).elements()).toHaveLength(
					0
				);
				expect(page.getByRole('button', { name: 'Play' }).elements()).toHaveLength(0);
				expect(page.getByRole('slider', { name: 'Seek' }).elements()).toHaveLength(0);

				const strip = page.getByTestId('media-strip').element().getBoundingClientRect();
				const name = document.querySelector<HTMLElement>('.media-strip__pending-name')!;
				const load = reconnect.element().getBoundingClientRect();
				expect(load.left).toBeGreaterThan(name.getBoundingClientRect().right);
				expect(strip.right - load.right).toBeCloseTo(12, 0);
				const controls = document.querySelector<HTMLElement>('.media-strip__controls')!;
				const controlStyle = getComputedStyle(controls);
				expect(controls.getBoundingClientRect().height).toBeCloseTo(
					load.height +
						parseFloat(controlStyle.paddingTop) +
						parseFloat(controlStyle.paddingBottom),
					0
				);

				expect(controls.getBoundingClientRect().right - load.right).toBeGreaterThanOrEqual(2);
				// The bordered tier's edge is a shadow ring outside its box and the row
				// is a scroller, so an exact fit clips it. The button must stand clear
				// of the strip's own top edge.
				expect(load.top - strip.top).toBeGreaterThanOrEqual(1);

				// A remembered file names no key. Reopening it takes a permission
				// prompt or a file chooser, the browser grants those to a press on the
				// control and never to Escape, and a hint naming a key that cannot do
				// the job is a lie told on hover.
				reconnect.element().dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
				await expect
					.poll(() => document.querySelector('.control-tooltip')?.textContent)
					.toContain('Reconnect audio: sensommer.mp3');
				expect(document.querySelector('.control-tooltip kbd')).toBeNull();
				expect(reconnect.element().hasAttribute('aria-keyshortcuts')).toBe(false);

				// Playback only adds height when its timing controls take a second row.
				await media.attachFile(new File([''], 'sensommer.mp3', { type: 'audio/mpeg' }));
				await expect.element(page.getByRole('button', { name: 'Play' })).toBeVisible();
				const loadedHeight = page
					.getByTestId('media-strip')
					.element()
					.getBoundingClientRect().height;
				if (width <= 640) {
					expect(loadedHeight).toBeGreaterThan(strip.height);
				} else {
					expect(loadedHeight).toBeLessThanOrEqual(strip.height);
				}
			} finally {
				await page.viewport(800, 600);
			}
		}
	);

	// The pending row's one control goes quiet while it is answering: a reconnect
	// waits on a permission prompt, and a control that stays live over a press it
	// cannot complete cleanly reads as broken.
	it('takes the pending row’s control out of use while it is answering', async () => {
		let choose: (() => void) | undefined;
		const { media } = store({
			records: [{ draftId: 'draft-1', name: 'sensommer.mp3', attachedAt: '2026-07-01T00:00:00Z' }],
			// Held open, which is what a real picker is: the row stays on screen with
			// both its controls in it for as long as somebody takes to answer.
			pickFile: () =>
				new Promise((resolve) => {
					choose = () => resolve({ file: new File([''], 'sensommer.mp3') });
				})
		});
		await media.openFor('draft-1');

		await render(MediaStrip, { props: { media } });

		const reconnect = page.getByRole('button', { name: 'Reconnect audio: sensommer.mp3' });
		await expect.element(reconnect).toBeEnabled();

		const button = reconnect.element();
		const reconnecting = media.reconnect();
		await expect.element(button).toBeDisabled();
		await expect.element(button).toHaveAccessibleName('Loading… sensommer.mp3');

		choose?.();
		await reconnecting;
	});

	it('reconnects into the full transport when the control is pressed', async () => {
		const { media } = store({
			records: [{ draftId: 'draft-1', name: 'sensommer.mp3', attachedAt: '2026-07-01T00:00:00Z' }]
		});
		await media.openFor('draft-1');

		await render(MediaStrip, { props: { media } });

		await page.getByRole('button', { name: 'Reconnect audio: sensommer.mp3' }).click();

		await expect.element(page.getByRole('button', { name: 'Play' })).toBeVisible();
		expect(media.pendingName).toBeUndefined();
		expect(media.player.attached).toBe(true);
	});

	// The error is prose in the row, not a tinted box appearing inside the strip,
	// and the file stays named so re-attaching is one press away.
	it('states a decode failure in place of the scrubber', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'broken.mp3', { type: 'audio/mpeg' }));
		audio.dispatchEvent(new Event('error'));

		await render(MediaStrip, { props: { media } });

		await expect.element(page.getByText('That file could not be played.')).toBeVisible();
		expect(page.getByRole('slider', { name: 'Seek' }).elements()).toHaveLength(0);
		await expect.element(page.getByText('broken.mp3')).toBeVisible();
	});

	/*
	 * And it gives the scrubber back when the source recovers. The error was only
	 * ever cleared by an attach or a detach, so one transient failure (a refused
	 * token since refreshed, a device that came back) left this sentence standing
	 * in the scrubber's place for the rest of the attachment, over a track the
	 * user could hear playing.
	 */
	it('gives the scrubber back once the source reports it is playing', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.dispatchEvent(new Event('error'));

		await render(MediaStrip, { props: { media } });
		await expect.element(page.getByText('That file could not be played.')).toBeVisible();

		await audio.play();

		expect(page.getByText('That file could not be played.').elements()).toHaveLength(0);
		await expect.element(page.getByRole('slider', { name: 'Seek' })).toBeVisible();
	});

	// The transport is the same transport whichever source is playing, and this row
	// is only the transport. The picture belongs to the right panel's foot, so
	// attaching a video must not grow the editor column by a frame.
	it('draws no picture for either source', async () => {
		const { audio, media, player } = store();
		await render(MediaStrip, { props: { media } });

		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(125);
		await expect.element(page.getByRole('button', { name: 'Play' })).toBeVisible();
		expect(document.querySelectorAll('.media-video')).toHaveLength(0);

		await media.attachYouTube('https://youtu.be/dQw4w9WgXcQ');

		await expect.element(page.getByRole('button', { name: 'Play' })).toBeVisible();
		expect(document.querySelectorAll('.media-video')).toHaveLength(0);
	});

	// `loadVideoById` autoplays by design, so reusing an existing player (a draft
	// switch, a reconnect, an HMR reload) started the song on its own.
	it('does not start playing when an existing player is reused', async () => {
		const { media, player, youtube } = store();
		await media.attachYouTube('https://youtu.be/dQw4w9WgXcQ');
		player.mountVideo(document.createElement('div'));
		const video = youtube.players.at(-1);
		if (!video) throw new Error('no player was built');
		video.ready({ duration: 200 });
		expect(player.playing).toBe(false);

		// The same video adopted again, the way `openFor` does on a draft switch.
		await media.attachYouTube('https://youtu.be/dQw4w9WgXcQ');

		expect(youtube.players).toHaveLength(1);
		expect(player.playing).toBe(false);
	});

	it('offers only the rates the attached source will apply', async () => {
		const { media, player, youtube } = store();
		await media.attachYouTube('https://youtu.be/dQw4w9WgXcQ');
		// The picture draws in the right panel, so nothing this row renders builds a
		// player. Stand in for that mount: what is under test here is the strip's
		// speed control answering to whatever the source turns out to allow.
		player.mountVideo(document.createElement('div'));

		await render(MediaStrip, { props: { media } });

		const select = page.getByRole('combobox', { name: 'Playback speed' });
		await expect.element(select).toBeVisible();
		// Until the player answers, the workbench's own offer stands; a control
		// that collapsed to one option and grew back would be worse than either.
		await select.click();
		await expect.poll(() => page.getByRole('option').elements()).toHaveLength(5);
		await userEvent.keyboard('{Escape}');
		await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();

		const video = youtube.players.at(-1);
		if (!video) throw new Error('The strip mounted no player for the video.');
		video.rates = [0.5, 1, 2];
		video.ready({ duration: 200 });

		expect(player.availableRates).toEqual([0.5, 1]);
		await expect.element(select).toBeVisible();
		await select.click();
		await expect
			.poll(() =>
				page
					.getByRole('option')
					.elements()
					.map((option) => option.textContent?.trim())
			)
			.toEqual(['0.5×', '1×']);
	});

	it('says which question the waiting control is asking', async () => {
		const { media } = store({
			records: [
				{
					draftId: 'draft-1',
					name: 'Sensommer',
					source: 'youtube',
					videoId: 'dQw4w9WgXcQ',
					attachedAt: '2026-07-01T00:00:00Z'
				}
			]
		});
		await media.openFor('draft-1');

		await render(MediaStrip, { props: { media } });

		// Naming YouTube in the control is what makes the press the consent: a bare
		// "Reconnect" would spend it without saying so.
		const load = page.getByRole('button', { name: 'Load audio: Sensommer from YouTube' });
		await expect.element(load).toBeVisible();
		expect(page.getByRole('button', { name: 'Reconnect Sensommer' }).elements()).toHaveLength(0);

		// A catalogue source needs no file chooser, so a bare Escape can load it,
		// and the control says so where every other named control names its key.
		await render(ControlTooltip, { props: {} });
		load.element().dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
		await expect
			.poll(() => document.querySelector('.control-tooltip kbd')?.textContent)
			.toBe('Esc');
		expect(load.element().getAttribute('aria-keyshortcuts')).toBe('Escape');
	});

	// Timing the whole lyric is a transport activity, so its control is in the
	// transport. While a run is under way the strip stops naming the file and
	// offers the tap instead. The document has quietly stopped taking typing, and
	// `Stop syncing` explains that only to someone who already knows what syncing
	// is. The tap is a real control on every pointer, not one that appears under a
	// coarse one: a button that exists only on some devices is one nobody tests.
	it('offers the sync control and swaps the track name for the tap while it runs', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		let active = $state(false);
		let taps = 0;
		const sync = {
			get active() {
				return active;
			},
			toggle: () => {
				active = !active;
			},
			tap: () => {
				taps += 1;
			}
		};

		await render(MediaStrip, { props: { media, sync } });

		await expect.element(page.getByText('track.mp3')).toBeVisible();
		expect(page.getByRole('button', { name: 'Tap each line' }).elements()).toHaveLength(0);

		await page.getByRole('button', { name: 'Sync lyrics' }).click();

		expect(sync.active).toBe(true);
		await expect.element(page.getByRole('button', { name: 'Stop syncing' })).toBeVisible();
		// The run's keys, all four, where the file name was: a run changes what
		// Space and Backspace do, and nothing else on screen says so. Escape is
		// named for what it does here, which is what it does everywhere.
		const legend = page.getByRole('group', { name: 'Keys while syncing' });
		await expect.element(legend).toBeVisible();
		const entries = () =>
			[...legend.element().querySelectorAll<HTMLElement>('.media-strip__key')].map((entry) =>
				[...entry.querySelectorAll<HTMLElement>('kbd, :scope > span > span[data-shown="true"]')]
					.map((part) => part.textContent?.trim())
					.concat(
						[...entry.childNodes]
							.filter((node) => node.nodeType === Node.TEXT_NODE)
							.map((node) => node.textContent?.trim() ?? '')
							.filter(Boolean)
					)
					.join(' ')
			);
		expect(entries()).toEqual([
			'Space tap',
			expect.stringMatching(/^(Backspace|⌫) take back$/u),
			'Esc play',
			expect.stringMatching(/^(Ctrl\+Alt\+S|⌃⌥S) stop$/u)
		]);
		expect(page.getByText('Esc stops').elements()).toHaveLength(0);

		// The tape running, the same key pauses, and the entry after it has not
		// moved: both words hold the slot and one is drawn.
		const stopEntry = () =>
			legend.element().querySelector('.media-strip__key:last-child')!.getBoundingClientRect().left;
		const before = stopEntry();
		player.play();
		await expect.poll(() => entries()[2]).toBe('Esc pause');
		expect(stopEntry()).toBe(before);
		player.pause();
		// The control names the chord that makes its press from anywhere.
		const stop = page.getByRole('button', { name: 'Stop syncing' }).element();
		expect(stop.getAttribute('aria-keyshortcuts')).toBe('Control+Alt+S');
		expect(stop.getAttribute('title')).toMatch(/\((Ctrl\+Alt\+S|⌃⌥S)\)$/u);
		expect(page.getByText('track.mp3').elements()).toHaveLength(0);

		// The press runs the run's own command, which is the whole point of the
		// control: a phone has no `Space` to stand in for it.
		await page.getByRole('button', { name: 'Tap each line' }).click();
		expect(taps).toBe(1);
	});

	// At rest the row is one line and scrolls sideways. A run adds a line of
	// text that is not a control, and beside the scrubber on a laptop-width
	// window there is no room for it. Scrolled off the end it would be the one
	// thing a run has to say, unsaid, so it goes above the controls instead,
	// and the controls keep the row they were pressed on.
	it('moves the legend above the controls when the row has no room for it', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(125);
		let active = $state(false);
		const sync = {
			get active() {
				return active;
			},
			toggle: () => {
				active = !active;
			},
			tap: () => {}
		};

		try {
			await page.viewport(1280, 600);
			await render(MediaStrip, { props: { media, sync } });
			await fontsSettled();
			const control = page.getByRole('button', { name: /sync/iu });
			const row = document.querySelector<HTMLElement>('.media-strip__controls')!;

			await control.click();
			const legend = page.getByRole('group', { name: 'Keys while syncing' });
			await expect.element(legend).toBeVisible();
			const box = (locator: typeof legend) => locator.element().getBoundingClientRect();

			// Room beside the controls: one line, as at rest.
			expect(box(legend).top).toBeLessThan(box(control).bottom);
			expect(box(legend).bottom).toBeGreaterThan(box(control).top);

			await page.viewport(700, 600);
			await expect.poll(() => box(legend).bottom).toBeLessThanOrEqual(box(control).top);
			// Nothing scrolled off the end, and the legend is whole.
			expect(row.scrollWidth).toBe(row.clientWidth);
			expect(box(legend).left).toBeGreaterThanOrEqual(row.getBoundingClientRect().left);
			expect(box(legend).right).toBeLessThanOrEqual(row.getBoundingClientRect().right);
			// The play button is still level with the control it shares a row with.
			const play = page.getByRole('button', { name: /^(Play|Pause)$/u });
			const middle = (rect: DOMRect) => rect.top + rect.height / 2;
			expect(Math.abs(middle(box(play)) - middle(box(control)))).toBeLessThanOrEqual(1);
		} finally {
			await page.viewport(800, 600);
		}
	});

	// One tap in a linked section timed the rest of it. The strip says what was
	// written, by the names the Linking panel uses, with the one press that
	// refuses it, and the sentence stays for as long as the editor reports it.
	it('says what a linked fill timed, with Time by hand beside it', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		let fill = $state<
			{ section: string; from: string; lines: number; syncing: boolean } | undefined
		>({ section: 'Chorus 2', from: 'Chorus 1', lines: 3, syncing: true });
		let refused = 0;
		const sync = {
			active: true,
			get fill() {
				return fill;
			},
			timeByHand: () => {
				refused += 1;
				fill = undefined;
			},
			toggle: () => {},
			tap: () => {}
		};

		await render(MediaStrip, { props: { media, sync } });

		const notice = page.getByRole('group', { name: 'Linked section timed' });
		await expect.element(notice).toBeVisible();
		await expect.element(notice.getByText('Chorus 2: 3 lines timed from Chorus 1')).toBeVisible();
		// The run's own controls are still there: this is a notice, not a question
		// that holds the run.
		await expect.element(page.getByRole('button', { name: 'Stop syncing' })).toBeVisible();

		fill = { section: 'Chorus 2', from: 'Chorus 1', lines: 1, syncing: true };
		await expect.element(notice.getByText('Chorus 2: 1 line timed from Chorus 1')).toBeVisible();

		await notice.getByRole('button', { name: 'Time by hand' }).click();

		expect(refused).toBe(1);
		expect(page.getByRole('group', { name: 'Linked section timed' }).elements()).toHaveLength(0);
	});

	// The tap is pressed in rhythm without looking, so nothing under it may move
	// when the notice arrives or leaves. It takes a line of its own above the
	// controls at every width, and the strip grows upward by that line.
	it('puts the notice above the controls and moves none of them', async () => {
		const { audio, media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		audio.setDuration(125);
		let fill = $state<
			{ section: string; from: string; lines: number; syncing: boolean } | undefined
		>();
		const sync = {
			active: true,
			get fill() {
				return fill;
			},
			timeByHand: () => {},
			toggle: () => {},
			tap: () => {}
		};

		try {
			for (const width of [1280, 700]) {
				fill = undefined;
				await page.viewport(width, 600);
				if (width === 1280) await render(MediaStrip, { props: { media, sync } });
				await fontsSettled();
				const row = document.querySelector<HTMLElement>('.media-strip__controls')!;
				const left = (name: string | RegExp) =>
					page.getByRole('button', { name }).element().getBoundingClientRect().left;
				const before = {
					stop: left('Stop syncing'),
					tap: left('Tap each line'),
					play: left(/^(Play|Pause)$/u)
				};
				const fromBottom = (name: string) =>
					row.getBoundingClientRect().bottom -
					page.getByRole('button', { name }).element().getBoundingClientRect().bottom;
				const stopFromBottom = fromBottom('Stop syncing');

				fill = { section: 'Chorus 2', from: 'Chorus 1', lines: 3, syncing: true };
				const notice = page.getByRole('group', { name: 'Linked section timed' });
				await expect.element(notice).toBeVisible();
				const box = notice.element().getBoundingClientRect();
				const stop = page
					.getByRole('button', { name: 'Stop syncing' })
					.element()
					.getBoundingClientRect();

				// Above the run's controls, whole, and nothing scrolled off the end.
				expect(box.bottom).toBeLessThanOrEqual(stop.top);
				expect(row.scrollWidth).toBe(row.clientWidth);
				expect(box.right).toBeLessThanOrEqual(row.getBoundingClientRect().right);
				// No control moved sideways, and each kept its distance from the
				// strip's foot, which is the edge that stays put in the workbench.
				// Within half a pixel: a wrapped row is measured in fractions.
				const still = (now: number, was: number) =>
					expect(Math.abs(now - was)).toBeLessThanOrEqual(0.5);
				still(left('Stop syncing'), before.stop);
				still(left('Tap each line'), before.tap);
				still(left(/^(Play|Pause)$/u), before.play);
				still(fromBottom('Stop syncing'), stopFromBottom);
			}
		} finally {
			await page.viewport(800, 600);
		}
	});

	// A fill that timed the song's last line finished the run in the same press.
	// The notice is still owed, so it stands beside the resting control, and its
	// action says what it does from there.
	it('keeps the notice after a run the fill finished', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		const sync = {
			active: false,
			complete: true,
			fill: { section: 'Chorus 3', from: 'Chorus 1', lines: 3, syncing: false },
			timeByHand: () => {},
			toggle: () => {},
			tap: () => {}
		};

		await render(MediaStrip, { props: { media, sync } });

		const notice = page.getByRole('group', { name: 'Linked section timed' });
		await expect.element(notice.getByText('Chorus 3: 3 lines timed from Chorus 1')).toBeVisible();
		await expect
			.element(notice.getByRole('button', { name: 'Time by hand' }))
			.toHaveAttribute('title', 'Start a run over this section and tap its lines yourself');
		await expect.element(page.getByRole('button', { name: 'Retime lyrics' })).toBeVisible();
	});

	// A standing selection renames the press before it is made: the run it
	// starts covers the selection and nothing else, and a label that only changed
	// afterwards would be a control doing something it never offered. It outranks
	// the finished state, because selected lines over a fully timed song are a
	// request to re-time exactly those lines.
	it('renames the control while a selection scopes the run', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		let scopes = $state(true);
		const sync = {
			active: false,
			complete: true,
			get scopesSelection() {
				return scopes;
			},
			toggle: () => {},
			tap: () => {}
		};

		await render(MediaStrip, { props: { media, sync } });

		await expect.element(page.getByRole('button', { name: 'Sync selection' })).toBeVisible();

		scopes = false;
		await expect.element(page.getByRole('button', { name: 'Retime lyrics' })).toBeVisible();
	});

	// The skip past already-timed lines is contextual twice over: it exists only
	// while a run is under way, and only while the run has timed lines between it
	// and the next untimed one. Offered the rest of the time it would be a press
	// that does nothing, the failure `availableRates` exists to prevent, and
	// its own disappearance after the last gap is the one sign the run gives
	// that nothing ahead still wants a time.
	it('offers the skip only while a run has timed lines to skip past', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		let active = $state(false);
		let canSkip = $state(false);
		let skips = 0;
		const sync = {
			get active() {
				return active;
			},
			get canSkip() {
				return canSkip;
			},
			toggle: () => {
				active = !active;
			},
			tap: () => {},
			skip: () => {
				skips += 1;
			}
		};

		await render(MediaStrip, { props: { media, sync } });

		await page.getByRole('button', { name: 'Sync lyrics' }).click();

		// A run with no gap ahead draws no skip: absent, not disabled.
		await expect.element(page.getByRole('button', { name: 'Tap each line' })).toBeVisible();
		expect(page.getByRole('button', { name: 'Skip timed lines' }).elements()).toHaveLength(0);

		canSkip = true;
		// The press runs the run's own command, like the tap beside it.
		await page.getByRole('button', { name: 'Skip timed lines' }).click();
		expect(skips).toBe(1);

		canSkip = false;
		await expect
			.element(page.getByRole('button', { name: 'Skip timed lines' }))
			.not.toBeInTheDocument();
	});

	// A finished song states that it is finished, and is still the same one-press
	// control: `runStart` reads a fully timed lyric as a fresh pass from the top,
	// so a readout here would take away the only way to re-time a song.
	it('reads Retime lyrics when every line is timed, and still starts a fresh run', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		let active = $state(false);
		const sync = {
			get active() {
				return active;
			},
			complete: true,
			toggle: () => {
				active = !active;
			},
			tap: () => {}
		};

		await render(MediaStrip, { props: { media, sync } });

		await page.getByRole('button', { name: 'Retime lyrics' }).click();

		expect(sync.active).toBe(true);
		await expect.element(page.getByRole('button', { name: 'Stop syncing' })).toBeVisible();
	});

	// A retime stopped early has replaced part of a finished pass. The question
	// stands where the sync control stood and nowhere else: one decision on
	// screen, and no second run started over one still open.
	it('asks which timing to keep in the sync control’s slot, and nothing else there', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		let retime = $state<{ changed: number } | undefined>({ changed: 2 });
		const answers: boolean[] = [];
		const sync = {
			active: false,
			complete: true,
			get retime() {
				return retime;
			},
			answerRetime: (keep: boolean) => {
				answers.push(keep);
				retime = undefined;
			},
			toggle: () => {},
			tap: () => {}
		};

		await render(MediaStrip, { props: { media, sync } });

		const question = page.getByRole('group', { name: 'Sync stopped early' });
		await expect.element(question).toBeVisible();
		await expect.element(question.getByText('2 lines retimed')).toBeVisible();
		expect(
			page.getByRole('button', { name: /retime lyrics|sync lyrics/iu }).elements()
		).toHaveLength(0);
		// The track name gives its room to the question, as it does to a run.
		expect(page.getByText('track.mp3').elements()).toHaveLength(0);

		await page.getByRole('button', { name: 'Restore previous' }).click();

		expect(answers).toEqual([false]);
		await expect.element(page.getByRole('button', { name: 'Retime lyrics' })).toBeVisible();
		await expect.element(page.getByText('track.mp3')).toBeVisible();
		expect(page.getByRole('group', { name: 'Sync stopped early' }).elements()).toHaveLength(0);
	});

	it('keeps the new timing on the other answer, and counts one line as one', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		let retime = $state<{ changed: number } | undefined>({ changed: 1 });
		const answers: boolean[] = [];
		const sync = {
			active: false,
			get retime() {
				return retime;
			},
			answerRetime: (keep: boolean) => {
				answers.push(keep);
				retime = undefined;
			},
			toggle: () => {},
			tap: () => {}
		};

		await render(MediaStrip, { props: { media, sync } });

		await expect
			.element(page.getByRole('group', { name: 'Sync stopped early' }).getByText('1 line retimed'))
			.toBeVisible();

		await page.getByRole('button', { name: 'Keep new timing' }).click();

		expect(answers).toEqual([true]);
		await expect.element(page.getByRole('button', { name: 'Sync lyrics' })).toBeVisible();
	});

	// `Stop syncing` and the question trade one slot, so a press from the
	// keyboard would otherwise leave focus on a button that is gone. It lands on
	// the question as a whole, never on an answer: a second `Enter` meant for
	// the control that just left must not pick one.
	it('moves keyboard focus to the question, and back to the control once answered', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		let active = $state(true);
		let retime = $state<{ changed: number } | undefined>();
		const sync = {
			get active() {
				return active;
			},
			get retime() {
				return retime;
			},
			answerRetime: () => {
				retime = undefined;
			},
			toggle: () => {
				active = false;
				retime = { changed: 3 };
			},
			tap: () => {}
		};

		await render(MediaStrip, { props: { media, sync } });

		(page.getByRole('button', { name: 'Stop syncing' }).element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');

		const question = page.getByRole('group', { name: 'Sync stopped early' });
		await expect.element(question).toHaveFocus();

		await userEvent.keyboard('{Tab}');
		await expect.element(page.getByRole('button', { name: 'Keep new timing' })).toHaveFocus();
		await userEvent.keyboard('{Enter}');

		await expect.element(page.getByRole('button', { name: 'Sync lyrics' })).toHaveFocus();
	});

	// A phone parks focus on the tap control to keep the keyboard down, and its
	// presses are touches. Following that focus would ring the question after a
	// touch that never asked for focus.
	it('leaves focus alone when the press that stopped the run was a pointer', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		let active = $state(true);
		let retime = $state<{ changed: number } | undefined>();
		const sync = {
			get active() {
				return active;
			},
			get retime() {
				return retime;
			},
			answerRetime: () => {},
			toggle: () => {
				active = false;
				retime = { changed: 3 };
			},
			tap: () => {}
		};

		await render(MediaStrip, { props: { media, sync } });

		(page.getByRole('button', { name: 'Tap each line' }).element() as HTMLElement).focus();
		await page.getByRole('button', { name: 'Stop syncing' }).click();

		const question = page.getByRole('group', { name: 'Sync stopped early' });
		await expect.element(question).toBeVisible();
		await expect.element(question).not.toHaveFocus();
	});

	// A strip mounted without one has nothing to toggle, which is what keeps the
	// control from appearing in a build whose editor cannot enter the mode.
	it('draws no sync control when the shell offers none', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));

		await render(MediaStrip, { props: { media } });

		await expect.element(page.getByText('track.mp3')).toBeVisible();
		expect(page.getByRole('button', { name: /sync/iu }).elements()).toHaveLength(0);
	});

	/**
	 * The loop is listen, pause, type, so a press on the transport must not take
	 * focus off the document. On a phone that is the whole difference between
	 * pausing to fix a word and pausing, losing the keyboard, and tapping back into
	 * the line to get it again.
	 *
	 * Asserted on `defaultPrevented` rather than on where focus ended up, because
	 * moving focus *is* the default action being prevented: there is nothing left
	 * to observe afterwards.
	 */
	it('keeps the caret in the document when a transport button is pressed', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));

		await render(MediaStrip, { props: { media } });

		const play = page.getByRole('button', { name: 'Play' }).element();
		const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
		play.dispatchEvent(press);

		expect(press.defaultPrevented).toBe(true);
		const touch = new PointerEvent('pointerdown', {
			pointerType: 'touch',
			bubbles: true,
			cancelable: true
		});
		play.dispatchEvent(touch);
		expect(touch.defaultPrevented).toBe(false);
	});

	/**
	 * The scrubber and the rate control are the exception. Both need their own
	 * press (one to drag, one to open) and both are aimed rather than tapped, so
	 * a lost keyboard is the cheaper of the two costs.
	 */
	it('leaves the scrubber and the rate control their own press', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));

		await render(MediaStrip, { props: { media } });

		for (const control of [
			page.getByRole('slider').element(),
			page.getByRole('combobox').element()
		]) {
			const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
			control.dispatchEvent(press);
			expect(press.defaultPrevented).toBe(false);
		}
	});

	// The X sat at the end of the most-operated row in the window and was hit by
	// accident more often than on purpose. Detaching lives in the audio dialog
	// now, behind a deliberate press, for a remembered source no less than an
	// attached one; re-adding a control for it here is the regression.
	it('offers no detach control while audio is attached', async () => {
		const { media } = store();
		await media.attachFile(new File([''], 'track.mp3', { type: 'audio/mpeg' }));

		await render(MediaStrip, { props: { media } });

		await expect.element(page.getByRole('slider', { name: 'Seek' })).toBeVisible();
		expect(page.getByRole('button', { name: 'Detach track.mp3' }).elements()).toHaveLength(0);
	});
});

/*
 * The row's other hand-off, and the only one that leaves this component
 * entirely: a toast is drawn by a fixed region the app layout mounts, so the
 * strip's height is published on `<html>` and read there. Measured rather than
 * compared against a constant, because the whole reason it is published is that
 * the row's height is not one.
 */
describe('MediaStrip and the toasts above it', () => {
	function toastOffset(): number {
		const region = document.querySelector('.toast-region');
		if (!region) throw new Error('no toast region');
		return Number.parseFloat(getComputedStyle(region).bottom);
	}

	it('lifts the toast region by the row it would otherwise cover', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));

		await render(ToastRegion, { props: { feedback: createFeedbackState() } });
		const overFoot = toastOffset();

		await render(MediaStrip, { props: { media } });
		await fontsSettled();

		const strip = page.getByTestId('media-strip').element();
		const height = strip.getBoundingClientRect().height;
		expect(height).toBeGreaterThan(0);

		// The observer writes on the frame after layout, so this is polled rather
		// than read: a strip whose height never reaches the region is the bug.
		await expect.poll(() => toastOffset()).toBeCloseTo(overFoot + height, 0);
	});

	// The other half, and the same failure wearing the other hat: a height left on
	// `<html>` after the row goes holds every later toast above a strip that is no
	// longer drawn.
	it('gives the height back when the strip goes', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));

		await render(ToastRegion, { props: { feedback: createFeedbackState() } });
		const overFoot = toastOffset();

		const strip = await render(MediaStrip, { props: { media } });
		await expect.poll(() => toastOffset()).toBeGreaterThan(overFoot);

		await strip.unmount();
		await expect.poll(() => toastOffset()).toBeCloseTo(overFoot, 0);
	});
});

/*
 * The strip's half of one hand-off: it names the song and carries the mark only
 * where no cover band is going to. `MediaAttribution.svelte.test.ts` covers what
 * the two marks are, and `MediaArtwork.svelte.test.ts` covers the band carrying
 * them; these two pin which surface draws them at all.
 */
describe('MediaStrip attribution', () => {
	it('names a local file itself, and attributes nobody for it', async () => {
		const { media, player } = store();
		player.attach(new File([''], 'track.mp3', { type: 'audio/mpeg' }));
		await render(MediaStrip, { props: { media } });

		expect(document.querySelector('.media-strip__name')?.textContent).toBe('track.mp3');
		expect(document.querySelector('.media-attribution__spotify')).toBeNull();
		expect(document.querySelector('.media-attribution__apple')).toBeNull();
	});

	/*
	 * The bug this pins is a flash rather than a missing element: keyed on
	 * `player.artwork`, the strip drew the name and the badge for as long as the
	 * catalogue read took and then handed both to the band. So the assertion is
	 * made on a song whose cover has *not* arrived, which is exactly the moment
	 * the old condition was true.
	 */
	it.each([
		['Apple Music', appleStore],
		['Spotify', spotifyStore]
	])(
		'keeps the song and its attribution with playback for %s before artwork arrives',
		async (_case, open) => {
			const { media, player } = await open();
			expect(player.artwork).toBeUndefined();

			await render(MediaStrip, { props: { media } });

			const strip = page.getByTestId('media-strip').element();
			expect(strip.querySelector('.media-artwork__title')?.textContent).toBeTruthy();
			expect(
				strip.querySelectorAll('.media-attribution__spotify, .media-attribution__apple')
			).toHaveLength(1);
			expect(strip.querySelector('.media-strip__controls .media-artwork')).toBeNull();
			expect(page.getByRole('button', { name: 'Change audio source' }).elements()).toHaveLength(0);
			await expect.element(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();

			// Source links are siblings of playback, including display:contents on
			// wide screens. Both must travel with the same entrance.
			const animation = strip.getAnimations()[0]!;
			expect(animation).toBeDefined();
			animation.pause();
			const attribution = strip.querySelector<HTMLElement>('.media-artwork__aside')!;
			const controls = strip.querySelector<HTMLElement>('.media-strip__controls')!;
			animation.currentTime = 0;
			const before = [
				attribution.getBoundingClientRect().top,
				controls.getBoundingClientRect().top
			];
			animation.currentTime = Number(animation.effect!.getTiming().duration);
			const travel = [
				before[0]! - attribution.getBoundingClientRect().top,
				before[1]! - controls.getBoundingClientRect().top
			];
			expect(travel[0]).toBeGreaterThan(0);
			expect(travel[0]).toBeCloseTo(travel[1]!, 1);
			animation.finish();
		}
	);
});

it('offers a way out while the sides take their time, without moving the row', async () => {
	const { player, audio, media } = store({ sides: 2, makeSides: () => new Promise(() => {}) });
	player.attach(new File(['x'], 'track.mp3'));
	audio.setDuration(125);
	await render(MediaStrip, { props: { media } });
	const button = page.getByRole('button', { name: 'Sides only' });
	await expect.element(button).toHaveAttribute('aria-pressed', 'false');
	await document.fonts.ready;
	const before = button.element().getBoundingClientRect();
	await button.click();
	const cancel = page.getByRole('button', { name: 'Cancel sides only' });
	await expect.element(cancel).toBeVisible();
	await expect.element(page.getByText(/Getting the sides ready/u)).toBeInTheDocument();
	const waiting = cancel.element().getBoundingClientRect();
	expect([waiting.left, waiting.width]).toEqual([before.left, before.width]);
	await cancel.click();
	await expect.element(button).toHaveAttribute('aria-pressed', 'false');
	await expect.element(cancel).not.toBeInTheDocument();
	expect(player.sidesPending).toBe(false);
});

it('offers the sides of a stereo file, and nothing for one without', async () => {
	const stereo = store({ sides: 2 });
	stereo.player.attach(new File(['x'], 'track.mp3'));
	stereo.audio.setDuration(125);
	const view = await render(MediaStrip, { props: { media: stereo.media } });
	const button = page.getByRole('button', { name: 'Sides only' });
	await expect.element(button).toHaveAttribute('aria-pressed', 'false');
	const before = button.element().getBoundingClientRect();
	await button.click();
	await expect.element(button).toHaveAttribute('aria-pressed', 'true');
	const after = button.element().getBoundingClientRect();
	expect([after.left, after.width]).toEqual([before.left, before.width]);

	// Timing a lyric needs the lead, so a run starts on the whole mix.
	await view.rerender({ sync: { active: true, toggle: () => {}, tap: () => {} } });
	await expect.element(button).not.toBeInTheDocument();
	expect(stereo.player.sidesOnly).toBe(false);
	await view.unmount();

	const mono = store();
	mono.player.attach(new File(['x'], 'track.mp3'));
	mono.audio.setDuration(125);
	await render(MediaStrip, { props: { media: mono.media } });
	await expect.element(page.getByRole('button', { name: 'Loop from here' })).toBeVisible();
	await expect.element(button).not.toBeInTheDocument();
});

it('sets and cancels a replay passage in the transport', async () => {
	const { audio, media, player } = store();
	player.attach(new File([''], 'track.mp3'));
	audio.setDuration(125);
	player.seek(10);
	const view = await render(MediaStrip, { props: { media } });
	await page.getByRole('button', { name: 'Loop from here' }).click();
	await page.getByRole('button', { name: 'Cancel loop' }).click();
	expect(player.loop).toBeUndefined();
	await page.getByRole('button', { name: 'Loop from here' }).click();
	await expect.element(page.getByRole('button', { name: 'End here' })).toBeDisabled();
	player.seek(15);
	await page.getByRole('button', { name: 'End here' }).click();
	expect(player.loop).toEqual({ start: 10, end: 15 });
	await expect.element(page.getByRole('button', { name: 'Cancel loop' })).not.toBeInTheDocument();
	const loop = view.container.querySelector('.media-strip__loop')!;
	expect(loop.querySelectorAll('button')).toHaveLength(1);
	expect(loop.querySelector('button')!.textContent).toContain('0:10–0:15');
	expect(loop.querySelector('button')!.getAttribute('aria-pressed')).toBe('true');
	expect(loop.querySelector(':scope > .media-strip__time')).toBeNull();
	await page.getByRole('button', { name: 'Stop loop: 0:10–0:15' }).click();
	expect(player.loop).toBeUndefined();
	expect(player.playing).toBe(true);
});

it.each([320, 390])(
	'keeps playback available with explicit audio details at %ipx',
	async (width) => {
		await page.viewport(width, 844);
		await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
		try {
			const { media, player, audio } = store();
			player.attach(new File([''], 'track.mp3'));
			audio.setDuration(125);
			const view = await render(MediaStrip, {
				props: {
					media,
					follow: { available: true, active: false, toggle: () => {} },
					sync: { active: false, toggle: () => {}, tap: () => {} }
				}
			});
			const disclosure = page.getByRole('button', { name: 'Audio details' });
			const play = page.getByRole('button', { name: 'Play', exact: true });
			await expect.element(play).toBeVisible();
			await expect.element(disclosure).toHaveAttribute('aria-expanded', 'false');
			expect(page.getByRole('combobox').elements()).toHaveLength(0);
			expect(page.getByRole('button', { name: 'Loop from here' }).elements()).toHaveLength(0);
			for (const control of [play.element(), disclosure.element()]) {
				const box = control.getBoundingClientRect();
				expect(box.height).toBeGreaterThanOrEqual(44);
				expect(box.width).toBeGreaterThanOrEqual(44);
				expect(box.right).toBeLessThanOrEqual(width);
			}
			const compactHeight = page
				.getByTestId('media-strip')
				.element()
				.getBoundingClientRect().height;
			await disclosure.click();
			await expect.element(page.getByRole('combobox')).toBeVisible();
			await expect.element(disclosure).toHaveAttribute('aria-expanded', 'true');
			const strip = page.getByTestId('media-strip').element();
			expect(strip.querySelector<HTMLElement>('.media-strip__duration')!.checkVisibility()).toBe(
				false
			);
			const options = strip.querySelector<HTMLElement>('.media-strip__options')!;
			const timing = strip.querySelector<HTMLElement>('.media-strip__timing')!;
			expect(timing.getBoundingClientRect().top).toBeGreaterThanOrEqual(
				options.getBoundingClientRect().bottom
			);
			expect(getComputedStyle(disclosure.element()).borderRadius).not.toBe('0px');
			for (const control of strip.querySelectorAll<HTMLElement>('button, select, input')) {
				if (!control.checkVisibility()) continue;
				const box = control.getBoundingClientRect();
				expect(box.left).toBeGreaterThanOrEqual(0);
				expect(box.right).toBeLessThanOrEqual(width);
				expect(box.height).toBeGreaterThanOrEqual(44);
			}
			expect(
				page.getByTestId('media-strip').element().getBoundingClientRect().height
			).toBeGreaterThan(compactHeight);
			const escape = new KeyboardEvent('keydown', {
				key: 'Escape',
				bubbles: true,
				cancelable: true
			});
			document.dispatchEvent(escape);
			expect(escape.defaultPrevented).toBe(true);
			await expect.element(disclosure).toHaveAttribute('aria-expanded', 'false');
			await disclosure.click();
			document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
			await expect.element(disclosure).toHaveAttribute('aria-expanded', 'false');
			await play.click();
			await expect.element(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
			await view.rerender({
				sync: { active: true, canSkip: true, skip: () => {}, toggle: () => {}, tap: () => {} }
			});
			const tapBox = page
				.getByRole('button', { name: 'Tap each line' })
				.element()
				.getBoundingClientRect();
			const stopBox = page
				.getByRole('button', { name: 'Stop syncing' })
				.element()
				.getBoundingClientRect();
			const skipBox = page
				.getByRole('button', { name: 'Skip timed lines' })
				.element()
				.getBoundingClientRect();
			expect(tapBox.top).toBe(stopBox.top);
			expect(tapBox.left).toBeGreaterThanOrEqual(stopBox.right);
			expect(tapBox.right).toBeLessThanOrEqual(width);
			expect(skipBox.top).toBeGreaterThanOrEqual(tapBox.bottom);
			expect(page.getByRole('button', { name: 'Loop from here' }).elements()).toHaveLength(0);
		} finally {
			await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
			await page.viewport(800, 600);
		}
	}
);
