<script lang="ts">
	import type { Severity } from '#lib/core/types.js';
	import SeverityIcon from './SeverityIcon.svelte';

	let {
		severity,
		/**
		 * Whether the word is on screen beside the glyph. The rule reference says
		 * it: there the severity is a fact in a document, read once, by a reader who
		 * may never have opened the workbench. A diagnostic's meta line does not:
		 * eight rows down the panel the word is the same word eight times, and the
		 * glyph and its color were already carrying it. Unlabelled it stays in the
		 * accessible tree, and the tooltip hands it to the pointer.
		 */
		labelled = true
	}: { severity: Severity; labelled?: boolean } = $props();

	const label = $derived(
		severity === 'manual-review'
			? 'Manual review'
			: `${severity.slice(0, 1).toUpperCase()}${severity.slice(1)}`
	);
</script>

<!-- The same tag on both surfaces: what marks a diagnostic in the panel is what
     marks it in the editor's popover, so the two read as one thing seen twice. -->
<span class={`severity severity--${severity}`} title={labelled ? undefined : label}>
	<SeverityIcon {severity} />
	{#if labelled}
		{label}
	{:else}
		<span class="sr-only">{label}</span>
	{/if}
</span>

<style>
	/*
	 * No fill, border or radius, so it does not read as pressable beside the
	 * severity filters. The color is the text color: `--color-danger` and its
	 * siblings are text-grade on both `--color-surface` and `--color-canvas`. Color
	 * is never the only signal, because the glyphs separate at 12px in greyscale.
	 */
	.severity {
		display: inline-flex;
		width: fit-content;
		gap: var(--space-1);
		align-items: center;
		color: var(--color-text-muted);
		font-size: var(--font-size-xs);
		font-weight: var(--font-weight-semibold);
		letter-spacing: 0.01em;
	}

	.severity--error {
		color: var(--color-danger);
	}

	.severity--warning {
		color: var(--color-warning);
	}

	.severity--suggestion {
		color: var(--color-suggestion);
	}

	.severity--manual-review {
		color: var(--color-manual);
	}
</style>
