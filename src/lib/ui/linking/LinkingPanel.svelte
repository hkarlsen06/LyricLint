<script lang="ts">
	// Rules: docs/subsystems/section-links.md.
	import { untrack } from 'svelte';
	import LinkSimpleHorizontalIcon from 'phosphor-svelte/lib/LinkSimpleHorizontalIcon';
	import { renderProfile } from '#lib/conversion/index.js';
	import {
		linkStanzas,
		untaggedRepeats,
		type UntaggedRepeat
	} from '#lib/conversion/link-discovery.js';
	import { sectionTypeLabel } from '#lib/conversion/section-types.js';
	import { lineRange } from '#lib/diagnostics/fix-receipt.js';
	import { getLanguagePack } from '#lib/languages/registry.js';
	import type { WorkbenchController } from '../state/workbench.svelte.js';
	import { commitLinkReview, linkBasis, undoLinkOutcome } from './commit.js';
	import { linkingOverview, type LinkingOverview, type OverviewRow } from './overview.js';
	import { stanzaOverview } from './stanza-links.js';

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
		pack: getLanguagePack(controller.language),
		// A Musixmatch draft's sections are tags retained beside the text.
		document:
			controller.profile === 'musixmatch' ? controller.snapshot.conversion?.model : undefined,
		tagged: controller.profile === 'musixmatch'
	});
	// A hidden pane keeps the list it last drew instead of comparing every
	// section again on each keystroke.
	let lastInputs = untrack(readInputs);
	const inputs = $derived.by(() => {
		if (active) lastInputs = readInputs();
		return lastInputs;
	});
	/** A Musixmatch draft as linking reads it: its tagged stanzas, and the repeats no tag reaches yet. */
	const stanzaView = $derived.by(() => {
		const document = inputs.document;
		if (!document) return undefined;
		const projection = renderProfile(document, 'musixmatch');
		if (!projection.ok) return undefined;
		const stanzas = linkStanzas(document, projection.value);
		return {
			document,
			stanzas,
			overview: stanzaOverview(stanzas),
			untagged: untaggedRepeats(document, projection.value, stanzas),
			written: projection.value.text.trim().length > 0
		};
	});
	const none: LinkingOverview = { linked: [], available: [] };
	const overview = $derived(
		inputs.tagged
			? (stanzaView?.overview ?? none)
			: linkingOverview(inputs.parsed, inputs.pack, inputs.links)
	);
	const untagged = $derived(stanzaView?.untagged ?? { repeats: [], clusters: [] });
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
		const range = lineRange(controller.editor.getSnapshot().text, line);
		if (!range) return;
		controller.editor.setSelection({ anchor: range.from, head: range.to });
		controller.editor.revealRange(range);
	}

	/** The retained id of the tagged stanza a row addresses by position. */
	function sectionId(id: number): string | undefined {
		return stanzaView?.stanzas.find((stanza) => stanza.id === id)?.sectionId;
	}

	function open(row: OverviewRow, add?: readonly number[]): void {
		if (!inputs.tagged) {
			controller.openLinking(row.headerFrom, { add, fromOverview: true });
			return;
		}
		const opened = sectionId(row.headerFrom);
		if (!opened) return;
		controller.openSectionLinking(opened, {
			add: add?.flatMap((id) => sectionId(id) ?? []),
			fromOverview: true
		});
	}

	function link(row: OverviewRow): void {
		if (!row.quick) return;
		if (!inputs.tagged) {
			commitLinkReview(controller, row.quick.plan, row.quick.outcome, linkBasis(controller));
			return;
		}
		const document = stanzaView?.document;
		if (!document) return;
		const { headers, unify, fills, unlink } = row.quick.plan;
		if (
			controller.applyConversionAction({
				kind: 'reviewLinks',
				sectionIds: document.sections.map((section) => section.id),
				plan: { headers, unify, fills, unlink }
			})
		) {
			controller.setLinkOutcome(undefined);
			controller.feedback.announce(row.quick.outcome);
		}
	}

	/** One press gives an untagged repeat the tag of the stanza it repeats. */
	function tag(repeat: UntaggedRepeat): void {
		const type = repeat.twin.type;
		if (type && controller.applyConversionAction({ kind: 'insertSection', at: repeat.at, type })) {
			controller.feedback.announce(
				`Line ${repeat.line} tagged ${sectionTypeLabel(type)}. It can be linked now.`
			);
		}
	}

	function lines(cluster: readonly number[]): string {
		const names = cluster.map(String);
		return names.length < 3
			? names.join(' and ')
			: `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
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
						onclick={() => (inputs.tagged ? navigateLine(member.line) : navigate(member.id))}
					>
						Line {member.line}
					</button>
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
					onclick={() => open(row)}
				>
					Manage
				</button>
				{#if row.addable}
					<button
						class="button button--quiet"
						type="button"
						onclick={() => open(row, row.addable?.ids)}
					>
						Add {row.addable.names}
					</button>
				{/if}
			{:else if row.quick}
				<button
					class="button"
					type="button"
					aria-label={`Link ${row.names}`}
					onclick={() => link(row)}
				>
					Link
				</button>
			{:else}
				<button
					class="button"
					type="button"
					aria-label={`Review and link ${row.names}`}
					onclick={() => open(row)}
				>
					Review and link
				</button>
			{/if}
		</div>
	</li>
{/snippet}

<div class="panel-content linking-panel">
	<h2 tabindex="-1" data-linking-heading>Link repeated sections</h2>
	{#if outcome}
		<div class="linking-outcome box-outset" role="group" aria-label="Last link change">
			<p>{outcome.message}</p>
			<div class="linking-outcome__actions">
				{#each outcome.lines.slice(0, OUTCOME_LINES) as line (line)}
					<button
						type="button"
						class="button button--quiet linking-outcome__line"
						aria-label={`Show changed line ${line}`}
						onclick={() => navigateLine(line)}
					>
						Line {line}
					</button>
				{/each}
				{#if outcome.lines.length > OUTCOME_LINES}
					<span class="linking-outcome__more">and {outcome.lines.length - OUTCOME_LINES} more</span>
				{/if}
				<button
					type="button"
					class="button button--quiet linking-outcome__undo"
					onclick={() => undoLinkOutcome(controller)}
				>
					Undo
				</button>
			</div>
		</div>
	{/if}
	{#if overview.available.length === 0 && overview.linked.length === 0}
		{#if !inputs.tagged}
			<p>Repeated sections will appear here so you can keep their shared lyrics in sync.</p>
		{:else if !stanzaView?.written}
			<p>
				A section is a stanza with a tag. Once you tag the stanzas that repeat, they appear here to
				link.
			</p>
		{:else}
			<!-- Linking reaches tagged stanzas only, so the way on is the place they
			     are tagged. The repeats found without tags are listed below. -->
			<p>
				{stanzaView.stanzas.length === 0
					? 'No stanza has a tag yet. A section is a stanza with a tag, and a link joins sections that repeat.'
					: 'No tagged stanzas repeat yet. A link joins sections that repeat.'}
			</p>
			{#if untagged.repeats.length === 0 && untagged.clusters.length === 0}
				<div class="linking-group__footer">
					<button type="button" class="button" onclick={() => controller.openSections()}>
						Tag sections in Song
					</button>
				</div>
			{/if}
		{/if}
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
	{#if untagged.repeats.length > 0 || untagged.clusters.length > 0}
		<section aria-label="Repeats without a tag">
			<h3>Repeats without a tag</h3>
			<p>Tag these stanzas and they can be linked.</p>
			<ul class="untagged">
				{#each untagged.repeats as repeat (repeat.at)}
					<li class="untagged__row">
						<span class="untagged__text">
							<button
								type="button"
								class="button button--quiet linked-member__line"
								aria-label={`Show the stanza on line ${repeat.line}`}
								onclick={() => navigateLine(repeat.line)}
							>
								Line {repeat.line}
							</button>
							{repeat.identical ? 'repeats' : 'is similar to'}
							{repeat.twin.name}
						</span>
						{#if repeat.twin.type}
							<button
								type="button"
								class="button"
								aria-label={`Tag the stanza on line ${repeat.line} as ${sectionTypeLabel(repeat.twin.type)}`}
								onclick={() => tag(repeat)}
							>
								Tag as {sectionTypeLabel(repeat.twin.type)}
							</button>
						{/if}
					</li>
				{/each}
				{#each untagged.clusters as cluster (cluster.join(','))}
					<li class="untagged__row">
						<span class="untagged__text">Lines {lines(cluster)} repeat each other</span>
					</li>
				{/each}
			</ul>
			<!-- Where a row offers its tag in one press this is the lesser way on;
			     where none does it is the only one, so it takes the default tier. -->
			<div class="linking-group__footer">
				<button
					type="button"
					class={[
						'button',
						untagged.repeats.some((repeat) => repeat.twin.type) && 'button--quiet button--flush'
					]}
					onclick={() => controller.openSections()}
				>
					Tag sections in Song
				</button>
			</div>
		</section>
	{/if}
</div>

<style>
	.linking-panel {
		--box-inset: var(--box-inset-panel);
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
	/* A filled button is a box like the receipt above; a quiet one is text. */
	.linking-group__footer > button:first-child:not(.button--quiet) {
		margin-inline-start: calc(-1 * var(--box-inset));
	}
	.linking-group__footer button {
		white-space: normal;
		text-align: start;
	}
	/* Repeats no link can reach yet: where each is, what it repeats, and the
	   one press that gives it the tag. */
	.untagged {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		margin-inline-end: calc(-1 * var(--box-inset));
		padding: 0;
		list-style: none;
	}
	.untagged__row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		flex-wrap: wrap;
	}
	.untagged__text {
		min-width: 0;
		color: var(--color-text);
		overflow-wrap: anywhere;
	}
	.untagged__text .linked-member__line {
		margin-inline-start: calc(-1 * var(--control-padding-inline));
		color: var(--color-text);
		font-size: inherit;
	}
</style>
