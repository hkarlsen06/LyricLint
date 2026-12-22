<script lang="ts">
	import { currentSystem, shortcutsFor } from '#lib/docs/shortcuts.js';
	import Keys from '#lib/ui/docs/Keys.svelte';

	const system = currentSystem();
	const platform = system === 'mac' ? 'mac' : 'other';
	const sections = shortcutsFor(system);
</script>

<!-- The list is longer than most windows, so it takes the keyboard as it
     arrives: the arrow keys and Page Down scroll it without a Tab first. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="shortcuts-list"
	role="region"
	aria-labelledby="shortcuts-dialog-title"
	tabindex="0"
	{@attach (node) => node.focus({ preventScroll: true })}
>
	{#each sections as section (section.id)}
		<section aria-labelledby="shortcuts-{section.id}">
			<h3 id="shortcuts-{section.id}">{section.title}</h3>
			<dl>
				{#each section.shortcuts as shortcut (shortcut.action + (shortcut.context ?? ''))}
					<div class="shortcuts-list__row">
						<dt>
							{shortcut.action}
							{#if shortcut.context}<span class="shortcuts-list__context">
									{shortcut.context}
								</span>{/if}
						</dt>
						<dd>
							{#each shortcut.combos as combo, index (combo)}
								{#if index > 0}<span class="sr-only">or</span>{/if}
								<Keys {combo} {platform} />
							{/each}
						</dd>
					</div>
				{/each}
			</dl>
		</section>
	{/each}
</div>

<style>
	.shortcuts-list {
		display: grid;
		padding: var(--space-2) var(--space-5) var(--space-5);
		overflow-y: auto;
		gap: var(--space-5);
		overscroll-behavior: contain;
	}

	.shortcuts-list:focus-visible {
		outline-offset: calc(-1 * var(--focus-ring-width));
	}

	.shortcuts-list h3 {
		margin: 0 0 var(--space-1);
		font-size: var(--font-size-md);
		font-weight: var(--font-weight-semibold);
	}

	.shortcuts-list dl {
		margin: 0;
	}

	.shortcuts-list__row {
		display: grid;
		padding-block: var(--space-1-5);
		grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
		gap: var(--space-4);
		align-items: baseline;
		font-size: var(--font-size-sm);
	}

	.shortcuts-list dd {
		display: flex;
		margin: 0;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-3);
		justify-content: flex-end;
	}

	.shortcuts-list__context {
		display: block;
		color: var(--color-text-muted);
	}

	/* The keys go under what they do, so neither is squeezed to a few letters. */
	@media (max-width: 40rem) {
		.shortcuts-list__row {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--space-1);
		}
		.shortcuts-list dd {
			justify-content: flex-start;
		}
	}
</style>
