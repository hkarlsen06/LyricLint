import type {
	AtomicDocumentEdit,
	Diagnostic,
	DiagnosticFix,
	EditorAnchorRequest,
	EditorCallbacks,
	EditorContext,
	EditorHandle,
	LanguagePack,
	LegendGroupAssignment,
	ParsedDocument,
	PerformerId,
	SourceReference,
	SerializedSelection,
	StyleSlot,
	TextRange,
	VoiceGroup
} from '#lib/core/types.js';
import type { ClipboardMediaSource } from './clipboard-metadata.js';

export type { ClipboardMediaSource };

/**
 * The mark a control in the document carries while it is what opened the
 * diagnostic popover.
 *
 * A card the pointer opened closes when the pointer leaves it, and the count
 * badge at the end of a line is the one such control the keyboard can be
 * standing on at the same time, where a mouse nudged by accident would take
 * the surface out from under the focus. It is named here rather than in either
 * of the two files that need it: the extension that draws the badge pulls
 * CodeMirror in, and the overlay that reads it may not.
 */
export const diagnosticTriggerAttribute = 'data-ll-diagnostic-trigger';

/** The explicit editor control that requested the shell's Linking panel. */
export interface SectionLinkOrigin {
	/** Whether the requested panel may take focus. */
	takesFocus: boolean;
	/** Return to the requesting control if it still exists in the document. */
	returnFocus?: () => boolean;
}

/** Diagnostics are accepted only when their source revision is explicit. */
export interface RevisionedDiagnostics {
	revision: number;
	items: readonly Diagnostic[];
}

/** The `[?]` somebody asked for clues about, and where playing it starts, if anything says. */
export interface UnclearCluesRequest {
	range: TextRange;
	play?: { time: number; label: string };
}

/** One resolved voice group and the lyric range it decorates. */
export interface VoiceGroupRange extends TextRange {
	group: VoiceGroup;
	/** True for a performer name inside a section-header legend: it keeps an
	 * inline tint but never contributes to a lyric-line gutter segment. */
	legend?: boolean;
}

/**
 * Optional derived display data supplied by the shell.
 *
 * The committed foundation's `EditorContext` remains the stable minimum
 * contract. These additions are optional so the editor can integrate before
 * the rule, language, and performer workers are connected.
 */
export interface EditorDisplayContext extends EditorContext {
	parsed?: ParsedDocument;
	diagnostics?: RevisionedDiagnostics;
	voiceGroups?: readonly VoiceGroupRange[];
	languagePack?: LanguagePack;
	reducedMotion?: boolean;
	sources?: readonly SourceReference[];
}

interface PerformerAssignmentChoice {
	range: TextRange;
	performerIds: PerformerId[];
	/** Who sings the section's unstyled lyrics, when the picker asked for them. */
	sectionPerformerIds?: readonly PerformerId[];
}

interface PerformerLegendAssignmentChoice {
	sectionFrom: number;
	assignments: LegendGroupAssignment[];
	/** Style slots whose wrappers the assignment removes from the section body. */
	unwrapSlots?: readonly StyleSlot[];
}

/**
 * A selection assigned to an unknown voice: styled, never named in the legend.
 * `styleSlot` reuses an existing unaccounted slot; omitted, the transform
 * allocates a fresh one.
 */
interface UnknownVoiceChoice {
	range: TextRange;
	styleSlot?: StyleSlot;
}

export interface SectionHeaderChoice {
	range: TextRange;
	headerName: string;
	ordinal?: number;
	numberedHeaderTerms?: readonly string[];
}

/**
 * One reading of the transport, taken at the moment of a sync tap.
 *
 * `time` is the source's own playhead (`liveTime()`, not the mirrored
 * readout), and `playing` includes a press still starting, because a queued
 * start is the user's stated intent and a tap made against it is a tap they
 * meant.
 */
interface MediaPlaybackReading {
	time: number;
	rate: number;
	playing: boolean;
}

/**
 * Optional overlay hooks missing from the frozen foundation callbacks.
 *
 * Returning an edit lets the editor dispatch the domain-produced transform as
 * one transaction. Returning nothing leaves source text unchanged.
 */
interface EditorOverlayCallbacks {
	createPerformerEdit?(
		choice: PerformerAssignmentChoice
	): AtomicDocumentEdit | undefined | Promise<AtomicDocumentEdit | undefined>;
	createPerformerLegendEdit?(
		choice: PerformerLegendAssignmentChoice
	): AtomicDocumentEdit | undefined | Promise<AtomicDocumentEdit | undefined>;
	createUnknownVoiceEdit?(
		choice: UnknownVoiceChoice
	): AtomicDocumentEdit | undefined | Promise<AtomicDocumentEdit | undefined>;
	createSectionHeaderEdit?(
		choice: SectionHeaderChoice
	): AtomicDocumentEdit | undefined | Promise<AtomicDocumentEdit | undefined>;
	onApplyDiagnosticFix?(diagnostic: Diagnostic, fix: DiagnosticFix): void;
	/**
	 * How many findings one fix would settle across the document, counting the
	 * one it came from.
	 *
	 * The editor does not answer this itself. The batch has to be exactly the
	 * one the linter panel would apply (same diagnostics, same arbitration),
	 * and only the shell knows which diagnostics are visible, so a popover that
	 * counted its own would offer a different number for the same fix.
	 */
	countDiagnosticFixBatch?(diagnostic: Diagnostic, fix: DiagnosticFix): number;
	/**
	 * That batch as the one edit it would dispatch, so the popover's `Fix all N`
	 * can draw every place it changes before it is pressed.
	 */
	diagnosticFixBatchEdit?(
		diagnostic: Diagnostic,
		fix: DiagnosticFix
	): AtomicDocumentEdit | undefined;
	onApplyDiagnosticFixBatch?(diagnostic: Diagnostic, fix: DiagnosticFix): void;
	onIgnoreDiagnostic?(diagnostic: Diagnostic): void;
	/** Select a language offered directly by a language diagnostic. */
	onSetLanguage?(language: string): void;
	onConversionReviewRequest?(diagnostic: Diagnostic): void;
	/** Add a performer to the draft roster from the floating assignment card. */
	onAddPerformer?(displayName: string): void;
	/**
	 * A performer's name was edited in one section header and mirrored into any
	 * others that name them. The shell follows this in the roster; the document
	 * edit itself is already applied and owns undo. `displayName` is the old name
	 * again when the rename was taken back, or when the typed name turned out to
	 * be another performer's and only that header changed hands. `previousName`
	 * is the spelling to keep as an alias, and is empty for a name still being
	 * typed for the first time.
	 */
	onPerformerRenamed?(rename: {
		performerId: PerformerId;
		previousName: string;
		displayName: string;
	}): void;
	/** A deliberate pointer press; true means Review handled it instead of a popover. */
	onDiagnosticReviewRequest?(diagnostic: Diagnostic, range?: TextRange): boolean;
	onDiagnosticActivateIntent?(diagnostic: Diagnostic, intent: 'navigate' | 'fix'): void;
	/**
	 * Carry out a retained-detail decision made in an editor overlay, such as a
	 * stanza's section tag. False means the shell refused and has said why.
	 */
	onConversionAction?(action: import('#lib/conversion/index.js').ConversionAction): boolean;
	/** Open the retained details of a stable section identity, including empty sections. */
	onSectionDetailRequest?(sectionId: string): void;
	/** Apply the same touched performer identities as this history event before publishing its snapshot. */
	onPerformerRecordsChanged?(delta: import('#lib/core/types.js').PerformerRecordDelta): void;
	/** First unused roster position, including positions reserved by a pending Undo. */
	getNextPerformerOrder?(): number;
	/**
	 * An audio file was dropped on the document.
	 *
	 * The editor recognizes the drag and nothing more: it does not know what a
	 * draft's audio is, whether one is already attached, or where the bytes are
	 * kept. Returning false, or leaving the hook off, means the drop was not
	 * taken, and CodeMirror's own drop handling runs as if nothing here existed.
	 * That fallback is the whole safety net for the drops that were already
	 * working, so nothing on this path may claim an event it did not handle.
	 */
	onAudioFileDropped?(file: File): boolean;
	/**
	 * An `.lrc` file was dropped on the document, with the song beside it when
	 * both were dragged together. The editor only recognizes the name; reading
	 * it, and whether it may fill this document, is the shell's. The answer
	 * means what `onAudioFileDropped`'s does.
	 */
	onTimedLyricsFileDropped?(file: File, audio?: File): boolean;
	/**
	 * Where the audio is now, for the line about to be anchored.
	 *
	 * Read from a deliberate stamp (`Ctrl-Alt-M`, the timestamp column's control,
	 * or a tap in sync mode), so it must never throw. `undefined` means nothing is
	 * attached, and no anchor is recorded.
	 */
	onRequestMediaTime?(): number | undefined;
	/**
	 * How the tape is running right now, for a tap in sync mode.
	 *
	 * A tap needs two facts the plain time cannot carry. Whether the tape is
	 * playing at all: `liveTime()` goes on reporting wherever a paused tape is
	 * parked, so a tap spent there would stamp the pause's own moment onto the
	 * next line, wrong by the length of the pause with nothing on screen saying
	 * so. And the playback rate, because the tap offset is a wall-clock fact
	 * about a hand and the track only advances `rate` seconds per second under
	 * it. `undefined` means nothing is attached, exactly as `onRequestMediaTime`
	 * answers; a shell that wires only that hook is read as playing at 1×, which
	 * is the behaviour taps always had.
	 */
	onRequestMediaPlayback?(): MediaPlaybackReading | undefined;
	/**
	 * The remote source the attached audio came from, for a copy to carry.
	 *
	 * Read only while a copy is being claimed for its metadata, and answered only
	 * for a source that is an id: YouTube, Spotify, Apple Music. A local file is
	 * a handle only this browser can redeem, so a shell answers `undefined` for
	 * one exactly as it does for no audio at all.
	 */
	onRequestMediaSource?(): ClipboardMediaSource | undefined;
	/**
	 * A pasted fragment arrived carrying the source it was transcribed from.
	 *
	 * The shell decides what that is worth: a draft that already has audio
	 * (attached or pending) keeps it, because an attachment is deliberate work
	 * and a paste must not overwrite it. Nothing here may contact anyone on its
	 * own; a source adopted from a paste waits on a press exactly as a restored
	 * record does.
	 */
	onMediaSourcePasted?(source: ClipboardMediaSource): void;
	/** Merge validated copied identities before the pasted model's snapshot is published. */
	onPerformersPasted?(performers: readonly import('#lib/core/types.js').PerformerRecord[]): void;
	/** An exact paste into a Musixmatch draft carried recognized Genius headers, and landed in this range. */
	onGeniusFormattingPasted?(range: TextRange): void;
	/** Text laid out as an LRC file was pasted exactly, into this range. */
	onTimedLyricsPasted?(range: TextRange): void;
	/**
	 * Play from a line's anchored moment.
	 *
	 * Called from a press on a timestamp and from the jump command, and from
	 * nothing else. Moving the caret past an anchored line must never reach this:
	 * an editor whose audio jumps because the arrow key moved is an editor nobody
	 * can type in.
	 */
	onSeekMedia?(time: number): void;
	/**
	 * A line anchor was written, corrected, or cleared without the text changing.
	 *
	 * A sync tap writes an anchor and moves the caret, and `Ctrl-Alt-M` and the
	 * timestamp column's own control move nothing, so `onSnapshot` never hears
	 * about any of them. A shell that saved only on a document change would lose
	 * every anchor that was not a side effect of typing, which is all of them.
	 */
	onLineAnchorsChanged?(): void;
	/**
	 * Sync mode turned on or off.
	 *
	 * The editor owns the mode, so this reports rather than asks, and it fires
	 * for every cause, including the ones the shell did not start: `Escape`, and
	 * running out of lines to time. The shell answers it by starting or stopping
	 * playback, so those two never disagree about whether a run is under way.
	 *
	 * `startAt` is where the audio has to be for the run to line up with the
	 * caret: 0 for a fresh pass, the resumed line's own time when a half-timed
	 * song picks up where it was left, and **absent when the tape must be left
	 * where the user parked it**. A selection-scoped run with no timed line
	 * above the selection has no moment of its own to name, and seeking anywhere
	 * would destroy the one position somebody deliberately chose. The editor
	 * decides it, because the anchors are the editor's.
	 *
	 * `scoped` says the run covers a selection rather than the song. The strip
	 * reads it to withhold the skip control: the skip is a jump measured against
	 * the whole document, and offered inside a scope it would be a press that
	 * refuses, the failure `availableRates` exists to prevent.
	 */
	onLyricSyncChange?(active: boolean, startAt?: number, scoped?: boolean, reason?: 'profile'): void;
	/**
	 * A run that was stopped early left a question, or the question was settled.
	 *
	 * A run over lines that are already timed overwrites them from its first
	 * tap. Stopped before its last line, it leaves the times it started from
	 * held in the editor and reports here how many lines it changed, so the
	 * shell can ask which to keep in the player's own slot. `undefined` says
	 * there is nothing to ask: it was answered (`answerLyricSyncRetime`),
	 * another run began, the lyric format changed, or undo took every new time
	 * back. The editor announces the question once itself; the shell draws it.
	 */
	onLyricSyncRetimeChange?(retime: { changed: number } | undefined): void;
	/**
	 * A linked fill's notice appeared, changed, or went (`undefined`).
	 *
	 * Walking into a linked section whose earlier copy is already timed writes
	 * the rest of the section from that copy's intervals and moves the tape
	 * past it. That dates lines nobody tapped, so the shell says so in the
	 * player's own row, with a control that refuses it
	 * (`timeLyricSyncByHand`), for as long as the caret is in that section.
	 * `section` and `from` are the two sections as the Linking panel names
	 * them, `lines` is how many lines still carry a copied time, and `syncing`
	 * is false once the fill has finished the run it was made in. The editor
	 * announces the fill once itself; the shell draws it.
	 */
	onLyricSyncFillChange?(
		fill: { section: string; from: string; lines: number; syncing: boolean } | undefined
	): void;
	/**
	 * A run refused something, or ended without being asked to, and the user
	 * has to be able to see why.
	 *
	 * These are refusals and exits that change nothing else on screen: a tap
	 * made while the tape is paused is refused rather than spent, a character
	 * typed (or a paste, a cut, a delete key) into the lyric during a run is
	 * refused rather than written, and a change made to the text from outside
	 * the lyric ends the run. The sentence saying why is the whole of the
	 * feedback for the press. Every other thing a run does is announced and
	 * drawn (the caret, the rail, the times, the linked fill's own notice) and
	 * needs no toast.
	 *
	 * The editor announces the same sentence itself, so a shell that leaves this
	 * hook off loses the toast and not the message. The shell draws it and does
	 * **not** announce again: two live-region writes for one event is the message
	 * read twice.
	 */
	onLyricSyncNotice?(message: string): void;
	/**
	 * A badge or a cluster item was pressed, or the keyboard reached a badge, and
	 * the editor opened that diagnostic's popover in place.
	 *
	 * Deliberately not `onDiagnosticActivate`: the shell may open the matching
	 * card, but nothing here may move the caret or scroll the document. A resting
	 * pointer never arrives here; it has `onDiagnosticHover`.
	 */
	onDiagnosticHighlight?(diagnostic: Diagnostic): void;
	/**
	 * The pointer came to rest on an underline or a badge. The editor shows the
	 * popover and tells nobody: a hover owns its popover and nothing else.
	 * Absent, a rest falls back to `onDiagnosticActivate`.
	 */
	onDiagnosticHover?(diagnostic: Diagnostic, range?: TextRange): void;
	onDiagnosticDismiss?(): boolean;
	/**
	 * Explicitly open the shell's Linking panel for a resolved section header.
	 * The editor owns link mutations; the shell owns their review and controls.
	 * Forwarded through createCallbackProxy and EditorPane.
	 */
	onSectionLinkRequest?(request: EditorAnchorRequest, origin?: SectionLinkOrigin): void;
	/**
	 * A link was made, changed, or dropped without the text necessarily changing.
	 *
	 * Unlinking moves nothing, so `onSnapshot` never hears about it, and a shell
	 * that saved only on a document change would keep writing a link the user
	 * had just taken off. The same trap `onLineAnchorsChanged` exists for.
	 */
	onSectionLinksChanged?(): void;
	/**
	 * `[?]` was asked for at the caret, by the action bar, or by its shortcut.
	 *
	 * The shell owns the edit rather than the editor writing three characters
	 * itself: the insertion is an `AtomicDocumentEdit` against the session's own
	 * revision, which is the bookkeeping every fix already goes through. An
	 * editor that dispatched it directly would hand the user an edit the session
	 * never saw.
	 *
	 * `false` when no shell is listening, so the key falls through instead of
	 * being swallowed, which is why its binding carries no `preventDefault`.
	 */
	onUnknownMarkerRequest?(): boolean;
	/** Clues were asked for about one `[?]`. The pane answers this itself, with a card. */
	onUnclearCluesRequest?(request: UnclearCluesRequest): boolean;
	/**
	 * Find and replace opened or closed.
	 *
	 * The shell needs telling rather than asking, because three things open this
	 * panel and only one of them is the shell's own control: `Mod-F` is bound to
	 * the window, and `Escape` and the panel's own `✕` close it. A tray glyph that
	 * only knew about its own presses would go on burning accent over a closed
	 * panel the first time either of the other two was used.
	 */
	onSearchOpenChange?(open: boolean): void;
}

export type LyricEditorCallbacks = EditorCallbacks & EditorOverlayCallbacks;

export interface EditorPaneProps {
	initialConversion?: import('#lib/persistence/conversion.js').ConversionEnvelope;
	initialConversionRecovery?: import('#lib/persistence/conversion.js').ConversionRecovery;
	initialText: string;
	initialSelection?: SerializedSelection;
	/** Revision of the snapshot used to mount or remount this editor instance. */
	initialRevision?: number;
	context: EditorDisplayContext;
	callbacks: LyricEditorCallbacks;
	handle?: EditorHandle;
	onready?: (handle: EditorHandle) => void;
	/** Startup import or construction failed; the parent can replace its loading surface. */
	onerror?: (error: Error) => void;
	ondestroyed?: () => void;
	/** See `CreateLyricEditorOptions.sectionGhosts`. Defaults to on. */
	sectionGhosts?: boolean;
	/** See `CreateLyricEditorOptions.autoHeight`. Defaults to off. */
	autoHeight?: boolean;
	/** See `CreateLyricEditorOptions.windowFind`. Defaults to on. */
	windowFind?: boolean;
	/** Offer the clues card on a `[?]`. Defaults to off: a figure in an article has no use for it. */
	unclearClues?: boolean;
	/** The shell displays deliberate diagnostic presses in its Review surface. */
	diagnosticsInPanel?: boolean;
}

export interface ScreenRect {
	left: number;
	top: number;
	right: number;
	bottom: number;
	width: number;
	height: number;
}

export interface SelectionAnchor {
	range: TextRange;
	rect: ScreenRect;
	prefer: 'above' | 'below';
	/**
	 * Whether this selection is one the performer picker may open itself over,
	 * which takes a pointer gesture that asked for nothing else (`select.pointer`)
	 * and a range the assignment could actually be written to (`canAssignVoiceGroup`).
	 * In the touch task layout, selection leaves native handles and edit menus alone;
	 * Assign voices is explicit. One flag because the overlay layer only needs the verdict.
	 *
	 * The geometry beside it is reported for every settled selection either way:
	 * it is the anchor cache every overlay positions against, including the ones
	 * that were never opened from a selection.
	 */
	offersAssignment: boolean;
	/** The whole header named by the selection. This metadata never opens Linking. */
	linkHeader?: TextRange;
}
