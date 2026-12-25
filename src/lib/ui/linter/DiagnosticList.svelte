<script lang="ts">
	import type { Diagnostic, SourceReference, TextRange } from '#lib/core/types.js';
	import { tick, type Snippet } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import BookOpenIcon from 'phosphor-svelte/lib/BookOpenIcon';
	import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';
	import CaretLeftIcon from 'phosphor-svelte/lib/CaretLeftIcon';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import CaretUpIcon from 'phosphor-svelte/lib/CaretUpIcon';
	import ChecksIcon from 'phosphor-svelte/lib/ChecksIcon';
	import { previewableFix } from '#lib/core/fix-preview.js';
	import { groupDecisions, type Decision } from '#lib/diagnostics/decisions.js';
	import { lyricExcerpt, repeatSummary } from '#lib/diagnostics/excerpt.js';
	import {
		describeFixBatch,
		type FixBatch,
		type FixBatchScope,
		type LinkedPlaces
	} from '#lib/diagnostics/fix-batch.js';
	import { diagnosticKey, orderDiagnostics } from '#lib/diagnostics/order.js';
	import { describeControl } from '#lib/ui/state/control-tooltip.svelte.js';
	import DiagnosticMeta from '#lib/diagnostics/DiagnosticMeta.svelte';
	import DiagnosticDetails from './DiagnosticDetails.svelte';
	import LyricExcerpt from './LyricExcerpt.svelte';

	let {
		diagnostics,
		decisions,
		rowKey,
		active = true,
		overview = false,
		focusedOnly = false,
		sources,
		activeDiagnosticKey,
		activeDiagnosticRange,
		emptyState,
		emptyActions,
		lineFor,
		lyrics,
		settling,
		onNavigate,
		onChooseHeader,
		canAssignPerformers = () => true,
		onAssignPerformers = () => {},
		onLinkSections,
		onReviewConversion,
		onSetLanguage,
		onPreviewFix,
		onCancelPreview,
		onApplyFix,
		fixBatchSize,
		fixBatchLinks,
		onApplyFixBatch,
		onPreviewFixBatch,
		onIgnore,
		onAnnounce
	}: {
		diagnostics: readonly Diagnostic[];
		/**
		 * The rows in the order to draw them, from the shell, which shares one
		 * grouping per snapshot with every count of them and keeps their order.
		 * Without it the list groups `diagnostics` itself.
		 */
		decisions?: readonly Decision[];
		rowKey: (diagnostic: Diagnostic) => string;
		active?: boolean;
		overview?: boolean;
		focusedOnly?: boolean;
		sources: ReadonlyMap<string, SourceReference>;
		activeDiagnosticKey?: string;
		activeDiagnosticRange?: TextRange;
		/** Empty, clean, and set-aside reviews have distinct composed states.
		 * Filtered findings stay beside the controls that reveal them. */
		emptyState: {
			title: string;
			detail: string;
			clean?: boolean;
			settled?: boolean;
			waiting?: boolean;
			status?: boolean;
		};
		/**
		 * What the reader can do about the empty state, when there is anything.
		 * Only the untouched-document case has an answer worth a control; the
		 * other three are already resolved by something elsewhere in the panel.
		 */
		emptyActions?: Snippet;
		lineFor?: (offset: number) => number;
		/**
		 * The document the findings were read from. With it, an open row draws the
		 * lyric line of each of its places beside the decision, as the document's
		 * own diff. A phone's open finding has the real lyrics above it instead.
		 */
		lyrics?: { text: string; revision: number };
		/**
		 * The findings a command outside the list is about to settle, while that
		 * command is reached for. Their rows are marked, so the reader can see
		 * which of the list a press on it answers.
		 */
		settling?: ReadonlySet<Diagnostic>;
		onNavigate: (diagnostic: Diagnostic) => void;
		onChooseHeader: (diagnostic: Diagnostic) => void;
		/**
		 * Whether the expanded card offers the performer assignment. A section
		 * that cannot take one (no header, or two styled voices and no plain
		 * lyrics) gets no button rather than one that only explains itself.
		 */
		canAssignPerformers?: (diagnostic: Diagnostic) => boolean;
		onAssignPerformers?: (diagnostic: Diagnostic) => void;
		/** Open the link picker on a repeated section. The rule found the group;
		 *  the picker is what names it before anything is overwritten. */
		onLinkSections?: (diagnostic: Diagnostic) => void;
		onReviewConversion?: (diagnostic: Diagnostic) => void;
		onSetLanguage: (language: string) => void;
		onPreviewFix: (diagnostic: Diagnostic, fix: NonNullable<Diagnostic['fixes']>[number]) => void;
		onCancelPreview: () => void;
		onApplyFix: (diagnostic: Diagnostic, fix: NonNullable<Diagnostic['fixes']>[number]) => void;
		/**
		 * The batch behind a fix, and the ways to draw and apply it. All come from
		 * the shell, which plans against the whole visible list; a card only knows
		 * its own finding. A row that lists its places hands them over as the
		 * scope, with the lines the reader unticked.
		 */
		fixBatchSize?: (
			diagnostic: Diagnostic,
			fix: NonNullable<Diagnostic['fixes']>[number],
			scope?: FixBatchScope
		) => number;
		/**
		 * How section links tie a row's listed lines, for one fix. A linked copy
		 * is written with the line it copies, so the row ticks the two as one.
		 */
		fixBatchLinks?: (
			fix: NonNullable<Diagnostic['fixes']>[number],
			places: readonly Diagnostic[]
		) => LinkedPlaces;
		onApplyFixBatch?: (
			diagnostic: Diagnostic,
			fix: NonNullable<Diagnostic['fixes']>[number],
			scope?: FixBatchScope
		) => void;
		onPreviewFixBatch?: (
			diagnostic: Diagnostic,
			fix: NonNullable<Diagnostic['fixes']>[number],
			scope?: FixBatchScope
		) => void;
		onIgnore: (diagnostic: Diagnostic) => void;
		/** Say something to a screen reader without drawing it. */
		onAnnounce?: (message: string) => void;
	} = $props();

	// The panel's reading order is shared with the state that follows it: after a
	// fix the workbench hands the editor to the diagnostic this list leads with,
	// so the two may not sort by different rules.
	const cardKey = diagnosticKey;
	const activeKey = $derived(active ? activeDiagnosticKey : undefined);
	// One row per decision. A decision whose findings cannot share a row is keyed
	// by its one finding's row identity, so it survives edits above it.
	const latest = $derived(decisions ?? groupDecisions(orderDiagnostics(diagnostics), rowKey));
	let lastRows: Array<Decision & { location: string | undefined }> = [];
	const rows = $derived.by(() => {
		// Keep the same controls while hidden, without numbering or updating
		// their contents for a pane the user cannot see. Activation reads the
		// latest complete snapshot before these controls become actionable.
		if (active) {
			lastRows = latest.map((decision) => ({
				...decision,
				location: location(decision.members)
			}));
		}
		return lastRows;
	});

	// A grouped row says how many places it stands for and nothing more, so its
	// meta line stays one line; the stepper says which place is open and where.
	function location(members: readonly Diagnostic[]): string | undefined {
		const [first] = members;
		if (!first) return undefined;
		if (members.length > 1) return `${members.length} places`;
		if (!lineFor) return undefined;
		return `Line ${lineFor(cardKey(first) === activeKey ? (activeDiagnosticRange?.from ?? first.from) : first.from)}`;
	}

	// Exactly one row sits expanded at a time, open on one of its places; before
	// any explicit choice the top row starts expanded so the panel is never a wall
	// of closed rows. The place is held by its row identity, never by ordinal, so
	// an answered place hands over to its decision's next one rather than to
	// whatever now sits at its index.
	let chosenKey = $state<string | undefined>();
	let chosenDecision = $state<string | undefined>();
	let collapsedKey = $state<string | undefined>();
	let list = $state<HTMLOListElement>();
	const selected = $derived.by(() => {
		const find = (matches: (member: Diagnostic) => boolean) => {
			for (const row of rows) {
				const member = row.members.find(matches);
				if (member) return { row, member };
			}
		};
		const opening = (row: Decision | undefined) => row && { row, member: row.members[0]! };
		return (
			(activeKey ? find((member) => cardKey(member) === activeKey) : undefined) ??
			(chosenKey ? find((member) => rowKey(member) === chosenKey) : undefined) ??
			opening(rows.find((row) => row.key === chosenDecision)) ??
			opening(rows[0])
		);
	});
	const selectedKey = $derived(selected?.row.key);
	const place = $derived(selected ? selected.row.members.indexOf(selected.member) : -1);

	const expandedKey = $derived(
		active && !overview && (focusedOnly || selectedKey !== collapsedKey) ? selectedKey : undefined
	);
	const currentIndex = $derived(rows.findIndex((row) => row.key === selectedKey));
	const shownMember = (row: Decision) =>
		row.key === selectedKey && selected ? selected.member : row.members[0]!;
	const placeText = (row: Decision, index: number) =>
		`Place ${index + 1} of ${row.members.length}${lineFor ? `, line ${lineFor(row.members[index]!.from)}` : ''}`;

	// A choice belongs to the row it was made on. A row that leaves the list takes
	// its choice with it, so the same question arriving later starts fresh. Read
	// from the current rows rather than the drawn ones, so a row that leaves
	// while the list is hidden still takes its choice with it.
	$effect(() => {
		const drawn = (key: string) => latest.some((row) => row.key === key);
		if (collapsedKey && !drawn(collapsedKey)) collapsedKey = undefined;
		if (chosenDecision && !drawn(chosenDecision)) chosenDecision = undefined;
		if (
			chosenKey &&
			!latest.some((row) => row.members.some((member) => rowKey(member) === chosenKey))
		)
			chosenKey = undefined;
	});

	// The open grouped row's reserved heights in pixels: its lyric lines', which
	// lose one with each place answered, its explanation's, the tallest of its
	// places' at the current width, and what sits under the explanation, which
	// loses `Fix all` when one place is left. Neither stepping nor answering moves
	// its actions or the rows below. Each only grows while the row stays open at
	// one width, and a new width measures afresh. A row that opens with one place
	// reserves nothing.
	type Extent = { width: number; height: number };
	let reserve = $state<{
		key: string;
		lyrics?: Extent;
		explanation?: Extent;
		actions?: Extent;
	}>();
	const openReserve = $derived(reserve?.key === expandedKey ? reserve : undefined);
	const reserving = $derived(
		expandedKey !== undefined &&
			selected?.row.key === expandedKey &&
			(selected.row.members.length > 1 || openReserve !== undefined)
	);

	$effect(() => {
		if (reserve && reserve.key !== expandedKey) reserve = undefined;
	});

	const measure =
		(
			key: string,
			part: 'lyrics' | 'explanation' | 'actions',
			height: (element: HTMLElement) => number,
			place: string
		): Attachment<HTMLElement> =>
		(element) => {
			// Read so another place is measured on arrival. Between those, the
			// observer hears every change of size.
			void place;
			// Unrounded, because `offsetHeight` would add up to half a pixel to the
			// row; and once on arrival, so the reserve is in place before a press
			// can land in the first frame.
			const take = () => {
				const extent = { width: element.getBoundingClientRect().width, height: height(element) };
				const kept = reserve?.key === key ? reserve : { key };
				const current = kept[part];
				if (current?.width === extent.width && current.height >= extent.height) return;
				reserve = { ...kept, [part]: extent };
			};
			take();
			const observer = new ResizeObserver(take);
			observer.observe(element);
			return () => observer.disconnect();
		};

	const boxHeight = (element: Element | null | undefined) =>
		element?.getBoundingClientRect().height ?? 0;
	// Measured without the explanation, so this reserve never feeds on the other.
	const belowExplanation = (body: HTMLElement) =>
		boxHeight(body.querySelector('.diagnostic-details')) -
		boxHeight(body.querySelector('.diagnostic-explanation'));

	// The lyric beside the decision. The card previews one fix at a time in the
	// document, the lead one until the reader reaches for an alternate, and its
	// lyric lines draw that same fix, at every place of the row.
	const drawsLyrics = $derived(lyrics !== undefined && !overview && !focusedOnly);
	let reached = $state<{ row: string; label: string }>();
	function shownFix(row: Decision, member: Diagnostic) {
		const label = reached?.row === row.key ? reached.label : undefined;
		const fix =
			(label === undefined
				? undefined
				: member.fixes?.find(
						(candidate) => candidate.label === label && candidate.edit.edits.length > 0
					)) ?? previewableFix(member);
		// A fix read from an older document would be drawn at the wrong offsets.
		return fix?.edit.baseRevision === lyrics?.revision ? fix : undefined;
	}
	// The lines the reader unticked in the open row. A batch pressed there
	// leaves them out, and they draw no diff unless they are the open place,
	// which the single fix still changes.
	let unticked = $state<{ row: string; places: readonly string[] }>();
	// The widest label each batch button of the open row has drawn. When the
	// row falls to one place its batch leaves, and the slot stays, so `Ignore`
	// never slides under a pointer that just pressed the batch.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- written and read while the row draws; never drives a render
	const batchSlots = new Map<string, string>();
	let batchSlotRow: string | undefined;
	$effect(() => {
		if (unticked && unticked.row !== expandedKey) unticked = undefined;
	});
	// How section links tie the open row's lines, for each fix it offers. A
	// linked copy is written with the line it copies, so the two share a tick.
	const openLinks = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and returned whole
		const byLabel = new Map<string, LinkedPlaces>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and returned whole
		const partners = new Map<Diagnostic, Diagnostic[]>();
		const open = selected?.row.key === expandedKey ? selected : undefined;
		if (!fixBatchLinks || !drawsLyrics || !open || open.row.members.length < 2)
			return { row: undefined, byLabel, partners };
		for (const fix of open.member.fixes ?? []) {
			const links = fixBatchLinks(fix, open.row.members);
			byLabel.set(fix.label, links);
			for (const [place, others] of links.partners) {
				const tied = partners.get(place) ?? [];
				partners.set(place, [...tied, ...others.filter((other) => !tied.includes(other))]);
			}
		}
		return { row: open.row.key, byLabel, partners };
	});
	/** The other listed lines that change with this one, in the row's order. */
	const partnersOf = (row: Decision, member: Diagnostic): Diagnostic[] => {
		const tied = openLinks.row === row.key ? openLinks.partners.get(member) : undefined;
		return tied ? row.members.filter((other) => tied.includes(other)) : [];
	};
	const lineOf = (member: Diagnostic) => lineFor?.(member.from) ?? 0;
	const lineList = (lines: readonly number[]) =>
		lines.length < 2 ? `${lines[0] ?? ''}` : `${lines.slice(0, -1).join(', ')} and ${lines.at(-1)}`;
	/** A tick's name: its line, and the lines a section link changes with it. */
	function tickLabel(row: Decision, member: Diagnostic): string {
		const lines = partnersOf(row, member).map(lineOf);
		const own = `Include line ${lineOf(member)}`;
		if (!lines.length) return own;
		return `${own}, linked with ${lines.length > 1 ? 'lines' : 'line'} ${lineList(lines)}`;
	}
	/**
	 * What the row says about its linked lines, in words: which are ticked as
	 * one, and which line the press also writes that the row does not list.
	 */
	function linkNote(row: Decision): string | undefined {
		if (openLinks.row !== row.key) return undefined;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local membership index
		const told = new Set<Diagnostic>();
		const sets: string[] = [];
		for (const member of row.members) {
			const others = partnersOf(row, member);
			if (told.has(member) || !others.length) continue;
			for (const other of [member, ...others]) told.add(other);
			sets.push(lineList([member, ...others].map(lineOf)));
		}
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local index
		const unlisted = new Map<number, number[]>();
		for (const links of openLinks.byLabel.values()) {
			for (const [place, copies] of links.carried) {
				for (const copy of copies) {
					const line = lineFor?.(copy.from) ?? 0;
					const sources = unlisted.get(line) ?? [];
					if (!sources.includes(lineOf(place))) sources.push(lineOf(place));
					unlisted.set(line, sources);
				}
			}
		}
		const parts = sets.length ? [`Linked lines change together: ${sets.join('; ')}.`] : [];
		for (const [line, sources] of [...unlisted].sort((a, b) => a[0] - b[0]))
			parts.push(
				`Line ${line} is not listed here. It is linked to ${sources.length > 1 ? 'lines' : 'line'} ${lineList(sources.sort((a, b) => a - b))} and changes with ${sources.length > 1 ? 'them' : 'it'}.`
			);
		return parts.length ? parts.join(' ') : undefined;
	}
	/** The lines a fix's press writes beyond the listed ones, for these places. */
	function carriedLines(
		fix: NonNullable<Diagnostic['fixes']>[number],
		places: readonly Diagnostic[]
	): number {
		const carried = openLinks.byLabel.get(fix.label)?.carried;
		if (!carried?.size) return 0;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- counted and dropped
		const lines = new Set<number>();
		for (const place of places)
			for (const copy of carried.get(place) ?? []) lines.add(lineFor?.(copy.from) ?? copy.from);
		return lines.size;
	}
	// A line is out when it or a line tied to it was unticked: the set is one tick.
	const isUnticked = (row: Decision, member: Diagnostic) =>
		unticked?.row === row.key &&
		[member, ...partnersOf(row, member)].some((place) => unticked?.places.includes(rowKey(place)));
	const batchScope = (row: Decision): FixBatchScope | undefined =>
		drawsLyrics
			? { places: row.members, without: row.members.filter((member) => isUnticked(row, member)) }
			: undefined;
	function setTicked(row: Decision, member: Diagnostic, ticked: boolean): void {
		const tied = [member, ...partnersOf(row, member)];
		const keys = tied.map(rowKey);
		const places = (unticked?.row === row.key ? unticked.places : []).filter(
			(place) => !keys.includes(place)
		);
		unticked = { row: row.key, places: ticked ? places : [...places, ...keys] };
		// A tick that moved others says so: the reader pressed one line.
		if (tied.length > 1)
			onAnnounce?.(
				`Lines ${lineList(tied.map(lineOf).sort((a, b) => a - b))} are linked and change together. ${tied.length === 2 ? 'Both' : `All ${tied.length}`} ${ticked ? 'included' : 'left out'}.`
			);
	}
	/** The batch beside a fix of the open row: every listed line still ticked. */
	function batchFor(
		row: Decision,
		diagnostic: Diagnostic,
		fix: NonNullable<Diagnostic['fixes']>[number]
	): FixBatch | undefined {
		if (!fixBatchSize) return undefined;
		// A fix that needs the reader's eye repeats only as the row's leading
		// answer: an alternate with its own batch would be a second `Apply to all`
		// that nothing but its position tells from the first.
		if (fix.kind !== 'safe' && fix !== diagnostic.fixes?.[0]) return undefined;
		const total = fixBatchSize(diagnostic, fix, { places: row.members });
		const scope = batchScope(row);
		const count = scope?.without?.length ? fixBatchSize(diagnostic, fix, scope) : total;
		// A linked copy the row does not list is written with its line, so the
		// button counts it and the row names it in words.
		const batch = describeFixBatch(fix, count, total, {
			count: carriedLines(
				fix,
				row.members.filter((member) => !isUnticked(row, member))
			),
			total: carriedLines(fix, row.members)
		});
		if (batchSlotRow !== row.key) {
			batchSlots.clear();
			batchSlotRow = row.key;
		}
		if (batch) {
			batchSlots.set(fix.label, batch.widest);
			return batch;
		}
		const widest = batchSlots.get(fix.label);
		return widest === undefined ? undefined : { count: 0, label: widest, widest, held: true };
	}
	/** Whether the open row's lines carry a tick: only where a batch reads them. */
	const offersTicks = (row: Decision, diagnostic: Diagnostic) =>
		drawsLyrics &&
		row.members.length > 1 &&
		(diagnostic.fixes ?? []).some((fix) => batchFor(row, diagnostic, fix)?.held === undefined);

	const excerpt = (row: Decision, member: Diagnostic, open: boolean) =>
		lyricExcerpt(
			lyrics?.text ?? '',
			member,
			open || !isUnticked(row, member) ? shownFix(row, member)?.edit.edits : undefined
		);
	/** A press on a listed line opens that place, as the stepper would. */
	function openPlace(row: Decision, member: Diagnostic): void {
		open(row, member);
		onAnnounce?.(placeText(row, row.members.indexOf(member)));
	}
	// The list scrolls inside its own height once a row has more lines than fit,
	// and follows the open place there without moving the panel.
	const followPlace =
		(place: string): Attachment<HTMLElement> =>
		(element) => {
			// Read so the attachment runs again for each place that opens.
			void place;
			const current = element.querySelector<HTMLElement>('[aria-current="true"]');
			if (!current) return;
			const view = element.getBoundingClientRect();
			const box = current.getBoundingClientRect();
			if (box.top < view.top) element.scrollTop += box.top - view.top;
			else if (box.bottom > view.bottom) element.scrollTop += box.bottom - view.bottom;
		};
	/** The widest line number among a row's places, so every line starts on one edge. */
	const lineDigits = (row: Decision) =>
		Math.max(...row.members.map((member) => String(lineFor?.(member.from) ?? '').length));

	/** Each distinct explanation among a row's places, the candidates for its tallest. */
	const explanations = (row: Decision) => [
		...new Set(row.members.map((member) => member.explanation))
	];

	$effect(() => {
		const key = activeKey;
		const currentList = list;
		if (!active || !key || !currentList) return;
		void tick().then(() => {
			const card = Array.from(currentList.children).find(
				(candidate) => candidate.getAttribute('data-diagnostic-key') === key
			);
			if (!(card instanceof HTMLElement)) return;
			// A row taller than the panel aligns its top, so its heading stays in
			// view: `nearest` would push the heading out, and focusing it after a
			// fix would scroll the panel back.
			let port = card.parentElement;
			while (port && port.scrollHeight <= port.clientHeight) port = port.parentElement;
			if (!port) return;
			// A sticky header above the list covers the top of what it scrolls: the
			// tab strip on a narrow desktop, the way back to the list on a phone.
			let covered = 0;
			for (let node: Element = currentList; node !== port; node = node.parentElement!) {
				let header = node.previousElementSibling;
				while (header && getComputedStyle(header).position !== 'sticky')
					header = header.previousElementSibling;
				covered += header?.getBoundingClientRect().height ?? 0;
			}
			const view = port.getBoundingClientRect();
			const box = card.getBoundingClientRect();
			const top = view.top + covered;
			// Like `block: 'nearest'`, but measured from below the header, and a
			// row too tall to fit shows its heading rather than its end.
			if (box.top < top || box.height > view.bottom - top) port.scrollTop += box.top - top;
			else if (box.bottom > view.bottom) port.scrollTop += box.bottom - view.bottom;
		});
	});

	// The last answer on a phone empties a pane that is still scrolled to it, and
	// the pinned way back would cover the sentence that says the review is done.
	const showFromTop: Attachment<HTMLElement> = (element) => {
		if (!focusedOnly) return;
		for (let port = element.parentElement; port; port = port.parentElement) port.scrollTop = 0;
	};

	function open(row: Decision, member: Diagnostic): void {
		collapsedKey = undefined;
		chosenDecision = row.key;
		chosenKey = rowKey(member);
		onNavigate(member);
	}

	function activate(row: Decision): void {
		if (!focusedOnly && expandedKey === row.key) {
			collapsedKey = row.key;
			return;
		}
		open(row, shownMember(row));
	}

	function step(direction: -1 | 1): void {
		const target = rows[currentIndex + direction];
		if (target) open(target, target.members[0]!);
	}

	// Landing on an end disables the button that was pressed, and a disabled
	// button drops focus to the page; the other direction is still a step. It is
	// decided from the target when pressed and carried out once the target is
	// drawn, because on a phone the open place follows a tick later.
	let handoff: { target: string; from: HTMLButtonElement; to: HTMLButtonElement } | undefined;
	$effect(() => {
		const drawn = selected && rowKey(selected.member);
		if (!handoff || drawn !== handoff.target) return;
		const { from, to } = handoff;
		handoff = undefined;
		if (document.activeElement === from) to.focus();
	});

	function stepPlace(direction: -1 | 1, trigger: HTMLButtonElement): void {
		if (!selected) return;
		const { row } = selected;
		const index = place + direction;
		const target = row.members[index];
		if (!target) return;
		const other = Array.from(trigger.parentElement?.querySelectorAll('button') ?? []).find(
			(button) => button !== trigger
		);
		handoff =
			other && (index === 0 || index === row.members.length - 1)
				? { target: rowKey(target), from: trigger, to: other }
				: undefined;
		open(row, target);
		// Announced here and nowhere else, since after a fix the reader has just
		// heard what the fix did; from the target, for the same reason as above.
		onAnnounce?.(placeText(row, index));
	}

	function navigateWithKeyboard(event: KeyboardEvent): void {
		if (
			!active ||
			event.defaultPrevented ||
			!event.altKey ||
			!event.shiftKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.isComposing
		)
			return;
		if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
		const target = event.target;
		if (
			target instanceof Element &&
			target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]')
		)
			return;
		// Pickers own their keyboard interaction even when the pointer opened them
		// without moving focus. Only visible surfaces count, not parked dialogs.
		if (
			Array.from(
				document.querySelectorAll('dialog, [role="dialog"], [role="menu"], [role="listbox"]')
			).some((surface) => surface.getClientRects().length > 0)
		)
			return;
		const direction = event.key === 'ArrowUp' ? -1 : 1;
		if (!rows[currentIndex + direction]) return;
		event.preventDefault();
		step(direction);
	}

	async function runRemovingAction(
		trigger: HTMLButtonElement,
		action: () => void,
		fallbackSelector: string
	): Promise<void> {
		const row = trigger.closest('li');
		const index = row && list ? Array.from(list.children).indexOf(row) : 0;
		const nextKey = row?.nextElementSibling?.getAttribute('data-diagnostic-key');
		// The target may only become stable after the diagnostic disappears, so
		// look it up after the action and its resulting render have settled.
		const panel = trigger.closest('.right-panel');
		action();
		await tick();
		// A press that left its own button in place removed nothing: a fix that
		// showed its line first, or one the editor refused. Focus stays where it
		// is, so the next press lands on the same control, and no heading is
		// focused into view from under the pointer.
		if (trigger.isConnected && !trigger.disabled) return;
		const rows = Array.from(list?.children ?? []);
		const next =
			rows.find((candidate) => candidate.classList.contains('diagnostic-card--expanded')) ??
			rows.find((candidate) => candidate.getAttribute('data-diagnostic-key') === nextKey) ??
			rows[Math.min(index, rows.length - 1)];
		const nextControl = next?.querySelector<HTMLButtonElement>('.diagnostic-list__navigate');
		if (nextControl) {
			nextControl.focus();
			return;
		}
		const fallback = [
			panel?.querySelector<HTMLButtonElement>(fallbackSelector),
			focusedOnly
				? document.querySelector<HTMLButtonElement>('#mobile-review-control')
				: panel?.querySelector<HTMLButtonElement>('#linter-panel-tab')
		].find((control) => control && control.getClientRects().length > 0);

		fallback?.focus();
	}

	function fixAndMoveFocus(action: () => void): void {
		const trigger = document.activeElement;
		if (trigger instanceof HTMLButtonElement && list?.contains(trigger)) {
			void runRemovingAction(trigger, action, '#linter-panel-tab');
		} else action();
	}

	function ignoreAndMoveFocus(diagnostic: Diagnostic, trigger: HTMLButtonElement): void {
		// A phone's way on is back to the list; the ignored toggle sits lower, and
		// focusing it would scroll the pane past its own message.
		const fallback = focusedOnly ? '.mobile-review-back' : '.ignored-rules__toggle';
		void runRemovingAction(trigger, () => onIgnore(diagnostic), fallback);
	}

	function setLanguageAndMoveFocus(language: string, trigger: HTMLButtonElement): void {
		void runRemovingAction(trigger, () => onSetLanguage(language), '#linter-panel-tab');
	}
</script>

<svelte:window onkeydown={navigateWithKeyboard} />

{#if rows.length === 0}
	<div
		class="empty-state diagnostic-list__empty"
		role={emptyState.status ? 'status' : undefined}
		class:diagnostic-list__empty--clean={emptyState.clean}
		class:diagnostic-list__empty--settled={emptyState.settled}
		class:diagnostic-list__empty--waiting={emptyState.waiting}
		{@attach showFromTop}
	>
		{#if emptyState.waiting}
			<BookOpenIcon class="diagnostic-list__empty-mark" aria-hidden="true" />
		{:else if emptyState.settled}
			<ChecksIcon class="diagnostic-list__empty-mark" aria-hidden="true" />
		{:else if emptyState.clean}
			<!-- The check the severity glyphs already use, at reading size and in the
			     success color. `aria-hidden` because the title beside it is the whole
			     of what it says. -->
			<svg
				class="diagnostic-list__empty-mark"
				aria-hidden="true"
				viewBox="0 0 16 16"
				fill="none"
				stroke="currentColor"
				stroke-width="1.6"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				<circle cx="8" cy="8" r="6" />
				<path d="M5.4 8.2 7.2 10l3.4-3.6" />
			</svg>
		{/if}
		<p class="diagnostic-list__empty-title">{emptyState.title}</p>
		<p>{emptyState.detail}</p>
		{@render emptyActions?.()}
	</div>
{:else}
	{#if !overview && rows.length > 1}
		<div
			class="diagnostic-actions diagnostic-list__pager"
			role="group"
			aria-label="Navigate decisions"
		>
			<button
				type="button"
				class="button button--quiet"
				disabled={currentIndex <= 0}
				aria-label="Previous decision"
				aria-keyshortcuts="Alt+Shift+ArrowUp"
				{@attach describeControl(() => ({ label: 'Previous decision', shortcut: 'Alt+Shift+↑' }))}
				onclick={() => step(-1)}
			>
				<CaretUpIcon aria-hidden="true" size={14} weight="bold" />
			</button>
			<span class="diagnostic-list__position" aria-live="polite">
				{currentIndex + 1} of {rows.length}
			</span>
			<button
				type="button"
				class="button button--quiet"
				disabled={currentIndex >= rows.length - 1}
				aria-label="Next decision"
				aria-keyshortcuts="Alt+Shift+ArrowDown"
				{@attach describeControl(() => ({ label: 'Next decision', shortcut: 'Alt+Shift+↓' }))}
				onclick={() => step(1)}
			>
				<CaretDownIcon aria-hidden="true" size={14} weight="bold" />
			</button>
		</div>
	{/if}
	<ol bind:this={list} class="diagnostic-list" aria-label="Document diagnostics">
		{#each rows as row (row.key)}
			{@const diagnostic = shownMember(row)}
			{@const expanded = row.key === expandedKey}
			<!-- Every key makes new row objects. An attachment reads these strings
			     instead, so it lays the panel out again only when its place changed. -->
			{@const listKey = row.key}
			{@const placeKey = `${rowKey(diagnostic)} ${row.members.indexOf(diagnostic)}/${row.members.length}`}
			<li
				data-diagnostic-key={cardKey(diagnostic)}
				hidden={focusedOnly && row.key !== selectedKey}
				class:diagnostic-error={diagnostic.severity === 'error'}
				class:diagnostic-card--expanded={expanded}
				class:diagnostic-card--active={expanded && cardKey(diagnostic) === activeKey}
				class:diagnostic-card--settling={row.members.some((member) => settling?.has(member))}
			>
				<!--
					The row is still the control: the button stretches over the whole
					head, so a press anywhere on the card opens the diagnostic. It no
					longer *contains* the head, because the meta line ends in a link to
					the cited source, and an `<a>` inside a `<button>` is neither valid
					nor reliably pressable. The link lifts above the stretched layer
					instead, and it is the one place on the card that does something else.
				-->
				<div class="diagnostic-list__head">
					<button
						type="button"
						class="diagnostic-list__navigate"
						aria-label={`Go to ${diagnostic.message}`}
						aria-expanded={expanded}
						onclick={() => activate(row)}
					>
						<span class="diagnostic-list__title">{diagnostic.message}</span>
					</button>
					{#if overview && lyrics}
						<!-- A phone's list has no lyrics beside it, so each row says what it is
						     about, where a desktop row says what it is drawn from: the flagged
						     line with its words marked, or the song part a link row would tie.
						     The sources are one tap in, on the open finding. -->
						{@const summary = repeatSummary(lyrics.text, diagnostic)}
						<DiagnosticMeta {diagnostic} {sources} location={row.location} cited={false}>
							{#snippet detail()}
								{#if summary}
									<span class="diagnostic-list__summary">{summary}</span>
								{:else}
									<LyricExcerpt
										parts={lyricExcerpt(lyrics.text, diagnostic)}
										severity={diagnostic.severity}
									/>
								{/if}
							{/snippet}
						</DiagnosticMeta>
					{:else}
						<DiagnosticMeta {diagnostic} {sources} location={row.location} />
					{/if}
					<!-- Under the meta line that counts the places, above the explanation, so
					     its position never depends on how long the explanation is. The
					     buttons come first so the count's width cannot push them. A row that
					     falls to one place keeps the slot while it stays open. -->
					{#if expanded && row.members.length > 1}
						<div class="diagnostic-list__places" role="group" aria-label="Places">
							<button
								type="button"
								class="icon-button button--quiet"
								aria-label="Previous place"
								disabled={place <= 0}
								{@attach describeControl(() => ({ label: 'Previous place' }))}
								onclick={(event) => stepPlace(-1, event.currentTarget)}
							>
								<CaretLeftIcon aria-hidden="true" size={14} weight="bold" />
							</button>
							<button
								type="button"
								class="icon-button button--quiet"
								aria-label="Next place"
								disabled={place >= row.members.length - 1}
								{@attach describeControl(() => ({ label: 'Next place' }))}
								onclick={(event) => stepPlace(1, event.currentTarget)}
							>
								<CaretRightIcon aria-hidden="true" size={14} weight="bold" />
							</button>
							<span>{placeText(row, place)}</span>
						</div>
					{:else if expanded && reserving}
						<!-- As tall as a stepper button on this device: touch screens raise it. -->
						<div class="diagnostic-list__places" aria-hidden="true">
							<span class="icon-button diagnostic-list__slot"></span>
						</div>
					{/if}
					<!-- The words the decision is about, as the document draws their fix,
					     so the card is read in one place. Every place of the row is
					     listed and the open one is marked. The slot keeps the height of
					     the places already answered while the row stays open. -->
					{#if expanded && drawsLyrics}
						{@const ticks = offersTicks(row, diagnostic)}
						{@const linked = ticks ? linkNote(row) : undefined}
						<div
							class="diagnostic-list__lyrics"
							style:min-height={openReserve?.lyrics ? `${openReserve.lyrics.height}px` : undefined}
						>
							<!-- Measured with the sentence under the lines, so the reserve keeps
							     its room once the linked lines are answered. -->
							<div {@attach reserving && measure(listKey, 'lyrics', boxHeight, placeKey)}>
								<ol
									aria-label={row.members.length > 1 ? 'Lyric lines' : 'Lyric line'}
									style:--lyric-line-digits={lineDigits(row)}
									{@attach followPlace(placeKey)}
								>
									{#each row.members as member (rowKey(member))}
										{@const line = lineFor?.(member.from)}
										<li aria-current={row.members.length > 1 && member === diagnostic}>
											{#if row.members.length > 1 && line !== undefined}
												{#if ticks}
													<input
														type="checkbox"
														class="diagnostic-list__lyric-tick"
														aria-label={tickLabel(row, member)}
														checked={!isUnticked(row, member)}
														onchange={(event) =>
															setTicked(row, member, event.currentTarget.checked)}
													/>
												{/if}
												<button
													type="button"
													class="diagnostic-list__lyric-jump"
													aria-label={`Show line ${line}`}
													onclick={() => openPlace(row, member)}
												>
													<span class="diagnostic-list__lyric-line">{line}</span>
												</button>
											{/if}
											<LyricExcerpt
												parts={excerpt(row, member, member === diagnostic)}
												severity={member.severity}
											/>
										</li>
									{/each}
								</ol>
								<!-- In words, under the lines it speaks of: a tick that moves
								     another, or a line the press writes that is not listed, is
								     never left to be found out. -->
								{#if linked}
									<p class="diagnostic-list__linked">{linked}</p>
								{/if}
							</div>
						</div>
					{/if}
				</div>
				{#if expanded}
					<div
						class="diagnostic-list__body"
						style:min-height={openReserve?.explanation && openReserve.actions
							? `${openReserve.explanation.height + openReserve.actions.height}px`
							: undefined}
						style:--diagnostic-list-explanation-reserve={openReserve?.explanation
							? `${openReserve.explanation.height}px`
							: undefined}
						{@attach reserving && measure(listKey, 'actions', belowExplanation, placeKey)}
					>
						<!-- One place's card at a time, keyed by that place's row identity so
						     another place never inherits its controls. -->
						{#key rowKey(diagnostic)}
							<DiagnosticDetails
								{diagnostic}
								onChooseHeader={() => onChooseHeader(diagnostic)}
								onAssignPerformers={canAssignPerformers(diagnostic)
									? () => onAssignPerformers(diagnostic)
									: undefined}
								onLinkSections={onLinkSections ? () => onLinkSections(diagnostic) : undefined}
								onReviewConversion={onReviewConversion
									? () => onReviewConversion(diagnostic)
									: undefined}
								onSetLanguage={setLanguageAndMoveFocus}
								onPreviewFix={(fix) => {
									reached = { row: row.key, label: fix.label };
									onPreviewFix(diagnostic, fix);
								}}
								{onCancelPreview}
								onApplyFix={(fix) => fixAndMoveFocus(() => onApplyFix(diagnostic, fix))}
								fixBatchSize={fixBatchSize ? (fix) => fixBatchSize(diagnostic, fix) : undefined}
								fixBatch={drawsLyrics && fixBatchSize
									? (fix) => batchFor(row, diagnostic, fix)
									: undefined}
								onApplyFixBatch={onApplyFixBatch
									? (fix) =>
											fixAndMoveFocus(() => onApplyFixBatch?.(diagnostic, fix, batchScope(row)))
									: undefined}
								onPreviewFixBatch={onPreviewFixBatch
									? (fix) => {
											reached = { row: row.key, label: fix.label };
											onPreviewFixBatch(diagnostic, fix, batchScope(row));
										}
									: undefined}
								onIgnore={(trigger) => ignoreAndMoveFocus(diagnostic, trigger)}
							/>
						{/key}
					</div>
					<!-- Every place's explanation at this width, stacked in one cell so the
					     cell is as tall as the tallest. The text is drawn from an attribute,
					     so none of it reaches the page's text or the accessibility tree. -->
					{#if reserving}
						<div
							class="diagnostic-list__reserve"
							aria-hidden="true"
							{@attach measure(listKey, 'explanation', boxHeight, placeKey)}
						>
							{#each explanations(row) as text (text)}
								<p class="diagnostic-explanation" data-text={text}></p>
							{/each}
						</div>
					{/if}
				{/if}
			</li>
		{/each}
	</ol>
{/if}

<style>
	/* Rows run to the column's edge, prose sits on the panel's text column. */
	:global(.linter-panel) > .empty-state {
		padding: var(--space-2) var(--panel-inset) var(--space-4);
		margin: 0;
	}
	/* One short title naming the state, one muted line saying why and what to do.
	   Prose only: the bare panel canvas is the surface, not a box. */
	.diagnostic-list__empty {
		display: grid;
		gap: var(--space-1);
	}

	/* An empty or completed review should feel settled, not like a missing list.
	   Filtered findings stay beside their filters; the three resting states share
	   a composed, unboxed message. Set-aside findings remain distinct from clean. */
	.diagnostic-list__empty--clean,
	.diagnostic-list__empty--settled,
	.diagnostic-list__empty--waiting {
		flex: 1;
		/* Center against the panel, not a prose-width box parked at its left edge. */
		max-width: none;
		align-content: center;
		justify-items: center;
		gap: var(--space-2);
		text-align: center;
	}

	.diagnostic-list__empty p {
		margin: 0;
		max-width: var(--measure-prose);
		font-size: var(--font-size-sm);
		line-height: var(--line-height-body);
		white-space: pre-line;
	}

	/* Global because two of the three marks are icon components, which render
	   their own `<svg>`. */
	.diagnostic-list__empty :global(.diagnostic-list__empty-mark) {
		width: var(--space-8);
		height: var(--space-8);
		margin-bottom: var(--space-4);
		color: var(--color-text-muted);
	}

	.diagnostic-list__empty--clean :global(.diagnostic-list__empty-mark) {
		color: var(--color-success);
	}

	.diagnostic-list__empty .diagnostic-list__empty-title {
		color: var(--color-text);
		font-size: var(--font-size-xl);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-heading);
		line-height: var(--line-height-tight);
	}

	/* The pager steps through the list from the heading's row, at its far end,
	   the way an issue tracker counts `3 / 84` beside the title it pages: two
	   arrows around a tabular position that holds its width as the count
	   changes. The words stay in the accessible name and the tooltip names the
	   keystroke. Inside an opened phone finding there is no heading, so it rides
	   the row of the way back to the list instead. */
	.diagnostic-list__pager {
		gap: var(--space-0-5);
	}
	:global(.linter-panel:not(.linter-panel--focused)) > .diagnostic-list__pager {
		position: absolute;
		top: calc(
			var(--space-5) + (var(--font-size-lg) * var(--line-height-tight) - var(--pager-step)) / 2
		);
		right: var(--panel-inset);
		z-index: 1;
	}
	/* Pinned with that row, so a long finding scrolls under both. It takes the
	   row's own height back, so the finding starts where the row ends. */
	:global(.linter-panel--focused) > .diagnostic-list__pager {
		position: sticky;
		top: var(--space-2);
		z-index: 1;
		height: var(--pager-step);
		margin: calc(-1 * var(--pager-step)) var(--panel-inset) 0;
		align-self: flex-end;
		flex: none;
	}
	.diagnostic-list__pager > :global(.button) {
		width: var(--pager-step);
		min-height: var(--pager-step);
		padding: 0;
	}
	.diagnostic-list__pager :global(svg) {
		flex: none;
	}
	.diagnostic-list__position {
		min-width: var(--pager-position);
		color: var(--color-text-muted);
		font-size: var(--font-size-xs);
		font-weight: var(--font-weight-medium);
		font-variant-numeric: tabular-nums;
		text-align: center;
	}
	/* Findings sit a hair inside the column's edge and separate by a breath of
	   space; only the open finding takes depth. A row's padding makes up the rest
	   of the panel inset, so its words start on the panel's text column. */
	.diagnostic-list {
		--row-inset: calc(var(--panel-inset) - var(--space-1));
		display: grid;
		margin: 0;
		padding: var(--space-1) var(--space-1) var(--space-3);
		gap: var(--space-0-5);
		list-style: none;
	}
	/* Resting findings read as a list. The open finding is the one surface with
	   an independent decision, so only it takes a fill and elevation. */
	.diagnostic-list > li {
		position: relative;
		border: 0;
		border-radius: var(--radius-panel);
		background: transparent;
	}

	.diagnostic-list > li.diagnostic-card--expanded,
	.diagnostic-list > li.diagnostic-card--active {
		z-index: 1;
		margin-block: var(--space-1-5);
		background: var(--color-surface);
		box-shadow: var(--shadow-raised);
	}
	/* A row the bulk command is about to settle, while that command is reached
	   for: a drawn frame and a tint, so the rows it answers stand out from the
	   ones it leaves. An outline, so nothing is measured again and no row moves;
	   the open card keeps its own surface inside the frame. */
	.diagnostic-list > li.diagnostic-card--settling {
		outline: calc(2 * var(--border-width)) solid var(--color-accent);
		outline-offset: calc(-2 * var(--border-width));
	}
	.diagnostic-list > li.diagnostic-card--settling:not(.diagnostic-card--expanded) {
		background: var(--color-accent-soft);
	}

	/* The open finding is the window's current decision, so it carries the
	   accent: a rail down its leading edge, the shape cue that survives without
	   the color, beside the raise that already marks it. */
	.diagnostic-list > li.diagnostic-card--expanded::before {
		content: '';
		position: absolute;
		inset-block: var(--space-3);
		inset-inline-start: 0;
		width: calc(3 * var(--border-width));
		border-radius: 0 var(--radius-xs) var(--radius-xs) 0;
		background: var(--color-accent);
		pointer-events: none;
	}

	/* The depth answers a press, so it arrives at the control tier's rate rather
	   than snapping. Only the tone, the shadow and the seams ease. The card's own
	   expansion stays instant, because a height between two documents' worth of
	   content has no honest intermediate frame. */
	@keyframes rail-grow {
		from {
			scale: 1 0;
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		.diagnostic-list > li.diagnostic-card--expanded::before {
			animation: rail-grow var(--duration-medium) var(--ease-out-quart);
		}
		.diagnostic-list > li {
			transition:
				background-color var(--duration-fast) var(--ease-out-quart),
				box-shadow var(--duration-fast) var(--ease-out-quart),
				border-color var(--duration-fast) var(--ease-out-quart);
		}
	}

	/* The head (not the list item) carries the card's padding: there is no dead
	   margin around the heading where a press lands on nothing. It is deliberately
	   unpositioned: the stretched press layer below resolves against the row, so a
	   containing block here would stop it at the head's own bottom edge. */
	.diagnostic-list__head {
		border-radius: inherit;
		display: grid;
		padding: var(--space-2-5) var(--row-inset);
		gap: var(--space-1);
		justify-items: start;
	}

	/* Expanded, the head hands off to the details below it, so its bottom padding
	   becomes the seam between the two rather than a second full inset. */
	.diagnostic-card--expanded > .diagnostic-list__head {
		padding-top: var(--space-3);
		padding-bottom: var(--space-2);
	}

	/*
	 * The card's whole face is still the control, but the button no longer contains
	 * it: the meta line ends in a link to the cited source, and an `<a>` inside a
	 * `<button>` is neither valid nor reliably pressable. The button holds the
	 * message and stretches its hit area over the whole *row* instead (the head,
	 * the explanation under it, and the slack beside the actions), so a press
	 * anywhere on the card that is not aimed at something else opens the diagnostic.
	 */
	.diagnostic-list__navigate {
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-text);
		text-align: start;
	}

	.diagnostic-list__navigate::after {
		content: '';
		position: absolute;
		inset: 0;
	}

	/* Whatever does something else rides above the stretched layer and takes its own
	   press: the citation, its disclosure, and every decision in the expanded card
	   (lifted by `DiagnosticDetails.svelte`). The buttons and not the row they sit
	   in: lifting `.diagnostic-actions` would make the whole band dead, and the
	   slack beside the last control is card. */
	.diagnostic-list__head :global(.source-citation),
	.diagnostic-list__head :global(.diagnostic-meta__disclosure) {
		z-index: 1;
	}

	/* A z-index only counts on a positioned box, and only the citation brings its
	   own. */
	.diagnostic-list__head :global(.diagnostic-meta__disclosure) {
		position: relative;
	}

	/*
	 * Hover and focus belong to the whole head, because that is what the press
	 * target covers. Reading them off the button alone would light up only the
	 * message. Hovering the citation deliberately does not raise the row: the
	 * pointer is over the link, and the link is where the press would land.
	 */
	.diagnostic-list
		> li:not(.diagnostic-card--expanded)
		.diagnostic-list__head:has(.diagnostic-list__navigate:hover) {
		background: var(--color-control-hover);
	}

	/* Inset, because a full-bleed row's ring would otherwise be drawn over the
	   hairline into the neighbouring card. */
	.diagnostic-list__head:has(.diagnostic-list__navigate:focus-visible) {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: var(--focus-ring-offset);
	}

	.diagnostic-list__navigate:focus-visible {
		outline: none;
	}

	.diagnostic-list__title {
		font-weight: var(--font-weight-medium);
		line-height: var(--line-height-ui);
	}
	.diagnostic-card--expanded .diagnostic-list__title {
		font-weight: var(--font-weight-semibold);
	}

	.diagnostic-list__summary {
		color: var(--color-text);
		font-size: var(--font-size-sm);
		font-weight: var(--font-weight-medium);
	}

	.diagnostic-list__places {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
		font-variant-numeric: tabular-nums;
	}

	.diagnostic-list__places > span {
		margin-inline-start: var(--space-1);
	}

	.diagnostic-list__places > .diagnostic-list__slot {
		margin: 0;
		visibility: hidden;
	}

	/* Lyric text in the lyrics' own face on the card's surface, with no box of
	   its own: the open row is already the one raised surface. */
	.diagnostic-list__lyrics {
		justify-self: stretch;
		margin-block: var(--space-1);
	}

	/* Ten lines and a cut eleventh, which says there are more: a row with many
	   places scrolls its lines here, so the fix stays within reach below them. */
	.diagnostic-list__lyrics ol {
		--lyric-line-step: calc(var(--font-size-md) * var(--line-height-body));
		display: grid;
		max-height: calc(10.5 * (var(--lyric-line-step) + var(--space-1)));
		margin: 0;
		padding: 0;
		gap: var(--space-1);
		overflow-y: auto;
		overscroll-behavior: contain;
		list-style: none;
	}

	/* What a section link does to the ticks above it, said once and quietly. */
	.diagnostic-list__linked {
		margin: var(--space-2) 0 0;
		color: var(--color-text-muted);
		font-size: var(--font-size-sm);
		line-height: var(--line-height-ui);
	}

	/* A row with several places: a tick where a batch reads the lines, the line
	   number, then the line. The whole line is the press that opens its place,
	   so it lifts over the card's own hit layer. The open place is the one the
	   single fix acts on, marked by a filled number. */
	.diagnostic-list__lyrics li {
		position: relative;
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		border-radius: var(--radius-xs);
	}

	.diagnostic-list__lyrics li:has(.diagnostic-list__lyric-jump) {
		z-index: 1;
	}

	.diagnostic-list__lyrics li > :global(.lyric-excerpt) {
		flex: 1;
		min-width: 0;
	}

	.diagnostic-list__lyric-jump {
		flex: none;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}

	.diagnostic-list__lyric-jump::after {
		position: absolute;
		inset: 0;
		content: '';
	}

	.diagnostic-list__lyrics li:has(.diagnostic-list__lyric-jump:hover) {
		background: var(--color-control-hover);
	}

	.diagnostic-list__lyric-jump:focus-visible {
		outline: none;
	}

	.diagnostic-list__lyrics li:has(.diagnostic-list__lyric-jump:focus-visible) {
		outline: var(--focus-ring-width) solid var(--color-focus);
		outline-offset: calc(-1 * var(--focus-ring-width));
	}

	/* Pinned to the first line of a lyric that wraps, and above the line's own
	   press. */
	.diagnostic-list__lyric-tick {
		position: relative;
		z-index: 1;
		flex: none;
		align-self: flex-start;
		width: var(--space-4);
		height: var(--space-4);
		/* The shared field rules give every input a text field's height, padding
		   and ring; a tick box takes none of them. */
		min-height: var(--space-4);
		padding: 0;
		margin: calc((var(--lyric-line-step) - var(--space-4)) / 2) 0 0;
		box-shadow: none;
		accent-color: var(--color-accent);
	}

	.diagnostic-list__lyric-line {
		display: inline-block;
		box-sizing: content-box;
		min-width: calc(var(--lyric-line-digits, 1) * 1ch);
		padding: 0 var(--space-1);
		border-radius: var(--radius-xs);
		color: var(--color-text-muted);
		font-size: var(--font-size-xs);
		font-variant-numeric: tabular-nums;
		line-height: var(--line-height-ui);
		text-align: end;
	}

	.diagnostic-list__lyrics li[aria-current='true'] .diagnostic-list__lyric-line {
		background: var(--color-fill-strong);
		color: var(--color-text);
		font-weight: var(--font-weight-semibold);
	}

	/* A finger needs the whole line, and room around the tick. */
	@media (pointer: coarse) {
		.diagnostic-list__lyrics li:has(.diagnostic-list__lyric-jump) {
			min-height: var(--control-height-touch);
			align-items: center;
		}

		.diagnostic-list__lyric-tick {
			align-self: center;
			width: var(--space-5);
			height: var(--space-5);
			min-height: var(--space-5);
			margin: 0 var(--space-2);
		}
	}

	.diagnostic-list__body :global(.diagnostic-explanation) {
		min-height: var(--diagnostic-list-explanation-reserve);
	}

	/* Laid out against the same width as the explanation it measures (the
	   details' inline inset) and kept out of the row's flow and hit area. */
	.diagnostic-list__reserve {
		position: absolute;
		top: 0;
		display: grid;
		inset-inline: var(--row-inset);
		visibility: hidden;
		pointer-events: none;
	}

	.diagnostic-list__reserve > p {
		grid-area: 1 / 1;
	}

	.diagnostic-list__reserve > p::before {
		content: attr(data-text);
	}

	.diagnostic-list__places > button {
		position: relative;
		z-index: 1;
	}

	/* Keep this query aligned with PHONE_WORKSPACE_QUERY. An opened finding is
	   the task view's whole content, so it sheds the card's depth. */
	@media (pointer: coarse) and (max-width: 68rem) {
		:global(.linter-panel--focused) .diagnostic-list > li {
			background: transparent;
			box-shadow: none;
			padding-inline: 0;
		}

		.diagnostic-list > li[hidden] {
			display: none;
		}
	}
</style>
