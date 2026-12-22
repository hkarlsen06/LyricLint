<script lang="ts">
	import { projectOffset, renderProfile } from '#lib/conversion/index.js';
	import { languageName } from '#lib/languages/options.js';
	import type { WorkbenchController } from '../state/workbench.svelte.js';

	let { controller }: { controller: WorkbenchController } = $props();
	const enabled = $derived(
		!controller.snapshot.conversionRecovery && !controller.snapshot.originalRecovery
	);
	const model = $derived(controller.snapshot.conversion?.model);
	function show(from: number, to: number) {
		const conversion = controller.snapshot.conversion;
		if (!conversion) return;
		const projection = renderProfile(conversion.model, conversion.profile);
		if (!projection.ok) return;
		controller.showConversionPassage({
			from: projectOffset(projection.value, from, 1),
			to: projectOffset(projection.value, to, -1)
		});
	}
</script>

<!-- Only the passages set apart from the document's language. Setting one belongs
     to the selection it applies to, so that control lives with the lyrics. -->
{#if model?.languageRanges.length}
	<section class="passage-languages">
		<h2>Passages in another language</h2>
		<ul>
			{#each model.languageRanges as override (override.id)}
				<li>
					<h3>{languageName(override.language)}</h3>
					<p>{model.content.slice(override.from, override.to)}</p>
					<div class="tool-actions tool-actions--flush">
						<button
							type="button"
							class="button button--quiet"
							onclick={() => show(override.from, override.to)}
						>
							Show passage
						</button>
						<button
							type="button"
							class="button button--quiet"
							disabled={!enabled}
							onclick={() =>
								controller.applyConversionAction({ kind: 'removeDetail', detailId: override.id })}
						>
							Use document language
						</button>
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		gap: var(--space-4);
		list-style: none;
	}
	h3 {
		margin: 0;
		font-size: var(--font-size-sm);
	}
	p {
		overflow: hidden;
		margin: var(--space-1) 0 0;
		color: var(--color-text-muted);
		font-family: var(--font-lyrics);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
