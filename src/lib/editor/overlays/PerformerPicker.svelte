<script lang="ts">
	import LinkBreakIcon from 'phosphor-svelte/lib/LinkBreakIcon';
	import LinkIcon from 'phosphor-svelte/lib/LinkIcon';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import UsersIcon from 'phosphor-svelte/lib/UsersIcon';
	import { onMount, tick, untrack } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import type { PerformerId, PerformerRecord, StyleSlot } from '#lib/core/types.js';
	import { dismissOnOutside } from '#lib/interaction/dismiss.js';
	import { unknownVoiceName } from '#lib/performers/legend-cleanup.js';
	import { describeControl } from '#lib/ui/state/control-tooltip.svelte.js';
	import type { ScreenRect } from '../contracts.js';
	import { clearOfPlacement, preferredControlPlacement } from './anchored-position.js';
	import { linkScopeLine } from './link-scope.js';

	/**
	 * How an answer is applied in a linked section: `onlyHere` keeps it out of
	 * the sections it is linked with. Handed over only by a card that is linked.
	 */
	interface ApplyOptions {
		onlyHere: boolean;
	}

	interface Props {
		performers: readonly PerformerRecord[];
		anchor?: ScreenRect;
		placement?: 'above' | 'below';
		/**
		 * The lines the question is about, when it is about more than the
		 * selection: the whole section. The card then opens just above or just
		 * below them, never on them.
		 */
		clearOf?: ScreenRect;
		initialSelectedIds?: readonly PerformerId[];
		prompt?: string;
		/**
		 * Which step of a multi-step flow this is, 1-based, and how many there
		 * are. Drawn as a bar under the question rather than written into it: the
		 * `· 1 of 2` the prompt used to carry was four words of chrome on the one
		 * line of this card that has something to ask, and it changed the
		 * question's width at every step. Both are omitted for a single-step
		 * prompt, which then draws no bar at all.
		 */
		step?: number;
		stepCount?: number;
		/**
		 * The answer already given at the step before, drawn under the question so
		 * it does not have to be remembered: who, and the words they were given.
		 */
		firstAnswer?: { performerIds: readonly PerformerId[]; quote: string };
		/**
		 * `Whole section`: the chosen performers sing every line of the section,
		 * answered in one press at the first question. Drawn only with a handler.
		 */
		onApplyWhole?: (performerIds: PerformerId[], options?: ApplyOptions) => void | Promise<void>;
		/** The section the card is about, as the Linking panel names it. */
		sectionName?: string;
		/**
		 * The link the section belongs to, when it is linked: an assignment made
		 * here is also written to those sections. The card then carries one line
		 * naming every section the pressed answer changes (`reach`, asked of the
		 * expansion that will write them) and `Only this section` beside it.
		 * `reach` answers `undefined` for an answer that writes nothing.
		 */
		linked?: {
			peers: readonly string[];
			sectionOnly: boolean;
			reach: (performerIds: PerformerId[]) => readonly string[] | undefined;
		};
		/** `Only this section` as answered at an earlier step of the same card. */
		initialOnlyHere?: boolean;
		applyLabel?: string;
		/**
		 * What applying with nobody selected does, when that is a real answer:
		 * "who sings the rest of this section?" is answerable with "I will name
		 * them later". Omitted, an empty selection leaves Apply disabled.
		 */
		emptyApplyLabel?: string;
		/**
		 * Whether this card may take the focus as it opens.
		 *
		 * A card the user asked for takes it: `Ctrl-Alt-P` and the diagnostic
		 * card's legend action both arrive with no pointer to drive the roster, so
		 * the keyboard has to land somewhere, and Enter applies.
		 *
		 * The card that opens itself off a pointer selection must not. It has been
		 * asked for nothing, and what it would take the focus away from is a live
		 * selection the user is in the middle of a gesture on: a double-clicked
		 * word is most often a word about to be typed over, and pulling the caret
		 * out of the document meant the replacement keystroke landed on the roster
		 * and did nothing at all. The card sits beside the selection instead and
		 * waits for the pointer that opened it; typing retires it, and the
		 * character lands where it was typed.
		 */
		takesFocus?: boolean;
		returnFocusOnApply?: boolean;
		allowRemoval?: boolean;
		/**
		 * Whether Apply waits for the pressed set to differ from the one lit on
		 * open. A card that can remove always does. A card that cannot says so
		 * when re-applying the lit answer would write nothing.
		 */
		requireChange?: boolean;
		removalAvailable?: boolean;
		/**
		 * Unaccounted styled slots the selection could join, the section's
		 * *unknown voices*, derived from styling the legend does not name. Each
		 * draws as an act-on-press chip in its own styling, because pressing one
		 * is a whole answer: "the same unknown voice as those passages". They
		 * carry no identity, so no dot and no performer colour.
		 */
		unknownSlots?: readonly StyleSlot[];
		/**
		 * Whether a fresh styled slot is free for a voice nobody has marked yet.
		 * Drawn only when true: an offer the transform would refuse must not draw.
		 */
		canAddUnknown?: boolean;
		/** Pressed with a slot to join it, without one to allocate the next free slot. */
		onAssignUnknown?: (styleSlot?: StyleSlot, options?: ApplyOptions) => void | Promise<void>;
		onApply: (performerIds: PerformerId[], options?: ApplyOptions) => void | Promise<void>;
		onCancel: () => void;
		returnFocus: () => void;
		onAddPerformer?: (displayName: string) => void;
	}

	let {
		performers,
		anchor,
		placement = 'above',
		clearOf,
		initialSelectedIds = [],
		prompt,
		step,
		stepCount,
		firstAnswer,
		onApplyWhole,
		sectionName,
		linked,
		initialOnlyHere = false,
		applyLabel = 'Apply',
		emptyApplyLabel,
		takesFocus = true,
		returnFocusOnApply = true,
		allowRemoval = true,
		requireChange = allowRemoval,
		removalAvailable = initialSelectedIds.length > 0,
		unknownSlots = [],
		canAddUnknown = false,
		onAssignUnknown,
		onApply,
		onCancel,
		returnFocus,
		onAddPerformer
	}: Props = $props();
	let activeIndex = $state(0);
	let keyboardNavigated = $state(false);
	let selectedIds = $state<PerformerId[]>([...untrack(() => initialSelectedIds)]);
	/*
	 * Whether a press adds to the answer or is the answer.
	 *
	 * Off, which is how every card opens, a press on a performer is the whole
	 * answer: it replaces whoever was pressed, the chips lit on open included.
	 * Those chips say who sings the passage now, and a card that added to them
	 * turned "the other singer has this ad-lib" into a joint voice on one press.
	 * Several performers singing a passage together is the rarer answer, so it is
	 * the one that takes a gesture: this switch, or a Shift press on a name, which
	 * turns it on.
	 */
	let together = $state(false);
	/*
	 * Whether this answer stays out of the linked sections. Off on every open:
	 * linked sections change together unless the reader says otherwise, and the
	 * line beside the switch names the ones that will.
	 */
	let onlyHere = $state(untrack(() => initialOnlyHere));
	/*
	 * An empty roster has no voice to pick, so the name field is the answer the
	 * card is asking for and it opens already drawn. Left behind `Add voice`, the
	 * only thing in the roster row was the unknown-voice fallback, and it read as
	 * the answer. Drawn is not focused: an uninvited card still takes no focus.
	 */
	let adding = $state(untrack(() => performers.length === 0 && onAddPerformer !== undefined));
	let addName = $state('');
	let pendingAddName = $state<string | undefined>();
	let root: HTMLDivElement;
	let addInput = $state<HTMLInputElement | undefined>();
	let pickerHeight = $state(0);
	let viewportHeight = $state(0);
	/** `[1, 2]` for a two-step flow, empty for a prompt that is not one. */
	const stepStops = $derived(
		stepCount && stepCount > 1 ? Array.from({ length: stepCount }, (_, i) => i + 1) : []
	);
	/** Unknown chips only draw with a press to receive; a list without the handler is decoration. */
	const shownUnknownSlots = $derived(onAssignUnknown ? unknownSlots : []);
	const showsNewUnknown = $derived(canAddUnknown && onAssignUnknown !== undefined);
	/*
	 * A joint voice needs a second name to join: another performer on the roster,
	 * or one about to be added from the name field.
	 */
	const showsTogether = $derived(
		performers.length > 1 || (performers.length === 1 && onAddPerformer !== undefined)
	);
	/** Roving-tabindex positions, in the order the controls are drawn. */
	const togetherIndex = $derived(performers.length);
	const unknownBaseIndex = $derived(performers.length + (showsTogether ? 1 : 0));
	const newUnknownIndex = $derived(unknownBaseIndex + shownUnknownSlots.length);
	const addChipIndex = $derived(newUnknownIndex + (showsNewUnknown ? 1 : 0));
	const removalSelected = $derived(selectedIds.length === 0 && initialSelectedIds.length > 0);
	const canRemoveFormatting = $derived(
		allowRemoval && removalAvailable && initialSelectedIds.length > 0
	);
	const removalUnavailable = $derived(allowRemoval && removalSelected && !canRemoveFormatting);
	/*
	 * The action's label and its tier are one decision read once, rather than the
	 * same three-branch ternary written out in the markup and again in a class.
	 * Two copies of this would disagree the first time a branch moved, and the
	 * one that drifted would be the tier, which is invisible in a diff.
	 */
	const showsRemoval = $derived(removalSelected && allowRemoval);
	const showsEmptyAnswer = $derived(
		!showsRemoval && selectedIds.length === 0 && emptyApplyLabel !== undefined
	);
	const actionLabel = $derived(
		showsRemoval
			? removalUnavailable
				? 'Already plain text'
				: 'Remove formatting'
			: showsEmptyAnswer
				? emptyApplyLabel
				: applyLabel
	);
	const selectionChanged = $derived(
		selectedIds.length !== initialSelectedIds.length ||
			selectedIds.some((id) => !initialSelectedIds.includes(id))
	);
	const canApply = $derived(
		(selectedIds.length > 0 || canRemoveFormatting || emptyApplyLabel !== undefined) &&
			(!requireChange || selectionChanged)
	);
	/*
	 * The line is about the answer as pressed. With nothing an Apply or `Whole
	 * section` press would write, there is no change to describe and it names
	 * the link instead.
	 */
	const linkScope = $derived.by(() => {
		if (!linked) return undefined;
		const answerable = canApply || (onApplyWhole !== undefined && selectedIds.length > 0);
		const reached =
			answerable && !linked.sectionOnly && !onlyHere ? linked.reach([...selectedIds]) : undefined;
		return linkScopeLine(
			reached
				? { peers: linked.peers, reached, sectionOnly: linked.sectionOnly }
				: { peers: linked.peers, sectionOnly: linked.sectionOnly },
			onlyHere
		);
	});
	const mac = 'navigator' in globalThis && /Mac|iPhone|iPad|iPod/iu.test(navigator.platform);
	const onlyHereShortcut = mac ? '⇧⌘L' : 'Ctrl+Shift+L';
	const firstAnswerNames = $derived(
		(firstAnswer?.performerIds ?? []).flatMap((id) => {
			const performer = performers.find((candidate) => candidate.id === id);
			return performer ? [performer.displayName] : [];
		})
	);

	/*
	 * The roster belongs under the selection in reading order. Its measured box
	 * is the answer to whether that is possible: flip above only when the whole
	 * current picker would cross the viewport edge. The incoming placement stays
	 * as the first-render fallback until there is a box to measure.
	 */
	const measured = $derived(pickerHeight > 0 && viewportHeight > 0);
	// A question about a whole section opens clear of that section where the
	// card fits on either side of it; otherwise it falls back to the selection.
	const cleared = $derived(
		anchor && clearOf && measured
			? clearOfPlacement(anchor, clearOf, pickerHeight, viewportHeight)
			: undefined
	);
	const placedAnchor = $derived(cleared?.anchor ?? anchor);
	const resolvedPlacement = $derived(
		cleared
			? cleared.placement
			: anchor && measured
				? preferredControlPlacement(anchor, pickerHeight, viewportHeight)
				: placement
	);
	const position = $derived(
		placedAnchor
			? `--ll-anchor-left: ${Math.max(8, placedAnchor.left)}px; top: ${Math.max(8, resolvedPlacement === 'above' ? placedAnchor.top : placedAnchor.bottom + 6)}px;`
			: undefined
	);

	const measurePlacement: Attachment<HTMLDivElement> = (node) => {
		const update = (): void => {
			pickerHeight = node.getBoundingClientRect().height;
			viewportHeight = window.innerHeight || document.documentElement.clientHeight;
		};
		const observer = new ResizeObserver(update);
		observer.observe(node);
		window.addEventListener('resize', update);
		update();
		return () => {
			observer.disconnect();
			window.removeEventListener('resize', update);
		};
	};

	function chipButtons(): HTMLButtonElement[] {
		return root ? [...root.querySelectorAll<HTMLButtonElement>('[data-picker-chip]')] : [];
	}

	function focusActive(): void {
		chipButtons()[activeIndex]?.focus();
	}

	function move(delta: number): void {
		const chips = chipButtons();
		if (chips.length === 0) {
			return;
		}
		activeIndex = (activeIndex + delta + chips.length) % chips.length;
		void tick().then(focusActive);
	}

	// Roving tabindex leaves a single tab stop in the roster, so a plain Tab
	// would land on the workbench behind this card while it stays open. The
	// keyboard would then drive the page, not the picker. Cycle within instead;
	// Escape and Apply remain the ways out.
	//
	// That containment is why the card is a `dialog` and not the `toolbar` it was
	// announced as. A toolbar's whole convention is that Tab leaves it, so the
	// keyboard was promised an exit this card does not give, and nothing else
	// named the two it does, since the `↵` glyph is `aria-hidden`. A dialog is
	// what a surface that holds the keyboard until it is answered actually is.
	function tabStops(): HTMLElement[] {
		if (!root) {
			return [];
		}
		const rosterStop = adding ? addInput : chipButtons()[activeIndex];
		return [
			...(rosterStop ? [rosterStop] : []),
			...root.querySelectorAll<HTMLButtonElement>(
				'.actions button:not([data-picker-chip]):not(:disabled), .picker__scope button'
			)
		];
	}

	function trapTab(event: KeyboardEvent): void {
		event.preventDefault();
		const stops = tabStops();
		if (stops.length < 2) {
			return;
		}
		const current = stops.findIndex((stop) => stop === document.activeElement);
		const delta = event.shiftKey ? -1 : 1;
		stops[(Math.max(0, current) + delta + stops.length) % stops.length]?.focus();
	}

	/**
	 * One press on a performer.
	 *
	 * `joint` is the accelerator for the switch: a Shift, Ctrl or Command press
	 * means "with the others", so it turns `Together` on where the reader can see
	 * what the next press will do. Pressing the one performer already chosen
	 * takes the answer back to nobody, which is the route to `Remove formatting`.
	 */
	function press(id: PerformerId, joint: boolean): void {
		if (joint) together = true;
		if (together) {
			selectedIds = selectedIds.includes(id)
				? selectedIds.filter((candidate) => candidate !== id)
				: [...selectedIds, id];
			return;
		}
		selectedIds = selectedIds.length === 1 && selectedIds[0] === id ? [] : [id];
	}

	// Applying is what closes this card, so by the time the `finally` runs the
	// component is usually destroyed, and a prop read there is a read of a
	// derived belonging to a torn-down effect. The hand-off is therefore decided
	// and held *before* the await, while there is still a component to ask.
	async function apply(): Promise<void> {
		if (!canApply) {
			return;
		}
		const restoreFocus = returnFocusOnApply ? returnFocus : undefined;
		try {
			await (linked ? onApply([...selectedIds], { onlyHere }) : onApply([...selectedIds]));
		} finally {
			await tick();
			restoreFocus?.();
		}
	}

	// The whole section in one press. It closes the card, so it hands the focus
	// back exactly as a final Apply does, whatever `returnFocusOnApply` says
	// about the `Next` beside it.
	async function applyWhole(): Promise<void> {
		if (!onApplyWhole || selectedIds.length === 0) {
			return;
		}
		const restoreFocus = returnFocus;
		try {
			await (linked
				? onApplyWhole([...selectedIds], { onlyHere })
				: onApplyWhole([...selectedIds]));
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

	// Pressing outside drops the assignment the same way Escape does, minus the
	// focus handoff: the press has already chosen where the user is working next.
	function dismiss(): void {
		onCancel();
	}

	/**
	 * A whole answer on one press, exactly as the named-voice action acts on press:
	 * an unknown voice cannot be combined with a named one (a joint group with
	 * an unidentified member has no legend to be written into), so there is no
	 * selection state to accumulate and nothing for Apply to add.
	 */
	async function assignUnknown(styleSlot?: StyleSlot): Promise<void> {
		if (!onAssignUnknown) {
			return;
		}
		const restoreFocus = returnFocusOnApply ? returnFocus : undefined;
		try {
			await (linked ? onAssignUnknown(styleSlot, { onlyHere }) : onAssignUnknown(styleSlot));
		} finally {
			await tick();
			restoreFocus?.();
		}
	}

	async function beginAdd(): Promise<void> {
		activeIndex = addChipIndex;
		adding = true;
		await tick();
		addInput?.focus();
	}

	/*
	 * While the field is drawn, `Add voice` is its submit: it stays where it was
	 * rather than vanishing under the pointer, and a typed name has a button to
	 * press as well as Enter. Empty, the press puts the caret in the field.
	 */
	function pressAdd(): void {
		if (!adding) {
			void beginAdd();
		} else if (addName.trim()) {
			submitAdd();
		} else {
			addInput?.focus();
		}
	}

	async function closeAdd(): Promise<void> {
		adding = false;
		addName = '';
		await tick();
		activeIndex = Math.min(activeIndex, Math.max(0, chipButtons().length - 1));
		focusActive();
	}

	function submitAdd(): void {
		const trimmed = addName.trim();
		if (!trimmed || !onAddPerformer) {
			return;
		}
		pendingAddName = trimmed;
		adding = false;
		addName = '';
		onAddPerformer(trimmed);
	}

	// When the roster gains the performer just added from the card, select the
	// new chip and move focus onto it so Enter immediately applies. A new name
	// follows the rule a press does: it is the answer, or joins it with
	// `Together` on.
	$effect(() => {
		const expected = pendingAddName;
		if (expected === undefined) {
			return;
		}
		const index = performers.findIndex((performer) => performer.displayName === expected);
		if (index < 0) {
			return;
		}
		pendingAddName = undefined;
		const performer = performers[index];
		if (performer) {
			const current = untrack(() => selectedIds);
			if (!untrack(() => together)) selectedIds = [performer.id];
			else if (!current.includes(performer.id)) selectedIds = [...current, performer.id];
		}
		activeIndex = index;
		void tick().then(focusActive);
	});

	function handleAddInputKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter') {
			event.preventDefault();
			event.stopPropagation();
			submitAdd();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			// On an empty roster the field is the card's resting state, not a
			// level opened on top of it, so there is nothing to back out to.
			void (performers.length === 0 ? cancel() : closeAdd());
		}
	}

	function handleKeydown(event: KeyboardEvent): void {
		// Runs before the add-input bail-out: Tab has to stay trapped there too.
		if (event.key === 'Tab') {
			trapTab(event);
			return;
		}
		// The editor's own chord for `Edit this section only`, answered here while
		// the card holds the keyboard: it flips the switch for this one answer.
		if (
			linked &&
			!linked.sectionOnly &&
			event.shiftKey &&
			(event.metaKey || event.ctrlKey) &&
			event.key.toLocaleLowerCase() === 'l'
		) {
			event.preventDefault();
			event.stopPropagation();
			onlyHere = !onlyHere;
			return;
		}
		if (adding && event.target === addInput) {
			return;
		}
		const performerButton =
			event.target instanceof HTMLElement
				? event.target.closest<HTMLButtonElement>('[data-performer]')
				: null;
		const addButton =
			event.target instanceof HTMLElement ? event.target.closest('.add-voice') : null;
		const togetherButton =
			event.target instanceof HTMLElement ? event.target.closest('.together') : null;
		switch (event.key) {
			case 'ArrowRight':
			case 'ArrowDown':
				event.preventDefault();
				move(1);
				break;
			case 'ArrowLeft':
			case 'ArrowUp':
				event.preventDefault();
				move(-1);
				break;
			case ' ':
			case 'Spacebar': {
				if (addButton) {
					event.preventDefault();
					pressAdd();
					break;
				}
				if (togetherButton) {
					event.preventDefault();
					together = !together;
					break;
				}
				if (!performerButton) {
					break;
				}
				event.preventDefault();
				const performerId = performerButton.dataset.performer;
				if (performerId) {
					press(performerId, event.shiftKey);
				}
				break;
			}
			case 'Enter':
				if (addButton) {
					event.preventDefault();
					pressAdd();
					break;
				}
				if (togetherButton) {
					event.preventDefault();
					together = !together;
					break;
				}
				if (!performerButton) {
					break;
				}
				event.preventDefault();
				void apply();
				break;
			case 'Escape':
				event.preventDefault();
				void cancel();
				break;
		}
	}

	onMount(() => {
		if (adding) {
			activeIndex = addChipIndex;
		}
		if (takesFocus) {
			if (adding) {
				addInput?.focus();
			} else {
				focusActive();
			}
		}
		// The picker grabs focus the moment it opens, so :focus-visible would ring
		// the first chip before anyone navigated to it. That reads as a highlight
		// pointing at something rather than as a focus indicator. Reveal it on the
		// first Tab or arrow key instead, including a Tab arriving from outside.
		const revealFocusRing = (event: KeyboardEvent): void => {
			if (event.key === 'Tab' || event.key.startsWith('Arrow')) {
				keyboardNavigated = true;
			}
		};
		window.addEventListener('keydown', revealFocusRing, true);
		return () => window.removeEventListener('keydown', revealFocusRing, true);
	});
</script>

<div
	class="picker-layer"
	class:anchored={anchor}
	class:below={anchor && resolvedPlacement === 'below'}
	style={position}
	{@attach dismissOnOutside(dismiss)}
>
	<div
		bind:this={root}
		{@attach measurePlacement}
		class="picker"
		class:show-focus={keyboardNavigated}
		role="dialog"
		tabindex="-1"
		aria-label="Assign performers"
		onkeydown={handleKeydown}
		onmousedown={(event) => {
			if (!(event.target instanceof HTMLElement && event.target.closest('input'))) {
				event.preventDefault();
			}
		}}
	>
		{#if prompt}
			<div class="picker__prompt">
				<span class="picker__question">{prompt}</span>
				{#if stepStops.length > 1}
					<!-- The bar is the picture; the sentence beside it is the whole of
					     what a screen reader gets, since a run of empty spans says
					     nothing. `aria-hidden` on the bar keeps the two from being
					     announced twice, the same split the citation tooltip makes. -->
					<span class="sr-only">Step {step} of {stepCount}</span>
					<span class="picker__steps" aria-hidden="true">
						{#each stepStops as stop (stop)}
							<span class="picker__step" class:picker__step--done={stop <= (step ?? 0)}></span>
						{/each}
					</span>
				{/if}
				{#if firstAnswer && firstAnswerNames.length > 0}
					<!-- The first answer, so the second question does not rest on memory:
					     the card has moved off the lines and the selection highlight goes
					     as soon as the card holds the focus. -->
					<span class="picker__answered">
						<span class="picker__answered-who">
							{firstAnswerNames.join(' & ')}
							{firstAnswerNames.length > 1 ? 'sing' : 'sings'}
						</span>
						<span class="picker__answered-quote">“{firstAnswer.quote}”</span>
					</span>
				{/if}
			</div>
		{/if}
		<!-- A role to carry the label: `aria-label` on a generic element is
		     prohibited and simply not announced. -->
		<div class="roster" role="group" aria-label="Performer roster">
			{#each performers as performer, index (performer.id)}
				<button
					type="button"
					class="chip"
					data-picker-chip
					data-performer={performer.id}
					aria-pressed={selectedIds.includes(performer.id)}
					tabindex={index === activeIndex ? 0 : -1}
					style={`--dot-color: var(--performer-${performer.colorId}, var(--color-text-muted));`}
					onclick={(event) => press(performer.id, event.shiftKey || event.ctrlKey || event.metaKey)}
					onfocus={() => (activeIndex = index)}
				>
					<span class="chip__dot" aria-hidden="true"></span>
					{performer.displayName}
				</button>
			{/each}
			{#if onAddPerformer && adding}
				<input
					bind:this={addInput}
					bind:value={addName}
					class="chip chip--input"
					placeholder="Performer name"
					aria-label="New performer name"
					onkeydown={handleAddInputKeydown}
				/>
			{/if}
			{#if showsTogether}
				<!-- The segmented control's vocabulary for a pressed button: off it is
				     the quiet tier, on it is raised into the default tier with its
				     glyph filled, so the state survives greyscale and `aria-pressed`
				     carries it for a reader. Drawn after every named voice and before
				     the unknown ones, which no press can combine with anybody. -->
				<button
					type="button"
					class="button together"
					class:button--quiet={!together}
					data-picker-chip
					aria-pressed={together}
					tabindex={togetherIndex === activeIndex ? 0 : -1}
					onclick={() => (together = !together)}
					onfocus={() => (activeIndex = togetherIndex)}
					{@attach describeControl(() => ({
						label: 'Choose several performers who sing this together',
						shortcut: 'Shift+click a name'
					}))}
				>
					<UsersIcon aria-hidden="true" size={14} weight={together ? 'fill' : 'regular'} />
					Together
				</button>
			{/if}
			{#each shownUnknownSlots as slot, unknownIndex (slot)}
				<!-- No dot: the dot is an identity's colour, and an unknown voice's
					     whole point is that it has none. The slot's own styling on the
					     label is the non-colour cue that separates the three. -->
				<button
					type="button"
					class="button unknown-voice"
					data-picker-chip
					tabindex={unknownBaseIndex + unknownIndex === activeIndex ? 0 : -1}
					onclick={() => assignUnknown(slot)}
					onfocus={() => (activeIndex = unknownBaseIndex + unknownIndex)}
				>
					<span
						aria-hidden="true"
						class="unknown-voice__label"
						class:unknown-voice__label--italic={slot === 2 || slot === 4}
						class:unknown-voice__label--bold={slot === 3 || slot === 4}
					>
						Use unknown
					</span>
					<span class="sr-only">Use {unknownVoiceName(slot).toLocaleLowerCase()}</span>
				</button>
			{/each}
			{#if showsNewUnknown}
				<!-- Quiet tier and a one-word label because minting an unknown voice is
				     the fallback answer, not the named-voice CTA: bordered and spelled
				     out, it was the widest control in the row and read as the answer the
				     card wanted. The plus says "new"; the accessible name keeps the whole
				     phrase. Joining an existing unknown keeps the default tier, since that
				     is a real answer beside the named chips. -->
				<button
					type="button"
					class="button button--quiet unknown-voice unknown-voice--new"
					data-picker-chip
					tabindex={newUnknownIndex === activeIndex ? 0 : -1}
					onclick={() => assignUnknown(undefined)}
					onfocus={() => (activeIndex = newUnknownIndex)}
				>
					<PlusIcon aria-hidden="true" size={14} weight="bold" />
					<span aria-hidden="true">Unknown</span>
					<span class="sr-only">Use new unknown voice</span>
				</button>
			{/if}
		</div>
		<div class="actions">
			<!--
				The empty answer steps down a tier. `Skip` is a real answer (the
				rest of the section can be named later), but it is not the one this
				card is asking for, and the contrast tier is how a surface says
				"this is what you came to press". Left contrast, the loudest control
				on the card was advertising *not* answering the question. Bordered
					is the middle tier, so it stays plainly clickable without being
					encouraged. When available, Add voice carries the contrast tier until
					a named answer is ready and Apply takes it.
			-->
			<button
				type="button"
				class="button apply"
				class:button--contrast={!showsEmptyAnswer}
				disabled={!canApply}
				aria-describedby={removalUnavailable ? 'performer-removal-unavailable' : undefined}
				onclick={apply}
			>
				{actionLabel}
				<!-- The glyph is a promise about Enter, and Enter only reaches this
				     card while it holds the focus. Opened uninvited off a pointer
				     selection the caret is still in the document, where Enter breaks
				     the line, so the promise comes off with the focus rather than
				     naming a key that does something else. -->
				{#if takesFocus}
					<span aria-hidden="true" class="apply__key">↵</span>
				{/if}
			</button>
			{#if onApplyWhole}
				<!-- One singer for a whole section is the commonest answer there is,
				     so it is one press here and not a second question. Disabled with
				     nobody chosen: it has no one to give the section to. -->
				<button
					type="button"
					class="button whole-section"
					disabled={selectedIds.length === 0}
					onclick={applyWhole}
					{@attach describeControl(() => ({
						label: `Give every line of ${sectionName ?? 'this section'} to the chosen performers`
					}))}
				>
					Whole section
				</button>
			{/if}
			{#if onAddPerformer}
				<button
					type="button"
					class="button add-voice"
					class:button--contrast={!canApply || showsEmptyAnswer}
					data-picker-chip
					tabindex={activeIndex === addChipIndex ? 0 : -1}
					onclick={pressAdd}
					onfocus={() => (activeIndex = addChipIndex)}
				>
					<PlusIcon aria-hidden="true" size={16} weight="bold" />
					Add voice
				</button>
			{/if}
			{#if removalUnavailable}
				<span class="sr-only" id="performer-removal-unavailable">
					The main performer has no inline formatting to remove.
				</span>
			{/if}
		</div>
		{#if linked && linkScope}
			<!-- The consequence sits where the decision is made, under the answer
			     and beside the way out of it. The glyph is the header's own: a link
			     while the sections change together, a broken one while this answer
			     stays here, so the state reads without the words or the colour. -->
			<div class="picker__scope">
				{#if onlyHere || linked.sectionOnly}
					<LinkBreakIcon aria-hidden="true" size={14} />
				{:else}
					<LinkIcon aria-hidden="true" size={14} />
				{/if}
				<span class="picker__scope-line" aria-live="polite">{linkScope}</span>
				{#if !linked.sectionOnly}
					<button
						type="button"
						class="button only-here"
						class:button--quiet={!onlyHere}
						aria-pressed={onlyHere}
						aria-keyshortcuts={mac ? 'Meta+Shift+L' : 'Control+Shift+L'}
						onclick={() => (onlyHere = !onlyHere)}
						{@attach describeControl(() => ({
							label: 'Keep this change out of the linked sections',
							shortcut: onlyHereShortcut
						}))}
					>
						Only this section
					</button>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.picker-layer {
		z-index: var(--layer-picker);
		display: grid;
		max-width: min(34rem, calc(100vw - 1rem));
		gap: var(--space-1);
		justify-items: start;
	}

	/* The question and its bar head the card; the roster and the action column
	   share the row beneath. Set beside the roster, the question added its own
	   width to a card that only needs the roster's and the actions'. */
	.picker {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		max-width: 100%;
		gap: var(--space-2);
		align-items: center;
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

	/* The prompt is the card's own question, not a caption on it: it takes the
	   picker's own type at full contrast, over a bar spanning the card that says
	   how far through the flow it is. Nothing sits beside it any more, so its
	   length moves no chip and it needs no width floor. */
	.picker__prompt {
		grid-column: 1 / -1;
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: var(--space-1-5);
		font-weight: var(--font-weight-semibold);
	}

	/* One line, the words cut with an ellipsis: the names are what the question
	   needs, and the quote is only there to say which words were meant. */
	.picker__answered {
		display: flex;
		min-width: 0;
		gap: var(--space-1);
		color: var(--color-text-muted);
		font-weight: var(--font-weight-regular);
	}

	.picker__answered-who {
		flex: none;
	}

	.picker__answered-quote {
		overflow: hidden;
		min-width: 0;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.picker__steps {
		display: flex;
		width: 100%;
		gap: var(--space-1);
	}

	/*
	 * Each stop is an equal share of the bar. `--color-border` against
	 * `--color-accent` is a lightness step as well as a hue one, so which stop is
	 * reached survives a greyscale print, and the `sr-only` sentence beside it is
	 * what carries the same fact where neither colour nor shape reaches.
	 */
	.picker__step {
		flex: 1;
		height: 0.1875rem;
		border-radius: var(--radius-pill);
		background: var(--color-border);
	}

	.picker__step--done {
		background: var(--color-accent);
	}

	.anchored {
		position: fixed;
		left: clamp(0.5rem, var(--ll-anchor-left), calc(100vw - 34.5rem));
		transform: translateY(calc(-100% - 0.45rem));
	}

	.anchored.below {
		transform: none;
	}

	/* Every chip is always on screen. The roster used to be a scrollable track
	   with a hidden bar and an edge fade, and a pre-selected chip scrolled past
	   the edge was still part of what Apply would write, a joint assignment
	   decided by state the card was not showing. This row is a ballot over a
	   small closed set, not content to browse, so it wraps instead of scrolling
	   and the card grows a line when the roster outgrows it. No overflow also
	   means no clipping, so the focus rings need no reserved padding. */
	.roster {
		display: flex;
		flex-wrap: wrap;
		min-width: 0;
		gap: var(--space-1-5);
		align-items: center;
	}

	/* Roster chips are categorical elements, not action buttons, so the pill
	   radius is theirs alone: the apply action uses the global button tiers. */
	button.chip {
		flex: none;
		display: inline-flex;
		min-height: var(--control-height-sm);
		gap: var(--space-1-5);
		align-items: center;
		padding: var(--space-1) var(--space-2-5);
		border: var(--border-width) solid var(--color-control-border);
		border-radius: var(--radius-pill);
		background: transparent;
		color: inherit;
		font: inherit;
	}

	button.chip:hover {
		background: var(--color-control-hover);
	}

	/*
	 * Selection is the chip's own colour, drawn as a border and a light fill.
	 *
	 * It used to be a check glyph appended after the name, which made a chip
	 * change *width* when it was pressed, so choosing one performer shifted
	 * every chip after it sideways, in a row the pointer is in the middle of
	 * working along. The state is the whole control now rather than something
	 * added to the end of it, and nothing in the row moves.
	 *
	 * The colour is the performer's own, because that is what it is for
	 * everywhere else in this workbench: the dot on this chip, the bar in the
	 * gutter, the name in the legend. A neutral accent here would have been the
	 * one place a voice is picked without its identity on it.
	 *
	 * **It is not colour carrying the state, and that distinction is the reason
	 * the fill is here at all.** What separates the two is a *fill against no
	 * fill*, which is a lightness difference that survives a greyscale print;
	 * the hue only says which performer. The border moves off
	 * `--color-control-border` at the same time, so there are two cues, exactly
	 * as `.filter-chip` carries two for its unpressed state. `aria-pressed`
	 * carries it for anything that cannot see either.
	 */
	button.chip[aria-pressed='true'] {
		border-color: var(--dot-color);
		background: color-mix(in oklch, var(--dot-color) 16%, transparent);
	}

	button.chip[aria-pressed='true']:hover {
		background: color-mix(in oklch, var(--dot-color) 26%, transparent);
	}

	.chip__dot {
		width: 0.55rem;
		height: 0.55rem;
		border-radius: var(--radius-round);
		background: var(--dot-color);
		box-shadow: inset 0 0 0 1px color-mix(in oklch, currentColor 30%, transparent);
	}

	/* Unknown assignments are immediate commands, so they consume the global
     button geometry. Only the label carries its existing voice styling. */
	.unknown-voice__label--italic {
		font-style: italic;
	}

	.unknown-voice__label--bold {
		font-weight: var(--font-weight-bold);
	}

	.unknown-voice--new :global(svg),
	.together :global(svg) {
		flex: none;
	}

	/* The switch keeps the roster row's compact height, so turning it on raises
	   it in place and moves no chip. */
	.together {
		flex: none;
		min-height: var(--control-height-sm);
		padding: var(--space-1) var(--space-2-5);
	}

	/* The last row of the card, under the answer it is about. It spans the card
	   without widening it: the line wraps before the switch is pushed out, and a
	   longer list of sections grows the card downwards, away from the roster. */
	.picker__scope {
		grid-column: 1 / -1;
		display: flex;
		min-width: 0;
		gap: var(--space-1-5);
		align-items: center;
		font-weight: var(--font-weight-regular);
	}

	.picker__scope :global(svg) {
		flex: none;
		color: var(--color-text-muted);
	}

	.picker__scope-line {
		flex: 1;
		min-width: 0;
	}

	.only-here {
		flex: none;
		min-height: var(--control-height-sm);
		padding: var(--space-1) var(--space-2-5);
	}

	.add-voice :global(svg) {
		flex: none;
		width: var(--font-size-md);
		height: var(--font-size-md);
	}

	.chip--input {
		width: 9.5rem;
		min-height: var(--control-height-sm);
		padding: var(--space-0-5) var(--space-2-5);
		border: var(--border-width) solid var(--color-control-border);
		border-radius: var(--radius-pill);
		background: transparent;
		color: inherit;
		font: inherit;
	}

	/* The scoped class above outranks the shared input floor
	   (responsive-shared.css), so the field repeats it here, as the language
	   search does: under 16px, Safari on iOS zooms the page when the field
	   takes focus. */
	@media (pointer: coarse) {
		.chip--input {
			min-height: var(--control-height-touch);
			font-size: var(--font-size-lg);
		}
	}

	/* Colors, hover, and disabled treatment come from the global contrast tier;
	   only the compact geometry of this one-row picker is local. */
	.apply {
		flex: none;
		min-height: var(--control-height-sm);
		padding: var(--space-1) var(--space-2-5);
	}

	/* The shortcut glyph reads as secondary through weight and a mix against the
	   button's own fill, not through opacity: the label beside it has to keep
	   its full contrast on the inverted surface. */
	.apply__key {
		color: color-mix(in oklch, var(--color-canvas) 78%, var(--color-text));
		font-weight: var(--font-weight-regular);
	}

	/* The picker takes focus as it opens, so the global :focus-visible ring would
	   land on a chip nobody navigated to. Hold it back until the first Tab or
	   arrow key. Text entry takes the shared field edge (controls.css). */
	.picker:not(.show-focus) button:focus-visible {
		outline: none;
	}

	.show-focus button:focus-visible {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}

	.actions {
		/* The roster is the part that gives way when the row runs out of room (it
		   wraps, in the `minmax(0, 1fr)` track); the actions' `auto` track never
		   shrinks under its own button, which once left Apply hanging outside the
		   picker's rounded edge. Add voice lives below it so it cannot be mistaken
		   for an unknown-voice chip. */
		display: flex;
		flex-direction: column;
		gap: var(--space-1-5);
		padding-inline-start: var(--space-2);
	}

	/*
	 * A floor under the action, because its label changes underneath the pointer
	 * that is about to press it.
	 *
	 * The two-voice flow rewrites this button three times without the user going
	 * anywhere: `Next` on step one, then `Skip` while step two has nobody picked,
	 * then `Apply` the moment somebody is. Each is a different width, and the
	 * button is the last thing in the row, so the card's whole right edge stepped
	 * in and out while the reader was working along the roster, and the target
	 * moved between deciding to press it and pressing it.
	 *
	 * The floor is sized to the widest of those three rather than to the widest
	 * label the component has. `Remove formatting` is far wider and simply exceeds
	 * it, which is correct: a `min-width` that reserved room for a label this flow
	 * never shows would leave the ordinary case sitting in a hand of empty pill.
	 * `PerformerPicker.svelte.test.ts` measures the three against each other, since
	 * the number is only right for as long as the labels and the type agree with it.
	 */
	.actions button {
		min-width: 5.25rem;
	}

	@media (prefers-reduced-motion: no-preference) {
		button,
		input {
			transition:
				background-color var(--duration-fast) var(--ease-out-quart),
				border-color var(--duration-fast) var(--ease-out-quart),
				color var(--duration-fast) var(--ease-out-quart);
		}
	}

	@media (max-width: 34rem) {
		.picker-layer {
			right: 0.5rem;
			left: 0.5rem !important;
			max-width: none;
		}
	}
</style>
