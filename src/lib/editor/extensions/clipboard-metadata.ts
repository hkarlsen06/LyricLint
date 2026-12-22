// Rules: docs/subsystems/editor.md. Read it before changing this file, and update it with any behavior change.
import type { EditorState, Extension } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { isSectionHeaderLine, parseDocument } from '#lib/core/parser.js';
import { recognizedSectionHeaders, sectionTypeForName } from '#lib/conversion/section-types.js';
import { looksLikeLrc } from '#lib/core/read-lrc.js';
import { canRetainSectionHeader } from '#lib/conversion/section-placement.js';
import { contentOffset } from '#lib/conversion/projection.js';
import { annotationSpansFor } from './annotation-spans.js';
import type {
	LineAnchor,
	LinkHole,
	LinkPassageOccurrence,
	SectionLink,
	TextRange
} from '#lib/core/types.js';
import type { ProfileId } from '#lib/profiles/types.js';
import { validateLinkPassages } from '#lib/core/link-record.js';
import {
	clipboardHtml,
	lineStartOffsets,
	metadataFromClipboardHtml
} from '../clipboard-metadata.js';
import type { ClipboardLink, ClipboardMetadata } from '../clipboard-metadata.js';
import { sectionBodyRange } from '../section-links.js';
import { voicesInRange, type ArrivingVoice } from '#lib/performers/legend-cleanup.js';
import { editorCallbacksField, parsedDocumentForState } from './editor-state.js';
import { arrivingVoices } from './legend-cleanup.js';
import { anchorLineEffect, lineAnchorsFor } from './line-anchors.js';
import { pastedSectionMetadata, sectionLinksFor, setSectionLinkEffect } from './section-links.js';
import { setSectionLinksEffect } from './section-links.js';
import { setLineAnchorsEffect } from './line-anchors.js';
import { conversionForState, importEditorState, profileForState } from './conversion-state.js';
import {
	profileProjection,
	setConversionStateEffect,
	type ConversionState
} from './conversion-effects.js';
import { sliceDocument, pasteDocument } from '#lib/conversion/clipboard.js';
import { importDocument } from '#lib/conversion/import.js';
import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import {
	clipboardReviewField,
	clipboardReviewHistory,
	clipboardReviewFor,
	setClipboardReviewEffect,
	type PendingClipboardReview
} from './clipboard-review.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import { editorContextField } from './editor-state.js';

/**
 * The legend voices of the styled passages in `[from, to)`: for each styled
 * slot, the group that names it in the header of the section the range sits
 * in. The header is not in the copy, so the copy carries them beside its text.
 * A Musixmatch draft has no legend to read.
 */
function carriedVoices(state: EditorState, from: number, to: number): ArrivingVoice[] | undefined {
	if (profileForState(state) === 'musixmatch') return undefined;
	return voicesInRange(parsedDocumentForState(state), from, to);
}

/** The annotation a text paste hands its carried voices to legend cleanup with. */
function voicesOf(metadata: ClipboardMetadata) {
	return metadata.voices ? [arrivingVoices.of(metadata.voices)] : [];
}

/**
 * What a copy of `[from, to)` carries beside its text, or `undefined` for a
 * copy that is only text, which is most of them, and which is deliberately
 * left to CodeMirror's own handler so this extension cannot drift from the
 * default copy by so much as a line separator.
 *
 * Anchors travel for every fragment line that holds one. Links travel only
 * where the group is wholly inside the copy: a member's header line has to
 * start inside the fragment and its whole body has to end there, because a
 * link is re-seated by line arithmetic on the other side and a section the
 * paste only has half of has no lines to seat it on. Members outside the copy
 * are dropped and the survivors carry on (the same rule deleting a linked
 * section follows), and fewer than two survivors is not a link.
 */
function metadataForRange(
	state: EditorState,
	from: number,
	to: number
): ClipboardMetadata | undefined {
	const voices = carriedVoices(state, from, to);
	const converted = conversionForState(state);
	if (converted && !converted.recovery) {
		const fragment = sliceDocument(converted.envelope.model, converted.projection, { from, to });
		if (fragment.ok) {
			const conversion = createConversionEnvelope(
				fragment.value,
				converted.envelope.profile,
				converted.envelope.policyVersions
			);
			const referenced = new Set(fragment.value.voices.flatMap((voice) => voice.performerIds));
			const performers = (state.field(editorContextField, false)?.performers ?? []).filter(
				(performer) => referenced.has(performer.id)
			);
			const rich: ClipboardMetadata = {
				lines: state.sliceDoc(from, to).split('\n').length,
				anchors: [],
				links: [],
				conversion,
				performers: performers.map((performer) => ({
					...performer,
					aliases: [...performer.aliases]
				}))
			};
			// Read only where the fragment cannot be attached and the paste
			// falls back to its text.
			if (voices) rich.voices = voices;
			return rich;
		}
		// A partial delimiter cannot carry somebody else's hidden metadata.
		return undefined;
	}
	const doc = state.doc;
	const firstLine = doc.lineAt(from).number;
	const lastLine = doc.lineAt(to).number;
	// A copy ending exactly at a line's start carries the newline before it and
	// an empty final fragment line, which the count states, and which no anchor
	// below may claim, because none of that line's text came along.
	const includesLine = (line: number): boolean => line < lastLine || to > doc.line(lastLine).from;

	const anchors = lineAnchorsFor(state)
		.filter(
			(anchor) => anchor.line >= firstLine && anchor.line <= lastLine && includesLine(anchor.line)
		)
		.map((anchor) => ({ line: anchor.line - firstLine, time: anchor.time }));

	const links: ClipboardLink[] = [];
	const parsed = parsedDocumentForState(state);
	for (const link of sectionLinksFor(state)) {
		const kept: { line: number; lastBodyLine: number }[] = [];
		for (const headerLine of link.lines) {
			const header = doc.line(headerLine);
			// Starting *at* the fragment's edge is the one way a header line can be
			// whole: a copy that begins mid-line carries only that line's tail, and
			// a header missing its opening bracket is not a header on the far side.
			if (header.from < from) continue;
			const body = sectionBodyRange(parsed, header.from);
			if (!body || body.to > to) continue;
			kept.push({ line: headerLine, lastBodyLine: doc.lineAt(body.to).number });
		}
		if (kept.length < 2) continue;
		const holes = (link.holes ?? [])
			.filter((hole) =>
				kept.some((member) => hole.line >= member.line && hole.endLine <= member.lastBodyLine)
			)
			.map((hole) => ({
				line: hole.line - firstLine,
				column: hole.column,
				endLine: hole.endLine - firstLine,
				endColumn: hole.endColumn
			}));
		const carried: ClipboardLink = { lines: kept.map((member) => member.line - firstLine) };
		if (holes.length > 0) carried.holes = holes;
		const keptHeaders = new Set(kept.map((member) => member.line));
		const relative = (member: LinkPassageOccurrence): LinkPassageOccurrence => ({
			...member,
			headerLine: member.headerLine - firstLine,
			line: member.line - firstLine,
			endLine: member.endLine - firstLine
		});
		if (link.passages !== undefined) {
			carried.passages = link.passages.flatMap((passage) => {
				const members = passage.members.filter((member) => keptHeaders.has(member.headerLine));
				return members.length >= 2 ? [{ members: members.map(relative) }] : [];
			});
		}
		if (link.detached !== undefined) {
			carried.detached = link.detached
				.filter((member) => keptHeaders.has(member.headerLine))
				.map(relative);
		}
		links.push(carried);
	}

	if (anchors.length === 0 && links.length === 0 && !voices) return undefined;
	const legacy: ClipboardMetadata = { lines: lastLine - firstLine + 1, anchors, links };
	if (voices) legacy.voices = voices;
	return legacy;
}

/**
 * Whether the selection the browser is copying is the editor's own.
 *
 * A page-wide selection that reaches into the editor bubbles its copy event
 * through `.cm-content`, and CodeMirror's own handler steps aside for it by
 * exactly this test (the anchor of the live DOM selection), so this one has
 * to as well, or it would overwrite a copy of half the page with whatever the
 * editor's internal selection happened to be.
 */
function copiedSelectionIsOurs(view: EditorView): boolean {
	const selection = view.contentDOM.ownerDocument.getSelection();
	const anchor = selection?.anchorNode;
	if (!anchor) return false;
	return view.contentDOM.contains(anchor.nodeType === Node.TEXT_NODE ? anchor.parentNode : anchor);
}

/**
 * Own the copy where there is something to carry.
 *
 * Owning it outright rather than adding a flavor beside CodeMirror's, because
 * the built-in handler opens with `clearData()` and would wipe anything set
 * before it ran. The plain flavor is the selection's own slice, which for the
 * one shape this claims (a single non-empty range) is byte for byte what the
 * built-in writes; every other selection shape, and every copy with nothing to
 * carry, is left to CodeMirror untouched.
 *
 * With nothing selected CodeMirror copies the caret's whole line. That copy is
 * claimed only for the legend voices of the line's styled passages, and it
 * carries nothing else: the plain flavor is the line, the cut takes the line
 * and its break, and the paste lands it as a line, all as CodeMirror's own
 * line copy does.
 */
function claimCopy(event: ClipboardEvent, view: EditorView, cut: boolean): boolean {
	const { state } = view;
	if (!event.clipboardData || state.selection.ranges.length !== 1) return false;
	const selected = state.selection.main;
	if (!copiedSelectionIsOurs(view)) return false;
	const line = state.doc.lineAt(selected.head);
	const range = selected.empty ? line : selected;
	if (range.from === range.to) return false;
	let metadata: ClipboardMetadata | undefined;
	if (selected.empty) {
		const voices = carriedVoices(state, line.from, line.to);
		if (voices) metadata = { lines: 1, anchors: [], links: [], voices, linewise: true };
	} else {
		metadata = metadataForRange(state, range.from, range.to);
	}
	if (!metadata) return false;

	// The source rides only where the copy already carries something: it
	// qualifies the timings, and a copy that is only words stays an ordinary
	// copy. The shell answers for remote sources alone; a local file is a handle
	// only this browser can redeem.
	const hasSongDetails =
		metadata.anchors.length > 0 ||
		metadata.links.length > 0 ||
		(metadata.conversion?.model.lines.some((line) => line.time !== undefined) ?? false) ||
		(metadata.conversion?.model.links.length ?? 0) > 0;
	const media = hasSongDetails
		? state.field(editorCallbacksField, false)?.onRequestMediaSource?.()
		: undefined;
	const carried = media ? { ...metadata, media } : metadata;

	const text = state.sliceDoc(range.from, range.to);
	event.preventDefault();
	event.clipboardData.clearData();
	event.clipboardData.setData('text/plain', text);
	event.clipboardData.setData('text/html', clipboardHtml(text, carried));
	if (cut && !state.readOnly) {
		view.dispatch({
			changes: {
				from: range.from,
				to: selected.empty ? Math.min(state.doc.length, line.to + 1) : range.to,
				insert: ''
			},
			scrollIntoView: true,
			userEvent: 'delete.cut'
		});
	}
	return true;
}

/**
 * Re-seat the carried links on the lines the paste just landed.
 *
 * Through `setSectionLinkEffect`, one per group, exactly as the picker links
 * (a real change the history records and `onSectionLinksChanged` reports), and
 * never the restore effect, which is the draft being read back and is
 * deliberately invisible to the shell's save.
 *
 * It runs as its own transaction after the insert because a membership can only
 * be seated on positions that exist: the effect maps its headers through the
 * transaction's own changes, and a position inside text an insertion is still
 * creating is not reachable from the old document by any mapping.
 *
 * A header pasted into the middle of an existing line is not a header any
 * more, and the whole group stands down rather than one member at a time:
 * the members' runs correspond by ordinal, and a partial group would carry
 * another member's differences under the wrong words.
 *
 * A run is measured against the **fragment's** own lines, never the document's,
 * and one that does not fit them is dropped rather than clamped. Clamping to the
 * landed line is wrong in both directions: a paste into the middle of a line
 * leaves the document line longer than the fragment's at both ends, so an
 * overshooting column (which is only ever a payload lying about text it never
 * carried) would claim words that were already in the draft as a difference the
 * copy set aside. Dropping one is `readHole`'s own trade: the link is still good,
 * and a re-tick costs less than a difference drawn over somebody else's words.
 */
function applyLinks(
	view: EditorView,
	metadata: ClipboardMetadata,
	base: number,
	starts: readonly number[],
	text: string
): void {
	const { state } = view;
	const effects = [];

	// The line as the copy carried it: up to the break before the next one, which
	// is not part of it, and to the fragment's end for the last.
	const fragmentLineLength = (index: number): number | undefined => {
		const start = starts[index];
		if (start === undefined) return undefined;
		const next = starts[index + 1];
		return (next === undefined ? text.length : next - 1) - start;
	};
	for (const link of metadata.links) {
		const headers = link.lines.map((relative) => base + (starts[relative] ?? 0));
		const intact = headers.every((position) => {
			const line = state.doc.lineAt(position);
			return (
				line.from === position &&
				isSectionHeaderLine(line.text, {
					annotations: annotationSpansFor(state.doc),
					lineFrom: line.from
				})
			);
		});
		if (!intact) continue;
		if (link.passages !== undefined) {
			const validated = validateLinkPassages(link, link.lines, text.split('\n'), 0);
			const firstLandedLine = state.doc.lineAt(base).number;
			const absolute = (member: LinkPassageOccurrence): LinkPassageOccurrence => ({
				...member,
				headerLine: member.headerLine + firstLandedLine,
				line: member.line + firstLandedLine,
				endLine: member.endLine + firstLandedLine
			});
			const record: SectionLink = {
				lines: headers.map((header) => state.doc.lineAt(header).number),
				passages: (validated.passages ?? []).map((passage) => ({
					members: passage.members.map(absolute)
				}))
			};
			if (validated.detached !== undefined) record.detached = validated.detached.map(absolute);
			effects.push(setSectionLinkEffect.of({ headers, record }));
			continue;
		}
		const holes: LinkHole[] = [];
		for (const hole of link.holes ?? []) {
			const startLength = fragmentLineLength(hole.line);
			const endLength = fragmentLineLength(hole.endLine);
			if (startLength === undefined || endLength === undefined) continue;
			if (hole.column > startLength || hole.endColumn > endLength) continue;
			// Fragment coordinates land through `base` and the fragment's own line
			// starts, exactly as the anchors above do: a document line is a different
			// length from the fragment line inside it whenever a paste lands mid-line.
			const from = base + (starts[hole.line] ?? 0) + hole.column;
			const holeTo = base + (starts[hole.endLine] ?? 0) + hole.endColumn;
			if (from <= holeTo) {
				const start = state.doc.lineAt(from);
				const end = state.doc.lineAt(holeTo);
				holes.push({
					line: start.number,
					column: from - start.from,
					endLine: end.number,
					endColumn: holeTo - end.from
				});
			}
		}
		const record: SectionLink = { lines: headers.map((header) => state.doc.lineAt(header).number) };
		if (holes.length > 0) record.holes = holes;
		effects.push(setSectionLinkEffect.of({ headers, record }));
	}
	if (effects.length === 0) return;
	view.dispatch({ effects });
	state.field(editorCallbacksField, false)?.onSectionLinksChanged?.();
}

/**
 * The carried timings that still run forward at the paste site, in fragment
 * order.
 *
 * Anchors are absolute moments, so a copy is only keeping its times while
 * they stay ordered where they land: after the nearest anchor on a line wholly
 * before the pasted range and before the nearest anchor on a line wholly after
 * it, and strictly increasing among themselves. Anchors on lines the paste
 * overlaps are left out of both bounds: a replaced range's own timings go
 * with it, and an insertion splitting a line collides with that line's anchor
 * rather than ordering against it. Anything else is dropped while the words
 * still land; a re-tap costs less than a jump into the wrong verse.
 */
function chronologicalAnchors(
	state: EditorState,
	metadata: ClipboardMetadata,
	from: number,
	to: number
): ClipboardMetadata['anchors'] {
	const { prev, next } = timesAround(state, from, to);
	const ordered = [...metadata.anchors].sort((left, right) => left.line - right.line);
	const kept: ClipboardMetadata['anchors'] = [];
	let lower = prev;
	for (const anchor of ordered) {
		if (lower !== undefined && anchor.time <= lower) continue;
		if (next !== undefined && anchor.time >= next) continue;
		kept.push(anchor);
		lower = anchor.time;
	}
	return kept;
}

/** The latest time on a line above the range and the earliest on a line below it. */
function timesAround(state: EditorState, from: number, to: number) {
	let prev: number | undefined;
	let next: number | undefined;
	for (const anchor of lineAnchorsFor(state)) {
		const line = state.doc.line(anchor.line);
		if (line.to < from) {
			if (prev === undefined || anchor.time > prev) prev = anchor.time;
		} else if (line.from >= to) {
			if (next === undefined || anchor.time < next) next = anchor.time;
		}
	}
	return { prev, next };
}

/**
 * Put lyrics read from a timed file in place of `range`, with their times, as
 * one step of history of its own. The times keep to the paste rule above,
 * except that two lines of the file may share one: a duet or a translation
 * under its line is sung at the same moment.
 */
export function seatTimedLyrics(
	view: EditorView,
	range: TextRange,
	lyrics: { text: string; anchors: readonly LineAnchor[] }
) {
	const { state } = view;
	const { prev, next } = timesAround(state, range.from, range.to);
	const whole = range.from === 0 && range.to === state.doc.length;
	// A break at either edge of what was pasted parts it from its neighbours.
	const replaced = state.sliceDoc(range.from, range.to);
	const above = range.from > 0 && replaced.startsWith('\n') ? 1 : 0;
	const below = range.to < state.doc.length && replaced.endsWith('\n') ? 1 : 0;
	const insert = '\n'.repeat(above) + lyrics.text + '\n'.repeat(below);
	const starts = lineStartOffsets(insert);
	const seated = lyrics.anchors.filter(
		({ time }) => (prev === undefined || time > prev) && (next === undefined || time < next)
	);
	view.dispatch({
		changes: { from: range.from, to: range.to, insert },
		// Lyrics that arrive whole are read from the top, a passage from its end.
		selection: { anchor: whole ? 0 : range.from + insert.length },
		effects: seated.map(({ line, time }) =>
			anchorLineEffect.of({ pos: range.from + (starts[line - 1 + above] ?? 0), time })
		),
		annotations: isolateHistory.of('full'),
		scrollIntoView: true,
		userEvent: 'input.atomic'
	});
	return { unseated: lyrics.anchors.length - seated.length };
}

/**
 * A paste carrying our own flavor lands the text and its metadata; anything
 * else is handed back to CodeMirror untouched.
 *
 * The plain flavor is what is inserted (the HTML never reaches the document),
 * and the fragment's line count is checked against it first: a clipboard
 * manager that merged flavors from two copies would otherwise land timings
 * measured against somebody else's lines, and the honest answer to that is the
 * text alone, through the default path.
 *
 * A carried timing lands only where it still runs forward: pasting two timed
 * lines later into their own section would otherwise re-plant their earlier
 * moments behind a later anchor, and everything downstream reads anchors as
 * ordered. Timings that would arrive before the anchor above the paste or at
 * or past the anchor below it (or behind a carried timing before them) are
 * dropped while the words still land.
 */

function conversionForPaste(state: EditorState): ConversionState | undefined {
	const existing = conversionForState(state);
	if (existing) return existing;
	const imported = importEditorState(state);
	return imported.ok ? imported.value : undefined;
}

type Outcome = { ok: true } | { ok: false; message: string };

/** Read a passage of the document as another format, without changing anything yet. */
function interpretPassage(
	view: EditorView,
	sourceProfile: ProfileId,
	range: TextRange
):
	{ ok: true; pending: PendingClipboardReview; sections: number } | { ok: false; message: string } {
	if (view.state.readOnly || view.composing || conversionForState(view.state)?.recovery)
		return {
			ok: false,
			message: 'Finish or recover the current edit before interpreting a passage.'
		};
	if (
		!Number.isInteger(range.from) ||
		!Number.isInteger(range.to) ||
		range.from < 0 ||
		range.from >= range.to ||
		range.to > view.state.doc.length
	)
		return { ok: false, message: 'Select the passage whose source format you want to interpret.' };
	const text = view.state.doc.sliceString(range.from, range.to);
	const context = view.state.field(editorContextField, false);
	const imported = importDocument({
		text,
		profile: sourceProfile,
		language: context?.language,
		performers: context?.performers
	});
	if (!imported.ok) return { ok: false, message: imported.refusal.message };
	const referenced = new Set(imported.value.voices.flatMap((voice) => voice.performerIds));
	return {
		ok: true,
		sections: imported.value.sections.length,
		pending: {
			...range,
			text,
			conversion: createConversionEnvelope(imported.value, sourceProfile, profilePolicyVersions),
			performers: (context?.performers ?? []).filter((performer) => referenced.has(performer.id))
		}
	};
}

/** An explicit review action may convert the copied fragment into the receiving format. */
export function prepareInterpretation(
	view: EditorView,
	sourceProfile: ProfileId,
	range: TextRange
): Outcome {
	const interpreted = interpretPassage(view, sourceProfile, range);
	if (!interpreted.ok) return interpreted;
	view.dispatch({
		effects: setClipboardReviewEffect.of(interpreted.pending),
		annotations: isolateHistory.of('full')
	});
	return { ok: true };
}

/**
 * The passages a header conversion may take, last first.
 *
 * A passage is one recognized header line and the lyrics under it, up to the
 * next bracketed header of any kind; neighbours merge into one run. A passage
 * is left out when the draft already keeps something inside it (a section, an
 * annotation, a voice, a wording, a timing, a link), because the conversion
 * replaces what it reads and those would go with the text they sit on.
 */
function geniusHeaderRuns(view: EditorView, within?: TextRange) {
	const state = view.state;
	const language = state.field(editorContextField, false)?.language ?? 'und';
	const headers = parseDocument(state.doc.toString())
		.sections.flatMap((section) => (section.header ? [section.header] : []))
		.map((header) => ({
			from: state.doc.lineAt(header.from).from,
			recognized:
				canRetainSectionHeader(header) && sectionTypeForName(header.name, language) !== undefined
		}));
	const current = conversionForPaste(state);
	const model = current?.envelope.model;
	const anchored = lineAnchorsFor(state).map((anchor) => anchor.line);
	const linked = sectionLinksFor(state).flatMap((link) => link.lines);
	const untouched = (range: TextRange): boolean => {
		if (!current || !model) return false;
		const lower = contentOffset(current.projection, range.from, 1);
		const upper = contentOffset(current.projection, range.to, -1);
		const inside = (at: number) => lower <= at && at <= upper;
		const overlaps = (record: TextRange) => record.from < upper && lower < record.to;
		const firstLine = state.doc.lineAt(range.from).number;
		const lastLine = state.doc.lineAt(range.to).number;
		return !(
			model.sections.some((section) => inside(section.at)) ||
			model.markers.some((marker) => inside(marker.at)) ||
			[model.wrappers, model.forms, model.languageRanges, model.voices].some((records) =>
				records.some(overlaps)
			) ||
			model.decisions.some((decision) => 'from' in decision && overlaps(decision)) ||
			model.links.some(
				(link) =>
					link.holes.some(overlaps) ||
					link.detached?.some(overlaps) ||
					link.passages?.some((passage) => passage.members.some(overlaps))
			) ||
			[...anchored, ...linked].some((line) => firstLine <= line && line <= lastLine)
		);
	};
	const runs: TextRange[] = [];
	let kept = 0;
	for (let index = headers.length - 1; index >= 0; index--) {
		const header = headers[index]!;
		if (!header.recognized) continue;
		if (within && (header.from < within.from || header.from >= within.to)) continue;
		const range = { from: header.from, to: headers[index + 1]?.from ?? state.doc.length };
		if (!untouched(range)) kept++;
		else if (runs.at(-1)?.from === range.to) runs.at(-1)!.from = range.from;
		else runs.push(range);
	}
	return { runs, kept };
}

/**
 * Keep the recognized Genius headers this draft holds as lyric lines, with
 * their voices and annotations, as its own sections and details.
 *
 * The same commit as the previewed route, without the preview: it is asked for
 * by name, it reads only the passages under those headers, and the words in
 * them are not touched. Each run is one history step, and `steps` undos return
 * the exact bracketed lines. `kept` counts headers left alone because the
 * draft already keeps details inside their passage. `within` limits it to the
 * headers that start in one range, which is how a paste converts only itself.
 */
export function readGeniusFormatting(
	view: EditorView,
	within?: TextRange
):
	| { ok: true; sections: number; steps: number; kept: number }
	| { ok: false; message: string; kept: number } {
	const { runs, kept } = geniusHeaderRuns(view, within);
	if (!runs.length)
		return {
			ok: false,
			kept,
			message: kept
				? 'These headers sit among timings or details this draft already keeps, so they stay as lyric lines.'
				: 'No Genius section headers were found in these lyrics.'
		};
	let sections = 0;
	let steps = 0;
	for (const range of runs) {
		const interpreted = interpretPassage(view, 'genius', range);
		const applied = interpreted.ok ? applyPendingReview(view, interpreted.pending) : interpreted;
		if (!applied.ok) {
			if (steps) break;
			return { ...applied, kept };
		}
		sections += interpreted.ok ? interpreted.sections : 0;
		steps++;
	}
	return { ok: true, sections, steps, kept };
}

export function applyClipboardReview(view: EditorView): Outcome {
	const pending = clipboardReviewFor(view.state);
	if (!pending) return { ok: false, message: 'These copied details are no longer available.' };
	return applyPendingReview(view, pending);
}

function applyPendingReview(view: EditorView, pending: PendingClipboardReview): Outcome {
	if (view.state.readOnly || view.composing)
		return { ok: false, message: 'Finish the current edit before applying copied details.' };
	const current = conversionForPaste(view.state);
	if (!current || current.recovery)
		return {
			ok: false,
			message: 'Recover the document associations before applying copied details.'
		};
	const pasted = pasteDocument(
		current.envelope.model,
		current.projection,
		pending,
		pending.conversion.model,
		current.envelope.profile,
		pending.performers,
		view.state.field(editorContextField, false)?.performers
	);
	if (!pasted.ok) return { ok: false, message: pasted.refusal.message };
	const callbacks = view.state.field(editorCallbacksField, false);
	if (pasted.value.performers.length) callbacks?.onPerformersPasted?.(pasted.value.performers);
	const insert = pasted.value.changes[0]?.insert ?? '';
	view.dispatch({
		changes: pasted.value.changes,
		selection: { anchor: pending.from + insert.length },
		effects: [
			setConversionStateEffect.of({
				envelope: {
					...current.envelope,
					model: pasted.value.document,
					projectionText: pasted.value.projection.text
				},
				projection: pasted.value.projection
			}),
			setLineAnchorsEffect.of(pasted.value.projection.lineAnchors),
			setSectionLinksEffect.of(pasted.value.projection.sectionLinks),
			setClipboardReviewEffect.of(undefined)
		],
		annotations: [
			profileProjection.of(true),
			pastedSectionMetadata.of(true),
			isolateHistory.of('full')
		],
		scrollIntoView: true,
		userEvent: 'input.clipboard-review'
	});
	if (pending.media) callbacks?.onMediaSourcePasted?.(pending.media);
	return { ok: true };
}

export function dismissClipboardReview(view: EditorView): void {
	view.dispatch({ effects: setClipboardReviewEffect.of(undefined) });
}

/**
 * Lyrics pasted in another layout: Genius headers into a Musixmatch draft, or
 * the text of an LRC file into either.
 *
 * The paste itself is never touched: it lands exact, through CodeMirror's own
 * handler, as its own history step. What changes is that the shell hears about
 * it, with the range it landed in, because every `[Chorus: Mira]` is now a
 * lyric line Musixmatch does not allow. The shell converts those headers as a
 * second step, so one undo returns the exact pasted lines. An LRC file's times
 * come out of its lines and onto them the same way.
 */
function noteForeignPaste(data: DataTransfer, view: EditorView): void {
	const state = view.state;
	if (state.readOnly || state.selection.ranges.length !== 1) return;
	const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
	if (!text.includes('[')) return;
	const timed = looksLikeLrc(text);
	if (!timed) {
		if (profileForState(state) !== 'musixmatch') return;
		const language = state.field(editorContextField, false)?.language ?? 'und';
		if (!recognizedSectionHeaders(parseDocument(text), language)) return;
	}
	const from = state.selection.main.from;
	// After CodeMirror has applied the paste this handler declined. The range is
	// passed only while it still holds exactly what was pasted.
	setTimeout(() => {
		const to = from + text.length;
		if (to > view.state.doc.length || view.state.doc.sliceString(from, to) !== text) return;
		const callbacks = view.state.field(editorCallbacksField, false);
		if (timed) callbacks?.onTimedLyricsPasted?.({ from, to });
		else callbacks?.onGeniusFormattingPasted?.({ from, to });
	});
}

function claimPaste(event: ClipboardEvent, view: EditorView): boolean {
	const data = event.clipboardData;
	if (!data) return false;
	const metadata = metadataFromClipboardHtml(data.getData('text/html'));
	if (!metadata) {
		noteForeignPaste(data, view);
		return false;
	}
	if (view.state.readOnly || view.state.selection.ranges.length !== 1) return false;
	const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
	if (!text) return false;
	const starts = lineStartOffsets(text);
	if (starts.length !== metadata.lines) return false;

	const { from, to } = view.state.selection.main;
	if (metadata.linewise && !metadata.conversion && from === to) {
		// A line copied with nothing selected lands as a line of its own above
		// the caret's, which keeps its place in the line it was on.
		const insert = text + view.state.lineBreak;
		event.preventDefault();
		view.dispatch({
			changes: { from: view.state.doc.lineAt(from).from, insert },
			selection: { anchor: from + insert.length },
			annotations: voicesOf(metadata),
			scrollIntoView: true,
			userEvent: 'input.paste'
		});
		return true;
	}
	if (metadata.conversion) {
		const callbacks = view.state.field(editorCallbacksField, false);
		const foreign = metadata.conversion.profile !== profileForState(view.state);
		if (metadata.conversion.projectionText !== text) {
			callbacks?.onAnnouncement(
				'The copied details did not match the pasted lyrics. Only the text was pasted.'
			);
			return false;
		}
		const current = foreign ? conversionForState(view.state) : conversionForPaste(view.state);
		if (current && !current.recovery && !foreign) {
			const pasted = pasteDocument(
				current.envelope.model,
				current.projection,
				{ from, to },
				metadata.conversion.model,
				metadata.conversion.profile,
				metadata.performers,
				view.state.field(editorContextField, false)?.performers
			);
			if (pasted.ok) {
				event.preventDefault();
				if (pasted.value.performers.length)
					callbacks?.onPerformersPasted?.(pasted.value.performers);
				view.dispatch({
					changes: pasted.value.changes,
					selection: { anchor: from + text.length },
					effects: [
						setConversionStateEffect.of({
							envelope: {
								...current.envelope,
								model: pasted.value.document,
								projectionText: pasted.value.projection.text
							},
							projection: pasted.value.projection
						}),
						setLineAnchorsEffect.of(pasted.value.projection.lineAnchors),
						setSectionLinksEffect.of(pasted.value.projection.sectionLinks)
					],
					annotations: [profileProjection.of(true), pastedSectionMetadata.of(true)],
					scrollIntoView: true,
					userEvent: 'input.paste'
				});
				if (metadata.media) callbacks?.onMediaSourcePasted?.(metadata.media);
				return true;
			}
		}
		let review: PendingClipboardReview | undefined;
		if (foreign) {
			review = {
				from,
				to: from + text.length,
				text,
				conversion: metadata.conversion,
				performers: metadata.performers ?? []
			};
			if (metadata.media) review.media = metadata.media;
		}
		event.preventDefault();
		view.dispatch({
			changes: { from, to, insert: text },
			selection: { anchor: from + text.length },
			effects: setClipboardReviewEffect.of(review),
			annotations: [pastedSectionMetadata.of(true), ...voicesOf(metadata)],
			scrollIntoView: true,
			userEvent: 'input.paste'
		});
		callbacks?.onAnnouncement(
			foreign
				? 'Pasted exact lyrics. Review the copied details in Song before applying their different lyric format.'
				: 'Pasted exact lyrics. The copied details could not be attached safely at this position.'
		);
		return true;
	}
	// Positions are stated in the new document's coordinates, which is what the
	// anchor field reads its effect against: `from` plus an offset into the
	// insert is that position whether or not the paste landed mid-line.
	const anchors = chronologicalAnchors(view.state, metadata, from, to).map((anchor) =>
		anchorLineEffect.of({ pos: from + (starts[anchor.line] ?? 0), time: anchor.time })
	);
	// A copy that carried only voices says nothing about timings or links, so
	// it does not stand in for the link recovery a replacement paste gets.
	const onlyVoices =
		metadata.anchors.length === 0 && metadata.links.length === 0 && !metadata.media;
	event.preventDefault();
	view.dispatch({
		changes: { from, to, insert: text },
		selection: { anchor: from + text.length },
		effects: anchors,
		annotations: [...(onlyVoices ? [] : [pastedSectionMetadata.of(true)]), ...voicesOf(metadata)],
		scrollIntoView: true,
		userEvent: 'input.paste'
	});
	applyLinks(view, metadata, from, starts, text);
	// Handed to the shell rather than acted on, because attachment is the
	// shell's: whether this draft already has a song, and what a pending source
	// waits on, are decisions the editor has no standing in.
	if (metadata.media) {
		view.state.field(editorCallbacksField, false)?.onMediaSourcePasted?.(metadata.media);
	}
	return true;
}

/**
 * A copy carries its timings and links in a second flavor the plain text never
 * learns about; a paste of that flavor puts them back. Everything else (other
 * selection shapes, foreign clipboards, mismatched flavors) falls through to
 * CodeMirror's own handlers, because a clipboard this extension has no whole
 * answer for is one it must not stand in front of.
 */
export function clipboardMetadata(): Extension {
	return [
		clipboardReviewField,
		clipboardReviewHistory,
		EditorView.domEventHandlers({
			copy: (event, view) => claimCopy(event, view, false),
			cut: (event, view) => claimCopy(event, view, true),
			paste: (event, view) => claimPaste(event, view)
		})
	];
}
