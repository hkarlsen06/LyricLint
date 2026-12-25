import { nativeEditorFocus } from './extensions/native-focus.js';
// Rules: docs/subsystems/editor.md. Read it before changing this file, and update it with any behavior change.
import { redo as redoCommand, history, undo as undoCommand, undoDepth } from '@codemirror/commands';
import { searchKeymap } from '@codemirror/search';
import {
	EditorSelection,
	EditorState,
	StateEffect,
	StateField,
	Transaction
} from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import {
	dropCursor,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	keymap,
	lineNumbers
} from '@codemirror/view';
import { canonicalLineBreaks } from '#lib/core/line-numbers.js';
import { parseDocument } from '#lib/core/parser.js';
import type {
	EditorHandle,
	EditorSnapshot,
	SerializedSelection,
	TextEdit,
	TextRange
} from '#lib/core/types.js';
import type { EditorDisplayContext, LyricEditorCallbacks, SelectionAnchor } from './contracts.js';
import {
	clearStaleDisplayEffect,
	editorCallbacksField,
	editorComposingField,
	editorContextField,
	editorRevisionField,
	isCompositionChange,
	setEditorCallbacksEffect,
	setEditorContextEffect
} from './extensions/editor-state.js';
import {
	documentPlaceholderField,
	documentPlaceholderTheme,
	placeholderGuidance
} from './extensions/document-placeholder.js';
import { fixPreviewField, fixPreviewTheme, setFixPreviewEffect } from './extensions/fix-preview.js';
import {
	headerRenameFilter,
	headerRenameNotifier,
	headerRenameReceiptField,
	headerRenameSessionField
} from './extensions/header-rename.js';
import {
	headerRenameReceiptDecorations,
	headerRenameReceiptTheme
} from './extensions/header-rename-receipt.js';
import { trayClearance } from './extensions/tray-clearance.js';
import { legendCleanupFilter } from './extensions/legend-cleanup.js';
import {
	anchorLineEffect,
	clearAllLineAnchorsEffect,
	clearLineAnchorEffect,
	isStampableLine,
	anchorHintsOnLineNumbers,
	anchorSeekOnLineNumber,
	lineAnchors,
	lineAnchorTheme,
	lineAnchorsFor,
	setFollowPlayheadEffect,
	setLineAnchorsEffect,
	setPlayheadEffect,
	setPlayingEffect
} from './extensions/line-anchors.js';
import {
	answerLyricSyncRetime,
	lyricSync,
	lyricSyncRetime,
	lyricSyncSkip,
	lyricSyncTap,
	lyricSyncTheme,
	lyricSyncTimeByHand,
	setLyricSync,
	syncMoveTo
} from './extensions/lyric-sync.js';
import type { LyricSyncFill } from './extensions/lyric-sync.js';
import { invisibleMarks, invisibleMarksTheme } from './extensions/invisible-marks.js';
import {
	markupDimField,
	markupDimTheme,
	setMarkupDocumentEffect
} from './extensions/markup-dim.js';
import {
	diagnosticRangeHoverHandler,
	lintDecorationField,
	lintDecorationTheme,
	setDiagnosticsEffect
} from './extensions/lint-decorations.js';
import {
	performerDecorationField,
	performerCaretAnnouncementPlugin,
	performerDecorationTheme,
	performerGutter,
	performerGroupsField,
	setVoiceGroupsEffect
} from './extensions/performer-decorations.js';
import {
	sectionGhostField,
	sectionGhostTheme,
	setHeaderlessSectionsEffect
} from './extensions/section-ghosts.js';
import {
	applyOnlyHereAnnotation,
	canTypeOnlyHere,
	expandLinkedPerformerEdit,
	inLinkedSection,
	linkedPerformerAnnotation,
	linkedPerformerReach,
	localPerformerAnnotation,
	localPerformerEdit,
	isTypeOnlyHere,
	linkDifferencesFor,
	linkConnectionsFor,
	linkHolesField,
	linkSections as linkSectionsCommand,
	sectionLinkDecorations,
	sectionLinkField,
	sectionPassageField,
	sectionLinkCompositionField,
	sectionLinkHistory,
	sectionLinkMirror,
	sectionLinkTheme,
	sectionLinksFor,
	setSectionLinksEffect,
	typeOnlyHere,
	typeOnlyHereField,
	typeOnlyHereNotifier
} from './extensions/section-links.js';
import { clearLinkedMark, linkedEdits, settleLinkedEdits } from './extensions/linked-edit.js';
import { conversionLinkMarks } from './extensions/conversion-linked.js';
import { caretLayer } from './extensions/caret-layer.js';
import {
	clipboardMetadata,
	applyClipboardReview,
	dismissClipboardReview,
	prepareInterpretation,
	readGeniusFormatting,
	seatTimedLyrics
} from './extensions/clipboard-metadata.js';
import { selectionAnchorPlugin } from './extensions/selection-anchor.js';
import {
	closeFind,
	findKeymap,
	findOpen,
	openFind as openFindBar,
	searchReplace
} from './extensions/search-replace.js';
import { createUpdateListener, snapshotFromState } from './extensions/update-bridge.js';
import {
	assignPerformers,
	lyricLintKeymap,
	navigateDiagnostic,
	openAvailableFix,
	requestSectionHeader,
	requestSectionLink
} from './keymap.js';
import { dispatchAtomicEdit } from './transaction-adapter.js';
import { capsLockChords } from './caps-lock-chords.js';
import { isLyricsReturnKey } from './lyrics-return-key.js';
import { lyricSyncActive } from './extensions/lyric-sync.js';
import {
	setUnclearMarksEffect,
	unclearMarks,
	unclearMarksFor
} from './extensions/unclear-marks.js';
import {
	conversionScopeField,
	conversionSectionLocal,
	toggleConversionSectionLocal
} from './extensions/conversion-scope.js';
import { conversionSectionBoundaries } from './extensions/conversion-sections.js';
import {
	conversionState,
	dispatchConversionTransactions,
	conversionForState,
	switchEditorProfile,
	profileForState,
	dispatchConversionAction,
	dispatchPerformerRecords
} from './extensions/conversion-state.js';

export interface CreateLyricEditorOptions {
	initialConversion?: import('#lib/persistence/conversion.js').ConversionEnvelope;
	initialConversionRecovery?: import('#lib/persistence/conversion.js').ConversionRecovery;
	initialText: string;
	initialSelection?: SerializedSelection;
	initialRevision?: number;
	context: EditorDisplayContext;
	callbacks: LyricEditorCallbacks;
	onSelectionAnchor?: (anchor: SelectionAnchor | undefined) => void;
	keymapOverrides?: Parameters<typeof lyricLintKeymap>[1];
	selectionSettleDelay?: number;
	/**
	 * Whether a headerless section offers its `+ Add section header` row. On by
	 * default for standalone editors. The workbench uses its persistent Section
	 * action instead.
	 * The fixed-height landing demo also omits these rows.
	 */
	sectionGhosts?: boolean;
	/**
	 * Whether the pane is as tall as its document and grows as the document does.
	 * Off by default: the workbench's editor fills the column it was given and
	 * scrolls inside it. See `autoHeightTheme`.
	 */
	autoHeight?: boolean;
	/**
	 * Whether `Mod-F` anywhere in the window opens this editor's find bar. On by
	 * default, and the workbench wants it that way: there the editor is what the
	 * window is for, so the browser's own find is the wrong answer to that press
	 * wherever it is made. The tray's magnifier and `Escape` are the visible ways
	 * back.
	 *
	 * It is off in the landing page's demo, where the pane is one figure inside an
	 * article. A window-level listener there takes find-in-page away from the whole
	 * marketing page for a four-line verse, which is the reader's own way around a
	 * document nobody is editing.
	 *
	 * `Mod-.` rides the same gate: it too is a window-level reach into this
	 * editor (the diagnostic row that teaches it lives in the panel, where the
	 * caret is not), and it too belongs to the workbench and not to a figure in
	 * an article: a marketing page popping a diagnostic card for a stray press
	 * is the same wrong answer with a different key.
	 *
	 * So do undo and redo, which answer from outside the lyrics wherever nothing
	 * is being typed into (`windowHistory`), and the key that returns the
	 * keyboard to the lyrics (`returnToLyrics`).
	 */
	windowFind?: boolean;
}

/**
 * Whether this element is a field with a text history of its own. The inputs
 * that draw no text (a checkbox, a slider, a button) have nothing to undo.
 */
function isTextField(target: Element): boolean {
	if (target instanceof HTMLTextAreaElement) return true;
	return (
		target instanceof HTMLInputElement &&
		!['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'].includes(
			target.type
		)
	);
}

function sameReferences<Value>(
	left: readonly Value[] | undefined,
	right: readonly Value[] | undefined
): boolean {
	return (
		left === right ||
		(left?.length === right?.length &&
			left?.every((value, index) => value === right?.[index]) === true)
	);
}

export interface LyricEditorInstance {
	view: EditorView;
	handle: EditorHandle;
	updateContext(context: EditorDisplayContext): void;
	updateCallbacks(callbacks: LyricEditorCallbacks): void;
	destroy(): void;
}

function initialSelection(
	selection: SerializedSelection | undefined,
	documentLength: number
): EditorSelection {
	if (
		!selection ||
		!Number.isSafeInteger(selection.anchor) ||
		!Number.isSafeInteger(selection.head) ||
		selection.anchor < 0 ||
		selection.head < 0 ||
		selection.anchor > documentLength ||
		selection.head > documentLength
	) {
		return EditorSelection.single(0);
	}
	return EditorSelection.single(selection.anchor, selection.head);
}

function assertRange(range: TextRange, documentLength: number): void {
	if (
		!Number.isSafeInteger(range.from) ||
		!Number.isSafeInteger(range.to) ||
		range.from < 0 ||
		range.from > range.to ||
		range.to > documentLength
	) {
		throw new RangeError('Editor range is outside the current document.');
	}
}

/*
 * Every value here resolves through a design token, with no literal fallback.
 * A fallback looks like insurance but behaves like a second palette: the ones
 * this file used to carry were left over from an abandoned warm scheme (a hue-48
 * orange caret, hue-78 surfaces), so any token rename would have silently
 * repainted the editor in colors nobody had chosen. If a token is missing the
 * right outcome is a visible break, not a plausible wrong answer.
 *
 * The type in particular has to come from the tokens: hardcoding a monospace
 * stack here is what put the lyric text (the one surface the user reads for
 * hours) in a different typeface from every other mono glyph in the app.
 */
const editorTheme = EditorView.theme({
	'&': {
		height: '100%',
		minHeight: '12rem',
		background: 'var(--color-surface)',
		// The reading tone, not the label tone: identical in light, a step down
		// from `--color-text` in dark, where a document of 97%-lightness glyphs
		// halates. tokens.css carries the arithmetic.
		color: 'var(--color-text-reading)',
		// The words' face, not the markup's: lyric text is prose, so it reads in
		// `--font-lyrics`, and the markup spans keep `--font-mono` through the
		// same decoration that dims them (markup-dim.ts). The gutters state
		// `--font-mono` for themselves below: a timestamp column is tabular.
		fontFamily: 'var(--font-lyrics)',
		fontSize: 'var(--font-size-editor)',
		// Inherited by everything in the editor, and a deliberate no-op on all of
		// it except the lyric face itself: tokens.css explains the arithmetic.
		fontSizeAdjust: 'var(--font-lyrics-size-adjust)'
	},
	// No focus ring around the editor: the caret and the active-line wash already
	// show where focus is, and a full-height outline dominates the workspace.
	'&.cm-focused': {
		outline: 'none'
	},
	// The one time this editor draws a ring around itself. The focus ring was
	// dropped because a full-height outline dominates the workspace, which is
	// the property wanted here and nowhere else: what will take the file is the
	// whole document, not a well inside it, and a drag lasts a second. So the
	// affordance is the surface's own edge answering, rather than a tinted sheet
	// over the lyrics or a "Drop here" box drawn on top of them. It is the ring
	// width the system already uses to say "this is what your next act lands on",
	// inset so the scroll host cannot clip it.
	//
	// `&.cm-editor` and not the bare `&`, because `&.cm-focused` above is the
	// same specificity and would otherwise decide this by source order.
	'&.cm-editor.ll-audio-drop': {
		outline: 'var(--focus-ring-width) solid var(--color-accent)',
		outlineOffset: 'calc(-1 * var(--focus-ring-width))'
	},
	'.cm-scroller': {
		fontFamily: 'inherit',
		lineHeight: 'var(--line-height-editor)',
		overflow: 'auto'
	},
	'.cm-content': {
		padding: 'var(--space-6) var(--space-4) var(--editor-scroll-padding) var(--space-2)',
		// The visible caret is the drawn layer (extensions/caret-layer.ts): the
		// native one paints under any child with a background, and this editor's
		// lines are covered in deliberate fills: on a performer-tinted line it
		// typed into the right place and could not be seen. Transparent rather
		// than removed, so there are not two carets where the fills are absent.
		// Touch devices restore the native caret below: iOS also uses its color
		// for the selection handles.
		caretColor: 'transparent'
	},
	'@media (pointer: coarse)': {
		'.cm-content': { caretColor: 'var(--color-accent)' }
	},
	'.cm-line': {
		padding: '0 var(--space-1)',
		// The reading measure. The cap is carried by padding, not by a max-width
		// on `.cm-content` or the line: percentage padding resolves against the
		// content box, so the line's border box still spans the full pane, which
		// keeps the active-line wash (an inset shadow on that box, above) painting
		// edge to edge and keeps clicks anywhere on a row landing in the line,
		// while the text itself wraps at the measure. --measure-editor is the same
		// token the mock editor's textarea caps at in MockEditorPane.svelte; `ch`
		// resolves against this element's own font (`--font-lyrics` on both
		// surfaces now), so both cap at the same character count. The max() keeps the original --space-1 padding
		// as the floor when the pane is narrower than the measure, and the logical
		// property puts the slack on the away-from-text side in RTL documents too.
		paddingInlineEnd: 'max(var(--space-1), calc(100% - var(--measure-editor)))'
	},
	'.cm-gutters': {
		border: 'none',
		background: 'transparent',
		color: 'var(--color-text-muted)',
		fontFamily: 'var(--font-mono)',
		fontSize: 'var(--font-size-2xs)'
	},
	'.cm-lineNumbers .cm-gutterElement': {
		minWidth: 'var(--space-7)',
		padding: 'var(--space-0-5) var(--space-3) 0 var(--space-2)'
	},
	// A rounded neutral wash locates the caret without competing with voice colors.
	'.cm-activeLine': {
		backgroundColor: 'transparent',
		borderRadius: 'var(--radius-sm)',
		boxShadow: 'inset 0 0 0 62.5rem var(--color-fill-subtle)'
	},
	// Except on the empty document. A wash marks the row you are on *among
	// others*, and an empty document has no others for it to pick out: here it
	// would only draw a band across the ghost's first row, cutting the four rows
	// of one placeholder into a lit one and three unlit ones.
	'.cm-activeLine:has(.ll-placeholder)': {
		boxShadow: 'none'
	},
	// The caret's line number is the editor's one current-state mark, so it
	// takes the accent, as the open tool and the open finding do. Its weight
	// carries it for anyone who cannot see the hue.
	'.cm-activeLineGutter': {
		backgroundColor: 'transparent',
		color: 'var(--color-accent)',
		fontWeight: 'var(--font-weight-semibold)'
	},
	// The selection is the browser's own, not CodeMirror's drawn one (see
	// `drawSelection` in the extension list): a native highlight is painted over
	// the line's backgrounds and under its glyphs, so it stays visible on
	// secondary performer tints and fix previews. The drawn selection sits in a layer
	// behind every background and vanished under them.
	'.cm-content ::selection, .cm-line::selection': {
		backgroundColor: 'var(--color-text-selection)'
	},
	'.cm-dropCursor': {
		borderLeftColor: 'var(--color-accent)'
	}
});

/*
 * A pane that is as tall as its document instead of a window onto it. Mounted
 * after `editorTheme` so these three win on equal specificity, and only when a
 * caller asks (`autoHeight`).
 *
 * The workbench is the other kind and has to be: its editor is one half of a
 * two-column window, so it fills the column it was given and the document
 * scrolls inside it. The landing page's demo has no column to fill. It sits in
 * an article, at whatever height the verse needs, and typing a fifth line should
 * lengthen it rather than start a scroller inside a box in the middle of a page
 * the reader is already scrolling.
 *
 * The bottom padding comes down with the height, and for the same reason. Forty
 * eight pixels under the last line is room to scroll it clear of the bottom
 * edge; with nothing scrolling it is just the largest empty space on the page.
 * Twenty four matches the space over the first line, so the verse sits in its
 * box rather than at the top of one.
 */
const autoHeightTheme = EditorView.theme({
	// `&.cm-editor` and not the bare `&` that `editorTheme` uses, because a theme
	// mounted later does not reliably come out later in the sheet (CodeMirror's
	// StyleModule decides that), and at equal specificity the loser is whichever
	// one lost the coin toss. Naming the class as well outranks it outright.
	'&.cm-editor': {
		height: 'auto',
		minHeight: '0'
	},
	'&.cm-editor .cm-content': {
		paddingTop: 'var(--space-5)',
		paddingBottom: 'var(--space-5)'
	}
});

interface PreparedInitialDocument {
	text: string;
}

/**
 * Canonicalize line endings to LF exactly once at load.
 *
 * CodeMirror counts every line break as a single document position, so a
 * multi-code-unit separator in snapshot text would desynchronize every parser,
 * diagnostic, and decoration offset from editor positions. The canonical
 * working document therefore always uses `\n`; the untouched original bytes
 * are preserved separately on the draft record (`originalText`).
 */
export function prepareInitialDocument(text: string): PreparedInitialDocument {
	return { text: canonicalLineBreaks(text) };
}

function prepareInitialSelection(
	selection: SerializedSelection | undefined,
	sourceText: string,
	prepared: PreparedInitialDocument
): SerializedSelection | undefined {
	if (!selection || prepared.text === sourceText) {
		return selection;
	}
	if (
		selection.anchor < 0 ||
		selection.head < 0 ||
		selection.anchor > sourceText.length ||
		selection.head > sourceText.length
	) {
		return selection;
	}
	const normalizeOffset = (offset: number) =>
		canonicalLineBreaks(sourceText.slice(0, offset)).length;
	return {
		anchor: normalizeOffset(selection.anchor),
		head: normalizeOffset(selection.head)
	};
}

/*
 * Dropping the song onto the lyrics it belongs to is what an expert reaches for
 * instead of hunting for a control in a panel. The editor therefore learns one
 * thing about audio (what a drag carrying it looks like) and hands the file
 * straight out through `onAudioFileDropped`.
 *
 * Everything here is written so the drops that already worked keep working. A
 * selection dragged inside the document, a `.txt` read in at the caret, a URL:
 * CodeMirror handles all three, and it only gets to if this never claims an
 * event it is not handling. `preventDefault` on `dragover` is the trap: called
 * unconditionally it makes the editor the drop target for everything, so it is
 * called only once the drag has been recognized as audio.
 */
const audioFileExtensions = ['.mp3', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.opus', '.webm'];

function namedAsAudio(name: string): boolean {
	const lowered = name.toLowerCase();
	return audioFileExtensions.some((extension) => lowered.endsWith(extension));
}

function isAudioFile(file: File): boolean {
	// The extension is a fallback, not decoration: browsers report an empty type
	// for `.flac` and `.opus` often enough that a type-only test would refuse two
	// of the formats a transcriber is most likely to be handed.
	return file.type.startsWith('audio/') || namedAsAudio(file.name);
}

/**
 * Whether a drag still in flight is carrying audio.
 *
 * Mid-drag the browser withholds the bytes and the names (`items` reports
 * `kind` and `type` and nothing else), so this is the type test with the empty
 * type allowed through, and it is deliberately the optimistic half of the pair.
 * The affordance may light for a file whose type the browser would not name;
 * the drop, which can read the name, is where that is settled, and a drop this
 * declined falls through to CodeMirror exactly as an unrecognized one does.
 */
function dragCarriesAudio(transfer: DataTransfer | null): boolean {
	if (!transfer) return false;
	const items = transfer.items;
	if (items && items.length > 0) {
		for (let index = 0; index < items.length; index += 1) {
			const item = items[index];
			// `kind === 'string'` is a selection being dragged within the document
			// or text arriving from another window, and neither is ours.
			if (item.kind === 'file' && (item.type === '' || item.type.startsWith('audio/'))) {
				return true;
			}
		}
		return false;
	}
	// No items at all: an older browser, or a test dispatching a bare event. The
	// file list is usually empty until the drop, but when it is populated it is
	// better evidence than nothing.
	return [...transfer.files].some(isAudioFile);
}

const setAudioDropEffect = StateEffect.define<boolean>();

/** Whether audio is hovering over the document at this moment. */
const audioDropField = StateField.define<boolean>({
	create: () => false,
	update(active, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setAudioDropEffect)) active = effect.value;
		}
		return active;
	}
});

/** Dispatch only on a change: `dragover` fires continuously while the pointer moves. */
function setAudioDrop(view: EditorView, active: boolean): void {
	if (view.state.field(audioDropField) === active) return;
	view.dispatch({
		effects: setAudioDropEffect.of(active),
		annotations: Transaction.addToHistory.of(false)
	});
}

function audioFileDrop(callbacks: LyricEditorCallbacks): Extension {
	return [
		audioDropField,
		EditorView.editorAttributes.compute([audioDropField], (state): Record<string, string> =>
			state.field(audioDropField) ? { class: 'll-audio-drop' } : {}
		),
		EditorView.domEventHandlers({
			dragover(event, view) {
				if (!dragCarriesAudio(event.dataTransfer)) return false;
				// The file is copied into the draft, not moved out of wherever the
				// user dragged it from.
				if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
				setAudioDrop(view, true);
				event.preventDefault();
				return true;
			},
			dragleave(event, view) {
				// A drag crossing from one line to the next leaves a child of the
				// content and enters another, and the affordance may not blink for
				// that. A null `relatedTarget` is the drag leaving the window, or
				// being cancelled, which is a real departure.
				const entered = event.relatedTarget;
				if (entered instanceof Node && view.contentDOM.contains(entered)) return false;
				setAudioDrop(view, false);
				return false;
			},
			drop(event, view) {
				setAudioDrop(view, false);
				const dropped = event.dataTransfer ? [...event.dataTransfer.files] : [];
				const audio = dropped.find(isAudioFile);
				// CodeMirror would read a timed-lyrics file in as text, times and all.
				const lyrics = dropped.find((file) => file.name.toLowerCase().endsWith('.lrc'));
				if (lyrics && callbacks.onTimedLyricsFileDropped?.(lyrics, audio)) {
					event.preventDefault();
					return true;
				}
				// Nothing audible in it, or a shell with nowhere to put it: hand the
				// event back untouched so CodeMirror's own drop runs as before.
				if (!audio || !callbacks.onAudioFileDropped?.(audio)) return false;
				event.preventDefault();
				return true;
			}
		})
	];
}

const lyricEditorCallbackKeySet = {
	onSnapshot: true,
	onAssignRequest: true,
	onSectionHeaderRequest: true,
	onSectionDetailRequest: true,
	onConversionAction: true,
	onPerformerRecordsChanged: true,
	getNextPerformerOrder: true,
	onDiagnosticActivate: true,
	onAnnouncement: true,
	onRefusal: true,
	createPerformerEdit: true,
	createPerformerLegendEdit: true,
	createUnknownVoiceEdit: true,
	createSectionHeaderEdit: true,
	onApplyDiagnosticFix: true,
	countDiagnosticFixBatch: true,
	diagnosticFixBatchEdit: true,
	onApplyDiagnosticFixBatch: true,
	onIgnoreDiagnostic: true,
	onSetLanguage: true,
	onConversionReviewRequest: true,
	onAddPerformer: true,
	onPerformerRenamed: true,
	onDiagnosticActivateIntent: true,
	onDiagnosticReviewRequest: true,
	onAudioFileDropped: true,
	onTimedLyricsFileDropped: true,
	onRequestMediaTime: true,
	onRequestMediaPlayback: true,
	onRequestMediaSource: true,
	onMediaSourcePasted: true,
	onPerformersPasted: true,
	onGeniusFormattingPasted: true,
	onTimedLyricsPasted: true,
	onSeekMedia: true,
	onLineAnchorsChanged: true,
	onLyricSyncChange: true,
	onLyricSyncRetimeChange: true,
	onLyricSyncFillChange: true,
	onLyricSyncNotice: true,
	onDiagnosticHighlight: true,
	onDiagnosticHover: true,
	onDiagnosticDismiss: true,
	onSectionLinkRequest: true,
	onSectionLinksChanged: true,
	onUnknownMarkerRequest: true,
	onSearchOpenChange: true
} as const satisfies Record<keyof LyricEditorCallbacks, true>;

export const lyricEditorCallbackKeys =
	// SAFETY: the literal above is `as const satisfies Record<keyof LyricEditorCallbacks, true>`, so
	// its own keys are exactly the callback names: one missing or misspelled fails to compile
	// there. Only `Object.keys`'s `string[]` return loses that, which is what this restores.
	Object.keys(lyricEditorCallbackKeySet) as (keyof LyricEditorCallbacks)[];

export function createCallbackProxy(read: () => LyricEditorCallbacks): LyricEditorCallbacks {
	return {
		onSnapshot: (snapshot) => read().onSnapshot(snapshot),
		onAssignRequest: (request) => read().onAssignRequest(request),
		onSectionHeaderRequest: (request) => read().onSectionHeaderRequest(request),
		onPerformerRecordsChanged: (delta) => read().onPerformerRecordsChanged?.(delta),
		getNextPerformerOrder: () => read().getNextPerformerOrder?.() ?? 0,
		onSectionDetailRequest: (sectionId) => read().onSectionDetailRequest?.(sectionId),
		onConversionAction: (action) => read().onConversionAction?.(action) ?? false,
		onDiagnosticActivate: (diagnostic, range) => read().onDiagnosticActivate(diagnostic, range),
		onAnnouncement: (message) => read().onAnnouncement(message),
		onRefusal: (message) => {
			const callbacks = read();
			if (callbacks.onRefusal) callbacks.onRefusal(message);
			else callbacks.onAnnouncement(message);
		},
		createPerformerEdit: (choice) => read().createPerformerEdit?.(choice),
		createPerformerLegendEdit: (choice) => read().createPerformerLegendEdit?.(choice),
		createUnknownVoiceEdit: (choice) => read().createUnknownVoiceEdit?.(choice),
		createSectionHeaderEdit: (choice) => read().createSectionHeaderEdit?.(choice),
		onApplyDiagnosticFix: (diagnostic, fix) => read().onApplyDiagnosticFix?.(diagnostic, fix),
		countDiagnosticFixBatch: (diagnostic, fix) =>
			read().countDiagnosticFixBatch?.(diagnostic, fix) ?? 0,
		diagnosticFixBatchEdit: (diagnostic, fix) => read().diagnosticFixBatchEdit?.(diagnostic, fix),
		onApplyDiagnosticFixBatch: (diagnostic, fix) =>
			read().onApplyDiagnosticFixBatch?.(diagnostic, fix),
		onIgnoreDiagnostic: (diagnostic) => read().onIgnoreDiagnostic?.(diagnostic),
		onSetLanguage: (language) => read().onSetLanguage?.(language),
		onConversionReviewRequest: (diagnostic) => read().onConversionReviewRequest?.(diagnostic),
		onAddPerformer: (displayName) => read().onAddPerformer?.(displayName),
		onPerformerRenamed: (rename) => read().onPerformerRenamed?.(rename),
		onDiagnosticReviewRequest: (diagnostic, range) =>
			read().onDiagnosticReviewRequest?.(diagnostic, range) ?? false,
		onDiagnosticActivateIntent: (diagnostic, intent) => {
			const callbacks = read();
			if (callbacks.onDiagnosticActivateIntent) {
				callbacks.onDiagnosticActivateIntent(diagnostic, intent);
			} else {
				callbacks.onDiagnosticActivate(diagnostic);
			}
		},
		onDiagnosticDismiss: () => read().onDiagnosticDismiss?.() ?? false,
		// This object is an explicit allow-list: a hook declared on the contract and
		// left out of here is never called, with nothing to see at either end.
		// `false` when the shell offers none, so the drop falls through to
		// CodeMirror instead of disappearing.
		onAudioFileDropped: (file) => read().onAudioFileDropped?.(file) ?? false,
		onTimedLyricsFileDropped: (file, audio) =>
			read().onTimedLyricsFileDropped?.(file, audio) ?? false,
		// Same allow-list, same trap. The anchor pair is read on every typed
		// transaction and on every press of a gutter marker, so a callback missing
		// from here would look exactly like a feature that silently does nothing.
		onRequestMediaTime: () => read().onRequestMediaTime?.(),
		onRequestMediaPlayback: () => read().onRequestMediaPlayback?.(),
		// Same allow-list, same trap, for the clipboard pair: left out of here, a
		// copy would simply never carry its source and a pasted one would land on
		// the floor, both without a visible failure anywhere.
		onRequestMediaSource: () => read().onRequestMediaSource?.(),
		onMediaSourcePasted: (source) => read().onMediaSourcePasted?.(source),
		onPerformersPasted: (performers) => read().onPerformersPasted?.(performers),
		onGeniusFormattingPasted: (range) => read().onGeniusFormattingPasted?.(range),
		onTimedLyricsPasted: (range) => read().onTimedLyricsPasted?.(range),
		onSeekMedia: (time) => read().onSeekMedia?.(time),
		onLyricSyncChange: (active, startAt, scoped, reason) =>
			reason === undefined
				? read().onLyricSyncChange?.(active, startAt, scoped)
				: read().onLyricSyncChange?.(active, startAt, scoped, reason),
		onLyricSyncRetimeChange: (retime) => read().onLyricSyncRetimeChange?.(retime),
		onLyricSyncFillChange: (fill) => read().onLyricSyncFillChange?.(fill),
		onLyricSyncNotice: (message) => read().onLyricSyncNotice?.(message),
		onLineAnchorsChanged: () => read().onLineAnchorsChanged?.(),
		onDiagnosticHighlight: (diagnostic) => read().onDiagnosticHighlight?.(diagnostic),
		onDiagnosticHover: (diagnostic, range) => {
			const callbacks = read();
			(callbacks.onDiagnosticHover ?? callbacks.onDiagnosticActivate)(diagnostic, range);
		},
		// Same allow-list, same trap: a hook left out of here is never called, with
		// nothing to see at either end. The link request is what the `Ctrl-Alt-L`
		// binding fires, and the change hook is the only thing that saves an unlink,
		// which moves no text at all.
		onSectionLinkRequest: (request, origin) => read().onSectionLinkRequest?.(request, origin),
		onSectionLinksChanged: () => read().onSectionLinksChanged?.(),
		// Same allow-list again. `?? false` rather than `?? true`: a shell that
		// offers no handler has not bound the key, so the press has to reach
		// whatever else wants it.
		onUnknownMarkerRequest: () => read().onUnknownMarkerRequest?.() ?? false,
		onSearchOpenChange: (open) => read().onSearchOpenChange?.(open)
	};
}

/**
 * Create the browser-owned CodeMirror view. Call only from a browser lifecycle
 * boundary such as Svelte's onMount.
 */
export function createLyricEditor(
	host: HTMLElement,
	options: CreateLyricEditorOptions
): LyricEditorInstance {
	if (!('window' in globalThis) || !('document' in globalThis)) {
		throw new Error('createLyricEditor can only run in a browser.');
	}

	let activeCallbacks = options.callbacks;
	let pendingContext: EditorDisplayContext | undefined;
	let appliedContext: EditorDisplayContext | undefined;
	let appliedDocument: EditorState['doc'] | undefined;
	let destroyed = false;
	let contextFlushQueued = false;

	function queuePendingContextFlush(): void {
		if (!pendingContext || contextFlushQueued) return;
		contextFlushQueued = true;
		queueMicrotask(() => {
			contextFlushQueued = false;
			if (
				destroyed ||
				!pendingContext ||
				view.state.field(editorComposingField) ||
				view.composing
			) {
				return;
			}
			const context = pendingContext;
			pendingContext = undefined;
			applyContext(context);
		});
	}

	/**
	 * An edit carries the settled marks along instead of clearing them, because
	 * the shell refreshes them before the next frame. When it has not, they are
	 * about words that changed, so they come down in the frame that would have
	 * painted them. A composition holds its refresh back, and the frame waits.
	 */
	let staleDisplayFrame: number | undefined;
	function clearUnansweredDisplay(): void {
		staleDisplayFrame = undefined;
		if (destroyed || appliedDocument === view.state.doc) return;
		if (view.state.field(editorComposingField) || view.composing) {
			staleDisplayFrame = requestAnimationFrame(clearUnansweredDisplay);
			return;
		}
		view.dispatch({
			effects: clearStaleDisplayEffect.of(null),
			annotations: Transaction.addToHistory.of(false)
		});
	}

	const callbackProxy = createCallbackProxy(() => activeCallbacks);
	const initialRevision = options.initialRevision ?? 0;
	if (!Number.isSafeInteger(initialRevision) || initialRevision < 0) {
		throw new RangeError('Initial editor revision must be a non-negative safe integer.');
	}
	const preparedDocument = prepareInitialDocument(options.initialText);
	const preparedSelection = prepareInitialSelection(
		options.initialSelection,
		options.initialText,
		preparedDocument
	);

	// The field and its theme are one decision, so they are gated by one value:
	// a pane that does not draw the row has nothing to style, and leaving half
	// the pair behind is how a "disabled" feature keeps a foothold in the DOM.
	const sectionGhosts = options.sectionGhosts ?? true;

	// Held rather than passed inline, because the tap is reachable two ways (the
	// `Space` binding inside the extension, and the transport's control through
	// the handle below), and both have to be the same command over the same
	// options or a tap and a press would stop meaning the same thing.
	const syncOptions = {
		// The triple a tap needs: where the tape is, how fast it runs, and whether
		// it is running at all. A shell that wires only the plain time is read as
		// playing at 1×, which is exactly the behaviour taps had before pause and
		// rate were facts a tap could ask about, so the demo and every older
		// harness keep working without learning the new hook.
		playback: () => {
			const reading = callbackProxy.onRequestMediaPlayback?.();
			if (reading) return reading;
			const time = callbackProxy.onRequestMediaTime?.();
			return time === undefined ? undefined : { time, rate: 1, playing: true };
		},
		// The same hook the timestamp column and `Ctrl-Alt-Enter` seek through, so
		// backing a run up and jumping to a line cannot come to mean different
		// things about where the tape ends up.
		onSeek: (time: number) => callbackProxy.onSeekMedia?.(time),
		onChange: (active: boolean, startAt?: number, scoped?: boolean, reason?: 'profile') =>
			reason === undefined
				? callbackProxy.onLyricSyncChange?.(active, startAt, scoped)
				: callbackProxy.onLyricSyncChange?.(active, startAt, scoped, reason),
		onRetimeChange: (retime: { changed: number } | undefined) =>
			callbackProxy.onLyricSyncRetimeChange?.(retime),
		onFillChange: (fill: LyricSyncFill | undefined) => callbackProxy.onLyricSyncFillChange?.(fill),
		announce: (message: string) => callbackProxy.onAnnouncement(message),
		// The second audience. `announce` above reaches the `sr-only` region and
		// nothing else, and a refusal or an exit nobody asked for has to be
		// readable on screen as well.
		notify: (message: string) => callbackProxy.onLyricSyncNotice?.(message)
	};
	const syncTap = lyricSyncTap(syncOptions);
	const syncSkip = lyricSyncSkip(syncOptions);
	const syncTimeByHand = lyricSyncTimeByHand(syncOptions);

	// Held rather than inlined for the same reason the tap is: the line-number
	// press is one gesture with two meanings (play from here, and, while a run is
	// under way, tap from here), and they have to arrive in that order.
	const seekOnLineNumber = anchorSeekOnLineNumber({
		onSeek: (time) => callbackProxy.onSeekMedia?.(time),
		currentTime: () => callbackProxy.onRequestMediaTime?.()
	});

	// The find keys are the bar's own. CodeMirror's search keymap is kept for
	// the two commands that need no search state, go to line and select next
	// occurrence. Its `Mod-Shift-l` (select every match) stays dropped: it
	// came first and took the chord from `Edit this section only` whenever
	// text was selected.
	const bindings = [
		...findKeymap,
		...searchKeymap.filter((binding) => binding.key === 'Mod-Alt-g' || binding.key === 'Mod-d'),
		...lyricLintKeymap(callbackProxy, options.keymapOverrides)
	];
	const extensions: Extension[] = [
		nativeEditorFocus(),
		history(),
		// The line number is a wider, always-drawn target than four characters of
		// muted time, on the side of the document the eye already uses to find a
		// line. It answers only where there is a time to play; see
		// `anchorSeekOnLineNumber`.
		lineNumbers({
			domEventHandlers: {
				// The hover names an anchored number and the keystroke that plays
				// without aiming; the press below is unchanged.
				...anchorHintsOnLineNumbers(),
				mousedown: (view, line, event) => {
					// A marked line's press clears its mark. The next one plays.
					if (clearLinkedMark(view, line, event)) return true;
					// An untimed line is not this control's, so the press is left unclaimed
					// and the run is not told about it either: a rewind on a row with no
					// pointer cursor is an affordance that works on some lines and silently
					// not on others.
					if (!seekOnLineNumber(view, line, event)) return false;
					// The tape moved, so in a run the caret moves with it: the caret is
					// where the next tap lands, and the two ends of a run cannot be in
					// different places. The pressed line keeps the time it already had
					// (the tap after a jump goes to the line below), which is also the way
					// out of a section filled from a linked peer.
					syncMoveTo(view, line.from);
					return true;
				}
			}
		}),
		performerGutter(),
		// Replaces a bare `highlightSpecialChars()`: same control-character
		// handling, plus the invisible characters `text.invisible-characters`
		// reports, so that rule's underlines have something to sit under.
		invisibleMarks,
		// No `drawSelection()`: it hides the native selection and repaints it in a
		// layer pinned behind the content, where performer tints and other
		// color-coded line backgrounds cover it completely. The browser's own
		// highlight paints between a line's background and its glyphs, which is
		// exactly where a selection has to sit to survive a tint. The cost is the
		// drawn cursor and secondary selection ranges, neither of which this
		// single-selection editor uses.
		dropCursor(),
		EditorView.lineWrapping,
		EditorView.contentAttributes.of({
			'aria-label': 'Lyrics editor',
			'aria-multiline': 'true',
			// The visible ghost transcription is `aria-hidden`; this is how its
			// guidance reaches a reader who cannot see it. It is stated
			// unconditionally because ARIA already scopes a placeholder to an empty
			// field, exactly as the visible one is scoped to an empty document.
			'aria-placeholder': placeholderGuidance,
			spellcheck: 'true',
			autocapitalize: 'sentences'
		}),
		// The key that returns here has no control to hang a hint on, so the
		// lyrics name it themselves, where the window listener is bound.
		(options.windowFind ?? true)
			? EditorView.contentAttributes.of({ 'aria-keyshortcuts': 'F6 Control+Alt+E' })
			: [],
		editorContextField,
		EditorView.contentAttributes.compute([editorContextField], (state) => ({
			lang: state.field(editorContextField)?.language ?? options.context.language,
			dir: 'auto'
		})),
		editorCallbacksField,
		editorRevisionField.init(() => initialRevision),
		editorComposingField,
		conversionState(options.initialConversion, options.initialConversionRecovery),
		conversionSectionBoundaries,
		conversionScopeField,
		legendCleanupFilter(),
		// Transaction filters run in reverse registration order, so listing the
		// rename filter after legend cleanup makes it run first: it needs the
		// user's own edit, not one already carrying appended cleanup changes.
		// Cleanup then sees the fully mirrored document.
		headerRenameSessionField,
		headerRenameReceiptField,
		headerRenameReceiptDecorations,
		headerRenameFilter(),
		headerRenameNotifier(),
		// Last of the filters registered and therefore the first to run: like the
		// rename it needs the user's own edit, and the two cannot collide because
		// one only ever reads a header and the other only ever reads a body.
		sectionLinkField,
		linkHolesField,
		sectionPassageField,
		sectionLinkCompositionField,
		typeOnlyHereField,
		sectionLinkHistory,
		sectionLinkMirror(),
		typeOnlyHereNotifier(),
		sectionLinkDecorations,
		conversionLinkMarks(),
		linkedEdits(),
		fixPreviewField,
		documentPlaceholderField,
		searchReplace,
		// Three things open and close this panel and only one is the shell's own
		// control, so the panel reports rather than being asked.
		EditorView.updateListener.of((update) => {
			const open = findOpen(update.state);
			if (open !== findOpen(update.startState)) {
				callbackProxy.onSearchOpenChange?.(open);
			}
		}),
		performerGroupsField,
		performerDecorationField,
		lintDecorationField,
		diagnosticRangeHoverHandler(),
		...(sectionGhosts ? [sectionGhostField] : []),
		markupDimField,
		highlightActiveLine(),
		highlightActiveLineGutter(),
		caretLayer(),
		performerDecorationTheme,
		lintDecorationTheme,
		...(sectionGhosts ? [sectionGhostTheme] : []),
		markupDimTheme,
		invisibleMarksTheme,
		fixPreviewTheme,
		documentPlaceholderTheme,
		editorTheme,
		...(options.autoHeight ? [autoHeightTheme] : []),
		audioFileDrop(callbackProxy),
		clipboardMetadata(),
		lineAnchors({
			onSeek: (time) => callbackProxy.onSeekMedia?.(time),
			currentTime: () => callbackProxy.onRequestMediaTime?.(),
			onAnchorsChanged: () => callbackProxy.onLineAnchorsChanged?.()
		}),
		lineAnchorTheme,
		unclearMarks(),
		sectionLinkTheme,
		headerRenameReceiptTheme,
		trayClearance,
		lyricSync(syncOptions),
		lyricSyncTheme,
		keymap.of([capsLockChords(bindings), ...bindings]),
		selectionAnchorPlugin(
			(anchor) => options.onSelectionAnchor?.(anchor),
			options.selectionSettleDelay
		),
		performerCaretAnnouncementPlugin(),
		// CodeMirror may finish a Safari dead-key composition through its private
		// observer rather than a DOM compositionend. That produces a view update,
		// and it is the guaranteed point at which context withheld from the
		// composition DOM can safely put performer and section decorations back.
		EditorView.updateListener.of(() => queuePendingContextFlush()),
		EditorView.updateListener.of((update) => {
			if (
				staleDisplayFrame === undefined &&
				update.transactions.some(
					(transaction) => transaction.docChanged && !isCompositionChange(transaction)
				)
			)
				staleDisplayFrame = requestAnimationFrame(clearUnansweredDisplay);
		}),
		createUpdateListener((snapshot) => {
			activeCallbacks.onSnapshot(snapshot);
			queuePendingContextFlush();
		})
	];

	const emptyContextState = EditorState.create({
		doc: preparedDocument.text,
		selection: initialSelection(preparedSelection, preparedDocument.text.length),
		extensions
	});
	// Populate the display fields before a view exists, so its first DOM already
	// represents the recovered document instead of immediately rebuilding it.
	const state = emptyContextState.update({
		effects: [
			...contextEffects(emptyContextState, options.context),
			...(options.initialConversion
				? [
						setLineAnchorsEffect.of(conversionForState(emptyContextState)!.projection.lineAnchors),
						setSectionLinksEffect.of(conversionForState(emptyContextState)!.projection.sectionLinks)
					]
				: [])
		],
		annotations: Transaction.addToHistory.of(false)
	}).state;
	// Build disconnected so constructor style reads cannot repeatedly lay out the
	// workbench. Preserve the host's document/shadow root for styles and events;
	// CodeMirror's scheduled first measurement runs after this synchronous append.
	const hostRoot = host.getRootNode();
	// SAFETY: node type 9 is Document; type 11 with a host is ShadowRoot. Other roots use ownerDocument.
	const root = (
		hostRoot.nodeType === 9 || (hostRoot.nodeType === 11 && 'host' in hostRoot)
			? hostRoot
			: host.ownerDocument
	) as Document | ShadowRoot;
	const view = new EditorView({
		state,
		root,
		dispatchTransactions: dispatchConversionTransactions
	});
	// Every scroll that moves the lyrics up or down on screen: the scroller's
	// own, and one of anything that holds it, the page included. Scroll events
	// do not bubble, so they are caught on their way down. A move of less than
	// a pixel is not one: showing a place where it already stands can nudge the
	// scroller by a fraction. See `getScrollCount`.
	let scrollCount = 0;
	let scrolledTo: number | undefined;
	const countScroll = (event: Event): void => {
		for (
			let node: Node | null = view.scrollDOM;
			node;
			node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)
		) {
			if (node !== event.target) continue;
			// Where the first line of the lyrics would be drawn, scrolled or not.
			const at = view.scrollDOM.getBoundingClientRect().top - view.scrollDOM.scrollTop;
			if (scrolledTo !== undefined && Math.abs(at - scrolledTo) < 1) return;
			scrolledTo = at;
			scrollCount += 1;
			return;
		}
	};
	window.addEventListener('scroll', countScroll, { capture: true, passive: true });
	// Read once, beside the extension list's own options: a listener bound at
	// mount is not something a pane can take back without remounting.
	const windowFind = options.windowFind ?? true;
	const openFind = (event: KeyboardEvent): void => {
		const modifier = /Mac|iPhone|iPad|iPod/u.test(navigator.platform)
			? event.metaKey
			: event.ctrlKey;
		if (event.key.toLowerCase() !== 'f' || !modifier || event.altKey || event.shiftKey) {
			return;
		}
		// A modal owns every key that lands in it, and this listener is bound to
		// the window in the capture phase, so over the audio picker it took the
		// press, opened a find bar behind the dialog, and left the field the user
		// was typing a search into with no Find of its own. Read off the target,
		// which is trapped inside the open dialog, for the transport's own reason:
		// a native `<dialog>` handles Escape without marking the press, and the
		// same is true of the key it never sees.
		//
		// Modal, and only modal. The editor's own anchored cards are dialogs too,
		// and none of them owns anything the document behind it is not still
		// there to answer.
		const target = event.target;
		if (target instanceof Element && target.closest('dialog, [aria-modal="true"]') !== null) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		openFindBar(view);
	};
	if (windowFind) window.addEventListener('keydown', openFind, true);
	// `Mod-.` reaches this editor from the whole window for `openFind`'s reason,
	// sharpened: the keystroke is *taught* on the diagnostic row, and the row
	// lives in the panel, the one place the caret never is. Bound only in the
	// editor's keymap it answered exactly where the tooltip was not being read.
	// Capture plus stopPropagation keeps it one implementation: with the caret in
	// the document, this listener runs the same command the keymap binds, before
	// the keymap can, the transport's rule about two implementations of one
	// keystroke, honoured from the other side.
	const openFix = (event: KeyboardEvent): void => {
		const modifier = /Mac|iPhone|iPad|iPod/u.test(navigator.platform)
			? event.metaKey
			: event.ctrlKey;
		// `event.code`, because the shifted chord never reports `.` as its key.
		// `Shift+.` is `>` on a US layout and `:` on a Nordic one. The unshifted
		// key check stays as the fallback for synthetic events with no code.
		const period = event.code === 'Period' || event.key === '.';
		if (!period || !modifier || event.altKey) {
			return;
		}
		// The same modal deferral `openFind` documents: a dialog owns every key
		// that lands in it.
		const target = event.target;
		if (target instanceof Element && target.closest('dialog, [aria-modal="true"]') !== null) {
			return;
		}
		// Shifted, the chord walks to the next finding instead of opening a fix,
		// and it wraps, in the command itself, so the window and the keymap agree.
		if (event.shiftKey) {
			event.preventDefault();
			event.stopPropagation();
			navigateDiagnostic(callbackProxy, 1)(view);
			return;
		}
		// And a control that claims this keystroke answers it itself: `Mod-.`
		// lands focus on the leading fix, whose box names `⌘.` as its own press,
		// and `DiagnosticActions` binds the apply there, where it also covers the
		// demo, which has no window listener. Standing down keeps one
		// implementation of "apply" rather than two, the same rule that keeps the
		// transport keys out of the editor's keymap.
		if (
			target instanceof Element &&
			target.closest('[aria-keyshortcuts="Meta+."], [aria-keyshortcuts="Control+."]') !== null
		) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		openAvailableFix(callbackProxy)(view);
	};
	if (windowFind) window.addEventListener('keydown', openFix, true);
	// Undo and redo reach this editor's history from the whole window, for
	// `openFix`'s reason: a fix pressed in Review, a batch and `Replace all` each
	// leave focus outside the lyrics, where the keymap never hears the chord.
	// The chords are `historyKeymap`'s own. Whatever is being typed into keeps
	// its native undo, which covers the lyrics themselves (one implementation of
	// the keystroke, the keymap's) and every field; an open modal owns its keys.
	const windowHistory = (event: KeyboardEvent): void => {
		const mac = /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
		const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
		if (!modifier || event.altKey || event.isComposing) {
			return;
		}
		const key = event.key.toLowerCase();
		const undo = key === 'z' && !event.shiftKey;
		const redo = (key === 'z' && event.shiftKey) || (!mac && key === 'y' && !event.shiftKey);
		if (!undo && !redo) {
			return;
		}
		const target = event.target;
		if (target instanceof HTMLElement && (target.isContentEditable || isTextField(target))) {
			return;
		}
		if (
			document.querySelector('dialog:modal') !== null ||
			(target instanceof Element && target.closest('[aria-modal="true"]') !== null)
		) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		(undo ? undoCommand : redoCommand)(view);
	};
	if (windowFind) window.addEventListener('keydown', windowHistory, true);
	// One key brings the keyboard back to the lyrics from anywhere in the
	// workbench: the dock, the toolbar, a field, the page itself. Every other
	// window-level chord here runs its command and leaves focus where it was, so
	// the way back from Review used to be six Shift+Tabs. The caret is revealed
	// as well, because a document scrolled away from it would take the next
	// keystroke somewhere nobody is looking. With focus already in the lyrics
	// the press is left alone: there is nowhere to return to, and F6 there is
	// still the browser's own. An open modal owns its keys, as it does above.
	const returnToLyrics = (event: KeyboardEvent): void => {
		if (!isLyricsReturnKey(event) || view.hasFocus) {
			return;
		}
		const target = event.target;
		if (
			document.querySelector('dialog:modal') !== null ||
			(target instanceof Element && target.closest('[aria-modal="true"]') !== null)
		) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		view.focus();
		view.dispatch({ scrollIntoView: true });
	};
	if (windowFind) window.addEventListener('keydown', returnToLyrics, true);

	function contextEffects(
		state: EditorState,
		context: EditorDisplayContext
	): StateEffect<unknown>[] {
		const revision = state.field(editorRevisionField);
		const text = state.doc.toString();
		const profile = conversionForState(state)?.envelope.profile ?? context.profile ?? 'genius';
		const parsed =
			context.parsed?.text === text && (context.parsed.profile ?? 'genius') === profile
				? context.parsed
				: parseDocument(text, { profile, language: context.language });
		const nextContext = { ...context, parsed };
		// A changed document leaves its decorations carried from the old text, or
		// cleared, until context returns. Compare the immutable document too: an
		// edit followed by undo can bring back the old text and parse while those
		// decorations still need restoring.
		const documentChanged = appliedDocument !== state.doc;
		const parsedChanged = documentChanged || appliedContext?.parsed !== parsed;
		const diagnosticsChanged =
			documentChanged ||
			appliedContext?.diagnostics?.revision !== nextContext.diagnostics?.revision ||
			!sameReferences(appliedContext?.diagnostics?.items, nextContext.diagnostics?.items);
		const performersChanged =
			documentChanged ||
			appliedContext?.performers !== nextContext.performers ||
			appliedContext?.voiceGroups !== nextContext.voiceGroups;
		if (
			!parsedChanged &&
			!diagnosticsChanged &&
			!performersChanged &&
			appliedContext?.language === nextContext.language &&
			appliedContext.ruleSetVersion === nextContext.ruleSetVersion &&
			appliedContext.languagePack === nextContext.languagePack &&
			appliedContext.reducedMotion === nextContext.reducedMotion &&
			sameReferences(appliedContext.sources, nextContext.sources)
		) {
			return [];
		}
		appliedContext = nextContext;
		appliedDocument = state.doc;
		const effects: StateEffect<unknown>[] = [
			setEditorContextEffect.of(nextContext),
			setEditorCallbacksEffect.of(activeCallbacks)
		];
		if (diagnosticsChanged) {
			effects.push(setDiagnosticsEffect.of(context.diagnostics ?? { revision, items: [] }));
		}
		if (performersChanged) {
			effects.push(
				setVoiceGroupsEffect.of({
					groups: context.voiceGroups ?? [],
					performers: context.performers
				})
			);
		}
		if (parsedChanged) effects.push(setMarkupDocumentEffect.of(parsed));
		// Ignoring a prose-header finding can reveal the headerless helper without
		// changing any source markup, so these two displays have separate inputs.
		if (parsedChanged || diagnosticsChanged) {
			effects.push(
				setHeaderlessSectionsEffect.of({
					parsed,
					diagnostics: context.diagnostics?.items ?? []
				})
			);
		}
		return effects;
	}

	function applyContext(context: EditorDisplayContext): void {
		const effects = contextEffects(view.state, context);
		if (effects.length === 0) return;
		view.dispatch({ effects, annotations: Transaction.addToHistory.of(false) });
	}

	const handle: EditorHandle = {
		isLyricSyncActive() {
			return lyricSyncActive(view.state);
		},
		isConversionSectionLocal(sectionId) {
			return conversionSectionLocal(view.state) === sectionId;
		},
		toggleConversionSectionLocal(sectionId) {
			return toggleConversionSectionLocal(view, sectionId);
		},
		dispatchConversionAction(action, baseRevision, rosterChanges) {
			return dispatchConversionAction(view, action, baseRevision, rosterChanges);
		},
		dispatchPerformerRecords(rosterChanges, baseRevision) {
			return dispatchPerformerRecords(view, rosterChanges, baseRevision);
		},
		switchProfile(profile) {
			return switchEditorProfile(view, profile);
		},
		focus() {
			view.focus();
		},
		getSnapshot(): EditorSnapshot {
			return snapshotFromState(view.state);
		},
		applyClipboardReview() {
			return applyClipboardReview(view);
		},
		prepareInterpretation(profile, range) {
			return prepareInterpretation(view, profile, range);
		},
		seatTimedLyrics(range, lyrics) {
			assertRange(range, view.state.doc.length);
			return seatTimedLyrics(view, range, lyrics);
		},
		readGeniusFormatting(within) {
			return readGeniusFormatting(view, within);
		},
		dismissClipboardReview() {
			dismissClipboardReview(view);
		},
		dispatchAtomic(edit, rosterChanges) {
			if (conversionForState(view.state)?.recovery)
				throw new Error('Recover the lyric associations before applying a structured edit.');
			// Validation belongs before cleanup: a stale edit throws without changing
			// either the document or the preview the reader is still considering.
			dispatchAtomicEdit(view, edit, [], rosterChanges);
			view.dispatch({
				effects: setFixPreviewEffect.of(undefined),
				annotations: Transaction.addToHistory.of(false)
			});
		},
		dispatchLinkedPerformer(edit, anchor, options) {
			if (options?.onlyHere) {
				// Kept in its own section: the edit goes out as written, and the
				// mirror records what it rewrote there as that copy's own wording.
				const local = localPerformerEdit(view.state, edit, anchor);
				dispatchAtomicEdit(view, edit, local ? [localPerformerAnnotation.of(local)] : []);
			} else {
				// The expansion is computed against the same revision the domain edit
				// targets. It reaches every peer before dispatch, so the general mirror
				// sees one complete multi-range operation and correctly leaves it alone.
				const linked = expandLinkedPerformerEdit(view.state, edit, anchor);
				dispatchAtomicEdit(
					view,
					linked.edit,
					linked.peersSkipped ? [linkedPerformerAnnotation.of(true)] : []
				);
			}
			view.dispatch({
				effects: setFixPreviewEffect.of(undefined),
				annotations: Transaction.addToHistory.of(false)
			});
		},
		linkedPerformerScope(anchor, edit) {
			return linkedPerformerReach(view.state, anchor, edit);
		},
		dispatchAtomicOnlyHere(edit, range) {
			if (conversionForState(view.state)?.recovery)
				throw new Error('Recover the lyric associations before applying a structured edit.');
			// The scope annotation and the words land in one transaction: section
			// links can neither copy the proposal first nor record its exception
			// after a snapshot has already escaped.
			dispatchAtomicEdit(view, edit, [applyOnlyHereAnnotation.of(range)]);
			view.dispatch({
				effects: setFixPreviewEffect.of(undefined),
				annotations: Transaction.addToHistory.of(false)
			});
		},
		linkedCopies(edit) {
			const state = view.state;
			if (edit.baseRevision !== state.field(editorRevisionField) || !edit.edits.length) return [];
			// Most lyrics link nothing, and a row asks for each of its lines: only
			// an edit under a linked header is worth planning. Musixmatch finds its
			// sections from the stanza, so there any link at all is planned.
			const span = { from: edit.edits[0]!.from, to: edit.edits.at(-1)!.to };
			if (
				profileForState(state) === 'musixmatch'
					? !conversionForState(state)?.envelope.model.links.length
					: !inLinkedSection(state, span)
			)
				return [];
			// Planned and never dispatched: the edit goes through the same filters
			// a press sends it through, so the answer is what the links would write
			// in either lyric format, and no second planner can drift from them.
			let planned: Transaction;
			try {
				planned = state.update({
					changes: edit.edits.map(({ from, to, insert }) => ({ from, to, insert })),
					annotations: [Transaction.userEvent.of('input.atomic')]
				});
			} catch {
				return [];
			}
			const wording = (change: TextEdit) =>
				`${state.doc.sliceString(change.from, change.to)}\0${change.insert}`;
			const own = new Set(edit.edits.map(wording));
			const copies: TextEdit[] = [];
			planned.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
				const change = { from, to, insert: inserted.toString() };
				// A copy rewrites the same words the same way somewhere else. What a
				// filter tidies beside the edit, a header's legend, is not one.
				if (
					own.has(wording(change)) &&
					!edit.edits.some((written) => written.from === from && written.to === to)
				)
					copies.push(change);
			}, true);
			return copies;
		},
		previewAtomic(edit) {
			if (edit.baseRevision !== view.state.field(editorRevisionField)) {
				throw new RangeError('Fix preview is stale for the current editor revision.');
			}
			for (const change of edit.edits) {
				assertRange(change, view.state.doc.length);
			}
			// Previewing never scrolls. The diff appears because a diagnostic is
			// selected, and whatever selected it has already brought the range
			// into view; moving the lyrics again here would yank the document
			// out from under a reader who only expanded a card.
			view.dispatch({
				effects: setFixPreviewEffect.of(edit),
				annotations: Transaction.addToHistory.of(false)
			});
		},
		clearPreview() {
			if (view.state.field(fixPreviewField).size === 0) return;
			view.dispatch({
				effects: setFixPreviewEffect.of(undefined),
				annotations: Transaction.addToHistory.of(false)
			});
		},
		undo() {
			undoCommand(view);
		},
		redo() {
			redoCommand(view);
		},
		getUndoDepth() {
			return undoDepth(view.state);
		},
		isRangeVisible(range, options) {
			assertRange(range, view.state.doc.length);
			// `coordsAtPos` answers null for a position CodeMirror has not rendered.
			const start = view.coordsAtPos(range.from, 1);
			const end = view.coordsAtPos(range.to, -1);
			if (!start || !end) return false;
			const port = view.scrollDOM.getBoundingClientRect();
			const top = Math.max(port.top, 0);
			const bottom = Math.min(port.bottom, window.innerHeight);
			// One pixel of grace for fractional line boxes; a part of the range is
			// more than that pixel of it.
			if (options?.partly) return start.top < bottom - 1 && end.bottom > top + 1;
			return start.top >= top - 1 && end.bottom <= bottom + 1;
		},
		getScrollCount() {
			return scrollCount;
		},
		revealRange(range) {
			assertRange(range, view.state.doc.length);
			const upperThirdOffset = view.scrollDOM.clientHeight / 3;
			view.dispatch({
				effects: EditorView.scrollIntoView(range.from, {
					y: 'start',
					yMargin: upperThirdOffset
				})
			});
		},
		setSelection(selection) {
			assertRange(
				{
					from: Math.min(selection.anchor, selection.head),
					to: Math.max(selection.anchor, selection.head)
				},
				view.state.doc.length
			);
			view.dispatch({
				selection: EditorSelection.single(selection.anchor, selection.head),
				scrollIntoView: true,
				annotations: Transaction.addToHistory.of(false)
			});
		},
		requestPerformerAssignment() {
			assignPerformers(callbackProxy)(view);
		},
		requestSectionHeader() {
			requestSectionHeader(view, callbackProxy);
		},
		requestSectionLink() {
			requestSectionLink(view, callbackProxy);
		},
		toggleSearch() {
			if (findOpen(view.state)) {
				closeFind(view);
				// Escape returns to the document. The tray owns focus on its visible exit.
				return;
			}
			openFindBar(view);
		},
		getSectionLinks() {
			return sectionLinksFor(view.state);
		},
		setSectionLinks(links) {
			view.dispatch({
				effects: setSectionLinksEffect.of(links),
				annotations: Transaction.addToHistory.of(false)
			});
		},
		// Deliberately *not* `addToHistory.of(false)`: this one can carry the edit
		// that closes a difference, and a copy's own words overwritten with no way
		// back is the one thing linking must never be.
		linkSections(choice) {
			linkSectionsCommand(view, choice);
			callbackProxy.onSectionLinksChanged?.();
		},
		getLinkDifferences(headerOffsets) {
			return linkDifferencesFor(view.state, headerOffsets);
		},
		getLinkConnections(headerOffsets) {
			return linkConnectionsFor(view.state, headerOffsets);
		},
		canTypeOnlyHere(headerFrom) {
			return canTypeOnlyHere(view.state, headerFrom);
		},
		isTypeOnlyHere(headerFrom) {
			return isTypeOnlyHere(view.state, headerFrom);
		},
		typeOnlyHere(headerFrom) {
			return typeOnlyHere(view, headerFrom);
		},
		settleLinkedEdits() {
			settleLinkedEdits(view);
		},
		getLineAnchors() {
			return lineAnchorsFor(view.state);
		},
		getUnclearMarks() {
			return unclearMarksFor(view.state);
		},
		setUnclearMarks(marks) {
			view.dispatch({
				effects: setUnclearMarksEffect.of(marks),
				annotations: Transaction.addToHistory.of(false)
			});
		},
		getTimingLine(pos) {
			const line = view.state.doc.lineAt(Math.max(0, Math.min(pos, view.state.doc.length)));
			return isStampableLine(line, view.state.doc, profileForState(view.state))
				? { line: line.number, text: line.text }
				: undefined;
		},
		setLineTiming(number, time) {
			if (view.state.field(editorComposingField) || view.composing) return false;
			if (!Number.isInteger(number) || number < 1 || number > view.state.doc.lines) return false;
			if (time !== undefined && (!Number.isFinite(time) || time < 0)) return false;
			const line = view.state.doc.line(number);
			if (!isStampableLine(line, view.state.doc, profileForState(view.state))) return false;
			view.dispatch({
				effects:
					time === undefined
						? clearLineAnchorEffect.of({ pos: line.from })
						: anchorLineEffect.of({ pos: line.from, time })
			});
			return true;
		},
		setLineAnchors(anchors) {
			view.dispatch({
				effects: setLineAnchorsEffect.of(anchors),
				annotations: Transaction.addToHistory.of(false)
			});
		},
		// Recorded, unlike the restore above: this is the user deleting their
		// timings, and one `Ctrl-Z` has to bring every one of them back.
		deleteLineAnchors() {
			if (view.state.field(editorComposingField) || view.composing) return false;
			view.dispatch({ effects: clearAllLineAnchorsEffect.of(null) });
			return true;
		},
		setMediaPlayhead(time, playing) {
			// Cheap on purpose: this arrives several times a second for the length
			// of a song. The field returns its own previous value when the marked
			// anchor has not changed, so the common tick costs one transaction and
			// no re-render. An omitted `playing` reads as running, which keeps the
			// wash always on for a shell that only ever pushes positions.
			view.dispatch({
				effects: [setPlayheadEffect.of(time), setPlayingEffect.of(playing ?? true)],
				annotations: Transaction.addToHistory.of(false)
			});
		},
		setLyricSync(active) {
			const was = lyricSyncActive(view.state);
			setLyricSync(view, active);
			// Leaving through the strip's control or the sync chord. The chord
			// answers from anywhere, so nothing under the user's focus need have
			// changed, and the exit is said. Where stopping left the retime
			// question standing, the editor has just asked it and that is the
			// sentence to leave in the live region.
			if (was && !lyricSyncActive(view.state) && !lyricSyncRetime(view.state)) {
				callbackProxy.onAnnouncement('Sync stopped.');
			}
		},
		// The tap, for a pointer that has no `Space`. It does not focus the editor:
		// the press is already in the transport, and a run driven from there stays
		// there, the caret walks on its own and nothing is being typed.
		tapLyricSync() {
			syncTap(view);
		},
		// The skip, from the same transport row. Like the tap it does not focus
		// the editor: the press is in the strip, and the caret walks on its own.
		skipLyricSync() {
			syncSkip(view);
		},
		answerLyricSyncRetime(keep) {
			return answerLyricSyncRetime(view, keep);
		},
		// The strip's `Time by hand`. Like the tap it does not focus the editor.
		timeLyricSyncByHand() {
			return syncTimeByHand(view);
		},
		setFollowPlayhead(follow) {
			view.dispatch({
				effects: setFollowPlayheadEffect.of(follow),
				annotations: Transaction.addToHistory.of(false)
			});
		}
	};

	const instance: LyricEditorInstance = {
		view,
		handle,
		updateContext(context) {
			if (view.state.field(editorComposingField) || view.composing) {
				pendingContext = context;
				queuePendingContextFlush();
				return;
			}
			pendingContext = undefined;
			applyContext(context);
		},
		updateCallbacks(callbacks) {
			activeCallbacks = callbacks;
			view.dispatch({
				effects: setEditorCallbacksEffect.of(callbacks),
				annotations: Transaction.addToHistory.of(false)
			});
		},
		destroy() {
			if (destroyed) {
				return;
			}
			destroyed = true;
			if (staleDisplayFrame !== undefined) cancelAnimationFrame(staleDisplayFrame);
			options.onSelectionAnchor?.(undefined);
			window.removeEventListener('scroll', countScroll, true);
			if (windowFind) {
				window.removeEventListener('keydown', openFind, true);
				window.removeEventListener('keydown', openFix, true);
				window.removeEventListener('keydown', windowHistory, true);
				window.removeEventListener('keydown', returnToLyrics, true);
			}
			view.destroy();
			host.replaceChildren();
		}
	};

	host.appendChild(view.dom);
	return instance;
}
