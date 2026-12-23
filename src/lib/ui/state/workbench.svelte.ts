import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import { importDocument } from '#lib/conversion/import.js';
import { otherProfile, type DraftWriting } from '#lib/persistence/writing.js';
import { generateExport } from '#lib/conversion/export-output.js';
import { mergeExport, type ExportMerge } from '#lib/core/export-merge.js';
import { parseDocument } from '#lib/core/parser.js';
import { describeLrc, looksLikeLrc, readLrc, type LrcReading } from '#lib/core/read-lrc.js';
import { extractCompletePerformers } from '#lib/performers/import.js';
import type {
	AtomicDocumentEdit,
	AutosaveController,
	AutosaveStatus,
	CompareBaselineRecord,
	Diagnostic,
	DiagnosticFix,
	DraftRecord,
	DraftRepository,
	DraftSummary,
	EditorHandle,
	EditorSnapshot,
	LineAnchor,
	UnclearMark,
	PerformerRecord,
	PerformerRecordDelta,
	RuleSetManifest,
	SectionLink,
	DraftIgnoreStore,
	Severity,
	SourceReference,
	TextRange
} from '#lib/core/types.js';
import { conversionReviewAction, type ConversionReviewKind } from '#lib/conversion/review.js';
import { SvelteDate, SvelteMap, SvelteSet } from 'svelte/reactivity';
import { isEnglishLanguage, isLanguageTag } from '#lib/languages/language-tag.js';
import { randomId } from '#lib/core/random-id.js';
import type { TimedLyricsFormat } from '#lib/core/timed-lyrics.js';
import { formatTimedLyrics, timedLyricsExtensions } from '#lib/core/timed-lyrics.js';
import {
	formatUnclearLyrics,
	placeUnclearLyrics,
	type UnclearLyric
} from '#lib/core/unclear-lyrics.js';
import { copyCanonicalMarkup, downloadUtf8Text, readClipboardText } from '../clipboard.js';
import { createDraftStore, safeFilename } from './draft-store.svelte.js';
import { createEditorSession } from './editor-session.svelte.js';
import type { FeedbackState, ToastMessage } from './feedback.svelte.js';
import { createFeedbackState, NOTICE_TOAST_DURATION } from './feedback.svelte.js';
import type { BulkFixPlan } from '#lib/rules/bulk-fix.js';
import type { Decision } from '#lib/diagnostics/decisions.js';
import type { FixBatchScope, LinkedPlaces } from '#lib/diagnostics/fix-batch.js';
import type { FixOrigin, FixReceipt } from '#lib/diagnostics/fix-receipt.js';
import type { RightPanelTab } from './panel-view.svelte.js';
import { createPanelView } from './panel-view.svelte.js';
import { replacedWholeDocument } from './whole-document.js';
import type { RosterMergeSuggestion } from './roster-store.svelte.js';
import { cloneRoster, createRosterStore } from './roster-store.svelte.js';
import type { MediaRepository } from '#lib/persistence/media-repository.js';
import { formatTime, type MediaPlayer } from './media-player.svelte.js';
import type { MediaStore } from './media-store.svelte.js';
import { createMediaStore } from './media-store.svelte.js';
import { WorkspaceBackupError, type WorkspaceBackupController } from '#lib/persistence/backup.js';
import { DEFAULT_DRAFT_TITLE } from '#lib/persistence/draft-repository.js';
import { headerNameAtoms, isMirrorableHeaderName } from '#lib/performers/index.js';
import { buildRuleContext, projectionPolicyContext } from './wiring.js';
import { maxScribeBytes, ScribeFormatError } from '#lib/scribe/contracts.js';
import type { ScribeProjectInput } from '#lib/scribe/format.js';
import { canonicalLineBreaks } from '#lib/core/line-numbers.js';
import { profileSources } from '#lib/profiles/sources.js';
import { profileLabels, type ProfileId } from '#lib/profiles/types.js';
import { applyPerformerRecordDelta } from '#lib/editor/extensions/conversion-roster.js';
import { renamedPerformer, allocatePerformerColor } from '#lib/performers/index.js';
import { CONVERSION_LIMITS, renderProfile } from '#lib/conversion/index.js';
import { linkableSectionAt } from '#lib/conversion/link-discovery.js';
import { recognizedSectionHeaders, sectionType } from '#lib/conversion/section-types.js';

/**
 * Linked lyrics one page may open as new drafts. A page that opened this tab
 * can set its fragment again and again without a reload, and each one would
 * otherwise write a draft of up to 1 MiB.
 */
export const MAX_HANDOFFS_PER_PAGE = 5;
/** A change the reader did not press for stays up long enough to be read and undone. */
const CONVERTED_ON_ARRIVAL_DURATION = 10_000;

interface WorkbenchDependencies {
	editor: EditorHandle;
	initialSnapshot: EditorSnapshot;
	initialDraft: DraftRecord;
	initialRecentLanguages?: readonly string[];
	repository: DraftRepository;
	/** Omitted in tests and on the contract harness: the workbench runs without audio. */
	mediaRepository?: MediaRepository;
	/**
	 * The transport the media store should drive, when it must not be the real
	 * one. Only a test supplies this: the default player builds an `<audio>`
	 * element and knows how to fetch Google's IFrame API, and a test asserting
	 * that nothing has contacted Google needs a stub in that position.
	 */
	mediaPlayer?: MediaPlayer;
	/** Omitted by contract tests that do not open IndexedDB. */
	backup?: WorkspaceBackupController;
	autosave: AutosaveController;
	ignoreStore: DraftIgnoreStore;
	feedback?: FeedbackState;
	sources?: readonly SourceReference[];
	ruleSet?: RuleSetManifest;
	copy?: (text: string) => Promise<void>;
	readClipboard?: () => Promise<string>;
	exportText?: (text: string, filename: string, mimeType?: string) => void;
	idFactory?: () => string;
	now?: () => string;
	onOpenDraft?: (draft: DraftRecord) => EditorSnapshot | void;
	initialActiveTab?: RightPanelTab;
	onActiveTabChange?: (tab: RightPanelTab) => void;
	onBackupRestored?: () => void;
	/**
	 * Settles once the workspace has drawn. A hand-over on a fresh boot opens
	 * before that, and its feedback is the only sign of an action taken outside
	 * the app, so it waits rather than counting down on a blank page.
	 */
	workspaceShown?: Promise<void>;
	/** The hand-over codec, a chunk of its own; a test supplies one that fails to load. */
	loadHandoffCodec?: () => Promise<typeof import('#lib/core/handoff.js')>;
}

export interface ConversionReviewRequest {
	recordingId: string | undefined;
	kind: ConversionReviewKind;
	sequence: number;
	range: { from: number; to: number };
	revision: number;
	draftId: string | undefined;
	profile: string;
}

/** One aimed request for the link review. */
export interface LinkReviewRequest {
	/** The header the review was asked from. */
	headerFrom: number;
	/** Sections to tick as well, for an `Add` pressed in the overview. */
	add?: readonly number[];
	/**
	 * Asked for a whole set from Linking, where `headerFrom` only stands for the
	 * set. A request made on a section itself may also offer that section's own
	 * controls.
	 */
	fromOverview: boolean;
	/**
	 * In a Musixmatch draft, where a section is a tag and not a header: the
	 * retained section the review was asked from, and any to add. `headerFrom`
	 * names nothing there.
	 */
	section?: { id: string; add?: readonly string[] };
}

/** What a link review wrote, in the words and line numbers the writer checks it by. */
export interface LinkOutcome {
	message: string;
	/** 1-based lines that read differently now, in the text below. */
	lines: number[];
	/** The lyrics as the review left them. */
	text: string;
	/** The editor's undo depth once the review was written, where the editor reports one. */
	depth?: number;
}

/** What the draft changed since an edited export was last in step with it. */
export interface ExportUpdate {
	/** The edited output as it was kept, for taking the update back. */
	previous: string;
	/** What the draft generates now. */
	generated: string;
	/**
	 * The draft's changes brought into the kept output. Absent when the two are
	 * too far apart to line up, and the kept output then stands as it is.
	 */
	merged?: ExportMerge;
}

export interface WorkbenchController {
	applyClipboardReview(): boolean;
	dismissClipboardReview(): void;
	readonly requestedSection: { id: string; origin: 'editor' | 'review' } | undefined;
	readonly requestedConversionReview: ConversionReviewRequest | undefined;
	dismissConversionReview(): void;
	openConversionReview(diagnostic: Diagnostic): void;
	editRetainedRepeatHeader(sectionId: string): void;
	readonly conversionPassageRequest:
		{ readonly range: TextRange; readonly intent: 'view' | 'edit' | 'clues' } | undefined;
	openSectionDetails(sectionId: string, origin?: 'editor' | 'review'): void;
	dismissSectionDetails(): void;
	/** Set while something outside Song has asked for its Sections list and it has not drawn yet. */
	readonly sectionsRequested: boolean;
	/** Open Song at its Sections list, where every stanza carries its tag. */
	openSections(): void;
	sectionsShown(): void;
	/** `clues` ends in the clues card for the `[?]` at the range, and `edit` in the lyrics. */
	showConversionPassage(range: TextRange, intent?: 'view' | 'edit' | 'clues'): void;
	applyConversionAction(
		action: import('#lib/conversion/decisions.js').ConversionAction,
		rosterChanges?: PerformerRecordDelta
	): boolean;
	adoptPerformerRecords(delta: PerformerRecordDelta): void;
	prepareInterpretation(sourceProfile: ProfileId): void;
	/**
	 * How many Genius section headers a Musixmatch draft is holding as lyric
	 * lines. Zero in a Genius draft, where a header is the format itself.
	 */
	readonly geniusHeadersInLyrics: number;
	/** Keep those headers as this draft's sections, on request from their finding. */
	convertGeniusHeaders(): boolean;
	/**
	 * The same conversion, made on its own for lyrics that just arrived whole:
	 * the headers in the pasted range, or all of them after a whole-document
	 * paste. The paste stays its own history step, so one undo returns it exact.
	 */
	convertPastedGeniusHeaders(range?: TextRange): void;
	adoptPastedPerformers(performers: readonly PerformerRecord[]): void;
	exportOriginalRecovery(): Promise<void>;
	readonly profile: ProfileId;
	/** Whether the new draft asks for its format, which a workspace does once. */
	readonly asksFormat: boolean;
	readonly exportSession: number;
	requestExport(): void;
	readonly writing: DraftWriting;
	/** What Export shows: the output edited by hand when one is kept, else the generated one. */
	getExport(): string | undefined;
	/**
	 * The draft's changes since the kept output's edits were made, brought into
	 * it. Undefined when nothing is kept or the draft generates what it did then.
	 */
	exportUpdate(): ExportUpdate | undefined;
	/** What the draft generates now, whatever is kept. Undefined where generation refuses. */
	generateExport(): string | undefined;
	/** Drop the output edited by hand, so Export starts from the draft again. */
	clearExport(session?: number): boolean;
	/**
	 * The Musixmatch structure tags of a Musixmatch export, in song order. Empty
	 * for a Genius export, whose headers are already in its text.
	 */
	exportSections(): string[];
	/** `base` is the generated output the edits have answered for; left out, the saved one stays. */
	setExport(text: string, session?: number, base?: string): boolean;
	copyExport(text: string): Promise<boolean>;
	downloadExport(text: string): void;
	readonly profileSession: number;
	isConversionSectionLocal(sectionId: string): boolean;
	toggleConversionSectionLocal(sectionId: string): boolean;
	readonly geniusText: string;
	switchProfile(profile: ProfileId): void;
	readonly editor: EditorHandle;
	readonly snapshot: EditorSnapshot;
	/**
	 * Whether the document holds nothing worth acting on yet. Several surfaces
	 * change shape on this (the toolbar's one contrast action, the linter's
	 * empty state, the status bar's counts), so they read it from here rather
	 * than each deciding what "empty" means.
	 */
	readonly isEmpty: boolean;
	readonly draftId: string;
	/** Changes on document load, while guarded-save identity adoption keeps the editor session. */
	readonly draftSession: number;
	/**
	 * Rises each time an action ends with the keyboard owed to the lyrics: a
	 * draft arriving (the page's own load, New, Open, a duplicate, an import, a
	 * hand-off) and a paste filling the empty one. Each of those
	 * removes or leaves behind the control that started it, so without an answer
	 * focus falls to the page and the next keystroke goes nowhere.
	 *
	 * The count is all the controller knows. Whether to answer is the
	 * workspace's call, because it turns on the pointer: `settleArrival`.
	 * Deleting the open draft and switching format load a session without
	 * raising it, because the press that did so is still on its row or its button.
	 */
	readonly lyricsArrivals: number;
	/**
	 * Answer the latest arrival. With `takeKeyboard` the lyrics get focus at the
	 * draft's caret, and at a caret only: a range that came back with the draft,
	 * or that the panel put over its leading finding after a paste, collapses
	 * to its caret end first, so the next keystroke lands beside text nobody
	 * chose just now instead of over it. The draft that was already open is the
	 * exception: choosing it again loaded nothing, so a range there is one the
	 * user is holding, and it stays. Without `takeKeyboard` nothing moves, which
	 * is the phone's answer: focus there raises the keyboard for a press that
	 * asked for no typing.
	 */
	settleArrival(takeKeyboard: boolean): void;
	readonly title: string;
	readonly geniusUrl: string | undefined;
	setGeniusUrl(value: string): boolean;
	readonly language: string;
	readonly recentLanguages: readonly string[];
	readonly performers: readonly PerformerRecord[];
	readonly nextPerformerOrder: number;
	readonly activeTab: RightPanelTab;
	readonly activeDiagnosticKey?: string;
	readonly activeDiagnosticRange?: TextRange;
	readonly severityFilter: readonly Severity[];
	readonly unignoredDiagnostics: readonly Diagnostic[];
	readonly visibleDiagnostics: readonly Diagnostic[];
	readonly unignoredDecisions: readonly Decision[];
	readonly reviewDecisions: readonly Decision[];
	readonly bulkFixPlan: BulkFixPlan;
	/** Whether the bulk strip keeps its slot after its own press emptied it. */
	readonly bulkFixHeld: boolean;
	readonly ignoredDiagnosticKeys: readonly string[];
	readonly ignoredDiagnosticMatches: ReadonlyMap<string, string>;
	diagnosticRowKey(diagnostic: Diagnostic): string;
	readonly ignoredDiagnosticCount: number;
	readonly saveStatus: AutosaveStatus;
	/** The Compare dialog's stored baseline for the current draft, if any. */
	readonly compareBaseline: CompareBaselineRecord | undefined;
	setCompareBaseline(text: string): void;
	readonly drafts: readonly DraftSummary[];
	readonly feedback: FeedbackState;
	readonly toasts: readonly ToastMessage[];
	readonly sources: ReadonlyMap<string, SourceReference>;
	readonly ruleSet?: RuleSetManifest;
	readonly rosterSuggestions: readonly RosterMergeSuggestion[];
	/**
	 * The audio this draft is transcribed from, or undefined in a build with no
	 * media repository behind it. Surfaces read `media?.player.attached` rather
	 * than deciding for themselves whether audio exists.
	 */
	readonly media?: MediaStore;
	readonly backup?: WorkspaceBackupController;
	/**
	 * Publish the editor handle bound by the workspace. Svelte clears a bound
	 * component prop during keyed teardown, so the hand-off can briefly carry
	 * `undefined` before the replacement editor publishes its handle.
	 */
	setEditorHandle(handle: EditorHandle | undefined): void;
	setSaveStatus(status: AutosaveStatus): void;
	/** Store the latest editor snapshot and its currently visible diagnostics. */
	onSnapshot(snapshot: EditorSnapshot): void;
	/**
	 * A line anchor was written, corrected, or cleared.
	 *
	 * Anchors are saved with the draft, but no way of setting one changes any text:
	 * a sync tap writes an anchor and moves the caret, and `Ctrl-Alt-M` and
	 * the timestamp column's own control move nothing. `onSnapshot` therefore
	 * never hears about them, and for a while a whole synced song was lost on
	 * reload because the only anchors that survived were the ones the automatic
	 * stamp happened to write alongside a keystroke.
	 */
	onLineAnchorsChanged(): void;
	/**
	 * A section link was made, changed, or dropped.
	 *
	 * Here for the same reason the anchors are: unlinking moves no text, so
	 * `onSnapshot` never hears about it, and a save that only followed the words
	 * would keep writing a link the user had just taken off.
	 */
	onSectionLinksChanged(): void;
	/** Current groups, addressed by their persisted 1-based header lines. */
	readonly sectionLinks: readonly SectionLink[];
	/**
	 * The link review that is open over the editor, aimed at the section it was
	 * asked from. Only an explicit request sets it; the caret never retargets it.
	 */
	readonly linkReview: LinkReviewRequest | undefined;
	/** Opens the review for one section, without changing the open tool. */
	openLinking(
		headerFrom: number,
		options?: { add?: readonly number[]; fromOverview?: boolean }
	): void;
	/** The same review for one tagged section of a Musixmatch draft, by retained id. */
	openSectionLinking(
		sectionId: string,
		options?: { add?: readonly string[]; fromOverview?: boolean }
	): void;
	/**
	 * Opens that review for the tagged stanza a caret or selection sits in. False
	 * where no stanza there is linked or has a copy to link, and nothing opens.
	 */
	openLinkingAt(range: TextRange): boolean;
	closeLinking(): void;
	/**
	 * What the last link review wrote into the lyrics, for as long as the lyrics
	 * still read that way. A toast passes; this is what Linking keeps showing, so
	 * a changed line is never something the writer has to have caught in time.
	 */
	readonly linkOutcome: LinkOutcome | undefined;
	setLinkOutcome(outcome: LinkOutcome | undefined): void;
	/**
	 * How many lines in this draft are timed. Read by the two surfaces that act on
	 * them (the delete and the timed-lyrics export), so each draws only where
	 * there is something to act on.
	 */
	readonly lineAnchorCount: number;
	readonly currentLineTiming: { line: number; text: string; time: number | undefined } | undefined;
	setCurrentLineTime(time: number | undefined): void;
	/** Drop every line timing on this draft. The words are untouched. */
	clearLineAnchors(): void;
	/** Save this draft's line timings as a timed-lyrics file a player can read. */
	exportTimedLyrics(format: TimedLyricsFormat): void;
	setActiveTab(tab: RightPanelTab): void;
	/**
	 * Whether Harper, the English grammar proofreader, runs alongside the reviewed
	 * rules. A preference rather than a per-finding ignore because it is a stance
	 * on a whole provider (Harper cites itself and knows nothing about lyrics), so
	 * turning it off is one decision, not fifty. Default on; persisted through the
	 * repository like every other preference, so it survives a reload and is
	 * covered by the workspace backup and by `Delete all local data`.
	 */
	readonly grammarCheckEnabled: boolean;
	setGrammarCheckEnabled(enabled: boolean): void;
	/**
	 * Whether Genius 'scribes show the Musixmatch format's tools: the format tag
	 * and Export to Musixmatch. Most users write only Genius, so with nothing
	 * stored it follows the workspace: on once any draft is or exports
	 * Musixmatch. Choosing Musixmatch for a new draft stores it on.
	 */
	readonly musixmatchToolsEnabled: boolean;
	setMusixmatchToolsEnabled(enabled: boolean): void;
	/**
	 * Whether the toolbar names this draft's format and offers the other one.
	 * A Musixmatch draft always does; a Genius draft follows the preference.
	 */
	readonly showsFormatTools: boolean;
	toggleSeverity(severity: Severity): void;
	/** Draw Review's rows in rank order again, after Review was hidden and is shown again. */
	releaseReviewOrder(): void;
	setTitle(title: string): Promise<void>;
	setLanguage(language: string): boolean;
	undo(): void;
	redo(): void;
	navigateToDiagnostic(
		diagnostic: Diagnostic,
		options?: { focus?: boolean; range?: TextRange }
	): void;
	/** Mark a diagnostic's card without moving the editor to it. */
	highlightDiagnostic(diagnostic: Diagnostic): void;
	chooseSectionHeader(diagnostic: Diagnostic): void;
	canAssignDiagnosticPerformers(diagnostic: Diagnostic): boolean;
	assignDiagnosticPerformers(diagnostic: Diagnostic): void;
	linkDiagnosticSections(diagnostic: Diagnostic): void;
	previewFix(diagnostic: Diagnostic, fix: DiagnosticFix): void;
	clearFixPreview(): void;
	applyFix(diagnostic: Diagnostic, fix: DiagnosticFix, from?: FixOrigin): void;
	fixBatchSize(diagnostic: Diagnostic, fix: DiagnosticFix, scope?: FixBatchScope): number;
	/** How section links tie the lines a row lists, for this fix. */
	fixBatchLinks(fix: DiagnosticFix, places: readonly Diagnostic[]): LinkedPlaces;
	fixBatchEdit(
		diagnostic: Diagnostic,
		fix: DiagnosticFix,
		scope?: FixBatchScope
	): AtomicDocumentEdit | undefined;
	previewFixBatch(diagnostic: Diagnostic, fix: DiagnosticFix, scope?: FixBatchScope): void;
	applyFixBatch(
		diagnostic: Diagnostic,
		fix: DiagnosticFix,
		scope?: FixBatchScope,
		from?: FixOrigin
	): void;
	/** What the last fix wrote, until the next edit. See the panel view. */
	readonly fixReceipt: FixReceipt | undefined;
	undoFixReceipt(): void;
	/** Draw the whole bulk fix in the lyrics while its button is reached for. */
	previewBulkFix(): void;
	endBulkFixPreview(): void;
	applyBulkFix(): void;
	ignoreDiagnostic(diagnostic: Diagnostic): void;
	/** Store an acceptance already answered elsewhere; see `PanelView`'s own doc. */
	recordAcceptedOccurrence(key: string): void;
	restoreDiagnostic(diagnosticKey: string): void;
	copyCanonical(): Promise<boolean>;
	pasteLyrics(): Promise<void>;
	insertUnknownMarker(): void;
	/** Every `[?]` in the lyrics, in order, each with where playing it starts when known. */
	readonly unclearLyrics: readonly UnclearLyric[];
	/** Play from just before this gap. The lyrics and the caret stay where they are. */
	playUnclearLyric(lyric: UnclearLyric): void;
	/** Whether the clues card reads this draft's language. */
	readonly unclearCluesOffered: boolean;
	/** Bring the gap into view and open its clues beside it. */
	openUnclearClues(lyric: UnclearLyric): void;
	/** Put the gaps on the clipboard as a message somebody else can listen from. */
	copyUnclearLyrics(): Promise<boolean>;
	insertSection(): void;
	readonly searchOpen: boolean;
	toggleSearch(): void;
	noteSearchOpen(open: boolean): void;
	addPerformer(displayName: string): void;
	renamePerformer(id: string, displayName: string): void;
	adoptHeaderRename(id: string, previousName: string, displayName: string): void;
	mergePerformers(sourceId: string, targetId: string): void;
	removePerformer(id: string): void;
	refreshDrafts(): Promise<void>;
	createDraft(): Promise<void>;
	openDraft(id: string): Promise<void>;
	renameDraft(id: string, title: string): Promise<void>;
	duplicateDraft(id: string): Promise<void>;
	exportDraft(id?: string): Promise<void>;
	/** Save the current editable project, including its LyricLint-only state. */
	exportScribe(id?: string): Promise<void>;
	/** Validate and import a Scribe as a new local draft, without overwriting this one. */
	importScribe(file: File): Promise<boolean>;
	/**
	 * Open the lyric a link's `#open=` fragment hands over as a new local draft,
	 * without overwriting this one. Hand-overs run one at a time.
	 */
	openHandoff(fragment: string): Promise<boolean>;
	/**
	 * Open a `.txt` or `.lrc` file as a new local draft, without overwriting
	 * this one. An `.lrc` file's times become the draft's line times.
	 */
	importLyrics(file: File, sourceProfile: ProfileId): Promise<boolean>;
	/** What opening an `.lrc` file will keep and leave out; a refusal is reported. */
	describeTimedLyrics(file: File): Promise<string[] | undefined>;
	/**
	 * An `.lrc` file dropped on the lyrics: it fills an empty draft, which keeps
	 * the song already attached to it, and otherwise opens as a new one.
	 * `withSong` says one was dropped beside it and is about to be attached.
	 */
	dropTimedLyrics(file: File, withSong?: boolean): Promise<boolean>;
	/** Move the times of an LRC file just pasted out of its lines and onto them. */
	readPastedTimes(range?: TextRange): boolean;
	deleteDraft(id: string): Promise<void>;
	deleteAllDrafts(): Promise<void>;
	backupWorkspace(): Promise<void>;
	allowBackupAccess(): Promise<void>;
	restoreWorkspaceBackup(file: File): Promise<boolean>;
	flushAutosave(): Promise<void>;
}

const largePasteThreshold = 32;

/** The preference keys this controller owns. */
const grammarCheckPreference = 'grammarCheck';
const musixmatchToolsPreference = 'musixmatchTools';

/**
 * Compose the workbench from its four stores (editor session, draft, roster,
 * and right-panel view) and expose them behind one flat controller. Anything
 * that has to cross store boundaries (opening a draft, adopting a snapshot)
 * is orchestrated here; everything else delegates.
 */
export function createWorkbenchController(deps: WorkbenchDependencies): WorkbenchController {
	const feedback = deps.feedback ?? createFeedbackState();
	const sources = new SvelteMap(
		[...(deps.sources ?? []), ...profileSources].map((source) => [source.id, source])
	);
	// Copying or exporting the lyrics is this app's save point: the work has
	// left the editor, so the marks on lines a linked edit changed in other
	// sections have done their job. Autosave is not one, since it follows every
	// key by a quarter of a second.
	const settleLinkedEdits = (): void => editorSession.editor.settleLinkedEdits?.();
	const copyOut = deps.copy ?? copyCanonicalMarkup;
	const copy: typeof copyOut = async (text) => {
		await copyOut(text);
		settleLinkedEdits();
	};
	const readClipboard = deps.readClipboard ?? readClipboardText;
	const exportOut = deps.exportText ?? downloadUtf8Text;
	const exportText: typeof exportOut = (...file) => {
		exportOut(...file);
		settleLinkedEdits();
	};
	const now = deps.now ?? (() => new SvelteDate().toISOString());
	const idFactory = deps.idFactory ?? randomId;

	const editorSession = createEditorSession({
		editor: deps.editor,
		initialSnapshot: deps.initialSnapshot,
		feedback,
		copy,
		readClipboard,
		// `panel` is declared below and only read when a replacement actually
		// dispatches, which is long after this module has finished evaluating.
		aroundReplace: (dispatch) => panel.leadOnNextSnapshot(dispatch)
	});

	// The anchors this draft is known to have, not a one-shot hand-off. Every
	// editor remount (a draft switch, but also HMR) starts blank, and a blank
	// editor's `getLineAnchors()` is `[]`, which the next save writes straight over
	// the draft. So this is kept and re-seated onto any capable editor that has
	// none, and refreshed whenever the editor reports a change.
	// State rather than a plain binding, because the tools panel draws its
	// delete control only while there is something to delete.
	let knownLineAnchors = $state<readonly LineAnchor[]>(deps.initialDraft.lineAnchors ?? []);
	// The same hand-off, for the same reason: a freshly mounted editor holds no
	// links, and a save landing in that window would write the blank over the
	// draft's own.
	let knownSectionLinks = $state<readonly SectionLink[]>(deps.initialDraft.sectionLinks ?? []);
	// And for the moments the `[?]` markers remember.
	let knownUnclearMarks = $state.raw<readonly UnclearMark[]>(deps.initialDraft.unclearMarks ?? []);
	let metadataEditorReady = true;
	let exportSession = $state(0);
	let profileSession = $state(0);
	let draftSession = $state(1);
	// The page's own load is the first arrival.
	let lyricsArrivals = $state(1);
	let focusStays = 0;
	// Whether the latest arrival came back to the draft that was already open.
	// Its selection is the user's own and is left as it is.
	let arrivalKeepsSelection = false;
	function noteArrival(keepSelection = false): void {
		if (focusStays > 0) return;
		lyricsArrivals += 1;
		arrivalKeepsSelection = keepSelection;
	}
	/** Run a command whose own control keeps the focus through the load it causes. */
	async function keepingFocus<T>(run: () => Promise<T>): Promise<T> {
		focusStays += 1;
		try {
			return await run();
		} finally {
			focusStays -= 1;
		}
	}
	let conversionScopeRevision = $state(0);
	let requestedSection = $state<WorkbenchController['requestedSection']>();
	let sectionsRequested = $state(false);
	let requestedConversionReview = $state<ConversionReviewRequest>();
	let conversionPassageRequest = $state<WorkbenchController['conversionPassageRequest']>();
	let linkReview = $state<LinkReviewRequest>();
	let linkOutcome = $state<LinkOutcome>();
	function resetLinking(): void {
		linkReview = undefined;
	}

	const draft = createDraftStore({
		initialDraft: deps.initialDraft,
		initialRecentLanguages: deps.initialRecentLanguages,
		repository: deps.repository,
		autosave: deps.autosave,
		feedback,
		ruleSet: deps.ruleSet,
		exportText,
		idFactory,
		now,
		// Read on every save, not just the one attaching triggers: the document is
		// still wordless on the next snapshot, and without this the record the
		// attachment created would be swept a keystroke later.
		hasAttachment: () => media?.player.attached === true || media?.pendingName !== undefined,
		// A deleted or discarded draft's rows leave the table directly, so the
		// in-session ignore mirror has to be told or it answers for a draft that
		// no longer has a record, and loses the ignores on reload.
		ignoreStore: deps.ignoreStore,
		beforeFlush: async () => {
			await media?.flushPosition();
		},
		bindings: {
			get originalRecovery() {
				return editorSession.snapshot.originalRecovery;
			},
			get saveSideRecords() {
				return {
					ignoredDiagnostics: deps.ignoreStore.list(draft.draftId),
					media: media?.storageSnapshot()
				};
			},
			onDraftForked(result) {
				media?.adoptDraftId(result.draft.id);
				for (const key of deps.ignoreStore.list(result.sourceId))
					deps.ignoreStore.ignore(result.draft.id, key);
				panel.refreshIgnoredDiagnostics();
			},
			get conversionRecovery() {
				return editorSession.snapshot.conversionRecovery;
			},
			get conversion() {
				return editorSession.snapshot.conversion;
			},
			get snapshot() {
				return editorSession.snapshot;
			},
			get performers() {
				return roster.performers;
			},
			get lineAnchors() {
				// Falling back to the known set rather than to nothing. The page boots
				// with a headless handle that cannot answer this, and any save that
				// landed in that window (a rename is enough) would write an empty
				// list over the draft's own timings.
				return metadataEditorReady
					? (editorSession.editor.getLineAnchors?.() ?? knownLineAnchors)
					: knownLineAnchors;
			},
			get unclearMarks() {
				return metadataEditorReady
					? (editorSession.editor.getUnclearMarks?.() ?? knownUnclearMarks)
					: knownUnclearMarks;
			},
			get sectionLinks() {
				return metadataEditorReady
					? (editorSession.editor.getSectionLinks?.() ?? knownSectionLinks)
					: knownSectionLinks;
			},
			onDraftLoaded(nextDraft) {
				metadataEditorReady = false;
				draftSession += 1;
				noteArrival();
				resetLinking();
				linkOutcome = undefined;
				roster.reset(nextDraft.performers);
				panel.refreshIgnoredDiagnostics();
				// The song is the draft, so the audio travels with it: switching
				// drafts stops whatever was playing and offers the new draft's own
				// track. Deleting drafts arrives here too, by way of the empty draft
				// that replaces them, which is what clears the strip.
				void media?.openFor(nextDraft.id);
				// Held rather than applied. Opening a draft remounts the keyed editor,
				// so the handle reading this line is the outgoing one and anything
				// dispatched into it dies with it. `setEditorHandle` applies them when
				// the replacement publishes itself, which is the same hand-off the fix
				// preview already waits for.
				knownLineAnchors = nextDraft.lineAnchors ?? [];
				knownSectionLinks = nextDraft.sectionLinks ?? [];
				knownUnclearMarks = nextDraft.unclearMarks ?? [];
				editorSession.resetRevisionGuard();
				const openedSnapshot = deps.onOpenDraft?.(nextDraft);
				if (openedSnapshot) {
					editorSession.replaceSnapshot(openedSnapshot);
					roster.importFromSnapshot(openedSnapshot);
				}
			}
		}
	});

	const roster = createRosterStore({
		initialPerformers: deps.initialDraft.performers,
		feedback,
		idFactory,
		scheduleSave: draft.keepDraft,
		undoScope: () => String(draftSession),
		snapshot: () => editorSession.snapshot,
		applyRichUndo(delta) {
			const result = editorSession.editor.dispatchPerformerRecords?.(
				delta,
				editorSession.snapshot.revision
			);
			if (result?.ok) return true;
			const message = result?.message ?? 'The performer history is not ready. Try again.';
			feedback.announce(message);
			feedback.addToast({ message, duration: NOTICE_TOAST_DURATION });
			return false;
		}
	});

	// Grammar checking is on by default: the feedback that prompted the toggle
	// called the corrections nice and only wanted a way out. The stored value
	// arrives a tick later and flips the flag if the user turned it off; Workspace
	// watches the flag and re-lints, so a stored `false` drops Harper's findings
	// without a keystroke.
	let grammarCheckEnabled = $state(true);
	void deps.repository
		.getPreference(grammarCheckPreference)
		.then((stored) => {
			if (stored !== undefined) grammarCheckEnabled = stored === 'true';
		})
		.catch(() => {
			// A preference that cannot be read is a preference at its default.
		});

	// Undefined until the user decides; the derived default then reads the
	// workspace, so someone who already writes Musixmatch sees no change.
	let musixmatchToolsStored = $state<boolean | undefined>();
	void deps.repository
		.getPreference(musixmatchToolsPreference)
		.then((stored) => {
			// A choice made while the read was in flight is newer than the stored row.
			if (stored !== undefined && musixmatchToolsStored === undefined) {
				musixmatchToolsStored = stored === 'true';
			}
		})
		.catch(() => {});
	const musixmatchToolsEnabled = $derived(
		musixmatchToolsStored ??
			draft.drafts.some((summary) => summary.profile === 'musixmatch' || summary.exported)
	);
	function setMusixmatchToolsEnabled(enabled: boolean) {
		musixmatchToolsStored = enabled;
		void deps.repository.setPreference(musixmatchToolsPreference, String(enabled)).catch(() => {});
	}

	/**
	 * Let the song name the draft, but only while nothing else has.
	 *
	 * Attaching audio to a fresh draft says what the transcription is *of*, and
	 * that is nearly always what it should be called, so a draft still carrying
	 * the placeholder takes the source's own name. `Untitled transcription` is the whole
	 * of the condition: a title the user typed, or one an earlier source already
	 * supplied, is a decision, and a later attachment must not overwrite it.
	 *
	 * The store has already decided what counts as a name worth having (a pasted
	 * link's own URL is not one, and neither is a long filename), so there is
	 * nothing to second-guess here.
	 */
	async function nameDraftAfterSource(title: string): Promise<void> {
		if (draft.title !== DEFAULT_DRAFT_TITLE) return;
		await draft.setTitle(title);
	}

	function buildMediaStore(repository: MediaRepository): MediaStore {
		const storeDeps: Parameters<typeof createMediaStore>[0] = {
			repository,
			feedback,
			draftId: () => draft.draftId,
			// Attaching audio is what makes a wordless draft worth keeping, and
			// the draft store reads the answer back through `hasAttachment` on
			// every later save. Both directions are lazy closures because the two
			// stores need each other and only one of them can be built first.
			onAttached: () => draft.keepDraft(),
			onStorageChange: deps.repository.compareAndSave
				? (ownerId) => {
						if (ownerId === draft.draftId) draft.keepDraft();
					}
				: undefined,
			onPositionSettled: deps.backup?.schedule,
			onTitleSuggestion: (title) => void nameDraftAfterSource(title)
		};
		// Absent rather than undefined: the store builds its own player where no
		// key is supplied, and a present `undefined` would be a null transport.
		if (deps.mediaPlayer) storeDeps.player = deps.mediaPlayer;
		return createMediaStore(storeDeps);
	}

	const media = deps.mediaRepository ? buildMediaStore(deps.mediaRepository) : undefined;

	if (deps.repository.compareAndSave) {
		deps.ignoreStore.setPersistenceHandler?.((ownerId) => {
			if (ownerId !== draft.draftId) return false;
			draft.keepDraft();
			return true;
		});
	}

	const panel = createPanelView({
		editor: () => editorSession.editor,
		snapshot: () => editorSession.snapshot,
		ruleContext: () => {
			const policy = projectionPolicyContext(editorSession.snapshot);
			return buildRuleContext(
				editorSession.snapshot.conversion?.model.defaultLanguage ?? draft.language,
				roster.performers,
				deps.ruleSet?.version ?? 'unavailable',
				editorSession.snapshot.revision,
				editorSession.snapshot.conversion?.profile,
				editorSession.snapshot.conversion?.model.contentKind,
				policy.languageRanges,
				policy.confirmedFacts
			);
		},
		draftId: () => draft.draftId,
		ignoreStore: deps.ignoreStore,
		feedback,
		initialActiveTab: deps.initialActiveTab,
		onActiveTabChange: deps.onActiveTabChange,
		onIgnoredDiagnosticsChange: deps.backup?.schedule
	});

	/**
	 * Rename a performer from the roster, carrying the new spelling into every
	 * section header that names them.
	 *
	 * The mirror already runs the other way (editing a name inside one header
	 * rewrites the others and the roster adopts it), so a roster rename that
	 * stopped at the record left the workbench contradicting itself: the toast
	 * said renamed, the legend went on reading the old name, and the new name
	 * appeared nowhere in the document. Keeping the headers in step is the one
	 * job a roster rename exists for.
	 *
	 * Text and the affected roster records share one editor history event. The
	 * history listener publishes the roster before the snapshot can re-import
	 * names, retaining the old spelling as an alias without duplicate identities.
	 * Undo and Redo restore the exact records without replacing later additions.
	 *
	 * The toast's Undo is the same rename run in reverse. It recomputes against
	 * the document as it stands, so pressed after further edits it reverses the
	 * rename and nothing else.
	 */
	function renamePerformer(id: string, displayName: string): void {
		const trimmed = displayName.trim();
		const current = roster.performers.find((performer) => performer.id === id);
		if (!current || !trimmed || current.displayName === trimmed) return;
		const previousName = current.displayName;
		const snapshot = editorSession.snapshot;
		if (snapshot.conversion) {
			const next = {
				...renamedPerformer(current, previousName, trimmed),
				colorId: allocatePerformerColor(
					trimmed,
					roster.performers.filter((entry) => entry.id !== id)
				)
			};
			if (
				controller.applyConversionAction(
					{ kind: 'renamePerformer', performerId: id, previousName, displayName: trimmed },
					{ before: [current], after: [next] }
				)
			)
				feedback.announce(`Renamed ${previousName} to ${trimmed}.`);
			return;
		}
		const occurrences = headerNameAtoms(snapshot.parsed, roster.performers).filter(
			(atom) => atom.performerId === id && atom.text !== trimmed
		);
		if (occurrences.length === 0) {
			// Named in no header: the record is the whole of the rename.
			roster.renamePerformer(id, trimmed);
			return;
		}
		if (!isMirrorableHeaderName(trimmed)) {
			// A name that would change how a header parses is kept out of the
			// document, exactly as the header-side mirror refuses to spread one.
			// The alias is what keeps the untouched headers resolving.
			roster.adoptHeaderRename(id, previousName, trimmed);
			roster.recolorPerformer(id);
			const message = `Renamed ${previousName} to ${trimmed}. The headers keep ${previousName}, because the new name cannot be written inside one.`;
			feedback.announce(message);
			feedback.addToast({
				message,
				actionLabel: 'Undo',
				action: roster.guardUndo(
					{
						before: cloneRoster(roster.performers.filter((entry) => entry.id === id)),
						after: cloneRoster(roster.performers.filter((entry) => entry.id === id))
					},
					() => renamePerformer(id, previousName)
				)
			});
			return;
		}
		const next = {
			...renamedPerformer(current, previousName, trimmed),
			colorId: allocatePerformerColor(
				trimmed,
				roster.performers.filter((entry) => entry.id !== id)
			)
		};
		editorSession.editor.dispatchAtomic(
			{
				baseRevision: snapshot.revision,
				edits: occurrences.map(({ from, to }) => ({ from, to, insert: trimmed }))
			},
			{ before: [current], after: [next] }
		);
		const headers = occurrences.length === 1 ? 'header' : 'headers';
		const message = `Renamed ${previousName} to ${trimmed} in ${occurrences.length} ${headers}.`;
		feedback.announce(message);
		feedback.addToast({
			message,
			actionLabel: 'Undo',
			action: roster.guardUndo(
				{
					before: cloneRoster(roster.performers.filter((entry) => entry.id === id)),
					after: cloneRoster(roster.performers.filter((entry) => entry.id === id))
				},
				() => renamePerformer(id, previousName)
			)
		});
	}

	/**
	 * Write `record` as a new draft and open it, leaving the open one as it is.
	 * `false` means it was not written, and the reason has been passed to `report`.
	 * When `stillCurrent` says the reader moved on while it was written, the
	 * draft stays saved but is not opened over their work.
	 */
	async function openAsNewDraft(
		record: DraftRecord,
		failure: string,
		report: (message: string) => void,
		beforeOpen?: () => Promise<void>,
		stillCurrent?: () => boolean
	): Promise<boolean> {
		await draft.flushAutosave();
		// The flush reports its own failure and never throws, so this is the one
		// place to see it. Switching away now would leave the unsaved words behind.
		if (draft.saveStatus === 'failed') {
			report("The open 'scribe could not be saved, so nothing new was opened.");
			return false;
		}
		try {
			await deps.repository.create(record);
			await beforeOpen?.();
		} catch {
			report(failure);
			return false;
		}
		if (stillCurrent && !stillCurrent()) {
			report('The imported draft was saved separately. Open it from saved scribes when ready.');
			return true;
		}
		await draft.openDraft(record.id);
		return draft.draftId === record.id;
	}

	function reportNow(message: string): void {
		feedback.announce(message);
		feedback.addToast({ message });
	}

	// Every link counts, opened or refused: a refused one still costs a decode
	// and a message, and a page that sends bad links must reach the cap too.
	let handoffsTaken = 0;
	let handoffQueue: Promise<unknown> = Promise.resolve();

	function reportHandoff(message: string): void {
		const say = () => {
			feedback.announce(message);
			feedback.addToast({ message, duration: NOTICE_TOAST_DURATION });
		};
		if (deps.workspaceShown) void deps.workspaceShown.then(say);
		else say();
	}

	async function openOneHandoff(fragment: string): Promise<boolean> {
		if (handoffsTaken >= MAX_HANDOFFS_PER_PAGE) {
			reportHandoff(
				`This tab has taken ${MAX_HANDOFFS_PER_PAGE} lyric links. Reload it to open another link.`
			);
			return false;
		}
		handoffsTaken += 1;
		let decodeHandoff;
		try {
			({ decodeHandoff } = await (
				deps.loadHandoffCodec ?? (() => import('#lib/core/handoff.js'))
			)());
		} catch {
			reportHandoff(
				"This link's lyrics could not be loaded. Reload the page and open the link again."
			);
			return false;
		}
		const handoff = await decodeHandoff(fragment);
		if (!handoff) {
			reportHandoff("This link's lyrics could not be read, so no 'scribe was created.");
			return false;
		}
		const text = canonicalLineBreaks(handoff.text);
		if (text === editorSession.snapshot.text) {
			reportHandoff("This link's lyrics are already open.");
			return false;
		}
		const timestamp = now();
		const handed: DraftRecord = {
			id: idFactory(),
			title: handoff.title ?? DEFAULT_DRAFT_TITLE,
			text,
			language: draft.language,
			performers: [],
			createdAt: timestamp,
			updatedAt: timestamp,
			ruleSetVersion: deps.ruleSet?.version ?? deps.initialDraft.ruleSetVersion
		};
		if (handoff.geniusUrl !== undefined) handed.geniusUrl = handoff.geniusUrl;
		const opened = await openAsNewDraft(
			handed,
			"The linked lyrics could not be saved as a new 'scribe.",
			reportHandoff
		);
		if (opened) reportHandoff("Opened the linked lyrics as a new 'scribe.");
		return opened;
	}

	// Counted once per snapshot: the Review row and the paste button both ask.
	let headerCount: { snapshot: EditorSnapshot; profile: ProfileId; count: number } | undefined;
	function countGeniusHeadersInLyrics(): number {
		const snapshot = editorSession.snapshot;
		const profile = draft.writing.profile;
		if (headerCount?.snapshot !== snapshot || headerCount.profile !== profile)
			headerCount = {
				snapshot,
				profile,
				count:
					profile === 'musixmatch' && snapshot.text.includes('[')
						? recognizedSectionHeaders(parseDocument(snapshot.text), controller.language)
						: 0
			};
		return headerCount.count;
	}

	/**
	 * The toast's own way back from a change nobody pressed for. Only that change
	 * is its to take back: the same draft, still open, with nothing edited since.
	 * Revisions restart with each draft, so the session is what tells two drafts
	 * at revision 3 apart.
	 */
	function undoWhileUnchanged(steps: number): () => void {
		const session = draftSession;
		const revision = editorSession.snapshot.revision;
		return () => {
			if (session !== draftSession || editorSession.snapshot.revision !== revision) {
				feedback.announce('The lyrics changed since. Use Undo to step back through them.');
				return;
			}
			for (let step = 0; step < steps; step++) controller.undo();
		};
	}

	/**
	 * Put a timed file's lyrics in place of `range` and say what was kept, with
	 * the way back beside it. The file's title names a draft nobody has named,
	 * and only where the file is the whole of its lyrics.
	 */
	function seatTimes(
		range: TextRange,
		reading: LrcReading,
		options: { name?: string; encoding?: string; withSong?: boolean } = {}
	): boolean {
		const whole = range.from === 0 && range.to === editorSession.snapshot.text.length;
		const titleUsed = whole && draft.title === DEFAULT_DRAFT_TITLE;
		const seated = editorSession.editor.seatTimedLyrics?.(range, reading);
		if (!seated) return false;
		const name = reading.title ?? options.name;
		if (titleUsed && name) void draft.setTitle(name);
		const said = describeLrc(reading, {
			titleUsed,
			encoding: options.encoding,
			audio: options.withSong || !!media?.player.attached
		});
		if (seated.unseated > 0)
			said.push(
				`${seated.unseated === 1 ? '1 time does' : `${seated.unseated} times do`} not fit between the lines around the paste and ${seated.unseated === 1 ? 'was' : 'were'} left out.`
			);
		const message = said.join(' ');
		feedback.announce(message);
		feedback.addToast({
			message,
			groupKey: JSON.stringify([
				'timed-lyrics',
				controller.draftId,
				editorSession.snapshot.revision
			]),
			actionLabel: 'Undo',
			duration: CONVERTED_ON_ARRIVAL_DURATION,
			action: undoWhileUnchanged(1)
		});
		return true;
	}

	/** Read an `.lrc` file, or throw the sentence that says why it cannot be opened. */
	async function readTimedFile(file: File): Promise<{
		source: string;
		reading: LrcReading;
		encoding?: string;
	}> {
		if (file.size > CONVERSION_LIMITS.text * 4)
			throw new Error('This lyrics file is too large to import.');
		const { decodeTextFile } = await import('#lib/core/text-encoding.js');
		const decoded = decodeTextFile(new Uint8Array(await file.arrayBuffer()), controller.language);
		const reading = readLrc(decoded.text);
		if (!reading.text) throw new Error('This file has no lyrics in it.');
		return {
			source: decoded.text,
			reading,
			...(decoded.guessed !== undefined && { encoding: decoded.guessed })
		};
	}

	function reportImportFailure(error: unknown): void {
		feedback.report(
			error instanceof Error ? error.message : 'The lyrics file could not be imported.'
		);
	}

	/**
	 * `arrived` is the conversion nobody pressed for: it follows a paste, so it
	 * stays quiet when there was nothing to convert, and its toast stays long
	 * enough to be read by someone who was looking at the lyrics.
	 */
	function convertHeaders(within: TextRange | undefined, arrived: boolean): boolean {
		const result = editorSession.editor.readGeniusFormatting?.(within);
		if (!result?.ok) {
			if (arrived && !result?.kept) return false;
			const message = result?.message ?? 'The lyrics are not ready to be converted yet.';
			feedback.announce(message);
			feedback.addToast({ message, duration: NOTICE_TOAST_DURATION });
			return false;
		}
		const revision = editorSession.snapshot.revision;
		const converted =
			result.sections === 1
				? 'Converted 1 Genius header to a section.'
				: `Converted ${result.sections} Genius headers to sections.`;
		// Headers among details the draft already keeps are left alone, and said so.
		const message = result.kept
			? `${converted} ${result.kept} stayed as lyric lines beside existing details.`
			: converted;
		feedback.announce(`${message} Undo keeps them as lyric lines.`);
		feedback.addToast({
			message,
			// Two conversions are two steps of history, never one toast counting to two.
			groupKey: JSON.stringify(['genius-converted', controller.draftId, revision]),
			actionLabel: 'Undo',
			duration: arrived ? CONVERTED_ON_ARRIVAL_DURATION : undefined,
			action: undoWhileUnchanged(result.steps)
		});
		return true;
	}

	/** The other format's output for the main draft as it stands; a refusal is reported when asked. */
	function generatedExport(report: boolean): string | undefined {
		const say = (message: string): undefined => {
			if (!report) return;
			feedback.announce(message);
			feedback.addToast({ message });
		};
		if (editorSession.snapshot.conversionRecovery || editorSession.snapshot.originalRecovery)
			return say(
				'Resolve the retained document recovery before creating another format. Your main lyrics and original data are preserved.'
			);
		const generated = generateExport({
			text: editorSession.snapshot.text,
			conversion: editorSession.snapshot.conversion,
			profile: controller.profile,
			language: controller.language
		});
		return generated.ok ? generated.value : say(generated.refusal.message);
	}
	/** The output edited by hand in the export dialog, when one is kept. */
	function savedExport() {
		return draft.writing.phase === 'writing' ? draft.writing.export : undefined;
	}

	const controller: WorkbenchController = {
		applyClipboardReview() {
			const result = editorSession.editor.applyClipboardReview?.();
			if (!result?.ok) {
				const message = result?.message ?? 'The copied details are no longer available.';
				feedback.announce(message);
				feedback.addToast({ message, duration: NOTICE_TOAST_DURATION });
				return false;
			}
			feedback.announce('Passage details applied to this lyric format.');
			editorSession.editor.focus();
			return true;
		},
		dismissClipboardReview() {
			editorSession.editor.dismissClipboardReview?.();
			editorSession.editor.focus();
		},
		isConversionSectionLocal(sectionId) {
			void conversionScopeRevision;
			void editorSession.snapshot;
			return editorSession.editor.isConversionSectionLocal?.(sectionId) ?? false;
		},
		toggleConversionSectionLocal(sectionId) {
			return editorSession.editor.toggleConversionSectionLocal?.(sectionId) ?? false;
		},
		get profileSession() {
			return profileSession;
		},
		get requestedConversionReview() {
			return requestedConversionReview?.draftId === controller.draftId &&
				requestedConversionReview.profile === controller.profile
				? requestedConversionReview
				: undefined;
		},
		openConversionReview(diagnostic) {
			const action = conversionReviewAction(diagnostic);
			if (action?.kind === 'sections') {
				controller.convertGeniusHeaders();
				return;
			}
			if (!action || !editorSession.snapshot.conversion || controller.profile !== 'musixmatch')
				return;
			editorSession.editor.setSelection({ anchor: diagnostic.from, head: diagnostic.to });
			requestedSection = undefined;
			requestedConversionReview = {
				kind: action.kind,
				recordingId: controller.media?.recordingId,
				range: { from: diagnostic.from, to: diagnostic.to },
				revision: editorSession.snapshot.revision,
				draftId: controller.draftId,
				profile: controller.profile,
				sequence: (requestedConversionReview?.sequence ?? 0) + 1
			};
			panel.setActiveTab('linter');
		},
		editRetainedRepeatHeader(sectionId) {
			const conversion = controller.snapshot.conversion;
			const projection = conversion && renderProfile(conversion.model, 'genius');
			const section =
				projection?.ok && projection.value.sections.find((item) => item.id === sectionId);
			if (
				!section ||
				section.headerFrom === undefined ||
				section.headerTo === undefined ||
				controller.snapshot.composing
			) {
				const message =
					'This retained header cannot be opened yet. Finish editing and reopen the current detail.';
				feedback.announce(message);
				feedback.addToast({ message });
				return;
			}
			if (controller.profile !== 'genius') {
				controller.requestExport();
				return;
			}
			if (controller.profile !== 'genius') return;
			controller.showConversionPassage({ from: section.headerFrom, to: section.headerTo }, 'edit');
		},
		dismissConversionReview() {
			requestedConversionReview = undefined;
		},
		get requestedSection() {
			return requestedSection;
		},
		get conversionPassageRequest() {
			return conversionPassageRequest;
		},
		openSectionDetails(sectionId, origin = 'editor') {
			requestedSection = { id: sectionId, origin };
			requestedConversionReview = undefined;
			panel.setActiveTab('song');
		},
		dismissSectionDetails() {
			requestedSection = undefined;
		},
		get sectionsRequested() {
			return sectionsRequested;
		},
		openSections() {
			requestedSection = undefined;
			sectionsRequested = true;
			panel.setActiveTab('song');
		},
		sectionsShown() {
			sectionsRequested = false;
		},
		showConversionPassage(range, intent = 'view') {
			editorSession.editor.setSelection({ anchor: range.from, head: range.to });
			editorSession.editor.revealRange(range);
			conversionPassageRequest = { range: { ...range }, intent };
		},
		prepareInterpretation(sourceProfile) {
			const { anchor, head } = editorSession.snapshot.selection;
			const result = editorSession.editor.prepareInterpretation?.(sourceProfile, {
				from: Math.min(anchor, head),
				to: Math.max(anchor, head)
			});
			if (!result?.ok) {
				const message = result?.message ?? 'Select a passage in the lyrics first.';
				feedback.announce(message);
				feedback.addToast({ message });
				return;
			}
			panel.setActiveTab('song');
		},
		get geniusHeadersInLyrics() {
			return countGeniusHeadersInLyrics();
		},
		convertGeniusHeaders() {
			return convertHeaders(undefined, false);
		},
		convertPastedGeniusHeaders(range) {
			convertHeaders(range, true);
		},
		adoptPerformerRecords(delta) {
			roster.reset(applyPerformerRecordDelta(roster.performers, delta));
		},
		applyConversionAction(action, rosterChanges) {
			const result = editorSession.editor.dispatchConversionAction?.(
				action,
				editorSession.snapshot.revision,
				rosterChanges
			);
			if (result?.ok) return true;
			const message = result?.message ?? 'Document details are not ready yet.';
			feedback.announce(message);
			feedback.addToast({ message });
			return false;
		},
		adoptPastedPerformers(performers) {
			const ids = new SvelteSet(roster.performers.map((performer) => performer.id));
			if (performers.some((performer) => ids.has(performer.id))) return;
			roster.reset([...roster.performers, ...performers]);
		},
		async exportOriginalRecovery() {
			const recovery =
				editorSession.snapshot.originalRecovery ?? editorSession.snapshot.conversionRecovery;
			const id = recovery?.localSourceDraftId;
			try {
				if (!id || !deps.repository.exportRawDraft)
					throw new Error('The original record is unavailable.');
				const text = await deps.repository.exportRawDraft(id);
				if (!text) throw new Error('The original record is unavailable.');
				exportText(text, safeFilename(`${draft.title} original data`, 'json'), 'application/json');
				feedback.announce('Original recovery data exported.');
			} catch {
				const message = 'The original data could not be exported. It has not been changed.';
				feedback.announce(message);
				feedback.addToast({ message });
			}
		},
		get exportSession() {
			return exportSession;
		},
		requestExport() {
			exportSession += 1;
		},
		get writing() {
			return draft.writing;
		},
		getExport() {
			const saved = savedExport();
			const recovering =
				editorSession.snapshot.conversionRecovery || editorSession.snapshot.originalRecovery;
			// A kept output opens even where the draft would no longer generate one.
			return saved && !recovering ? saved.text : generatedExport(true);
		},
		exportUpdate() {
			const saved = savedExport();
			if (!saved || saved.base === undefined) return;
			const generated = generatedExport(false);
			if (generated === undefined || generated === saved.base) return;
			const update: ExportUpdate = { previous: saved.text, generated };
			const merged = mergeExport(saved.base, saved.text, generated);
			if (merged) update.merged = merged;
			return update;
		},
		generateExport() {
			return generatedExport(false);
		},
		clearExport(session = draftSession) {
			if (session !== draftSession) return false;
			draft.clearExport();
			return true;
		},
		exportSections() {
			if (controller.profile !== 'genius') return [];
			const conversion = editorSession.snapshot.conversion;
			const model = conversion
				? { ok: true as const, value: conversion.model }
				: importDocument({
						text: editorSession.snapshot.text,
						profile: 'genius',
						language: controller.language
					});
			if (!model.ok) return [];
			return model.value.sections
				.filter((section) => section.placement !== 'unresolved')
				.map((section) => {
					const type = sectionType(section, model.value.defaultLanguage);
					return type === 'PreChorus' ? 'Pre-Chorus' : (type ?? 'Untagged');
				});
		},
		setExport(text, session = draftSession, base) {
			if (session !== draftSession) {
				const message =
					'This output belongs to another draft. Copy or download it before reopening Export.';
				feedback.announce(message);
				feedback.addToast({ message });
				return false;
			}
			try {
				// The first edit of an output is made against what the draft generates
				// now; every later one keeps the base already saved with it.
				draft.setExport(text, base ?? savedExport()?.base ?? generatedExport(false));
				return true;
			} catch (error) {
				const message =
					error instanceof Error ? error.message : 'The edited export could not be saved.';
				feedback.announce(message);
				feedback.addToast({ message });
				return false;
			}
		},
		async copyExport(text) {
			const session = draftSession;
			const source = editorSession.snapshot;
			try {
				await copy(text);
				if (
					session !== draftSession ||
					source.text !== editorSession.snapshot.text ||
					source.conversion !== editorSession.snapshot.conversion
				)
					return false;
				feedback.announce('Export output copied.');
				return true;
			} catch {
				const message = 'Copy failed. Check browser clipboard permission and try again.';
				feedback.announce(message);
				feedback.addToast({ message });
				return false;
			}
		},
		downloadExport(text) {
			exportText(text, safeFilename(`${draft.title} ${otherProfile(controller.profile)}`));
		},
		get profile() {
			return draft.writing.profile;
		},
		get asksFormat() {
			return draft.asksFormat;
		},
		get geniusText() {
			const conversion = editorSession.snapshot.conversion;
			if (!conversion) return editorSession.snapshot.text;
			const rendered = renderProfile(conversion.model, 'genius');
			return rendered.ok ? rendered.value.text : editorSession.snapshot.text;
		},
		switchProfile(profile) {
			if (draft.writing.phase !== 'new' || editorSession.snapshot.text.length > 0) return;
			const record = draft.draftFromSnapshot();
			const model = importDocument({ text: '', profile, language: controller.language });
			if (!model.ok) return;
			// Answering removes the control that was pressed, so the keyboard goes
			// on to the lyrics. The later switch stays under the press and keeps it.
			const answered = draft.asksFormat;
			draft.chooseProfile(profile);
			// Never off: someone moving between the formats uses both.
			if (profile === 'musixmatch') setMusixmatchToolsEnabled(true);
			record.writing = draft.writing;
			record.conversion = createConversionEnvelope(model.value, profile, profilePolicyVersions);
			const opened = deps.onOpenDraft?.(record) ?? {
				...editorSession.snapshot,
				conversion: record.conversion
			};
			editorSession.replaceSnapshot(opened);
			editorSession.resetRevisionGuard();
			draftSession += 1;
			profileSession += 1;
			if (answered) noteArrival();
			feedback.announce(`Writing for ${profileLabels[profile]}.`);
		},
		get editor() {
			return editorSession.editor;
		},
		get snapshot() {
			return editorSession.snapshot;
		},
		get isEmpty() {
			return editorSession.snapshot.text.trim().length === 0;
		},
		get draftId() {
			return draft.draftId;
		},
		get draftSession() {
			return draftSession;
		},
		get lyricsArrivals() {
			return lyricsArrivals;
		},
		settleArrival(takeKeyboard) {
			if (!takeKeyboard) return;
			const { anchor, head } = editorSession.snapshot.selection;
			if (anchor !== head && !arrivalKeepsSelection)
				editorSession.editor.setSelection({ anchor: head, head });
			editorSession.editor.focus();
		},
		get geniusUrl() {
			return draft.geniusUrl;
		},
		setGeniusUrl: draft.setGeniusUrl,
		get title() {
			return draft.title;
		},
		get language() {
			return editorSession.snapshot.conversion?.model.defaultLanguage ?? draft.language;
		},
		get recentLanguages() {
			return draft.recentLanguages;
		},
		get performers() {
			return roster.performers;
		},
		get nextPerformerOrder() {
			return roster.nextPerformerOrder;
		},
		get activeTab() {
			return panel.activeTab;
		},
		get activeDiagnosticKey() {
			return panel.activeDiagnosticKey;
		},
		get activeDiagnosticRange() {
			return panel.activeDiagnosticRange;
		},
		get severityFilter() {
			return panel.severityFilter;
		},
		get unignoredDiagnostics() {
			return panel.unignoredDiagnostics;
		},
		get visibleDiagnostics() {
			return panel.visibleDiagnostics;
		},
		get unignoredDecisions() {
			return panel.unignoredDecisions;
		},
		get reviewDecisions() {
			return panel.reviewDecisions;
		},
		get bulkFixPlan() {
			return panel.bulkFixPlan;
		},
		get bulkFixHeld() {
			return panel.bulkFixHeld;
		},
		get ignoredDiagnosticKeys() {
			return panel.ignoredDiagnosticKeys;
		},
		get ignoredDiagnosticMatches() {
			return panel.ignoredDiagnosticMatches;
		},
		diagnosticRowKey: panel.diagnosticRowKey,
		get ignoredDiagnosticCount() {
			return panel.ignoredDiagnosticKeys.length;
		},
		get saveStatus() {
			return draft.saveStatus;
		},
		get compareBaseline() {
			return draft.compareBaseline;
		},
		setCompareBaseline: (text: string) => draft.setCompareBaseline(text),
		get drafts() {
			return draft.drafts;
		},
		get feedback() {
			return feedback;
		},
		get toasts() {
			return feedback.toasts;
		},
		get sources() {
			return sources;
		},
		get ruleSet() {
			return deps.ruleSet;
		},
		get rosterSuggestions() {
			return roster.suggestions;
		},
		get media() {
			return media;
		},
		get backup() {
			return deps.backup;
		},
		setEditorHandle(handle) {
			// Keep the last usable handle through the keyed editor's teardown.
			// Reactive diagnostic cleanup can still run during that hand-off, and
			// replacing the handle with `undefined` would make even an optional
			// editor capability such as `previewAtomic` unsafe to inspect.
			if (!handle) return;
			if (handle !== editorSession.editor) {
				profileSession += 1;
				requestedConversionReview = undefined;
				requestedSection = undefined;
			}
			editorSession.setEditorHandle(handle);
			// Re-seat the draft's anchors on any editor that can hold them and has
			// none. The capability is *checked* rather than optional-called: the
			// first handle this ever sees is the page's headless placeholder, which
			// implements no anchors, so `handle.setLineAnchors?.(…)` dropped a whole
			// song's timings into a no-op. And it runs on every handle, not just the
			// first, because a remount (HMR, a keyed rebuild) otherwise leaves the
			// editor blank and the next save writes that blank over the draft.
			if (
				knownLineAnchors.length > 0 &&
				handle.setLineAnchors &&
				handle.getLineAnchors?.().length === 0
			) {
				handle.setLineAnchors(knownLineAnchors);
			}
			if (
				knownSectionLinks.length > 0 &&
				handle.setSectionLinks &&
				handle.getSectionLinks?.().length === 0
			) {
				handle.setSectionLinks(knownSectionLinks);
			}
			if (
				knownUnclearMarks.length > 0 &&
				handle.setUnclearMarks &&
				handle.getUnclearMarks?.().length === 0
			) {
				handle.setUnclearMarks(knownUnclearMarks);
			}
			metadataEditorReady = true;
			// The card that starts expanded asks for its preview before the real
			// editor exists to draw it. Now that one does, show it.
			panel.retryFixPreview();
		},
		setSaveStatus: draft.setSaveStatus,
		onSnapshot(nextSnapshot) {
			const previous = editorSession.snapshot;
			if (
				(previous.conversion?.profile ?? 'genius') !==
				(nextSnapshot.conversion?.profile ?? 'genius')
			)
				profileSession += 1;
			if (previous.originalRecovery)
				nextSnapshot = { ...nextSnapshot, originalRecovery: previous.originalRecovery };
			const change = editorSession.adoptSnapshot(nextSnapshot);
			if (!change) return;
			if (nextSnapshot.conversionRecovery && !previous.conversionRecovery) {
				const message =
					'Your latest text is preserved, but its retained details need recovery. Export a Scribe from Song to keep both the text and the last valid document.';
				feedback.announce(message);
				feedback.addToast({ message });
			}
			// A marker is text, so every change to the set arrives with a snapshot.
			if (metadataEditorReady)
				knownUnclearMarks = editorSession.editor.getUnclearMarks?.() ?? knownUnclearMarks;
			if (nextSnapshot.conversion) {
				knownLineAnchors = editorSession.editor.getLineAnchors?.() ?? knownLineAnchors;
				knownSectionLinks = editorSession.editor.getSectionLinks?.() ?? knownSectionLinks;
			}
			// Offsets and difference indexes belong to the text that was reviewed.
			// A new text needs a fresh choice; selection and lint-only updates do not.
			if (previous.text !== nextSnapshot.text) resetLinking();
			// `Ctrl+V` over everything is the toolbar's paste by another door, and
			// so is the undo of either: the list is drawn afresh, and the lyrics are
			// shown at its leading finding. The caret stays where the paste left it,
			// because the reader's hands are on the keys.
			if (replacedWholeDocument(previous, nextSnapshot)) panel.armLeadReveal(nextSnapshot);
			panel.adoptSnapshot(previous, nextSnapshot);
			// A fix's own re-lint arrives here. Drop its active card before the
			// panel leads with the next one.
			panel.leadAfterFix();
			panel.revealLead();
			if (change.unchanged) return;
			if (change.textDelta >= largePasteThreshold) roster.importFromSnapshot(nextSnapshot);
			draft.scheduleSave();
		},
		onLineAnchorsChanged() {
			knownLineAnchors = editorSession.editor.getLineAnchors?.() ?? knownLineAnchors;
			draft.scheduleSave();
		},
		onSectionLinksChanged() {
			conversionScopeRevision += 1;
			knownSectionLinks = editorSession.editor.getSectionLinks?.() ?? knownSectionLinks;
			draft.scheduleSave();
		},
		get lineAnchorCount() {
			return knownLineAnchors.length;
		},
		get currentLineTiming() {
			const line = editorSession.editor.getTimingLine?.(editorSession.snapshot.selection.head);
			return line
				? { ...line, time: knownLineAnchors.find((anchor) => anchor.line === line.line)?.time }
				: undefined;
		},
		setCurrentLineTime(time) {
			const line = controller.currentLineTiming;
			if (!line || !editorSession.editor.setLineTiming?.(line.line, time)) {
				const message =
					'Finish typing the current character, then choose a lyric line and a time of zero seconds or later.';
				feedback.announce(message);
				feedback.addToast({ message });
				return;
			}
			knownLineAnchors = editorSession.editor.getLineAnchors?.() ?? knownLineAnchors;
			draft.scheduleSave();
			feedback.announce(
				time === undefined
					? `Timing cleared for line ${line.line}.`
					: `Line ${line.line} timed at ${time.toFixed(2)} seconds.`
			);
		},
		get sectionLinks() {
			// Header lines and stored run coordinates also move on ordinary edits.
			void editorSession.snapshot.revision;
			void knownSectionLinks;
			return editorSession.editor.getSectionLinks?.() ?? knownSectionLinks;
		},
		get linkReview() {
			return linkReview;
		},
		openLinking(headerFrom, options) {
			const header = editorSession.editor
				.getSnapshot()
				.parsed.sections.find((section) => section.header?.from === headerFrom)?.header;
			if (!header) {
				const message = 'That section has changed. Choose it again in Linking.';
				feedback.announce(message);
				feedback.addToast({ message });
				return;
			}
			linkReview = {
				headerFrom: header.from,
				add: options?.add ? [...options.add] : undefined,
				fromOverview: options?.fromOverview ?? false
			};
		},
		openSectionLinking(sectionId, options) {
			const conversion = editorSession.editor.getSnapshot().conversion;
			if (
				conversion?.profile !== 'musixmatch' ||
				!conversion.model.sections.some((section) => section.id === sectionId)
			) {
				const message = 'That section has changed. Choose it again in Linking.';
				feedback.announce(message);
				feedback.addToast({ message });
				return;
			}
			linkReview = {
				headerFrom: -1,
				fromOverview: options?.fromOverview ?? false,
				section: { id: sectionId, add: options?.add ? [...options.add] : undefined }
			};
		},
		openLinkingAt(range) {
			const conversion = editorSession.editor.getSnapshot().conversion;
			if (conversion?.profile !== 'musixmatch') return false;
			const projection = renderProfile(conversion.model, 'musixmatch');
			const sectionId = projection.ok
				? linkableSectionAt(conversion.model, projection.value, range)
				: undefined;
			if (!sectionId) return false;
			controller.openSectionLinking(sectionId);
			return true;
		},
		closeLinking() {
			resetLinking();
		},
		get linkOutcome() {
			// Undo takes the lyrics back and this with them; redo brings both back.
			// A later step retires it even when the lyrics read the same again (a
			// letter typed and deleted, a link made or removed): its Undo would
			// take that step back and leave the review's rewrite standing.
			void knownSectionLinks;
			if (linkOutcome?.text !== editorSession.snapshot.text) return undefined;
			return editorSession.editor.getUndoDepth?.() === linkOutcome.depth ? linkOutcome : undefined;
		},
		setLinkOutcome(outcome) {
			linkOutcome = outcome;
		},
		clearLineAnchors() {
			// One step of the editor's history where the editor can record one, so
			// `Ctrl-Z` brings every timing back. The plain replacement is the
			// fallback for a handle that keeps no history (the headless placeholder).
			const editor = editorSession.editor;
			if (editor.deleteLineAnchors) {
				if (!editor.deleteLineAnchors()) {
					feedback.report('Finish typing the current character, then delete the line timings.');
					return;
				}
			} else editor.setLineAnchors?.([]);
			// Both halves: the editor's own field is what the next save reads, and
			// `knownLineAnchors` is what it falls back to while no capable editor
			// is mounted. Setting one and not the other puts the timings back on
			// the following save.
			knownLineAnchors = editor.getLineAnchors?.() ?? [];
			draft.scheduleSave();
			feedback.announce('Line timings deleted.');
		},
		exportTimedLyrics(format) {
			// The editor's own field first, for the reason `bindings.lineAnchors`
			// gives: the known set is the fallback, not the truth.
			const anchors = editorSession.editor.getLineAnchors?.() ?? knownLineAnchors;
			const content = formatTimedLyrics(
				editorSession.snapshot.text,
				anchors,
				format,
				editorSession.snapshot.conversion?.profile ?? 'genius'
			);
			if (content.length === 0) {
				feedback.announce('There are no line timings to export.');
				return;
			}
			exportText(content, safeFilename(draft.title, timedLyricsExtensions[format]));
			feedback.announce(`Exported ${draft.title} as ${format.toUpperCase()}.`);
		},
		setActiveTab: panel.setActiveTab,
		get grammarCheckEnabled() {
			return grammarCheckEnabled;
		},
		setGrammarCheckEnabled(enabled) {
			grammarCheckEnabled = enabled;
			void deps.repository.setPreference(grammarCheckPreference, String(enabled)).catch(() => {});
		},
		get musixmatchToolsEnabled() {
			return musixmatchToolsEnabled;
		},
		setMusixmatchToolsEnabled,
		get showsFormatTools() {
			return draft.writing.profile === 'musixmatch' || musixmatchToolsEnabled;
		},
		toggleSeverity: panel.toggleSeverity,
		releaseReviewOrder: panel.releaseReviewOrder,
		setTitle: draft.setTitle,
		setLanguage(language) {
			if (!isLanguageTag(language)) {
				const message = 'Choose a valid language code.';
				feedback.announce(message);
				feedback.addToast({ message, duration: NOTICE_TOAST_DURATION });
				return false;
			}
			if (
				editorSession.snapshot.conversion &&
				!controller.applyConversionAction({ kind: 'setLanguage', language })
			)
				return false;
			draft.setLanguage(language);
			return true;
		},
		undo: editorSession.undo,
		redo: editorSession.redo,
		navigateToDiagnostic: panel.navigateToDiagnostic,
		highlightDiagnostic: panel.highlightDiagnostic,
		chooseSectionHeader: panel.chooseSectionHeader,
		canAssignDiagnosticPerformers: panel.canAssignDiagnosticPerformers,
		assignDiagnosticPerformers: panel.assignDiagnosticPerformers,
		linkDiagnosticSections: panel.linkDiagnosticSections,
		previewFix: panel.previewFix,
		clearFixPreview: panel.clearFixPreview,
		applyFix: panel.applyFix,
		fixBatchSize: panel.fixBatchSize,
		fixBatchLinks(fix, places) {
			// `Edit this section only` unties a section's lines and moves no word,
			// so no snapshot arrives to ask again.
			void conversionScopeRevision;
			return panel.fixBatchLinks(fix, places);
		},
		fixBatchEdit: panel.fixBatchEdit,
		previewFixBatch: panel.previewFixBatch,
		applyFixBatch: panel.applyFixBatch,
		get fixReceipt() {
			return panel.fixReceipt;
		},
		undoFixReceipt: panel.undoFixReceipt,
		previewBulkFix: panel.previewBulkFix,
		endBulkFixPreview: panel.endBulkFixPreview,
		applyBulkFix: panel.applyBulkFix,
		ignoreDiagnostic: panel.ignoreDiagnostic,
		recordAcceptedOccurrence: panel.recordAcceptedOccurrence,
		restoreDiagnostic: panel.restoreDiagnostic,
		copyCanonical: editorSession.copyCanonical,
		async pasteLyrics() {
			if (!(await editorSession.pasteLyrics())) return;
			// The start tray's button replaces the document without a paste event, so
			// it asks for the conversion a keyboard paste gets from the editor.
			if (controller.readPastedTimes()) {
				// Its headers sit among times now, which that conversion leaves alone.
			} else if (countGeniusHeadersInLyrics() > 0) controller.convertPastedGeniusHeaders();
			// The press removed its own tray, so the keyboard goes to what it filled.
			noteArrival();
		},
		insertUnknownMarker() {
			if (controller.profile !== 'genius') return;
			const player = media?.player;
			editorSession.insertUnknownMarker(
				player?.attached && player.heard ? player.liveTime() : undefined
			);
		},
		get unclearLyrics() {
			return placeUnclearLyrics(editorSession.snapshot.text, knownUnclearMarks, knownLineAnchors);
		},
		playUnclearLyric(lyric) {
			const player = media?.player;
			if (!player?.attached || lyric.start === undefined) return;
			player.seek(lyric.start);
			player.play();
			feedback.announce(`Playing from ${formatTime(lyric.start)}.`);
		},
		get unclearCluesOffered() {
			return isEnglishLanguage(controller.language);
		},
		openUnclearClues(lyric) {
			controller.showConversionPassage({ from: lyric.from, to: lyric.to }, 'clues');
		},
		async copyUnclearLyrics() {
			const lyrics = controller.unclearLyrics;
			try {
				await copy(formatUnclearLyrics(draft.title, lyrics, formatTime));
				feedback.announce(
					`${lyrics.length} unclear ${lyrics.length === 1 ? 'lyric' : 'lyrics'} copied.`
				);
				return true;
			} catch {
				feedback.report('Copy failed. Check browser clipboard permission and try again.');
				return false;
			}
		},
		insertSection() {
			editorSession.insertSection();
		},
		get searchOpen() {
			return editorSession.searchOpen;
		},
		toggleSearch: editorSession.toggleSearch,
		noteSearchOpen: editorSession.noteSearchOpen,
		addPerformer: roster.addPerformer,
		renamePerformer,
		adoptHeaderRename: roster.adoptHeaderRename,
		mergePerformers(sourceId, targetId) {
			if (!editorSession.snapshot.conversion) {
				roster.mergePerformers(sourceId, targetId);
				return;
			}
			const source = roster.performers.find((entry) => entry.id === sourceId);
			const target = roster.performers.find((entry) => entry.id === targetId);
			if (!source || !target || sourceId === targetId) return;
			const next = {
				...target,
				aliases: [
					...new SvelteSet([...target.aliases, ...source.aliases, source.displayName])
				].filter((name) => name !== target.displayName)
			};
			controller.applyConversionAction(
				{ kind: 'mergePerformer', fromPerformerId: sourceId, toPerformerId: targetId },
				{ before: [source, target], after: [next] }
			);
		},
		removePerformer(id) {
			if (!editorSession.snapshot.conversion) {
				roster.removePerformer(id);
				return;
			}
			const current = roster.performers.find((entry) => entry.id === id);
			if (current)
				controller.applyConversionAction(
					{ kind: 'removePerformer', performerId: id },
					{ before: [current], after: [] }
				);
		},
		refreshDrafts: draft.refreshDrafts,
		createDraft: draft.createDraft,
		async openDraft(id) {
			// Choosing the draft that is already open loads nothing, and the press
			// still asked to be in it: the keyboard goes to the lyrics, and nothing
			// in them moves, a selection the user is holding included.
			const alreadyOpen = id === draft.draftId;
			await draft.openDraft(id);
			if (alreadyOpen) noteArrival(true);
		},
		renameDraft: draft.renameDraft,
		duplicateDraft: draft.duplicateDraft,
		exportDraft: draft.exportDraft,
		async exportScribe(id = draft.draftId) {
			let exported: DraftRecord | undefined;
			try {
				exported = id === draft.draftId ? draft.draftFromSnapshot() : await deps.repository.get(id);
			} catch {
				exported = undefined;
			}
			if (!exported) {
				const message = "That 'scribe could not be exported.";
				feedback.announce(message);
				feedback.addToast({ message });
				return;
			}

			let song = id === draft.draftId ? media?.clipboardSource() : undefined;
			if (!song && deps.mediaRepository) {
				try {
					const stored = await deps.mediaRepository.get(id);
					const source = stored?.source;
					const sourceId =
						source === 'youtube'
							? stored?.videoId
							: source === 'spotify'
								? stored?.trackId
								: source === 'apple'
									? stored?.songId
									: undefined;
					if (source && source !== 'file' && sourceId) {
						song = { kind: source, id: sourceId, name: stored.name };
					}
				} catch {
					// The project is still useful without an unavailable media reference.
				}
			}
			const project: ScribeProjectInput = {
				title: exported.title,
				language: exported.language,
				lyrics: exported.text,
				performers: exported.performers,
				sectionLinks: exported.sectionLinks ?? [],
				lineAnchors: exported.lineAnchors ?? [],
				ignoredDiagnostics: deps.ignoreStore.list(id)
			};
			// Each of these four is absent rather than present-and-undefined: the
			// Scribe file is JSON, and a key written as `null` is a claim the
			// record never made.
			if (exported.unclearMarks !== undefined) project.unclearMarks = exported.unclearMarks;
			if (exported.geniusUrl !== undefined) project.geniusUrl = exported.geniusUrl;
			if (exported.originalText !== undefined) project.originalText = exported.originalText;
			if (exported.writing !== undefined) project.writing = exported.writing;
			if (exported.conversion !== undefined) project.conversion = exported.conversion;
			if (exported.conversionRecovery !== undefined)
				project.conversionRecovery = exported.conversionRecovery;
			if (exported.originalRecovery !== undefined)
				project.originalRecovery = exported.originalRecovery;
			if (exported.editorSelection !== undefined) project.selection = exported.editorSelection;
			if (exported.compareBaseline !== undefined) {
				project.compareBaseline = exported.compareBaseline;
			}
			if (song !== undefined) project.song = song;

			try {
				const { serializeScribe } = await import('#lib/scribe/format.js');
				exportText(
					serializeScribe(project),
					safeFilename(exported.title, 'lls'),
					'application/vnd.lyriclint.scribe+json;charset=utf-8'
				);
				feedback.announce(`Exported ${exported.title} as a LyricLint Scribe.`);
			} catch {
				const message = "That 'scribe could not be exported.";
				feedback.announce(message);
				feedback.addToast({ message });
			}
		},
		readPastedTimes(range) {
			const { text } = editorSession.snapshot;
			const pasted = range ?? { from: 0, to: text.length };
			const source = text.slice(pasted.from, pasted.to);
			if (!looksLikeLrc(source)) return false;
			let reading;
			try {
				reading = readLrc(source);
			} catch {
				// Too much to write out. The paste stays exactly as it landed.
				return false;
			}
			return seatTimes(pasted, reading);
		},
		async describeTimedLyrics(file) {
			try {
				const { reading, encoding } = await readTimedFile(file);
				return describeLrc(reading, { titleUsed: true, encoding, audio: false });
			} catch (error) {
				reportImportFailure(error);
				return undefined;
			}
		},
		async dropTimedLyrics(file, withSong = false) {
			let read;
			try {
				read = await readTimedFile(file);
			} catch (error) {
				reportImportFailure(error);
				return false;
			}
			// Asked after the file is read, so lyrics typed meanwhile are not replaced.
			if (controller.isEmpty) {
				const range = { from: 0, to: editorSession.snapshot.text.length };
				const name = file.name.replace(/\.lrc$/iu, '').trim();
				if (seatTimes(range, read.reading, { name, encoding: read.encoding, withSong })) {
					noteArrival();
					return true;
				}
			}
			const open = controller.draftId;
			if (!(await controller.importLyrics(file, controller.profile))) return false;
			// Kept beside work that went on meanwhile, which the import has said.
			if (controller.draftId === open) return true;
			feedback.addToast({
				message: [
					"Opened as a new 'scribe. The one you had open is saved.",
					...describeLrc(read.reading, {
						titleUsed: true,
						encoding: read.encoding,
						audio: withSong
					})
				].join(' '),
				duration: CONVERTED_ON_ARRIVAL_DURATION
			});
			return true;
		},
		async importLyrics(file, sourceProfile) {
			const session = draftSession;
			const source = editorSession.snapshot;
			const stillCurrent = () =>
				session === draftSession &&
				source.text === editorSession.snapshot.text &&
				source.conversion === editorSession.snapshot.conversion;
			try {
				const kind = /\.(txt|lrc)$/iu.exec(file.name)?.[1]?.toLowerCase();
				if (!kind) throw new Error('Choose a lyrics file ending in .txt or .lrc.');
				if (sourceProfile !== 'genius' && sourceProfile !== 'musixmatch')
					throw new Error('Choose a supported source format.');
				if (file.size > CONVERSION_LIMITS.text * 4)
					throw new Error('This lyrics file is too large to import.');
				const timed = kind === 'lrc' ? await readTimedFile(file) : undefined;
				const originalText = timed?.source ?? (await file.text());
				const text = timed?.reading.text ?? originalText.replace(/\r\n?/g, '\n');
				const performers =
					sourceProfile === 'genius'
						? extractCompletePerformers(parseDocument(text), []).rosterAdditions
						: [];
				const model = importDocument({
					performers,
					text,
					profile: sourceProfile,
					language: controller.language,
					...(timed && { lineAnchors: timed.reading.anchors })
				});
				if (!model.ok) throw new Error(model.refusal.message);
				const timestamp = now();
				const imported: DraftRecord = {
					id: idFactory(),
					title: timed?.reading.title || file.name.slice(0, -4).trim() || DEFAULT_DRAFT_TITLE,
					text,
					originalText,
					language: model.value.defaultLanguage,
					performers,
					createdAt: timestamp,
					updatedAt: timestamp,
					ruleSetVersion: deps.ruleSet?.version ?? deps.initialDraft.ruleSetVersion,
					conversion: createConversionEnvelope(model.value, sourceProfile, profilePolicyVersions)
				};
				await draft.flushAutosave();
				if (deps.autosave.status() === 'failed')
					throw new Error('Save or export the current draft before opening imported lyrics.');
				await deps.repository.create(imported);
				if (!stillCurrent()) {
					const message =
						'The imported draft was saved separately. Open it from saved scribes when ready.';
					feedback.announce(message);
					feedback.addToast({ message });
					return true;
				}
				await draft.openDraft(imported.id);
				feedback.announce(
					[
						`Imported ${imported.title} as ${sourceProfile === 'genius' ? 'Genius' : 'Musixmatch'} lyrics.`,
						...(timed
							? describeLrc(timed.reading, {
									titleUsed: true,
									encoding: timed.encoding,
									audio: false
								})
							: [])
					].join(' ')
				);
				return true;
			} catch (error) {
				reportImportFailure(error);
				return false;
			}
		},
		async importScribe(file) {
			const session = draftSession;
			const source = editorSession.snapshot;
			const stillCurrent = () =>
				session === draftSession &&
				source.text === editorSession.snapshot.text &&
				source.conversion === editorSession.snapshot.conversion;
			if (!file.name.toLocaleLowerCase().endsWith('.lls')) {
				const message = 'Choose a LyricLint Scribe file ending in .lls.';
				feedback.announce(message);
				feedback.addToast({ message });
				return false;
			}
			// Refused on its size rather than after the browser has decoded it, the
			// way the workspace backup's own restore is: this is the one path where
			// a shared file becomes workspace state, and `file.text()` is what
			// spends the memory.
			if (file.size > maxScribeBytes) {
				const message = 'This Scribe file is too large to import.';
				feedback.announce(message);
				feedback.addToast({ message });
				return false;
			}

			let project;
			try {
				const { parseScribe } = await import('#lib/scribe/format.js');
				project = parseScribe(await file.text());
			} catch (error) {
				const message =
					error instanceof ScribeFormatError ? error.message : 'This Scribe could not be read.';
				feedback.announce(message);
				feedback.addToast({ message });
				return false;
			}

			const timestamp = now();
			const imported: DraftRecord = {
				id: idFactory(),
				title: project.document.title.trim() || DEFAULT_DRAFT_TITLE,
				text: project.document.lyrics,
				language: project.document.language,
				performers: project.performers,
				createdAt: timestamp,
				updatedAt: timestamp,
				ruleSetVersion: deps.ruleSet?.version ?? deps.initialDraft.ruleSetVersion
			};
			// Each of these stays absent where the file said nothing, and the two
			// lists stay absent where they are empty, because a record is compared field by
			// field on its way to disk, and a key nobody set is not a value.
			const scribed = project.document;
			if (scribed.geniusUrl !== undefined) imported.geniusUrl = scribed.geniusUrl;
			if (scribed.originalText !== undefined) imported.originalText = scribed.originalText;
			if (scribed.writing !== undefined) imported.writing = scribed.writing;
			if (scribed.conversion !== undefined) imported.conversion = scribed.conversion;
			if (scribed.conversionRecovery !== undefined)
				imported.conversionRecovery = scribed.conversionRecovery;
			if (scribed.originalRecovery !== undefined)
				imported.originalRecovery = scribed.originalRecovery;
			if (scribed.selection !== undefined) imported.editorSelection = scribed.selection;
			if (scribed.compareBaseline !== undefined) {
				imported.compareBaseline = scribed.compareBaseline;
			}
			if (project.lineAnchors.length > 0) imported.lineAnchors = project.lineAnchors;
			if (project.unclearMarks) imported.unclearMarks = project.unclearMarks;
			if (project.sectionLinks.length > 0) imported.sectionLinks = project.sectionLinks;

			const opened = await openAsNewDraft(
				imported,
				'The Scribe could not be imported into local storage.',
				reportNow,
				async () => {
					for (const key of project.ignoredDiagnostics) deps.ignoreStore.ignore(imported.id, key);
					if (project.song && deps.mediaRepository) {
						const source = project.song;
						const attachment: Parameters<MediaRepository['attach']>[0] = {
							draftId: imported.id,
							name: source.name ?? `${source.kind}:${source.id}`,
							source: source.kind
						};
						// One id field, named for the source's own alphabet, because a record that
						// confused them would fail as a 404 a long way from here.
						if (source.kind === 'youtube') attachment.videoId = source.id;
						if (source.kind === 'spotify') attachment.trackId = source.id;
						if (source.kind === 'apple') attachment.songId = source.id;
						await deps.mediaRepository.attach(attachment);
					}
				},
				stillCurrent
			);
			if (opened && draft.draftId === imported.id) feedback.announce(`Imported ${imported.title}.`);
			return opened;
		},
		openHandoff(fragment) {
			const opening = handoffQueue.then(() => openOneHandoff(fragment));
			handoffQueue = opening.catch(() => {});
			return opening;
		},
		// Deleting the open draft loads whatever is left while the press is still
		// on its row, and the menu moves focus to the next one.
		deleteDraft: (id) => keepingFocus(() => draft.deleteDraft(id)),
		async deleteAllDrafts() {
			// The order is load-bearing: unlinking first stops the backup mirror
			// from writing the freshly emptied workspace over the one file that
			// could undo this press. The file itself stays on the user's disk.
			await deps.backup?.unlink();
			// A reset returns the running session to its defaults too: the stored
			// rows are already gone, and a switch still showing the old choice would
			// be reporting a preference that no longer exists.
			if (await keepingFocus(() => draft.deleteAllDrafts())) {
				grammarCheckEnabled = true;
				musixmatchToolsStored = undefined;
			}
		},
		async backupWorkspace() {
			if (!deps.backup) return;
			try {
				if (deps.backup.state().supported) {
					const chosen = await deps.backup.chooseFile(() => draft.flushAutosave());
					if (chosen) {
						feedback.announce('Workspace backup connected and saved.');
					}
					return;
				}
				await draft.flushAutosave();
				exportText(await deps.backup.serialize(), 'LyricLint backup.json');
				feedback.announce('Workspace backup downloaded.');
			} catch {
				feedback.announce('The workspace backup could not be saved.');
			}
		},
		async allowBackupAccess() {
			if (!deps.backup) return;
			try {
				const granted = await deps.backup.requestPermission(() => draft.flushAutosave());
				feedback.announce(
					granted
						? 'Workspace backup access granted and the latest data was saved.'
						: 'Workspace backup access was not granted.'
				);
			} catch {
				feedback.announce('Workspace backup access could not be requested.');
			}
		},
		async restoreWorkspaceBackup(file) {
			if (!deps.backup) return false;
			try {
				await draft.flushAutosave();
				const count = await deps.backup.restore(file);
				feedback.announce(
					`${count} ${count === 1 ? "'scribe" : "'scribes"} imported. Reloading the workbench.`
				);
				deps.onBackupRestored?.();
				return true;
			} catch (error) {
				feedback.announce(
					error instanceof WorkspaceBackupError
						? error.message
						: 'The workspace backup could not be imported.'
				);
				return false;
			}
		},
		flushAutosave: draft.flushAutosave
	};

	roster.importFromSnapshot(deps.initialSnapshot);
	void controller.refreshDrafts().catch(() => {});
	// The draft the page boots with never travels through `onDraftLoaded`, because that
	// hook fires on a *switch*, so without this a reload came back to a workbench
	// with no audio and no sign there had been any.
	//
	// The sign-in is picked up *after* it, and the order matters: a load returning
	// from Spotify is a load that has already restored this draft's remembered
	// track as pending, and re-attaching it is exactly what the resumed intent
	// does. The other way round, `openFor` would arrive second and detach what the
	// user had just signed in to hear.
	void media
		?.openFor(deps.initialDraft.id)
		.then(() => media?.resumeSignIn())
		.catch((error) => console.error('Could not restore draft media.', error));
	return controller;
}
