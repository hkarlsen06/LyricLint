<script lang="ts">
	import { referenceSearchTokens } from './reference-search.svelte.js';
	import SearchHighlight from './SearchHighlight.svelte';

	/**
	 * A string with the reference's live query marked in it: the shared
	 * `SearchHighlight` bound to the search tokens, so call sites on rule and
	 * topic pages never name the token source themselves. Everything about the
	 * marking, its whitespace discipline included, is the base's; the template
	 * here is a single component tag, which Svelte trims cleanly.
	 */
	let { text }: { text: string } = $props();
</script>

<SearchHighlight {text} tokens={referenceSearchTokens()} />
