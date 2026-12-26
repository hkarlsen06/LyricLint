<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import type { LanguagePack } from '#lib/core/types.js';
	import { dismissOnOutside } from '#lib/interaction/dismiss.js';
	import type { ScreenRect, SectionHeaderChoice } from '../contracts.js';
	import { sectionHeaderOptions } from './section-picker.js';
	import { anchoredPosition } from './anchored-position.js';

	interface Props {
		languagePack: LanguagePack;
		existingHeaders?: readonly string[];
		headersBefore?: readonly string[];
		/** The name of a section worded exactly like this stanza: the row the keys start on. */
		suggested?: string;
		range: { from: number; to: number };
		anchor?: ScreenRect;
		onChoose: (choice: SectionHeaderChoice) => void | Promise<void>;
		onCancel: () => void;
		returnFocus: () => void;
	}

	let {
		languagePack,
		existingHeaders = [],
		headersBefore,
		suggested,
		range,
		anchor,
		onChoose,
		onCancel,
		returnFocus
	}: Props = $props();
	// Held here because the compiler trims a space that leads an element's text.
	const SUGGESTED = ' · suggested';
	let query = $state('');
	let input: HTMLInputElement;
	let list: HTMLUListElement;
	const options = $derived(
		sectionHeaderOptions(languagePack, existingHeaders, query, headersBefore, suggested)
	);
	const position = $derived(anchor ? anchoredPosition(anchor) : undefined);

	// Where Enter goes before an arrow or the pointer says otherwise: the best
	// match of what was typed, which the ranking puts first, and with nothing
	// typed the suggested header, or the top of the song's progression.
	function startIndex(): number {
		return query.trim()
			? 0
			: Math.max(
					0,
					options.findIndex((option) => option.suggested)
				);
	}
	let activeIndex = $state(untrack(startIndex));
	// The list keeps the height it opened at. A card that hangs above its stanza
	// is pinned by its bottom edge, so a list that shrank with each letter moved
	// the field being typed into, and slid other rows under a resting pointer.
	let listHeight = $state<number>();

	$effect(() => {
		if (activeIndex >= options.length) {
			activeIndex = Math.max(0, options.length - 1);
		}
	});

	// The row the keys act on stays in view: at opening, after each arrow and
	// after each letter. Only the list scrolls, never the page behind the card.
	$effect(() => {
		void options;
		const row = list?.querySelector<HTMLElement>(`#ll-section-option-${activeIndex}`);
		if (!row) return;
		const frame = list.getBoundingClientRect();
		const box = row.getBoundingClientRect();
		if (box.top < frame.top) list.scrollTop -= frame.top - box.top;
		else if (box.bottom > frame.bottom) list.scrollTop += box.bottom - frame.bottom;
	});

	// Every letter starts over from the best match. A row reached by arrow or
	// pointer under the earlier letters is a row of a list that no longer exists.
	function search(event: Event & { currentTarget: HTMLInputElement }): void {
		query = event.currentTarget.value;
		activeIndex = startIndex();
	}

	// Only a pointer that moves chooses a row. The browser also reports a row
	// that the list slid under a resting pointer, and that must not move Enter.
	function point(event: PointerEvent, index: number): void {
		if (event.pointerType === 'touch' || (!event.movementX && !event.movementY)) return;
		activeIndex = index;
	}

	// Choosing is what closes this card, so the `finally` runs after the component
	// is destroyed and a prop read there is a read of a derived belonging to a
	// torn-down effect. Hold the hand-off before the await, as PerformerPicker does.
	async function choose(index = activeIndex): Promise<void> {
		const option = options[index];
		if (!option) {
			return;
		}
		const restoreFocus = returnFocus;
		try {
			await onChoose({
				range,
				headerName: option.headerName,
				ordinal: option.ordinal,
				numberedHeaderTerms: option.numberedHeaderTerms
			});
		} finally {
			await tick();
			restoreFocus();
		}
	}

	async function cancel(): Promise<void> {
		const restoreFocus = returnFocus;
		try {
			onCancel();
		} finally {
			await tick();
			restoreFocus();
		}
	}

	// Pressing outside abandons the header the same way Cancel does, minus the
	// focus handoff: the press has already chosen where the user is working next.
	function dismiss(): void {
		onCancel();
	}

	/**
	 * Escape belongs to the card, not to the field inside it.
	 *
	 * Bound to the `<input>` alone it was dead the moment Tab reached Cancel,
	 * the one place in the card where somebody is most likely to reach for it.
	 * The list keys stay with the field, because they are about the field's own
	 * `aria-activedescendant`, and so does Enter, or Enter on Cancel would choose
	 * a header instead of pressing the button it landed on.
	 */
	function handleKeydown(event: KeyboardEvent): void {
		// Safari sends the Enter that accepts a candidate after compositionend, as 229.
		if (event.isComposing || event.keyCode === 229) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			void cancel();
			return;
		}
		if (event.target !== input) {
			return;
		}
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			activeIndex = options.length ? (activeIndex + 1) % options.length : 0;
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			activeIndex = options.length ? (activeIndex - 1 + options.length) % options.length : 0;
		} else if (event.key === 'Enter') {
			event.preventDefault();
			void choose();
		}
	}

	onMount(() => {
		const frame = list.getBoundingClientRect();
		listHeight = frame.height;
		// A suggested row further down opens in the middle of the list, with the
		// song parts either side of it in view, not cut off against an edge.
		const row = list.querySelector<HTMLElement>(`#ll-section-option-${activeIndex}`);
		if (row && activeIndex > 0) {
			const box = row.getBoundingClientRect();
			list.scrollTop += box.top - frame.top - (frame.height - box.height) / 2;
		}
		input.focus();
	});
</script>

<div
	class="picker"
	class:anchored={anchor}
	style={position}
	role="dialog"
	tabindex="-1"
	aria-label="Add section header"
	onkeydown={handleKeydown}
	{@attach dismissOnOutside(dismiss)}
>
	<label for="ll-section-search">Section header</label>
	<input
		bind:this={input}
		id="ll-section-search"
		value={query}
		oninput={search}
		type="search"
		autocomplete="off"
		aria-controls="ll-section-results"
		aria-activedescendant={options[activeIndex] ? `ll-section-option-${activeIndex}` : undefined}
	/>
	<ul
		bind:this={list}
		id="ll-section-results"
		role="listbox"
		aria-label={`${languagePack.displayName} headers`}
		style:min-height={listHeight === undefined ? undefined : `${listHeight}px`}
	>
		{#each options as option, index (`${option.headerName}:${option.ordinal ?? ''}:${option.custom ?? false}`)}
			<li
				id={`ll-section-option-${index}`}
				role="option"
				aria-selected={index === activeIndex}
				onpointermove={(event) => point(event, index)}
			>
				<button type="button" tabindex="-1" onclick={() => choose(index)}>
					{option.label}{#if option.suggested}<span class="hint">{SUGGESTED}</span>{/if}
				</button>
			</li>
		{/each}
	</ul>
	<button type="button" class="button" onclick={cancel}>Cancel</button>
</div>

<style>
	.picker {
		--ll-card-width: min(21rem, calc(100vw - 1rem));

		z-index: calc(var(--layer-picker) + 1);
		width: var(--ll-card-width);
		padding: var(--space-3);
		border: 0;
		border-radius: var(--radius-overlay);
		background: var(--color-overlay);
		color: var(--color-text);
		box-shadow: var(--shadow-overlay);
		font-family: var(--font-ui);
		font-size: var(--font-size-sm);
		font-weight: var(--font-weight-medium);
		line-height: var(--line-height-tight);
	}

	/* `--ll-anchor-space` is the room on the side the card landed on. The card is
	   a column so that the list is what gives way when the room is short: the
	   field and Cancel stay whole, and the list scrolls as it already does. */
	.anchored {
		display: flex;
		max-height: var(--ll-anchor-space, none);
		overflow-y: auto;
		position: fixed;
		flex-direction: column;
		align-items: flex-start;
	}

	.anchored > :is(label, input, ul) {
		align-self: stretch;
	}

	.anchored > :is(label, input, .button) {
		flex: none;
	}

	label {
		display: block;
		margin-block-end: var(--space-1-5);
		font-weight: var(--font-weight-semibold);
	}

	/* Surface, border, and focus come from the global control vocabulary; only
	   the full-width layout is local. */
	input {
		width: 100%;
	}

	ul {
		max-height: 13rem;
		/* Three rows is the least a list can show and still read as a list. */
		min-height: calc(3 * var(--control-height-md));
		margin: var(--space-2) 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}

	li {
		margin: 0;
	}

	li[aria-selected='true'] {
		background: var(--color-selected);
	}

	/* Listbox options are rows, not action buttons: full-width, start-aligned,
	   selection carried by the row. The cancel action uses the global tier. */
	li button {
		width: 100%;
		min-height: var(--control-height-md);
		padding: var(--control-padding-block) var(--control-padding-inline);
		border: var(--border-width) solid transparent;
		border-radius: var(--radius-control);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: start;
	}

	.hint {
		color: var(--color-text-muted);
		font-weight: var(--font-weight-regular);
	}

	@media (pointer: coarse) {
		li button {
			min-height: var(--control-height-touch);
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		input,
		button {
			transition:
				background-color var(--duration-fast) var(--ease-out-quart),
				border-color var(--duration-fast) var(--ease-out-quart),
				color var(--duration-fast) var(--ease-out-quart);
		}
	}
</style>
