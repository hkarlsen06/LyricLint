<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import FileAudioIcon from 'phosphor-svelte/lib/FileAudioIcon';
	import MusicNotesMinusIcon from 'phosphor-svelte/lib/MusicNotesMinusIcon';
	import appleMusicIcon from '#lib/assets/apple-music-icon.svg';
	import youtubeIcon from '#lib/assets/youtube-icon.svg';
	import type { MediaStore } from '../state/media-store.svelte.js';
	import type { SpotifySearchResult } from '../state/media-spotify.js';
	import type { AppleMusicSearchResult } from '../state/media-apple.js';
	import { formatTime } from '../state/media-player.svelte.js';
	import { parseYouTubeVideoId, youtubeSearchTerm } from '../state/media-youtube.js';
	import {
		searchYouTubeVideos,
		youtubeSearchConfigured,
		type YouTubeSearchResult
	} from '../state/media-youtube-search.js';
	import { DEFAULT_DRAFT_TITLE } from '#lib/persistence/draft-repository.js';
	import LoadingMark from '../primitives/LoadingMark.svelte';

	let {
		media,
		draftTitle,
		queries,
		resumedQuery,
		onClose,
		active
	}: {
		media: MediaStore;
		draftTitle?: string;
		queries: { spotify: string; apple: string };
		resumedQuery?: string;
		onClose: () => void;
		active: () => boolean;
	} = $props();

	/**
	 * What this song is called, in the order the names are worth searching for.
	 *
	 * The draft's own title leads because it is the one a person chose, and for
	 * a file it is *already* the cleaned filename, since attaching names an
	 * untitled draft after its source. The placeholder title is not a name, so it
	 * is skipped rather than searched for; a remembered attachment counts, because
	 * a draft waiting on a press still knows what it is waiting for.
	 */
	const searchName = $derived.by(() => {
		const named =
			(draftTitle?.trim() === DEFAULT_DRAFT_TITLE ? undefined : draftTitle?.trim()) ||
			media.player.name ||
			media.pendingName;
		return named === undefined ? undefined : youtubeSearchTerm(named);
	});

	const youtubeSearchAvailable = youtubeSearchConfigured();
	let urlInput = $state<HTMLInputElement>();
	let url = $state(
		untrack(() =>
			media.videoId
				? `https://youtu.be/${media.videoId}`
				: youtubeSearchAvailable
					? (searchName ?? '')
					: ''
		)
	);
	const fallbackSearchTerm = $derived(youtubeSearchAvailable ? youtubeSearchTerm(url) : searchName);
	// One message per answer rather than one for the dialog: a refusal belongs
	// under the field that caused it, and a shared slot would print a Spotify
	// error under a YouTube link the user is still looking at.
	let error = $state<string | undefined>(undefined);
	let youtubeResults = $state<YouTubeSearchResult[]>([]);
	let youtubeSearched = $state(false);
	let youtubeSearching = $state(false);
	let trackError = $state<string | undefined>(undefined);
	let results = $state<SpotifySearchResult[]>([]);
	let searched = $state(false);
	let songError = $state<string | undefined>(undefined);
	let songResults = $state<AppleMusicSearchResult[]>([]);
	let songSearched = $state(false);

	/**
	 * `media.busy` disables controls but cannot show which row was pressed, so each
	 * search has its own flag and the attach remembers the id it is attaching.
	 */
	let searching = $state(false);
	let songSearching = $state(false);
	let attachingId = $state<string | undefined>(undefined);

	let disposed = false;
	onDestroy(() => {
		disposed = true;
	});

	// An attachment started in an earlier opening must not dismiss its successor.
	function close(): void {
		if (!disposed && active()) onClose();
	}

	onMount(() => {
		if (disposed || !active()) return;
		urlInput?.select();
		if (resumedQuery !== undefined) {
			queries.spotify = resumedQuery;
			void runSearch();
		}
	});

	async function chooseFile(): Promise<void> {
		if (await media.attach()) close();
	}

	// Detaching answers the dialog's one question with "nowhere", so the
	// dialog's work is as done as it is after any attach.
	async function detach(): Promise<void> {
		await media.detach();
		close();
	}

	async function useVideo(): Promise<void> {
		const input = url.trim();
		const parsed = parseYouTubeVideoId(input);
		if (
			!youtubeSearchAvailable ||
			'videoId' in parsed ||
			/^(?:[a-z][a-z\d+.-]*:\/\/|www\.|youtube\.com|youtu\.be)/i.test(input)
		) {
			error = await media.attachYouTube(input);
			if (error === undefined) close();
			return;
		}
		error = undefined;
		youtubeResults = [];
		youtubeSearched = false;
		youtubeSearching = true;
		try {
			const outcome = await searchYouTubeVideos(input);
			if ('error' in outcome) error = outcome.error;
			else {
				youtubeResults = outcome.results;
				youtubeSearched = true;
			}
		} finally {
			youtubeSearching = false;
		}
	}

	async function useVideoResult(video: YouTubeSearchResult): Promise<void> {
		attachingId = video.videoId;
		try {
			error = await media.attachYouTube(`https://youtu.be/${video.videoId}`, video.title);
		} finally {
			attachingId = undefined;
		}
		if (error === undefined) close();
	}

	/**
	 * Search, or attach outright when what was typed turns out to be a link.
	 *
	 * `{ attached: true }` names a successful attachment explicitly. Existing
	 * player state cannot tell whether this request attached or only searched.
	 * `searched` is what tells the empty list from the state
	 * before anything was asked, so "No matches" cannot greet a user who has not
	 * typed anything yet.
	 */
	async function runSearch(): Promise<void> {
		trackError = undefined;
		searching = true;
		let outcome;
		try {
			outcome = await media.searchSpotify(queries.spotify);
		} finally {
			// `finally`, because a refusal has to give the field back as surely as an
			// answer does: a loading mark left moving over a dead request is worse than
			// the silence this replaced.
			searching = false;
		}

		if ('signingIn' in outcome) return;
		if ('error' in outcome) {
			trackError = outcome.error;
			return;
		}
		// A pasted link attaches inside the store, so the dialog's work is done.
		if ('attached' in outcome) {
			close();
			return;
		}
		results = outcome.results;
		searched = true;
	}

	async function useResult(track: SpotifySearchResult): Promise<void> {
		attachingId = track.trackId;
		let message;
		try {
			message = await media.attachSpotifyTrack(track.trackId, track.name);
		} finally {
			attachingId = undefined;
		}
		// A refusal keeps the dialog open and says so. Closing on one, which is
		// what a method answering `undefined` for both outcomes bought, is the
		// dialog reporting an attachment it did not make.
		if (message !== undefined) {
			trackError = message;
			return;
		}
		close();
	}

	/**
	 * The same two gestures at the same field, one source over.
	 *
	 * Simpler than the Spotify path because nothing here can be interrupted: the
	 * catalogue answers to the build's own token, so a search never leaves the
	 * page and there is no `signingIn` outcome to render nothing for.
	 */
	async function runSongSearch(): Promise<void> {
		songError = undefined;
		songSearching = true;
		let outcome;
		try {
			outcome = await media.searchAppleMusic(queries.apple);
		} finally {
			songSearching = false;
		}

		if ('error' in outcome) {
			songError = outcome.error;
			return;
		}
		// A pasted link attaches inside the store, so the dialog's work is done.
		if ('attached' in outcome) {
			close();
			return;
		}
		songResults = outcome.results;
		songSearched = true;
	}

	async function useSong(song: AppleMusicSearchResult): Promise<void> {
		attachingId = song.songId;
		let message;
		try {
			message = await media.attachAppleMusicSong(song.songId, song.name);
		} finally {
			attachingId = undefined;
		}
		if (message !== undefined) {
			songError = message;
			return;
		}
		close();
	}
</script>

<!--
	One catalogue's answer to a search. Result rows sit on the dialog, not in a
	boxed list, since the dialog is already the surface.

	Every outcome is announced from one `aria-live` region with exclusive
	branches, so an error and a count cannot talk over each other. It sits above
	the facts line so the no-matches message stays under its field.
-->
{#snippet catalogueResults(
	rows: { id: string; name: string; durationSeconds: number; pick: () => void }[],
	failure: string | undefined,
	noMatches: boolean,
	service: string
)}
	{#if rows.length > 0}
		<ul class="media-dialog__results">
			{#each rows as row (row.id)}
				<li>
					<button
						type="button"
						class="media-dialog__result"
						disabled={media.busy}
						aria-busy={attachingId === row.id}
						onclick={row.pick}
					>
						<span class="media-dialog__result-name">{row.name}</span>
						<!-- The wait takes the duration's slot, so the row keeps its shape. -->
						<span class="media-dialog__result-time">
							{#if attachingId === row.id}
								<LoadingMark />
							{:else}
								{formatTime(row.durationSeconds)}
							{/if}
						</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	<div aria-live="polite">
		{#if failure}
			<p class="media-dialog__error">{failure}</p>
		{:else if rows.length > 0}
			<p class="sr-only">
				{rows.length === 1 ? `1 match on ${service}.` : `${rows.length} matches on ${service}.`}
			</p>
		{:else if noMatches}
			<p class="media-dialog__meta">No matches on {service}.</p>
		{/if}
	</div>
{/snippet}

<div class="media-dialog__body">
	{#if media.player.attached || media.pendingName}
		<section class="media-dialog__attached">
			<div class="media-dialog__attached-row">
				{#if media.player.artwork}
					<img class="media-dialog__cover" src={media.player.artwork} alt="" />
				{/if}
				<div class="media-dialog__identity">
					<strong title={media.player.songDetails?.title ?? media.player.name ?? media.pendingName}>
						{media.player.songDetails?.title ?? media.player.name ?? media.pendingName}
					</strong>
					{#if media.player.songDetails?.artist}
						<span title={media.player.songDetails.artist}>{media.player.songDetails.artist}</span>
					{/if}
				</div>
				<button
					type="button"
					class="button--quiet icon-button"
					aria-label={`Detach ${media.player.name ?? media.pendingName}`}
					title="Detach audio"
					disabled={media.busy}
					onclick={() => void detach()}
				>
					<MusicNotesMinusIcon aria-hidden="true" size={18} weight="bold" />
				</button>
			</div>
		</section>
	{/if}

	<section>
		<form
			class="media-dialog__url"
			onsubmit={(event) => {
				event.preventDefault();
				void useVideo();
			}}
		>
			<a
				class="media-dialog__source-link"
				href="https://www.youtube.com/"
				target="_blank"
				rel="noopener noreferrer"
				aria-label="Open YouTube"
			>
				<img class="media-dialog__source-icon" src={youtubeIcon} alt="" />
			</a>
			<input
				bind:this={urlInput}
				bind:value={url}
				type={youtubeSearchAvailable ? 'search' : 'url'}
				placeholder={youtubeSearchAvailable
					? 'Search YouTube, or paste a link'
					: 'youtube.com/watch?v=…'}
				aria-label={youtubeSearchAvailable ? 'YouTube search' : 'YouTube link'}
				autocomplete="off"
				spellcheck="false"
			/>
			<button
				type="submit"
				class={youtubeSearchAvailable ? 'button media-dialog__search' : 'button'}
				disabled={media.busy || youtubeSearching || url.trim() === ''}
				aria-busy={youtubeSearching}
			>
				{#if youtubeSearching}<LoadingMark />{/if}
				{youtubeSearchAvailable ? 'Search' : 'Use video'}
			</button>
		</form>
		<!-- The trade, stated before the press that spends it, as facts rather
				     than as prose or a tinted warning box. -->
		<p class="media-dialog__meta">
			{youtubeSearchAvailable
				? 'Search contacts Google · Playback needs internet · Asked once a session'
				: 'Google can theoretically see what you play · Needs internet · Asked once a session'}
		</p>
		{#if youtubeResults.length > 0}
			<ul class="media-dialog__results">
				{#each youtubeResults as video (video.videoId)}
					<li>
						<button
							type="button"
							class="media-dialog__result"
							disabled={media.busy}
							aria-busy={attachingId === video.videoId}
							onclick={() => void useVideoResult(video)}
						>
							<span class="media-dialog__result-main">
								<span class="media-dialog__result-name">{video.title}</span>
								{#if video.channel}
									<span class="media-dialog__result-channel">{video.channel}</span>
								{/if}
							</span>
							<span class="media-dialog__result-time">
								{#if attachingId === video.videoId}<LoadingMark />{/if}
							</span>
						</button>
					</li>
				{/each}
			</ul>
		{/if}
		<div aria-live="polite">
			{#if error}
				<p class="media-dialog__error">{error}</p>
			{:else if youtubeResults.length > 0}
				<p class="sr-only">
					{youtubeResults.length === 1
						? '1 match on YouTube.'
						: `${youtubeResults.length} matches on YouTube.`}
				</p>
			{:else if youtubeSearched}
				<p class="media-dialog__meta">No matches on YouTube.</p>
			{/if}
		</div>
		<!-- Without a configured key, or after a failed lookup, search on YouTube
				 remains available without spending this build's API quota. -->
		{#if fallbackSearchTerm && (!youtubeSearchAvailable || error || (youtubeSearched && youtubeResults.length === 0))}
			<p class="media-dialog__meta">
				No link? <a
					href={`https://www.youtube.com/results?search_query=${encodeURIComponent(fallbackSearchTerm)}`}
					target="_blank"
					rel="noopener noreferrer"
				>
					Search YouTube
				</a>
			</p>
		{/if}
	</section>

	{#if media.appleMusicAvailable}
		<section>
			<!--
						One field again, and the sign-in is deliberately *not* here: Apple's
						catalogue answers to this build's own developer token, so a user can
						find their song before being asked for an account. Only the press on
						a result spends one.
					-->
			<form
				class="media-dialog__url"
				onsubmit={(event) => {
					event.preventDefault();
					void runSongSearch();
				}}
			>
				<img class="media-dialog__source-icon" src={appleMusicIcon} alt="" />
				<input
					bind:value={queries.apple}
					type="search"
					placeholder="Search Apple Music, or paste a link"
					aria-label="Apple Music search"
					autocomplete="off"
					spellcheck="false"
				/>
				<!-- The label stays put and a loading mark joins it, rather than the
						     word swapping to `Searching…`: a control whose text changes
						     under the press reflows the row it is in, and this one sits
						     beside a field the user may still be typing into. -->
				<button
					type="submit"
					class="button media-dialog__search"
					disabled={media.busy || songSearching || queries.apple.trim() === ''}
					aria-busy={songSearching}
				>
					{#if songSearching}
						<LoadingMark />
					{/if}
					Search
				</button>
			</form>

			{@render catalogueResults(
				songResults.map((song) => ({
					...song,
					id: song.songId,
					pick: () => void useSong(song)
				})),
				songError,
				songSearched && queries.apple.trim() !== '',
				'Apple Music'
			)}
			<!-- Two facts, and no third about the speed control: this source keeps
					     it, so there is nothing to warn about, for the same reason the file
					     row says nothing about rates either. -->
			<!-- Not "Signs in with Apple", which is the name of a different Apple
					     technology with its own branding rules. MusicKit's `authorize()`
					     is an Apple Music authorization and nothing to do with it. -->
			<p class="media-dialog__meta">Needs an Apple Music subscription · Sign-in required</p>
		</section>
	{/if}

	{#if media.spotifyAvailable}
		<section>
			<!--
						One field for two gestures. Typing a title searches; pasting a link
						attaches. They are the same aim at the same box, and splitting them
						into two controls would put a second row in a section that has room
						for one, and make the user classify their own input before they
						could start.
					-->
			<form
				class="media-dialog__url"
				onsubmit={(event) => {
					event.preventDefault();
					void runSearch();
				}}
			>
				<input
					bind:value={queries.spotify}
					type="search"
					placeholder="Search Spotify, or paste a link"
					aria-label="Spotify search"
					autocomplete="off"
					spellcheck="false"
				/>
				<button
					type="submit"
					class="button media-dialog__search"
					disabled={media.busy || searching || queries.spotify.trim() === ''}
					aria-busy={searching}
				>
					{#if searching}
						<LoadingMark />
					{/if}
					Search
				</button>
			</form>

			{@render catalogueResults(
				results.map((track) => ({
					...track,
					id: track.trackId,
					pick: () => void useResult(track)
				})),
				trackError,
				searched && queries.spotify.trim() !== '',
				'Spotify'
			)}
			<!-- The three facts a press here actually costs. The rate one is not
					     a caveat buried in a sentence: Spotify exposes no playback-rate
					     control at any layer, so the transport's speed menu collapses to
					     1× for as long as a track is attached, and that is worth knowing
					     before the press rather than after it. -->
			<p class="media-dialog__meta">
				Needs Spotify Premium · Signs in with Spotify · No speed control
			</p>
		</section>
	{/if}

	<section>
		<div class="media-dialog__url">
			<FileAudioIcon
				class="media-dialog__source-icon"
				aria-hidden="true"
				size={20}
				weight="regular"
			/>
			<button type="button" class="button" onclick={() => void chooseFile()} disabled={media.busy}>
				Choose a file…
			</button>
		</div>
		<p class="media-dialog__meta">Plays from your disk · Nothing is uploaded</p>
	</section>
</div>

<style>
	.media-dialog__body {
		padding: var(--space-3) var(--space-5) var(--space-5);
	}

	/* Each source gets breathing room on the existing dialog surface. */
	.media-dialog__body section + section {
		margin-top: var(--space-5);
	}

	.media-dialog__attached-row {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	.media-dialog__cover {
		width: var(--control-height-lg);
		aspect-ratio: 1;
		flex: none;
		border-radius: var(--radius-control);
		object-fit: cover;
	}

	.media-dialog__identity {
		display: flex;
		flex: 1;
		min-width: 0;
		flex-direction: column;
		font-size: var(--font-size-sm);
	}

	.media-dialog__identity strong,
	.media-dialog__identity span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.media-dialog__identity span {
		color: var(--color-text-muted);
	}

	.media-dialog__url :global(.media-dialog__source-icon) {
		flex: none;
		width: 20px;
		height: 20px;
		color: var(--color-text-muted);
	}

	.media-dialog__source-link {
		display: inline-flex;
		flex: none;
		width: var(--control-height-md);
		height: var(--control-height-md);
		align-items: center;
		justify-content: center;
	}

	.media-dialog__meta {
		margin: var(--space-2) 0 0 0;
		color: var(--color-text-muted);
		font-size: var(--font-size-xs);
		line-height: var(--line-height-body);
	}

	.media-dialog__url {
		display: flex;
		gap: var(--space-2);
		align-items: center;
	}

	.media-dialog__url input {
		flex: 1 1 auto;
		min-width: 0;
	}

	.media-dialog__error {
		margin: var(--space-1) 0 0 0;
		color: var(--color-danger);
		font-size: var(--font-size-xs);
		line-height: var(--line-height-body);
	}

	/* Results share the quiet menu-row treatment, with space between targets. */
	.media-dialog__results {
		display: grid;
		gap: var(--space-1);
		margin: var(--space-3) 0 0 0;
		padding: 0;
		list-style: none;
	}

	.media-dialog__result {
		display: flex;
		width: 100%;
		min-height: var(--control-height-lg);
		padding: var(--space-2-5) var(--space-2);
		border-radius: var(--radius-control);
		gap: var(--space-3);
		align-items: baseline;
		justify-content: space-between;
		border: 0;
		background: none;
		color: var(--color-text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}

	.media-dialog__result:hover:not(:disabled),
	.media-dialog__result:focus-visible {
		background: var(--color-control-hover);
	}

	.media-dialog__result:disabled {
		color: var(--color-text-disabled);
		cursor: default;
	}

	.media-dialog__result-name {
		min-width: 0;
		font-size: var(--font-size-sm);
	}

	.media-dialog__result-main {
		display: flex;
		min-width: 0;
		flex-direction: column;
		overflow-wrap: anywhere;
	}

	.media-dialog__result-channel {
		color: var(--color-text-muted);
		font-size: var(--font-size-xs);
	}

	/*
	 * The duration's slot is also the row's wait, so it holds its own width: a
	 * loading mark replacing `3:43` must not reflow the name beside it.
	 */
	.media-dialog__result-time {
		display: inline-flex;
		flex: none;
		min-width: 3ch;
		align-items: center;
		justify-content: flex-end;
		color: var(--color-text-muted);
		font-size: var(--font-size-xs);
		font-variant-numeric: tabular-nums;
	}

	.media-dialog__search {
		display: inline-flex;
		gap: var(--space-1-5);
		align-items: center;
	}
</style>
