<script lang="ts">
	import { projectOffset, renderProfile } from '#lib/conversion/index.js';
	import type { WorkbenchController } from '../state/workbench.svelte.js';
	import ConversionFacts from './ConversionFacts.svelte';

	let { controller }: { controller: WorkbenchController } = $props();
	const conversion = $derived(controller.snapshot.conversion);
	const enabled = $derived(
		!controller.snapshot.conversionRecovery && !controller.snapshot.originalRecovery
	);
	const model = $derived(enabled ? conversion?.model : undefined);
	const projection = $derived(
		conversion ? renderProfile(conversion.model, conversion.profile) : undefined
	);
	const targetProfile = $derived(controller.profile === 'genius' ? 'musixmatch' : 'genius');
	const selection = $derived({
		from: Math.min(controller.snapshot.selection.anchor, controller.snapshot.selection.head),
		to: Math.max(controller.snapshot.selection.anchor, controller.snapshot.selection.head)
	});
	const selectedText = $derived(controller.snapshot.text.slice(selection.from, selection.to));
	const selectionScope = $derived(
		JSON.stringify([controller.profile, selection.from, selection.to, selectedText])
	);
	let annotationId = $state('');
	let targetText = $state('');
	$effect(() => {
		void selectionScope;
		targetText = selectedText;
	});
	const hasWording = $derived(!!model && (model.wrappers.length > 0 || model.forms.length > 0));
	const hasDecisions = $derived(!!model && model.decisions.length > 0);
	/** Wording for the other format means nothing to someone who never uses it. */
	const showsPassageTools = $derived(
		!!model && controller.showsFormatTools && selection.from < selection.to
	);
	function show(from: number, to = from) {
		if (!projection?.ok) return;
		controller.showConversionPassage({
			from: projectOffset(projection.value, from, 1),
			to: projectOffset(projection.value, to, -1)
		});
	}
</script>

<!--
	What the 'scribe keeps so it can be written out in the other format too. Most
	drafts carry none of it, and then none of this draws.
-->
{#if model && (hasWording || hasDecisions || showsPassageTools)}
	<section class="format-details">
		<h2>Format differences</h2>
		{#if hasWording}
			<details class="disclosure">
				<summary>Annotations and wording</summary>
				{#each model.wrappers as detail (detail.id)}
					<section class="conversion-section">
						<h3>
							{detail.kind === 'annotation'
								? `Genius annotation ${detail.annotationId}`
								: `Genius voice style ${detail.styleSlot}`}
						</h3>
						<p>{model.content.slice(detail.from, detail.to)}</p>
						<div class="tool-actions">
							<button
								type="button"
								class="button button--quiet"
								onclick={() => show(detail.from, detail.to)}
							>
								Show passage
							</button><button
								type="button"
								class="button button--quiet"
								onclick={() =>
									controller.applyConversionAction({ kind: 'removeDetail', detailId: detail.id })}
							>
								Remove detail
							</button>
						</div>
					</section>
				{/each}
				{#each model.forms as form (form.id)}
					<section class="conversion-section">
						<h3>{form.profile === 'genius' ? 'Genius' : 'Musixmatch'} wording</h3>
						<p>{form.text || 'Omitted in this format'}</p>
						<button
							type="button"
							class="button button--quiet"
							onclick={() => show(form.from, form.to)}
						>
							Show passage
						</button><button
							type="button"
							class="button button--quiet"
							onclick={() =>
								controller.applyConversionAction({ kind: 'removeDetail', detailId: form.id })}
						>
							Remove wording choice
						</button>
					</section>
				{/each}
			</details>
		{/if}
		{#if showsPassageTools}
			<details class="disclosure passage-tools">
				<summary>Selected passage</summary>
				<section>
					<h3>Wording and retained annotations</h3>
					{#if controller.profile === 'musixmatch'}<button
							type="button"
							class="button box-outset--start"
							onclick={() => controller.prepareInterpretation('genius')}
						>
							Interpret as Genius formatting
						</button>{/if}
					<p class="conversion-details__lyrics">{selectedText}</p>
					<label class="box-outset">
						<span class="box-label">
							{targetProfile === 'genius' ? 'Genius' : 'Musixmatch'} wording
						</span><textarea bind:value={targetText} rows="2"></textarea>
					</label>
					<p>
						This keeps a wording choice for the selected passage. It does not confirm its meaning or
						compliance with the guidelines.
					</p>
					<div class="tool-actions box-outset--start">
						<button
							type="button"
							class="button"
							onclick={() =>
								controller.applyConversionAction({
									kind: 'setForm',
									profile: targetProfile,
									range: selection,
									text: targetText
								})}
						>
							Save this wording
						</button><button
							type="button"
							class="button button--quiet"
							onclick={() =>
								controller.applyConversionAction({ kind: 'keepForm', range: selection })}
						>
							Keep current wording
						</button>
					</div>
					<label class="box-outset">
						<span class="box-label">Genius annotation ID</span><input
							inputmode="numeric"
							bind:value={annotationId}
						/>
					</label>
					<button
						type="button"
						class="button box-outset--start"
						disabled={!/^\d+$/u.test(annotationId)}
						onclick={() =>
							controller.applyConversionAction({
								kind: 'attachAnnotation',
								range: selection,
								annotationId
							})}
					>
						Attach annotation to selection
					</button>
				</section>
			</details>
		{/if}
		{#if hasDecisions}<ConversionFacts {controller} savedOnly />{/if}
	</section>
{/if}

<style>
	details[open] > :is(section, label, .tool-actions, button, p) {
		margin-block-start: var(--space-3);
	}
	section section > :is(label, .tool-actions, button, p) {
		margin-block-start: var(--space-3);
	}
	section section {
		margin: 0;
		padding-block: var(--space-1);
		overflow-wrap: anywhere;
	}
	h3 {
		margin-block: var(--space-2);
		font-size: var(--font-size-md);
	}
	button {
		min-width: 0;
		overflow-wrap: anywhere;
		white-space: normal;
	}
	label {
		display: grid;
		min-width: 0;
		gap: var(--space-2);
	}
	:is(input, textarea) {
		width: 100%;
		min-width: 0;
		max-width: 100%;
		box-sizing: border-box;
		font-size: var(--font-size-editor);
	}
	.conversion-details__lyrics {
		white-space: pre-wrap;
	}
</style>
