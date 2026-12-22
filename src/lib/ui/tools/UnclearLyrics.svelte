<script lang="ts">
	import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
	import { plainUnclearLine, unclearMarker, type UnclearLyric } from '#lib/core/unclear-lyrics.js';
	import { formatTime } from '../state/media-player.svelte.js';
	import type { WorkbenchController } from '../state/workbench.svelte.js';

	let { controller, active = true }: { controller: WorkbenchController; active?: boolean } =
		$props();

	const mac = 'navigator' in globalThis && /Mac|iPhone|iPad|iPod/iu.test(navigator.platform);
	const nextKeys = mac ? '⌃⌥B' : 'Ctrl+Alt+B';
	const markKeys = mac ? '⌃⌥U' : 'Ctrl+Alt+U';

	let lastLyrics: readonly UnclearLyric[] = [];
	// A hidden panel keeps its last list rather than re-reading every keystroke.
	const lyrics = $derived.by(() => {
		if (active) lastLyrics = controller.unclearLyrics;
		return lastLyrics;
	});
	const attached = $derived(!!controller.media?.player.attached);
	const unplaced = $derived(
		attached && controller.profile === 'genius' && lyrics.some((lyric) => lyric.start === undefined)
	);
	const caret = $derived(controller.snapshot.selection.head);

	/** Enough words before the gap to know it by, so the gap itself stays in the row. */
	function lead(lyric: UnclearLyric): string {
		const before = plainUnclearLine(lyric.text.slice(0, lyric.column));
		const characters = [...before];
		if (characters.length <= 24) return before;
		return `…${characters
			.slice(-20)
			.join('')
			.replace(/^\S*\s/u, '')}`;
	}

	function rest(lyric: UnclearLyric): string {
		return plainUnclearLine(lyric.text.slice(lyric.column + unclearMarker.length));
	}

	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(copiedTimer));
	async function copyList() {
		copied = await controller.copyUnclearLyrics();
		clearTimeout(copiedTimer);
		if (copied) copiedTimer = setTimeout(() => (copied = false), 2000);
	}
</script>

<!--
	Every `[?]` still in the lyrics, so the second pass over a song has somewhere
	to start. It is a list of places and never a finding: a correct `[?]` is a
	finished answer until somebody hears more.
-->
{#if lyrics.length > 0}
	<section class="unclear-lyrics" aria-labelledby="unclear-lyrics-title">
		<h2 id="unclear-lyrics-title">Unclear lyrics</h2>
		<p class:unclear-lyrics__keys={!unplaced}>
			<span class="unclear-lyrics__keys">{nextKeys} in the lyrics selects the next [?].</span>
			{#if unplaced}
				Write [?]<span class="unclear-lyrics__keys">{` with ${markKeys}`}</span> while you listen to keep
				its place in the song.
			{/if}
		</p>
		<ol>
			{#each lyrics as lyric (lyric.from)}
				{@const start = lyric.start}
				<li aria-current={caret >= lyric.from && caret <= lyric.to ? 'true' : undefined}>
					<button
						type="button"
						class="unclear-lyrics__line"
						onclick={() =>
							controller.showConversionPassage({ from: lyric.from, to: lyric.to }, 'edit')}
					>
						<span class="unclear-lyrics__number">Line {lyric.line}</span>
						<span class="unclear-lyrics__words">
							{lead(lyric)}<span class="unclear-lyrics__gap">{unclearMarker}</span>{rest(lyric)}
						</span>
					</button>
					{#if controller.unclearCluesOffered}
						<button
							type="button"
							class="button button--quiet unclear-lyrics__clues"
							aria-label={`Clues for line ${lyric.line}`}
							onclick={() => controller.openUnclearClues(lyric)}
						>
							Clues
						</button>
					{/if}
					{#if start !== undefined}
						{#if attached}
							<button
								type="button"
								class="button button--quiet unclear-lyrics__play"
								aria-label={`Play line ${lyric.line} from ${formatTime(start)}`}
								onclick={() => controller.playUnclearLyric(lyric)}
							>
								<PlayIcon size="0.875em" weight="fill" aria-hidden="true" />{formatTime(start)}
							</button>
						{:else}
							<span class="unclear-lyrics__time">{formatTime(start)}</span>
						{/if}
					{/if}
				</li>
			{/each}
		</ol>
		<div class="tool-actions tool-actions--flush">
			<button type="button" class="button button--quiet" onclick={copyList}>
				<span class="unclear-lyrics__copy">
					<span class:is-hidden={copied} aria-hidden={copied}>Copy list</span>
					<span class:is-hidden={!copied} aria-hidden={!copied}>List copied</span>
				</span>
			</button>
		</div>
	</section>
{/if}

<style>
	ol {
		display: grid;
		margin: 0;
		padding: 0;
		gap: var(--space-0-5);
		list-style: none;
	}

	/* The Sections list's row, with the gap's place in the song at its end. */
	li {
		--rail: calc(var(--space-2) + 2 * var(--border-width));

		display: grid;
		min-width: 0;
		margin-inline-start: calc(-1 * var(--rail));
		padding-inline-start: var(--space-2);
		border-inline-start: calc(2 * var(--border-width)) solid transparent;
		grid-template-columns: minmax(0, 1fr) auto auto;
		gap: var(--space-1);
		align-items: center;
	}

	/* The gap the caret is on: a rail and heavier ink, never color alone. */
	li[aria-current] {
		border-inline-start-color: var(--color-accent);
	}

	li[aria-current] .unclear-lyrics__words {
		color: var(--color-text);
		font-weight: var(--font-weight-medium);
	}

	.unclear-lyrics__line {
		display: grid;
		min-width: 0;
		min-height: var(--control-height-lg);
		margin-inline-start: calc(-1 * var(--space-2));
		padding: var(--space-1) var(--space-2);
		border: 0;
		border-radius: var(--radius-control);
		grid-template-columns: 5.5rem minmax(0, 1fr);
		column-gap: var(--space-0-5);
		align-items: baseline;
		align-content: center;
		background: transparent;
		color: inherit;
		text-align: start;
	}

	.unclear-lyrics__line:hover {
		background: var(--color-fill-subtle);
	}

	.unclear-lyrics__number {
		font-size: var(--font-size-sm);
		font-weight: var(--font-weight-semibold);
		font-variant-numeric: tabular-nums;
	}

	.unclear-lyrics__words {
		overflow: hidden;
		color: var(--color-text-muted);
		font-family: var(--font-lyrics);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.unclear-lyrics__gap {
		color: var(--color-text);
		font-weight: var(--font-weight-semibold);
	}

	.unclear-lyrics__clues,
	.unclear-lyrics__play,
	.unclear-lyrics__time {
		font-size: var(--font-size-sm);
		font-variant-numeric: tabular-nums;
	}

	.unclear-lyrics__time {
		color: var(--color-text-muted);
	}

	.unclear-lyrics__copy {
		display: inline-grid;
		text-align: start;
	}

	.unclear-lyrics__copy > span {
		grid-area: 1 / 1;
	}

	.is-hidden {
		visibility: hidden;
	}

	section > .tool-actions {
		margin-top: var(--space-2);
	}

	@media (pointer: coarse) {
		ol {
			gap: var(--space-2);
		}

		.unclear-lyrics__line,
		.unclear-lyrics__clues,
		.unclear-lyrics__play {
			min-height: var(--control-height-touch);
		}

		.unclear-lyrics__words {
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			line-clamp: 2;
			white-space: normal;
		}

		/* A phone has no chord to press. */
		.unclear-lyrics__keys {
			display: none;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.unclear-lyrics__line,
		li {
			transition:
				background-color var(--duration-fast) var(--ease-out-quart),
				border-color var(--duration-fast) var(--ease-out-quart);
		}
	}
</style>
