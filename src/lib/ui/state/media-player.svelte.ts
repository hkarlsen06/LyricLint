// Rules: docs/subsystems/media.md; read it before changing this file, and update it with any behavior change.
import { browser } from '$app/env';
import type { FeedbackState } from './feedback.svelte.js';
import type {
	PollScheduler,
	YouTubeApiLoader,
	YouTubeSource,
	YouTubeSourceDependencies
} from './media-youtube.js';
import { createYouTubeSource, loadYouTubeApi } from './media-youtube.js';
import type {
	SpotifySdkLoader,
	SpotifySource,
	SpotifySourceDependencies
} from './media-spotify.js';
import { createSpotifySource, loadSpotifySdk } from './media-spotify.js';
import { spotifyAccessToken } from './spotify-auth.js';
import type {
	AppleMusicSource,
	AppleMusicSourceDependencies,
	MusicKitLoader
} from './media-apple.js';
import { configureAppleMusic, createAppleMusicSource, loadMusicKit } from './media-apple.js';
import { findSides, makeSides } from './stereo-sides.js';

/**
 * How far a resume backs up before it starts, in seconds.
 *
 * This is the single most valuable default in the transport. Transcription is a
 * loop of listen, pause, type, and the words either side of a pause are the ones
 * hardest to place, so a resume that starts exactly where the ear stopped makes
 * the user rewind by hand nearly every time. Two seconds of run-in is enough to
 * re-enter the phrase and short enough that it never feels like a repeat.
 */
export const resumeRewindSeconds = 2;

/** What one press of the side keys, or one press of a skip button, moves. */
export const nudgeSeconds = 2;

/**
 * How far a cue may sit from the playhead and still be a step target, in
 * seconds.
 *
 * Stepping back to a cue replays the line it starts, which is exactly what a
 * transcriber wants while they are inside that line. But the nearest cue is not
 * always the current line's start: past the last timed line, or across an
 * untimed stretch between two timed ones, it can be twenty seconds off, and a
 * "previous line" that leaps that far is worse than the plain two-second nudge it
 * was meant to improve on. So a cue only counts as a step when the playhead is
 * within this reach of it; beyond that it is a distant marker rather than a line
 * the user is in, and the nudge is what is left, the same behaviour the timed
 * navigation already falls back to before the first cue and after the last.
 *
 * Ten seconds clears any sung line while staying well under the leap that
 * prompted this. A held phrase longer than that costs a couple of nudges to walk
 * back over, which is the safe direction to be wrong in.
 */
export const cueStepReach = 10;

/**
 * Playback rates the workbench offers, slow to fast.
 *
 * Everything below 1 is the point: dense or slurred passages are the reason a
 * transcriber reaches for a speed control at all. On a media element
 * `preservesPitch` is what keeps these listenable rather than comic.
 *
 * This is the *offer*, not the promise. A source narrows it: YouTube has a
 * fixed menu of its own and ignores `setPlaybackRate` for anything outside it,
 * without a word, so what a surface actually renders is
 * `MediaPlayer.availableRates`, which is this list intersected with what the
 * attached source says it can do. Offering a rate that will not apply is worse
 * than offering fewer.
 */
export const playbackRates = [0.5, 0.75, 1, 1.25, 1.5] as const;

export type TransportAction = 'toggle' | 'back' | 'forward';

/** Where the sound is coming from. Absent from a record means `file`. */
export type MediaSourceKind = 'file' | 'youtube' | 'spotify' | 'apple';

/**
 * Whether this source gets the panel's cover band, which carries the song's name
 * and its attribution.
 *
 * One answer for the two surfaces that would otherwise disagree: the panel
 * decides whether to draw the band, and the strip decides whether to name the
 * song itself. Two conditions for one hand-off is how a title ends up in both
 * rows or in neither.
 *
 * It is the *kind* rather than `player.artwork`, deliberately, and the two are
 * not the same question. This one is about ownership: a catalogue song's name
 * and mark belong to the band, so the strip must not draw them even while the
 * cover is still on its way; keyed on the picture, the strip would show both
 * for the length of the read and then hand them down, which reads as a glitch.
 * Whether the band has anything to draw *yet* is the band's own business, and
 * it draws nothing until its picture lands. Between the two, a song that has
 * just attached says nothing anywhere, which is the shorter wait.
 *
 * A file has no catalogue behind it, and a video has its own player in that slot.
 */
export function drawsCoverBand(kind: MediaSourceKind | undefined): boolean {
	return kind === 'apple' || kind === 'spotify';
}

/**
 * The facts about a song that belong on a song page somewhere else.
 *
 * Every field is optional because the catalogue's own are: `composerName` is one
 * flat string that is frequently just the lead writer and sometimes absent, and
 * a song with no album relationship has no label. A field this application
 * cannot vouch for is left out rather than guessed at.
 *
 * **There are no producers, and there is no way to get them.** Apple's public
 * catalogue has no credits resource at all (the Music app's Credits screen is
 * fed by an endpoint they do not publish), so a producer field here would be one
 * this application could never fill.
 *
 * **`label` is the album's, and the album is whichever release the song sits
 * on.** For "Bohemian Rhapsody" that is a 2000 compilation on Hollywood
 * Records, not the 1975 EMI original, while `releaseDate` on the song is
 * correctly 1975-10-31, so the two can disagree inside one response. It is the
 * label of the release being played, which is true, rather than the label of the
 * first release, which Apple does not say.
 */
export interface SongDetails {
	/**
	 * The two halves of `name`, kept apart because the cover band sets them at
	 * opposite ends of one row.
	 *
	 * `name` joins the artist and title and is what a one-line readout wants; splitting
	 * that string back up would be parsing a separator this application chose,
	 * which is the kind of round trip that works until an artist has an em dash in
	 * their name. Both sources have the two fields already.
	 */
	artist?: string;
	title?: string;
	/** ISO `YYYY-MM-DD`, from the song rather than from its album. */
	releaseDate?: string;
	/** Apple's `composerName`, unsplit; see the caveat above. */
	writers?: string;
	label?: string;
	isrc?: string;
	album?: string;
}

/**
 * What the transport tells itself about whatever is making sound.
 *
 * A source reports; it never decides. Clamping, the resume rewind, and the
 * cancellation rules all live one level up, so the two sources cannot drift into
 * two different transports.
 */
export interface MediaSourceEvents {
	timeChanged(time: number): void;
	durationChanged(duration: number): void;
	/** What this source can actually play at, once it knows. */
	ratesChanged(rates: readonly number[]): void;
	/** The source learned what it is playing, after it was already attached. */
	named(name: string): void;
	/**
	 * Cover art for what is playing, where the source has any.
	 *
	 * Optional in practice rather than in the type: a source that has no picture
	 * to offer simply never calls it, which is every source but Apple Music today.
	 * It is on the transport rather than on that one source because a cover is a
	 * fact about what is playing, and the panel that draws it should not have to
	 * know which of four things is playing it.
	 */
	artworkChanged(url: string | undefined): void;
	/**
	 * What the catalogue knows about the song beyond its name, where it knows any.
	 *
	 * On the transport for the same reason the cover is: these are facts about
	 * what is playing, and the panel listing them should not have to know which of
	 * four things is playing it. Only Apple Music reports them today (YouTube has
	 * no catalogue behind it, and Spotify's track read carries no writers or
	 * label), so every other source simply never calls this.
	 */
	detailsChanged(details: SongDetails | undefined): void;
	started(): void;
	stopped(): void;
	ended(): void;
	failed(message: string): void;
}

/**
 * The transport's view of a playback source.
 *
 * Deliberately synchronous. The YouTube bridge is not, and hiding that is the
 * source's own work: `time` there answers with the position the player was last
 * told to go to until the player agrees, so the arithmetic above reads the same
 * numbers it reads off a media element.
 */
export interface MediaSource {
	readonly kind: MediaSourceKind;
	/** The source's own playhead, not a mirrored one. */
	readonly time: number;
	/** NaN until the source knows how long the track is. */
	readonly duration: number;
	/** Rates this source can apply, slow to fast. */
	readonly rates: readonly number[];
	play(): void;
	pause(): void;
	seek(seconds: number): void;
	setRate(rate: number): void;
	/** Give up what is loaded without giving up the source itself. */
	clear(): void;
	destroy(): void;
}

interface MediaAttachment {
	name: string;
	/** Absent when the browser has no File System Access API to hand one back. */
	handle?: FileSystemFileHandle;
	size?: number;
	/**
	 * Where to place the playhead once the file is readable.
	 *
	 * It cannot simply be assigned: `currentTime` is ignored until the browser has
	 * read the file's metadata, so the seek is held and applied on the event that
	 * says the track has a length.
	 */
	startAt?: number;
}

/** What `attachVideo` needs. The id is the whole of the durable fact. */
export interface VideoAttachment {
	videoId: string;
	/** What to call it until the player says what it actually is. */
	name?: string;
	startAt?: number;
}

/** What `attachTrack` needs. Same shape as a video: an id and a placeholder. */
interface TrackAttachment {
	trackId: string;
	name?: string;
	startAt?: number;
}

/** What `attachSong` needs. The same shape again, for Apple Music. */
interface SongAttachment {
	songId: string;
	name?: string;
	startAt?: number;
}

/**
 * Why the transport is reporting its position.
 *
 * `settled` means playback has come to rest (a pause or the end of the track)
 * and is the moment a listener should write the position down rather than
 * waiting for its next threshold.
 */
type ProgressReason = 'progress' | 'settled';

type ProgressListener = (time: number, reason: ProgressReason) => void;

interface MediaPlayerDependencies {
	feedback: FeedbackState;
	/** Injectable so tests drive a stub instead of a real decoder. */
	createAudio?: () => AudioElement;
	/** How a local file's sides are found and made. Injectable: both need a real decoder. */
	sides?: SidesEngine;
	createObjectUrl?: (file: Blob) => string;
	revokeObjectUrl?: (url: string) => void;
	/**
	 * How the YouTube IFrame API arrives.
	 *
	 * Injectable so the suite drives a stub player object; nothing in a test ever
	 * reaches Google. The default is the real loader, and it is a function rather
	 * than an import precisely so that nothing runs until a user has asked for it.
	 */
	loadYouTubeApi?: YouTubeApiLoader;
	/** Injectable so a test advances the YouTube poll by hand. */
	scheduleYouTubePoll?: PollScheduler;
	/** How Spotify's Web Playback SDK arrives. Injectable for the same reason. */
	loadSpotifySdk?: SpotifySdkLoader;
	/** The Spotify access token, so a test never runs an OAuth flow. */
	spotifyToken?: () => Promise<string | undefined>;
	/** Injectable so a test answers Spotify's Web API without a network. */
	spotifyRequest?: typeof fetch;
	/** Injectable so a test advances the Spotify poll by hand. */
	scheduleSpotifyPoll?: PollScheduler;
	/** How MusicKit arrives. Injectable for the same reason as the other two. */
	loadMusicKit?: MusicKitLoader;
	/** Injectable so a test answers Apple's catalogue without a network. */
	appleMusicRequest?: typeof fetch;
	/**
	 * Where the lock screen reads what is playing. Injectable for tests; null
	 * deliberately disables the OS-facing half of the transport.
	 */
	mediaSession?: MediaSessionMetadataControls | null;
}

/**
 * The half of the Media Session API this module owns.
 *
 * The action handlers are registered where the keystrokes are
 * (`media-shortcuts.ts`), because they are presses. What is playing is a fact,
 * and it changes here.
 */
type MediaSessionMetadataControls = Pick<MediaSession, 'metadata' | 'playbackState'>;

export interface MediaPlayer {
	/** The attached file's name, or undefined when nothing is attached. */
	readonly name: string | undefined;
	readonly attached: boolean;
	readonly playing: boolean;
	/**
	 * Whether this attachment has played at all. A song restored with its draft
	 * sits at the place the last session stopped, which says nothing about the
	 * line being written now.
	 */
	readonly heard: boolean;
	readonly currentTime: number;
	/** NaN until the browser has read the file's metadata. */
	readonly duration: number;
	readonly rate: number;
	/** Set when the file could not be decoded; the strip shows it in place. */
	readonly error: string | undefined;
	/**
	 * A press on play that the source has not been able to act on yet.
	 *
	 * `playing` already reports it, because the control has to flip and a second
	 * press has to cancel, but a control that says Pause over silence is only
	 * half the answer. This is the other half, and the only thing it is for: the
	 * surfaces draw a spinner in the glyph's place, so the gap reads as a wait
	 * rather than as nothing having happened.
	 *
	 * It covers the whole gap (the attachment *and* the buffer after `play()` was
	 * issued), because a spinner that gave up at the halfway mark put the Play
	 * glyph back for the second half, and one press reading as three states is the
	 * thing this was supposed to stop.
	 */
	readonly starting: boolean;
	/** What is attached, or undefined when nothing is. */
	readonly sourceKind: MediaSourceKind | undefined;
	/**
	 * A cover for what is playing, where the source has one to give.
	 *
	 * Undefined for a local file, a video and a track, which is the honest answer
	 * rather than a placeholder: a band that drew an empty square whenever there
	 * was no picture would cost the panel a third of its height to say nothing.
	 */
	readonly artwork: string | undefined;
	/**
	 * What the catalogue says about the song, where the source has a catalogue.
	 *
	 * Undefined for a file, a video and a track, on the same reasoning as the
	 * cover: a list of empty fields says less than no list at all.
	 */
	readonly songDetails: SongDetails | undefined;
	/**
	 * The rates the attached source can actually apply, slow to fast.
	 *
	 * `playbackRates` narrowed by what the source says it can do. A surface that
	 * renders the constant instead is offering presses that silently do nothing.
	 *
	 * The workbench's own offer stands until a source contradicts it, which for a
	 * video is the moment Google's player is ready. A control that collapsed to
	 * one option on attach and grew back a second later would be worse than
	 * either, and under-promising is its own kind of wrong answer.
	 */
	readonly availableRates: readonly number[];
	attach(file: File, attachment?: MediaAttachment): void;
	/**
	 * Point the transport at a YouTube video.
	 *
	 * Asynchronous where `attach` is not, because the first call is what fetches
	 * Google's IFrame API. It resolves when the API is in hand, not when the video
	 * plays; everything after that arrives as ordinary source events.
	 */
	attachVideo(video: VideoAttachment): Promise<void>;
	/**
	 * Point the transport at a Spotify track.
	 *
	 * Asynchronous like `attachVideo`, and silent like it: this resolves once the
	 * track's name and length are in hand, having played nothing. Spotify has no
	 * cue, so the call that actually starts the track is deferred to the first
	 * `play()`; see `createSpotifySource`.
	 */
	attachTrack(track: TrackAttachment): Promise<void>;
	/**
	 * Point the transport at an Apple Music song.
	 *
	 * Silent like the other two, and for the reason the file source is: MusicKit
	 * has a real cue, so the queue is built without playing. This resolves once
	 * the song is queued, which includes the sign-in, where a sign-in is needed,
	 * so it must be called from a gesture.
	 */
	attachSong(song: SongAttachment): Promise<void>;
	/**
	 * Give the video source somewhere to draw, and take it back on unmount.
	 *
	 * The return value is the teardown, so this can be handed straight to a Svelte
	 * attachment. A file source draws nothing and never calls it.
	 */
	mountVideo(container: HTMLElement): () => void;
	detach(): void;
	play(): void;
	pause(): void;
	toggle(): void;
	/**
	 * The moments the side keys step between, in seconds, ascending.
	 *
	 * The timed lines of the lyric, pushed down by the shell. A transcriber
	 * checking a line wants the line, not two seconds of wherever the last
	 * press left off, so once a song has timings, back and forward mean the
	 * previous and next timed line. Outside them, and for a song with none, the
	 * plain nudge is what is left.
	 */
	readonly cuePoints: readonly number[];
	/** The same cue-or-nudge decision used by transport, mirrored for its controls. */
	readonly backLabel: string;
	readonly forwardLabel: string;
	/** A deliberate replay passage, scoped to this attachment and session. */
	readonly loop: { start: number; end?: number } | undefined;
	setLoopStart(): void;
	finishLoop(): void;
	clearLoop(): void;
	/**
	 * Whether only the sides of the mix are playing, or `undefined` where there is
	 * nothing to separate: a mono file, one the browser could not read, and every
	 * streaming source, whose sound this page never receives.
	 */
	readonly sidesOnly: boolean | undefined;
	/** Whether the sides are still being made. The song plays on as it was meanwhile. */
	readonly sidesPending: boolean;
	setSidesOnly(on: boolean): void;
	setCuePoints(times: readonly number[]): void;
	/** Move by `seconds`, clamped to the track. Never starts or stops playback. */
	nudge(seconds: number): void;
	seek(time: number): void;
	setRate(rate: number): void;
	transport(action: TransportAction): void;
	/**
	 * The source's own playhead rather than the mirrored one.
	 *
	 * `currentTime` is reactive state fed by whatever the source reports, which is
	 * a few times a second: near enough for a readout, up to a tick stale for a
	 * write. The flush that runs as the tab is closing is the one place that
	 * difference is the difference between the right second and the previous one.
	 */
	liveTime(): number;
	/** Watch the playhead. One listener; setting it again replaces the previous. */
	setProgressListener(listener: ProgressListener | undefined): void;
	/**
	 * Watch for the source learning what it is playing.
	 *
	 * A file is named before it is opened. A video is a bare id until Google's
	 * player answers with a title, and that title is worth writing down; it is
	 * what the strip and the reconnect control say next session.
	 */
	setNameListener(listener: ((name: string) => void) | undefined): void;
	destroy(): void;
}

function clamp(value: number, lower: number, upper: number): number {
	if (!Number.isFinite(value)) return lower;
	return Math.min(Math.max(value, lower), Number.isFinite(upper) ? upper : value);
}

/**
 * What the file source drives, which is a dozen members of a media element.
 *
 * Named rather than taking `HTMLMediaElement` whole because the test double is
 * the other implementation of it: a real `<audio>` cannot be driven
 * deterministically (`play()` rejects on a synthetic object URL and
 * `currentTime` is ignored until metadata arrives), so what the media tests
 * check is this transport's arithmetic against a stub. A double held to every
 * member of the DOM interface could only ever have been a cast.
 */
export interface AudioElement extends EventTarget {
	preload: string;
	preservesPitch: boolean;
	src: string;
	currentTime: number;
	readonly duration: number;
	readonly paused: boolean;
	playbackRate: number;
	play(): Promise<void>;
	pause(): void;
	load(): void;
	removeAttribute(name: string): void;
}

interface SidesEngine {
	find: typeof findSides;
	make: typeof makeSides;
}

interface FileSourceDependencies {
	events: MediaSourceEvents;
	sides: SidesEngine;
	/** `undefined` until the file is known to have sides worth hearing. */
	sidesChanged(on: boolean | undefined): void;
	/** Whether the sides are still being made. Changing over afterwards is an instant. */
	sidesPending(pending: boolean): void;
	sidesFailed(): void;
	/** A press found that there is nothing at the sides after all. */
	sidesMissing(): void;
	createAudio: () => AudioElement;
	createObjectUrl: (file: Blob) => string;
	revokeObjectUrl: (url: string) => void;
}

interface FileSource extends MediaSource {
	load(file: Blob, startAt?: number): void;
	setSidesOnly(on: boolean): void;
}

const pause = (seconds: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));

/**
 * Wait for an element's clock to leave `from`. WebKit says that it plays nearly
 * half a second before it does.
 */
async function moving(audio: AudioElement, from: number): Promise<void> {
	for (let waited = 0; waited < 300 && audio.currentTime <= from; waited += 1) await pause(0.005);
}

/** Wait for an element to answer, but not for ever. */
function heardFrom(audio: AudioElement, name: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const settle = (act: () => void) => () => {
			clearTimeout(timer);
			audio.removeEventListener(name, arrived);
			audio.removeEventListener('error', failed);
			act();
		};
		const arrived = settle(resolve);
		const failed = settle(() => reject(new Error(`No ${name} from the audio element.`)));
		const timer = setTimeout(failed, 5000);
		audio.addEventListener(name, arrived);
		audio.addEventListener('error', failed);
	});
}

/**
 * A local file, played by one media element, and by a second one while only its
 * sides are playing.
 *
 * One element for the lifetime of the source and a swapped `src`, rather than an
 * element per file: a fresh element per attachment leaks decoders and loses the
 * rate the user chose. It is never in the document; this is audio, and a
 * visible `<audio controls>` would be a second transport disagreeing with the
 * strip.
 */
function createFileSource(deps: FileSourceDependencies): FileSource {
	const events = deps.events;

	let audio: AudioElement | undefined;
	let objectUrl: string | undefined;
	let pendingSeek: number | undefined;

	/** The attached file, and whether its length is still awaited to look for sides. */
	let attached: Blob | undefined;
	let unread = false;
	let offered = false;
	/** What was last asked for. `current` is what is playing. */
	let sidesOnly = false;
	/** Counts the presses, so an older one can tell that it no longer matters. */
	let presses = 0;
	let settled = Promise.resolve();
	/** The sides, as a file in an element of its own. Made by the first press for a song. */
	let sidesAudio: AudioElement | undefined;
	let sidesUrl: string | undefined;
	let making: Promise<void> | undefined;
	let onSides = false;
	/** How long the last element took from being told to play to playing, in seconds. */
	let startsIn = 0;

	/** The element that is heard, and the only one whose events and clock count. */
	const current = () => (onSides && sidesAudio ? sidesAudio : element());

	function readSides(seconds: number): void {
		const file = attached;
		if (!unread || file === undefined || !Number.isFinite(seconds)) return;
		unread = false;
		void deps.sides.find(file, seconds).then((found) => {
			if (!found || file !== attached) return;
			offered = true;
			deps.sidesChanged(false);
		});
	}

	function forgetSides(): void {
		presses += 1;
		settled = Promise.resolve();
		sidesOnly = false;
		// Its own report would come once it no longer counts.
		if (onSides && !current().paused) events.stopped();
		onSides = false;
		dropSides();
		attached = undefined;
		unread = false;
		offered = false;
		deps.sidesChanged(undefined);
		deps.sidesPending(false);
	}

	function dropSides(): void {
		if (sidesAudio) release(sidesAudio);
		if (sidesUrl !== undefined) deps.revokeObjectUrl(sidesUrl);
		sidesUrl = undefined;
		making = undefined;
	}

	async function prepareSides(to: AudioElement, file: Blob): Promise<void> {
		const seconds = element().duration;
		const made = await deps.sides.make(file, seconds, () => sidesOnly && file === attached);
		if (file !== attached) return;
		if (made === 'none') {
			// The few pieces read earlier could not tell. The button goes, and says why.
			const asked = sidesOnly;
			forgetSides();
			if (asked) deps.sidesMissing();
			return;
		}
		if (!made) {
			making = undefined;
			return;
		}
		sidesUrl = deps.createObjectUrl(made);
		const ready = heardFrom(to, 'loadedmetadata');
		to.src = sidesUrl;
		await ready;
	}

	/**
	 * Carry on in the other element from where this one is. The one that is playing
	 * plays until the other has started, so its clock is right throughout.
	 */
	async function handOver(to: AudioElement, wanted: () => boolean): Promise<void> {
		const from = current();
		if (from === to) return;
		let ahead = 0.15 + startsIn;
		for (let tries = 1; ; tries += 1) {
			to.playbackRate = from.playbackRate;
			// Playing, the other one waits a little way ahead for this one to get there.
			const lead = from.paused ? 0 : ahead * from.playbackRate;
			const target = Math.min(from.currentTime + lead, element().duration);
			const placed = heardFrom(to, 'seeked');
			to.currentTime = target;
			await placed;
			if (!wanted()) return;
			const early = target - from.currentTime;
			// The playhead was moved meanwhile, or this one is slow to seek.
			const missed = from.paused ? Math.abs(early) > 0.01 : early < -0.1 || early > lead + 0.01;
			if (missed && tries < 6) {
				ahead = Math.min(2, ahead * 2);
				continue;
			}
			if (missed) to.currentTime = from.currentTime;
			if (from.paused) break;
			const wait = early / from.playbackRate - startsIn;
			if (wait > 0) await pause(wait);
			if (!wanted()) return;
			const told = performance.now();
			const start = to.currentTime;
			await to.play();
			await moving(to, start);
			const played = (to.currentTime - start) / to.playbackRate;
			startsIn = clamp((performance.now() - told) / 1000 - played, 0, 1);
			const apart = Math.abs(from.currentTime - to.currentTime) > 0.5;
			if (wanted() && !from.paused && (!apart || tries >= 6)) break;
			// Paused or moved in the instant it took to start.
			to.pause();
			if (!wanted()) return;
		}
		onSides = to === sidesAudio;
		from.pause();
		events.timeChanged(to.currentTime);
	}

	function createElement(): AudioElement {
		const created = deps.createAudio();
		// Rates below 1 are unusable without it, and Safari spells it differently.
		created.preservesPitch = true;
		const heard = (act: () => void) => () => {
			if (created === current()) act();
		};
		created.addEventListener(
			'timeupdate',
			heard(() => events.timeChanged(created.currentTime))
		);
		created.addEventListener('play', heard(events.started));
		created.addEventListener('pause', heard(events.stopped));
		created.addEventListener('ended', heard(events.ended));
		created.addEventListener(
			'error',
			heard(() => events.failed('That file could not be played.'))
		);
		return created;
	}

	function element(): AudioElement {
		if (audio) return audio;
		const created = (audio = createElement());
		created.preload = 'metadata';
		// A held seek is applied on whichever of these arrives first: both mean the
		// browser now knows how long the track is, which is what `currentTime` was
		// waiting for. Clearing it here is what keeps it from firing twice.
		const applyPendingSeek = () => {
			events.durationChanged(created.duration);
			readSides(created.duration);
			if (pendingSeek === undefined) return;
			created.currentTime = clamp(pendingSeek, 0, created.duration);
			pendingSeek = undefined;
			events.timeChanged(created.currentTime);
		};
		created.addEventListener('loadedmetadata', applyPendingSeek);
		created.addEventListener('durationchange', applyPendingSeek);
		return created;
	}

	function release(media: AudioElement): void {
		media.pause();
		media.removeAttribute('src');
		media.load();
	}

	function releaseUrl(): void {
		if (objectUrl === undefined) return;
		deps.revokeObjectUrl(objectUrl);
		objectUrl = undefined;
	}

	const source: FileSource = {
		kind: 'file',

		get time() {
			return audio ? current().currentTime : 0;
		},
		get duration() {
			return audio ? audio.duration : Number.NaN;
		},
		get rates() {
			return playbackRates;
		},

		load(file, startAt) {
			const media = element();
			media.pause();
			forgetSides();
			releaseUrl();
			objectUrl = deps.createObjectUrl(file);
			media.src = objectUrl;
			// Held rather than assigned: `currentTime` does not stick until the
			// browser has read the file.
			pendingSeek = startAt;
			attached = file;
			unread = true;
			events.ratesChanged(playbackRates);
		},

		play() {
			// A rejected play is a decode failure the `error` listener already
			// reports; nothing here should surface an unhandled rejection for it.
			void Promise.resolve(current().play()).catch(() => events.stopped());
		},

		pause() {
			current().pause();
		},

		seek(seconds) {
			current().currentTime = seconds;
		},

		setRate(rate) {
			if (audio) audio.playbackRate = rate;
			if (sidesAudio) sidesAudio.playbackRate = rate;
		},

		setSidesOnly(on) {
			const file = attached;
			if (file === undefined || !offered || on === sidesOnly) return;
			sidesOnly = on;
			deps.sidesChanged(on);
			deps.sidesPending(on && sidesUrl === undefined);
			const press = ++presses;
			const wanted = () => press === presses;
			if (!sidesAudio) {
				sidesAudio = createElement();
				sidesAudio.preload = 'auto';
				// A phone lets an element play on its own only once a press has touched
				// it, and by the time the sides are made this press is over.
				sidesAudio.load();
			}
			const sides = sidesAudio;
			// One at a time, so that two presses never drive the two elements at once.
			settled = settled.then(async () => {
				if (!wanted()) return;
				try {
					if (on) await (making ??= prepareSides(sides, file));
					if (wanted()) deps.sidesPending(false);
					if (wanted()) await handOver(on ? sides : element(), wanted);
				} catch {
					if (!wanted()) return;
					if (on) {
						if (!onSides) dropSides();
						sidesOnly = false;
						deps.sidesPending(false);
						deps.sidesChanged(false);
						deps.sidesFailed();
					} else {
						// The song itself is always there to go back to, paused where this was.
						onSides = false;
						sides.pause();
						element().currentTime = sides.currentTime;
						events.stopped();
					}
				}
			});
		},

		clear() {
			if (audio) release(audio);
			forgetSides();
			releaseUrl();
			pendingSeek = undefined;
		},

		destroy() {
			source.clear();
			sidesAudio = undefined;
			audio = undefined;
		}
	};

	return source;
}

/**
 * The workbench's transport, and the one place its arithmetic lives.
 *
 * It holds a source rather than a media element. Every rule that makes the
 * transport worth having (the two-second run-in on a resume, the clamp to both
 * ends of the track, a deliberate placement cancelling the run-in) is written
 * once here against `MediaSource`, so a local file and a YouTube video cannot
 * behave differently under the same key. The sources exist to make that possible
 * and to hide, each in its own file, whatever is asymmetric about them.
 */
export function createMediaPlayer(deps: MediaPlayerDependencies): MediaPlayer {
	const createAudio = deps.createAudio ?? (() => new Audio());
	const createObjectUrl = deps.createObjectUrl ?? ((file: Blob) => URL.createObjectURL(file));
	const revokeObjectUrl = deps.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));
	const mediaSession =
		deps.mediaSession === null
			? undefined
			: (deps.mediaSession ?? (browser ? navigator.mediaSession : undefined));

	let name = $state<string | undefined>(undefined);
	let playing = $state(false);
	let heard = false;
	let currentTime = $state(0);
	let duration = $state(Number.NaN);
	let rate = $state(1);
	let error = $state<string | undefined>(undefined);
	let sourceKind = $state<MediaSourceKind | undefined>(undefined);
	let artwork = $state<string | undefined>(undefined);
	let songDetails = $state<SongDetails | undefined>(undefined);
	let availableRates = $state<readonly number[]>(playbackRates);
	let cuePoints = $state<readonly number[]>([]);
	let loop = $state<{ start: number; end?: number } | undefined>();
	let sidesOnly = $state<boolean | undefined>();
	let sidesPending = $state(false);
	/**
	 * What the user has asked for, as against what the source is doing.
	 *
	 * These are two different facts and the transport needs both, because between
	 * them is a gap that is always visible and sometimes seconds long. A remote
	 * source is not ready to be told anything the moment its strip draws (a video
	 * waits on Google's player, a track on a device registration, a song on a
	 * script, a sign-in and a queue), and even once it is, `play()` is a request
	 * that buffers before it becomes sound.
	 *
	 * Every press in that gap used to be dropped: press play, get silence, press
	 * again, and eventually one lands by luck. Holding the intent separately is
	 * what fixes it, and one flag covers the whole gap rather than one per half;
	 * an earlier version cleared as soon as `play()` was *issued*, which put the
	 * Play glyph back on screen for the buffer and made a single press look like
	 * three states.
	 *
	 * The YouTube bridge already solved its own half with a flag of this name that
	 * it replays when its player arrives. Right behaviour, wrong place: it left
	 * the identical gap open in the two sources written after it. Here it is once,
	 * above all four.
	 */
	let wantPlaying = $state(false);
	/** Whether a source is still being handed what it was told to load. */
	let attaching = false;
	/** Identifies the newest attachment even when two loads reuse one source. */
	let attachmentGeneration = 0;

	let active: MediaSource | undefined;
	let fileSource: FileSource | undefined;
	let youtubeSource: YouTubeSource | undefined;
	let spotifySource: SpotifySource | undefined;
	let appleSource: AppleMusicSource | undefined;
	let progressListener: ProgressListener | undefined;
	let nameListener: ((name: string) => void) | undefined;
	// Cleared by any deliberate seek: someone who has just dragged the scrubber to
	// a point has named where they want playback to start, and backing up from
	// there would be the transport overriding an instruction it was just given.
	let rewindOnResume = false;

	/**
	 * Tell the OS what is playing, so the lock screen is not the one surface here
	 * that is wrong about it.
	 *
	 * `media-shortcuts.ts` registers the action handlers, which is why the media
	 * buttons already work; nothing said what they were operating, so the notification
	 * shade drew the page's title over a play state left wherever the last session
	 * put it. The two halves are deliberately apart: a handler is a press, and
	 * this is a fact that changes.
	 *
	 * The metadata is rebuilt rather than patched, because `MediaMetadata` is a
	 * snapshot rather than a live object. Everything is feature-detected and the
	 * whole write is guarded: a browser may expose the session without the
	 * constructor, and the artwork is somebody else's CDN address.
	 */
	function publishSession(): void {
		if (mediaSession === undefined) return;
		try {
			mediaSession.playbackState =
				name === undefined ? 'none' : playing || wantPlaying ? 'playing' : 'paused';
			if (name === undefined) {
				mediaSession.metadata = null;
				return;
			}
			// A browser may expose the session without the constructor, which is the
			// same allowance the action handlers make for themselves.
			if (!('MediaMetadata' in globalThis)) return;
			// The two halves where a catalogue reported them, and the one-line name
			// where it did not, the same fallback the cover band's own row makes.
			// Built a field at a time rather than spread conditionally: a song with
			// no artist reports none, rather than one that is there and empty.
			const metadata: MediaMetadataInit = { title: songDetails?.title ?? name };
			if (songDetails?.artist !== undefined) metadata.artist = songDetails.artist;
			if (artwork !== undefined) metadata.artwork = [{ src: artwork }];
			mediaSession.metadata = new MediaMetadata(metadata);
		} catch {
			// Exposed without every field on it, which is the same allowance the
			// action handlers already make for themselves.
		}
	}

	/**
	 * Events from a source that is no longer the attached one are dropped.
	 *
	 * A YouTube poll in flight when the user attaches a file would otherwise
	 * report the video's playhead into the file's readout, and a `pause` from the
	 * source being torn down would arm a run-in on the one taking its place.
	 */
	function eventsFor(owner: () => MediaSource | undefined): MediaSourceEvents {
		const live = () => active !== undefined && active === owner();
		return {
			timeChanged(time) {
				if (!live()) return;
				if (loop?.end !== undefined && playing && time >= loop.end) {
					// Sources already hold pending seek targets against stale reports.
					// Do not add a second latch: a short passage can fit entirely
					// between provider ticks, with no in-range tick to release it.
					active!.seek(loop.start);
					currentTime = loop.start;
					return;
				}
				currentTime = time;
				progressListener?.(time, 'progress');
			},
			durationChanged(next) {
				if (!live()) return;
				duration = next;
			},
			ratesChanged(rates) {
				if (!live()) return;
				reconcileRates(rates);
			},
			named(next) {
				if (!live()) return;
				name = next;
				nameListener?.(next);
				publishSession();
			},
			artworkChanged(url) {
				if (!live()) return;
				artwork = url;
				publishSession();
			},
			detailsChanged(details) {
				if (!live()) return;
				songDetails = details;
				publishSession();
			},
			started() {
				if (!live()) return;
				playing = true;
				heard = true;
				// A source that is playing has outlived whatever it failed at. The
				// error was only ever cleared by an attach or a detach, so one refused
				// press (an expired token since refreshed, a device that came back)
				// left the strip printing it over a track that was audibly running,
				// with the scrubber replaced by that sentence for as long as the
				// attachment lasted. It also armed `playIfAsked` to refuse the next
				// queued press.
				error = undefined;
				publishSession();
			},
			stopped() {
				if (!live()) return;
				playing = false;
				wantPlaying = false;
				rewindOnResume = true;
				publishSession();
				progressListener?.(active?.time ?? currentTime, 'settled');
			},
			ended() {
				if (!live()) return;
				if (loop?.end !== undefined) {
					active!.seek(loop.start);
					currentTime = loop.start;
					active!.play();
					return;
				}
				playing = false;
				wantPlaying = false;
				rewindOnResume = false;
				publishSession();
				progressListener?.(active?.time ?? currentTime, 'settled');
			},
			failed(message) {
				if (!live()) return;
				error = message;
				playing = false;
				// Nothing is going to start now, so the control must stop saying it is.
				wantPlaying = false;
				publishSession();
				deps.feedback.announce(message);
			}
		};
	}

	/**
	 * Narrow the offer to what the source can do, and never leave the chosen rate
	 * pointing at something that will be ignored.
	 */
	function reconcileRates(sourceRates: readonly number[]): void {
		const offered = playbackRates.filter((candidate) => sourceRates.includes(candidate));
		availableRates = offered.length > 0 ? offered : [...sourceRates];
		if (availableRates.includes(rate)) return;

		const nearest = availableRates.reduce(
			(best, candidate) => (Math.abs(candidate - rate) < Math.abs(best - rate) ? candidate : best),
			availableRates[0] ?? 1
		);
		const previous = rate;
		player.setRate(nearest);
		deps.feedback.announce(`This source plays at ${nearest}× rather than ${previous}×.`);
	}

	/**
	 * Place the playhead, clamped to the track. Never starts or stops playback.
	 *
	 * Every discrete press lands here (a nudge, a step to the next line) as
	 * against `seek`, which is the scrubber's path and reports ordinary progress.
	 */
	function moveTo(target: number): void {
		const source = active;
		if (source === undefined) return;
		if (loop?.end !== undefined && (target < loop.start || target >= loop.end)) player.clearLoop();
		source.seek(clamp(target, 0, source.duration));
		currentTime = source.time;
		// A deliberate placement, so it cancels the run-in the same way a scrub
		// does; otherwise a back-2 followed by a resume moves four seconds and the
		// two controls stop being separately predictable.
		rewindOnResume = false;
		// One press, so it is worth writing down at once. A scrub is not: dragging
		// the length of a track would queue a write for every pixel crossed.
		progressListener?.(source.time, 'settled');
	}

	/**
	 * The step back and the step forward, or nothing when the playhead is outside
	 * the timed part of the song *or too far from the nearest cue to be inside its
	 * line*; `cueStepReach` is that distance, and past it the nudge takes over.
	 *
	 * The 0.25 margin is what makes repeated presses walk: landing exactly on a cue
	 * and then asking for the one before it must not answer with the cue underfoot,
	 * and a source that reports its own rounding (or the seek it was last told to
	 * make) can be a few milliseconds either side of the number it was given.
	 */
	function cueBefore(time: number): number | undefined {
		const cue = cuePoints.findLast((candidate) => candidate < time - 0.25);
		return cue !== undefined && cue >= time - cueStepReach ? cue : undefined;
	}

	function cueAfter(time: number): number | undefined {
		const cue = cuePoints.find((candidate) => candidate > time + 0.25);
		return cue !== undefined && cue <= time + cueStepReach ? cue : undefined;
	}

	function file(): FileSource {
		fileSource ??= createFileSource({
			events: eventsFor(() => fileSource),
			sides: deps.sides ?? { find: findSides, make: makeSides },
			sidesChanged: (on) => (sidesOnly = on),
			sidesPending: (pending) => (sidesPending = pending),
			sidesFailed: () =>
				deps.feedback.report('This browser could not play the sides on their own.'),
			sidesMissing: () =>
				deps.feedback.report('This song has nothing at its sides to play on its own.'),
			createAudio,
			createObjectUrl,
			revokeObjectUrl
		});
		return fileSource;
	}

	// The three factories below build their dependencies a field at a time rather
	// than spreading a conditional: each of the injectable ones has a default the
	// source picks when the field is *absent*, so a key that is there and
	// undefined is not the same thing as no key at all.
	function youtube(): YouTubeSource {
		if (!youtubeSource) {
			const sourceDeps: YouTubeSourceDependencies = {
				events: eventsFor(() => youtubeSource),
				loadApi: deps.loadYouTubeApi ?? loadYouTubeApi
			};
			if (deps.scheduleYouTubePoll) sourceDeps.schedule = deps.scheduleYouTubePoll;
			youtubeSource = createYouTubeSource(sourceDeps);
		}
		return youtubeSource;
	}

	function spotify(): SpotifySource {
		if (!spotifySource) {
			const sourceDeps: SpotifySourceDependencies = {
				events: eventsFor(() => spotifySource),
				loadSdk: deps.loadSpotifySdk ?? loadSpotifySdk,
				token: deps.spotifyToken ?? spotifyAccessToken
			};
			if (deps.spotifyRequest) sourceDeps.request = deps.spotifyRequest;
			if (deps.scheduleSpotifyPoll) sourceDeps.schedule = deps.scheduleSpotifyPoll;
			spotifySource = createSpotifySource(sourceDeps);
		}
		return spotifySource;
	}

	function apple(): AppleMusicSource {
		if (!appleSource) {
			const load = deps.loadMusicKit ?? loadMusicKit;
			const sourceDeps: AppleMusicSourceDependencies = {
				events: eventsFor(() => appleSource),
				music: () => configureAppleMusic(load),
				playbackStates: async () => (await load()).PlaybackStates,
				rates: playbackRates
			};
			if (deps.appleMusicRequest) sourceDeps.request = deps.appleMusicRequest;
			appleSource = createAppleMusicSource(sourceDeps);
		}
		return appleSource;
	}

	/** Hand the transport to a source, before that source is told what to load. */
	function beginAttachment(next: MediaSource, label: string): number {
		loop = undefined;
		heard = false;
		const generation = ++attachmentGeneration;
		if (active && active !== next) active.clear();
		active = next;
		// A newer attachment supersedes any remote load still settling behind it.
		// Its eventual `finally` may only clear this flag while it is still active.
		attaching = false;
		sourceKind = next.kind;
		name = label;
		error = undefined;
		// Before the load, not after: the outgoing song's cover must not sit over
		// the incoming one for however long its metadata takes to arrive, and the
		// outgoing song's facts must not be read as the incoming one's.
		artwork = undefined;
		songDetails = undefined;
		publishSession();
		return generation;
	}

	/**
	 * Reset the readout, *after* the source has been told what to load.
	 *
	 * A source giving up what it was holding reports a stop on the way out, and a
	 * stop arms the resume run-in. Resetting before the load would leave a track
	 * that has never been played owing the user two seconds of somewhere else.
	 */
	function settleAttachment(startAt: number | undefined): void {
		currentTime = startAt ?? 0;
		duration = Number.NaN;
		rewindOnResume = false;
		playing = false;
		wantPlaying = false;
	}

	/**
	 * Spend a press that arrived before the source could act on it.
	 *
	 * Called at the end of every asynchronous attachment, and deliberately not
	 * where a failure has already been reported: a source that could not load has
	 * nothing to play, and starting it anyway would answer a real error with
	 * silence and a Pause button.
	 */
	function playIfAsked(source: MediaSource): void {
		if (!wantPlaying) return;
		if (active !== source || error !== undefined) {
			wantPlaying = false;
			return;
		}
		// The intent is *not* cleared here. It is cleared by the source reporting
		// that playback started, stopped or failed; until one of those arrives the
		// press is still outstanding, and so is the spinner.
		source.play();
	}

	const player: MediaPlayer = {
		get name() {
			return name;
		},
		get attached() {
			return name !== undefined;
		},
		get playing() {
			// The intent, not the source's state: `toggle` has to cancel a start that
			// has not landed rather than ask for it twice, and the control has to say
			// what the user just did rather than what has finished happening.
			return playing || wantPlaying;
		},
		get heard() {
			return heard;
		},
		get currentTime() {
			return currentTime;
		},
		get duration() {
			return duration;
		},
		get rate() {
			return rate;
		},
		get error() {
			return error;
		},
		get starting() {
			return wantPlaying && !playing;
		},
		get sourceKind() {
			return sourceKind;
		},
		get artwork() {
			return artwork;
		},
		get songDetails() {
			return songDetails;
		},
		get availableRates() {
			return availableRates;
		},

		attach(file_, attachment) {
			const source = file();
			beginAttachment(source, attachment?.name ?? file_.name);
			source.load(file_, attachment?.startAt);
			settleAttachment(attachment?.startAt);
			// The rate survives an attachment on purpose: someone transcribing an
			// album at 0.75 should not have to re-choose it for every track.
			source.setRate(rate);
			deps.feedback.announce(`${name} attached.`);
		},

		async attachVideo(video) {
			const source = youtube();
			const generation = beginAttachment(source, video.name ?? video.videoId);
			attaching = true;
			const loading = source.load(video.videoId, video.startAt);
			settleAttachment(video.startAt);
			deps.feedback.announce(`${name} attached.`);
			try {
				await loading;
			} catch {
				if (generation === attachmentGeneration) {
					eventsFor(() => source).failed('The YouTube player could not be loaded.');
				}
			} finally {
				if (generation === attachmentGeneration) attaching = false;
			}
			if (generation !== attachmentGeneration || active !== source) return;
			source.setRate(rate);
			playIfAsked(source);
		},

		async attachTrack(track) {
			const source = spotify();
			const generation = beginAttachment(source, track.name ?? track.trackId);
			attaching = true;
			const loading = source.load(track.trackId, track.startAt);
			settleAttachment(track.startAt);
			deps.feedback.announce(`${name} attached.`);
			try {
				await loading;
			} catch {
				if (generation === attachmentGeneration) {
					eventsFor(() => source).failed('The Spotify player could not be loaded.');
				}
			} finally {
				if (generation === attachmentGeneration) attaching = false;
			}
			if (generation !== attachmentGeneration || active !== source) return;
			playIfAsked(source);
		},

		async attachSong(song) {
			const source = apple();
			const generation = beginAttachment(source, song.name ?? song.songId);
			attaching = true;
			const loading = source.load(song.songId, song.startAt);
			settleAttachment(song.startAt);
			deps.feedback.announce(`${name} attached.`);
			try {
				await loading;
			} catch {
				if (generation === attachmentGeneration) {
					eventsFor(() => source).failed('Apple Music could not be loaded.');
				}
			} finally {
				if (generation === attachmentGeneration) attaching = false;
			}
			if (generation !== attachmentGeneration || active !== source) return;
			// Unlike the other two, this one can actually honour it.
			source.setRate(rate);
			playIfAsked(source);
		},

		mountVideo(container) {
			return youtube().mount(container);
		},

		detach() {
			loop = undefined;
			heard = false;
			attachmentGeneration += 1;
			active?.clear();
			active = undefined;
			sourceKind = undefined;
			name = undefined;
			artwork = undefined;
			songDetails = undefined;
			playing = false;
			wantPlaying = false;
			attaching = false;
			currentTime = 0;
			duration = Number.NaN;
			error = undefined;
			rewindOnResume = false;
			availableRates = playbackRates;
			publishSession();
		},

		play() {
			const source = active;
			if (source === undefined) return;
			// `play` is an instruction to reach a state, not an event to forward once
			// per caller. The same instruction is reachable from the transport, the
			// media-session buttons, a timestamp press and sync mode; two of those can
			// arrive before the source has reported that the first request started.
			// MusicKit rejects the second request outright ("play() ... without a
			// previous stop() or pause()"), while a media element happens to tolerate
			// it. Keep the transport's contract independent of that source difference:
			// one outstanding or already-landed start is already the requested state.
			if (playing || wantPlaying) return;
			// Recorded before anything else, so the control flips and the spinner
			// appears on the press rather than on whatever answers it. A press that
			// works but shows nothing for a second is still a press somebody makes
			// twice.
			wantPlaying = true;
			// The intent, for the same reason the glyph flips on the press: a lock
			// screen still offering Play over a track that is starting is a second
			// press nobody meant to make.
			publishSession();
			// Nothing to spend it on yet; the attachment will, when it lands.
			if (attaching) return;
			if (rewindOnResume) {
				const target = clamp(
					source.time - resumeRewindSeconds,
					loop?.end !== undefined ? loop.start : 0,
					source.duration
				);
				source.seek(target);
				currentTime = source.time;
				rewindOnResume = false;
			}
			source.play();
		},

		pause() {
			// A press to stop something that has not started yet has to count, or the
			// pending start fires a second later over a user who changed their mind.
			wantPlaying = false;
			publishSession();
			active?.pause();
		},

		toggle() {
			// `player.playing`, not the bare state: a queued press counts as playing,
			// so pressing again while a track is still loading cancels it instead of
			// asking for the same start a second time.
			if (player.playing) player.pause();
			else player.play();
		},

		get cuePoints() {
			return cuePoints;
		},

		get backLabel() {
			return cueBefore(currentTime) === undefined ? 'Back 2 seconds' : 'Previous line';
		},
		get forwardLabel() {
			return cueAfter(currentTime) === undefined ? 'Forward 2 seconds' : 'Next line';
		},
		get loop() {
			return loop;
		},
		setLoopStart() {
			if (!active || !Number.isFinite(duration) || duration <= 0) return;
			loop = { start: clamp(active.time, 0, duration) };
			deps.feedback.announce(
				`Loop starts at ${formatTime(loop.start)}. Play or seek to its end, then choose Loop to here.`
			);
		},
		finishLoop() {
			if (!active || !loop) return;
			const end = Math.min(active.time, duration);
			if (end < loop.start + 0.25) return;
			loop = { start: loop.start, end };
			moveTo(loop.start);
			player.play();
			deps.feedback.announce(`Looping ${formatTime(loop.start)} to ${formatTime(end)}.`);
		},
		clearLoop() {
			loop = undefined;
		},

		get sidesOnly() {
			return sidesOnly;
		},
		get sidesPending() {
			return sidesPending;
		},
		setSidesOnly(on) {
			if (active === fileSource) fileSource?.setSidesOnly(on);
		},

		setCuePoints(times) {
			cuePoints = [...times].sort((a, b) => a - b);
		},

		nudge(seconds) {
			const source = active;
			if (source === undefined) return;
			moveTo(source.time + seconds);
		},

		seek(time) {
			const source = active;
			if (source === undefined) return;
			if (loop?.end !== undefined && (time < loop.start || time >= loop.end)) player.clearLoop();
			source.seek(clamp(time, 0, source.duration));
			currentTime = source.time;
			rewindOnResume = false;
			progressListener?.(source.time, 'progress');
		},

		setRate(nextRate) {
			rate = nextRate;
			active?.setRate(nextRate);
		},

		transport(action) {
			const source = active;
			if (action === 'toggle') player.toggle();
			else if (source === undefined) return;
			else if (action === 'back') moveTo(cueBefore(source.time) ?? source.time - nudgeSeconds);
			else moveTo(cueAfter(source.time) ?? source.time + nudgeSeconds);
		},

		liveTime() {
			return active && name !== undefined ? active.time : currentTime;
		},

		setProgressListener(listener) {
			progressListener = listener;
		},

		setNameListener(listener) {
			nameListener = listener;
		},

		destroy() {
			progressListener = undefined;
			nameListener = undefined;
			player.detach();
			fileSource?.destroy();
			fileSource = undefined;
			youtubeSource?.destroy();
			youtubeSource = undefined;
			spotifySource?.destroy();
			spotifySource = undefined;
			appleSource?.destroy();
			appleSource = undefined;
		}
	};

	return player;
}

/** `m:ss`, or an em dash placeholder before the browser has read the duration. */
export function formatTime(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return '—';
	const whole = Math.floor(seconds);
	const minutes = Math.floor(whole / 60);
	return `${minutes}:${String(whole % 60).padStart(2, '0')}`;
}
