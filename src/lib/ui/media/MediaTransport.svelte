<script lang="ts">
	import PauseIcon from 'phosphor-svelte/lib/PauseIcon';
	import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
	import SkipBackIcon from 'phosphor-svelte/lib/SkipBackIcon';
	import SkipForwardIcon from 'phosphor-svelte/lib/SkipForwardIcon';
	import type { MediaPlayer } from '../state/media-player.svelte.js';
	import { describeControl } from '../state/control-tooltip.svelte.js';
	import { transportModifier } from '../state/media-shortcuts.js';
	import LoadingMark from '../primitives/LoadingMark.svelte';

	let { player }: { player: MediaPlayer } = $props();

	const fallbackModifier = transportModifier();

	// One keystroke per control, the one a transcriber's hands can actually reach
	// for: the Escape family. Escape toggles, Shift+Escape backs up, Alt+Escape
	// (Option+Escape) goes forward, with one key under the pinky and a modifier under
	// the other fingers or the thumb, none of which can write into the document.
	// The physical J K L triad, `F7`–`F9`, and the universal `Ctrl-Alt` fallback
	// stay in `aria-keyshortcuts`, because a control that named every way to press
	// it would be a legend rather than a name.
	const shiftEscape = fallbackModifier === 'Control' ? '⇧Esc' : 'Shift+Esc';
	const altEscape = fallbackModifier === 'Control' ? '⌥Esc' : 'Alt+Esc';
</script>

<!--
	No printed captions under the glyphs: the shared tooltip names the shortcut, and
	a device that cannot open it has no modifier keys either.
-->
<button
	type="button"
	class="button button--quiet media-strip__transport-button"
	onclick={() => player.transport('back')}
	aria-label={player.backLabel}
	aria-keyshortcuts={`Shift+Escape F7 ${fallbackModifier}+J Control+Alt+J`}
	{@attach describeControl(() => ({ label: player.backLabel, shortcut: shiftEscape }))}
>
	<SkipBackIcon aria-hidden="true" size={14} weight="bold" />
</button>

<button
	type="button"
	class="button media-strip__transport-button"
	onclick={() => player.transport('toggle')}
	aria-label={player.playing ? 'Pause' : 'Play'}
	aria-busy={player.starting}
	aria-keyshortcuts={`Escape F8 Space ${fallbackModifier}+K Control+Alt+K`}
	{@attach describeControl(() => ({
		label: player.playing ? 'Pause' : 'Play',
		shortcut: 'Esc'
	}))}
>
	<!--
		A press the source cannot act on yet takes the glyph's own slot rather than
		adding anything beside it, so nothing in the row moves while a track loads.

		The label stays `Pause`, because that is still what the press does: it
		calls the pending start off. `aria-busy` is what says the wait is on; a
		label reading `Loading` would name the state and lose the action.
	-->
	{#if player.starting}
		<LoadingMark />
	{:else}
		{#if player.playing}
			<PauseIcon aria-hidden="true" size={14} weight="fill" />
		{:else}
			<PlayIcon aria-hidden="true" size={14} weight="fill" />
		{/if}
	{/if}
</button>

<button
	type="button"
	class="button button--quiet media-strip__transport-button"
	onclick={() => player.transport('forward')}
	aria-label={player.forwardLabel}
	aria-keyshortcuts={`Alt+Escape F9 ${fallbackModifier}+L Control+Alt+L`}
	{@attach describeControl(() => ({ label: player.forwardLabel, shortcut: altEscape }))}
>
	<SkipForwardIcon aria-hidden="true" size={14} weight="bold" />
</button>

<style>
	/*
		The strip row is `--control-height-lg` and its other controls are
		`--control-height-md` plus padding, so anything under a glyph must fit one
		`md` control (`MediaStrip.svelte.test.ts` measures it). `MediaStrip.svelte`'s
		coarse-pointer block raises these to the touch floor.
	*/
	.media-strip__transport-button {
		display: inline-flex;
		min-height: var(--control-height-md);
		min-width: var(--control-height-md);
		flex: none;
		padding: 0 var(--space-2);
		align-items: center;
		justify-content: center;
		color: var(--color-text);
	}

	.media-strip__transport-button :global(svg) {
		flex: none;
	}

	/* `:root .button` in responsive-shared.css steps every button up to `lg` at
	   this width. Scoped, the height above would outrank it, so the step is
	   restated here to keep it. */
	@media (max-width: 46rem) {
		.media-strip__transport-button {
			min-height: var(--control-height-lg);
		}
	}
</style>
