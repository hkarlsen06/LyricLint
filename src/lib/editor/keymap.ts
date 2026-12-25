import { defaultKeymap, historyKeymap } from '@codemirror/commands';
import type { KeyBinding } from '@codemirror/view';
import type { EditorView } from '@codemirror/view';
import type { Diagnostic, EditorCallbacks, TextRange } from '#lib/core/types.js';
import { assignmentEntry } from '#lib/performers/transform.js';
import type { LyricEditorCallbacks } from './contracts.js';
import { conversionForState, profileForState } from './extensions/conversion-state.js';
import {
	toggleConversionSectionLocal,
	conversionSectionLocal,
	conversionSectionAt,
	cancelConversionSectionLocal,
	CONVERSION_SECTION_ONLY_OFF,
	CONVERSION_SECTION_ONLY_ON,
	CONVERSION_SECTION_ONLY_REFUSED
} from './extensions/conversion-scope.js';
import { linkTargetAt } from './section-links.js';
import {
	cancelTypeOnlyHere,
	isTypeOnlyHere,
	SECTION_ONLY_OFF,
	SECTION_ONLY_ON,
	SECTION_ONLY_REFUSED,
	typeOnlyHere
} from './extensions/section-links.js';
import { keepLinkedEditHere } from './extensions/linked-edit.js';
import {
	editorComposingField,
	editorContextField,
	parsedDocumentForState
} from './extensions/editor-state.js';
import {
	anchorLineEffect,
	anchorTimeAtOrAbove,
	formatAnchorTime
} from './extensions/line-anchors.js';
import { diagnosticsForState, sortDiagnostics } from './extensions/lint-decorations.js';
import { unclearTimeAt } from './extensions/unclear-marks.js';
import { findUnclearLyrics } from '#lib/core/unclear-lyrics.js';

function logicalSelection(view: EditorView): TextRange {
	const selection = view.state.selection.main;
	return {
		from: Math.min(selection.anchor, selection.head),
		to: Math.max(selection.anchor, selection.head)
	};
}

function composing(view: EditorView): boolean {
	return view.composing || view.state.field(editorComposingField);
}

function announce(callbacks: EditorCallbacks, message: string): true {
	callbacks.onAnnouncement(message);
	return true;
}

/**
 * A chord that declines says why where it can be seen. An announcement alone
 * reaches a screen reader and leaves the screen exactly as it was, which reads
 * as a shortcut that is broken.
 */
function refuse(callbacks: EditorCallbacks, message: string): true {
	if (callbacks.onRefusal) callbacks.onRefusal(message);
	else callbacks.onAnnouncement(message);
	return true;
}

export function assignPerformers(callbacks: EditorCallbacks): (view: EditorView) => boolean {
	return (view) => {
		if (composing(view)) {
			return true;
		}
		const range = logicalSelection(view);
		const selection = view.state.selection.main;
		const bare =
			range.from === range.to || view.state.doc.sliceString(range.from, range.to).trim() === '';
		// The transform's own answer, the one the picker asks itself before opening
		// on a pointer selection and the tray asks before drawing its button, so
		// the ways in cannot disagree about what is assignable.
		const entry = assignmentEntry(parsedDocumentForState(view.state), {
			anchor: selection.anchor,
			head: selection.head
		});
		// A bare caret names no passage, so it asks about its section: who sings
		// it, written into the header in one answer.
		if (entry?.kind === 'section') {
			callbacks.onAssignRequest({
				range: { from: selection.head, to: selection.head },
				prefer: 'above',
				sectionFrom: entry.sectionFrom
			});
			return true;
		}
		if (entry) {
			callbacks.onAssignRequest({ range, prefer: 'above' });
			return true;
		}
		// Said out loud: the press was aimed at this command, and a shortcut that
		// silently does nothing reads as a shortcut that is broken.
		if (!bare) {
			return refuse(
				callbacks,
				'Performers are assigned to lyric lines within one section that has a header.'
			);
		}
		// A caret under a header that still cannot be asked about its section (a
		// legend the header cannot take, or no unstyled lyrics for a name to
		// describe) is answered with the route that does work there.
		const headed =
			profileForState(view.state) !== 'musixmatch' &&
			parsedDocumentForState(view.state).sections.some(
				(section) =>
					section.header && section.from <= selection.head && selection.head <= section.to
			);
		return refuse(
			callbacks,
			headed || profileForState(view.state) === 'musixmatch'
				? 'Select lyric text before assigning performers.'
				: 'Put the caret in a section that has a header, or select its lyrics, before assigning performers.'
		);
	};
}

/**
 * Open the link picker on the repeated section the caret is in.
 *
 * The pointer opens this card by selecting a header whole, which a keyboard
 * user has no equivalent of: every anchored surface here is `aria-hidden`
 * inside CodeMirror's gutters or reached by a drag. So the shortcut asks the
 * same question of the same predicate, and answers a refusal out loud: an aimed
 * press that silently does nothing reads as a broken shortcut.
 */
export function requestSectionLink(view: EditorView, callbacks: LyricEditorCallbacks): boolean {
	if (composing(view)) {
		return true;
	}
	const range = logicalSelection(view);
	if (profileForState(view.state) === 'musixmatch') {
		callbacks.onSectionLinkRequest?.({ range, selection: range, prefer: 'above' });
		return true;
	}
	const target = linkTargetAt(
		parsedDocumentForState(view.state),
		view.state.field(editorContextField, false)?.languagePack,
		range.from,
		range.to
	);
	if (!target) {
		return refuse(
			callbacks,
			'Put the cursor in a section with a header to link it to matching lyrics, or select words you want to change only there.'
		);
	}
	callbacks.onSectionLinkRequest?.({
		range: target.header,
		prefer: 'above',
		selection: target.selection
	});
	return true;
}

/**
 * Toggle independent editing for the linked section containing the selection.
 */
function typeOnlyInLinkedSection(callbacks: LyricEditorCallbacks): (view: EditorView) => boolean {
	return (view) => {
		if (composing(view)) {
			return true;
		}
		const range = logicalSelection(view);
		const conversion = conversionForState(view.state);
		if (conversion?.envelope.profile === 'musixmatch') {
			const sectionId = conversionSectionAt(view.state, range);
			if (!sectionId || !toggleConversionSectionLocal(view, sectionId))
				return refuse(callbacks, CONVERSION_SECTION_ONLY_REFUSED);
			return announce(
				callbacks,
				conversionSectionLocal(view.state)
					? CONVERSION_SECTION_ONLY_ON
					: CONVERSION_SECTION_ONLY_OFF
			);
		}
		const target = linkTargetAt(
			parsedDocumentForState(view.state),
			view.state.field(editorContextField, false)?.languagePack,
			range.from,
			range.to
		);
		if (!target) {
			return refuse(callbacks, SECTION_ONLY_REFUSED);
		}
		const turningOff = isTypeOnlyHere(view.state, target.header.from);
		if (!typeOnlyHere(view, target.header.from)) {
			return refuse(callbacks, SECTION_ONLY_REFUSED);
		}
		return announce(callbacks, turningOff ? SECTION_ONLY_OFF : SECTION_ONLY_ON);
	};
}

function sectionHeaderTargetRange(view: EditorView): TextRange {
	const position = view.state.selection.main.head;
	const section = parsedDocumentForState(view.state).sections.find(
		(candidate) => candidate.from <= position && position <= candidate.to
	);
	// A headerless parsed section is one unit: adding its header belongs at the
	// section's start even when the caret is several lyric lines into it. Once a
	// section already has a header, this command creates the *next* section at the
	// caret's line instead of resolving back to (and then refusing to overwrite)
	// the existing header. An empty document and a blank separator take this same
	// line path; neither has a parsed section to target.
	if (section && !section.header) {
		const firstLine = view.state.doc.lineAt(section.from);
		return { from: section.from, to: firstLine.to };
	}
	const line = view.state.doc.lineAt(position);
	return { from: line.from, to: line.to };
}

/** Open the section picker for the parsed section containing the cursor. */
export function requestSectionHeader(view: EditorView, callbacks: EditorCallbacks): boolean {
	if (composing(view)) {
		return true;
	}
	callbacks.onSectionHeaderRequest({
		range: sectionHeaderTargetRange(view),
		prefer: 'above'
	});
	return true;
}

function insertSection(callbacks: EditorCallbacks): (view: EditorView) => boolean {
	return (view) => requestSectionHeader(view, callbacks);
}

/**
 * Write Genius's unknown-lyric marker over whatever is selected.
 *
 * This only asks; the shell dispatches, so the insertion goes through the same
 * atomic path as a fix rather than around it. Nothing is announced on the way
 * out because the shell announces on the way in, and nothing refuses: a caret
 * is all this command needs, which is what makes it one of the two the action
 * bar can offer at rest.
 */
function insertUnknownMarker(callbacks: LyricEditorCallbacks): (view: EditorView) => boolean {
	return (view) => {
		if (composing(view)) {
			return true;
		}
		return callbacks.onUnknownMarkerRequest?.() ?? false;
	};
}

/** The finding each editor last activated, to tell apart findings that share one range. */
const lastActivated = new WeakMap<EditorView, Diagnostic>();

function activateDiagnostic(
	view: EditorView,
	callbacks: LyricEditorCallbacks,
	diagnostic: Diagnostic,
	intent: 'navigate' | 'fix'
): true {
	view.dispatch({
		selection: { anchor: diagnostic.from, head: diagnostic.to },
		scrollIntoView: true
	});
	lastActivated.set(view, diagnostic);
	if (callbacks.onDiagnosticActivateIntent) {
		callbacks.onDiagnosticActivateIntent(diagnostic, intent);
	} else {
		callbacks.onDiagnosticActivate(diagnostic);
	}
	return true;
}

/**
 * Move to the next or previous finding, wrapping at either end.
 *
 * Exported for the same reason `openAvailableFix` is: `Mod-Shift-.` answers
 * from the whole window, bound in `create-editor.ts` beside its unshifted
 * sibling, and the window running this same command is what keeps the two ways
 * in from meaning different things.
 */
export function navigateDiagnostic(
	callbacks: LyricEditorCallbacks,
	direction: 1 | -1
): (view: EditorView) => boolean {
	return (view) => {
		if (composing(view)) {
			return true;
		}
		const diagnostics = [...diagnosticsForState(view.state)].sort(
			(left, right) => left.from - right.from || left.to - right.to
		);
		if (diagnostics.length === 0) {
			return refuse(callbacks, 'No diagnostics.');
		}

		// A selected finding steps by its place in the list, so one that overlaps it, touches it
		// or shares its range still gets its turn.
		const { from, to, head: position } = view.state.selection.main;
		const last = lastActivated.get(view);
		const isSelected = (candidate: Diagnostic) => candidate.from === from && candidate.to === to;
		const exact = diagnostics.findIndex(
			(candidate) =>
				isSelected(candidate) &&
				candidate.ruleId === last?.ruleId &&
				candidate.message === last.message
		);
		const current = exact === -1 ? diagnostics.findIndex(isSelected) : exact;
		if (current !== -1) {
			const next = diagnostics.at((current + direction) % diagnostics.length);
			return next ? activateDiagnostic(view, callbacks, next, 'navigate') : true;
		}
		const diagnostic =
			direction === 1
				? (diagnostics.find((candidate) => candidate.from > position) ?? diagnostics[0])
				: ([...diagnostics].reverse().find((candidate) => candidate.to < position) ??
					diagnostics.at(-1));
		return diagnostic ? activateDiagnostic(view, callbacks, diagnostic, 'navigate') : true;
	};
}

/**
 * Open the nearest fixable finding with its actions focused: `Mod-.`.
 *
 * Exported because the keystroke answers from the whole window, not only from
 * the caret: `create-editor.ts` binds it beside its window-level `Mod-F` and
 * runs this same command, so the two ways in cannot come to mean different
 * things. It is taught on the diagnostic row, which lives in the panel (where
 * the caret is not), so an editor-only binding answered in the wrong half of
 * the loop, exactly as the transport keys once did.
 */
export function openAvailableFix(callbacks: LyricEditorCallbacks): (view: EditorView) => boolean {
	return (view) => {
		if (composing(view)) {
			return true;
		}
		const position = view.state.selection.main.head;
		const diagnostics = sortDiagnostics(
			diagnosticsForState(view.state).filter(
				(diagnostic) => diagnostic.fixes && diagnostic.fixes.length > 0
			)
		);
		const diagnostic =
			diagnostics.find((candidate) => candidate.from <= position && candidate.to >= position) ??
			diagnostics[0];
		if (!diagnostic) {
			return refuse(callbacks, 'No fixes are available at the current position.');
		}
		return activateDiagnostic(view, callbacks, diagnostic, 'fix');
	};
}

function dismissDiagnostic(callbacks: LyricEditorCallbacks): () => boolean {
	return () => callbacks.onDiagnosticDismiss?.() ?? false;
}

/**
 * Anchor this line to where the audio is now, replacing whatever was there.
 *
 * The keyboard's way to time a single line, and the way to correct one sync mode
 * got wrong without starting another run over the whole song.
 */
function anchorCurrentLine(callbacks: LyricEditorCallbacks): (view: EditorView) => boolean {
	return (view) => {
		if (composing(view)) return true;
		const time = callbacks.onRequestMediaTime?.();
		if (time === undefined || !Number.isFinite(time)) {
			return refuse(callbacks, 'Attach audio before anchoring a line to it.');
		}
		view.dispatch({
			effects: anchorLineEffect.of({ pos: view.state.selection.main.head, time })
		});
		return announce(callbacks, `Line anchored at ${formatAnchorTime(time)}.`);
	};
}

/**
 * Select the next or previous `[?]`, wrapping at either end, so typing answers
 * it. Only the caret moves: `Ctrl-Alt-Enter` plays the gap it lands on.
 */
function goToUnclearLyric(
	callbacks: LyricEditorCallbacks,
	direction: 1 | -1
): (view: EditorView) => boolean {
	return (view) => {
		if (composing(view)) return true;
		const lyrics = findUnclearLyrics(view.state.doc.toString());
		if (lyrics.length === 0) return refuse(callbacks, 'No [?] in the lyrics.');
		const { from, to } = view.state.selection.main;
		const beyond =
			direction === 1
				? lyrics.findIndex((lyric) => lyric.from >= to)
				: lyrics.findLastIndex((lyric) => lyric.to <= from);
		const index = beyond === -1 ? (direction === 1 ? 0 : lyrics.length - 1) : beyond;
		const lyric = lyrics[index]!;
		view.dispatch({
			selection: { anchor: lyric.from, head: lyric.to },
			scrollIntoView: true
		});
		return announce(
			callbacks,
			`Unclear lyric ${index + 1} of ${lyrics.length}, line ${lyric.line}.`
		);
	};
}

/**
 * Play from the caret's line, or from the nearest timed line above it. An
 * untimed line with a `[?]` plays from where that marker was written.
 *
 * Nothing about the document moves, not the caret, not the scroll position.
 * The only thing that happens is that the audio goes somewhere. It used to
 * answer only for the caret's own line, which made the chord a refusal on most
 * of a part-timed song: the caret is usually a line or two past the last timed
 * line, and "play the passage I am in" is what the press means.
 */
function playFromCurrentLine(callbacks: LyricEditorCallbacks): (view: EditorView) => boolean {
	return (view) => {
		if (composing(view)) return true;
		const { head } = view.state.selection.main;
		const time = unclearTimeAt(view.state, head) ?? anchorTimeAtOrAbove(view.state, head);
		if (time === undefined) {
			return refuse(callbacks, 'No timed line at or above the caret.');
		}
		callbacks.onSeekMedia?.(time);
		return announce(callbacks, `Playing from ${formatAnchorTime(time)}.`);
	};
}

/**
 * LyricLint commands precede standard CodeMirror editing/history bindings.
 * Callers may place explicit overrides first.
 */
export function lyricLintKeymap(
	callbacks: LyricEditorCallbacks,
	overrides: readonly KeyBinding[] = []
): KeyBinding[] {
	return [
		...overrides,
		// `Alt-p` has never fired on macOS. Option+P types a character there, so
		// CodeMirror's dispatcher refuses the base-key fallback for Alt held without
		// Ctrl or Cmd and nothing matches, the same trap the transport below
		// documents at length, and `Ctrl-Alt` is the same answer to it: the one
		// modifier span free on both platforms. The old key stays as the alias
		// Windows and Linux have been pressing all along.
		{ key: 'Ctrl-Alt-p', run: assignPerformers(callbacks), preventDefault: true },
		{ key: 'Alt-p', run: assignPerformers(callbacks), preventDefault: true },
		{ key: 'Mod-Shift-h', run: insertSection(callbacks), preventDefault: true },
		// `Mod-Shift-L` arms the local exception, the same press as the link
		// card's `Edit this section only` button. It used to open the link picker, and a
		// whole card arriving under a keystroke read as the workbench doing
		// something nobody asked; the picker's ways in are its own surfaces now,
		// the `⇄` marker and the diagnostic's guided action. `Mod-Shift` and
		// deliberately not the `Ctrl-Alt` family the rest of these live in:
		// `Ctrl-Alt-L` is the transport's forward key, bound to the window, and
		// two implementations of one keystroke is how every nudge came to fire
		// twice. The old `Ctrl-Alt-H` went with the swap rather than staying as an
		// alias: two chords for one command is a legend, and this one is taught
		// where it is pressed.
		{ key: 'Mod-Shift-l', run: typeOnlyInLinkedSection(callbacks), preventDefault: true },
		// The receipt's `Keep only here`, pressed without leaving the lyrics. Its
		// own chord and not `Mod-Shift-L`: that one arms a mode for the keys to
		// come, and a key that sometimes also took the last edit out of two other
		// sections would be the hidden consequence the receipt exists to end.
		// `Ctrl-Alt-H` is free again since the mode moved off it, and `H` is "here".
		{
			key: 'Ctrl-Alt-h',
			run: (view) => (composing(view) ? true : keepLinkedEditHere(view)),
			preventDefault: true
		},
		// `Ctrl-Alt-U` for the unknown marker, in the same family as the anchor
		// pair below and free on both platforms. Deliberately no
		// `preventDefault: true`: that option prevents the default even when the
		// command returns *false*, and this one returns false whenever no shell is
		// listening, which would swallow the keystroke in an editor that had not
		// bound it at all. Returning true already prevents the default.
		{ key: 'Ctrl-Alt-u', run: insertUnknownMarker(callbacks) },
		// For the keyboards where AltGr+U types a letter (`ú`, or the Polish `€`).
		// Windows reports Ctrl with Alt as that same AltGr, so the letter wins and
		// the marker needs a key of its own, as `Alt-p` is for performers.
		{ key: 'Alt-u', run: insertUnknownMarker(callbacks) },
		// `B` for the blanks the marker above leaves, forward and, shifted, back.
		// `G` is taken: `Mod-Alt-g` is go to line, the same chord off the Mac.
		{ key: 'Ctrl-Alt-b', run: goToUnclearLyric(callbacks, 1), preventDefault: true },
		{ key: 'Ctrl-Alt-Shift-b', run: goToUnclearLyric(callbacks, -1), preventDefault: true },
		// F7 through F9 belong to the transport. F2 and Shift-F2 keep diagnostic
		// navigation on the function row without asking one key to mean two things.
		// `.` and `,` remain the cross-platform primaries because they are adjacent
		// on US and Nordic layouts and `.` already means "diagnostic" through
		// `Mod-.` below.
		{ key: 'Ctrl-Alt-.', run: navigateDiagnostic(callbacks, 1), preventDefault: true },
		// One modifier up from `Mod-.`: the chord that opens the nearest fix,
		// shifted, walks the findings instead, and it wraps, because a "next"
		// that dead-ends on the last row is a press that reads as broken.
		{ key: 'Mod-Shift-.', run: navigateDiagnostic(callbacks, 1), preventDefault: true },
		{ key: 'Ctrl-Alt-,', run: navigateDiagnostic(callbacks, -1), preventDefault: true },
		{ key: 'F2', run: navigateDiagnostic(callbacks, 1), preventDefault: true },
		{ key: 'Shift-F2', run: navigateDiagnostic(callbacks, -1), preventDefault: true },
		{ key: 'Mod-.', run: openAvailableFix(callbacks), preventDefault: true },
		// The transport triad (`Ctrl-Alt-J`, `K`, `L`) is deliberately *not* here.
		// It is bound to the window in `ui/state/media-shortcuts.ts`, because the
		// tape is most wanted when the caret has left the document. Binding it in
		// both places would double every nudge.
		//
		// The two anchor commands stay, in the same Ctrl-Alt family because they are
		// pressed in the same breath as the transport, and here because each needs
		// the caret's own line. `M` marks; `Enter` goes.
		{ key: 'Ctrl-Alt-m', run: anchorCurrentLine(callbacks), preventDefault: true },
		{ key: 'Ctrl-Alt-Enter', run: playFromCurrentLine(callbacks), preventDefault: true },
		// With audio attached, keep local editing active and let Escape reach the
		// transport. Without audio, Escape can still turn the section mode off.
		{
			key: 'Escape',
			run: (view) =>
				callbacks.onRequestMediaTime?.() === undefined &&
				(cancelConversionSectionLocal(view) || cancelTypeOnlyHere(view))
		},
		{ key: 'Escape', run: dismissDiagnostic(callbacks) },
		...defaultKeymap,
		...historyKeymap
	];
}
