<script lang="ts">
	import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';
	import type { WorkbenchController } from '../state/workbench.svelte.js';
	import { dismissOnOutside, openListOwnsEscape } from '#lib/interaction/dismiss.js';
	import LazyContent from '#lib/interaction/LazyContent.svelte';
	import { untrack } from 'svelte';
	import type { ProfileId } from '#lib/profiles/types.js';
	import { describeControl } from '../state/control-tooltip.svelte.js';
	import { Select } from '../primitives/select/index.js';

	const sourceFormats = [
		{ value: 'genius', label: 'Genius' },
		{ value: 'musixmatch', label: 'Musixmatch' }
	] as const satisfies readonly { value: ProfileId; label: string }[];

	let { controller, open = $bindable(false) }: { controller: WorkbenchController; open?: boolean } =
		$props();
	let initialized = $state(untrack(() => open));
	$effect.pre(() => {
		if (open) initialized = true;
	});
	let menuTrigger = $state<HTMLElement>();
	let menu = $state<HTMLDetailsElement>();
	let importInput = $state<HTMLInputElement>();
	let importing = $state(false);
	let pendingLyrics = $state<File>();
	/** What an `.lrc` file will keep and leave out, said before it is opened. */
	let pendingTimes = $state<string[]>();
	let sourceProfile = $state<ProfileId>('genius');
	// Printed as it is pressed, the way the editor tray prints its own chords.
	const mac = 'navigator' in globalThis && /Mac|iPhone|iPad|iPod/iu.test(navigator.platform);
	let keyboardOpens = $state(0);

	/**
	 * Open for `Ctrl-Alt-O`. A chord has no pointer to carry on with, so the list
	 * takes the keyboard: the trigger at once, which is what Escape returns to,
	 * and then the search or the first row once the list has drawn.
	 */
	export function openFromKeyboard(): void {
		initialized = true;
		if (menu) menu.open = true;
		open = true;
		menuTrigger?.focus();
		keyboardOpens += 1;
	}

	function dismiss(): void {
		// Native details opens before its queued toggle event updates bind:open.
		if (menu) menu.open = false;
		open = false;
		pendingLyrics = undefined;
	}
	function handleKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || !menu?.open || openListOwnsEscape(event.target)) return;
		event.preventDefault();
		dismiss();
		menuTrigger?.focus();
	}
	async function chooseImport(file: File | undefined): Promise<void> {
		if (!file || importing) return;
		const name = file.name.toLocaleLowerCase();
		if (name.endsWith('.txt')) {
			pendingTimes = undefined;
			pendingLyrics = file;
			sourceProfile = controller.profile;
			return;
		}
		if (name.endsWith('.lrc')) {
			importing = true;
			try {
				const times = await controller.describeTimedLyrics(file);
				if (!times || !open) return;
				pendingTimes = times;
				pendingLyrics = file;
				sourceProfile = controller.profile;
			} finally {
				importing = false;
			}
			return;
		}
		importing = true;
		try {
			if (await controller.importScribe(file)) open = false;
		} finally {
			importing = false;
		}
	}
	async function importLyrics(): Promise<void> {
		if (!pendingLyrics || importing) return;
		importing = true;
		try {
			if (await controller.importLyrics(pendingLyrics, sourceProfile)) dismiss();
		} finally {
			importing = false;
		}
	}
	$effect(() => {
		if (!open) pendingLyrics = undefined;
	});
</script>

<!-- The keydown is on the `<details>` rather than on the popover inside it,
     because Escape has to be caught wherever focus is standing, including on
     the summary, which is outside the popover. The element is not being made
     interactive: it hosts one handler for the surface it *is*, exactly as it
     hosts the outside-press attachment beside it. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<details
	class="draft-menu"
	bind:this={menu}
	bind:open
	onkeydown={handleKeydown}
	{@attach dismissOnOutside(dismiss)}
>
	<!-- The .button flex styling strips the summary's implicit disclosure role in
	     Chromium, so restate the button semantics and expansion state explicitly.
	     Svelte considers the role redundant, but real browsers expose the styled
	     summary as generic without it. -->
	<!-- svelte-ignore a11y_no_redundant_roles -->
	<!-- Keep the list beside the title, with a visible action instead of an unnamed arrow. -->
	<summary
		class="button button--quiet draft-menu__trigger"
		role="button"
		aria-label="Open saved 'scribes"
		aria-expanded={open}
		aria-keyshortcuts="Control+Alt+O"
		onclick={() => (initialized = true)}
		bind:this={menuTrigger}
		{@attach describeControl(() =>
			open ? undefined : { label: "Open saved 'scribes", shortcut: mac ? '⌃⌥O' : 'Ctrl+Alt+O' }
		)}
	>
		Open
		<CaretDownIcon class="draft-menu__chevron" aria-hidden="true" size={13} weight="bold" />
	</summary>
	{#if initialized}
		<div class="draft-menu__popover surface-lift">
			<div class="draft-menu__titlebar">
				<h2 class="draft-menu__heading">Saved 'scribes</h2>
				<button
					type="button"
					class="button"
					disabled={importing}
					onclick={() => importInput?.click()}
				>
					{importing ? 'Importing…' : 'Import…'}
				</button>
			</div>
			<input
				bind:this={importInput}
				hidden
				type="file"
				accept="application/vnd.lyriclint.scribe+json,.lls,text/plain,.txt,.lrc"
				onchange={(event) => {
					const input = event.currentTarget;
					void chooseImport(input.files?.[0]);
					input.value = '';
				}}
			/>
			{#if pendingLyrics}
				<form
					class="draft-menu__lyrics-import"
					onsubmit={(event) => {
						event.preventDefault();
						void importLyrics();
					}}
				>
					<p>Open {pendingLyrics.name}</p>
					<Select
						label="Source format"
						value={sourceProfile}
						options={sourceFormats}
						onchange={(profile) => (sourceProfile = profile)}
						disabled={importing}
					/>
					<!-- The format chosen here is the 'scribe's for good: a written draft
					     has no control that changes it, so the form says the choice stays
					     and promises nothing after it. -->
					{#if pendingTimes}
						<div class="draft-menu__times" role="status">
							{#each pendingTimes as sentence (sentence)}<p>{sentence}</p>{/each}
						</div>
						<p>The 'scribe keeps this format.</p>
					{:else}
						<p>The lyrics open exactly as written, and the 'scribe keeps this format.</p>
					{/if}
					<div class="tool-actions">
						<button class="button button--contrast" type="submit" disabled={importing}>
							Open lyrics
						</button>
						<button
							class="button button--quiet"
							type="button"
							disabled={importing}
							onclick={() => (pendingLyrics = undefined)}
						>
							Cancel
						</button>
					</div>
				</form>
			{/if}

			<LazyContent
				name="saved 'scribes"
				load={() => import('./DraftMenuBody.svelte')}
				panelProps={{ controller, open, onClose: dismiss, menuTrigger, keyboardOpens }}
			/>
		</div>
	{/if}
</details>

<style>
	.draft-menu {
		position: relative;
	}

	.draft-menu > summary {
		list-style: none;
	}

	/* `.icon-button` centres with `place-items`, which a flex box ignores, and the
	   flex display is what strips the summary's default disclosure triangle layout,
	   so restate the centring here rather than dropping back to grid.

	   Element-qualified inside `:where()` so the trigger's rules sit between the
	   shared tiers: above `.icon-button`, below the root-qualified touch floors in
	   `responsive-shared.css`, exactly where they sat as global rules. */
	summary:where(.draft-menu__trigger) {
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}

	.draft-menu > summary::-webkit-details-marker {
		display: none;
	}

	/* Hangs from the draft switcher rather than from the chevron inside it, so the
	   list opens under the name it is offering to replace and lines up with its left
	   edge. The `<details>` goes static for exactly this. */
	.draft-menu__popover {
		position: absolute;
		z-index: var(--layer-menu);
		top: calc(100% + var(--space-2));
		left: 0;
		width: min(30rem, calc(100vw - var(--space-4)));
		max-height: min(36rem, calc(100vh - 5rem));
		padding: var(--space-2);
		overflow: auto;
		border: 0;
		border-radius: var(--radius-overlay);
		background: var(--color-overlay);
		box-shadow: var(--shadow-overlay);
	}

	/* Space separates the heading and project action from the selectable rows. */
	.draft-menu__titlebar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-2) var(--space-3);
		margin: 0 0 var(--space-1);
	}

	.draft-menu__heading {
		margin: 0;
		font-size: var(--font-size-md);
		line-height: var(--line-height-tight);
	}

	/* The disclosure is the field's own end, not a button parked beside it: no box,
	   no fill of its own, and it keeps the field's height so the group reads as one
	   row. It stays muted until the control is in play. */
	:global(.draft-switcher) > .draft-menu {
		position: static;
	}

	summary:where(.draft-menu__trigger) {
		width: auto;
		min-height: var(--control-height-sm);
		gap: var(--space-1);
		padding-inline: var(--space-2);
		font-size: var(--font-size-sm);
		margin-inline-end: var(--space-1);
		color: var(--color-text-muted);
	}

	:global(.draft-switcher:hover) .draft-menu__trigger,
	:global(.draft-switcher:focus-within) .draft-menu__trigger,
	.draft-menu[open] .draft-menu__trigger {
		color: var(--color-text);
	}

	/* Open is the one state the glyph carries itself: the list it points at is
	   below it, so the arrow turns to point back at the name. */
	.draft-menu :global(.draft-menu__chevron) {
		transition: transform var(--duration-fast) var(--ease-out-quart);
	}

	.draft-menu[open] :global(.draft-menu__chevron) {
		transform: rotate(180deg);
	}

	@media (prefers-reduced-motion: reduce) {
		.draft-menu :global(.draft-menu__chevron) {
			transition: none;
		}
	}
	.draft-menu__lyrics-import {
		display: grid;
		gap: var(--space-3);
		margin-block: var(--space-4);
		overflow-wrap: anywhere;
	}
	/* Read from on a phone the moment a text file is picked, so it keeps the
	   16px floor at every width, as the native select here did. */
	.draft-menu__lyrics-import :global(.ui-select__trigger) {
		font-size: var(--font-size-editor);
	}
	.draft-menu__times {
		display: grid;
		gap: var(--space-2);
	}
	.draft-menu__lyrics-import p {
		margin: 0;
	}
</style>
