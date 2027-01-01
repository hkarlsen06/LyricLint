<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import { referenceHref, referenceSearchState } from './reference-search.svelte.js';

	let {
		detailOpen,
		home = `${resolve('/(site)/guidelines')}/`,
		title = 'Transcription guide',
		lede = 'Practical answers for writing lyrics on Genius. Start with the part you are working on.',
		list,
		children
	}: {
		detailOpen: boolean;
		/** The directory an article's return link leads to. */
		home?: string;
		/** The directory's headline and lede, for a guide other than Genius. */
		title?: string;
		lede?: string;
		list: Snippet;
		children: Snippet;
	} = $props();
	const filters = $derived(referenceSearchState());
	const hasSearch = $derived(
		!!filters.query.trim() || filters.scope !== 'all' || !!filters.topic || filters.browseAll
	);
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (The directory landmark is a programmatic skip-link target, never a tab stop.) -->
<div
	class="guide-layout"
	class:guide-layout--article={detailOpen}
	role={detailOpen ? undefined : 'main'}
	id={detailOpen ? undefined : 'main'}
	tabindex={detailOpen ? undefined : -1}
>
	{#if !detailOpen}
		<header class="guide-heading">
			<h1>{title}</h1>
			<p class="site-lede">{lede}</p>
		</header>
	{/if}
	<aside class="guide-sidebar" aria-label="Find transcription advice">
		{@render list()}
	</aside>
	<div class="guide-reader site-split__detail">
		{#if detailOpen}
			<nav class="guide-return" aria-label="Guide navigation">
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- Keeps the existing search on the resolved directory route. -->
				<a class="button button--quiet" href={referenceHref(home)}>
					<ArrowLeftIcon size={16} aria-hidden="true" />
					{hasSearch ? 'Back to results' : 'All topics'}
				</a>
			</nav>
		{/if}
		{@render children()}
	</div>
</div>

<style>
	.guide-layout {
		display: grid;
		grid-template-columns: minmax(16rem, 21rem) minmax(0, 1fr);
		gap: var(--space-8);
		width: 100%;
		max-width: var(--measure-split);
		margin-inline: auto;
		padding: var(--space-7) var(--space-5) var(--space-8);
		align-items: start;
	}
	.guide-layout:not(.guide-layout--article) {
		grid-template-rows: auto 1fr;
		row-gap: var(--space-6);
	}
	.guide-heading {
		grid-column: 2;
	}
	.guide-layout:not(.guide-layout--article) .guide-sidebar {
		grid-column: 1;
		grid-row: 1 / span 2;
	}
	/* The directory's headline keeps the old welcome column's display cut: a step
	   past the article titles, bold and tightly tracked, over a muted lede. */
	.guide-heading h1 {
		font-size: clamp(calc(var(--font-size-xl) * 1.75), 3.5vw, calc(var(--font-size-xl) * 2.5));
		font-weight: var(--font-weight-bold);
		line-height: var(--line-height-tight);
		letter-spacing: -0.035em;
		margin: 0 0 var(--space-4);
	}
	.guide-heading p {
		margin: 0;
		max-width: var(--measure-prose);
	}
	.guide-sidebar {
		position: sticky;
		top: calc(var(--header-height) + var(--space-7));
		max-height: calc(100dvh - var(--header-height) - var(--space-7) - var(--space-5));
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-gutter: stable;
		/* The scroll port clips, so it reaches into the gutter for the fields and
		   tiles that stand out from the text column. */
		margin-inline-start: calc(-1 * var(--space-2));
		padding-inline: var(--space-2) var(--space-4);
	}
	.guide-reader {
		min-width: 0;
	}
	.guide-return {
		margin-bottom: var(--space-5);
	}
	.guide-return a {
		text-decoration: none;
	}
	@media (max-width: 62rem) {
		.guide-layout {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--space-7);
			padding-top: var(--space-5);
		}
		.guide-layout:not(.guide-layout--article) {
			grid-template-rows: none;
			row-gap: var(--space-7);
		}
		.guide-heading,
		.guide-layout:not(.guide-layout--article) .guide-sidebar {
			grid-column: auto;
			grid-row: auto;
		}
		.guide-sidebar {
			position: static;
			max-height: none;
			overflow: visible;
			margin-inline-start: 0;
			padding: 0;
		}
		.guide-layout--article .guide-sidebar {
			display: none;
		}
	}
</style>
