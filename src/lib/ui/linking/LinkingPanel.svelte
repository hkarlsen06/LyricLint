<script lang="ts">
	// Rules: docs/subsystems/section-links.md.
	import { untrack } from 'svelte';
	import LinkSimpleHorizontalIcon from 'phosphor-svelte/lib/LinkSimpleHorizontalIcon';
	import { getLanguagePack } from '#lib/languages/registry.js';
	import type { WorkbenchController } from '../state/workbench.svelte.js';
	import RichLinking from './RichLinking.svelte';
	import { commitLinkReview, linkBasis, undoLinkOutcome } from './commit.js';
	import { linkingOverview, type OverviewRow } from './overview.js';

	let {
		controller,
		active = true,
		onShowEditor
	}: {
		controller: WorkbenchController;
		active?: boolean;
		onShowEditor?: () => void | Promise<void>;
	} = $props();
	const readInputs = () => ({
		parsed: controller.snapshot.parsed,
		links: controller.sectionLinks,
		pack: getLanguagePack(controller.language)
	});
	// A hidden pane keeps the list it last drew instead of comparing every
	// section again on each keystroke.
	let lastInputs = untrack(readInputs);
	const inputs = $derived.by(() => {
		if (active) lastInputs = readInputs();
		return lastInputs;
	});
	const overview = $derived(linkingOverview(inputs.parsed, inputs.pack, inputs.links));
	const outcome = $derived(controller.linkOutcome);
	const OUTCOME_LINES = 4;

	async function navigate(headerFrom: number): Promise<void> {
		await onShowEditor?.();
		const header = controller.editor
			.getSnapshot()
			.parsed.sections.find((section) => section.header?.from === headerFrom)?.header;
		if (!header) return;
		controller.editor.setSelection({ anchor: header.from, head: header.to });
		controller.editor.revealRange({ from: header.from, to: header.to });
	}

	async function navigateLine(line: number): Promise<void> {
		await onShowEditor?.();
		const lines = controller.editor.getSnapshot().text.split('\n');
		if (line < 1 || line > lines.length) return;
		const from = lines.slice(0, line - 1).reduce((offset, text) => offset + text.length + 1, 0);
		const range = { from, to: from + lines[line - 1]!.length };
		controller.editor.setSelection({ anchor: range.from, head: range.to });
		controller.editor.revealRange(range);
	}

	function link(row: OverviewRow): void {
		if (!row.quick) return;
		commitLinkReview(controller, row.quick.plan, row.quick.outcome, linkBasis(controller));
	}
</script>

{#snippet group(row: OverviewRow, linked: boolean)}
	<li class="linking-group" class:linking-group--linked={linked}>
		<ul class="linked-members" aria-label={linked ? 'Sections in this link' : 'Sections to link'}>
			{#each row.members as member (member.id)}
				<li class="linked-member">
					<span class="linked-member__name">{member.name}</span>
					<button
						type="button"
						class="button button--quiet linked-member__line"
						aria-label={`Show ${member.name}, line ${member.line}`}
						onclick={() => navigate(member.id)}>Line {member.line}</button
					>
				</li>
			{/each}
		</ul>
		<p class="linking-group__fact">
			{#if linked}<LinkSimpleHorizontalIcon size={16} aria-hidden="true" />{/if}
			<span>{linked ? `Linked: ${row.fact}` : row.fact}</span>
		</p>
		{#if row.similar}<p class="linking-group__similar">Also similar: {row.similar}</p>{/if}
		<div class="linking-group__footer">
			{#if linked}
				<button
					class="button"
					type="button"
					aria-label={`Manage ${row.names}`}
					onclick={() => controller.openLinking(row.headerFrom, { fromOverview: true })}
					>Manage</button
				>
				{#if row.addable}
					<button
						class="button button--quiet"
						type="button"
						onclick={() =>
							controller.openLinking(row.headerFrom, {
								add: row.addable?.ids,
								fromOverview: true
							})}>Add {row.addable.names}</button
					>
				{/if}
			{:else if row.quick}
				<button
					class="button"
					type="button"
					aria-label={`Link ${row.names}`}
					onclick={() => link(row)}>Link</button
				>
			{:else}
				<button
					class="button"
					type="button"
					aria-label={`Review and link ${row.names}`}
					onclick={() => controller.openLinking(row.headerFrom, { fromOverview: true })}
					>Review and link</button
				>
			{/if}
		</div>
	</li>
{/snippet}

{#if controller.profile === 'musixmatch'}
	<RichLinking {controller} {active} {onShowEditor} />
{:else}
	<div class="panel-content linking-panel">
		<h2 tabindex="-1" data-linking-heading>Link repeated sections</h2>
		{#if outcome}
			<div class="linking-outcome" role="group" aria-label="Last link change">
				<p>{outcome.message}</p>
				<div class="linking-outcome__actions">
					{#each outcome.lines.slice(0, OUTCOME_LINES) as line (line)}
						<button
							type="button"
							class="button button--quiet linking-outcome__line"
							aria-label={`Show changed line ${line}`}
							onclick={() => navigateLine(line)}>Line {line}</button
						>
					{/each}
					{#if outcome.lines.length > OUTCOME_LINES}
						<span class="linking-outcome__more"
							>and {outcome.lines.length - OUTCOME_LINES} more</span
						>
					{/if}
					<button
						type="button"
						class="button button--quiet linking-outcome__undo"
						onclick={() => undoLinkOutcome(controller)}>Undo</button
					>
				</div>
			</div>
		{/if}
		{#if overview.available.length === 0 && overview.linked.length === 0}
			<p>Repeated sections will appear here so you can keep their shared lyrics in sync.</p>
		{:else}
			<p>Matching lines stay in sync. Each section keeps its own variations.</p>
			{#if overview.linked.length > 0}
				<section aria-label="Linked sections">
					<h3>Linked sections</h3>
					<ul class="linking-groups">
						{#each overview.linked as row (row.key)}{@render group(row, true)}{/each}
					</ul>
				</section>
			{/if}
			{#if overview.available.length > 0}
				<section aria-label="Available to link">
					<h3>Available to link</h3>
					<ul class="linking-groups">
						{#each overview.available as row (row.key)}{@render group(row, false)}{/each}
					</ul>
				</section>
			{/if}
		{/if}
	</div>
{/if}

<style>
	.linking-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		min-width: 0;
	}
	h2,
	h3,
	p {
		margin: 0;
	}
	h2 {
		font-size: var(--font-size-lg);
		font-weight: var(--font-weight-semibold);
	}
	h3 {
		font-size: var(--font-size-md);
		font-weight: var(--font-weight-semibold);
	}
	p {
		color: var(--color-text-muted);
		line-height: var(--line-height-body);
	}
	section {
		display: grid;
		gap: var(--space-5);
	}
	/* What the last review wrote stays here until the lyrics move on: the one
	   place a changed line can still be found after its toast has gone. */
	.linking-outcome {
		display: grid;
		padding: var(--space-3) var(--space-4);
		gap: var(--space-1);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		box-shadow: var(--shadow-control);
	}
	.linking-outcome p {
		color: var(--color-text);
		overflow-wrap: anywhere;
	}
	.linking-outcome__actions {
		display: flex;
		margin-inline-start: calc(-1 * var(--control-padding-inline));
		gap: var(--space-1);
		flex-wrap: wrap;
		align-items: center;
	}
	.linking-outcome__line {
		font-variant-numeric: tabular-nums;
		text-decoration: underline;
		text-underline-offset: var(--space-0-5);
	}
	.linking-outcome__more {
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}
	.linking-outcome__undo {
		margin-inline-start: auto;
	}
	.linking-groups {
		display: grid;
		gap: var(--space-6);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.linking-group {
		display: grid;
		gap: var(--space-3);
	}
	.linking-group + .linking-group {
		border-block-start: var(--border-width) solid var(--color-border);
		padding-block-start: var(--space-6);
	}
	.linked-members {
		list-style: none;
		margin: 0;
		padding: 0 0 0 var(--space-2);
	}
	.linked-member {
		position: relative;
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) 0 var(--space-2) var(--space-5);
		border-inline-start: var(--border-width) dashed var(--color-border-strong);
	}
	.linking-group--linked .linked-member {
		border-inline-start-style: solid;
	}
	.linked-member::before {
		content: '';
		position: absolute;
		inset-inline-start: 0;
		top: 50%;
		width: var(--space-3);
		border-block-start: var(--border-width) solid var(--color-border-strong);
	}
	.linked-member__name {
		font-weight: var(--font-weight-semibold);
		overflow-wrap: anywhere;
	}
	.linked-member__line {
		flex: none;
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
		font-variant-numeric: tabular-nums;
		text-decoration: underline;
		text-underline-offset: var(--space-0-5);
	}
	.linking-group__fact {
		display: flex;
		gap: var(--space-2);
		align-items: center;
		color: var(--color-text);
		overflow-wrap: anywhere;
	}
	.linking-group__fact :global(svg) {
		flex: none;
		color: var(--color-text-muted);
	}
	.linking-group__similar {
		font-size: var(--font-size-sm);
		overflow-wrap: anywhere;
	}
	.linking-group__footer {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-wrap: wrap;
	}
	.linking-group__footer button {
		white-space: normal;
		text-align: start;
	}
</style>
