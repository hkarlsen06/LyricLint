<script lang="ts">
	import type {
		EditorHandle,
		EditorSnapshot,
		LineAnchor,
		TextRange,
		UnknownVoiceRequest
	} from '#lib/core/types.js';
	import type {
		EditorDisplayContext,
		EditorPaneProps,
		LyricEditorCallbacks
	} from '#lib/editor/index.js';
	import {
		assignUnknownVoice,
		assignVoiceGroup,
		assignVoiceLegend,
		insertSectionHeader
	} from '#lib/performers/index.js';
	import {
		getLanguagePack,
		linkableSemantic,
		resolveLanguageTag
	} from '#lib/languages/registry.js';
	import { lineNumberAt } from '#lib/core/line-numbers.js';
	import { unknownVoiceAcceptanceKey } from '#lib/diagnostics/ignore.js';
	import { prefersReducedMotion } from '#lib/interaction/motion.js';
	import { withoutRetiringEntrance, workspaceEntrance } from './workspace-entrance.js';
	import type { HarperDiagnosticProvider } from '#lib/rules/harper.js';
	import { isHarperRuleId } from '#lib/rules/harper-ids.js';
	import { HarperInitializationCanceled } from '#lib/rules/harper-cancellation.js';
	import { mergeHarperDiagnostics } from '#lib/rules/results.js';
	import { useAssistantState } from '#lib/assistant/assistant.svelte.js';
	import type { AssistantDraftBridge } from '#lib/assistant/draft-bridge.js';
	import { onDestroy, tick, type Component, untrack } from 'svelte';
	import type { WorkbenchController } from '../state/workbench.svelte.js';
	import {
		projectionPolicyContext,
		buildRuleContext,
		filterForEditorState,
		everyLyricLineTimed,
		isTypingChange,
		selectionCoversLyricLine,
		timedLinesSkippable,
		resolveProfileVoiceGroupRanges
	} from '../state/wiring.js';
	import ControlTooltip from '../primitives/ControlTooltip.svelte';
	import DocumentToolbar from './DocumentToolbar.svelte';
	import EditorActions from './EditorActions.svelte';
	import DraftStart from './DraftStart.svelte';
	import FixReceipt from '../linter/FixReceipt.svelte';
	import { fixReceiptHome, lineRange } from '#lib/diagnostics/fix-receipt.js';
	import MediaPicker from '../media/MediaPicker.svelte';
	import { bindTransportShortcuts } from '../state/media-shortcuts.js';
	import { carryHarperDiagnosticsAcrossEdit } from '../state/harper-continuity.js';
	import { trackKeyboardInset } from '../state/keyboard-inset.js';
	import LazyContent from '#lib/interaction/LazyContent.svelte';
	import ShortcutsDialog from './ShortcutsDialog.svelte';
	import { NOTICE_TOAST_DURATION } from '../state/feedback.svelte.js';
	type NativeRules = typeof import('#lib/rules/engine.js').runRules;
	import MediaVideo from '../media/MediaVideo.svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { PHONE_WORKSPACE_QUERY } from '../state/phone-layout.js';
	import type { RightPanelTab } from '../state/panel-view.svelte.js';
	import type { Diagnostic } from '#lib/core/types.js';

	let {
		controller,
		editorComponent,
		harperProvider,
		brandRevealed = true,
		onready,
		onerror,
		loadNativeRules = () => import('#lib/rules/engine.js'),
		loadHarper = () => import('#lib/rules/harper.js')
	}: {
		controller: WorkbenchController;
		editorComponent: Component<EditorPaneProps>;
		/** Injectable so component tests never need to instantiate the WASM worker. */
		harperProvider?: HarperDiagnosticProvider;
		/** Reveals the toolbar lockup when the editor is ready. */
		brandRevealed?: boolean;
		/** The real editor has mounted with its recovered document and selection. */
		onready?: () => void;
		onerror?: (error: Error) => void;
		loadNativeRules?: () => Promise<{ runRules: NativeRules }>;
		loadHarper?: () => Promise<
			Pick<typeof import('#lib/rules/harper.js'), 'createHarperDiagnosticProvider'>
		>;
	} = $props();

	const placeholderEditor = untrack(() => controller.editor);
	let editorHandle = $state<EditorHandle>(placeholderEditor);
	let editorExpanded = $state(false);
	let editorActionsWidth = $state(0);
	let editorActionsHeight = $state(0);
	let workspaceElement = $state<HTMLElement>();
	let entranceReadySession = $state<number>();
	const phone = new MediaQuery(PHONE_WORKSPACE_QUERY);
	// The phone's Review badge counts what Review draws: one row per decision.
	const reviewCount = $derived(controller.reviewDecisions.length);
	let navigationHeight = $state(0);
	$effect(() => {
		const root = document.documentElement;
		root.style.setProperty('--mobile-navigation-height', `${navigationHeight}px`);
		return () => root.style.removeProperty('--mobile-navigation-height');
	});
	const floatingVideo = $derived(!phone.current);
	type MobileView = 'write' | 'review' | 'tools';
	let mobileView = $state<MobileView>('write');
	let reviewFocused = $state(false);
	let toolsTab: RightPanelTab = 'song';
	const panelCollapsed = $derived(phone.current ? mobileView === 'write' : editorExpanded);
	// A phone starts in Write. Build the panel only when first revealed, then
	// retain it so switching tasks never loses a tool's local state.
	let panelInitialized = $state(untrack(() => !panelCollapsed));
	$effect.pre(() => {
		if (!panelCollapsed) panelInitialized = true;
	});
	const reviewEditorVisible = $derived(reviewFocused && !controller.requestedConversionReview);
	const editorHidden = $derived(
		phone.current && (mobileView === 'tools' || (mobileView === 'review' && !reviewEditorVisible))
	);
	let previousTab = untrack(() => controller.activeTab);
	$effect(() => {
		const tab = controller.activeTab;
		if (tab !== previousTab) {
			editorExpanded = false;
			if (phone.current) mobileView = tab === 'linter' ? 'review' : 'tools';
		}
		if (tab !== 'linter') toolsTab = tab;
		previousTab = tab;
	});

	let previousPassageRequest = untrack(() => controller.conversionPassageRequest);
	$effect(() => {
		const request = controller.conversionPassageRequest;
		if (request && request !== previousPassageRequest) {
			if (phone.current) mobileView = 'write';
			void tick().then(() => {
				if (controller.conversionPassageRequest !== request) return;
				controller.editor.setSelection({ anchor: request.range.from, head: request.range.to });
				controller.editor.revealRange(request.range);
				if (phone.current && request.intent === 'view')
					workspaceElement
						?.querySelector<HTMLButtonElement>('.mobile-navigation [aria-pressed="true"]')
						?.focus({ preventScroll: true });
				else controller.editor.focus();
			});
		}
		previousPassageRequest = request;
	});

	function showMobileView(view: MobileView): void {
		mobileView = view;
		reviewFocused = false;
		if (view === 'review') controller.setActiveTab('linter');
		if (view === 'tools') controller.setActiveTab(toolsTab);
		// Switching surfaces never focuses the editor: reopening the keyboard is
		// the user's tap on the passage, not a side effect of navigation.
	}

	async function showReviewList(): Promise<void> {
		reviewFocused = false;
		await tick();
		const rows = workspaceElement?.querySelectorAll<HTMLElement>('[data-diagnostic-key]');
		const selected = Array.from(rows ?? []).find(
			(row) => row.dataset.diagnosticKey === controller.activeDiagnosticKey
		);
		(selected ?? rows?.[0])
			?.querySelector<HTMLButtonElement>('.diagnostic-list__navigate')
			?.focus();
	}

	async function openMobileFinding(diagnostic: Diagnostic, range?: TextRange): Promise<void> {
		if (!phone.current || mobileView !== 'review') return;
		// Commit the target before exposing focused Review. Otherwise its reveal
		// effect queues the previous card, and the two deferred selections keep
		// sending each other back through this handoff.
		controller.highlightDiagnostic(diagnostic);
		reviewFocused = true;
		await tick();
		// Reveal after the editor has acquired its review-context height.
		if (!phone.current || mobileView !== 'review') return;
		controller.navigateToDiagnostic(diagnostic, { focus: false, range });
	}

	async function showEditorFromLinking(): Promise<void> {
		if (!phone.current) return;
		showMobileView('write');
		await tick();
		workspaceElement
			?.querySelector<HTMLButtonElement>('.mobile-navigation [aria-pressed="true"]')
			?.focus({ preventScroll: true });
	}

	// The last fix's receipt, while the lyrics hold it: a fix pressed in a
	// popover, any fix whose Review list is not showing, and a phone's open
	// finding, whose pane is too short to give a row away.
	const lyricsReceipt = $derived.by(() => {
		const receipt = controller.fixReceipt;
		if (!receipt) return undefined;
		const home = fixReceiptHome(receipt.from, {
			reviewOpen: !panelCollapsed && controller.activeTab === 'linter',
			phone: phone.current,
			editorHidden
		});
		return home === 'lyrics' ? receipt : undefined;
	});

	async function showFixedLine(line: number): Promise<void> {
		// A phone's Review list has no lyrics beside it: the line is shown in Write.
		if (phone.current && editorHidden) {
			showMobileView('write');
			await tick();
		}
		const range = lineRange(controller.snapshot.text, line);
		if (!range) return;
		controller.editor.setSelection({ anchor: range.from, head: range.to });
		controller.editor.revealRange(range);
		if (phone.current)
			workspaceElement
				?.querySelector<HTMLButtonElement>('.mobile-navigation [aria-pressed="true"]')
				?.focus({ preventScroll: true });
	}

	// Undo took the receipt away with its own button. A phone keeps the keyboard
	// closed; a desktop hands the keys back to the lyrics the undo just changed.
	function focusAfterLyricsUndo(): void {
		if (phone.current)
			workspaceElement
				?.querySelector<HTMLButtonElement>('.mobile-navigation [aria-pressed="true"]')
				?.focus({ preventScroll: true });
		else controller.editor.focus();
	}

	async function revealIgnoredFinding(diagnostic: Diagnostic): Promise<void> {
		if (!phone.current) {
			controller.navigateToDiagnostic(diagnostic);
			return;
		}
		// A saved choice has no decision card. Reveal its passage in Write while
		// keeping the choice set aside and the typing keyboard closed.
		showMobileView('write');
		await tick();
		controller.navigateToDiagnostic(diagnostic, { focus: false });
		workspaceElement
			?.querySelector<HTMLButtonElement>('.mobile-navigation [aria-pressed="true"]')
			?.focus({ preventScroll: true });
	}

	async function toggleEditor(): Promise<void> {
		editorExpanded = !editorExpanded;
		await tick();
		if (editorExpanded) editorHandle.focus();
		else
			workspaceElement?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
	}
	let mediaPicker = $state<{
		open(source?: HTMLButtonElement, fallbackFocus?: () => void): Promise<void>;
	}>();
	const EditorComponent = $derived(editorComponent);
	// The lazy surface and focus handoff must await the same promise, so the
	// following tick includes the strip's render, even on its first import.
	let mediaStripModule: Promise<typeof import('../media/MediaStrip.svelte')> | undefined;
	function loadMediaStrip() {
		return (mediaStripModule ??= import('../media/MediaStrip.svelte').catch((error) => {
			mediaStripModule = undefined;
			throw error;
		}));
	}

	function focusMediaOpener(workspace: Element | null): void {
		workspace
			?.querySelector<HTMLButtonElement>(
				'button[aria-label="Change audio source"], button[aria-label="Add audio source"]'
			)
			?.focus();
	}

	function openMediaPicker(source: HTMLButtonElement): void {
		const workspace = source.closest('.workspace');
		void mediaPicker?.open(source, () => focusMediaOpener(workspace));
	}

	// The keyboard follows an arrival into the lyrics: the page's own load, a
	// draft opening, or a paste filling the empty one. Each of those
	// removes the control that was pressed or leaves it behind, so focus fell to
	// the page and the next keystroke went nowhere.
	//
	// A fine pointer only. Focus on a touch screen raises the keyboard, and none
	// of these presses asked to type, so a phone (and a tablet in the desktop
	// layout) keeps the answer it had: nothing moves. An open modal keeps its
	// focus too, and a load never takes focus the reader has already put
	// somewhere while the editor was still on its way.
	//
	// It waits for `onready`, because a draft that opens remounts the editor and
	// the handle of the outgoing one would take the focus to its grave.
	const finePointer = new MediaQuery('(pointer: fine)');
	let arrivalsSettled = 0;
	$effect(() => {
		const arrivals = controller.lyricsArrivals;
		if (entranceReadySession !== controller.draftSession || arrivals === arrivalsSettled) return;
		const pageLoad = arrivalsSettled === 0;
		arrivalsSettled = arrivals;
		untrack(() => {
			const active = document.activeElement;
			const placed = pageLoad && active !== null && active !== document.body;
			const takeKeyboard =
				finePointer.current && !placed && document.querySelector('dialog:modal') === null;
			withoutRetiringEntrance(() => controller.settleArrival(takeKeyboard));
		});
	});

	let lastRecordingAttempt:
		| {
				editor: EditorHandle;
				model: NonNullable<EditorSnapshot['conversion']>['model'];
				recordingId: string | undefined;
		  }
		| undefined;
	$effect(() => {
		if (
			!editorHandle ||
			editorHandle === placeholderEditor ||
			controller.editor !== editorHandle ||
			entranceReadySession !== controller.draftSession ||
			!editorHandle.dispatchConversionAction
		)
			return;
		const snapshot = controller.snapshot;
		const conversion = snapshot.conversion;
		const media = controller.media;
		if (
			!conversion ||
			!media ||
			media.restoring ||
			snapshot.conversionRecovery ||
			snapshot.originalRecovery ||
			snapshot.composing ||
			untrack(() => editorHandle.getSnapshot().composing)
		)
			return;
		const recordingId = media.recordingId;
		if (conversion.model.recordingId === recordingId) return;
		if (
			lastRecordingAttempt?.editor === editorHandle &&
			lastRecordingAttempt.model === conversion.model &&
			lastRecordingAttempt.recordingId === recordingId
		)
			return;
		lastRecordingAttempt = { editor: editorHandle, model: conversion.model, recordingId };
		untrack(() => controller.applyConversionAction({ kind: 'setRecording', recordingId }));
	});

	// Undefined in a workspace rendered on its own, which is how every component
	// test renders it, and the control simply does not draw there.
	const assistant = useAssistantState();
	const assistantProfile = $derived(controller.profile);
	const assistantSession = $derived(controller.profileSession);

	// The assistant store outlives this workspace and deliberately knows nothing
	// about the editor. This bridge reads the controller's current handle at call
	// time, so a keyed editor remount cannot leave it pointing at the editor that
	// was just destroyed. Tracking the draft id re-registers the seam when the
	// open draft changes, which also reloads that draft's stored access decision.
	$effect(() => {
		if (
			!assistant ||
			!editorHandle ||
			editorHandle === placeholderEditor ||
			controller.editor !== editorHandle
		)
			return;
		const draftId = controller.draftId;
		const profile = assistantProfile;
		const sessionId = assistantSession;
		const bridge: AssistantDraftBridge = {
			draftId: () => draftId,
			profile: () => profile,
			sessionId: () => sessionId,
			readText: () => controller.snapshot.text,
			revision: () => controller.snapshot.revision,
			preview(edit) {
				if (edit.baseRevision !== controller.snapshot.revision) return false;
				const editor = controller.editor;
				if (!editor.previewAtomic) return false;
				try {
					editor.previewAtomic(edit);
					return true;
				} catch {
					return false;
				}
			},
			clearPreview() {
				controller.editor.clearPreview?.();
			},
			reveal(range) {
				// The same two moves `revealDiagnostic` makes, in the same order.
				// The selection is what draws the full-width active-line wash, so
				// a scroll on its own puts the diff on screen without saying which
				// line it is in; and the reveal has to come last, because
				// CodeMirror applies queued scrolls in its measure phase and the
				// selection's own nearest-edge nudge would otherwise replace the
				// deliberate upper-third placement. Neither call focuses: a wash
				// with no caret in it reads as a location, which is what this is.
				//
				// Both assert the span against the live document, so a draft
				// edited between resolving the anchor and the hover throws rather
				// than moving. A preview the user cannot see beats a pointer
				// crossing a card and raising.
				const editor = controller.editor;
				try {
					editor.setSelection({ anchor: range.from, head: range.to });
					editor.revealRange(range);
				} catch {
					/* the span no longer exists */
				}
			},
			apply(edit, options) {
				const editor = controller.editor;
				try {
					editor.clearPreview?.();
					if (edit.baseRevision !== controller.snapshot.revision) return false;
					if (options?.applyTo === 'this_section_only') {
						if (!editor.dispatchAtomicOnlyHere) return false;
						editor.dispatchAtomicOnlyHere(edit, options.range);
					} else {
						editor.dispatchAtomic(edit);
					}
					return true;
				} catch {
					return false;
				}
			},
			sectionLinks() {
				return controller.sectionLinks.map((group) => ({ lines: [...group.lines] }));
			},
			linkableSections(headerLines) {
				const snapshot = controller.snapshot;
				const pack = getLanguagePack(controller.language);
				const semantics = headerLines.map((line) => {
					const section = snapshot.parsed.sections.find(
						(candidate) =>
							candidate.header && lineNumberAt(snapshot.text, candidate.header.from) === line
					);
					return linkableSemantic(pack, section?.header?.rawNamePart);
				});
				return (
					semantics.length > 0 &&
					semantics.every((semantic) => semantic !== undefined && semantic === semantics[0])
				);
			},
			linkSections(headerLines) {
				const editor = controller.editor;
				if (!editor.linkSections || !bridge.linkableSections(headerLines)) return false;
				const snapshot = controller.snapshot;
				const headers: number[] = [];
				for (const line of headerLines) {
					const from = snapshot.parsed.sections.find(
						(section) => section.header && lineNumberAt(snapshot.text, section.header.from) === line
					)?.header?.from;
					if (from === undefined) return false;
					headers.push(from);
				}
				try {
					// Every difference stays deliberate. Nothing names `replaceFrom`, so
					// this is the same non-destructive choice the picker opens on.
					editor.linkSections({
						headers,
						keepDifferent: (editor.getLinkDifferences?.(headers) ?? []).map(() => true)
					});
					return true;
				} catch {
					return false;
				}
			},
			unlinkSection(headerLine) {
				const editor = controller.editor;
				if (!editor.linkSections) return false;
				const group = bridge
					.sectionLinks()
					.find((candidate) => candidate.lines.includes(headerLine));
				if (!group) return false;
				const snapshot = controller.snapshot;
				const headers: number[] = [];
				for (const line of group.lines) {
					const from = snapshot.parsed.sections.find(
						(section) => section.header && lineNumberAt(snapshot.text, section.header.from) === line
					)?.header?.from;
					if (from === undefined) return false;
					headers.push(from);
				}
				try {
					// The picker's unlink path names one member. Repeating that path
					// through all but the last member dissolves a group of any size;
					// once only one survives, the field drops it by invariant.
					for (const header of headers.slice(0, -1)) {
						editor.linkSections({ headers: [header] });
					}
					return true;
				} catch {
					return false;
				}
			}
		};
		return untrack(() => assistant.registerDraftBridge(bridge));
	});

	const reducedMotion = prefersReducedMotion();

	// Run the rule engine for one revision and fold the diagnostics into the
	// snapshot before the controller stores it. Composition revisions reuse the
	// previous result so linting never runs on incomplete IME input.
	let lastDiagnostics: EditorSnapshot['diagnostics'] = [];
	let lastNativeDiagnostics: EditorSnapshot['diagnostics'] = [];
	let lastLintKey = '';
	let harperTimer: ReturnType<typeof setTimeout> | undefined;
	let harperRequest = 0;
	let harperPending = $state(false);
	let harperUnavailable = false;
	// The document Harper has actually answered for, or has nothing to say
	// about, which is the same thing to everyone downstream. See the memoized
	// branch of `enrichSnapshot`, which is where a document can otherwise lose
	// its request and never ask for another.
	let harperCoveredKey: string | undefined;
	let languageDetectorTimer: ReturnType<typeof setTimeout> | undefined;
	let languageDetectorStarted = false;
	let destroyed = false;
	let ownedHarperProvider: HarperDiagnosticProvider | undefined;
	let harperProviderPromise: Promise<HarperDiagnosticProvider | undefined> | undefined;
	let harperLifetime = new AbortController();
	let pageHidden = false;

	// Install before the outer provider import. Timers and import completions
	// cannot establish that a navigation was canceled; fresh input can.
	$effect(() => {
		const suspend = (): void => {
			harperLifetime.abort();
			harperProviderPromise = undefined;
			invalidateHarper();
			harperPending =
				shouldRunHarper(controller.snapshot) &&
				harperCoveredKey !== harperCoverage(lintKey(controller.snapshot));
		};
		const hide = (): void => {
			pageHidden = true;
			suspend();
		};
		const resume = (): void => {
			if (pageHidden || destroyed || !harperLifetime.signal.aborted) return;
			harperLifetime = new AbortController();
			invalidateHarper();
			publishSnapshot(controller.snapshot);
		};
		const show = (): void => {
			pageHidden = false;
		};
		window.addEventListener('pageshow', show);
		window.addEventListener('beforeunload', suspend);
		window.addEventListener('pagehide', hide);
		window.addEventListener('pointerdown', resume);
		window.addEventListener('keydown', resume);
		return () => {
			window.removeEventListener('pageshow', show);
			window.removeEventListener('beforeunload', suspend);
			window.removeEventListener('pagehide', hide);
			window.removeEventListener('pointerdown', resume);
			window.removeEventListener('keydown', resume);
		};
	});

	/** The provider for the current page lifetime, imported on first use. */
	async function currentHarperProvider(): Promise<HarperDiagnosticProvider | undefined> {
		const signal = harperLifetime.signal;
		if (signal.aborted) return undefined;
		const provider =
			harperProvider ??
			ownedHarperProvider ??
			(await (harperProviderPromise ??= loadHarper().then(({ createHarperDiagnosticProvider }) => {
				if (destroyed || signal.aborted) return undefined;
				return (ownedHarperProvider = createHarperDiagnosticProvider(
					undefined,
					() => harperLifetime.signal
				));
			})));
		return destroyed || signal.aborted ? undefined : provider;
	}

	/**
	 * Load the engine while the debounce runs, so the first answer waits for one
	 * of them rather than both. A failure stays with the shared attempt, and the
	 * lint that follows reports it.
	 */
	function prepareHarper(): void {
		currentHarperProvider().then(
			(provider) => provider?.prepare?.(),
			() => undefined
		);
	}

	async function lintWithHarper(
		request: Parameters<HarperDiagnosticProvider['lint']>[0],
		generation: number
	): Promise<Diagnostic[]> {
		const provider = await currentHarperProvider();
		if (!provider || generation !== harperRequest) return [];
		return provider.lint(request);
	}

	let nativeRules: NativeRules | undefined;
	let nativeRulesRequested = false;
	let nativeRulesStatus = $state<'pending' | 'failed' | 'ready'>('pending');

	function requestNativeRules(): void {
		if (nativeRulesRequested || destroyed) return;
		nativeRulesRequested = true;
		nativeRulesStatus = 'pending';
		void Promise.resolve()
			.then(() => loadNativeRules())
			.then(({ runRules }) => {
				if (destroyed) return;
				nativeRules = runRules;
				lastLintKey = '';
				publishSnapshot(controller.snapshot);
			})
			// A rejected import can carry any thrown value; it is logged, never trusted as data.
			.catch((error: unknown) => {
				if (destroyed) return;
				nativeRulesStatus = 'failed';
				console.error('Lyric checking could not load.', error);
				const message = 'Lyric checking could not load. Retry in Review.';
				controller.feedback.announce(message);
				controller.feedback.addToast({ message, duration: NOTICE_TOAST_DURATION });
			});
	}

	function retryNativeRules(): void {
		nativeRulesRequested = false;
		requestNativeRules();
	}
	const harperDelay = 250;
	const languageDetectorDelay = 150;

	// Whether the shape of the song is worth an opinion yet. A `document`-tier
	// rule is a claim about the whole transcription, and a transcription being
	// typed is one whose shape is wrong the entire way down: one distinct verse
	// until the second is written, one chorus until the repeat exists. So those
	// findings wait for a pause rather than for a line.
	//
	// Long, and deliberately so: this is not a debounce buying the linter time to
	// think, it is the linter waiting for the user to stop making the answer
	// change. Under a second it fires mid-sentence, which is the noise it exists
	// to remove.
	const settleDelay = 1500;
	let documentSettled = true;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	let settledText = '';

	function noteDocumentChange(snapshot: EditorSnapshot): void {
		if (snapshot.text === settledText) return;
		// The editor says outright when a change was one complete edit rather than
		// composition, so a press is never estimated from how much text moved.
		// `isTypingChange` is what is left: the changes nobody dispatched, which is
		// keystrokes, pastes and drops.
		const typing = !snapshot.atomic && isTypingChange(settledText, snapshot.text);
		settledText = snapshot.text;
		if (settleTimer !== undefined) clearTimeout(settleTimer);
		settleTimer = undefined;
		if (!typing) {
			// Text that arrived whole (a draft opened, a paste, a fix)
			// is a finished document, so its shape findings are right now.
			documentSettled = true;
			return;
		}
		documentSettled = false;
		settleTimer = setTimeout(() => {
			settleTimer = undefined;
			// `documentSettled` cannot be true here, because every assignment of it
			// clears this timer first, so `destroyed` is the whole guard.
			if (destroyed) return;
			documentSettled = true;
			// Nothing else emits a snapshot when typing merely stops, so the pause
			// has to re-publish the one in hand. Free, for the reason
			// `republishForSectionLinks` gives: the lint is memoized on the document,
			// so this only re-filters findings already computed.
			publishSnapshot(controller.snapshot);
		}, settleDelay);
	}

	function lintKey(snapshot: EditorSnapshot): string {
		const performerKey = controller.performers
			.map(
				(performer) =>
					`${performer.id}:${performer.normalizedKey}:${performer.aliases.join('\u001f')}`
			)
			.join('\u001e');
		return `${snapshot.conversion?.profile ?? 'genius'}\u0000${snapshot.conversion?.model.contentKind ?? 'unknown'}\u0000${controller.language}\u0000${performerKey}\u0000${snapshot.revision}\u0000${snapshot.text}`;
	}

	// What a Harper answer belongs to: the draft as well as the lint key, because
	// the same words in two drafts are two documents. Written once rather than at
	// each of the three places that compare it.
	function harperCoverage(key: string): string {
		return `${controller.draftId}\u0000${key}`;
	}

	function invalidateHarper(): number {
		harperRequest += 1;
		harperPending = false;
		if (harperTimer !== undefined) {
			clearTimeout(harperTimer);
			harperTimer = undefined;
		}
		return harperRequest;
	}

	function shouldRunHarper(snapshot: EditorSnapshot): boolean {
		return (
			!harperUnavailable &&
			controller.grammarCheckEnabled &&
			resolveLanguageTag(controller.language) === 'en' &&
			snapshot.text.trim().length > 0
		);
	}

	function scheduleHarper(
		snapshot: EditorSnapshot,
		nativeDiagnostics: EditorSnapshot['diagnostics']
	): void {
		const request = invalidateHarper();
		if (harperLifetime.signal.aborted) {
			harperPending =
				shouldRunHarper(snapshot) && harperCoveredKey !== harperCoverage(lintKey(snapshot));
			return;
		}
		const key = harperCoverage(lintKey(snapshot));
		if (!shouldRunHarper(snapshot)) {
			// Nothing is coming and nothing is owed: this document is as answered as
			// it is ever going to be. Left uncovered, the memoized branch below would
			// ask for it again on every snapshot the document takes.
			harperCoveredKey = key;
			return;
		}

		harperPending = true;
		prepareHarper();
		const language = controller.language;
		const profile = snapshot.conversion?.profile ?? 'genius';
		const { languageRanges } = projectionPolicyContext(snapshot);
		const performers = [...controller.performers];
		harperTimer = setTimeout(() => {
			harperTimer = undefined;
			void lintWithHarper(
				{
					text: snapshot.text,
					document: snapshot.parsed,
					profile,
					language,
					languageRanges,
					performers,
					revision: snapshot.revision
				},
				request
			)
				.then((harperDiagnostics) => {
					const current = controller.snapshot;
					if (
						request !== harperRequest ||
						current.composing ||
						harperCoverage(lintKey(current)) !== key
					) {
						return;
					}

					harperPending = false;
					harperCoveredKey = key;
					const merged = mergeHarperDiagnostics(nativeDiagnostics, harperDiagnostics);
					lastDiagnostics = merged;
					controller.onSnapshot(
						withFindings(
							current,
							filterForEditorState(current, merged, controller.sectionLinks, {
								settled: documentSettled
							}),
							false
						)
					);
				})
				.catch((error: unknown) => {
					if (request !== harperRequest || harperUnavailable) return;
					if (error instanceof HarperInitializationCanceled) {
						invalidateHarper();
						if (!harperLifetime.signal.aborted) publishSnapshot(controller.snapshot);
						return;
					}
					harperPending = false;
					// A provider that has failed is one nothing more is coming from,
					// here or on any later document, so this key is answered too.
					harperCoveredKey = key;
					harperUnavailable = true;
					console.error('Harper grammar checking is unavailable.', error);
					// A carried result was only a bridge to this answer. If no answer can
					// arrive, retire it instead of leaving a previous revision's opinion
					// in the document indefinitely.
					lastDiagnostics = nativeDiagnostics;
					const current = controller.snapshot;
					controller.onSnapshot(
						withFindings(
							current,
							filterForEditorState(current, nativeDiagnostics, controller.sectionLinks, {
								settled: documentSettled
							}),
							false
						)
					);
				});
		}, harperDelay);
	}

	function scheduleLanguageDetector(snapshot: EditorSnapshot): void {
		if (languageDetectorStarted) return;
		if (languageDetectorTimer !== undefined) clearTimeout(languageDetectorTimer);
		if (snapshot.text.length < 40) return;

		languageDetectorTimer = setTimeout(() => {
			languageDetectorTimer = undefined;
			languageDetectorStarted = true;
			void import('#lib/languages/detect.js')
				.then(({ loadStatisticalLanguageDetector }) => loadStatisticalLanguageDetector())
				.then(() => {
					if (destroyed) return;
					lastLintKey = '';
					publishSnapshot(controller.snapshot);
				})
				.catch((error: unknown) => console.error('Language recognition is unavailable.', error));
		}, languageDetectorDelay);
	}

	/**
	 * The snapshot with its findings folded in, marked while a check has yet to
	 * answer for its text. A snapshot republished from the controller carries
	 * the mark of its last publish, so it is set or cleared here every time.
	 */
	function withFindings(
		snapshot: EditorSnapshot,
		diagnostics: EditorSnapshot['diagnostics'],
		pending: boolean
	): EditorSnapshot {
		const next: EditorSnapshot = { ...snapshot, diagnostics };
		if (pending) next.checksPending = true;
		else delete next.checksPending;
		return next;
	}

	// The controller owns recovered links before the real editor is attached.
	// Reading the bindable handle directly here briefly sees its unrestored state.
	function enrichSnapshot(snapshot: EditorSnapshot): EditorSnapshot {
		if (
			snapshot.conversionRecovery ||
			snapshot.originalRecovery ||
			controller.snapshot.originalRecovery
		) {
			invalidateHarper();
			return withFindings(snapshot, [], false);
		}
		noteDocumentChange(snapshot);
		// Keep publishing text, selection and revisions while the first catalog
		// request is pending. Its completion always checks the latest snapshot.
		if (!nativeRules) {
			lastLintKey = lintKey(snapshot);
			if (snapshot.text.length > 0) requestNativeRules();
			// A catalog that failed to load is not coming: only a retry asks again.
			return withFindings(
				snapshot,
				[],
				snapshot.text.length > 0 && nativeRulesStatus === 'pending'
			);
		}
		if (!snapshot.composing) {
			const key = lintKey(snapshot);
			if (key === lastLintKey) {
				// A composing snapshot invalidates whatever Harper request was in
				// flight, and a composition that is *cancelled* changes no text, so
				// the snapshot that follows takes this memoized path, which is the one
				// path that never schedules, and Harper stays silent on that document
				// until the next real edit. Nothing on screen says so either: the
				// request is not pending, so the panel reads as complete.
				//
				// The coverage key is what tells "already answered" from "lost its
				// answer": it is only written once a request has actually landed (or
				// there was never one to make), so re-asking here cannot double-merge
				// findings into a list that already holds them.
				if (!harperPending && harperCoveredKey !== harperCoverage(key)) {
					scheduleHarper(snapshot, lastNativeDiagnostics);
				}
				return withFindings(
					snapshot,
					filterForEditorState(snapshot, lastDiagnostics, controller.sectionLinks, {
						settled: documentSettled
					}),
					harperPending
				);
			}
			const policy = projectionPolicyContext(snapshot);
			const context = buildRuleContext(
				controller.language,
				controller.performers,
				controller.ruleSet?.version ?? 'unavailable',
				snapshot.revision,
				snapshot.conversion?.profile,
				snapshot.conversion?.model.contentKind,
				policy.languageRanges,
				policy.confirmedFacts
			);
			const nativeDiagnostics = nativeRules(snapshot.parsed, context);
			nativeRulesStatus = 'ready';
			lastNativeDiagnostics = nativeDiagnostics;
			// An edit is complete the moment this snapshot arrives, but Harper's
			// replacement answer is still behind its debounce and worker pass. Carry
			// only unaffected findings across it so the list does not blink to
			// native-only and back: after a typed keystroke as much as after a fix,
			// because an open Harper row that blinked out came back closed. The
			// same snapshot re-linted for a new key (the language detector loading,
			// a language or performer change) keeps its Harper findings as they are:
			// they describe this very text and revision until Harper answers again.
			const sameSnapshot =
				snapshot.text === controller.snapshot.text &&
				snapshot.revision === controller.snapshot.revision;
			const carriedHarper = !shouldRunHarper(snapshot)
				? []
				: sameSnapshot
					? lastDiagnostics.filter((diagnostic) => isHarperRuleId(diagnostic.ruleId))
					: carryHarperDiagnosticsAcrossEdit(
							controller.snapshot,
							snapshot,
							lastDiagnostics,
							!snapshot.atomic
						);
			lastDiagnostics = mergeHarperDiagnostics(nativeDiagnostics, carriedHarper);
			lastLintKey = key;
			scheduleLanguageDetector(snapshot);
			scheduleHarper(snapshot, nativeDiagnostics);
		} else {
			invalidateHarper();
		}
		return withFindings(
			snapshot,
			filterForEditorState(snapshot, lastDiagnostics, controller.sectionLinks, {
				settled: documentSettled
			}),
			harperPending
		);
	}

	function publishSnapshot(snapshot: EditorSnapshot): void {
		const enriched = enrichSnapshot(snapshot);
		controller.onSnapshot(enriched);
	}

	/**
	 * Re-run the suppression over the snapshot already in hand.
	 *
	 * A link made, taken off, or read back out of the draft changes no text, and
	 * an effects-only transaction deliberately emits no snapshot, so nothing
	 * would re-run `filterForEditorState`, which is where an answered
	 * `section.unlinked-repeat` is hidden. It worked by accident until now:
	 * applying the card collapses the selection, and that is a snapshot. Restoring
	 * a draft's links at boot collapses nothing, so a reload came back with the
	 * suggestion still on every linked section and it went away on the first press
	 * in the document, on the first selection change that emitted one.
	 *
	 * Costs nothing it did not already cost: the lint is memoized on the document,
	 * so this re-filters the diagnostics that were already computed, and the
	 * snapshot re-adopted is byte for byte the one in hand, so no save is dirtied.
	 */
	function republishForSectionLinks(): void {
		publishSnapshot(controller.snapshot);
	}

	onDestroy(() => {
		destroyed = true;
		harperLifetime.abort();
		if (settleTimer !== undefined) clearTimeout(settleTimer);
		if (languageDetectorTimer !== undefined) clearTimeout(languageDetectorTimer);
		invalidateHarper();
		void Promise.all([harperProvider?.dispose(), ownedHarperProvider?.dispose()]).catch(
			(error: Error) => console.error('Harper worker cleanup failed.', error)
		);
	});

	const editorContext = $derived<EditorDisplayContext>({
		profile: controller.profile,
		language: controller.language,
		performers: controller.performers,
		ruleSetVersion: controller.ruleSet?.version ?? 'unavailable',
		parsed: controller.snapshot.parsed,
		diagnostics: {
			revision: controller.snapshot.revision,
			items: controller.unignoredDiagnostics
		},
		voiceGroups: resolveProfileVoiceGroupRanges(controller.snapshot, controller.performers),
		languagePack: getLanguagePack(controller.language),
		reducedMotion,
		sources: [...controller.sources.values()]
	});

	const editorCallbacks: LyricEditorCallbacks = {
		onPerformersPasted: (performers) => controller.adoptPastedPerformers(performers),
		onGeniusFormattingPasted: (range) => controller.convertPastedGeniusHeaders(range),
		onTimedLyricsPasted: (range) => void controller.readPastedTimes(range),
		onSnapshot: publishSnapshot,
		// Assignment happens inline in the floating card; the right panel keeps
		// whatever tab the user chose.
		onAssignRequest: () => {},
		onAddPerformer: (displayName) => controller.addPerformer(displayName),
		onPerformerRecordsChanged: (delta) => controller.adoptPerformerRecords(delta),
		getNextPerformerOrder: () => controller.nextPerformerOrder,
		onPerformerRenamed: ({ performerId, previousName, displayName }) =>
			controller.adoptHeaderRename(performerId, previousName, displayName),
		onSectionDetailRequest: (sectionId) => {
			controller.openSectionDetails(sectionId);
			editorExpanded = false;
			if (phone.current) mobileView = 'tools';
		},
		// Either format answers this inside the editor: Genius picks a header,
		// Musixmatch tags the stanza. The shell only carries out the tag.
		onSectionHeaderRequest: () => {},
		onConversionAction: (action) => controller.applyConversionAction(action),
		// `Ctrl-Alt-U`, and the action bar's own press goes through the controller
		// directly, and it is one implementation either way, because the edit is the
		// session's to dispatch.
		onUnknownMarkerRequest: () => {
			if (controller.profile === 'musixmatch') return false;
			controller.insertUnknownMarker();
			return true;
		},
		// Reported rather than asked: `Mod-F` is bound to the window and the panel
		// closes from `Escape` and from its own control, so the tray's glyph would
		// otherwise burn accent over a bar that had already gone.
		onSearchOpenChange: (open) => controller.noteSearchOpen(open),
		// Keyboard diagnostic navigation travels to the diagnostic. A pointer
		// resting on one in the editor never arrives here: it opens the popover
		// in place and leaves Review on the row it had open.
		onDiagnosticActivate: (diagnostic, range) => {
			if (!phone.current) {
				controller.navigateToDiagnostic(diagnostic);
				return;
			}
			mobileView = 'review';
			controller.setActiveTab('linter');
			controller.highlightDiagnostic(diagnostic);
			void openMobileFinding(diagnostic, range).then(async () => {
				await tick();
				if (!phone.current || mobileView !== 'review') return;
				const decision = () =>
					workspaceElement?.querySelector<HTMLElement>(
						'.diagnostic-card--expanded .diagnostic-list__navigate'
					);
				const target =
					decision() ?? workspaceElement?.querySelector<HTMLElement>('#document-panel');
				// Review's first download can outlast the render tick. The pending
				// panel must dismiss the keyboard while its decision is unavailable.
				target?.focus({ preventScroll: true });
				if (decision()) return;
				const findingKey = controller.activeDiagnosticKey;
				try {
					await import('./RightPanel.svelte');
				} catch {
					// The focused loading surface owns the refusal and Retry.
					return;
				}
				await tick();
				const focus = document.activeElement;
				if (
					!workspaceElement?.isConnected ||
					!phone.current ||
					mobileView !== 'review' ||
					!reviewFocused ||
					controller.activeDiagnosticKey !== findingKey ||
					(focus !== target && !(target && !target.isConnected && focus === document.body))
				)
					return;
				decision()?.focus({ preventScroll: true });
			});
		},
		onDiagnosticHighlight: (diagnostic) => controller.highlightDiagnostic(diagnostic),
		onAnnouncement: (message) => controller.feedback.announce(message),
		onRefusal: (message) => controller.feedback.report(message),
		createPerformerEdit: ({ range, performerIds, sectionPerformerIds }) => {
			const snapshot = controller.snapshot;
			if (controller.profile === 'musixmatch') {
				const sectionId = snapshot.parsed.sections.find(
					(section) => section.from <= range.from && range.from <= section.to
				)?.conversionSectionId;
				if (sectionId)
					controller.applyConversionAction({
						kind: 'assignVoice',
						range,
						sectionId,
						performerIds: [...performerIds]
					});
				return undefined;
			}
			const result = assignVoiceGroup({
				revision: snapshot.revision,
				text: snapshot.text,
				document: snapshot.parsed,
				selection: { anchor: range.from, head: range.to },
				performerIds: [...performerIds],
				sectionPerformerIds,
				roster: controller.performers
			});
			if (result.status === 'applied') return result.edit;
			const reason = (result.blocked ?? result.reason).replaceAll('-', ' ');
			controller.feedback.announce(`Performer assignment blocked: ${reason}.`);
			return undefined;
		},
		createUnknownVoiceEdit: ({ range, styleSlot }) => {
			const snapshot = controller.snapshot;
			if (controller.profile === 'musixmatch') {
				const sectionId = snapshot.parsed.sections.find(
					(section) => section.from <= range.from && range.from <= section.to
				)?.conversionSectionId;
				if (sectionId)
					controller.applyConversionAction({
						kind: 'assignVoice',
						range,
						sectionId,
						performerIds: []
					});
				return undefined;
			}
			const request: UnknownVoiceRequest = {
				revision: snapshot.revision,
				text: snapshot.text,
				document: snapshot.parsed,
				selection: { anchor: range.from, head: range.to }
			};
			if (styleSlot !== undefined) request.styleSlot = styleSlot;
			const result = assignUnknownVoice(request);
			if (result.status === 'applied') {
				// The chip pressed is the answer `The performer is unknown`, so the
				// finding this edit creates arrives already accepted, since a card asking
				// the question the picker just answered is the workbench arguing
				// with itself. Written before the edit lands: nothing can settle in
				// between, and the next settled lint matches it to the finding.
				controller.recordAcceptedOccurrence(
					unknownVoiceAcceptanceKey(snapshot.text, range, result.styleSlot)
				);
				return result.edit;
			}
			const reason = (result.blocked ?? result.reason).replaceAll('-', ' ');
			controller.feedback.announce(`Unknown voice assignment blocked: ${reason}.`);
			return undefined;
		},
		createPerformerLegendEdit: ({ sectionFrom, assignments, unwrapSlots }) => {
			const snapshot = controller.snapshot;
			const result = assignVoiceLegend({
				revision: snapshot.revision,
				text: snapshot.text,
				document: snapshot.parsed,
				sectionFrom,
				assignments: assignments.map((assignment) => ({
					...assignment,
					performerIds: [...assignment.performerIds]
				})),
				roster: controller.performers,
				unwrapSlots
			});
			if (result.status === 'applied') return result.edit;
			controller.feedback.announce('Those section performers could not be assigned.');
			return undefined;
		},
		createSectionHeaderEdit: ({ range, headerName, ordinal, numberedHeaderTerms }) => {
			const snapshot = controller.snapshot;
			const result = insertSectionHeader({
				revision: snapshot.revision,
				text: snapshot.text,
				document: snapshot.parsed,
				sectionFrom: range.from,
				headerName,
				ordinal,
				numberedHeaderTerms
			});
			if (result.status === 'applied') return result.edit;
			controller.feedback.announce('That section header could not be inserted here.');
			return undefined;
		},
		// Pressed in a popover, so the receipt is drawn at the foot of the lyrics.
		onApplyDiagnosticFix: (diagnostic, fix) => controller.applyFix(diagnostic, fix, 'lyrics'),
		// The popover's batch is the panel card's batch: same planner, same
		// visible diagnostics, so the same fix offers the same count wherever the
		// user meets it.
		countDiagnosticFixBatch: (diagnostic, fix) => controller.fixBatchSize(diagnostic, fix),
		diagnosticFixBatchEdit: (diagnostic, fix) => controller.fixBatchEdit(diagnostic, fix),
		onApplyDiagnosticFixBatch: (diagnostic, fix) =>
			controller.applyFixBatch(diagnostic, fix, undefined, 'lyrics'),
		onIgnoreDiagnostic: (diagnostic) => controller.ignoreDiagnostic(diagnostic),
		onSetLanguage: (language) => controller.setLanguage(language),
		onConversionReviewRequest: (diagnostic) => controller.openConversionReview(diagnostic),
		// The song dropped onto the lyrics it belongs to. The editor recognized the
		// file and knows nothing else about it; where the bytes go is the media
		// store's business. False when the draft has no store yet, so the drop
		// falls back to the editor's own handling rather than vanishing. The
		// attach is a promise this hook has no way to wait for, which is fine: it
		// reports its own progress in the strip it is about to draw.
		onAudioFileDropped: (file) => {
			const media = controller.media;
			if (!media) return false;
			void media.attachFile(file);
			return true;
		},
		// Lyrics that bring their times. The song dragged in with them waits, so
		// it lands on the draft the lyrics ended up in.
		onTimedLyricsFileDropped: (file, audio) => {
			void controller.dropTimedLyrics(file, audio !== undefined).then(() => {
				if (audio) void controller.media?.attachFile(audio);
			});
			return true;
		},
		// Read on every typed transaction, so it answers off the source rather than
		// the mirrored readout and does nothing else.
		onRequestMediaTime: () => {
			const player = controller.media?.player;
			return player?.attached ? player.liveTime() : undefined;
		},
		// The sync tap's whole question in one read, taken at the moment of the
		// press for the same reason the time above is `liveTime()`. `playing` is
		// the player's own intent-inclusive answer, so a tap made while a start is
		// still settling counts as a tap the user meant.
		onRequestMediaPlayback: () => {
			const player = controller.media?.player;
			if (!player?.attached) return undefined;
			return { time: player.liveTime(), rate: player.rate, playing: player.playing };
		},
		// The clipboard pair: what a metadata-carrying copy says about this
		// draft's song, and what a pasted fragment's source is worth here. Both
		// are the media store's questions; the editor has no standing in either.
		onRequestMediaSource: () => controller.media?.clipboardSource(),
		onMediaSourcePasted: (source) => {
			void controller.media?.adoptPastedSource(source);
		},
		// The marker says "Play from 1:23", so it plays: seeking without starting
		// would leave the user to press a second control to get what the first one
		// promised. The seek cancels the resume rewind on its way through, so
		// playback begins at the anchored moment and not two seconds before it.
		// A whole synced song changes no text, so nothing else would ever write it
		// down. See `onLineAnchorsChanged` on the controller.
		onLineAnchorsChanged: () => {
			anchors = editorHandle?.getLineAnchors?.() ?? [];
			controller.onLineAnchorsChanged();
		},
		// Unlinking moves no text, so this is the only thing that writes it down,
		// and the only thing that re-asks whether the suggestion it answered is
		// still worth showing.
		onSectionLinksChanged: () => {
			controller.onSectionLinksChanged();
			republishForSectionLinks();
		},
		onSectionLinkRequest: (request, origin) => {
			// Only an explicit request navigates. Reading or selecting lyrics keeps
			// the current tool and its pending decision in place.
			if (origin?.takesFocus === false) return;
			// A Genius link is reviewed over the lyrics it compares, so asking for
			// one leaves the open tool, the dock and the phone view where they are.
			if (controller.profile !== 'musixmatch') {
				controller.openLinking(request.range.from);
				return;
			}
			// A Musixmatch section is a tag: its rule names it, and a request that
			// names only a caret means the tagged stanza the caret is in. Either
			// opens the same review over the lyrics. With no linkable stanza there,
			// Linking says why.
			if (request.sectionId) {
				controller.openSectionLinking(request.sectionId);
				return;
			}
			if (controller.openLinkingAt(request.range)) return;
			controller.setActiveTab('linking');
			editorExpanded = false;
			if (phone.current) mobileView = 'tools';
			void tick().then(() => {
				workspaceElement?.querySelector<HTMLElement>('[data-linking-heading]')?.focus();
			});
		},
		onSeekMedia: (time) => {
			const player = controller.media?.player;
			if (!player?.attached) return;
			player.seek(time);
			player.play();
		},
		// The editor owns the mode and this only reacts, which is what keeps the
		// tape and the mode from ever disagreeing: `Escape` and running out of lines
		// end a run without the shell being asked, and both arrive here.
		onLyricSyncChange: (active, startAt, scoped, reason) => {
			syncing = active;
			syncScoped = active && (scoped ?? false);
			const player = controller.media?.player;
			if (active) {
				// Wherever the editor put the caret, because a run is one pass over the
				// document against one pass of the audio and the two ends have to begin
				// in the same place. That is 0 for a fresh pass and the resumed line's
				// own time for a half-timed song; the editor decides which, because the
				// anchors are the editor's. An absent `startAt` is the editor saying
				// the tape must be left where the user parked it, in a selection-scoped
				// run with no timed line above the selection, so seeking anywhere,
				// 0 included, would destroy the one position somebody chose.
				if (startAt !== undefined) player?.seek(startAt);
				player?.play();
				// On phones, focus the tap control so syncing never opens the keyboard.
				// On desktop the tap is a keystroke, so the run cannot start with focus in the
				// button that started it. This is a deliberate focus move into a mode
				// the user just asked for, not the editor grabbing the caret, and it
				// is deferred a frame, because this hook fires synchronously inside
				// the press that turned the mode on: the click's own default
				// processing and the re-render the state flip schedules both run
				// after a synchronous call, and either can take the focus straight
				// back. Left synchronous, a run started with focus on the scrubber,
				// which is where a scoped run's own design just had the user parking
				// the tape, came up with the space bar answering nothing. One frame
				// later the press has fully played out and nothing contests it.
				requestAnimationFrame(() => {
					if (!syncing) return;
					if (phone.current) {
						workspaceElement
							?.querySelector<HTMLButtonElement>('.media-strip__tap')
							?.focus({ preventScroll: true });
					} else editorHandle?.focus();
				});
			} else if (reason !== 'profile') {
				player?.pause();
			}
		},
		// The editor holds the times the run started from and says when stopping
		// early left them worth asking about. The strip draws the question in the
		// sync control's own slot; this only mirrors it.
		onLyricSyncRetimeChange: (next) => {
			retime = next;
		},
		// The same for a linked fill: the editor says what one tap wrote and for
		// how long the notice stands, and the strip draws it with the way out.
		onLyricSyncFillChange: (next) => {
			syncFill = next;
		},
		// A toast and nothing else. The editor has already announced the same
		// sentence (it owns the run and the message is its own) so announcing here
		// as well would read it into the live region twice for one event. Every
		// one of these is a refusal or an instruction, a sentence the user has not
		// read before, so it gets the notice's reading time and not a
		// confirmation's.
		onLyricSyncNotice: (message) =>
			void controller.feedback.addToast({ message, duration: NOTICE_TOAST_DURATION })
	};

	let shortcutsDialog = $state<ReturnType<typeof ShortcutsDialog>>();
	let syncing = $state(false);
	// What a run stopped early left asked, as the editor reports it.
	let retime = $state<{ changed: number }>();
	// What a linked fill wrote, while the editor still has it standing.
	let syncFill = $state<{ section: string; from: string; lines: number; syncing: boolean }>();
	// Whether the active run covers a selection rather than the song, reported
	// by the editor with the mode itself, because the editor owns the scope.
	let syncScoped = $state(false);
	let following = $state(true);
	let anchors = $state<readonly LineAnchor[]>([]);
	let syncOwner: EditorHandle | undefined;
	const anchorCount = $derived(anchors.length);

	// Two anchor lists that say the same thing about the same lines. An anchor is
	// a line and a time and nothing else, so this is the whole of the comparison.
	function sameAnchors(current: readonly LineAnchor[], next: readonly LineAnchor[]): boolean {
		return (
			current.length === next.length &&
			current.every((anchor, index) => {
				const other = next[index]!;
				return anchor.line === other.line && anchor.time === other.time;
			})
		);
	}

	// Read off the snapshot rather than asked for through the handle: the anchors
	// carry their own line numbers and the text is already here.
	const allLinesTimed = $derived(
		everyLyricLineTimed(controller.snapshot.text, anchors, controller.profile)
	);

	// Whether a run standing here has timed lines to skip past. A song synced
	// once and then split into more lines is timed everywhere except the new
	// ones, and re-listening through verses that are already right is the wait
	// the skip control exists to remove. Off the snapshot for the same reason as
	// `allLinesTimed`, plus the selection: a tap moves the caret and writes an
	// anchor, and both arrive here as state this derivation already reads.
	const skippableAhead = $derived(
		timedLinesSkippable(
			controller.snapshot.text,
			anchors,
			controller.snapshot.selection.head,
			controller.profile
		)
	);

	// Whether a press on the sync control would scope the run to the selection:
	// the same question the editor's own `selectionScope` answers on entry, off
	// the snapshot the shell already holds, so the strip's label can say what the
	// press will do before it is made.
	const selectionSyncable = $derived(
		selectionCoversLyricLine(
			controller.snapshot.text,
			controller.snapshot.selection,
			controller.profile
		)
	);

	// Two timed lines is the floor for a scroll to mean anything: with one, the
	// document never moves and the control would promise something it cannot do.
	const followControl = {
		get available() {
			return anchorCount >= 2;
		},
		get active() {
			return following;
		},
		toggle: () => {
			following = !following;
			editorHandle?.setFollowPlayhead?.(following);
		}
	};

	const lyricSync = {
		get active() {
			return syncing;
		},
		get complete() {
			return allLinesTimed;
		},
		get scopesSelection() {
			return selectionSyncable;
		},
		get canSkip() {
			// A scoped run hides the skip rather than capping it: the jump is
			// measured against the whole document, and inside a selection's few
			// lines it would be a control that mostly refuses.
			return skippableAhead && !syncScoped;
		},
		get retime() {
			return retime;
		},
		get fill() {
			return syncFill;
		},
		// The editor says what it did (the caret, the tape and its own
		// announcement), so nothing is said here. The control leaves with the
		// notice, and pressed from the keyboard it takes focus with it, so focus
		// goes where a run's keys are: the lyric, or the tap on a phone.
		timeByHand: () => {
			if (!editorHandle?.timeLyricSyncByHand?.()) return;
			requestAnimationFrame(() => {
				if (!syncing || document.activeElement !== document.body) return;
				if (phone.current) {
					workspaceElement
						?.querySelector<HTMLButtonElement>('.media-strip__tap')
						?.focus({ preventScroll: true });
				} else editorHandle?.focus();
			});
		},
		toggle: () => editorHandle?.setLyricSync?.(!syncing),
		tap: () => editorHandle?.tapLyricSync?.(),
		skip: () => editorHandle?.skipLyricSync?.(),
		// Either answer is drawn by the row leaving and, for a restore, by the
		// times changing back, so the sentence is for a screen reader alone.
		answerRetime: (keep: boolean) => {
			const changed = retime?.changed ?? 0;
			if (!editorHandle?.answerLyricSyncRetime?.(keep)) return;
			controller.feedback.announce(
				keep
					? 'Kept the new timing.'
					: `Restored the previous timing for ${changed} ${changed === 1 ? 'line' : 'lines'}.`
			);
		}
	};

	// A handle arriving is the only thing this pass answers to, so the hand-off
	// itself runs untracked: it reads back what it has just written (the editor's
	// own anchors and links) and an editor that holds those in reactive state (the
	// mock does; CodeMirror does not) would otherwise re-enter this effect forever.
	$effect(() => {
		const handle = editorHandle;
		untrack(() => {
			// Sync mode belongs to one editor instance. A draft switch replaces that
			// editor, but the shell survives the keyed remount; carrying its `syncing`
			// mirror across made the fresh editor draw `Stop syncing` while its own mode
			// was already off. Pressing the control then asked that editor to turn off
			// again, produced no change callback, and left the shell stuck forever.
			//
			// Treat an editor hand-off as the end of the old run. This also covers an
			// HMR/remount without coupling the rule to draft navigation specifically.
			if (handle !== syncOwner) {
				syncOwner = handle;
				if (syncing) controller.media?.player.pause();
				syncing = false;
				syncScoped = false;
				// The held times belonged to the editor that is gone, so there is
				// nothing left to put back: leaving a draft keeps the new timing.
				retime = undefined;
				syncFill = undefined;
			}
			controller.setEditorHandle(handle);
			// Read the anchors back on the same pass, because that call is where a
			// remount gets the draft's own timings re-seated onto it, through
			// `setLineAnchors`, which deliberately reports nothing (it is the draft being
			// read back, not changed). Without this the shell's copy stays as it was left
			// by whichever editor is being replaced, and with a paused track nothing else
			// re-reads it: a fully timed song comes back from a draft switch still
			// offering `Sync lyrics`, and the follow control still hidden.
			anchors = handle?.getLineAnchors?.() ?? [];
			// The same call re-seats the draft's links, and unlike the anchors those
			// decide what the linter shows.
			republishForSectionLinks();
		});
	});

	// Re-lint when grammar checking is switched on or off. Toggling the preference
	// changes no text, so nothing else republishes. This is the same explicit
	// re-adoption `republishForSectionLinks` exists for. Clearing `lastLintKey`
	// makes the native pass recompute and `scheduleHarper` run again; when the
	// preference is off that call early-returns, so the merged Harper findings drop
	// on the way past. The first run only records the value the controller booted
	// with (the async preference load may flip it a tick later, which re-runs this).
	let appliedGrammarCheck: boolean | undefined;
	$effect(() => {
		const enabled = controller.grammarCheckEnabled;
		if (appliedGrammarCheck === enabled) return;
		const first = appliedGrammarCheck === undefined;
		appliedGrammarCheck = enabled;
		if (first) return;
		lastLintKey = '';
		publishSnapshot(controller.snapshot);
	});

	// The transport keys, bound to the window and not to the document. The pause
	// is wanted most at exactly the moments the caret has left the text (reading
	// a finding, aiming a scrubber, renaming the draft) so a binding that only
	// answered inside the editor answered in the wrong half of the loop.
	//
	// Attachment and a remembered-but-unloaded source are the only reactive media
	// values read here, so the listener follows attach, detach, and a pending
	// source arriving or being spent: a handful of transitions, not every
	// playhead tick. It binds while there is anything to control *or* anything to
	// load: a bare Escape brings a remembered song that is waiting on a gesture.
	$effect(() => {
		const media = controller.media;
		const player = media?.player;
		if (!player?.attached && media?.pendingName === undefined) return;
		return bindTransportShortcuts({
			transport: (action) => {
				if (!player?.attached) return false;
				player.transport(action);
				return true;
			},
			// The tape is remembered but not here yet, and a bare Escape is what the
			// strip's `Load audio` control makes, so the reach-for key makes it too.
			// Nothing to load while something is attached or a load is in flight.
			//
			// A remembered local file is left to its own control. Reopening one
			// takes a permission prompt or a file chooser, and the browser gives
			// neither to `Escape`, the one key that never counts as user
			// activation. Answering it here spent the press on a reconnect that
			// could only fail, in silence.
			load: () => {
				if (!media || media.player.attached || media.pendingName === undefined || media.busy) {
					return false;
				}
				if (media.pendingSource === 'file') return false;
				void media.reconnect();
				return true;
			},
			// The sync chord starts a run where the strip offers one and stops one
			// wherever it is. It is the strip control's own press, so it asks what
			// the strip asks before drawing that control: an editor that can enter
			// the mode, and a source that is attached.
			//
			// **An open retime question is answered first.** The strip draws the
			// question in the sync control's slot so that no second run starts
			// over it, and the chord is that control's press. Entering a run
			// settles the question as kept, so a run started here took
			// `Restore previous` away with nothing said. So the chord is taken,
			// says what it is waiting for on both channels, and puts focus on the
			// question, where `Tab` reaches both answers.
			sync: () => {
				if (!editorHandle?.setLyricSync) return false;
				if (!syncing && !player?.attached) return false;
				if (!syncing && retime) {
					controller.feedback.report(
						'Choose Keep new timing or Restore previous before syncing again.'
					);
					workspaceElement
						?.querySelector<HTMLElement>('.media-strip__retime')
						?.focus({ preventScroll: true });
					return true;
				}
				lyricSync.toggle();
				return true;
			},
			// While a run is under way, a bare space is the tap wherever it lands,
			// short of a surface that types or presses with it. Without this, the
			// space bar paused the tape the moment focus left the editor, which is
			// exactly where a scoped run's own design sends it: to the scrubber, to
			// park the tape. Read here rather than rebinding on run changes, because
			// the callbacks close over the live state.
			tap: () => {
				if (!syncing) return false;
				editorHandle?.tapLyricSync?.();
				return true;
			},
			play: () => {
				if (!player?.attached) return false;
				player.play();
				return true;
			},
			pause: () => {
				if (!player?.attached) return false;
				player.pause();
				return true;
			}
		});
	});

	// The software keyboard's height, published for `responsive.css` to hang the
	// transport on. It runs whenever the workbench is mounted rather than only
	// while audio is attached: the measurement costs nothing until a keyboard
	// opens, and a listener bound on attach would miss one that was already up.
	$effect(() => trackKeyboardInset());

	// Where the audio is, pushed into the anchor gutter, which fills one dot and
	// is the entire extent of what playback is permitted to do to the document.
	// It is deliberately not conditional on playing: a paused track still has a
	// position, and showing it is how the user finds their way back to it. But
	// whether the tape is running rides along, because a pause that lasts lets
	// the editor rest the wash across the marked line's text; the line number
	// and timestamp keep the color, which is that way back.
	//
	// The anchors are read on the same pass and deliberately so: an edit that
	// shifts a timed line arrives as a document change, which `onAnchorsChanged`
	// stays quiet for, so this tick is what re-reads them. What it must not do is
	// *assign* them every time. The playhead arrives several times a second, and
	// a fresh array identity per tick re-ran `everyLyricLineTimed` (a walk of the
	// whole text), the skip predicate, and the cue-point push over a list that had
	// not changed since the last tap. Same lines at the same times, same array.
	$effect(() => {
		const player = controller.media?.player;
		editorHandle?.setMediaPlayhead?.(
			player?.attached ? player.currentTime : undefined,
			player?.playing ?? false
		);
		const next = editorHandle?.getLineAnchors?.() ?? [];
		// Untracked, because the comparison reads the very state it may write:
		// tracked, the effect would depend on its own assignment.
		untrack(() => {
			if (!sameAnchors(anchors, next)) anchors = next;
		});
	});

	// The timed lines are what the side keys step between. The transport owns the
	// arithmetic, as it owns every other rule about where the playhead lands; all
	// it is told here is the moments, so a press from the strip and a press of the
	// key cannot disagree about what "back" means.
	$effect(() => {
		controller.media?.player.setCuePoints(anchors.map((anchor) => anchor.time));
	});

	// Language and roster changes do not create a CodeMirror transaction. Re-run
	// the rules against the current immutable document so the selector updates
	// diagnostics immediately instead of waiting for the next keystroke.
	$effect(() => {
		const current = controller.snapshot;
		// Protected recovery deliberately has no checking result to memoize.
		if (current.conversionRecovery || current.originalRecovery || current.composing) return;
		const key = lintKey(current);
		if (key === lastLintKey) return;
		publishSnapshot(current);
	});
</script>

<main
	bind:this={workspaceElement}
	{@attach (node) => {
		// Only a document load starts an entrance; a guarded-save fork keeps this session.
		if (controller.draftSession) return workspaceEntrance(node);
	}}
	class="workspace"
	class:workspace--expanded={!phone.current && editorExpanded}
	data-mobile-view={mobileView}
	data-video-floating={floatingVideo}
	data-review-focused={reviewEditorVisible}
	data-testid="workspace"
	data-entrance-pending={entranceReadySession !== controller.draftSession}
	data-diagnostics-pending={!controller.isEmpty && nativeRulesStatus === 'pending'}
>
	<h1 class="sr-only">LyricLint transcription workbench</h1>

	<!-- The toolbar spans both columns: the draft's name, its save state, and the
	     commands that act on the whole document belong to the window, not to the
	     editor half of it. The panel's tabs then hang directly under it. -->
	<DocumentToolbar {controller} {brandRevealed} />

	<section
		class="editor-region"
		style:--editor-actions-width="{editorActionsWidth}px"
		style:--editor-actions-height="{editorActionsHeight}px"
		aria-label="Lyrics workspace"
		aria-hidden={editorHidden}
		inert={editorHidden}
	>
		<!-- Level with the panel's tab strip, so the two read as one band under the
		     toolbar: the editor's commands at the left of the window, the panel's
		     tabs at the right. -->
		<EditorActions
			{controller}
			{editorExpanded}
			bind:width={editorActionsWidth}
			bind:height={editorActionsHeight}
			onToggleEditor={toggleEditor}
			openMediaPicker={controller.media ? openMediaPicker : undefined}
		/>

		<div class="editor-host" data-testid="editor-region">
			{#key controller.draftSession}
				{@const mountedSession = controller.draftSession}
				<EditorComponent
					initialText={controller.snapshot.text}
					initialConversion={controller.snapshot.conversion}
					initialConversionRecovery={controller.snapshot.conversionRecovery}
					initialSelection={controller.snapshot.selection}
					initialRevision={controller.snapshot.revision}
					context={editorContext}
					sectionGhosts={false}
					diagnosticsInPanel={phone.current}
					callbacks={editorCallbacks}
					bind:handle={editorHandle}
					onready={() => {
						entranceReadySession = mountedSession;
						onready?.();
					}}
					{onerror}
				/>
			{/key}
		</div>
		{#if lyricsReceipt}
			<div class="editor-receipt">
				<FixReceipt
					receipt={lyricsReceipt}
					compact={phone.current}
					onShowLine={showFixedLine}
					onUndo={() => controller.undoFixReceipt()}
					onLeave={focusAfterLyricsUndo}
				/>
			</div>
		{/if}
		<DraftStart {controller} />
	</section>

	{#if panelInitialized}
		<LazyContent
			name="Document panel"
			load={() => import('./RightPanel.svelte')}
			panelProps={{
				controller,
				assistant,
				nativeRulesStatus,
				grammarPending: harperPending,
				onRetryNativeRules: retryNativeRules,
				collapsed: panelCollapsed,
				mobile: phone.current,
				reviewFocused,
				onOpenFinding: openMobileFinding,
				onReviewList: showReviewList,
				onRevealIgnored: revealIgnoredFinding,
				onShowEditor: showEditorFromLinking,
				onShowFixedLine: showFixedLine,
				onShowShortcuts: () => shortcutsDialog?.show(),
				renderVideo: false
			}}
		>
			{#snippet pendingSurface(content)}
				<aside
					id="document-panel"
					tabindex="-1"
					class="right-panel"
					aria-label="Document panel"
					aria-hidden={panelCollapsed}
					inert={panelCollapsed}
				>
					{@render content()}
				</aside>
			{/snippet}
		</LazyContent>
	{/if}

	{#if controller.media?.player.sourceKind === 'youtube'}
		<div class="workspace-video"><MediaVideo media={controller.media} /></div>
	{/if}
	<div class="workspace-media">
		<!-- Only when there is something to control: an empty transport reports a
		     state that could not have been otherwise, which is the same reason the
		     counts in the Song tab wait for a count worth stating. -->
		{#if controller.media && (controller.media.player.attached || controller.media.pendingName)}
			<LazyContent
				name="audio controls"
				load={loadMediaStrip}
				panelProps={{
					media: controller.media,
					sync: lyricSync,
					follow: followControl,
					announce: (message: string) => controller.feedback.announce(message)
				}}
			>
				{#snippet pendingSurface(content)}
					<div class="media-strip">{@render content()}</div>
				{/snippet}
			</LazyContent>
		{/if}
	</div>

	<nav class="mobile-navigation" aria-label="Workbench views" bind:offsetHeight={navigationHeight}>
		<div class="segmented mobile-navigation__views">
			<button
				type="button"
				class="button button--quiet"
				aria-pressed={mobileView === 'write'}
				onclick={() => showMobileView('write')}
			>
				Write
			</button>
			<button
				id="mobile-review-control"
				type="button"
				class="button button--quiet"
				aria-pressed={mobileView === 'review'}
				onclick={() => showMobileView('review')}
			>
				{reviewCount > 0 ? `Review (${reviewCount})` : 'Review'}
			</button>
			<button
				type="button"
				class="button button--quiet"
				aria-pressed={mobileView === 'tools'}
				onclick={() => showMobileView('tools')}
			>
				Tools
			</button>
		</div>
	</nav>

	{#if controller.media}
		<!-- One shared audio dialog behind the tray's note glyph and the strip's
		     pencil: the triggers live where they act, the dialog mounts once at
		     the workspace root so it survives either surface. -->
		<MediaPicker bind:this={mediaPicker} media={controller.media} draftTitle={controller.title} />
	{/if}

	{#if controller.linkReview}
		<!-- Mounted here rather than in the Linking panel: a header's link icon, a
		     section rule's link control and a Review finding ask for it too, with
		     any tool (or none) showing. A Musixmatch draft's sections are tags, so
		     its review is fed by its own host. -->
		{#if controller.linkReview.section}
			<LazyContent
				name="the link review"
				load={() => import('../linking/StanzaLinkReviewHost.svelte')}
				panelProps={{ controller }}
			/>
		{:else}
			<LazyContent
				name="the link review"
				load={() => import('../linking/LinkReviewHost.svelte')}
				panelProps={{ controller }}
			/>
		{/if}
	{/if}
</main>

<!-- One box for every control that names itself, filled by whichever one the
     pointer or the keyboard is on. It is here rather than in the app layout so
     that a workspace rendered on its own, which is how every component test
     renders it, still has somewhere to draw. -->
<ShortcutsDialog bind:this={shortcutsDialog} />
<ControlTooltip />

<style>
	/* Startup reveal only: JS removes the mask before animation, on interaction,
	   on failure, and after a bounded wait. Content is visible without JS. The
	   attribute is set from `workspace-entrance.ts` and the lines and cards belong
	   to CodeMirror and the linter, so the rule stays global. */
	@media (prefers-reduced-motion: no-preference) {
		:global([data-workspace-entrance~='lyrics'] .cm-line),
		:global([data-workspace-entrance~='diagnostics'] .diagnostic-list > li) {
			opacity: 0;
		}
	}

	/* `clip`, not `hidden`: a hidden box is still a scroll container, so a stray
	   `scrollIntoView` or focus call anywhere inside could scroll the whole shell
	   out of view with no scrollbar or wheel gesture to bring it back. Clipping
	   removes the scroll port itself, so the shell cannot move.

	   `dvh` and not `vh`, because `vh` is the *large* viewport: the height the page
	   would have if the browser's own chrome were retracted. On a phone that is
	   taller than what is actually on screen by exactly the URL bar, so the shell
	   overflowed the window and the document itself scrolled, the one scroll this
	   application has no use for, since every region inside the shell scrolls in
	   its own port. `dvh` is the visible height at this moment, so the shell spans
	   the window and there is nothing for the page to scroll.

	   The bar therefore never retracts, which is why `dvh` costs nothing here and
	   is wrong on the landing page (see `.site-hero`): there the reader scrolls the
	   document, so a `dvh` box grows underneath them as they go. `vh` stays as the
	   fallback for browsers without the unit, where it is exactly today's
	   behaviour. */
	.workspace {
		--radius-control: var(--radius-sm);
		--radius-panel: var(--radius-md);
		--radius-overlay: var(--radius-lg);
	}

	.workspace {
		position: relative;
		display: grid;
		/* Resolve the dock's available width before interpolation so contraction
		   cannot hit the editor minimum early and then overshoot its final inset. */
		grid-template-columns: minmax(44rem, 1fr) minmax(21rem, min(26rem, calc(100% - 44rem)));
		grid-template-rows: auto minmax(0, 1fr);
		width: 100%;
		height: 100vh;
		height: 100dvh;
		overflow: clip;
		background: var(--color-chrome);
	}

	@media (min-width: 78rem) {
		.workspace {
			grid-template-columns: minmax(44rem, 1fr) minmax(24rem, min(30rem, calc(100% - 44rem)));
		}
	}

	/*
	 * The editor column, and the second row is the audio transport.
	 *
	 * The strip belongs to this region rather than to the workspace grid, and that
	 * is the whole reason it can exist without disturbing anything: a workspace row
	 * would run under both columns and shorten the right panel, whose linter pane is
	 * a full-height column with its recent drafts pinned to the foot. Here it hangs
	 * under the document only, which is also the honest reading: it controls what
	 * the document is transcribed from, not the window.
	 *
	 * The row is `auto`, so it costs exactly nothing while no audio is attached.
	 *
	 * The action tray takes no row at all. It is positioned over the document, which
	 * is what `position: relative` here is for. See `.editor-actions` in
	 * `EditorActions.svelte`.
	 */
	.editor-region {
		--find-padding-inline-end: calc(var(--editor-actions-width) + 2 * var(--editor-actions-inset));

		position: relative;
		display: grid;
		min-width: 0;
		min-height: 0;
		grid-row: 2;
		grid-template-rows: minmax(0, 1fr) auto;
		margin-left: var(--space-4);
		border-radius: var(--radius-panel);
		background: transparent;
	}

	@media (max-width: 40rem) {
		.editor-region {
			--find-padding-inline-end: var(--space-2);
			--find-padding-block-start: calc(
				var(--editor-actions-height) + 2 * var(--editor-actions-inset)
			);
		}
	}

	/* The document is the window's one sheet: a ring for its edge, so it reads
	   as a surface on the chrome frame rather than a slightly different shade
	   of it. `tokens.css` says why the ring is the whole shadow. */
	.editor-region > .editor-host {
		border-radius: var(--radius-panel);
		box-shadow: var(--shadow-sheet);
	}

	/* Without a transport below it, keep the rounded document clear of the window edge. */
	.workspace:not(:has(:global(.media-strip))) .editor-region {
		margin-bottom: var(--space-4);
	}

	/* The first row of `.editor-region`, with the transport below it and the action
	   tray floating over its top-right corner rather than taking a row of its own.
	   Stated rather than auto-placed, because the strip states its own row and a
	   document that fell back to auto-placement would land wherever that left it. */
	.editor-host {
		min-width: 0;
		min-height: 0;
		grid-row: 1;
		overflow: auto;
		background: var(--color-surface);
	}

	/* The last fix's receipt, docked under the document: the lyrics give up a
	   strip at their foot and keep every line where it was. */
	.editor-receipt {
		min-width: 0;
		grid-row: 2;
		margin-top: var(--space-2);
	}

	/* Too narrow for two columns, so the panel stacks under the editor. It is still
	   one window: the same grid with the second column folded into a third row, so
	   each half scrolls inside itself and the page never grows. Laid out as blocks
	   the page grew with the document instead, which put the status bar halfway up a
	   long draft and pushed the panel (the reason the app exists) below the fold.

	   The editor takes the larger share because it is the half being typed into.
	   The panel's own scroll port changes with it (see `RightPanel.svelte`). */
	@media (max-width: 68rem) {
		.workspace {
			grid-template-columns: 100%;
			grid-template-rows: auto minmax(0, 3fr) minmax(0, 2fr);
		}

		.editor-region {
			grid-row: 2;
			margin-inline: var(--space-2);
		}

		.workspace:not(:has(:global(.media-strip))) .editor-region {
			margin-bottom: var(--space-2);
		}
	}

	/*
	 * The floor the strip stands on.
	 *
	 * Below the visible viewport there is a band the browser owns (Safari's address
	 * pill, the keyboard's own accessory row), and the page keeps drawing behind it.
	 * So the tab strip and the top of the findings showed through the gaps around
	 * that chrome, in pieces, under a row that had just been pinned above them. The
	 * fill ends it: from the strip's bottom edge to the foot of the layout viewport,
	 * in the strip's own `--color-chrome`, so the two read as one band resting on
	 * the keyboard rather than as a bar floating over a cut-off panel.
	 *
	 * It is a pseudo-element of the workspace and not of the strip, because the
	 * strip is a horizontal scroller: `overflow-x: auto` computes `overflow-y` to
	 * `auto` as well, so anything absolutely positioned below the strip inside it
	 * would be clipped and would give the shortest row in the window a vertical
	 * scroll port. `.workspace` is not a containing block for fixed descendants
	 * (no transform, no filter, no containment), so this escapes its `overflow: clip`
	 * exactly as the strip does.
	 *
	 * One layer under the strip and above the panel: it hides the panel, and the
	 * strip's border draws over it.
	 */
	:global(:root[data-keyboard-inset]) .workspace::after {
		content: '';
		position: fixed;
		top: var(--keyboard-top);
		right: 0;
		bottom: 0;
		left: 0;
		z-index: var(--layer-panel);
		background: var(--color-chrome);
	}

	/* An explicit writing view keeps the same editor and its scroll position.
	   The toolbar remains the visible, keyboard-reachable way back to the tools. */
	.workspace.workspace--expanded {
		grid-template-columns: minmax(44rem, 1fr) minmax(0, 0rem);
	}

	.workspace--expanded .editor-region {
		margin-right: var(--space-2);
	}

	@media (max-width: 68rem) {
		.workspace.workspace--expanded {
			grid-template-columns: 100%;
			grid-template-rows: auto minmax(0, 3fr) minmax(0, 0fr);
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.workspace {
			transition:
				grid-template-columns var(--duration-slow) var(--ease-out-quart),
				grid-template-rows var(--duration-slow) var(--ease-out-quart);
		}

		.editor-region {
			transition: margin-right var(--duration-slow) var(--ease-out-quart);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.workspace,
		.editor-region {
			transition-property: none;
		}
	}

	/* The media stays mounted outside the task regions. Desktop retains its two
	   columns, with audio under the lyrics and the video over the editor’s corner. */
	.workspace {
		grid-template-rows: auto minmax(0, 1fr) auto;
	}
	.editor-region {
		/* Both occupants name their column: the explicit video otherwise pushes
		   this auto-placed editor into an implicit second column when stacked. */
		grid-column: 1;
		grid-template-rows: minmax(0, 1fr);
	}
	.workspace-media {
		grid-column: 1;
		grid-row: 3;
		min-width: 0;
		margin-inline: var(--space-4) var(--space-2);
	}
	.workspace-video {
		grid-column: 2;
		grid-row: 3;
		min-width: 0;
	}
	.mobile-navigation {
		display: none;
	}

	@media (max-width: 68rem) {
		.workspace {
			grid-template-rows: auto minmax(0, 3fr) auto minmax(0, 2fr);
		}
		.workspace-media {
			grid-row: 3;
			margin-inline: var(--space-2);
		}
		.workspace-video {
			grid-column: 1;
			grid-row: 5;
		}
		.workspace.workspace--expanded {
			grid-template-rows: auto minmax(0, 1fr) auto minmax(0, 0fr);
		}
	}

	/* Task views use one scroll region until a finding is explicitly opened.
	   Keep this query aligned with PHONE_WORKSPACE_QUERY. */
	@media (pointer: coarse) and (max-width: 68rem) {
		.workspace,
		.workspace.workspace--expanded {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto minmax(0, 1fr) minmax(0, 0fr) auto auto auto auto;
			padding-inline: env(safe-area-inset-left) env(safe-area-inset-right);
			transition: none;
			height: var(--visual-viewport-height, 100dvh);
			position: fixed;
			top: var(--visual-viewport-offset, 0px);
			left: 0;
			right: 0;
		}
		.workspace::before {
			content: '';
			grid-column: 1 / -1;
			grid-row: 5;
			height: var(--notification-height, 0px);
			/* An empty notification region reserves no space. */
			margin-block: min(var(--notification-height, 0px), var(--space-2));
			pointer-events: none;
		}

		.workspace .editor-region {
			--find-padding-inline-end: var(--space-2);
			--find-padding-block-start: var(--space-2);
			display: flex;
			flex-direction: column;
			grid-column: 1;
			grid-row: 2;
			margin-inline: var(--space-2);
		}
		.workspace .editor-host {
			flex: 1;
			min-height: 0;
		}
		/* Inside the sheet on a phone, which is one surface from strip to foot. */
		.workspace .editor-receipt {
			flex: none;
			margin: 0;
			padding: var(--space-1) var(--space-2) var(--space-2);
		}
		/* On a phone the editing commands are the sheet's own header: one ringed
		   surface holds the strip and the lyrics under it, rather than a row of
		   words floating between the toolbar and the document. */
		.workspace .editor-region {
			border-radius: var(--radius-panel);
			background: var(--color-surface);
			box-shadow: var(--shadow-sheet);
		}
		.workspace .editor-region > .editor-host {
			border-radius: 0 0 var(--radius-panel) var(--radius-panel);
			box-shadow: none;
		}
		.workspace[data-mobile-view='review'][data-review-focused='true']
			.editor-region
			> .editor-host {
			border-radius: var(--radius-panel);
		}
		.workspace[data-mobile-view='review'][data-review-focused='true'] {
			grid-template-rows: auto minmax(0, 1fr) minmax(0, 1fr) auto auto auto auto;
		}
		.editor-region[aria-hidden='true'] {
			display: none;
		}
		.workspace-media {
			grid-column: 1;
			grid-row: 6;
			margin: 0;
		}
		.workspace-video {
			grid-column: 1;
			grid-row: 4;
		}
		.mobile-navigation {
			grid-column: 1;
			grid-row: 7;
			display: flex;
			gap: var(--space-1);
			padding: var(--space-1) var(--space-2);
			padding-bottom: max(var(--space-1), env(safe-area-inset-bottom));
			background: var(--color-chrome);
		}
		/* The three views are one segmented control: a track across the bar with
		   the current view raised out of it. The raise is the non-color cue. */
		.mobile-navigation__views {
			display: flex;
			flex: 1;
		}
		.mobile-navigation .button {
			flex: 1;
			min-height: var(--control-height-touch);
		}
		.mobile-navigation__views > .button[aria-pressed='true'] {
			background: var(--color-control);
			box-shadow: var(--shadow-control);
			color: var(--color-text);
			font-weight: var(--font-weight-semibold);
		}
		/* The visual viewport supplies the keyboard floor for the whole workbench,
		   so editor and assistant composer get the space above it, with no overlay. */
		:global(:root[data-keyboard-inset]) .workspace::after {
			content: none;
		}
		:global(:root[data-keyboard-inset]) .mobile-navigation {
			/* Task switching rests while typing. It must not ride the keyboard or
			   take another row from the selected passage. */
			display: none;
		}
	}

	/* A visible video has an external 200px floor. In short landscape windows it
	   sits beside the task instead of consuming the remaining writing height. */
	@media (orientation: landscape) and (max-width: 68rem) and (pointer: coarse) {
		.workspace:has(.workspace-video) {
			grid-template-columns: minmax(0, 1fr) var(--media-video-min);
		}
		.workspace:has(.workspace-video) .workspace-video {
			grid-column: 2;
			grid-row: 2 / 4;
			align-self: center;
		}
		.workspace:has(.workspace-video) .workspace-media,
		.workspace:has(.workspace-video) .mobile-navigation {
			grid-column: 1 / -1;
		}
	}

	/* If a keyboard and the video floor cannot fit together, retain a reachable
	   writing region and allow this constrained workspace to scroll. */
	@media (pointer: coarse) and (max-width: 46rem) and (orientation: portrait) {
		.workspace:has(.workspace-video) {
			grid-template-rows:
				auto minmax(var(--mobile-context-min), 1fr) minmax(0, 0fr)
				auto auto auto auto;
			overflow-y: auto;
		}
		:global(:root[data-keyboard-inset])
			.workspace:has(.workspace-video)[data-mobile-view='review'][data-review-focused='true'] {
			grid-template-rows:
				auto minmax(var(--mobile-context-min), 1fr) minmax(var(--mobile-context-min), 1fr)
				auto auto auto auto;
		}
	}

	@media (min-width: 68.001rem) {
		/* Let each column end on its own media height: a video must not charge
		   200px to the lyric column's shorter audio controls. */
		.workspace .editor-region {
			grid-column: 1;
			grid-row: 2 / 4;
			margin-bottom: var(--media-strip-height, 0px);
		}
		.workspace-media {
			align-self: end;
		}
	}

	/* The desktop player always occupies the editor’s bottom-right corner. It
	   shares the explicit editor grid area without creating a new column or row. */
	.workspace[data-video-floating='true'] .workspace-video {
		grid-column: 1;
		grid-row: 2;
		align-self: end;
		justify-self: end;
		width: calc(var(--media-video-min) * 16 / 9);
		margin: var(--space-3);
		z-index: var(--layer-editor-panel);
		box-shadow: var(--shadow-popover);
		border-radius: var(--radius-control);
	}
	@media (min-width: 68.001rem) {
		.workspace[data-video-floating='true'] .workspace-video {
			grid-row: 2 / 4;
			margin-bottom: calc(var(--media-strip-height, 0px) + var(--space-3));
		}
	}

	/* Keep the final lyric scrollable above the floating frame without inserting
	   document content or changing the editor's visible height. */
	.workspace[data-video-floating='true']:has(.workspace-video) .editor-region {
		--editor-scroll-padding: calc(var(--media-video-min) + var(--space-3) + var(--space-8));
		/* The start tray keeps to the room beside the frame (`DraftStart.svelte`). */
		--draft-start-clear-end: calc(var(--media-video-min) * 16 / 9 + var(--space-3));
	}
	/* Too narrow for the tray beside the frame: it rests above it instead. */
	@media (max-width: 44rem) {
		.workspace[data-video-floating='true']:has(.workspace-video) .editor-region {
			--draft-start-clear-end: 0px;
			--draft-start-clear-bottom: calc(var(--media-video-min) + var(--space-3));
		}
	}

	/* The overlay shares the grid cell, whose edge is outside the editor's own
	   inset in stacked and expanded layouts. Include that inset in its margin. */
	.workspace.workspace--expanded[data-video-floating='true'] .workspace-video {
		margin-right: calc(var(--space-2) + var(--space-3));
	}
	@media (max-width: 68rem) {
		.workspace[data-video-floating='true'] .workspace-video {
			margin-right: calc(var(--space-2) + var(--space-3));
		}
	}
</style>
