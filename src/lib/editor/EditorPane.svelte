<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type {
		AtomicDocumentEdit,
		Diagnostic,
		DiagnosticFix,
		EditorSnapshot,
		LanguagePack,
		PerformerId,
		Section,
		StyleSlot,
		TextRange
	} from '#lib/core/types.js';
	import {
		resolveLegendAssignment,
		type LegendAssignmentResolution
	} from '#lib/performers/legend-assignment.js';
	import {
		assignVoiceGroup,
		assignVoiceLegend,
		assignmentNeedsSectionVoice,
		assignmentSelectionRange,
		unknownVoiceOffers
	} from '#lib/performers/transform.js';
	import type { CreateLyricEditorOptions, LyricEditorInstance } from './create-editor.js';
	import type {
		EditorPaneProps,
		LyricEditorCallbacks,
		ScreenRect,
		SectionHeaderChoice,
		SelectionAnchor
	} from './contracts.js';
	import {
		activateDiagnostic,
		anchorPlacement,
		applyPerformerPicker,
		applyWholeSection,
		askSectionVoice,
		keepOnlyHere,
		beginLegendAssignment,
		cachedAnchorRect,
		cancelPerformerPicker,
		closeOverlay,
		closedOverlaySession,
		dismissDiagnostic,
		finishPerformerAssignment,
		forgetDismissedSelection,
		openClues,
		openPerformerPicker,
		openSectionPicker,
		openSectionTagPicker,
		overlayRange,
		releaseUnanchoredDiagnostic,
		reportSelectionAnchor,
		type LegendTarget,
		type OverlaySession
	} from './overlay-state.js';
	import type DiagnosticPopoverComponent from './overlays/DiagnosticPopover.svelte';
	import type PerformerPickerComponent from './overlays/PerformerPicker.svelte';
	import type SectionPickerComponent from './overlays/SectionPicker.svelte';
	import type SectionTagPickerComponent from './overlays/SectionTagPicker.svelte';
	import type UnclearCluesComponent from './overlays/UnclearClues.svelte';
	import { conversionForState } from './extensions/conversion-state.js';
	import { stanzaOutline, stanzaRowAt, taggedSections } from '#lib/conversion/stanzas.js';
	import { sectionTypeLabel, type SectionType } from '#lib/conversion/section-types.js';
	import type { ConversionAction } from '#lib/conversion/index.js';
	import LazyContent from '#lib/interaction/LazyContent.svelte';
	import PendingEditorOverlay from './overlays/PendingEditorOverlay.svelte';
	import { repeatedSectionName } from './overlays/section-picker.js';
	import { linkingSectionNames } from './section-links.js';

	/** What `createPerformerEdit` takes, read off the contract rather than restated here. */
	type PerformerChoice = Parameters<NonNullable<LyricEditorCallbacks['createPerformerEdit']>>[0];
	type UnknownVoiceChoice = Parameters<
		NonNullable<LyricEditorCallbacks['createUnknownVoiceEdit']>
	>[0];

	let {
		initialText,
		initialConversion,
		initialConversionRecovery,
		initialSelection,
		initialRevision = 0,
		context,
		callbacks,
		handle = $bindable(),
		onready,
		onerror,
		ondestroyed,
		sectionGhosts = true,
		autoHeight = false,
		windowFind = true,
		unclearClues = false,
		diagnosticsInPanel = false
	}: EditorPaneProps = $props();
	let host: HTMLDivElement;
	let startupError = $state(false);
	let editor = $state.raw<LyricEditorInstance | undefined>();
	let selectionAnchor = $state<SelectionAnchor | undefined>();
	// Every overlay this pane can show lives in one discriminated value, so the
	// legal combinations are the variants themselves rather than an unwritten
	// agreement between separate flags. All transitions live in overlay-state.ts.
	let session = $state<OverlaySession>(closedOverlaySession());
	let lastRevision = untrack(() => initialRevision);
	let lastProfile = untrack(() => initialConversion?.profile ?? context.profile ?? 'genius');
	// Bumped on editor scroll so anchored overlays recompute their coordinates
	// and stay attached to their line instead of floating in the viewport.
	let scrollTick = $state(0);
	// The scroll position (tick) at which the cached selection anchor rect was
	// captured; after scrolling, the rect must be recomputed from the document.
	let selectionAnchorTick = 0;

	const overlay = $derived(session.overlay);
	let overlaysRequested = $state(false);
	let focusedPendingOverlay = $state.raw<OverlaySession['overlay']>();
	const hasOverlay = $derived(
		overlay.kind !== 'none' && !(overlay.kind === 'diagnostic' && diagnosticsInPanel)
	);
	$effect(() => {
		if (hasOverlay) overlaysRequested = true;
	});
	function dismissPendingOverlay(restoreFocus: boolean): void {
		clearFixPreview();
		session = overlay.kind === 'performer' ? cancelPerformerPicker(session) : closeOverlay(session);
		if (restoreFocus) returnFocus();
	}

	// One anchor per pane: the open overlay names its range, and the cache
	// invariant is applied once here instead of per overlay in the markup.
	const anchorRange = $derived(overlayRange(overlay));
	const overlayAnchor = $derived(anchorRange ? anchorRect(anchorRange) : undefined);
	const overlayPlacement = $derived(
		anchorRange
			? anchorPlacement(selectionAnchor, anchorRange, roomiestSide(overlayAnchor))
			: 'above'
	);

	/**
	 * Which side of a measured rect has room, for a card no reported selection
	 * anchor describes, such as a diagnostic opened from the keyboard. The same
	 * comparison `selectionAnchorForView` makes, so a card that opens from the
	 * pointer and one that opens from the keyboard land on the same side.
	 */
	function roomiestSide(rect: ScreenRect | undefined): 'above' | 'below' {
		if (!rect) {
			return 'above';
		}
		const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
		return rect.top > viewportHeight - rect.bottom ? 'above' : 'below';
	}

	// The variants are projected here rather than narrowed with `{@const}` in the
	// branches: a derived that belongs to the component outlives the block effect
	// the overlay's own callbacks fire from.
	const performerOverlay = $derived(overlay.kind === 'performer' ? overlay : undefined);
	const sectionOverlay = $derived(overlay.kind === 'section' ? overlay : undefined);
	const sectionTagOverlay = $derived(overlay.kind === 'sectionTag' ? overlay : undefined);
	const cluesOverlay = $derived(overlay.kind === 'clues' ? overlay : undefined);
	const diagnosticOverlay = $derived(overlay.kind === 'diagnostic' ? overlay : undefined);
	const legend = $derived(performerOverlay?.legend);
	const pendingVoice = $derived(performerOverlay?.pendingVoice);
	const sectionVoice = $derived(performerOverlay?.sectionVoice);
	// The section a question about more than the selection is asking about: the
	// one a bare caret named, or the one whose remaining lyrics step two is
	// about. Named as the Linking panel names it, so `Chorus 2` here is the
	// `Chorus 2` there.
	const questionSection = $derived.by((): Section | undefined => {
		const current = performerOverlay;
		if (!current || (!current.sectionVoice && !current.pendingVoice && !needsSectionVoice())) {
			return undefined;
		}
		// The editor's own parse first: it is the one the caret's section was
		// read from, and the host's copy arrives a tick behind an edit.
		const sections = (editor?.handle.getSnapshot().parsed ?? context.parsed)?.sections ?? [];
		return current.sectionVoice
			? sections.find((section) => section.from === current.sectionVoice?.sectionFrom)
			: sections.find(
					(section) =>
						section.header && section.from <= current.range.from && current.range.to <= section.to
				);
	});
	const questionSectionName = $derived.by(() => {
		const header = questionSection?.header;
		const parsed = editor?.handle.getSnapshot().parsed ?? context.parsed;
		return header && parsed ? linkingSectionNames(parsed).get(header.from) : undefined;
	});
	// Where that section is on screen, for a card that must open clear of it.
	// Step one is about the selection alone and stays right beside it.
	const questionSectionRect = $derived.by((): ScreenRect | undefined => {
		// Depend on scrollTick: scrolling moves the section and the card with it.
		void scrollTick;
		const section = questionSection;
		const view = editor?.view;
		if (!section || !view || !(sectionVoice || pendingVoice)) return undefined;
		const last = section.lines.at(-1);
		const length = view.state.doc.length;
		const top = view.documentTop + view.lineBlockAt(Math.min(section.from, length)).top;
		const bottom =
			view.documentTop + view.lineBlockAt(Math.min(last?.to ?? section.to, length)).bottom;
		const frame = view.dom.getBoundingClientRect();
		return {
			left: frame.left,
			right: frame.right,
			top,
			bottom,
			width: frame.width,
			height: Math.max(0, bottom - top)
		};
	});
	// The words step one was about, on one line, for the card to quote back.
	const firstAnswer = $derived.by(() => {
		const current = performerOverlay;
		if (!current?.pendingVoice) return undefined;
		const text = editor?.handle.getSnapshot().text ?? context.parsed?.text ?? '';
		const range = assignmentRangeFor(current.range);
		const quote = text
			.slice(range.from, range.to)
			.replace(/<\/?[bi]>/giu, '')
			.replace(/\s*\n\s*/gu, ' / ')
			.trim();
		return {
			performerIds: current.pendingVoice,
			quote: quote.length > 80 ? `${quote.slice(0, 79).trimEnd()}…` : quote
		};
	});
	// Whether applying will need a second step. Read before the press so the
	// button can say `Next` rather than promising an assignment and then asking
	// another question. The legend flow's first step does the same.
	//
	// A function reading the session state directly, rather than a `$derived` over
	// the projections above: the press that consumes it arrives from inside the
	// picker's own `{#key}` block, and that block is being torn down as the
	// handler runs. The answer has to come from the state, not from a cache the
	// dying effect owns.
	function needsSectionVoice(): boolean {
		const current = session.overlay;
		return (
			context.profile !== 'musixmatch' &&
			current.kind === 'performer' &&
			!current.legend &&
			!current.pendingVoice &&
			!current.sectionVoice &&
			context.parsed !== undefined &&
			assignmentNeedsSectionVoice(context.parsed, {
				anchor: current.range.from,
				head: current.range.to
			})
		);
	}
	// The unknown-voice answers this selection could take, read from the same
	// transform that will honour them (`unknownVoiceOffers`), so a chip drawn
	// here is an assignment that will not refuse when pressed. Only the plain
	// selection flow offers them: the legend flow is already naming a known
	// voice, and step two's question is about the section's plain lyrics, which
	// an unknown cannot answer: nothing would be written for it.
	//
	// A function for the same reason `needsSectionVoice` is one: the press that
	// consumes it arrives from inside the picker's own `{#key}` block.
	function unknownVoiceOffer(): ReturnType<typeof unknownVoiceOffers> {
		const current = session.overlay;
		if (
			current.kind !== 'performer' ||
			current.legend ||
			current.pendingVoice ||
			current.sectionVoice ||
			context.parsed === undefined
		) {
			return { existingSlots: [], canAllocateNew: false };
		}
		if (context.profile === 'musixmatch') return { existingSlots: [], canAllocateNew: true };
		return unknownVoiceOffers(context.parsed, {
			anchor: current.range.from,
			head: current.range.to
		});
	}

	// The step counter belongs to the two-voice flow only. A styled-only section
	// names one voice, and the prompt says up front that its markup goes with the
	// assignment. The picker is where that consequence is agreed to.
	// The step is carried beside the question rather than written into it: the
	// picker draws it as a bar under the words, so `· 1 of 2` in the string would
	// be the same fact twice and would change the question's width at every step.
	const legendPrompt = $derived(
		legend
			? legend.promoteToPlain
				? { text: 'Section voice · formatting removed' }
				: legend.step === 'section'
					? { text: 'General section voice', step: 1, stepCount: 2 }
					: { text: 'Styled passage', step: 2, stepCount: 2 }
			: sectionVoice
				? { text: `Who sings ${questionSectionName ?? 'this section'}?` }
				: pendingVoice
					? {
							text: `Who sings the rest of ${questionSectionName ?? 'this section'}?`,
							step: 2,
							stepCount: 2
						}
					: needsSectionVoice()
						? { text: 'Who sings this?', step: 1, stepCount: 2 }
						: undefined
	);

	const fallbackLanguagePack = $derived<LanguagePack>(
		context.languagePack ?? {
			tag: context.language,
			displayName: context.language,
			policy: 'unreviewed',
			headers: [],
			sourceIds: [],
			reviewed: false
		}
	);

	// The range the assignment would actually rewrite, the transform's own
	// reading of the selection (whitespace trimmed, a lone parenthetical shrunk
	// inside its parens, a caret grown to its line) rather than a second opinion
	// read off the raw range. The chips lit on open are part of what Apply
	// writes, so they are derived against what Apply will touch. The raw range
	// stands in only while the shell's parse has not arrived.
	function assignmentRangeFor(range: TextRange): TextRange {
		if (context.parsed === undefined) {
			return range;
		}
		return (
			assignmentSelectionRange(context.parsed, { anchor: range.from, head: range.to }) ?? range
		);
	}

	function performerIdsForRange(range: TextRange): PerformerId[] {
		const performerIds: PerformerId[] = [];
		for (const voiceRange of context.voiceGroups ?? []) {
			if (voiceRange.legend || voiceRange.from >= range.to || range.from >= voiceRange.to) {
				continue;
			}
			for (const performerId of voiceRange.group.performerIds) {
				if (!performerIds.includes(performerId)) {
					performerIds.push(performerId);
				}
			}
		}
		return context.performers
			.filter((performer) => performerIds.includes(performer.id))
			.map((performer) => performer.id);
	}

	function canRemoveFormattingForRange(range: TextRange): boolean {
		if (context.profile === 'musixmatch') return false;
		return (context.voiceGroups ?? []).some(
			(voiceRange) =>
				!voiceRange.legend &&
				voiceRange.group.styleSlot !== 1 &&
				voiceRange.from < range.to &&
				range.from < voiceRange.to
		);
	}

	function rectForRange(range: TextRange): ScreenRect {
		const start = editor?.view.coordsAtPos(range.from, 1);
		const end = editor?.view.coordsAtPos(range.to, -1);
		const fallback = host.getBoundingClientRect();
		const left = Math.min(start?.left ?? fallback.left + 12, end?.left ?? fallback.left + 12);
		const top = Math.min(start?.top ?? fallback.top + 12, end?.top ?? fallback.top + 12);
		const right = Math.max(start?.right ?? left, end?.right ?? left);
		const bottom = Math.max(start?.bottom ?? top, end?.bottom ?? top);
		return {
			left,
			top,
			right,
			bottom,
			width: Math.max(0, right - left),
			height: Math.max(0, bottom - top)
		};
	}

	function anchorRect(range: TextRange): ScreenRect {
		// Depend on scrollTick: scrolling must recompute every anchored overlay.
		const tick = scrollTick;
		return (
			cachedAnchorRect(selectionAnchor, range, tick, selectionAnchorTick) ?? rectForRange(range)
		);
	}

	function performerIdsForSlot(sectionFrom: number, styleSlot: StyleSlot): PerformerId[] {
		const section = editor?.handle
			.getSnapshot()
			.parsed.sections.find((candidate) => candidate.from === sectionFrom);
		const header = section?.header;
		if (!header) {
			return [];
		}
		const group = (context.voiceGroups ?? []).find(
			(candidate) =>
				candidate.legend &&
				candidate.group.styleSlot === styleSlot &&
				header.from <= candidate.from &&
				candidate.to <= header.to
		);
		return group ? [...group.group.performerIds] : [];
	}

	function legendResolution(diagnostic: Diagnostic): LegendAssignmentResolution {
		const parsed = editor?.handle.getSnapshot().parsed;
		return parsed
			? resolveLegendAssignment(parsed, diagnostic)
			: { status: 'unavailable', reason: 'not-applicable' };
	}

	function legendTarget(diagnostic: Diagnostic): LegendTarget | undefined {
		const resolution = legendResolution(diagnostic);
		return resolution.status === 'available' ? resolution.target : undefined;
	}

	// The same action the linter panel's card offers for a headerless section,
	// reached from the popover instead: the picker opens over the section the
	// diagnostic named, replacing the card that asked for it.
	function startHeaderChoice(diagnostic: Diagnostic): void {
		internalCallbacks().onSectionHeaderRequest({
			range: { from: diagnostic.from, to: diagnostic.to },
			prefer: 'above'
		});
	}

	// Every primary and related range is one occurrence's header. Keep the exact
	// occurrence that opened the diagnostic: falling back to `diagnostic.from`
	// here made Manage linking call the first copy “this section” even when the
	// user reached the card from a later copy's underline.
	function startSectionLink(diagnostic: Diagnostic, occurrence?: TextRange): void {
		const range = occurrence ?? { from: diagnostic.from, to: diagnostic.to };
		internalCallbacks().onSectionLinkRequest?.({
			range,
			prefer: 'above'
		});
	}

	function startLegendAssignment(diagnostic: Diagnostic): void {
		const resolution = legendResolution(diagnostic);
		// Both surfaces hide the action when it cannot run, so this is the race:
		// the document changed between the card rendering and the click.
		if (resolution.status === 'unavailable') {
			callbacks.onAnnouncement(
				resolution.reason === 'no-header'
					? 'This section needs a header before its performers can be assigned here.'
					: resolution.reason === 'needs-plain-lyrics'
						? 'This section needs plain lyrics before a second styled voice can be assigned here.'
						: 'This styled passage no longer needs a performer assignment.'
			);
			return;
		}
		const target = resolution.target;
		session = beginLegendAssignment(
			session,
			{ from: diagnostic.from, to: diagnostic.to },
			{
				...target,
				// Nothing to differentiate from means nothing to ask first: the one
				// voice is chosen in a single step.
				step: target.promoteToPlain ? 'styled' : 'section',
				sectionPerformerIds: target.promoteToPlain
					? []
					: performerIdsForSlot(target.sectionFrom, 1),
				styledPerformerIds: performerIdsForSlot(target.sectionFrom, target.styleSlot)
			}
		);
	}

	function requestDiagnosticReview(diagnostic: Diagnostic, range?: TextRange): boolean {
		if (!diagnosticsInPanel) return false;
		session = closeOverlay(session);
		callbacks.onDiagnosticActivate(diagnostic, range);
		return true;
	}

	function internalCallbacks(): LyricEditorCallbacks {
		return {
			...callbacks,
			onSnapshot(snapshot: EditorSnapshot) {
				const profile = snapshot.conversion?.profile ?? context.profile ?? 'genius';
				if (profile !== lastProfile) {
					session = closeOverlay(session);
					lastProfile = profile;
				}
				if (snapshot.revision !== lastRevision) {
					lastRevision = snapshot.revision;
					session = forgetDismissedSelection(session);
					// The card answers for the lyrics it read, and those have changed.
					if (session.overlay.kind === 'clues') session = closeOverlay(session);
				}
				callbacks.onSnapshot(snapshot);
			},
			// The keyboard's own way in, `Ctrl-Alt-P`: a press that meant only
			// this, and one with no pointer behind it to drive the card, so it
			// takes the focus. The pointer path never reaches here: it opens
			// through `reportSelectionAnchor` and forwards to the outer callbacks.
			onAssignRequest(request) {
				session = openPerformerPicker(session, request.range, true, request.sectionFrom);
				callbacks.onAssignRequest(request);
			},
			onUnclearCluesRequest(request) {
				if (!unclearClues) return false;
				cluePartner = undefined;
				session = openClues(session, request);
				return true;
			},
			// A headerless draft has no header to write. The same command tags the
			// stanza the caret is in, and the card opens on that stanza's first line.
			onSectionHeaderRequest(request) {
				if (context.profile === 'musixmatch') {
					const view = editor?.view;
					if (view) {
						const target = stanzaRowAt(
							view.state.doc.toString(),
							view.state.selection.main.head,
							sectionTags().sections
						);
						openSectionTag(target.at, target.section?.id);
					}
					callbacks.onSectionHeaderRequest(request);
					return;
				}
				session = openSectionPicker(session, request.range);
				callbacks.onSectionHeaderRequest(request);
			},
			// A tag pressed in a headerless draft changes in place; the section's
			// full options stay one press further, inside the card. Defined only
			// when the host takes section requests: its presence is what makes the
			// editor draw section rows at all (`conversion-sections.ts`).
			...(callbacks.onSectionDetailRequest && {
				onSectionDetailRequest(sectionId: string) {
					const section =
						context.profile === 'musixmatch'
							? sectionTags().sections.find((entry) => entry.id === sectionId)
							: undefined;
					if (section) openSectionTag(section.at, section.id);
					else callbacks.onSectionDetailRequest?.(sectionId);
				}
			}),
			// Linking is a persistent shell workspace, opened only by an explicit request.
			onSectionLinkRequest(request, origin) {
				session = closeOverlay(session);
				callbacks.onSectionLinkRequest?.(request, origin);
			},
			onDiagnosticReviewRequest: requestDiagnosticReview,
			// A press on a badge or a cluster item, or the keyboard reaching a
			// badge. It shows the card where the text already is; the shell only
			// gets to open the matching entry, never to travel to it.
			onDiagnosticActivate(diagnostic, range) {
				if (diagnosticsInPanel) return;
				session = activateDiagnostic(session, diagnostic, false, range);
				callbacks.onDiagnosticHighlight?.(diagnostic);
			},
			// A resting pointer shows the same card and tells the shell nothing, so
			// crossing the lyrics cannot change which finding Review has open.
			onDiagnosticHover(diagnostic, range) {
				if (diagnosticsInPanel) return;
				session = activateDiagnostic(session, diagnostic, false, range);
			},
			onDiagnosticActivateIntent(diagnostic) {
				if (requestDiagnosticReview(diagnostic)) return;
				session = activateDiagnostic(session, diagnostic, true);
				callbacks.onDiagnosticActivate(diagnostic);
			},
			onDiagnosticDismiss() {
				const dismissal = dismissDiagnostic(session);
				session = dismissal.session;
				return dismissal.dismissed;
			}
		};
	}

	function returnFocus(): void {
		editor?.handle.focus();
	}

	function bumpScrollTick(): void {
		scrollTick += 1;
	}

	// Scrolling retires a hovered diagnostic. The card was opened by pointing at
	// a line, and scrolling moves that line out from under the pointer, so the
	// card would describe text the user is no longer indicating. Keyboard-opened
	// popovers hold focus and scroll along with their own reveal, so they stay.
	$effect(() => {
		if (scrollTick === 0) {
			return;
		}
		untrack(() => {
			const current = session.overlay;
			// The popover's own teardown cancels the fix preview it opened.
			if (current.kind === 'diagnostic' && !current.takesFocus) {
				session = closeOverlay(session);
			}
		});
	});

	// Once the diagnostic's line leaves the rendered viewport there is nothing
	// meaningful to anchor to, so the popover closes rather than floating free.
	$effect(() => {
		void scrollTick;
		const current = session.overlay;
		const view = editor?.view;
		if (current.kind !== 'diagnostic' || !view) {
			return;
		}
		const position = Math.min(
			overlayRange(current)?.from ?? current.diagnostic.from,
			view.state.doc.length
		);
		if (view.coordsAtPos(position, 1) === null) {
			const released = releaseUnanchoredDiagnostic(session);
			session = released.session;
			if (released.returnFocus) {
				returnFocus();
			}
		}
	});

	function cancelPerformer(): void {
		session = cancelPerformerPicker(session);
	}

	async function applyPerformers(
		performerIds: PerformerId[],
		options?: { onlyHere: boolean }
	): Promise<void> {
		// A selection assignment that would open the legend at italic asks who
		// sings the unstyled lyrics before it writes anything, because that is the
		// one fact the document cannot supply and `performer.style-order` cannot
		// invent. The picker stays mounted for the answer.
		if (needsSectionVoice() && performerIds.length > 0) {
			session = keepOnlyHere(askSectionVoice(session, performerIds), options?.onlyHere ?? false);
			return;
		}
		await commitPerformerOutcome(applyPerformerPicker(session, performerIds), options);
	}

	// `Whole section` at the first question: one press, no second question.
	async function applyWholeSectionVoice(
		performerIds: PerformerId[],
		options?: { onlyHere: boolean }
	): Promise<void> {
		await commitPerformerOutcome(applyWholeSection(session, performerIds), options);
	}

	/** Where in the document an assignment's outcome is made, for the link engine. */
	function outcomeAnchor(
		outcome: Extract<ReturnType<typeof applyPerformerPicker>, { kind: 'legend' | 'range' }>
	): number {
		return outcome.kind === 'legend' ? outcome.sectionFrom : outcome.range.from;
	}

	/*
	 * The edit an answer would write, built by the transforms the host builds it
	 * with and from the editor's own text. It exists to be asked a question (which
	 * linked sections would this change?) before anything is pressed. Nothing here
	 * is dispatched: the press still goes through the host's callbacks.
	 */
	function prospectiveEdit(performerIds: PerformerId[]): AtomicDocumentEdit | undefined {
		const snapshot = editor?.handle.getSnapshot();
		if (!snapshot || context.profile === 'musixmatch') return undefined;
		// The first of two questions writes only through `Whole section`.
		const outcome = needsSectionVoice()
			? applyWholeSection(session, performerIds)
			: applyPerformerPicker(session, performerIds);
		if (outcome.kind !== 'legend' && outcome.kind !== 'range') return undefined;
		const request = {
			revision: snapshot.revision,
			text: snapshot.text,
			document: snapshot.parsed,
			roster: context.performers
		};
		const result =
			outcome.kind === 'legend'
				? assignVoiceLegend({
						...request,
						sectionFrom: outcome.sectionFrom,
						assignments: outcome.assignments.map((assignment) => ({
							styleSlot: assignment.styleSlot,
							performerIds: [...assignment.performerIds]
						})),
						unwrapSlots: outcome.unwrapSlots
					})
				: assignVoiceGroup({
						...request,
						selection: { anchor: outcome.range.from, head: outcome.range.to },
						performerIds: [...outcome.performerIds],
						sectionPerformerIds: outcome.sectionPerformerIds
					});
		return result.status === 'applied' && result.edit.edits.length > 0 ? result.edit : undefined;
	}

	// The link the open card's section belongs to, for the card's scope line.
	// Membership is read once per card; which members an answer rewrites is asked
	// per answer, of the same expansion that will write them.
	const linkedScope = $derived.by(() => {
		const current = performerOverlay;
		const handle = editor?.handle;
		if (!current || !handle?.linkedPerformerScope || context.profile === 'musixmatch') {
			return undefined;
		}
		const anchor =
			current.legend?.sectionFrom ?? current.sectionVoice?.sectionFrom ?? current.range.from;
		const scope = handle.linkedPerformerScope(anchor);
		if (!scope) return undefined;
		return {
			peers: scope.peers,
			sectionOnly: scope.sectionOnly,
			reach: (performerIds: PerformerId[]) => {
				const edit = prospectiveEdit(performerIds);
				return edit ? handle.linkedPerformerScope?.(anchor, edit)?.reached : undefined;
			}
		};
	});

	async function commitPerformerOutcome(
		outcome: ReturnType<typeof applyPerformerPicker>,
		options?: { onlyHere: boolean }
	): Promise<void> {
		if (outcome.kind === 'none') {
			return;
		}
		// Step one of the legend flow only records the section voice; the picker
		// stays mounted and re-keys itself for the styled passage.
		if (outcome.kind === 'advance') {
			session = keepOnlyHere(outcome.session, options?.onlyHere ?? false);
			return;
		}
		try {
			let edit: AtomicDocumentEdit | undefined;
			if (outcome.kind === 'legend') {
				edit = await callbacks.createPerformerLegendEdit?.({
					sectionFrom: outcome.sectionFrom,
					assignments: outcome.assignments,
					unwrapSlots: outcome.unwrapSlots
				});
			} else {
				const choice: PerformerChoice = {
					range: outcome.range,
					performerIds: [...outcome.performerIds]
				};
				if (outcome.sectionPerformerIds) choice.sectionPerformerIds = outcome.sectionPerformerIds;
				edit = await callbacks.createPerformerEdit?.(choice);
			}
			if (edit) {
				if (editor?.handle.dispatchLinkedPerformer) {
					editor.handle.dispatchLinkedPerformer(edit, outcomeAnchor(outcome), options);
				} else {
					editor?.handle.dispatchAtomic(edit);
				}
			}
		} catch (error) {
			callbacks.onAnnouncement(
				error instanceof Error
					? error.message
					: outcome.kind === 'legend'
						? 'The section performers could not be assigned.'
						: 'The performer assignment could not be applied.'
			);
		}
		session = finishPerformerAssignment(session, outcome);
	}

	/**
	 * An unknown chip pressed: wrap the selection as a styled voice the legend
	 * never names. One press is the whole answer (no legend means no second
	 * question about who sings the rest), so the picker closes on it exactly as
	 * a committed range assignment does, selection suppressed and all.
	 */
	async function applyUnknownVoice(
		styleSlot?: StyleSlot,
		options?: { onlyHere: boolean }
	): Promise<void> {
		const current = session.overlay;
		if (current.kind !== 'performer') {
			return;
		}
		const range = current.range;
		try {
			const choice: UnknownVoiceChoice = styleSlot === undefined ? { range } : { range, styleSlot };
			const edit = await callbacks.createUnknownVoiceEdit?.(choice);
			if (edit) {
				if (editor?.handle.dispatchLinkedPerformer) {
					editor.handle.dispatchLinkedPerformer(edit, range.from, options);
				} else {
					editor?.handle.dispatchAtomic(edit);
				}
			}
		} catch (error) {
			callbacks.onAnnouncement(
				error instanceof Error ? error.message : 'The unknown voice could not be applied.'
			);
		}
		session = finishPerformerAssignment(session, { kind: 'range', range, performerIds: [] });
	}

	function existingHeaders(): string[] {
		return (
			editor?.handle
				.getSnapshot()
				.parsed.sections.flatMap((section) =>
					section.header ? [section.header.rawNamePart] : []
				) ?? []
		);
	}

	function sectionHeadersBefore(range: TextRange): readonly string[] | undefined {
		const sections = editor?.handle.getSnapshot().parsed.sections ?? [];
		const targetIndex = sections.findIndex(
			(section) =>
				(section.from <= range.from && range.from < section.to) ||
				section.lines.some((line) => line.from === range.from)
		);
		if (targetIndex < 0) {
			return undefined;
		}

		const target = sections[targetIndex];
		// When the command points at a lyric line inside an already headed section,
		// that section's header is before the new boundary. Count it when choosing
		// the next ordinal. When a diagnostic targets the section's own empty
		// header, that header is the thing being named, not a predecessor.
		const splitsHeadedSection = target?.header !== undefined && range.from > target.header.to;
		const headersBeforeEnd = targetIndex + (splitsHeadedSection ? 1 : 0);
		return sections
			.slice(0, headersBeforeEnd)
			.flatMap((section) => (section.header ? [section.header.rawNamePart] : []));
	}

	// The word an open clues card took the rhyme from. The card opens clear of both
	// lines, because the pair is what it asks the reader to compare.
	let cluePartner = $state<TextRange>();
	const cluesAnchor = $derived.by((): ScreenRect | undefined => {
		if (!cluesOverlay || !overlayAnchor) return undefined;
		if (!cluePartner) return overlayAnchor;
		void scrollTick;
		const other = rectForRange(cluePartner);
		const top = Math.min(overlayAnchor.top, other.top);
		const bottom = Math.max(overlayAnchor.bottom, other.bottom);
		return { ...overlayAnchor, top, bottom, height: bottom - top };
	});

	function useClue(word: string, line: number): void {
		const current = session.overlay;
		const handle = editor?.handle;
		if (current.kind !== 'clues' || !handle) return;
		const { from, to } = current.range;
		const at = from + word.length;
		session = closeOverlay(session);
		try {
			handle.dispatchAtomic({
				baseRevision: handle.getSnapshot().revision,
				edits: [{ from, to, insert: word }],
				selectionAfter: { anchor: at, head: at }
			});
			callbacks.onAnnouncement(`“${word}” written on line ${line}.`);
		} catch (error) {
			callbacks.onAnnouncement(
				error instanceof Error ? error.message : 'The word could not be written.'
			);
		}
	}

	function openSectionTag(at: number, sectionId?: string): void {
		const view = editor?.view;
		if (!view) return;
		const line = view.state.doc.lineAt(Math.min(at, view.state.doc.length));
		session = openSectionTagPicker(session, { from: line.from, to: line.to }, at, sectionId);
	}

	/** The draft's placed sections and stanzas, read when a tag card draws or answers. */
	function sectionTags() {
		const view = editor?.view;
		const conversion = view && conversionForState(view.state);
		const sections = conversion
			? taggedSections(conversion.envelope.model, conversion.projection)
			: [];
		return { sections, rows: view ? stanzaOutline(view.state.doc.toString(), sections) : [] };
	}

	/** What an open tag card is about. Read once as it opens, and again by each answer. */
	function sectionTagTarget(at: number, sectionId: string | undefined) {
		const { sections, rows } = sectionTags();
		const section =
			sectionId === undefined ? undefined : sections.find((entry) => entry.id === sectionId);
		const row = section
			? rows.find((entry) => entry.section?.id === section.id)
			: rows.findLast((entry) => entry.from === at);
		const view = editor?.view;
		const line = view?.state.doc.lineAt(Math.min(row?.from ?? at, view.state.doc.length));
		return {
			at,
			// A tag whose section has gone (an Undo under the open card) falls back
			// to adding one, never to editing a neighbour.
			section,
			suggested: section ? undefined : row?.suggestion,
			opening: row?.opening ?? line?.text ?? '',
			line: line?.number ?? 1
		};
	}
	const sectionTag = $derived(
		sectionTagOverlay && sectionTagTarget(sectionTagOverlay.at, sectionTagOverlay.sectionId)
	);

	// Each answer closes the card, so it takes its target before the close
	// retires the derived the markup reads.
	function answerSectionTag(action: (target: NonNullable<typeof sectionTag>) => void): void {
		const target = sectionTag;
		session = closeOverlay(session);
		if (target) action(target);
	}

	function chooseSectionTag(type: SectionType): void {
		answerSectionTag(({ at, section, line }) => {
			const action: ConversionAction = section
				? { kind: 'setSectionType', sectionId: section.id, type }
				: { kind: 'insertSection', at, type };
			if (callbacks.onConversionAction?.(action))
				callbacks.onAnnouncement(
					`${sectionTypeLabel(type)} tag ${section ? 'set' : 'added'} on line ${line}.`
				);
		});
	}

	function removeSectionTag(): void {
		answerSectionTag(({ section, line }) => {
			if (
				section &&
				callbacks.onConversionAction?.({ kind: 'removeSection', sectionId: section.id })
			)
				callbacks.onAnnouncement(`Section tag removed from line ${line}.`);
		});
	}

	function openSectionOptions(): void {
		answerSectionTag(({ section }) => {
			if (section) callbacks.onSectionDetailRequest?.(section.id);
		});
	}

	async function chooseSection(choice: SectionHeaderChoice): Promise<void> {
		try {
			const edit = await callbacks.createSectionHeaderEdit?.(choice);
			if (edit) {
				editor?.handle.dispatchAtomic(edit);
			}
		} catch (error) {
			callbacks.onAnnouncement(
				error instanceof Error ? error.message : 'The section header could not be inserted.'
			);
		}
		session = closeOverlay(session);
	}

	/**
	 * Apply every occurrence of this exact fix. Only the shell can do it (the
	 * batch has to be the one the linter panel would apply), so unlike `applyFix`
	 * there is no local fallback: without the handler the popover never offers
	 * the control in the first place.
	 */
	function applyFixBatch(fix: DiagnosticFix): void {
		const current = session.overlay;
		if (current.kind !== 'diagnostic') {
			return;
		}
		callbacks.onApplyDiagnosticFixBatch?.(current.diagnostic, fix);
		session = closeOverlay(session);
		if (current.takesFocus) {
			returnFocus();
		}
	}

	function applyFix(fix: DiagnosticFix): void {
		const current = session.overlay;
		if (current.kind !== 'diagnostic') {
			return;
		}
		if (callbacks.onApplyDiagnosticFix) {
			callbacks.onApplyDiagnosticFix(current.diagnostic, fix);
		} else if (fix.kind === 'safe') {
			try {
				editor?.handle.dispatchAtomic(fix.edit);
			} catch (error) {
				callbacks.onAnnouncement(
					error instanceof Error ? error.message : 'The diagnostic fix could not be applied.'
				);
			}
		} else {
			callbacks.onAnnouncement('Preview fixes require the application review handler.');
		}
		session = closeOverlay(session);
		// Same rule as dismissal: only a popover that held focus hands it back.
		// Applying the fix moves the selection onto whatever finding the panel
		// leads with next, so pulling the caret into the editor after a pointer
		// press would arm the user's next keystroke over text they never chose.
		if (current.takesFocus) {
			returnFocus();
		}
	}

	function previewFix(fix: DiagnosticFix): void {
		try {
			// Nothing is revealed or announced: the popover is anchored to the
			// range it previews, so the diff is already on screen, and it appears
			// as a consequence of selecting the diagnostic rather than of a
			// command the user issued.
			editor?.handle.previewAtomic?.(fix.edit);
		} catch (error) {
			callbacks.onAnnouncement(
				error instanceof Error ? error.message : 'The fix could not be previewed in the editor.'
			);
		}
	}

	/** Every place `Fix all N` would change, drawn while the reader reaches for it. */
	function previewFixBatch(fix: DiagnosticFix): void {
		const current = session.overlay;
		const edit =
			current.kind === 'diagnostic'
				? callbacks.diagnosticFixBatchEdit?.(current.diagnostic, fix)
				: undefined;
		previewFix(edit ? { ...fix, edit } : fix);
	}

	function clearFixPreview(): void {
		editor?.handle.clearPreview?.();
	}

	function ignoreDiagnostic(): void {
		const current = session.overlay;
		if (current.kind === 'diagnostic') {
			callbacks.onIgnoreDiagnostic?.(current.diagnostic);
		}
		session = closeOverlay(session);
		// Same rule as dismissal and as applying a fix: only a popover that held
		// focus hands it back. A hovered card's control was pressed with a pointer
		// that never took the caret, so pulling it into the editor would arm the
		// user's next keystroke over text they never chose.
		if (current.kind === 'diagnostic' && current.takesFocus) {
			returnFocus();
		}
	}

	function setLanguage(language: string): void {
		const current = session.overlay;
		callbacks.onSetLanguage?.(language);
		session = closeOverlay(session);
		if (current.kind === 'diagnostic' && current.takesFocus) {
			returnFocus();
		}
	}

	// The preedit owns the surface during composition: nothing anchored may sit
	// over text the IME is still rewriting.
	function suppressOverlaysDuringComposition(): void {
		session = closeOverlay(session);
	}

	$effect(() => {
		editor?.updateContext(context);
	});

	$effect(() => {
		editor?.updateCallbacks(internalCallbacks());
	});

	onMount(() => {
		// Yield between shell mounting, module evaluation, and view construction.
		// Read all options after yielding so intervening prop updates still apply.
		let cancelled = false;
		const mountTimer = setTimeout(async () => {
			try {
				const { createLyricEditor } = await import('./create-editor.js');
				await new Promise<void>((resolve) => setTimeout(resolve, 0));
				if (cancelled) return;
				const options: CreateLyricEditorOptions = {
					initialText,
					initialConversion,
					initialConversionRecovery,
					initialSelection,
					initialRevision,
					context,
					callbacks: internalCallbacks(),
					// Read once, with the rest of the mount options: the extension list
					// is built when the view is created, and the window listener is bound
					// with it, so none of these is something a pane can change without
					// remounting.
					sectionGhosts,
					autoHeight,
					windowFind,
					unclearClues,
					onSelectionAnchor(anchor) {
						selectionAnchorTick = scrollTick;
						selectionAnchor = anchor;
						const report = reportSelectionAnchor(session, anchor);
						session = report.session;
						if (anchor && report.assignRequested) {
							callbacks.onAssignRequest({ range: anchor.range, prefer: anchor.prefer });
						}
					}
				};
				editor = createLyricEditor(host, options);
				editor.handle.requestPerformerLegendAssignment = startLegendAssignment;
				handle = editor.handle;
				editor.view.scrollDOM.addEventListener('scroll', bumpScrollTick, { passive: true });
				// The update bridge deliberately stays silent for the initial state
				// (it only emits for document or selection changes), so freshly
				// loaded drafts would otherwise never reach the lint pipeline.
				// Emit one snapshot now; the shell's enrichment is idempotent and
				// re-applying context dispatches an effects-only transaction that
				// the bridge ignores, so this cannot re-enter.
				internalCallbacks().onSnapshot(handle.getSnapshot());
				// The initial DOM only estimates the viewport. CodeMirror may add
				// visible lines during measurement, so release the startup mask
				// after that pass has settled, before the shell scans its rows.
				editor.view.requestMeasure({
					read: () => undefined,
					write: () => {
						if (!cancelled && handle) onready?.(handle);
					}
				});
			} catch (error) {
				if (cancelled) return;
				editor?.view.scrollDOM.removeEventListener('scroll', bumpScrollTick);
				editor?.destroy();
				editor = undefined;
				handle = undefined;
				if (onerror) {
					onerror(
						error instanceof Error ? error : new Error('Editor startup failed', { cause: error })
					);
				} else {
					startupError = true;
					console.error('LyricLint failed to start the editor.', error);
				}
			}
		}, 0);

		return () => {
			cancelled = true;
			clearTimeout(mountTimer);
			editor?.view.scrollDOM.removeEventListener('scroll', bumpScrollTick);
			editor?.destroy();
			editor = undefined;
			handle = undefined;
			ondestroyed?.();
		};
	});
</script>

<div
	class="editor-pane"
	class:auto-height={autoHeight}
	class:reduced-motion={context.reducedMotion}
	bind:this={host}
	data-testid="lyric-editor"
	oncompositionstart={suppressOverlaysDuringComposition}
>
	{#if startupError}
		<p role="alert">The editor could not start. Reload the page to try again.</p>
	{/if}
</div>

{#snippet overlays(
	PerformerPicker: typeof PerformerPickerComponent,
	SectionPicker: typeof SectionPickerComponent,
	DiagnosticPopover: typeof DiagnosticPopoverComponent,
	SectionTagPicker: typeof SectionTagPickerComponent,
	UnclearClues: typeof UnclearCluesComponent
)}
	{#if performerOverlay}
		{#key legend?.step ?? (pendingVoice ? 'section-voice' : sectionVoice ? 'whole-section' : 'selection')}
			{@const unknownOffer = unknownVoiceOffer()}
			{@const assignmentRange = assignmentRangeFor(performerOverlay.range)}
			<PerformerPicker
				performers={context.performers}
				unknownSlots={unknownOffer.existingSlots}
				canAddUnknown={unknownOffer.canAllocateNew}
				onAssignUnknown={callbacks.createUnknownVoiceEdit ? applyUnknownVoice : undefined}
				initialSelectedIds={legend
					? legend.step === 'section'
						? legend.sectionPerformerIds
						: legend.styledPerformerIds
					: sectionVoice
						? performerIdsForSlot(sectionVoice.sectionFrom, 1)
						: pendingVoice
							? []
							: performerIdsForRange(assignmentRange)}
				removalAvailable={!legend &&
					!pendingVoice &&
					!sectionVoice &&
					canRemoveFormattingForRange(assignmentRange)}
				prompt={legendPrompt?.text}
				step={legendPrompt?.step}
				stepCount={legendPrompt?.stepCount}
				{firstAnswer}
				sectionName={questionSectionName}
				linked={linkedScope}
				initialOnlyHere={performerOverlay.onlyHere ?? false}
				clearOf={questionSectionRect}
				onApplyWhole={needsSectionVoice() ? applyWholeSectionVoice : undefined}
				applyLabel={legend?.step === 'section' || needsSectionVoice() ? 'Next' : 'Apply'}
				emptyApplyLabel={pendingVoice ? 'Skip' : undefined}
				returnFocusOnApply={legend?.step !== 'section' && !needsSectionVoice()}
				takesFocus={performerOverlay.takesFocus || focusedPendingOverlay === performerOverlay}
				allowRemoval={!legend && !pendingVoice && !sectionVoice}
				requireChange={!legend && !pendingVoice}
				anchor={overlayAnchor}
				placement={overlayPlacement}
				onApply={applyPerformers}
				onCancel={cancelPerformer}
				{returnFocus}
				onAddPerformer={callbacks.onAddPerformer
					? (displayName) => callbacks.onAddPerformer?.(displayName)
					: undefined}
			/>
		{/key}
	{:else if sectionOverlay}
		<SectionPicker
			languagePack={fallbackLanguagePack}
			existingHeaders={existingHeaders()}
			headersBefore={sectionHeadersBefore(sectionOverlay.range)}
			suggested={repeatedSectionName(
				editor?.handle.getSnapshot().parsed.sections ?? [],
				sectionOverlay.range
			)}
			range={sectionOverlay.range}
			anchor={overlayAnchor}
			onChoose={chooseSection}
			onCancel={() => (session = closeOverlay(session))}
			{returnFocus}
		/>
	{:else if sectionTag}
		<SectionTagPicker
			current={sectionTag.section?.type}
			currentName={sectionTag.section && !sectionTag.section.type
				? sectionTag.section.name
				: undefined}
			suggested={sectionTag.suggested}
			opening={sectionTag.opening}
			anchor={overlayAnchor}
			onChoose={chooseSectionTag}
			onRemove={sectionTag.section?.removable ? removeSectionTag : undefined}
			onOptions={sectionTag.section ? openSectionOptions : undefined}
			onCancel={() => (session = closeOverlay(session))}
			{returnFocus}
		/>
	{:else if cluesOverlay}
		{#key cluesOverlay}
			{@const play = cluesOverlay.play}
			<UnclearClues
				text={editor?.handle.getSnapshot().text ?? ''}
				gap={cluesOverlay.range}
				profile={context.profile}
				anchor={cluesAnchor}
				play={play && { label: play.label, run: () => callbacks.onSeekMedia?.(play.time) }}
				onRead={(partner) => (cluePartner = partner)}
				onMark={(marks) => editor?.handle.markUnclearClues?.(marks)}
				onUse={useClue}
				onCancel={() => (session = closeOverlay(session))}
				{returnFocus}
			/>
		{/key}
	{:else if diagnosticOverlay && !diagnosticsInPanel}
		<DiagnosticPopover
			diagnostic={diagnosticOverlay.diagnostic}
			sources={context.sources}
			anchor={overlayAnchor}
			takeFocus={diagnosticOverlay.takesFocus || focusedPendingOverlay === diagnosticOverlay}
			onPreviewFix={previewFix}
			onCancelPreview={clearFixPreview}
			onApplyFix={applyFix}
			fixBatchSize={callbacks.countDiagnosticFixBatch
				? (fix) => callbacks.countDiagnosticFixBatch?.(diagnosticOverlay.diagnostic, fix) ?? 0
				: undefined}
			onApplyFixBatch={callbacks.onApplyDiagnosticFixBatch ? applyFixBatch : undefined}
			onPreviewFixBatch={previewFixBatch}
			onChooseHeader={() => startHeaderChoice(diagnosticOverlay.diagnostic)}
			onAssignPerformers={legendTarget(diagnosticOverlay.diagnostic)
				? () => startLegendAssignment(diagnosticOverlay.diagnostic)
				: undefined}
			onLinkSections={() =>
				startSectionLink(diagnosticOverlay.diagnostic, diagnosticOverlay.anchorRange)}
			onSetLanguage={callbacks.onSetLanguage ? setLanguage : undefined}
			onReviewConversion={callbacks.onConversionReviewRequest
				? () => {
						const diagnostic = diagnosticOverlay.diagnostic;
						session = closeOverlay(session);
						callbacks.onConversionReviewRequest?.(diagnostic);
					}
				: undefined}
			onIgnore={ignoreDiagnostic}
			onDismiss={(heldFocus) => {
				clearFixPreview();
				session = closeOverlay(session);
				// A card the pointer merely left never held focus; pulling the caret
				// into the editor there would hijack whatever the user was typing in.
				if (heldFocus) {
					returnFocus();
				}
			}}
		/>
	{/if}
{/snippet}

{#if overlaysRequested}
	<LazyContent
		name="editor controls"
		load={() => import('./overlays/EditorOverlays.svelte')}
		panelProps={{ children: overlays }}
	>
		{#snippet pendingSurface(content)}
			{#if hasOverlay}
				{#key overlay}
					<PendingEditorOverlay
						anchor={overlayAnchor}
						takeFocus={overlay.kind === 'section' ||
							overlay.kind === 'sectionTag' ||
							overlay.kind === 'clues' ||
							(overlay.kind !== 'none' && overlay.takesFocus)}
						hover={overlay.kind === 'diagnostic'}
						onDismiss={dismissPendingOverlay}
						onFocus={() => {
							focusedPendingOverlay = overlay;
						}}
					>
						{@render content()}
					</PendingEditorOverlay>
				{/key}
			{/if}
		{/snippet}
	</LazyContent>
{/if}

<style>
	.editor-pane {
		position: relative;
		height: 100%;
		min-height: 12rem;
		overflow: hidden;
		background: var(--color-surface);
	}

	/*
	 * The host of a pane that is as tall as its document owns no size and paints
	 * nothing. Both halves of that matter:
	 *
	 * - A `height: 100%` that resolves to nothing still leaves `min-height: 12rem`
	 *   standing, so a short document gets a foot of empty surface under it, and
	 *   before CodeMirror has loaded, that empty box is the whole of what the host
	 *   contributes, stacked under the stand-in that is already drawing the verse.
	 * - The fill is a square box behind a child that draws a rounded one. Where the
	 *   two are the same size, the host's corners paint outside the editor's curve
	 *   and the box reads as poking out of itself. In the workbench the editor has
	 *   no radius and fills the column, so the fill is correct there and stays.
	 */
	.editor-pane.auto-height {
		height: auto;
		min-height: 0;
		overflow: visible;
		background: transparent;
	}

	/* A nonzero duration transitions virtual gap heights for one frame, so
	   CodeMirror measures stale geometry before restoring the scroll position. */
	@media (prefers-reduced-motion: reduce) {
		.editor-pane,
		.editor-pane :global(*) {
			scroll-behavior: auto !important;
			transition-duration: 0s !important;
			animation-duration: 0.01ms !important;
			animation-iteration-count: 1 !important;
		}
	}

	.reduced-motion,
	.reduced-motion :global(*) {
		scroll-behavior: auto !important;
		transition-duration: 0s !important;
		animation-duration: 0.01ms !important;
		animation-iteration-count: 1 !important;
	}
</style>
