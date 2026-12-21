import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { tick } from 'svelte';
import youtubeIcon from '#lib/assets/youtube-icon.svg';
import type { WorkbenchController } from '../state/workbench.svelte.js';
import type { MediaPlayer, SongDetails } from '../state/media-player.svelte.js';
import type { MediaStore } from '../state/media-store.svelte.js';
import { chooseOption, createTestWorkbench, diagnostic } from '../test-utils.js';
import { importDocument } from '#lib/conversion/import.js';
import { renderProfile } from '#lib/conversion/index.js';
import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import { createLyricEditor } from '#lib/editor/create-editor.js';
import SongPanel from './SongPanel.svelte';
import { DEFAULT_DRAFT_TITLE } from '#lib/persistence/draft-repository.js';

async function openLineTiming() {
	const summary = screen.getByText('Time one line by hand', { exact: true });
	const details = summary.closest('details');
	if (!details) throw new Error('The line timing disclosure is missing');
	if (!details.open) await fireEvent.click(summary);
	return summary;
}

/** The accessible name of every export, in reading order. */
function exportNames(container: HTMLElement): (string | null)[] {
	return [...container.querySelectorAll('.export-list button.button')].map((button) =>
		button.getAttribute('aria-label')
	);
}

describe('SongPanel recovery originals', () => {
	afterEach(cleanup);

	test.each([
		{ kind: 'conversionRecovery', available: false },
		{ kind: 'conversionRecovery', available: true },
		{ kind: 'originalRecovery', available: false },
		{ kind: 'originalRecovery', available: true }
	] as const)(
		'shows $kind original export only with local ownership ($available)',
		async ({ kind, available }) => {
			const text = '[Verse]\nExact latest lyric';
			const result = importDocument({ text, profile: 'genius', language: 'en' });
			if (!result.ok) throw new Error(result.refusal.message);
			const checkpoint = createConversionEnvelope(result.value, 'genius', profilePolicyVersions);
			const { controller, repository, initialDraft } = createTestWorkbench();
			const reference = {
				sourceDraftId: initialDraft.id,
				localSourceDraftId: available ? initialDraft.id : null,
				reason: 'These latest lyrics need their retained details restored.'
			};
			await repository.create({
				...initialDraft,
				id: 'protected-recovery-ui',
				title: 'Protected recovery',
				text,
				...(kind === 'conversionRecovery'
					? { conversion: checkpoint, conversionRecovery: { ...reference, text, checkpoint } }
					: { originalRecovery: reference })
			});
			await controller.openDraft('protected-recovery-ui');
			await render(SongPanel, { controller });
			expect(screen.getByRole('button', { name: 'Export recovery Scribe' })).toBeTruthy();
			expect(controller.snapshot.text).toBe(text);
			expect(controller.snapshot[kind]).toMatchObject(reference);
			const original = screen.queryByRole('button', { name: 'Export original data' });
			const unavailable = screen.queryByText(/The original data is unavailable in this workspace/u);
			if (available) {
				expect(original).toBeTruthy();
				expect(unavailable).toBeNull();
			} else {
				expect(original).toBeNull();
				expect(unavailable).toBeTruthy();
			}
		}
	);
});

/*
 * The song half of the split tab. It carries only what is about the
 * transcription in front of the user (its metadata and the files it exports)
 * so the app-scoped sections (backup, local data, preferences) must never
 * appear here. Their home is `PreferencesPanel`.
 */
describe('SongPanel skimmability', () => {
	afterEach(cleanup);

	test('leaves only song-scoped sections here, with portable and project exports', async () => {
		const { controller } = createTestWorkbench();
		const { container } = await render(SongPanel, { controller });

		// A locally named draft can search for its song before anything is attached.
		expect(
			[...container.querySelectorAll('h2')]
				.filter((heading) => heading.checkVisibility())
				.map((heading) => heading.textContent)
		).toEqual(['Song details', 'Sections', 'Export']);
		expect((screen.getByRole('link', { name: 'Search YouTube' }) as HTMLAnchorElement).href).toBe(
			'https://www.youtube.com/results?search_query=Test%20draft'
		);

		expect(exportNames(container)).toEqual(['Export .txt', 'Export Scribe']);
		// The language of the document and of a selection are set beside the lyrics.
		expect(screen.queryByRole('button', { name: /language/iu })).toBeNull();

		// App-management moved to the Preferences tab; none of it may be here, and
		// neither may the toolbar's own contrast action.
		expect(screen.queryByRole('button', { name: 'Copy Genius' })).toBeNull();
		expect(screen.queryByRole('heading', { name: 'Workspace backup' })).toBeNull();
		expect(screen.queryByRole('heading', { name: 'Local data' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Reset LyricLint…' })).toBeNull();
		expect(screen.queryByRole('switch', { name: /Harper/u })).toBeNull();
	});

	test('says nothing about audio for a draft with none', async () => {
		const { controller } = createTestWorkbench();
		await render(SongPanel, { controller });

		expect(screen.queryByRole('button', { name: /audio/iu })).toBeNull();
		expect(screen.queryByRole('button', { name: /YouTube/iu })).toBeNull();
	});

	test('loads a remembered source directly from the Song tab', async () => {
		const reconnect = vi.fn(async () => {});
		const player: Partial<MediaPlayer> = { attached: false };
		const media: Partial<MediaStore> = {
			pendingName: 'Roc Boyz & Vinni — Håpløs',
			pendingSource: 'apple',
			busy: false,
			reconnect,
			player: player as MediaPlayer
		};
		const controller: WorkbenchController = {
			...createTestWorkbench().controller,
			media: media as MediaStore
		};
		await render(SongPanel, { controller });

		await fireEvent.click(
			screen.getByRole('button', {
				name: 'Load Apple Music audio'
			})
		);
		expect(reconnect).toHaveBeenCalledOnce();
		// The picker opens from the workbench tray, so this tab names no second way into it.
		expect(screen.queryByRole('button', { name: 'Change audio source' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Add audio source' })).toBeNull();
	});
});

describe('SongPanel exports', () => {
	afterEach(cleanup);

	test('offers no files for an empty document', async () => {
		const { controller } = createTestWorkbench({ text: '' });
		await render(SongPanel, { controller });

		expect(screen.queryByRole('heading', { name: 'Export' })).toBeNull();
		expect(screen.queryByRole('button', { name: /^Export/u })).toBeNull();
	});

	test('lists the timed file with the others once a line is timed', async () => {
		const { controller, calls } = createTestWorkbench();
		calls.lineAnchors = [{ line: 2, time: 1 }];
		controller.onLineAnchorsChanged();
		const { container } = await render(SongPanel, { controller });

		expect(exportNames(container)).toEqual(['Export .txt', 'Export timings', 'Export Scribe']);
		const edges = [...container.querySelectorAll('.export-list button.button')].map((button) =>
			Math.round(button.getBoundingClientRect().right)
		);
		expect(new Set(edges).size).toBe(1);
	});
});

describe('SongPanel section requests', () => {
	afterEach(cleanup);

	test('lands on Sections when Linking or Review sends the writer to tag', async () => {
		const { controller } = createTestWorkbench();
		controller.openSections();
		expect(controller.activeTab).toBe('song');
		await render(SongPanel, { controller });
		await waitFor(() => expect(screen.getByRole('heading', { name: 'Sections' })).toHaveFocus());
		expect(controller.sectionsRequested).toBe(false);
	});
});

/*
 * Line timings are a document-scoped delete, so they live here, in the section
 * about the timings they clear, next to the export, not beside `Delete all
 * local data`, which is a different scope and now a different tab. The two were
 * only ever together because both are destructive.
 */
describe('SongPanel line timings', () => {
	afterEach(cleanup);

	test('offers the draft’s line timings only while it has some, and clears them', async () => {
		const { controller, calls } = createTestWorkbench();
		const { container } = await render(SongPanel, { controller });

		// Nothing timed and no audio to time against: no `Timing` section, and no
		// control offering to delete nothing.
		expect(screen.queryByRole('heading', { name: 'Timing' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Delete line timings…' })).toBeNull();

		calls.lineAnchors = [{ line: 2, time: 1 }];
		controller.onLineAnchorsChanged();
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Delete line timings…' })).toBeTruthy()
		);

		const trigger = screen.getByRole('button', { name: 'Delete line timings…' });
		const { left, top } = trigger.getBoundingClientRect();
		await fireEvent.click(trigger);
		// In place, not a bordered danger box nested in the section.
		expect(container.querySelector('.confirm-block')).toBeNull();
		expect(screen.getByText(/^Deletes 1 timed line\./u)).toBeTruthy();
		const confirm = screen.getByRole('button', { name: 'Delete line timings' });
		expect(confirm).toBe(trigger);
		expect(confirm.getBoundingClientRect()).toMatchObject({ left, top });

		await fireEvent.click(confirm);
		expect(calls.lineAnchors).toEqual([]);
		expect(controller.lineAnchorCount).toBe(0);
		await waitFor(() =>
			expect(screen.queryByRole('button', { name: 'Delete line timings…' })).toBeNull()
		);
	});
});

/*
 * Both facts are facts about the attached song, so the section carrying them
 * comes and goes with one, and each control comes and goes with its own fact.
 * A local file has neither and must draw no heading at all.
 */
describe('SongPanel song details', () => {
	afterEach(cleanup);

	function withSong(media: {
		artwork?: string;
		videoId?: string;
		songDetails?: SongDetails;
	}): WorkbenchController {
		const { controller } = createTestWorkbench();
		const player: Partial<MediaPlayer> = {
			artwork: media.artwork,
			songDetails: media.songDetails,
			name: 'Mul — Sensommer'
		};
		const store: Partial<MediaStore> = {
			videoId: media.videoId,
			player: player as MediaPlayer
		};
		return { ...controller, title: 'Mul — Sensommer', media: store as MediaStore };
	}

	function headings(container: HTMLElement): (string | null)[] {
		return [...container.querySelectorAll('h2')]
			.filter((heading) => heading.checkVisibility())
			.map((heading) => heading.textContent);
	}

	/** Scoped by heading rather than by list class. */
	function songSection(container: HTMLElement): HTMLElement | undefined {
		return [...container.querySelectorAll('section')].find(
			(section) => section.querySelector('h2')?.textContent === 'Song details'
		);
	}

	test('offers each control only where its own fact exists', async () => {
		const { container } = await render(SongPanel, {
			controller: withSong({
				artwork: 'https://i.scdn.co/image/640',
				songDetails: { isrc: 'USUG11500642' }
			})
		});

		expect(headings(container)).toContain('Song details');
		expect(screen.getByRole('button', { name: 'Copy image URL' })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Download album art' })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Copy image URL' }).parentElement).toBe(
			screen.getByRole('button', { name: 'Download album art' }).parentElement
		);
		expect(
			screen.getByRole('button', { name: 'Copy image URL' }).parentElement?.classList
		).toContain('artwork-actions');
		expect(screen.queryByRole('button', { name: 'Copy YouTube link' })).toBeNull();
		const search = screen.getByRole('link', { name: 'Search YouTube' }) as HTMLAnchorElement;
		expect(search.href).toBe(
			'https://www.youtube.com/results?search_query=Mul%20%E2%80%94%20Sensommer'
		);
		expect(search.target).toBe('_blank');
		expect(search.querySelector('img[alt=""]')?.getAttribute('src')).toBe(youtubeIcon);

		const section = songSection(container)!;
		const actions = section.querySelector('.tool-actions') as HTMLElement;
		expect(getComputedStyle(actions).marginTop).toBe('16px');
	});

	test.each([360, 390, 600])(
		'keeps file output reachable with long song facts at %ipx',
		async (width) => {
			const controller = withSong({
				songDetails: {
					album: 'A very long album name that wraps across several lines in a narrow phone panel',
					writers:
						'Åsa Andersson, Bjørn Berg, A very long credited songwriter name & Another writer',
					label: 'A long record label and distribution credit that must wrap',
					releaseDate: '2026-03-20',
					isrc: 'NOABC2600001'
				}
			});
			controller.setGeniusUrl('https://genius.com/Asa-a-long-song-name-lyrics');
			const { container } = await render(SongPanel, { controller });
			container.style.width = `${width}px`;
			const top = container.getBoundingClientRect().top;
			const exports = ['Export .txt', 'Export Scribe'].map((name) =>
				screen.getByRole('button', { name })
			);
			const before = exports.map((button) => button.getBoundingClientRect().toJSON());
			for (const rect of before) expect(rect.bottom - top).toBeLessThan(844);
			expect(
				screen.getByText('A long record label and distribution credit that must wrap')
			).toBeVisible();
			await fireEvent.click(screen.getByRole('button', { name: 'Clear this transcription…' }));
			expect(exports.map((button) => button.getBoundingClientRect().toJSON())).toEqual(before);
			expect(screen.getAllByRole('button', { name: 'Export .txt' })).toHaveLength(1);
			expect(screen.getAllByRole('button', { name: 'Export Scribe' })).toHaveLength(1);
		}
	);

	test('copies the known artwork URL without downloading it', async () => {
		const copied: string[] = [];
		const clipboard: Partial<Clipboard> = {
			writeText: async (text: string) => void copied.push(text)
		};
		vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(clipboard as Clipboard);

		const controller = withSong({ artwork: 'https://i.scdn.co/image/640' });
		await render(SongPanel, { controller });

		await fireEvent.click(screen.getByRole('button', { name: 'Copy image URL' }));
		await waitFor(() => expect(copied).toEqual(['https://i.scdn.co/image/640']));
		expect(screen.getByRole('button', { name: 'URL copied' })).toBeTruthy();
		expect(controller.feedback.announcement).toBe('Image URL copied.');
	});

	test('copies the watch page for an attached video, contacting nobody', async () => {
		const copied: string[] = [];
		const clipboard: Partial<Clipboard> = {
			writeText: async (text: string) => void copied.push(text)
		};
		vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(clipboard as Clipboard);

		await render(SongPanel, {
			controller: withSong({ videoId: 'dQw4w9WgXcQ', artwork: 'https://i.ytimg.com/vi/x/hq.jpg' })
		});

		expect(screen.queryByRole('link', { name: 'Search YouTube' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Copy YouTube link' }));
		await waitFor(() => expect(copied).toEqual(['https://www.youtube.com/watch?v=dQw4w9WgXcQ']));
	});

	test('draws no list for a source that knows only the artist and title', async () => {
		const { container } = await render(SongPanel, {
			controller: withSong({ songDetails: { artist: 'Mul', title: 'Sensommer' } })
		});

		expect(headings(container)).toContain('Song details');
		expect(
			[...songSection(container)!.querySelectorAll('dt')].map((term) => term.textContent)
		).toEqual(['Video', 'Genius page']);
		expect(screen.getByRole('link', { name: 'Search YouTube' })).toBeTruthy();
	});

	test('offers only the Genius page for an untitled draft with no song facts or media', async () => {
		const controller = { ...withSong({}), title: DEFAULT_DRAFT_TITLE } as WorkbenchController;
		const { container } = await render(SongPanel, { controller });

		expect(
			[...songSection(container)!.querySelectorAll('dt')].map((term) => term.textContent)
		).toEqual(['Genius page']);
		expect(screen.queryByRole('link', { name: 'Search YouTube' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Copy image URL' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Download album art' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Copy YouTube link' })).toBeNull();
	});

	test('lists only the facts the catalogue actually carried', async () => {
		const { container } = await render(SongPanel, {
			controller: withSong({
				songDetails: {
					releaseDate: '2015-03-23',
					writers: 'Kygo, Parker Ighile',
					label: 'Ultra Records',
					isrc: 'USUG11500642'
				}
			})
		});

		const list = songSection(container)!.querySelector('.metadata-list') as HTMLElement;
		expect([...list.querySelectorAll('dt')].map((term) => term.textContent)).toEqual([
			'Released',
			'Writers',
			'Label',
			'ISRC',
			'Video',
			'Genius page'
		]);
		expect(list.querySelector('time')?.getAttribute('datetime')).toBe('2015-03-23');
		expect(list.textContent).toContain('Ultra Records');
	});

	/*
	 * Measured rather than trusted, because the failure this replaces looked
	 * exactly like working CSS: `space-between` flex pairs push two ends apart
	 * without putting space between them, so the first value long enough to wrap
	 * came back flush against its own term and read as one word.
	 */
	test('keeps a long value clear of its term, in a column with the others', async () => {
		const { container } = await render(SongPanel, {
			controller: withSong({
				songDetails: {
					releaseDate: '2026-03-20',
					writers: 'Tigergutt101, Mathias Nilsen & Kjell Øverland',
					label: 'RCA Records Label'
				}
			})
		});

		const list = songSection(container)!.querySelector('.metadata-list') as HTMLElement;
		const terms = [...list.querySelectorAll('dt')];
		const values = [...list.querySelectorAll('dd')];

		for (const [index, value] of values.entries()) {
			const term = terms[index] as HTMLElement;
			expect(value.getBoundingClientRect().left).toBeGreaterThan(
				term.getBoundingClientRect().right
			);
		}

		const edges = new Set(values.map((value) => Math.round(value.getBoundingClientRect().left)));
		expect(edges.size).toBe(1);
	});
});

describe('current line timing controls', () => {
	afterEach(cleanup);
	test.each([undefined, 12.34])(
		'keeps an unsaved time through same-line snapshots (saved time %s)',
		async (time) => {
			const { controller, calls } = createTestWorkbench();
			controller.editor.getTimingLine = () => ({ line: 2, text: 'First lyric line' });
			controller.editor.setLineTiming = (line, value) => {
				calls.lineAnchors = [{ line, time: value! }, other];
				return true;
			};
			// Another timed line keeps the section drawn while this one has no time.
			const other = { line: 9, time: 90 };
			calls.lineAnchors = time === undefined ? [other] : [{ line: 2, time }, other];
			controller.onLineAnchorsChanged();
			const view = await render(SongPanel, { controller });
			await openLineTiming();
			const field = screen.getByRole('spinbutton', { name: 'Time in seconds' });
			await fireEvent.input(field, { target: { value: '5' } });
			controller.onSnapshot({ ...controller.snapshot, selection: { anchor: 1, head: 1 } });
			await tick();
			await view.rerender({ controller, active: true });
			await waitFor(() => expect(field).toHaveValue(5));
			await fireEvent.click(screen.getByText('Time one line by hand', { exact: true }));
			expect(field).not.toBeVisible();
			await openLineTiming();
			expect(field).toHaveValue(5);
			expect(screen.getByRole('button', { name: 'Set time' })).toBeEnabled();
			await fireEvent.submit(field.closest('form')!);
			expect(calls.lineAnchors).toEqual([{ line: 2, time: 5 }, other]);
		}
	);

	test('resets unsaved time when the lyric line, its text, saved time, or draft changes', async () => {
		const { controller, calls, repository, initialDraft } = createTestWorkbench();
		controller.editor.getTimingLine = (position) =>
			position < 8
				? { line: 2, text: controller.snapshot.text }
				: { line: 3, text: 'Another lyric line' };
		calls.lineAnchors = [{ line: 3, time: 20 }];
		controller.onLineAnchorsChanged();
		await render(SongPanel, { controller });
		await openLineTiming();
		const field = screen.getByRole('spinbutton', { name: 'Time in seconds' });
		await fireEvent.input(field, { target: { value: '5' } });
		controller.onSnapshot({ ...controller.snapshot, selection: { anchor: 9, head: 9 } });
		await waitFor(() => expect(field).toHaveValue(20));
		await fireEvent.input(field, { target: { value: '6' } });
		controller.onSnapshot({ ...controller.snapshot, selection: { anchor: 0, head: 0 } });
		await waitFor(() => expect(field).toHaveValue(null));
		await fireEvent.input(field, { target: { value: '7' } });
		controller.onSnapshot({ ...controller.snapshot, text: '[Verse]\nEdited lyric' });
		await waitFor(() => expect(field).toHaveValue(null));
		await fireEvent.input(field, { target: { value: '8' } });
		calls.lineAnchors = [{ line: 2, time: 10 }];
		controller.onLineAnchorsChanged();
		await waitFor(() => expect(field).toHaveValue(10));
		await fireEvent.input(field, { target: { value: '9' } });
		await repository.create({
			...initialDraft,
			id: 'another-timing-draft',
			text: controller.snapshot.text,
			lineAnchors: [{ line: 2, time: 10 }]
		});
		await controller.openDraft('another-timing-draft');
		await waitFor(() => expect(field).toHaveValue(10));
	});

	test('offers keyboard-reachable exact time, nudges, and clear-one while retaining other lines', async () => {
		const { controller, calls } = createTestWorkbench();
		controller.editor.getTimingLine = () => ({ line: 2, text: 'First lyric line' });
		controller.editor.setLineTiming = (line, time) => {
			calls.lineAnchors = calls.lineAnchors.filter((anchor) => anchor.line !== line);
			if (time !== undefined) calls.lineAnchors.push({ line, time });
			return true;
		};
		calls.lineAnchors = [
			{ line: 2, time: 12.34 },
			{ line: 3, time: 20 }
		];
		controller.onLineAnchorsChanged();
		const { container } = await render(SongPanel, { controller });
		await openLineTiming();
		container.style.width = '300px';
		const field = screen.getByRole('spinbutton', { name: 'Time in seconds' }) as HTMLInputElement;
		const row = field.parentElement!.getBoundingClientRect();
		expect(field.getBoundingClientRect().width).toBeGreaterThan(100);
		expect(
			screen.getByRole('button', { name: 'Set time' }).getBoundingClientRect().right
		).toBeLessThanOrEqual(row.right);
		expect(field.value).toBe('12.34');
		await fireEvent.click(screen.getByRole('button', { name: 'Earlier 0.25s' }));
		expect(controller.currentLineTiming?.time).toBe(12.09);
		await fireEvent.input(field, { target: { value: '15.67' } });
		await fireEvent.submit(field.closest('form')!);
		expect(controller.currentLineTiming?.time).toBe(15.67);
		await fireEvent.click(screen.getByRole('button', { name: 'Clear line time' }));
		expect(calls.lineAnchors).toEqual([{ line: 3, time: 20 }]);
		expect(screen.queryByRole('button', { name: 'Earlier 0.25s' })).toBeNull();
		expect(field.value).toBe('');
	});
});

describe('Genius page link', () => {
	afterEach(cleanup);

	const editor = () => screen.getByRole('textbox', { name: 'Genius page link' });
	const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
	async function save(value: string) {
		await fireEvent.input(editor(), { target: { value } });
		await fireEvent.submit(editor().closest('form')!);
	}

	test.each([300, 600])(
		'stores, opens, changes and clears a link from its own row at %ipx',
		async (width) => {
			const { controller } = createTestWorkbench({ text: '' });
			const { container } = await render(SongPanel, { controller });
			container.style.width = `${width}px`;
			expect(screen.queryByRole('textbox', { name: 'Genius page link' })).toBeNull();
			const toggle = screen.getByRole('button', { name: 'Add link to Genius page' });
			const top = toggle.getBoundingClientRect().top;
			await fireEvent.click(toggle);
			expect(editor()).toHaveFocus();
			expect(toggle.getBoundingClientRect().top).toBe(top);
			expect(parseFloat(getComputedStyle(editor()).fontSize)).toBeGreaterThanOrEqual(16);

			await save('https://example.com/song');
			expect(controller.geniusUrl).toBeUndefined();
			expect(editor()).toHaveAccessibleDescription(/Enter a Genius page link/u);

			const url = `https://genius.com/Artist-${'long-song-title-'.repeat(20)}lyrics`;
			await save(url);
			expect(controller.geniusUrl).toBe(url);
			expect(screen.queryByRole('textbox', { name: 'Genius page link' })).toBeNull();
			expect(toggle).toHaveFocus();
			expect(screen.getByRole('link', { name: 'Open Genius page' }).getAttribute('href')).toBe(url);
			expect(container.scrollWidth).toBeLessThanOrEqual(width);

			// An unsaved edit belongs to the draft it was typed in.
			const draftId = controller.draftId;
			await press('Change Genius page link');
			await controller.createDraft();
			await waitFor(() =>
				expect(screen.queryByRole('textbox', { name: 'Genius page link' })).toBeNull()
			);
			await press('Add link to Genius page');
			expect(editor()).toHaveValue('');
			await controller.openDraft(draftId);
			await waitFor(() => expect(controller.geniusUrl).toBe(url));
			await press('Change Genius page link');
			expect(editor()).toHaveValue(url);
			await press('Cancel Genius page link');
			expect(controller.geniusUrl).toBe(url);

			await press('Change Genius page link');
			await save('');
			expect(controller.geniusUrl).toBeUndefined();
			expect(screen.queryByRole('link', { name: 'Open Genius page' })).toBeNull();
		}
	);
});

/*
 * Song is a record of the song, not a list of jobs. Listening decisions and
 * repeat expansion draw only once Review has asked for them through a
 * diagnostic's Review action; clearing lives with the document it clears
 * rather than in the header.
 */
describe('SongPanel conversion restraint', () => {
	afterEach(cleanup);

	function withConversion(source = '[Verse]\nTwo stars') {
		const imported = importDocument({ text: source, profile: 'genius', language: 'en' });
		if (!imported.ok) throw new Error(imported.refusal.message);
		const rendered = renderProfile(imported.value, 'musixmatch');
		if (!rendered.ok) throw new Error(rendered.refusal.message);
		const workbench = createTestWorkbench({
			conversion: createConversionEnvelope(imported.value, 'musixmatch', profilePolicyVersions),
			selection: { anchor: 0, head: 0 }
		});
		return workbench;
	}

	async function withLiveConversion(source: string) {
		const { controller } = withConversion(source);
		const host = document.createElement('div');
		document.body.append(host);
		const editor = createLyricEditor(host, {
			initialText: controller.snapshot.text,
			initialConversion: controller.snapshot.conversion,
			context: { language: 'en', performers: [], ruleSetVersion: 'test' },
			callbacks: {
				onSnapshot: (snapshot) => controller.onSnapshot(snapshot),
				onAssignRequest: vi.fn(),
				onSectionHeaderRequest: vi.fn(),
				onDiagnosticActivate: vi.fn(),
				onAnnouncement: vi.fn()
			}
		});
		controller.setEditorHandle(editor.handle);
		controller.onSnapshot(editor.handle.getSnapshot());
		const view = await render(SongPanel, { controller });
		return {
			controller,
			view,
			dispose() {
				editor.destroy();
				host.remove();
			}
		};
	}

	test('keeps the section editor out of the routine Song view and opens it from the outline', async () => {
		const source = '[Verse 1]\nOne\n[Chorus: Mira]\nTwo';
		const run = await withLiveConversion(source);
		try {
			const original = run.controller.snapshot.conversion;
			expect(screen.queryByRole('combobox', { name: 'Choose a section', hidden: true })).toBeNull();
			expect(screen.queryByRole('combobox', { name: 'Section type' })).toBeNull();
			expect(screen.getByRole('heading', { name: 'Sections' })).toBeVisible();
			expect(screen.queryByRole('button', { name: 'Edit current section' })).toBeNull();
			expect(screen.queryByRole('button', { name: 'Add section at cursor' })).toBeNull();
			expect(run.controller.snapshot.conversion).toBe(original);
			const options = () => screen.getByRole('button', { name: 'Chorus section options, line 2' });
			await fireEvent.click(options());
			const heading = await screen.findByRole('heading', { name: 'Section 2 · Chorus' });
			await waitFor(() => expect(heading).toHaveFocus());
			const picker = screen.getByRole('combobox', { name: 'Section type' });
			expect(picker).toHaveTextContent('Chorus');
			expect(screen.queryByRole('heading', { name: 'Song details' })).toBeNull();
			const label = screen.getByRole('textbox', { name: 'Genius section label' });
			const before = label.getBoundingClientRect();
			await fireEvent.change(label, { target: { value: 'The quiet return' } });
			expect(picker).toHaveTextContent('Type not set');
			expect(label.getBoundingClientRect().top).toBe(before.top);
			run.controller.undo();
			await waitFor(() => expect(picker).toHaveTextContent('Chorus'));
			await chooseOption(picker, 'Bridge');
			expect(run.controller.geniusText).toBe(source);
			expect(screen.getByRole('heading', { name: 'Section 2 · Bridge' })).toBeVisible();
			run.controller.undo();
			await waitFor(() => expect(picker).toHaveTextContent('Chorus'));
			await fireEvent.click(screen.getByRole('button', { name: 'Back to Song' }));
			await waitFor(() => expect(options()).toHaveFocus());
			expect(run.controller.requestedSection).toBeUndefined();
			expect(run.controller.snapshot.text).toBe('One\nTwo');
		} finally {
			run.dispose();
		}
	});

	test.each(['previous', 'next'] as const)(
		'keeps the surviving section selected and focused after merging into %s, with exact Undo',
		async (direction) => {
			const source = '[Verse]\nOne [silver](123456) line\n[Chorus]\nTwo';
			const { controller, dispose } = await withLiveConversion(source);
			try {
				const before = controller.snapshot.conversion;
				const sections = before!.model.sections;
				const chosen = sections[direction === 'next' ? 0 : 1]!;
				const survivor = sections[direction === 'next' ? 1 : 0]!;
				controller.openSectionDetails(chosen.id);
				await screen.findByRole('heading', { name: new RegExp(chosen.name) });
				await fireEvent.click(screen.getByText('Boundary and voice options'));
				const merge = screen.getByRole('button', { name: `Merge into ${direction} section` });
				merge.focus();
				await fireEvent.click(merge);
				await waitFor(() =>
					expect(
						screen.getByRole('heading', { name: `Section 1 · ${survivor.name}` })
					).toHaveFocus()
				);
				expect(controller.requestedSection?.id).toBe(survivor.id);
				expect(controller.geniusText).toBe(survivor.header + 'One [silver](123456) line\nTwo');
				controller.undo();
				await waitFor(() => expect(controller.snapshot.conversion).toEqual(before));
				expect(controller.geniusText).toBe(source);
				controller.redo();
				await waitFor(() => expect(controller.snapshot.conversion!.model.sections).toHaveLength(1));
				expect(controller.requestedSection?.id).toBe(survivor.id);
			} finally {
				dispose();
			}
		}
	);

	test('keeps action focus after a section move and parent refresh, while new navigation still focuses the heading', async () => {
		const run = await withLiveConversion('[Verse]\nOne\n[Chorus]\nTwo');
		try {
			const section = run.controller.snapshot.conversion!.model.sections[1]!;
			run.controller.editor.setSelection({ anchor: 0, head: 0 });
			run.controller.openSectionDetails(section.id, 'review');
			const heading = await screen.findByRole('heading', { name: 'Section 2 · Chorus' });
			await waitFor(() => expect(heading).toHaveFocus());
			await fireEvent.click(screen.getByText('Boundary and voice options'));
			run.controller.editor.setSelection({ anchor: 1, head: 1 });
			await tick();
			expect(heading).toHaveTextContent('Section 2 · Chorus');
			run.controller.editor.setSelection({ anchor: 0, head: 0 });
			await tick();
			const move = screen.getByRole('button', { name: 'Move to cursor' });
			move.focus();
			await fireEvent.click(move);
			await run.view.rerender({ controller: run.controller });

			expect(run.controller.snapshot.conversion!.model.content).toBe('One\nTwo');
			expect(
				run.controller.snapshot.conversion!.model.sections.find((entry) => entry.id === section.id)
					?.at
			).toBe(0);
			expect(move).toHaveFocus();
			run.controller.openSectionDetails(section.id, 'review');
			await waitFor(() => expect(heading).toHaveFocus());
		} finally {
			run.dispose();
		}
	});

	test('closes section editing after removing the last boundary and preserves lyrics', async () => {
		const { controller, dispose } = await withLiveConversion('[Verse]\nWords');
		try {
			const sectionId = controller.snapshot.conversion!.model.sections[0]!.id;
			controller.openSectionDetails(sectionId);
			await screen.findByRole('heading', { name: 'Section 1 · Verse' });
			await fireEvent.click(screen.getByText('Boundary and voice options'));
			await fireEvent.click(screen.getByRole('button', { name: 'Remove boundary' }));
			// The words are still a stanza, so the list is still there to land on.
			await waitFor(() => expect(screen.getByRole('heading', { name: 'Sections' })).toHaveFocus());
			expect(controller.requestedSection).toBeUndefined();
			expect(controller.snapshot.conversion!.model.sections).toHaveLength(0);
			expect(controller.geniusText).toBe('Words');
			expect(screen.queryByRole('combobox', { name: 'Choose a section', hidden: true })).toBeNull();
		} finally {
			dispose();
		}
	});

	test('keeps the chosen section and action focus when different performer voices refuse a merge', async () => {
		const source = '[Verse: Mira]\nOne\n[Chorus: Noor]\nTwo';
		const { controller, dispose } = await withLiveConversion(source);
		try {
			const sectionId = controller.snapshot.conversion!.model.sections[1]!.id;
			controller.openSectionDetails(sectionId);
			await screen.findByRole('heading', { name: 'Section 2 · Chorus' });
			await fireEvent.click(screen.getByText('Boundary and voice options'));
			const merge = screen.getByRole('button', { name: 'Merge into previous section' });
			merge.focus();
			await fireEvent.click(merge);
			expect(merge).toHaveFocus();
			expect(controller.requestedSection?.id).toBe(sectionId);
			expect(controller.feedback.announcement).toContain('different voice styles');
			expect(controller.geniusText).toBe(source);
		} finally {
			dispose();
		}
	});

	test.each([360, 960])(
		'tags a stanza from the outline and opens its section options at %ipx',
		async (width) => {
			const lyrics = 'A paper moon\nAbove the road\n\nStay beside me';
			const { controller } = withConversion(lyrics);
			const host = document.createElement('div');
			document.body.append(host);
			const editor = createLyricEditor(host, {
				initialText: controller.snapshot.text,
				initialConversion: controller.snapshot.conversion,
				context: { language: 'en', performers: [], ruleSetVersion: 'test' },
				callbacks: {
					onSnapshot: (snapshot) => controller.onSnapshot(snapshot),
					onAssignRequest: vi.fn(),
					onSectionHeaderRequest: vi.fn(),
					onDiagnosticActivate: vi.fn(),
					onAnnouncement: vi.fn()
				}
			});
			try {
				controller.setEditorHandle(editor.handle);
				controller.onSnapshot(editor.handle.getSnapshot());
				const { container } = await render(SongPanel, { controller });
				container.style.width = `${width}px`;
				expect(
					screen.queryByRole('combobox', { name: 'Choose a section', hidden: true })
				).toBeNull();
				expect(screen.getByText(/^0 of 2 stanzas tagged\./u)).toBeVisible();
				await chooseOption(
					screen.getByRole('combobox', { name: 'Tag for the stanza on line 1' }),
					'Verse'
				);
				await fireEvent.click(
					await screen.findByRole('button', { name: 'Verse section options, line 1' })
				);
				await waitFor(() =>
					expect(screen.getByRole('heading', { name: 'Section 1 · Verse' })).toHaveFocus()
				);
				expect(controller.snapshot.conversion!.model.sections).toHaveLength(1);
				const type = screen.getByRole('combobox', { name: 'Section type' });
				expect(type).toBeVisible();
				const more = screen.getByText('Boundary and voice options');
				const before = more.getBoundingClientRect();
				await fireEvent.click(more);
				expect(more.getBoundingClientRect().top).toBe(before.top);
				expect(type).toBeVisible();
				const label = screen.getByRole('textbox', { name: 'Genius section label' });
				expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(
					container.getBoundingClientRect().right
				);
				expect(parseFloat(getComputedStyle(label).fontSize)).toBeGreaterThanOrEqual(16);
				await fireEvent.change(label, { target: { value: 'Verse 2' } });
				await fireEvent.change(label, { target: { value: '[Chorus]' } });
				expect(controller.feedback.announcement).toContain('without brackets');
				expect(label).toHaveValue('Verse 2');
				await fireEvent.click(screen.getByRole('button', { name: 'Back to Song' }));
				expect(screen.getByText(/^1 of 2 stanzas tagged\./u)).toBeVisible();
				expect(controller.getExport()).toBe('[Verse 2]\n' + lyrics);
			} finally {
				editor.destroy();
				host.remove();
			}
		}
	);

	test('lists metadata without the listening tasks until Review asks', async () => {
		const { controller } = withConversion();
		const { container } = await render(SongPanel, { controller });

		expect(
			[...container.querySelectorAll('h2')]
				.filter((heading) => heading.checkVisibility())
				.map((heading) => heading.textContent)
		).toEqual(['Song details', 'Sections', 'Export']);
		expect(screen.queryByText('Decisions that need listening')).toBeNull();
		expect(screen.queryByText('Expand a repeated passage')).toBeNull();
		// Clearing is here, quiet, because the draft has lyrics.
		expect(screen.getByRole('button', { name: 'Clear this transcription…' })).toBeTruthy();
	});

	test.each([300, 600])(
		'edits one explicitly requested section without a chooser at %ipx',
		async (width) => {
			const { controller } = withConversion(
				'[Verse: A very long performer name that wraps across the section]\nOne very long lyric preview that must never stretch the panel beyond the visible viewport or clip a field at its right edge\n\n[Chorus]\nTwo'
			);
			const { container } = await render(SongPanel, { controller });
			container.style.width = `${width}px`;
			const sections = controller.snapshot.conversion!.model.sections;
			controller.openSectionDetails(sections[0]!.id);
			await screen.findByRole('heading', { name: 'Section 1 · Verse' });
			const field = screen.getByRole('combobox', { name: 'Section type' });
			expect(parseFloat(getComputedStyle(field).fontSize)).toBeGreaterThanOrEqual(16);
			expect(field.getBoundingClientRect().right).toBeLessThanOrEqual(
				container.getBoundingClientRect().right
			);
			expect(screen.queryByRole('combobox', { name: 'Choose a section', hidden: true })).toBeNull();
			expect(screen.getByRole('button', { name: 'Move to cursor' })).not.toBeVisible();
			const summary = screen.getByText('Boundary and voice options');
			const top = summary.getBoundingClientRect().top;
			await fireEvent.click(summary);
			expect(summary.getBoundingClientRect().top).toBe(top);
			expect(screen.getByRole('button', { name: 'Move to cursor' })).toBeVisible();
			controller.openSectionDetails(sections[1]!.id);
			await screen.findByRole('heading', { name: 'Section 2 · Chorus' });
			expect(screen.queryByRole('heading', { name: /Section 1/ })).toBeNull();
			expect(screen.getAllByRole('combobox', { name: 'Section type' })).toHaveLength(1);
		}
	);

	test('never retargets a removed requested section to a neighboring section on Undo', async () => {
		const run = await withLiveConversion('[Verse]\nOne\nTwo');
		try {
			const at = run.controller.snapshot.text.indexOf('Two');
			run.controller.editor.setSelection({ anchor: at, head: at });
			const before = new Set(
				run.controller.snapshot.conversion!.model.sections.map((section) => section.id)
			);
			run.controller.applyConversionAction({ kind: 'insertSection', at, type: 'Chorus' });
			run.controller.openSectionDetails(
				run.controller.snapshot.conversion!.model.sections.find(
					(section) => !before.has(section.id)
				)!.id
			);
			await screen.findByRole('heading', { name: 'Section 2 · Chorus' });
			run.controller.undo();
			await screen.findByText('This section is no longer in the draft.');
			expect(screen.queryByRole('combobox', { name: 'Section type' })).toBeNull();
			expect(run.controller.geniusText).toBe('[Verse]\nOne\nTwo');
			await fireEvent.click(screen.getByRole('button', { name: 'Back to Song' }));
			await waitFor(() => expect(screen.getByRole('heading', { name: 'Sections' })).toHaveFocus());
		} finally {
			run.dispose();
		}
	});

	test('keeps diagnostic tasks out of Song', async () => {
		const { controller } = withConversion('[Verse]\nI saw 2 stars');
		controller.openConversionReview(
			diagnostic({
				ruleId: 'mxm.numbers.context',
				severity: 'suggestion',
				message: 'Confirm how the quantity is sung.'
			})
		);
		// The stub editor holds its own selection; publish it the way a real
		// editor's snapshot would so the passage form draws.
		controller.onSnapshot({ ...controller.snapshot, selection: { anchor: 0, head: 5 } });
		await render(SongPanel, { controller });

		expect(screen.queryByRole('heading', { name: 'Quantity in the selected passage' })).toBeNull();
		expect(controller.activeTab).toBe('linter');
		expect(screen.queryByText('Expand a repeated passage')).toBeNull();
	});

	test('offers no clearing for an empty draft', async () => {
		const { controller } = createTestWorkbench({ text: '' });
		await render(SongPanel, { controller });

		expect(screen.queryByRole('button', { name: /^Clear/u })).toBeNull();
	});

	test('confirms clearing in place and carries it out', async () => {
		const { controller, editor } = withConversion();
		const dispatch = vi.fn(() => ({ ok: true }) as const);
		editor.dispatchConversionAction = dispatch;
		await render(SongPanel, { controller });

		const trigger = screen.getByRole('button', { name: 'Clear this transcription…' });
		const { left, top } = trigger.getBoundingClientRect();
		await fireEvent.click(trigger);
		expect(screen.getByRole('button', { name: 'Delete lyrics and details' })).toBe(trigger);
		expect(trigger.getBoundingClientRect()).toMatchObject({ left, top });
		expect(screen.getByRole('button', { name: 'Delete lyrics and details' })).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Delete lyrics and details' }));
		expect(dispatch).toHaveBeenCalledOnce();
		expect(dispatch).toHaveBeenCalledWith({ kind: 'clearDocument' }, expect.any(Number), undefined);
	});

	test('an armed deletion does not follow the writer into another draft', async () => {
		const { controller, repository, initialDraft } = createTestWorkbench();
		await repository.create({ ...initialDraft, id: 'another-draft' });
		await render(SongPanel, { controller });
		await fireEvent.click(screen.getByRole('button', { name: 'Clear this transcription…' }));
		await controller.openDraft('another-draft');
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Clear this transcription…' })).toBeTruthy()
		);
		expect(screen.queryByRole('button', { name: 'Delete lyrics and details' })).toBeNull();
	});

	test('cancel abandons the clearing without touching the document', async () => {
		const { controller, editor } = withConversion();
		const dispatch = vi.fn(() => ({ ok: true }) as const);
		editor.dispatchConversionAction = dispatch;
		await render(SongPanel, { controller });

		await fireEvent.click(screen.getByRole('button', { name: 'Clear this transcription…' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(dispatch).not.toHaveBeenCalled();
		expect(screen.queryByRole('button', { name: 'Delete lyrics and details' })).toBeNull();
	});
});
