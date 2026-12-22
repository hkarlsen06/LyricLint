<script lang="ts">
	// Rules: docs/subsystems/diagnostics.md (*Every fix leaves a receipt where it was pressed*).
	import { tick } from 'svelte';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import type { FixReceipt } from '#lib/diagnostics/fix-receipt.js';

	/**
	 * How many controls the row of lines holds before it folds: four lines, or
	 * three and the count of the rest. Review's column fits that in one row.
	 */
	const ROW = 4;

	let {
		receipt,
		compact = false,
		onShowLine,
		onUndo,
		onLeave
	}: {
		receipt: FixReceipt;
		/**
		 * Keep to one row until asked: several lines fold behind their count. A
		 * phone's rows are a finger tall, and its lyrics have none to spare.
		 */
		compact?: boolean;
		/** Jump to a line the fix changed. */
		onShowLine: (line: number) => void;
		onUndo: () => void;
		/**
		 * Take focus when Undo removes the receipt, and its own button with it.
		 * Without it the keyboard would be left on the page.
		 */
		onLeave?: () => void;
	} = $props();

	// Which receipt had its lines unfolded: a new fix starts folded again. Raw,
	// because it is compared by identity and a proxy of it would never match.
	let unfolded = $state.raw<FixReceipt>();
	const shown = $derived.by(() => {
		if (unfolded === receipt || receipt.lines.length <= (compact ? 1 : ROW)) return receipt.lines;
		return compact ? [] : receipt.lines.slice(0, ROW - 1);
	});
	const folded = $derived(receipt.lines.length - shown.length);
	// Several controls take a row of their own; one rides the message's row.
	const ownRow = $derived(shown.length + (folded > 0 ? 1 : 0) > 1);
	let group = $state<HTMLElement>();

	async function unfold(): Promise<void> {
		const first = shown.length;
		unfolded = receipt;
		await tick();
		// The button that was pressed is gone; the first line it revealed is next.
		group?.querySelectorAll<HTMLButtonElement>('.fix-receipt__line')[first]?.focus();
	}

	async function undo(): Promise<void> {
		const held = group?.contains(document.activeElement) ?? false;
		onUndo();
		await tick();
		if (held && !group?.isConnected) onLeave?.();
	}
</script>

<!-- Not a live region: the fix was announced when it was pressed. This is what
     stays on screen afterwards, for as long as the fix is the last thing written. -->
<div
	bind:this={group}
	class="fix-receipt"
	class:fix-receipt--many={ownRow}
	role="group"
	aria-label="Last fix"
>
	<p class="fix-receipt__message">
		<CheckIcon aria-hidden="true" size={14} weight="bold" />
		<span>{receipt.message}</span>
	</p>
	<!-- One changed line, or the count several fold behind, rides the message's
	     row. Several take a row of their own under it, so `Undo` always ends the
	     first. -->
	<div class="fix-receipt__lines">
		{#each shown as line (line)}
			<button
				type="button"
				class="button button--quiet fix-receipt__line"
				aria-label={`Show changed line ${line}`}
				onclick={() => onShowLine(line)}
			>
				Line {line}
			</button>
		{/each}
		{#if folded > 0}
			<button
				type="button"
				class="button button--quiet fix-receipt__more"
				aria-label={shown.length === 0
					? `Show the ${folded} changed lines`
					: `Show ${folded} more changed ${folded === 1 ? 'line' : 'lines'}`}
				onclick={unfold}
			>
				{shown.length === 0 ? `${folded} lines` : `and ${folded} more`}
			</button>
		{/if}
	</div>
	<button type="button" class="button button--quiet fix-receipt__undo" onclick={undo}>Undo</button>
</div>

<style>
	/* One raised strip on the chrome it is docked to, the shape Linking's own
	   receipt has. It names lines; it holds no lyric. */
	.fix-receipt {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-2);
		align-items: center;
		padding: var(--space-1) var(--space-1-5) var(--space-1) var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		box-shadow: var(--shadow-control);
		font-size: var(--font-size-sm);
	}

	.fix-receipt__message {
		display: flex;
		flex: 1 1 auto;
		min-width: 0;
		gap: var(--space-1-5);
		align-items: baseline;
		margin: 0;
		color: var(--color-text);
		overflow-wrap: anywhere;
	}

	.fix-receipt__message :global(svg) {
		flex: none;
		align-self: center;
		color: var(--color-success);
	}

	.fix-receipt__lines {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
	}

	/* A long song's fix can change dozens of lines: the row scrolls inside
	   itself past a few rows, so the receipt never takes the list or the lyrics. */
	.fix-receipt--many > .fix-receipt__lines {
		order: 1;
		flex-basis: 100%;
		max-height: calc(var(--control-height-md) * 3.5);
		margin-inline-start: calc(-1 * var(--space-1-5));
		overflow-y: auto;
	}

	@media (pointer: coarse) {
		.fix-receipt--many > .fix-receipt__lines {
			max-height: calc(var(--control-height-touch) * 2.5);
		}
	}

	/* Line numbers read as links in a sentence, so they give up the button's
	   side padding. Their height is the shared one, and a finger's on touch. */
	.fix-receipt__line,
	.fix-receipt__more {
		padding-inline: var(--space-1-5);
	}

	.fix-receipt__line,
	.fix-receipt__more {
		font-variant-numeric: tabular-nums;
		text-decoration: underline;
		text-underline-offset: var(--space-0-5);
	}

	/* The count that unfolds the rest is a press too, and reads as one. */
	.fix-receipt__more {
		color: var(--color-text-muted);
	}

	.fix-receipt__undo {
		flex: none;
		font-weight: var(--font-weight-semibold);
	}
</style>
