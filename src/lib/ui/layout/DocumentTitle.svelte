<script lang="ts">
	let { title }: { title?: string } = $props();

	/**
	 * `PUBLIC_DEV_TAB_TITLE` replaces the whole tab title, not a prefix on it, so
	 * dev and deployed tabs can be told apart in the few characters a tab shows.
	 * Gated on the build-time `import.meta.env.DEV` so an `.env.local` cannot
	 * reach production, and read in the component body so a test can stub it per
	 * render.
	 */
	const devTitle = import.meta.env.DEV ? import.meta.env.PUBLIC_DEV_TAB_TITLE?.trim() : undefined;

	const documentTitle = $derived(devTitle || (title ? `${title} · LyricLint` : 'LyricLint'));
</script>

<svelte:head>
	<title>{documentTitle}</title>
</svelte:head>
