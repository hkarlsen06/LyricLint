<script lang="ts">
	import { tick } from 'svelte';
	import type { Diagnostic, DiagnosticFix, SourceReference } from '#lib/core/types.js';
	import { dismissOnOutside, modalOwnsEscape } from '#lib/interaction/dismiss.js';
	import DiagnosticActions from '#lib/diagnostics/DiagnosticActions.svelte';
	import DiagnosticMeta from '#lib/diagnostics/DiagnosticMeta.svelte';
	import { dismissOnHoverLeave } from './dismiss-on-hover-leave.js';
	import type { ScreenRect } from '../contracts.js';
	import { anchoredPosition } from './anchored-position.js';

	interface Props {
		diagnostic: Diagnostic;
		sources?: readonly SourceReference[];
		anchor?: ScreenRect;
		takeFocus?: boolean;
		onPreviewFix: (fix: DiagnosticFix) => void;
		onCancelPreview: () => void;
		onApplyFix: (fix: DiagnosticFix) => void;
		/** The batch behind a fix; the shell counts it, not the editor. */
		fixBatchSize?: (fix: DiagnosticFix) => number;
		onApplyFixBatch?: (fix: DiagnosticFix) => void;
		onPreviewFixBatch?: (fix: DiagnosticFix) => void;
		onChooseHeader?: () => void;
		onAssignPerformers?: () => void;
		onLinkSections?: () => void;
		onReviewConversion?: () => void;
		onSetLanguage?: (language: string) => void;
		onIgnore: () => void;
		/**
		 * `heldFocus` reports whether the popover still owned focus when it closed.
		 * A hovered card that the pointer simply left never did, and handing focus
		 * back to the editor for that would move the caret the user never touched.
		 */
		onDismiss?: (heldFocus: boolean) => void;
	}

	let {
		diagnostic,
		sources = [],
		anchor,
		takeFocus = false,
		onPreviewFix,
		onCancelPreview,
		onApplyFix,
		fixBatchSize,
		onApplyFixBatch,
		onPreviewFixBatch,
		onChooseHeader,
		onAssignPerformers,
		onLinkSections,
		onReviewConversion,
		onSetLanguage,
		onIgnore,
		onDismiss = () => {}
	}: Props = $props();
	let root: HTMLDivElement;
	const position = $derived(anchor ? anchoredPosition(anchor) : undefined);

	$effect(() => {
		if (!takeFocus) {
			return;
		}
		const diagnosticAtOpen = diagnostic;
		void tick().then(() => {
			if (diagnostic !== diagnosticAtOpen) {
				return;
			}
			// Only a constructive action is worth landing on: opening a card with
			// the keyboard must never put Enter over Ignore. A diagnostic with
			// nothing to do about it focuses the card itself, to be read.
			const firstAction = root?.querySelector<HTMLButtonElement>(
				'.diagnostic-actions__guided, .diagnostic-actions__language, .diagnostic-actions__fix'
			);
			(firstAction ?? root)?.focus();
		});
	});

	function dismiss(): void {
		onDismiss(root?.contains(document.activeElement) ?? false);
	}

	function dismissOnEscape(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || event.defaultPrevented || modalOwnsEscape(event.target)) return;
		event.preventDefault();
		dismiss();
	}

	/**
	 * `Close` is offered only to the card that was opened with the keyboard. That
	 * one holds focus and is deliberately exempt from the pointer-leave watcher,
	 * so without a visible control its only exit is a keystroke nobody announced.
	 * The hovered card has no such gap (moving away closes it), and a second
	 * quiet button there would only sit beside `Ignore` looking like it, while
	 * one of the two sets aside the finding.
	 */
	const closingControl = $derived(takeFocus ? dismiss : undefined);

	// A press outside closes the card whether it was opened by hover or by
	// keyboard, and never reports held focus: the press itself is where focus
	// belongs now, so the editor must not pull the caret back.
	function dismissFromOutsidePress(): void {
		onDismiss(false);
	}
</script>

<svelte:document onkeydown={dismissOnEscape} />

<!-- A role either way, because the label needs one to land on: `aria-label` on a
     generic `div` is prohibited and simply ignored. Only the card that holds
     focus is a dialog. The previewing card is a labelled group; hovering it
     does not redirect keyboard focus. Both honor Escape. -->
<div
	bind:this={root}
	class="popover surface-lift"
	class:anchored={anchor}
	style={position}
	role={takeFocus ? 'dialog' : 'group'}
	tabindex="-1"
	aria-label="Diagnostic details"
	onkeydown={(event) => {
		if (event.key === 'Escape') {
			event.preventDefault();
			dismiss();
		}
	}}
	{@attach dismissOnOutside(dismissFromOutsidePress)}
	{@attach dismissOnHoverLeave({ anchor, takeFocus, onDismiss: () => onDismiss(false) })}
>
	<!-- Same marker, same wording, same order as the card in the linter panel:
	     message, then the meta line the severity leads, then the reasoning. The
	     panel's meta line also carries a line number; here the underline under
	     the pointer already says where the finding is. -->
	<div class="heading">
		<strong>{diagnostic.message}</strong>
		<DiagnosticMeta {diagnostic} {sources} />
		<p class="diagnostic-explanation">{diagnostic.explanation}</p>
	</div>

	<DiagnosticActions
		{diagnostic}
		{onChooseHeader}
		{onAssignPerformers}
		{onLinkSections}
		{onReviewConversion}
		onSetLanguage={onSetLanguage ? (language) => onSetLanguage(language) : undefined}
		{onPreviewFix}
		{onCancelPreview}
		{onApplyFix}
		{fixBatchSize}
		{onApplyFixBatch}
		{onPreviewFixBatch}
		onIgnore={() => onIgnore()}
		onClose={closingControl}
	/>
</div>

<style>
	/* The card's chrome only. Everything inside it (meta line, explanation,
	   action row) is shared with the linter panel and styled with it, in
	   `diagnostics.css` and the shared components in `src/lib/diagnostics/`, so
	   the two surfaces cannot drift apart. */
	.popover {
		--ll-card-width: min(26rem, calc(100vw - 1rem));

		display: grid;
		z-index: var(--layer-popover);
		box-sizing: border-box;
		width: var(--ll-card-width);
		/* `--ll-anchor-space` is the room on whichever side the card landed on;
		   without an anchor there is no side, so the cap stands alone. */
		max-height: min(26rem, calc(100vh - 1rem), var(--ll-anchor-space, 100vh));
		padding: var(--space-4);
		gap: var(--space-3);
		align-content: start;
		overflow-y: auto;
		border: 0;
		border-radius: var(--radius-overlay);
		background: var(--color-overlay);
		color: var(--color-text);
		box-shadow: var(--shadow-overlay);
		font-family: var(--font-ui);
		font-size: var(--font-size-sm);
		font-weight: var(--font-weight-regular);
		line-height: var(--line-height-body);
	}

	.anchored {
		position: fixed;
	}

	/* Message, then the severity marker, exactly as the panel card stacks them.
	   The explanation belongs to this block, not to the next one: it is the
	   message continued, so it sits under it rather than a section away. */
	.heading {
		display: grid;
		gap: var(--space-1);
		justify-items: start;
	}

	strong {
		font-size: var(--font-size-md);
		line-height: var(--line-height-tight);
	}
</style>
