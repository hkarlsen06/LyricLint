<script lang="ts">
	import { dismissOnOutside } from '#lib/interaction/dismiss.js';
	import { tick } from 'svelte';
	import { normalizeGeniusUrl } from '#lib/core/genius-url.js';
	import youtubeIcon from '#lib/assets/youtube-icon.svg';
	import type { WorkbenchController } from '../state/workbench.svelte.js';
	import type { TimedLyricsFormat } from '#lib/core/timed-lyrics.js';
	import { DEFAULT_DRAFT_TITLE } from '#lib/persistence/draft-repository.js';
	import { copyText } from '../clipboard.js';
	import ArtworkActions from '../media/ArtworkActions.svelte';
	import SongFacts from '../media/SongFacts.svelte';
	import { pendingMediaActionLabel } from '../media/pending-media-label.js';
	import { youtubeSearchTerm } from '../state/media-youtube.js';
	import PassageLanguages from './PassageLanguages.svelte';
	import ConversionDetails from './ConversionDetails.svelte';
	import FormatDetails from './FormatDetails.svelte';
	import SectionOutline from './SectionOutline.svelte';
	import UnclearLyrics from './UnclearLyrics.svelte';
	import { Select } from '../primitives/select/index.js';
	import ClipboardReview from './ClipboardReview.svelte';

	const timedLyricsFormats = [
		{ value: 'lrc', label: 'LRC' },
		{ value: 'srt', label: 'SRT' },
		{ value: 'vtt', label: 'VTT' }
	] satisfies readonly { value: TimedLyricsFormat; label: string }[];

	let { controller, active = true }: { controller: WorkbenchController; active?: boolean } =
		$props();
	let panel = $state<HTMLElement>();
	let timedLyricsFormat = $state<TimedLyricsFormat>('lrc');

	// One deletion is ever pending here, so arming one puts the other away.
	let confirming = $state<'timings' | 'lyrics'>();
	let confirmTrigger = $state<HTMLButtonElement>();
	function cancelConfirm() {
		confirming = undefined;
		confirmTrigger?.focus();
	}

	/** Focus the Sections heading, or the tab's first one when no list draws. */
	function focusSections() {
		(
			panel?.querySelector<HTMLElement>('#section-outline-title') ??
			panel?.querySelector<HTMLElement>('#song-details-title')
		)?.focus();
	}
	// Back from a section's options lands on the row that opened them, or on the
	// list when that section is gone.
	async function closeSectionDetails() {
		const id = controller.requestedSection?.id;
		controller.dismissSectionDetails();
		await tick();
		const row =
			id &&
			panel?.querySelector<HTMLElement>(`.section-outline [data-section-id="${CSS.escape(id)}"]`);
		if (row) row.focus();
		else focusSections();
	}
	// Review and Linking send the writer here to tag, past the song's details.
	$effect(() => {
		if (!active || !controller.sectionsRequested) return;
		controller.sectionsShown();
		void tick().then(focusSections);
	});

	let lastTiming: WorkbenchController['currentLineTiming'];
	const timing = $derived.by(() => {
		if (active) lastTiming = controller.currentLineTiming;
		return lastTiming;
	});
	let exactTime = $state<number>();
	let timeBasis: { draftId: string; timing: WorkbenchController['currentLineTiming'] } | undefined;
	$effect(() => {
		const draftId = controller.draftId;
		const current = timing;
		const previous = timeBasis?.timing;
		if (
			timeBasis?.draftId === draftId &&
			previous?.line === current?.line &&
			previous?.text === current?.text &&
			previous?.time === current?.time
		)
			return;
		timeBasis = { draftId, timing: current };
		exactTime = current?.time === undefined ? undefined : Math.round(current.time * 100) / 100;
	});
	const timedLines = $derived(
		`${controller.lineAnchorCount} timed ${controller.lineAnchorCount === 1 ? 'line' : 'lines'}`
	);
	// The times need something to be times in: a source, or times already kept.
	const timeable = $derived(
		controller.lineAnchorCount > 0 ||
			!!controller.media?.player.attached ||
			!!controller.media?.pendingName ||
			!!controller.media?.videoId
	);

	const geniusPage = $derived(normalizeGeniusUrl(controller.geniusUrl));
	let geniusEditing = $state(false);
	let geniusField = $state('');
	let geniusError = $state('');
	let geniusToggle = $state<HTMLButtonElement>();
	// An unsaved link and an armed deletion belong to the draft they began on.
	$effect(() => {
		void controller.draftId;
		geniusEditing = false;
		confirming = undefined;
	});
	function toggleGeniusEditor() {
		geniusEditing = !geniusEditing;
		geniusField = controller.geniusUrl ?? '';
		geniusError = '';
	}
	function saveGeniusPage(event: SubmitEvent) {
		event.preventDefault();
		if (geniusField.trim() && !normalizeGeniusUrl(geniusField)) {
			geniusError = 'Enter a Genius page link, such as https://genius.com/Artist-song-lyrics.';
			return;
		}
		if (!controller.setGeniusUrl(geniusField)) return;
		geniusEditing = false;
		geniusToggle?.focus();
	}
	function focusField(field: HTMLInputElement) {
		field.focus();
	}

	const artwork = $derived(controller.media?.player.artwork);
	/**
	 * Clearing and exporting are offered only where there is something to clear
	 * or write out.
	 */
	const hasContent = $derived(
		controller.snapshot.text.trim().length > 0 ||
			(controller.snapshot.conversion?.model.sections.length ?? 0) > 0
	);
	const searchName = $derived.by(() => {
		const title = controller.title.trim();
		return title === DEFAULT_DRAFT_TITLE ? undefined : youtubeSearchTerm(title);
	});
	/**
	 * The watch page for an attached video, which the workbench already knows.
	 *
	 * `videoId` is the draft's video rather than the player's, so this answers
	 * before a pending video has been through the session's opt-in: the link is a
	 * fact about the draft, and copying it contacts nobody.
	 */
	const videoUrl = $derived(
		controller.media?.videoId === undefined
			? undefined
			: `https://www.youtube.com/watch?v=${controller.media.videoId}`
	);

	async function copyVideoUrl(url: string): Promise<void> {
		try {
			await copyText(url);
			controller.feedback.announce('YouTube link copied.');
		} catch {
			controller.feedback.announce('The link could not be copied.');
		}
	}
</script>

<!-- A deletion that arms in its own slot: the trigger becomes the confirmation,
     Cancel arrives beside it, and the consequence is stated underneath. -->
{#snippet deletion(
	kind: 'timings' | 'lyrics',
	label: string,
	confirmLabel: string,
	consequence: string,
	carryOut: () => boolean | void
)}
	{@const pending = confirming === kind}
	<div
		class="song-deletion"
		{@attach dismissOnOutside(() => {
			if (confirming === kind) confirming = undefined;
		})}
	>
		<div class="tool-actions tool-actions--flush">
			<button
				type="button"
				class="button {pending ? 'button--danger' : 'button--quiet danger-text'}"
				onclick={(event) => {
					confirmTrigger = event.currentTarget;
					if (!pending) confirming = kind;
					else if (carryOut() !== false) confirming = undefined;
				}}
			>
				{pending ? confirmLabel : label}
			</button>
			{#if pending}
				<button type="button" class="button button--quiet" onclick={cancelConfirm}>Cancel</button>
			{/if}
		</div>
		<p aria-live="polite">{pending ? consequence : ''}</p>
	</div>
{/snippet}

{#snippet exportRow(name: string, description: string)}
	<div>
		<strong>{name}</strong>
		<span>{description}</span>
	</div>
{/snippet}

<!--
	Everything about this song that is not the lyrics themselves, in the order it
	is asked for: what the song is, what is still to be heard in it, how it is
	built, when its lines are sung, and the files it turns into. Each section answers one of those and draws only
	while it has an answer. The document's language and the language of a
	selection are set where the lyrics are, so Song offers neither.
-->
<svelte:window
	onkeydown={(event) => {
		if (event.key === 'Escape' && confirming) {
			event.preventDefault();
			cancelConfirm();
		}
	}}
/>
<div class="panel-content panel-sections song-panel" bind:this={panel}>
	<ClipboardReview {controller} />
	{#if controller.snapshot.conversionRecovery || controller.snapshot.originalRecovery}
		<section>
			<h2>Recover retained details</h2>
			<p>
				{(controller.snapshot.conversionRecovery ?? controller.snapshot.originalRecovery)?.reason}
			</p>
			<p>
				Your latest lyrics are preserved. Format conversion waits until their retained details can
				be restored.
			</p>
			{#if (controller.snapshot.conversionRecovery ?? controller.snapshot.originalRecovery)?.sourceDraftId && !(controller.snapshot.conversionRecovery ?? controller.snapshot.originalRecovery)?.localSourceDraftId}
				<p>
					The original data is unavailable in this workspace. A standalone Scribe carries its
					reference, not its original bytes.
				</p>
			{/if}
			<div class="tool-actions box-outset--start">
				<button type="button" class="button" onclick={() => controller.exportScribe()}>
					Export recovery Scribe
				</button>
				{#if (controller.snapshot.conversionRecovery ?? controller.snapshot.originalRecovery)?.localSourceDraftId}
					<button type="button" class="button" onclick={() => controller.exportOriginalRecovery()}>
						Export original data
					</button>
				{/if}
			</div>
		</section>
	{/if}
	{#if controller.requestedSection}
		{#key controller.draftId}
			<ConversionDetails {controller} onclose={closeSectionDetails} />
		{/key}
	{:else}
		<section class="song-details">
			<h2 id="song-details-title" tabindex="-1">Song details</h2>
			<!-- Facts to copy and links to follow, for the song page being filled in
			     elsewhere. Artist and title are not repeated: the toolbar and the
			     cover band both say them. -->
			<SongFacts details={controller.media?.player.songDetails} feedback={controller.feedback}>
				{#if videoUrl || searchName}
					<div>
						<dt>Video</dt>
						<dd>
							{#if videoUrl}
								<button type="button" class="song-link" onclick={() => copyVideoUrl(videoUrl)}>
									Copy YouTube link
								</button>
							{:else if searchName}
								<a
									class="song-link"
									href={`https://www.youtube.com/results?search_query=${encodeURIComponent(searchName)}`}
									target="_blank"
									rel="noopener noreferrer"
								>
									<img src={youtubeIcon} width="20" height="15" alt="" />Search YouTube
								</a>
							{/if}
						</dd>
					</div>
				{/if}
				<div>
					<dt>Genius page</dt>
					<dd class="song-details__genius">
						{#if geniusPage}
							<!-- eslint-disable svelte/no-navigation-without-resolve -- normalizeGeniusUrl validates this external page link. -->
							<a class="song-link" href={geniusPage} target="_blank" rel="noopener noreferrer">
								Open Genius page
							</a>
							<!-- eslint-enable svelte/no-navigation-without-resolve -->
						{/if}
						<button
							bind:this={geniusToggle}
							type="button"
							class="song-link"
							aria-expanded={geniusEditing}
							aria-label={geniusEditing
								? 'Cancel Genius page link'
								: geniusPage
									? 'Change Genius page link'
									: 'Add link to Genius page'}
							onclick={toggleGeniusEditor}
						>
							{geniusEditing ? 'Cancel' : geniusPage ? 'Change' : 'Add link'}
						</button>
					</dd>
				</div>
			</SongFacts>
			{#if geniusEditing}
				<form class="genius-page-form box-outset" novalidate onsubmit={saveGeniusPage}>
					<label class="sr-only" for="genius-page-url">Genius page link</label>
					<input
						id="genius-page-url"
						type="url"
						placeholder="https://genius.com/…"
						bind:value={geniusField}
						aria-invalid={geniusError ? 'true' : undefined}
						aria-describedby="genius-page-error"
						oninput={() => (geniusError = '')}
						onkeydown={(event) => {
							if (event.key !== 'Escape') return;
							event.preventDefault();
							event.stopPropagation();
							geniusEditing = false;
							geniusToggle?.focus();
						}}
						{@attach focusField}
					/>
					<button type="submit" class="button">Save</button>
					<p id="genius-page-error" class="danger-text box-label" role="status">{geniusError}</p>
				</form>
			{/if}
			{#if controller.media?.pendingName || artwork}
				<div class="tool-actions box-outset--start song-details__actions">
					{#if controller.media?.pendingName}
						<button
							type="button"
							class="button"
							disabled={controller.media.busy}
							onclick={() => void controller.media?.reconnect()}
						>
							{pendingMediaActionLabel(controller.media.pendingSource)}
						</button>
					{/if}
					{#if artwork}
						<ArtworkActions
							{artwork}
							name={controller.media?.player.name}
							announce={(message) => controller.feedback.announce(message)}
						/>
					{/if}
				</div>
			{/if}
		</section>

		<UnclearLyrics {controller} {active} />

		<SectionOutline {controller} {active} />

		{#if timeable}
			<section>
				<h2>Timing</h2>
				<p>
					{controller.lineAnchorCount > 0
						? `${timedLines}.`
						: 'No timed lines yet. Sync lyrics in the player times them as the song plays.'}
				</p>
				<!-- The editor's time column is out of a screen reader's reach, so this
				     is the one accessible way to time a single line. -->
				<details class="disclosure">
					<summary>Time one line by hand</summary>
					{#if timing}
						<form
							class="line-timing"
							onsubmit={(event) => {
								event.preventDefault();
								if (exactTime !== undefined) controller.setCurrentLineTime(exactTime);
							}}
						>
							<div>
								<h3>Line {timing.line}</h3>
								<p class="line-timing__lyric">{timing.text}</p>
							</div>
							<label for="current-line-time">Time in seconds</label>
							<div class="line-timing__row box-outset">
								<input
									id="current-line-time"
									type="number"
									min="0"
									step="0.01"
									required
									bind:value={exactTime}
									placeholder="Not timed"
								/>
								<button type="submit" class="button" disabled={exactTime === undefined}>
									Set time
								</button>
							</div>
							<div class="tool-actions box-outset--start">
								{#if timing.time !== undefined}
									<button
										type="button"
										class="button"
										disabled={timing.time === 0}
										onclick={() => controller.setCurrentLineTime(Math.max(0, timing.time! - 0.25))}
									>
										Earlier 0.25s
									</button>
									<button
										type="button"
										class="button"
										onclick={() => controller.setCurrentLineTime(timing.time! + 0.25)}
									>
										Later 0.25s
									</button>
								{/if}
								{#if controller.media?.player.attached}
									<button
										type="button"
										class="button"
										onclick={() =>
											controller.setCurrentLineTime(controller.media!.player.liveTime())}
									>
										Use playback time
									</button>
								{/if}
								{#if timing.time !== undefined}
									<button
										type="button"
										class="button button--quiet"
										onclick={() => controller.setCurrentLineTime(undefined)}
									>
										Clear line time
									</button>
								{/if}
							</div>
						</form>
					{:else}
						<p class="line-timing__none">Put the cursor on a lyric line to set its time here.</p>
					{/if}
				</details>
				{#if controller.lineAnchorCount > 0}
					{@render deletion(
						'timings',
						'Delete line timings…',
						'Delete line timings',
						`Deletes ${timedLines}. The lyrics stay as they are.`,
						() => controller.clearLineAnchors()
					)}
				{/if}
			</section>
		{/if}

		{#if hasContent}
			<section>
				<h2>Export</h2>
				<ul class="export-list">
					<li>
						{@render exportRow(
							'Lyrics',
							`Plain text, ${controller.profile === 'musixmatch' ? 'Musixmatch' : 'Genius'} format`
						)}
						<button
							type="button"
							class="button"
							aria-label="Export .txt"
							onclick={() => controller.exportDraft()}
						>
							Export
						</button>
					</li>
					{#if controller.lineAnchorCount > 0}
						<li>
							{@render exportRow('Timed lyrics', 'For a music player')}
							<div class="export-list__timed">
								<Select
									label="Timed lyrics format"
									labelHidden
									compact
									value={timedLyricsFormat}
									options={timedLyricsFormats}
									onchange={(format) => (timedLyricsFormat = format)}
								/>
								<button
									type="button"
									class="button"
									aria-label="Export timings"
									onclick={() => controller.exportTimedLyrics(timedLyricsFormat)}
								>
									Export
								</button>
							</div>
						</li>
					{/if}
					<li>
						{@render exportRow("The whole 'scribe", 'Everything, to reopen in LyricLint')}
						<button
							type="button"
							class="button"
							aria-label="Export Scribe"
							onclick={() => controller.exportScribe()}
						>
							Export
						</button>
					</li>
				</ul>
			</section>
		{/if}

		<PassageLanguages {controller} />
		{#key controller.draftId}<FormatDetails {controller} />{/key}

		{#if hasContent}
			{@render deletion(
				'lyrics',
				'Clear this transcription…',
				'Delete lyrics and details',
				'Deletes the lyrics and everything kept with them: section tags, voices and languages. Files already exported are untouched.',
				() => controller.applyConversionAction({ kind: 'clearDocument' })
			)}
		{/if}
	{/if}
</div>

<style>
	.song-panel {
		display: grid;
		min-width: 0;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-7);
		align-content: start;
	}
	.song-panel > :global(section) {
		min-width: 0;
		margin: 0;
	}
	/* Focus lands on a heading to say where a jump arrived, not to offer it. */
	.song-panel :global(h2[tabindex='-1']:focus) {
		outline: none;
	}
	@media (pointer: coarse) {
		.song-panel :global(summary) {
			min-height: var(--control-height-touch);
			align-content: center;
		}
	}
	.song-panel :global(input:not([type='checkbox'])),
	.song-panel :global(textarea) {
		box-sizing: border-box;
		min-width: 0;
		max-width: 100%;
		border-radius: var(--radius-control);
		font-size: var(--font-size-editor);
	}

	.song-details :global(.metadata-list) {
		align-items: baseline;
	}
	/* A command that is one row's whole value, so it is set as that value: the
	   underline marks what a fact beside it only shows under the pointer. */
	.song-link {
		display: inline-flex;
		padding: 0;
		border: 0;
		gap: var(--space-2);
		align-items: baseline;
		background: none;
		color: var(--color-text);
		font: inherit;
		text-decoration: underline;
		text-decoration-color: var(--color-border-strong);
		text-underline-offset: 0.2em;
		cursor: pointer;
	}
	.song-link:hover {
		text-decoration-color: currentColor;
	}
	.song-link img {
		flex: none;
		align-self: center;
	}
	.song-details__genius {
		gap: var(--space-1) var(--space-4);
	}
	.song-details__actions {
		margin-top: var(--space-4);
	}
	.genius-page-form {
		display: grid;
		margin-top: var(--space-3);
		grid-template-columns: minmax(0, 1fr) auto;
		gap: var(--space-2);
	}
	.genius-page-form p {
		margin: 0;
		grid-column: 1 / -1;
		font-size: var(--font-size-sm);
	}
	.genius-page-form p:empty {
		display: none;
	}
	@media (pointer: coarse) {
		/* A finger's height for the row's command, with the list's own rhythm
		   given back around it. */
		.song-link {
			padding-block: calc((var(--control-height-touch) - 1lh) / 2);
			margin-block: calc(-1 * var(--space-2));
		}
	}

	.line-timing {
		display: grid;
		padding-block: var(--space-2) var(--space-1);
		gap: var(--space-2);
	}
	.line-timing h3 {
		margin: 0;
		font-size: var(--font-size-sm);
	}
	.line-timing__lyric {
		margin: var(--space-0-5) 0 var(--space-1);
		color: var(--color-text-muted);
		font-family: var(--font-lyrics);
		overflow-wrap: anywhere;
	}
	.line-timing__none {
		margin-block: var(--space-2);
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}
	.line-timing__row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: var(--space-2);
	}

	/* One row per file: what it is, and the press that saves it. The presses
	   share the trailing edge, so the column of names reads straight down. */
	.export-list {
		display: grid;
		margin: 0;
		/* The presses end where the fields above them do. */
		margin-inline-end: calc(-1 * var(--box-inset));
		padding: 0;
		gap: var(--space-4);
		list-style: none;
	}
	.export-list li {
		display: flex;
		gap: var(--space-3);
		align-items: center;
		justify-content: space-between;
	}
	.export-list li > div:first-child {
		display: grid;
		min-width: 0;
	}
	.export-list strong {
		font-weight: var(--font-weight-medium);
	}
	.export-list span {
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
		line-height: var(--line-height-body);
	}
	.export-list .button {
		flex: none;
	}
	.export-list__timed {
		display: flex;
		flex: none;
		gap: var(--space-2);
		align-items: center;
	}

	.disclosure + .song-deletion {
		margin-top: var(--space-2);
	}
	.song-deletion > p {
		margin-block: var(--space-2) 0;
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
		line-height: var(--line-height-body);
	}
	.song-deletion > p:empty {
		margin: 0;
	}
</style>
