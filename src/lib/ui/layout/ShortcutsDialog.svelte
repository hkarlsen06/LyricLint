<script lang="ts">
	// Rules: docs/subsystems/shell.md
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import LazyContent from '#lib/interaction/LazyContent.svelte';
	import { isShortcutsKey } from '../state/shortcuts-key.js';

	let dialog: HTMLDialogElement;
	let isOpen = $state(false);

	/** The browser gives focus back to whatever held it, the lyrics included. */
	export function show(): void {
		if (dialog.open) return;
		isOpen = true;
		dialog.showModal();
	}

	// Bound at the window in the capture phase like the workbench's other chords,
	// so the lyrics never hear it. Another open modal owns its keys.
	function handleKey(event: KeyboardEvent): void {
		if (!isShortcutsKey(event) || event.defaultPrevented) return;
		if (!dialog.open) {
			const { target } = event;
			if (
				document.querySelector('dialog:modal') !== null ||
				(target instanceof Element && target.closest('[aria-modal="true"]') !== null)
			)
				return;
		}
		event.preventDefault();
		event.stopPropagation();
		if (event.repeat) return;
		if (dialog.open) dialog.close();
		else show();
	}
</script>

<svelte:window onkeydowncapture={handleKey} />

<dialog
	bind:this={dialog}
	class="shortcuts-dialog tool-dialog"
	aria-labelledby="shortcuts-dialog-title"
	onclick={(event) => {
		if (event.target === dialog) dialog.close();
	}}
	onclose={() => (isOpen = dialog.open)}
>
	<div class="shortcuts-dialog__surface">
		<div class="tool-dialog__header">
			<h2 id="shortcuts-dialog-title">Keyboard shortcuts</h2>
			<button
				type="button"
				class="icon-button button--quiet"
				aria-label="Close"
				onclick={() => dialog.close()}
			>
				<XIcon aria-hidden="true" size={16} weight="bold" />
			</button>
		</div>
		{#if isOpen}
			<LazyContent
				name="keyboard shortcuts"
				load={() => import('./ShortcutsDialogBody.svelte')}
				panelProps={{}}
			>
				{#snippet pendingSurface(content)}
					<div class="shortcuts-dialog__pending">{@render content()}</div>
				{/snippet}
			</LazyContent>
		{/if}
	</div>
</dialog>

<style>
	.shortcuts-dialog {
		width: min(46rem, calc(100vw - var(--space-4)));
		max-height: calc(100dvh - var(--space-6));
	}

	.shortcuts-dialog__surface {
		display: grid;
		max-height: calc(100dvh - var(--space-6));
		grid-template-rows: auto minmax(0, 1fr);
	}

	.shortcuts-dialog__pending {
		padding: var(--space-3) var(--space-5) var(--space-5);
	}
</style>
