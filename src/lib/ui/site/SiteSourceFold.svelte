<script lang="ts">
	// Two or more citations wrap the meta line, so they fold behind the diagnostic
	// card's own `Sources` disclosure, reusing its classes so the control has one look.
	import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';
	import type { Snippet } from 'svelte';
	import type { SourceReference } from '#lib/core/types.js';
	import SourceCitation from '#lib/diagnostics/SourceCitation.svelte';

	let {
		sources = [],
		text
	}: {
		sources?: readonly SourceReference[];
		/** Optional search-marking snippet, passed through to each citation. */
		text?: Snippet<[string]>;
	} = $props();

	const foldsAway = $derived(sources.length > 1);
	let expanded = $state(false);
</script>

{#if foldsAway}
	<button
		type="button"
		class="button button--quiet diagnostic-meta__disclosure"
		aria-expanded={expanded}
		onclick={() => {
			expanded = !expanded;
		}}
	>
		<!-- The label stays put; the chevron and `aria-expanded` carry the open state. -->
		Sources
		<CaretDownIcon class="diagnostic-meta__chevron" aria-hidden="true" size={11} weight="bold" />
	</button>
	{#if expanded}
		<!-- A plain list, no box and no rules around it, exactly as the card
		     unfolds its own. -->
		<ul class="diagnostic-meta__sources site-meta__sources" aria-label="Sources">
			{#each sources as source (source.id)}
				<li><SourceCitation {source} {text} /></li>
			{/each}
		</ul>
	{/if}
{:else if sources[0]}
	<SourceCitation source={sources[0]} {text} />
{/if}
