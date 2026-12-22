<script lang="ts">
	// Rules: docs/subsystems/section-links.md.
	import { Switch } from 'bits-ui';
	import { untrack } from 'svelte';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { wordingChange } from '#lib/core/link-compare.js';
	import { dismissOnOutside } from '#lib/interaction/dismiss.js';
	import type { LinkConnectionPreview } from '#lib/core/types.js';
	import InlineDiffText from '#lib/ui/primitives/InlineDiffText.svelte';
	import { describeControl } from '#lib/ui/state/control-tooltip.svelte.js';
	import PassageConnections from './PassageConnections.svelte';
	import { joinNames } from './names.js';
	import {
		reviewState,
		type ReviewModel,
		type ReviewPlan,
		type ReviewRow,
		type ReviewUnit
	} from './review.js';

	interface Props {
		model: ReviewModel;
		/** The opened section's own mode, where it has one to offer. */
		sectionOnly?: { name: string; active: boolean; onToggle: () => void };
		/** Matching lyrics that could be linked again, for a link being managed. */
		connections?: {
			documentText: string;
			connectionsFor: (headers: number[]) => LinkConnectionPreview[];
			onReconnect: (headers: number[]) => void;
		};
		onApply: (plan: ReviewPlan, outcome: string) => void;
		onClose: () => void;
	}
	let { model, sectionOnly, connections, onApply, onClose }: Props = $props();
	const id = $props.id();

	let dialog: HTMLDialogElement;
	let primary = $state<HTMLButtonElement>();
	let checked = $state<string[]>(untrack(() => [...model.initial]));
	let choices = $state<Record<string, string>>({});
	let fillFrom = $state<number | undefined>();
	let view = $state<'all' | 'differences'>('all');

	const managing = $derived(model.home.length > 0);
	const review = $derived(reviewState(model, checked, choices, fillFrom));
	const primaryUnits = $derived(model.units.filter((unit) => unit.primary));
	const similarUnits = $derived(model.units.filter((unit) => !unit.primary));
	const matching = $derived(review.rows.length - review.differing);
	const filterable = $derived(review.rows.length >= 8 && review.differing > 0 && matching >= 4);
	const shownView = $derived(filterable ? view : 'all');
	/** The merged lyric as drawn: every row, or the differing ones between counted gaps. */
	const entries = $derived.by(() => {
		const result: ({ row: ReviewRow } | { gap: number; key: string })[] = [];
		for (const row of review.rows) {
			if (shownView === 'all' || row.differs) {
				result.push({ row });
				continue;
			}
			const last = result.at(-1);
			if (last && 'gap' in last) last.gap += 1;
			else result.push({ gap: 1, key: `gap-${row.key}` });
		}
		return result;
	});
	const subtitle = $derived(
		model.locked
			? 'Matching lines stay in sync. Choose a wording to unify a differing line.'
			: managing
				? 'Matching lines stay in sync. Choose a wording to unify a differing line, or adjust linked sections.'
				: 'Matching lines stay in sync. Differing lines stay as written unless you choose one wording.'
	);
	/** Lyrics that match again after being edited apart, if the link has any. */
	const reconnectable = $derived(
		connections !== undefined &&
			managing &&
			review.idle &&
			connections.connectionsFor(model.home).some((connection) => connection.added)
	);
	const mac = 'navigator' in globalThis && /Mac|iPhone|iPad|iPod/iu.test(navigator.platform);
	const shortcut = mac ? '⇧⌘L' : 'Ctrl+Shift+L';

	$effect(() => {
		const element = dialog;
		const opener =
			document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
		if (!element.open) element.showModal();
		// One key links what is ticked: nothing is rewritten until a wording is chosen.
		untrack(() => primary)?.focus();
		return () => {
			if (element.open) element.close();
			// The browser hands focus back only when it closes the dialog itself.
			// Closed by being unmounted, the dialog leaves focus on the page, so it
			// goes back to what opened it where that is still there.
			const restore = (): void => {
				const active = document.activeElement;
				if ((!active || active === document.body) && opener?.isConnected) opener.focus();
			};
			restore();
			// A press on the backdrop closes on pointerdown, and the mousedown of the
			// same press then clears focus again. The backdrop names nowhere to go,
			// so look once more when that press has been handled.
			setTimeout(restore);
		};
	});

	function unitState(unit: ReviewUnit): string {
		const on = checked.includes(unit.key);
		if (unit.elsewhere) return on ? 'Linked, will be combined' : 'Linked together';
		if (unit.empty) return 'No lyrics yet';
		if (managing && unit.home && !on) return 'Will be unlinked';
		if (managing && !unit.home && on) return 'Will be added';
		if (unit.unlike) return 'Different lyrics';
		return '';
	}

	function toggle(unit: ReviewUnit): void {
		checked = checked.includes(unit.key)
			? checked.filter((key) => key !== unit.key)
			: [...checked, unit.key];
	}

	function choose(row: ReviewRow, index: number): void {
		const next = { ...choices };
		if (row.chosen === index) delete next[row.key];
		else next[row.key] = row.wordings[index]!.text;
		choices = next;
	}

	function apply(): void {
		if (review.idle) {
			onClose();
			return;
		}
		if (!review.valid) return;
		onApply(review.plan, review.outcome);
	}

	function unlinkAll(): void {
		onApply(
			{ headers: [], unify: [], fills: [], unlink: [...model.home], edits: false },
			reviewState(model, []).outcome
		);
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			apply();
			return;
		}
		// The editor's own key for this switch, so the hint beside it stays true
		// while the dialog holds the keyboard.
		if (
			sectionOnly &&
			managing &&
			review.idle &&
			event.key.toLowerCase() === 'l' &&
			event.shiftKey &&
			(event.metaKey || event.ctrlKey)
		) {
			event.preventDefault();
			sectionOnly.onToggle();
			return;
		}
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		if (!(event.target instanceof HTMLElement) || !event.target.matches('[data-use]')) return;
		const all = [...dialog.querySelectorAll<HTMLElement>('[data-use]')];
		const next = all[all.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1)];
		if (!next) return;
		event.preventDefault();
		next.focus();
	}
</script>

{#snippet unitBox(unit: ReviewUnit)}
	{@const note = unitState(unit)}
	{#if model.locked}
		<span class="unit unit--fixed">
			<span class="unit__name">{unit.label}</span><span class="unit__line">line {unit.line}</span>
		</span>
	{:else}
		<label class="unit">
			<input
				type="checkbox"
				checked={checked.includes(unit.key)}
				onchange={() => toggle(unit)}
				aria-describedby={note ? `${id}-unit-${unit.key}` : undefined}
			/>
			<span class="unit__name">{unit.label}</span>
			<span class="unit__line">line {unit.line}</span>
			{#if note}<span class="unit__state" id={`${id}-unit-${unit.key}`}>{note}</span>{/if}
		</label>
	{/if}
{/snippet}

<dialog
	bind:this={dialog}
	class="link-review"
	aria-labelledby={`${id}-title`}
	aria-describedby={`${id}-subtitle`}
	onkeydown={handleKeydown}
	onclose={onClose}
>
	<div class="link-review__surface" {@attach dismissOnOutside(onClose)}>
		<div class="link-review__header">
			<div class="link-review__heading">
				<h2 id={`${id}-title`}>{review.title}</h2>
				<p id={`${id}-subtitle`}>{subtitle}</p>
			</div>
			<button type="button" class="icon-button button--quiet" aria-label="Close" onclick={onClose}>
				<XIcon aria-hidden="true" size={16} weight="bold" />
			</button>
		</div>

		<div class="link-review__members">
			<fieldset class="units">
				<legend class="sr-only">{managing ? 'Linked sections' : 'Sections to link'}</legend>
				<div class="units__row">
					{#each primaryUnits as unit (unit.key)}{@render unitBox(unit)}{/each}
					{#if managing && !model.locked}
						<button type="button" class="button button--quiet units__all" onclick={unlinkAll}>
							Unlink all
						</button>
					{/if}
				</div>
				{#if similarUnits.length > 0}
					<div class="units__row units__row--similar">
						<span class="units__label">Also similar:</span>
						{#each similarUnits as unit (unit.key)}{@render unitBox(unit)}{/each}
					</div>
				{/if}
			</fieldset>
			{#if review.filled.length > 0}
				<div class="fill">
					<p>
						{joinNames(review.filled.map((section) => section.name))}
						{review.filled.length === 1 ? 'has' : 'have'} no lyrics yet and will be filled with
						{review.fillSources.length > 0 ? 'the lyrics of' : 'the lyrics below.'}
					</p>
					{#if review.fillSources.length > 0}
						<div class="segmented" role="group" aria-label="Lyrics to fill with">
							{#each review.fillSources as source (source.id)}
								<button
									type="button"
									class="button"
									class:button--quiet={review.fillFrom !== source.id}
									aria-pressed={review.fillFrom === source.id}
									onclick={() => (fillFrom = source.id)}
								>
									{source.label}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			{/if}
			{#if filterable}
				<div class="segmented link-review__filter" role="group" aria-label="Lines shown">
					<button
						type="button"
						class="button"
						class:button--quiet={view !== 'all'}
						aria-pressed={view === 'all'}
						onclick={() => (view = 'all')}
					>
						All {review.rows.length} lines
					</button>
					<button
						type="button"
						class="button"
						class:button--quiet={view !== 'differences'}
						aria-pressed={view === 'differences'}
						onclick={() => (view = 'differences')}
					>
						{review.differing}
						{review.differing === 1 ? 'difference' : 'differences'}
					</button>
				</div>
			{/if}
			{#if sectionOnly && managing}
				<div class="section-only">
					<div class="toggle-field">
						<label for={`${id}-section-only`}>Edit {sectionOnly.name} only</label>
						<Switch.Root
							id={`${id}-section-only`}
							class="switch"
							checked={sectionOnly.active}
							disabled={!review.idle}
							onCheckedChange={() => sectionOnly?.onToggle()}
							aria-keyshortcuts={mac ? 'Meta+Shift+L' : 'Control+Shift+L'}
							{@attach describeControl(() => ({ label: 'Edit this section only', shortcut }))}
						>
							<Switch.Thumb class="switch__thumb" />
						</Switch.Root>
					</div>
					<p>
						{sectionOnly.active
							? 'On: edits in this section stay here.'
							: 'Off: edits to shared lyrics update linked sections.'} <kbd>{shortcut}</kbd>
					</p>
				</div>
			{/if}
		</div>

		<div class="link-review__body">
			{#if review.selected.length < 2}
				<p class="link-review__empty">{review.summary}</p>
			{:else if !review.comparable}
				<p class="link-review__empty">{review.summary}</p>
			{:else}
				<ol class="lyric" aria-label="Lyrics compared">
					{#each entries as entry ('gap' in entry ? entry.key : entry.row.key)}
						{#if 'gap' in entry}
							<li class="lyric__gap">
								{entry.gap} matching {entry.gap === 1 ? 'line' : 'lines'}
							</li>
						{:else}
							{@const row = entry.row}
							{@const choosable = row.wordings.length > 1}
							<li
								class="line"
								class:line--differs={row.differs}
								class:line--chosen={row.chosen !== undefined}
							>
								<span class="line__number" aria-hidden="true">{row.number}</span>
								<div
									class="line__wordings"
									role={choosable ? 'group' : undefined}
									aria-label={choosable
										? `Line ${row.number}, ${row.wordings.length} wordings`
										: undefined}
								>
									{#each row.wordings as wording, index (wording.text)}
										{@const using = row.chosen === index}
										<div class="wording" class:wording--using={using}>
											<p class="wording__text" id={`${id}-${row.number}-${index}`}>
												<span
													class="variant"
													class:variant--hidden={row.chosen !== undefined && !using}
													aria-hidden={row.chosen !== undefined && !using ? true : undefined}
												>
													{#each wording.parts as part, at (at)}<InlineDiffText
															text={part.text}
															kind={part.differs && !using ? 'mark' : 'context'}
														/>{/each}
												</span>{#each row.wordings as other, target (other.text)}{#if target !== index}<span
															class="variant"
															class:variant--hidden={row.chosen !== target}
															aria-hidden={row.chosen !== target ? true : undefined}
														>
															{#each wordingChange(wording.text, other.text) as change, at (at)}<InlineDiffText
																	text={change.text}
																	kind={change.kind === 'same' ? 'context' : change.kind}
																/>{/each}
														</span>{/if}{/each}
											</p>
											{#if row.differs && (choosable || !row.note)}
												<span class="wording__who" title={wording.names}>{wording.label}</span>
											{/if}
											{#if choosable}
												<button
													type="button"
													class="button use"
													class:button--quiet={!using}
													data-use
													aria-pressed={using}
													aria-label={`${using ? 'Using' : 'Use'} ${wording.names} wording for line ${row.number}`}
													aria-describedby={`${id}-${row.number}-${index}`}
													onclick={() => choose(row, index)}
												>
													<span class="use__label">{using ? '✓ Using' : 'Use'}</span>
												</button>
											{/if}
										</div>
									{/each}
									{#if row.note}<p class="line__note">{row.note}</p>{/if}
								</div>
							</li>
						{/if}
					{/each}
				</ol>
				{#if connections && reconnectable}
					<div class="link-review__connections">
						<PassageConnections
							connectionsFor={() => connections.connectionsFor(model.home)}
							nameFor={(header) =>
								model.sections.find((section) => section.id === header)?.name ?? 'Section'}
							documentText={connections.documentText}
							onReconnect={() => connections.onReconnect(model.home)}
						/>
					</div>
				{/if}
			{/if}
		</div>

		<div class="link-review__actions">
			{#if !review.idle}
				<button type="button" class="button button--quiet link-review__cancel" onclick={onClose}>
					Cancel
				</button>
			{/if}
			<p class="link-review__summary" id={`${id}-summary`} aria-live="polite">
				{review.selected.length < 2 && !managing ? '' : review.summary}
			</p>
			<button
				bind:this={primary}
				type="button"
				class="button link-review__apply"
				class:button--contrast={!review.idle}
				disabled={!review.idle && !review.valid}
				aria-describedby={`${id}-summary`}
				aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'}
				onclick={apply}
			>
				{review.action}
			</button>
		</div>
	</div>
</dialog>

<style>
	.link-review {
		width: min(52rem, calc(100vw - var(--space-4)));
		max-width: none;
		max-height: calc(100dvh - var(--space-6));
		padding: 0;
		border: 0;
		border-radius: var(--radius-overlay);
		overflow: hidden;
		background: var(--color-overlay);
		color: var(--color-text);
		box-shadow: var(--shadow-overlay);
	}
	.link-review::backdrop {
		background: var(--color-backdrop);
	}
	.link-review__surface {
		display: grid;
		max-height: calc(100dvh - var(--space-6));
		grid-template-rows: auto auto minmax(0, 1fr) auto;
	}
	h2,
	p,
	ol {
		margin: 0;
	}
	.link-review__header {
		display: flex;
		padding: var(--space-4) var(--space-4) var(--space-3) var(--space-5);
		gap: var(--space-3);
		align-items: flex-start;
		justify-content: space-between;
	}
	.link-review__heading {
		display: grid;
		gap: var(--space-1);
	}
	h2 {
		font-size: var(--font-size-lg);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-heading);
		line-height: var(--line-height-tight);
	}
	.link-review__heading p {
		max-width: var(--measure-prose);
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}
	.link-review__header .icon-button {
		flex: none;
		margin-block-start: calc(-1 * var(--space-1));
	}

	.link-review__members {
		display: grid;
		padding: 0 var(--space-5) var(--space-3);
		gap: var(--space-2);
	}
	.units {
		display: grid;
		min-width: 0;
		padding: 0;
		border: 0;
		margin: 0;
		gap: var(--space-1);
	}
	.units__row {
		display: flex;
		gap: var(--space-1) var(--space-5);
		flex-wrap: wrap;
		align-items: center;
	}
	.units__label {
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}
	.units__all {
		margin-inline-start: auto;
		margin-inline-end: calc(-1 * var(--control-padding-inline));
	}
	.unit {
		display: inline-flex;
		min-height: var(--control-height-md);
		gap: var(--space-2);
		align-items: center;
		cursor: pointer;
	}
	.unit--fixed {
		cursor: default;
	}
	/* The shared field rules give every input a text field's height, padding
	   and ring; a tick box takes none of them. */
	.unit input {
		flex: none;
		width: var(--space-4);
		height: var(--space-4);
		min-height: var(--space-4);
		padding: 0;
		margin: 0;
		box-shadow: none;
		accent-color: var(--color-accent);
	}
	.unit__name {
		font-weight: var(--font-weight-medium);
	}
	.unit__line,
	.unit__state {
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
		font-variant-numeric: tabular-nums;
	}
	.unit__state::before {
		content: '· ';
	}
	.units__row--similar .unit__name {
		font-weight: var(--font-weight-regular);
	}
	.fill {
		display: flex;
		gap: var(--space-2) var(--space-3);
		flex-wrap: wrap;
		align-items: center;
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}
	.link-review__filter {
		justify-self: start;
	}
	.section-only {
		display: grid;
		gap: var(--space-1);
		padding-block-start: var(--space-2);
		border-block-start: var(--border-width) solid var(--color-border);
	}
	.section-only p {
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
	}

	/* The lyric is a document, so it takes the editor's paper and face. The
	   hairlines above and below are the pane's edges. */
	.link-review__body {
		min-height: 6rem;
		border-block: var(--border-width) solid var(--color-border);
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-gutter: stable;
		background: var(--color-surface);
	}
	.link-review__empty {
		padding: var(--space-6) var(--space-5);
		color: var(--color-text-muted);
	}
	.link-review__connections {
		padding: var(--space-3) var(--space-5) var(--space-4);
		border-block-start: var(--border-width) solid var(--color-border);
	}
	.lyric {
		display: grid;
		padding: var(--space-3) var(--space-5) var(--space-4) var(--space-3);
		gap: var(--space-0-5);
		list-style: none;
		font-family: var(--font-lyrics);
		font-size: var(--font-size-editor);
		font-size-adjust: var(--font-lyrics-size-adjust);
		line-height: var(--line-height-editor);
	}
	.lyric__gap {
		padding: var(--space-1) 0 var(--space-1) calc(2.25rem + var(--space-3));
		color: var(--color-text-muted);
		font-family: var(--font-ui);
		font-size: var(--font-size-sm);
	}
	.line {
		--line-rail: transparent;
		--line-rail-width: calc(2 * var(--border-width));

		display: grid;
		grid-template-columns: 2.25rem minmax(0, 1fr);
		align-items: start;
	}
	.line__number {
		padding-inline-end: var(--space-3);
		color: var(--color-text-muted);
		font-family: var(--font-mono);
		font-size: var(--font-size-xs);
		font-variant-numeric: tabular-nums;
		line-height: calc(var(--line-height-editor) * var(--font-size-editor));
		text-align: end;
	}
	/* The rail keeps one slot so choosing a wording moves no text: it draws two
	   hairlines wide while a line is open and three once it is answered. */
	.line__wordings {
		display: grid;
		padding-inline-start: var(--space-3);
		background: linear-gradient(var(--line-rail), var(--line-rail)) left / var(--line-rail-width)
			100% no-repeat;
		color: var(--color-text-muted);
	}
	.line--differs {
		--line-rail: var(--color-border-strong);

		margin-block: var(--space-1);
	}
	.line--differs .line__wordings {
		color: var(--color-text-reading);
	}
	.line--chosen {
		--line-rail: var(--color-accent);
		--line-rail-width: calc(3 * var(--border-width));
	}
	.wording {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(7rem, max-content) auto;
		gap: var(--space-3);
		align-items: center;
		border-radius: var(--radius-sm);
	}
	.wording:has(.use:hover) {
		background: var(--color-fill-subtle);
	}
	/* Every reading of a wording shares one cell, so the tallest of them sets
	   its height once and a choice never moves the line under the pointer. */
	.wording__text {
		display: grid;
		min-width: 0;
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.variant {
		grid-area: 1 / 1;
	}
	.variant--hidden {
		visibility: hidden;
	}
	.wording__who {
		color: var(--color-text-muted);
		font-family: var(--font-ui);
		font-size: var(--font-size-sm);
		line-height: var(--line-height-ui);
		white-space: nowrap;
	}
	.use {
		min-width: 5.25rem;
		min-height: var(--control-height-sm);
		font-family: var(--font-ui);
		font-size: var(--font-size-sm);
		white-space: nowrap;
	}
	.use.button--quiet {
		color: var(--color-text-muted);
	}
	.use.button--quiet:hover,
	.use.button--quiet:focus-visible {
		color: var(--color-text);
	}
	.line__note {
		color: var(--color-text-muted);
		font-family: var(--font-ui);
		font-size: var(--font-size-sm);
		line-height: var(--line-height-ui);
	}
	.line--differs .line__note {
		padding-block: var(--space-0-5) var(--space-1);
	}

	/* The action band: the way out at the leading end, what the press will do
	   and the press itself together at the trailing end. */
	.link-review__actions {
		display: flex;
		padding: var(--space-3) var(--space-4) var(--space-3) var(--space-5);
		gap: var(--space-2) var(--space-4);
		align-items: center;
		background: var(--color-chrome);
	}
	.link-review__cancel {
		margin-inline-start: calc(-1 * var(--control-padding-inline));
	}
	.link-review__summary {
		min-width: 0;
		margin-inline-start: auto;
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
		text-align: end;
	}
	.link-review__apply {
		flex: none;
		white-space: nowrap;
	}

	@media (pointer: coarse) {
		.button,
		.icon-button,
		.unit {
			min-height: var(--control-height-touch);
		}
		/* `.use` keeps its own wider floor, so `Use` and `Using` are one size. */
		.icon-button {
			min-width: var(--control-height-touch);
		}
		.unit input {
			width: var(--space-5);
			height: var(--space-5);
			min-height: var(--space-5);
		}
	}
	/* A phone gets the whole screen: the lyric on its own row, who sings it and
	   the choice on the row beneath, the action band pinned under the thumb.
	   The whole sheet scrolls as one page, so the tick boxes leave with the first
	   swipe and the lyric gets the height; only the title and the action stay. */
	@media (max-width: 40rem) {
		.link-review {
			width: 100vw;
			height: 100dvh;
			max-height: 100dvh;
			border-radius: 0;
		}
		.link-review__surface {
			height: 100%;
			max-height: none;
			grid-template-rows: auto auto 1fr auto;
			overflow-y: auto;
			overscroll-behavior: contain;
			/* Keeps a focused control clear of the two pinned bands. */
			scroll-padding-block: 6rem 8rem;
		}
		.link-review__header {
			position: sticky;
			z-index: 1;
			inset-block-start: 0;
			background: var(--color-overlay);
		}
		.link-review__body {
			/* Content-sized, so the row grows and the sheet scrolls, not the lyric. */
			min-height: auto;
			border-block-end: 0;
			overflow-y: visible;
			scrollbar-gutter: auto;
		}
		.link-review__actions {
			position: sticky;
			z-index: 1;
			inset-block-end: 0;
			border-block-start: var(--border-width) solid var(--color-border);
		}
		.link-review__header,
		.link-review__actions {
			padding-inline: var(--space-4) var(--space-3);
		}
		.link-review__members {
			padding-inline: var(--space-4);
		}
		.lyric {
			padding-inline: var(--space-1) var(--space-3);
		}
		.line {
			grid-template-columns: 1.75rem minmax(0, 1fr);
		}
		.lyric__gap {
			padding-inline-start: calc(1.75rem + var(--space-3));
		}
		.wording {
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 0 var(--space-3);
			padding-block-end: var(--space-1);
		}
		.wording__text {
			grid-column: 1 / -1;
		}
		.link-review__actions {
			flex-wrap: wrap;
		}
		.link-review__summary {
			order: -1;
			flex-basis: 100%;
			text-align: start;
		}
		.link-review__apply {
			margin-inline-start: auto;
		}
	}
</style>
