<script lang="ts">
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import CopyIcon from 'phosphor-svelte/lib/CopyIcon';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';
	import WarningIcon from 'phosphor-svelte/lib/WarningIcon';
	import ArrowCounterClockwiseIcon from 'phosphor-svelte/lib/ArrowCounterClockwiseIcon';
	import { resolve } from '$app/paths';
	import type { WorkbenchController } from '../state/workbench.svelte.js';
	import { onMount, tick } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { PHONE_WORKSPACE_QUERY } from '../state/phone-layout.js';
	import { describeControl } from '../state/control-tooltip.svelte.js';
	import { matchDraftKey } from '../state/draft-keys.js';
	import { dismissOnOutside, modalOwnsEscape } from '#lib/interaction/dismiss.js';
	import AppWordmark from './AppWordmark.svelte';
	import CompareDialog from './CompareDialog.svelte';
	import DraftMenu from './DraftMenu.svelte';
	import LanguagePicker from './LanguagePicker.svelte';
	import PassageLanguage from '../tools/PassageLanguage.svelte';
	import ProfilePicker from './ProfilePicker.svelte';
	import ExportDialog from './ExportDialog.svelte';
	import { DEFAULT_DRAFT_TITLE } from '#lib/persistence/draft-repository.js';

	let {
		controller,
		brandRevealed = true
	}: {
		controller: WorkbenchController;
		brandRevealed?: boolean;
	} = $props();
	const phone = new MediaQuery(PHONE_WORKSPACE_QUERY);
	// One row holds the whole bar down to 78rem. Under that a draft whose export
	// draws has more outputs than a laptop or split-screen window has room for,
	// so the commands that act on the document fold into the phone's `Document`
	// disclosure and the outputs keep the trailing edge. The test is the window
	// and the draft's format tools, never the title or whether there are lyrics
	// yet: a control that moved because a name got longer, or on the first
	// character, would be a bar that cannot be learned. Under 56rem the bar takes
	// a second row (the stylesheet's stacked tier), which has room for all of it.
	const laptop = new MediaQuery('(min-width: 56.001rem) and (max-width: 77.999rem)');
	const folded = $derived(phone.current || (laptop.current && controller.showsFormatTools));
	let commandsOpen = $state(false);
	// A menu left open by a window that then grew would reopen, unasked, the next
	// time the window narrowed.
	$effect(() => {
		if (!folded) commandsOpen = false;
	});
	let commandsTrigger = $state<HTMLButtonElement>();
	let undoButton = $state<HTMLButtonElement>();
	let redoButton = $state<HTMLButtonElement>();

	async function runHistory(
		event: MouseEvent & { currentTarget: HTMLButtonElement },
		redo: boolean
	) {
		const button = event.currentTarget;
		const heldFocus = document.activeElement === button;
		if (redo) controller.redo();
		else controller.undo();
		await tick();
		if (
			heldFocus &&
			button.disabled &&
			(document.activeElement === button || document.activeElement === document.body)
		) {
			const counterpart = redo ? undoButton : redoButton;
			if (counterpart && !counterpart.disabled) counterpart.focus();
			else commandsTrigger?.focus();
		}
	}

	// Printed as it is pressed, the way the editor tray prints its own chords.
	const mac = 'navigator' in globalThis && /Mac|iPhone|iPad|iPod/iu.test(navigator.platform);
	let draftMenu = $state<ReturnType<typeof DraftMenu>>();

	// Starting a draft and opening the saved ones answer from the whole window:
	// both act on no particular place, and moving between songs was the longest
	// keyboard trip in the workbench. An open modal owns its keys.
	function draftKeys(event: KeyboardEvent) {
		const action = matchDraftKey(event);
		if (!action || event.defaultPrevented) return;
		const target = event.target;
		if (
			document.querySelector('dialog:modal') !== null ||
			(target instanceof Element && target.closest('[aria-modal="true"]') !== null)
		)
			return;
		event.preventDefault();
		// A held chord repeats. Each repeat is still the chord, so it is kept
		// from the lyrics, and it asks nothing more: one press is one draft.
		if (event.repeat) return;
		if (action === 'new') void controller.createDraft();
		else draftMenu?.openFromKeyboard();
	}

	function closeCommands(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !commandsOpen || event.defaultPrevented) return;
		if (modalOwnsEscape(event.target)) return;
		event.preventDefault();
		commandsOpen = false;
		commandsTrigger?.focus();
	}

	// Presentation-only clock for the "Saved locally · Ns ago" readout. It never
	// feeds back into the controller; it only re-renders the relative timestamp.
	let lastSavedAt = $state<number | undefined>();
	let clock = $state(Date.now());
	let previousStatus: string | undefined;

	$effect(() => {
		const status = controller.saveStatus;
		if (status === 'saved' && previousStatus !== 'saved') {
			lastSavedAt = Date.now();
		}
		previousStatus = status;
	});

	onMount(() => {
		const timer = setInterval(() => {
			clock = Date.now();
		}, 1000);
		return () => clearInterval(timer);
	});

	function relativeSaveTime(savedAt: number, now: number): string {
		const seconds = Math.max(0, Math.round((now - savedAt) / 1000));
		if (seconds < 5) return 'just now';
		if (seconds < 60) return `${seconds}s ago`;
		const minutes = Math.floor(seconds / 60);
		if (minutes < 60) return `${minutes}m ago`;
		return `${Math.floor(minutes / 60)}h ago`;
	}

	const saveStatusText = $derived.by(() => {
		switch (controller.saveStatus) {
			case 'saved':
				return lastSavedAt === undefined
					? 'Saved locally'
					: `Saved locally · ${relativeSaveTime(lastSavedAt, clock)}`;
			case 'failed':
				return 'Save failed';
			case 'saving':
				return 'Saving…';
			case 'scheduled':
				return 'Save pending';
			default:
				return "Local 'scribe";
		}
	});

	// Fallback sizing for browsers without `field-sizing: content`; the CSS rule
	// takes over where it is supported and this attribute is ignored. Typing
	// writes the length locally; switching drafts resyncs it.
	let titleLength = $derived(controller.title.length);
	const titleSize = $derived(Math.min(28, Math.max(8, titleLength + 1)));

	// The title input lives outside a form, so Enter has no implicit submit to
	// piggyback on: commit explicitly and hand focus on. Tracking the committed
	// value keeps the blur-triggered `change` from renaming a second time.
	let committedTitle = $derived(controller.title);

	function commitTitle(input: HTMLInputElement) {
		if (input.value === committedTitle) return;
		committedTitle = input.value;
		controller.setTitle(input.value);
	}

	// Without the other format in view there is nothing to tell this copy apart
	// from, so it names the lyrics rather than their format.
	const copyLabel = $derived(
		!controller.showsFormatTools
			? 'Copy lyrics'
			: `Copy ${controller.profile === 'genius' ? 'Genius' : 'Musixmatch'}`
	);

	// The confirmation is the button itself, so nothing else has to appear to say
	// the copy landed; it reverts on its own because there is no other way out.
	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;

	async function copyLyrics() {
		copied = await controller.copyCanonical();
		clearTimeout(copiedTimer);
		if (copied) copiedTimer = setTimeout(() => (copied = false), 2000);
	}

	onMount(() => () => clearTimeout(copiedTimer));

	function onTitleClick(event: MouseEvent & { currentTarget: HTMLInputElement }) {
		// The constant, not the words: this is a real comparison rather than a
		// label, so a literal here stops matching the day the placeholder is
		// renamed and the select-all quietly never fires again.
		if (event.currentTarget.value === DEFAULT_DRAFT_TITLE) {
			event.currentTarget.select();
		}
	}

	function onTitleKeydown(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
		if (event.key === 'Enter') {
			event.preventDefault();
			commitTitle(event.currentTarget);
			// Enter finishes the name, so the keyboard returns to the lyrics
			// instead of falling to the page. A phone only lets go of the field:
			// focusing the lyrics there raises the keyboard for a press that
			// asked for no typing.
			if (phone.current) event.currentTarget.blur();
			else controller.editor.focus();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.currentTarget.value = committedTitle;
			titleLength = committedTitle.length;
			event.currentTarget.blur();
		}
	}
</script>

<svelte:window onkeydown={closeCommands} onkeydowncapture={draftKeys} />

{#snippet secondaryCommands()}
	<div
		class="document-toolbar__secondary"
		class:document-toolbar__secondary--folded={folded}
		{@attach dismissOnOutside(() => (commandsOpen = false))}
	>
		{#if folded}
			<button
				bind:this={commandsTrigger}
				type="button"
				class="button button--quiet"
				aria-expanded={commandsOpen}
				aria-controls="document-commands"
				onclick={() => (commandsOpen = !commandsOpen)}
			>
				Document
			</button>
		{/if}
		<div
			id="document-commands"
			class="document-toolbar__secondary-actions"
			class:surface-lift={folded}
			hidden={folded && !commandsOpen}
		>
			{#if phone.current}
				<button
					type="button"
					class="button button--quiet new-draft-trigger"
					aria-label="New 'scribe"
					title="New 'scribe"
					onclick={() => controller.createDraft()}
				>
					<PlusIcon aria-hidden="true" size={16} weight="bold" />
					New 'scribe
				</button>
			{/if}
			<!-- A hairline divider parts the strip into what the commands act on: the
			     document's history and language, then its outputs. The format is the
			     draft's identity, so on desktop it sits by the title instead. -->
			<!-- The keystrokes already exist in the editor; these are the same two
		     commands for the pointer, and they act on the document, so they belong
		     in this strip rather than beside the draft's name. Quiet tier: they are
		     corrections, not the thing the surface is for. -->
			<button
				bind:this={undoButton}
				type="button"
				class="{folded ? 'button' : 'icon-button'} button--quiet document-toolbar__history"
				aria-label="Undo"
				title="Undo"
				disabled={!controller.snapshot.canUndo}
				onclick={(event) => runHistory(event, false)}
			>
				<ArrowCounterClockwiseIcon aria-hidden="true" size={16} weight="bold" />
				{#if folded}Undo{/if}
			</button>
			<button
				bind:this={redoButton}
				type="button"
				class="{folded ? 'button' : 'icon-button'} button--quiet document-toolbar__history"
				aria-label="Redo"
				title="Redo"
				disabled={!controller.snapshot.canRedo}
				onclick={(event) => runHistory(event, true)}
			>
				<ArrowClockwiseIcon aria-hidden="true" size={16} weight="bold" />
				{#if folded}Redo{/if}
			</button>
			<LanguagePicker
				language={controller.language}
				profile={controller.profile}
				recentLanguages={controller.recentLanguages}
				onchoose={(tag) => controller.setLanguage(tag)}
				label="Document language"
				triggerLabel={phone.current
					? 'Document language'
					: `${folded ? 'Document language' : 'Document'}: ${controller.language}`}
				custom
				disabled={!!controller.snapshot.conversionRecovery ||
					!!controller.snapshot.originalRecovery}
			/>
			{#if phone.current}<PassageLanguage {controller} />{/if}
			<!-- Reviewing what the copy will change on the page is the step before
		     copying it, so it sits beside the action it precedes. The component
		     gates itself on the document being empty. -->
			{#if !folded && !controller.isEmpty}<span class="document-toolbar__divider" aria-hidden="true"
				></span>{/if}
			<CompareDialog
				{controller}
				onDismiss={() => (commandsOpen = false)}
				returnFocus={folded ? commandsTrigger : undefined}
			/>
		</div>
	</div>
{/snippet}

<header
	class:document-toolbar--phone={phone.current}
	class:document-toolbar--one-row={phone.current && !controller.showsFormatTools}
	class="document-toolbar"
	aria-label="Document controls"
>
	<!-- Left to right: who made this, what this document is called, and whether it
	     is safe on disk. The brand, the name, and the save state read as one
	     identity strip; everything that acts on the document lives on the right. -->
	<div class="document-toolbar__identity">
		<a class="document-toolbar__home" href={resolve('/(site)')} aria-label="LyricLint home">
			<AppWordmark entrance="handoff" visible={brandRevealed} />
		</a>
		<!-- The title and its Open disclosure share a group. Typing renames this
		     draft; Open chooses another without competing with document commands. -->
		<div class="draft-switcher">
			<!-- The `<label for>` is the whole of the name. It carried an identical
			     `aria-label` beside it, which outranks the element and made the label
			     markup that nothing ever read. Two mechanisms for one name is one of
			     them free to drift. The label is the one kept, because it is what
			     every other field in the workbench uses. -->
			<label class="sr-only" for="draft-title">'Scribe title</label>
			<input
				id="draft-title"
				class="draft-title"
				size={titleSize}
				value={controller.title}
				oninput={(event) => (titleLength = event.currentTarget.value.length)}
				onchange={(event) => commitTitle(event.currentTarget)}
				onclick={onTitleClick}
				onkeydown={onTitleKeydown}
			/>
			<DraftMenu bind:this={draftMenu} {controller} />
		</div>
		<!-- Starting a draft is the one command that acts on no document, so it sits
		     with the draft's own name rather than in the strip of commands that act
		     on this one, in the slot the save glyph used to hold. -->
		{#if !phone.current}
			<button
				type="button"
				class="icon-button button--quiet new-draft-trigger"
				aria-label="New 'scribe"
				aria-keyshortcuts="Control+Alt+N"
				onclick={() => controller.createDraft()}
				{@attach describeControl(() => ({
					label: "New 'scribe",
					shortcut: mac ? '⌃⌥N' : 'Ctrl+Alt+N'
				}))}
			>
				<PlusIcon aria-hidden="true" size={16} weight="bold" />
			</button>
		{/if}
		<!-- The fixed format is what this 'scribe is, so on desktop it reads with
		     its name. Phones keep it on the command row beside the copy it names. -->
		{#if !phone.current}<ProfilePicker {controller} />{/if}
		{#if phone.current}{@render secondaryCommands()}{/if}
		<!-- Nothing is drawn while saving is going well: a disk glyph that is always
		     there reports a state that never changes, and the slot went to the plus.
		     The readout stays in the accessible tree throughout, and a failed save
		     is the one state that draws, with its words and an alert glyph, so the
		     state the user must act on is carried neither by red alone nor by the
		     silence that means everything is fine. -->
		<span
			class:failed={controller.saveStatus === 'failed'}
			class:sr-only={controller.saveStatus !== 'failed'}
			class="save-status"
			role="img"
			aria-label="Autosave status: {saveStatusText}"
			title={saveStatusText}
		>
			{#if controller.saveStatus === 'failed'}
				<WarningIcon class="save-status__icon" aria-hidden="true" size={13} weight="bold" />
				<span class="save-status__words">Save failed</span>
			{/if}
		</span>
	</div>

	<!-- The command strip holds only what acts on this document: its language,
	     then the contrast tier anchoring the right edge. Navigation left it for
	     the draft's own name, and creation left it for the same neighbourhood.
	     What remains here is the one action that bounds the session's work, last
	     in reading order and last in the tab order.

	     An empty document has no work to take out, so the slot is empty with it:
	     the way in (`Paste lyrics`) is in the document sheet's start tray
	     (`DraftStart.svelte`), which holds the contrast tier until there is
	     something to copy. The window never carries two contrast actions, and
	     the user is never offered the end of a job they have not started. -->
	<div class="document-toolbar__commands">
		{#if phone.current}<ProfilePicker {controller} />{/if}
		{#if !phone.current}{@render secondaryCommands()}{/if}
		{#if !controller.isEmpty}
			{#if controller.showsFormatTools && !controller.snapshot.conversionRecovery && !controller.snapshot.originalRecovery}<ExportDialog
					{controller}
				/>{/if}
			<button type="button" class="button button--contrast" onclick={copyLyrics}>
				{#if copied}
					<CheckIcon aria-hidden="true" size={16} weight="bold" />
				{:else}
					<CopyIcon aria-hidden="true" size={16} weight="bold" />
				{/if}
				<span class="copy-label">
					<span class:copy-label__hidden={copied} aria-hidden={copied}>{copyLabel}</span>
					<span class:copy-label__hidden={!copied} aria-hidden={!copied}>Lyrics copied</span>
				</span>
			</button>
		{/if}
	</div>
</header>

<style>
	.copy-label {
		display: inline-grid;
	}
	.copy-label > span {
		grid-area: 1 / 1;
	}
	.copy-label__hidden {
		visibility: hidden;
	}
	/* The full width of the window, above both columns. */
	.document-toolbar {
		z-index: var(--layer-toolbar);
		display: flex;
		min-height: var(--header-height);
		grid-row: 1;
		grid-column: 1 / -1;
		padding: var(--space-2-5) var(--space-4);
		border-bottom: 0;
		gap: var(--space-3);
		align-items: center;
		justify-content: space-between;
		background: var(--color-chrome);
	}

	.document-toolbar__identity,
	.document-toolbar__commands {
		display: flex;
		min-width: 0;
		gap: var(--space-2);
		align-items: center;
	}

	/* The identity strip absorbs the slack so the commands stay pinned right. Its
	   own gap is tighter than the toolbar's so the plus reads as belonging to the
	   draft's name rather than as a third, separate item. */
	.document-toolbar__identity {
		flex: 1 1 auto;
		gap: var(--space-1);
	}
	.document-toolbar__identity > :global(.profile-picker) {
		margin-inline-start: var(--space-1);
	}

	.document-toolbar__commands {
		flex: none;
	}

	/* The destination action keeps a permanent surface; the shared button tiers own
	   hover/focus. */
	.document-toolbar__commands > .button {
		white-space: nowrap;
	}

	.document-toolbar__commands > .button > :global(svg) {
		flex: none;
	}

	/* Undo and redo are one pair, not two items in the strip, so they sit against
	   each other rather than at the gap that separates commands from one another. */
	.document-toolbar__history + .document-toolbar__history {
		margin-left: calc(-1 * var(--space-2));
	}

	/* The brand is the way back to the marketing home. The link draws no extra
	   surface, so the lockup keeps exactly the same geometry it had when it was
	   inert. It buys a little extra room before the adjacent bold draft name so the
	   two do not read as one phrase. */
	.document-toolbar__home {
		display: inline-flex;
		margin-inline-end: var(--space-2);
		color: inherit;
		text-decoration: none;
	}

	/* The draft's name and the way into the other drafts are one control, so they
	   share one surface: the border and fill are drawn on the group, and hovering
	   either half (or opening the menu) lights the whole thing rather than the
	   half the pointer happens to be over. It is also what the popover hangs from,
	   so the list of drafts opens under the name it would replace. */
	.draft-switcher {
		position: relative;
		display: flex;
		min-width: 0;
		/* The name is what gives way when the row is short, and all of it goes
		   before the failed-save readout loses a letter. */
		flex-shrink: 999;
		border: var(--border-width) solid transparent;
		border-radius: var(--radius-control);
		align-items: center;
	}

	.draft-switcher:hover,
	.draft-switcher:focus-within,
	.draft-switcher:has(:global(.draft-menu[open])) {
		background: var(--color-surface);
		box-shadow: var(--shadow-control);
	}

	/* Hugs its own text so the save status sits right beside the title instead of
	   being pushed out by a fixed-width field. `size` covers browsers without
	   `field-sizing`. It sits below the wordmark's weight so the brand and the
	   document name stay distinguishable side by side. The field draws no box
	   of its own at any point: a border inside the group's border is two rectangles
	   for one control. */
	.draft-title {
		text-overflow: ellipsis;
		width: auto;
		min-width: 4rem;
		max-width: min(34rem, 42vw);
		border-color: transparent;
		background: transparent;
		box-shadow: none;
		field-sizing: content;
		font-size: var(--font-size-md);
		font-weight: var(--font-weight-medium);
	}

	/* The workbench's coarse-pointer field floor (`.workspace input` in
	   `responsive.css`) outranked the title's own size while both were global;
	   scoped, the title would win, so the floor is restated for it. */
	@media (pointer: coarse) {
		:global(.workspace) .draft-title {
			font-size: var(--font-size-lg);
		}
	}

	/* The healthy states draw nothing at all (the readout is `sr-only` until it has
	   something to report), so everything here is for the failed state. */
	.save-status {
		display: inline-flex;
		gap: var(--space-1-5);
		align-items: center;
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
		white-space: nowrap;
	}

	.save-status :global(.save-status__icon) {
		flex: none;
	}

	.save-status__words {
		overflow: hidden;
		min-width: 0;
		text-overflow: ellipsis;
	}

	/* The one readout that draws is the last thing in the strip to give way: with
	   the title already at its floor the words shorten, and the alert glyph, the
	   colour and the tooltip still carry the state. */
	.save-status.failed {
		min-width: 0;
		color: var(--color-danger);
		font-weight: var(--font-weight-semibold);
	}

	/* The words already name the outputs, so in the short half of the one-row
	   range their glyphs go and the width is the title's. */
	@media (max-width: 62rem) {
		.document-toolbar__commands > :global(.button > svg) {
			display: none;
		}
	}

	/* The bar never scrolls sideways: a hidden scroller put the outputs outside
	   the window with nothing to say they existed. At every width the commands
	   keep the trailing edge and the identity strip gives way, which is the title
	   truncating. What cannot fit beside the outputs then folds into `Document`
	   (the script's `folded`), and under 56rem the two groups take a row each,
	   which is a second header's worth of chrome and so the last resort. */
	@media (pointer: fine) and (max-width: 56rem) {
		.document-toolbar {
			flex-wrap: wrap;
		}

		.document-toolbar__identity,
		.document-toolbar__commands {
			flex: 1 1 100%;
		}

		.document-toolbar__commands {
			flex-wrap: wrap;
			justify-content: flex-end;
		}
	}

	@media (pointer: fine) and (max-width: 46rem) {
		/* Labels stay visible; very narrow windows wrap the command row. */
		.document-toolbar {
			padding: var(--space-2);
			gap: var(--space-2);
		}

		.document-toolbar__identity {
			flex-wrap: wrap;
		}

		.document-toolbar__home,
		.new-draft-trigger {
			flex: none;
		}

		.draft-switcher {
			flex: 1;
			min-width: 0;
		}

		.draft-switcher .draft-title {
			width: 100%;
			min-width: 0;
			max-width: none;
		}

		.document-toolbar__commands {
			gap: var(--space-1);
		}

		.document-toolbar__commands > .button {
			padding-inline: var(--space-2);
			font-size: var(--font-size-sm);
		}

		.document-toolbar__history + .document-toolbar__history {
			margin-left: calc(-1 * var(--space-1));
		}

		.draft-title {
			max-width: min(15rem, 60vw);
		}
	}

	.document-toolbar {
		position: relative;
		z-index: var(--layer-menu);
	}
	.document-toolbar__secondary-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.document-toolbar__secondary-actions :global(.button--quiet:not(:disabled)) {
		color: var(--color-text-muted);
	}
	/* History and language are settings and corrections, so they rest muted;
	   Compare opens the first of the document's outputs and reads at full tone
	   beside Export, which shares its group. */
	.document-toolbar__secondary:not(.document-toolbar__secondary--folded)
		.document-toolbar__secondary-actions
		:global(.compare-trigger:not(:disabled)) {
		color: var(--color-text);
	}
	.document-toolbar__divider {
		flex: none;
		width: var(--border-width);
		height: var(--space-5);
		margin-inline: var(--space-1);
		background: var(--color-border-strong);
	}
	.document-toolbar__secondary-actions :global(.button--quiet:hover:not(:disabled)),
	.document-toolbar__secondary-actions :global(.button--quiet:focus-visible) {
		color: var(--color-text);
	}
	.document-toolbar__secondary-actions :global(.button) {
		white-space: nowrap;
	}
	@media (pointer: fine) and (max-width: 46rem) {
		.document-toolbar__secondary {
			min-width: 0;
			flex: 1 1 100%;
		}
		.document-toolbar__secondary-actions {
			flex-wrap: wrap;
			justify-content: flex-end;
		}
	}
	.document-toolbar__secondary-actions > :global(.language-trigger) {
		max-width: 12rem;
	}
	.document-toolbar__secondary--folded
		.document-toolbar__secondary-actions
		> :global(.language-trigger) {
		max-width: none;
	}
	.document-toolbar__secondary-actions[hidden] {
		display: none;
	}
	.document-toolbar__secondary--folded {
		flex: none;
		position: relative;
	}
	/* The way into the document's other commands rests muted beside Open, the
	   other way into something; the title is the one strong word in the row. */
	.document-toolbar__secondary--folded > .button[aria-expanded='false'] {
		color: var(--color-text-muted);
	}
	.document-toolbar__secondary--folded .document-toolbar__secondary-actions {
		position: absolute;
		inset-block-start: 100%;
		inset-inline-end: 0;
		z-index: var(--layer-popover);
		width: max-content;
		min-width: calc(4 * var(--control-height-touch));
		max-width: calc(100vw - 2 * var(--space-2));
		gap: 0;
		padding: var(--space-2);
		background: var(--color-overlay);
		border-radius: var(--radius-overlay);
		box-shadow: var(--shadow-popover);
		flex-direction: column;
		align-items: stretch;
	}
	.document-toolbar__secondary--folded
		.document-toolbar__secondary-actions:has(:global(dialog:modal)) {
		visibility: hidden;
	}
	.document-toolbar__secondary--folded .document-toolbar__secondary-actions :global(dialog:modal) {
		visibility: visible;
	}
	.document-toolbar--phone {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		position: relative;
		z-index: var(--layer-menu);
		overflow: visible;
		flex-wrap: nowrap;
		padding: var(--space-1);
		gap: var(--space-1);
	}
	.document-toolbar--phone .document-toolbar__identity {
		flex: 1 1 auto;
		overflow: visible;
	}
	.document-toolbar--phone .document-toolbar__home {
		display: none;
	}
	.document-toolbar--phone .document-toolbar__commands {
		justify-content: flex-end;
		width: 100%;
		flex: none;
		gap: var(--space-1);
	}
	/* The format and its export read as one group at the row's start, and the
	   copy holds the far end on its own. That also keeps Export clear of the
	   Document menu, which hangs from the identity row over this one's end and
	   stays open after a history command. */
	.document-toolbar--phone .document-toolbar__commands > .button--contrast {
		margin-inline-start: auto;
	}
	.document-toolbar--phone .draft-switcher {
		flex: 1;
		min-width: 0;
	}
	.document-toolbar--phone .draft-title {
		width: 100%;
		min-width: 0;
		max-width: none;
		font-size: var(--font-size-editor);
	}
	/* The second row is for the format tag and Export. Without them the copy sat
	   alone on it, so it joins the title and the lyrics get the row. Narrower
	   phones keep both rows, because the title would be down to a few letters. */
	@media (min-width: 22.5rem) {
		.document-toolbar--one-row {
			grid-template-columns: minmax(0, 1fr) auto;
			align-items: start;
		}
		/* A failed save takes a line of its own under the title: beside it, Open and
		   Document ran into each other, and the copy must not move. */
		.document-toolbar--one-row .document-toolbar__identity {
			flex-wrap: wrap;
		}
		/* The title group's border, so the copy sits level with it. */
		.document-toolbar--one-row .document-toolbar__commands {
			padding-block: var(--border-width);
		}
		.document-toolbar--one-row .save-status.failed {
			flex-basis: 100%;
			padding: 0 var(--space-3) var(--space-1);
		}
	}
	.document-toolbar--phone :global(button),
	.document-toolbar--phone :global(summary),
	.document-toolbar--phone input {
		min-height: var(--control-height-touch);
		min-width: var(--control-height-touch);
	}
	.document-toolbar--phone :global(.button) {
		padding-inline: var(--space-2);
		white-space: nowrap;
	}
	/* On a phone the export is the row's second output, beside the contrast copy,
	   so it takes the default tier's face: a bare word between a tag and a key
	   read as a caption rather than a command. */
	.document-toolbar--phone
		.document-toolbar__commands
		> :global(.button--quiet[aria-haspopup='dialog']) {
		background: var(--color-control);
		box-shadow: var(--shadow-control);
	}
	.document-toolbar--phone .document-toolbar__commands > :global(.button > svg) {
		display: none;
	}
	/* On the narrowest phones the format tag and both outputs share one row at
	   the compact label size, so neither output loses its inset to the other. */
	@media (max-width: 26rem) {
		.document-toolbar--phone .document-toolbar__commands {
			font-size: var(--font-size-sm);
		}
		.document-toolbar--phone .document-toolbar__commands :global(.profile-picker--fixed) {
			padding-inline: var(--space-2);
		}
	}
	.document-toolbar__secondary--folded .document-toolbar__secondary-actions > :global(button) {
		width: 100%;
		margin-inline: 0;
		justify-content: flex-start;
		text-align: start;
		white-space: normal;
	}
	.document-toolbar__secondary--folded
		.document-toolbar__secondary-actions
		> :global(button > svg) {
		flex: none;
	}
</style>
