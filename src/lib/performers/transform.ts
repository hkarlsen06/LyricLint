// Rules: docs/subsystems/performers.md and docs/subsystems/section-links.md. Read both before changing this file; `narrowEdit` is load-bearing for the link mirror.
import type {
	AssignmentBlockReason,
	AssignmentRequest,
	AtomicDocumentEdit,
	InsertSectionHeaderRequest,
	LegendAssignmentRequest,
	LyricLine,
	ParsedDocument,
	PerformerId,
	PerformerRecord,
	RemoveDifferentiationRequest,
	Section,
	SectionHeader,
	SerializedSelection,
	StyleSlot,
	SupportedStyleSpan,
	TextEdit,
	TextRange,
	UnknownVoiceRequest
} from '#lib/core/types.js';
import { legendRemovalRange } from '#lib/core/legend.js';
import { headerNameIsEmpty } from '#lib/core/parser.js';
import { joinLegendGroups, serializeLegend, styleTags } from '#lib/serialization/genius-markup.js';
import { allocateStyleSlot } from './allocation.js';
import { makeVoiceGroupKey } from './identity.js';
import { extractPerformers } from './import.js';
import { unaccountedStyledSlots, usedStyleSlots } from './legend-cleanup.js';
import {
	TOO_MANY_GROUP_OPTIONS,
	type AssignmentResult,
	type DocumentTransformResult
} from './types.js';

interface StyledPiece {
	text: string;
	slot: StyleSlot;
	selected: boolean;
}

interface RenderedLine {
	text: string;
	selectedFrom?: number;
	selectedTo?: number;
}

interface LineTransform {
	edit?: TextEdit;
	selectedFrom: number;
	selectedTo: number;
}

const STYLE_SLOTS: readonly StyleSlot[] = [1, 2, 3, 4];

/** Whether a slice of lyric carries anything actually sung: letters, marks, or digits. */
function hasSungText(text: string): boolean {
	return /[\p{L}\p{M}\p{N}]/u.test(text);
}

function orderedSelection(selection: SerializedSelection): TextRange {
	return {
		from: Math.min(selection.anchor, selection.head),
		to: Math.max(selection.anchor, selection.head)
	};
}

function trimWhitespaceRange(text: string, range: TextRange): TextRange {
	let from = range.from;
	let to = range.to;
	while (from < to && /\s/u.test(text[from] ?? '')) {
		from += 1;
	}
	while (to > from && /\s/u.test(text[to - 1] ?? '')) {
		to -= 1;
	}
	return { from, to };
}

function expandToGraphemeBoundaries(text: string, range: TextRange): TextRange {
	const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
	let expandedFrom = 0;
	let expandedTo = text.length;

	for (const segment of segmenter.segment(text)) {
		const start = segment.index;
		const end = start + segment.segment.length;
		if (start <= range.from && range.from < end) {
			expandedFrom = start;
		}
		if (start < range.to && range.to <= end) {
			expandedTo = end;
			break;
		}
		if (range.from === start) {
			expandedFrom = start;
		}
		if (range.to === start) {
			expandedTo = start;
			break;
		}
	}

	if (range.from === text.length) {
		expandedFrom = text.length;
	}
	if (range.to === text.length) {
		expandedTo = text.length;
	}
	return { from: expandedFrom, to: expandedTo };
}

function lyricBounds(section: Section): TextRange | undefined {
	const first = section.lines[0];
	const last = section.lines.at(-1);
	return first && last ? { from: first.from, to: last.to } : undefined;
}

function sectionForRange(sections: readonly Section[], range: TextRange): Section | undefined {
	return sections.find((section) => {
		const bounds = lyricBounds(section);
		return bounds && bounds.from <= range.from && range.to <= bounds.to;
	});
}

function lineAtCaret(section: Section, offset: number): LyricLine | undefined {
	return section.lines.find((line) => line.from <= offset && offset <= line.to);
}

function supportedSpans(line: LyricLine): SupportedStyleSpan[] {
	return line.styleSpans.filter((span): span is SupportedStyleSpan => !('unsupported' in span));
}

function supportedStyleChains(section: Section): SupportedStyleSpan[][] {
	const chains: SupportedStyleSpan[][] = [];
	const active = new Map<StyleSlot, SupportedStyleSpan[]>();

	for (const line of section.lines) {
		for (const span of supportedSpans(line)) {
			let chain = span.continuedFromPreviousLine === true ? active.get(span.slot) : undefined;
			if (!chain) {
				chain = [];
			}
			chain.push(span);

			if (span.continuesToNextLine) {
				active.set(span.slot, chain);
			} else {
				active.delete(span.slot);
				chains.push(chain);
			}
		}
	}

	return chains;
}

/** Keep a continued wrapper whole while rewriting it, including chains meeting on one line. */
function assignmentLines(text: string, section: Section): LyricLine[] {
	const mergedSpans = new Map<SupportedStyleSpan, SupportedStyleSpan | undefined>();
	for (const chain of supportedStyleChains(section)) {
		const first = chain[0];
		const last = chain.at(-1);
		if (!first || !last || chain.length < 2) continue;
		for (const span of chain) mergedSpans.set(span, undefined);
		mergedSpans.set(first, {
			from: first.from,
			to: last.to,
			contentFrom: first.contentFrom,
			contentTo: last.contentTo,
			slot: first.slot,
			rawTag: first.rawTag,
			closingTag: last.closingTag
		});
	}

	const lines: LyricLine[] = [];
	let pending: LyricLine[] = [];
	for (const line of section.lines) {
		pending.push(line);
		if (supportedSpans(line).some((span) => span.continuesToNextLine)) continue;
		const first = pending[0]!;
		lines.push({
			...line,
			from: first.from,
			text: text.slice(first.from, line.to),
			styleSpans: pending.flatMap((part) =>
				part.styleSpans.flatMap((span) =>
					!('unsupported' in span) && mergedSpans.has(span) ? (mergedSpans.get(span) ?? []) : span
				)
			)
		});
		pending = [];
	}
	return lines;
}

function removeSelectedDifferentiation(
	request: AssignmentRequest,
	section: Section,
	selection: TextRange
): AssignmentResult {
	if (
		section.lines.some(
			(line) =>
				line.from < selection.to &&
				selection.from < line.to &&
				line.styleSpans.some((span) => 'unsupported' in span)
		)
	) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const selectedChains: SupportedStyleSpan[][] = [];
	for (const chain of supportedStyleChains(section)) {
		const overlaps = chain.some((span) => span.from < selection.to && selection.from < span.to);
		if (!overlaps) {
			continue;
		}
		const fullySelected = chain.every(
			(span) =>
				span.contentFrom === span.contentTo ||
				(selection.from <= span.contentFrom && span.contentTo <= selection.to)
		);
		if (!fullySelected) {
			return { status: 'blocked', reason: 'invalid-range' };
		}
		selectedChains.push(chain);
	}

	const edits = selectedChains
		.flatMap((chain) =>
			chain.flatMap((span) => {
				const tagEdits: TextEdit[] = [];
				if (span.from < span.contentFrom) {
					tagEdits.push({ from: span.from, to: span.contentFrom, insert: '' });
				}
				if (span.contentTo < span.to) {
					tagEdits.push({ from: span.contentTo, to: span.to, insert: '' });
				}
				return tagEdits;
			})
		)
		.sort(compareEdits);
	const firstSpan = selectedChains[0]?.[0];
	if (edits.length === 0 || !firstSpan) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const mappedFrom = mapOriginalOffset(selection.from, edits);
	const mappedTo = mapOriginalOffset(selection.to, edits);
	const forwards = request.selection.anchor <= request.selection.head;
	return {
		status: 'applied',
		styleSlot: firstSpan.slot,
		edit: makeAtomicEdit(
			request.revision,
			request.text.length,
			edits,
			forwards ? { anchor: mappedFrom, head: mappedTo } : { anchor: mappedTo, head: mappedFrom }
		)
	};
}

function appendSplitPiece(
	pieces: StyledPiece[],
	text: string,
	sourceRange: TextRange,
	slot: StyleSlot,
	selection: TextRange,
	plainRanges: readonly TextRange[]
): void {
	const boundaries = [
		...new Set([
			sourceRange.from,
			sourceRange.to,
			selection.from,
			selection.to,
			...plainRanges.flatMap((range) => [range.from, range.to])
		])
	]
		.filter((offset) => sourceRange.from <= offset && offset <= sourceRange.to)
		.sort((left, right) => left - right);
	for (let index = 1; index < boundaries.length; index += 1) {
		const from = boundaries[index - 1]!;
		const to = boundaries[index]!;
		pieces.push({
			text: text.slice(from - sourceRange.from, to - sourceRange.from),
			slot: plainRanges.some((range) => range.from <= from && to <= range.to) ? 1 : slot,
			selected: selection.from <= from && to <= selection.to
		});
	}
}

function buildLinePieces(
	text: string,
	line: LyricLine,
	selection: TextRange,
	slotRemap?: ReadonlyMap<StyleSlot, StyleSlot>,
	plainRanges: readonly TextRange[] = []
): StyledPiece[] {
	const pieces: StyledPiece[] = [];
	let cursor = line.from;

	for (const span of supportedSpans(line)) {
		if (cursor < span.from) {
			appendSplitPiece(
				pieces,
				text.slice(cursor, span.from),
				{ from: cursor, to: span.from },
				1,
				selection,
				plainRanges
			);
		}
		appendSplitPiece(
			pieces,
			text.slice(span.contentFrom, span.contentTo),
			{ from: span.contentFrom, to: span.contentTo },
			slotRemap?.get(span.slot) ?? span.slot,
			selection,
			plainRanges
		);
		cursor = span.to;
	}

	if (cursor < line.to) {
		appendSplitPiece(
			pieces,
			text.slice(cursor, line.to),
			{ from: cursor, to: line.to },
			1,
			selection,
			plainRanges
		);
	}
	return pieces;
}

function retainedStyleSlots(text: string, section: Section, selection: TextRange): Set<StyleSlot> {
	const retained = new Set<StyleSlot>();
	for (const line of section.lines) {
		const lineSelection = trimWhitespaceRange(text, {
			from: Math.max(selection.from, line.from),
			to: Math.min(selection.to, line.to)
		});
		for (const piece of buildLinePieces(text, line, lineSelection)) {
			if (!piece.selected && piece.text.trim().length > 0) {
				retained.add(piece.slot);
			}
		}
	}
	return retained;
}

/** Whether every sung piece in the selection already carries one style slot. */
function selectionUsesSlot(
	text: string,
	section: Section,
	selection: TextRange,
	styleSlot: StyleSlot
): boolean {
	const selected = section.lines.flatMap((line) =>
		buildLinePieces(text, line, selection).filter(
			(piece) => piece.selected && hasSungText(piece.text)
		)
	);
	return selected.length > 0 && selected.every((piece) => piece.slot === styleSlot);
}

/**
 * Make room for a named voice at `styleSlot` by moving the contiguous run of
 * still-unknown voices after it down one slot. The move is an insertion, not a
 * swap: an unknown already after the first free slot keeps its identity and
 * styling, while every displaced unknown preserves its relative order.
 */
function unknownSlotInsertionRemap(
	section: Section,
	retainedSlots: ReadonlySet<StyleSlot>,
	styleSlot: StyleSlot
): Map<StyleSlot, StyleSlot> | undefined {
	const unknownSlots = new Set(unaccountedStyledSlots(section).map(({ slot }) => slot));
	const displaced: StyleSlot[] = [];
	let occupied: StyleSlot | undefined = styleSlot;
	while (occupied !== undefined && retainedSlots.has(occupied)) {
		if (!unknownSlots.has(occupied)) {
			return undefined;
		}
		displaced.push(occupied);
		occupied = occupied === 2 ? 3 : occupied === 3 ? 4 : undefined;
	}
	if (occupied === undefined) return undefined;

	const remap = new Map<StyleSlot, StyleSlot>();
	for (const slot of displaced) {
		if (slot === 2) remap.set(2, 3);
		if (slot === 3) remap.set(3, 4);
	}
	return remap;
}

function renderPieces(pieces: readonly StyledPiece[]): RenderedLine {
	const runs: { slot: StyleSlot; pieces: StyledPiece[] }[] = [];
	for (const piece of pieces) {
		if (piece.text.length === 0) {
			continue;
		}
		const previous = runs.at(-1);
		if (previous?.slot === piece.slot) {
			previous.pieces.push(piece);
		} else {
			runs.push({ slot: piece.slot, pieces: [piece] });
		}
	}
	// Only a space between two runs of one styled voice is still that voice's
	// passage: `<i>Hello</i> <i>there</i>` is one wrapper split in two, which
	// `performer.redundant-markup` would flag the moment it was written.
	for (let index = runs.length - 2; index > 0; index -= 1) {
		const [before, gap, after] = [runs[index - 1], runs[index], runs[index + 1]];
		if (
			before &&
			gap &&
			after &&
			gap.slot === 1 &&
			before.slot !== 1 &&
			before.slot === after.slot &&
			gap.pieces.every((piece) => /^[^\S\r\n]*$/u.test(piece.text))
		) {
			before.pieces.push(...gap.pieces, ...after.pieces);
			runs.splice(index, 2);
		}
	}

	let text = '';
	let selectedFrom: number | undefined;
	let selectedTo: number | undefined;

	for (const [index, run] of runs.entries()) {
		const content = run.pieces.map((piece) => piece.text).join('');
		// A newly split voice ends before the line break or space separating it
		// from the selection. Existing boundaries without selected words stay exact.
		const previous = runs[index - 1];
		const next = runs[index + 1];
		const leading =
			run.slot !== 1 && previous && (previous.pieces.at(-1)?.selected || run.pieces[0]?.selected)
				? content.length - content.trimStart().length
				: 0;
		const trailing =
			run.slot !== 1 && next && (run.pieces.at(-1)?.selected || next.pieces[0]?.selected)
				? content.length - content.trimEnd().length
				: 0;
		const end = Math.max(leading, content.length - trailing);
		const tags = leading === end ? { opening: '', closing: '' } : styleTags(run.slot);
		const contentOffset = (offset: number): number =>
			text.length +
			offset +
			(offset >= leading ? tags.opening.length : 0) +
			(offset > end ? tags.closing.length : 0);
		let offset = 0;

		for (const piece of run.pieces) {
			if (piece.selected) {
				selectedFrom ??= contentOffset(offset);
				selectedTo = contentOffset(offset + piece.text.length);
			}
			offset += piece.text.length;
		}
		text +=
			content.slice(0, leading) +
			tags.opening +
			content.slice(leading, end) +
			tags.closing +
			content.slice(end);
	}

	return { text, selectedFrom, selectedTo };
}

/**
 * The edit a rewrite actually makes, rather than the line it was computed over.
 *
 * A rendered line is built whole (every piece, styled or not, concatenated),
 * so the naive edit replaces the physical line even where the only difference is
 * an opening and a closing tag around five characters in the middle of it. That
 * is not merely wasteful: an edit's range is read as a claim about what the user
 * wrote over, and two features downstream act on it. `carryHoles` in
 * `extensions/section-links.ts` keeps a divergent run that a change is
 * *contained* in and destroys one a change merely *overlaps*, so a whole-line
 * claim ends the difference and mirrors an ad-lib that exists in one chorus
 * only into every other copy. Line anchors map the same way.
 *
 * So the common text at both ends stays put and the range covers what changed.
 * The trims are clamped to `keep`, the selected content's own span in the
 * rendered text, which is what `insertedOffset` measures the mapped selection
 * against. The caller's local offset stays valid because the edit can never
 * start after it or end before it. Neither trim is allowed to stop between the
 * halves of a surrogate pair.
 *
 * Exported for the section-link mirror, which makes the same overstated claim
 * from the other side: it writes a peer's whole shared run for one edit, and
 * a range read as "wrote over these lines" erases every line anchor in them.
 * That caller carries no mapped selection, so `keep` is optional.
 */
export function narrowEdit(
	from: number,
	original: string,
	insert: string,
	keep?: TextRange
): TextEdit {
	const isHighSurrogate = (unit: string | undefined): boolean =>
		unit !== undefined && unit >= '\uD800' && unit <= '\uDBFF';
	const isLowSurrogate = (unit: string | undefined): boolean =>
		unit !== undefined && unit >= '\uDC00' && unit <= '\uDFFF';

	let prefix = 0;
	const prefixLimit = Math.min(original.length, insert.length, keep?.from ?? Infinity);
	while (prefix < prefixLimit && original[prefix] === insert[prefix]) {
		prefix += 1;
	}
	// Either string, because the boundary is one position in both and the two
	// only agree up to it: the characters before `prefix` are equal by the loop
	// above, and the ones at it are exactly what stopped it. So `insert[prefix]`
	// can be an ordinary character while `original[prefix]` is the low half of a
	// pair, and a range starting there cuts that pair in the document being
	// edited rather than in the text going in.
	if (
		isHighSurrogate(insert[prefix - 1]) &&
		(isLowSurrogate(insert[prefix]) || isLowSurrogate(original[prefix]))
	) {
		prefix -= 1;
	}

	let suffix = 0;
	const suffixLimit = Math.min(
		original.length - prefix,
		insert.length - prefix,
		insert.length - (keep?.to ?? 0)
	);
	while (
		suffix < suffixLimit &&
		original[original.length - 1 - suffix] === insert[insert.length - 1 - suffix]
	) {
		suffix += 1;
	}
	// The mirror of the same reading, counted from the ends: the character *at*
	// the boundary is shared, and the one before it is where the two strings
	// part, so the high half can be `original`'s alone.
	if (
		isLowSurrogate(insert[insert.length - suffix]) &&
		(isHighSurrogate(insert[insert.length - suffix - 1]) ||
			isHighSurrogate(original[original.length - suffix - 1]))
	) {
		suffix -= 1;
	}

	return {
		from: from + prefix,
		to: from + original.length - suffix,
		insert: insert.slice(prefix, insert.length - suffix)
	};
}

function transformLine(
	text: string,
	line: LyricLine,
	selection: TextRange,
	styleSlot: StyleSlot,
	slotRemap?: ReadonlyMap<StyleSlot, StyleSlot>
): LineTransform | undefined {
	if (line.styleSpans.some((span) => 'unsupported' in span)) {
		return undefined;
	}
	let pieces = buildLinePieces(text, line, selection, slotRemap);
	if (pieces.some((piece) => piece.selected && piece.slot !== styleSlot)) {
		const plainRanges = parentheticalPlainRanges(text, selection);
		if (plainRanges.length > 0) {
			pieces = buildLinePieces(text, line, selection, slotRemap, plainRanges);
		}
	}
	const rendered = renderPieces(
		pieces.map((piece) => (piece.selected ? { ...piece, slot: styleSlot } : piece))
	);
	if (rendered.selectedFrom === undefined || rendered.selectedTo === undefined) {
		return undefined;
	}

	return {
		edit:
			rendered.text === line.text
				? undefined
				: narrowEdit(line.from, line.text, rendered.text, {
						from: rendered.selectedFrom,
						to: rendered.selectedTo
					}),
		selectedFrom: line.from + rendered.selectedFrom,
		selectedTo: line.from + rendered.selectedTo
	};
}

function combineLineTransforms(
	text: string,
	lineTransforms: readonly { line: LyricLine; transform: LineTransform }[],
	styleSlot: StyleSlot
): LineTransform | undefined {
	if (lineTransforms.length < 2 || styleSlot === 1) {
		return undefined;
	}
	const first = lineTransforms[0];
	const last = lineTransforms.at(-1);
	if (!first || !last) {
		return undefined;
	}

	const { opening, closing } = styleTags(styleSlot);
	let insert = '';
	let selectedFrom: number | undefined;
	let selectedTo: number | undefined;

	for (const [index, entry] of lineTransforms.entries()) {
		// A line transform's edit is narrowed to the span that changed, so the
		// rendered line has to be rebuilt around it: the offsets walked below are
		// line-relative, and reading them against the narrowed insert made every
		// line whose wrapper opens or closes mid-line (a selection ending
		// mid-line, or the rest of a section starting there) fail the boundary
		// check and drop the whole passage back to one wrapper per line.
		const edit = entry.transform.edit;
		let rendered = edit
			? entry.line.text.slice(0, edit.from - entry.line.from) +
				edit.insert +
				entry.line.text.slice(edit.to - entry.line.from)
			: entry.line.text;
		let localFrom = entry.transform.selectedFrom - entry.line.from;
		let localTo = entry.transform.selectedTo - entry.line.from;

		if (
			rendered.slice(localFrom - opening.length, localFrom) !== opening ||
			rendered.slice(localTo, localTo + closing.length) !== closing
		) {
			return undefined;
		}

		if (index > 0) {
			rendered = rendered.slice(0, localFrom - opening.length) + rendered.slice(localFrom);
			localFrom -= opening.length;
			localTo -= opening.length;
		}
		if (index < lineTransforms.length - 1) {
			rendered = rendered.slice(0, localTo) + rendered.slice(localTo + closing.length);
		}

		if (index > 0) {
			const previous = lineTransforms[index - 1];
			if (!previous) {
				return undefined;
			}
			insert += text.slice(previous.line.to, entry.line.from);
		}
		const outputFrom = insert.length;
		if (index === 0) {
			selectedFrom = first.line.from + outputFrom + localFrom;
		}
		if (index === lineTransforms.length - 1) {
			selectedTo = first.line.from + outputFrom + localTo;
		}
		insert += rendered;
	}

	if (selectedFrom === undefined || selectedTo === undefined) {
		return undefined;
	}
	return {
		edit: narrowEdit(first.line.from, text.slice(first.line.from, last.line.to), insert, {
			from: selectedFrom - first.line.from,
			to: selectedTo - first.line.from
		}),
		selectedFrom,
		selectedTo
	};
}

interface RawLegendGroup {
	raw: string;
	styleSlot: StyleSlot;
}

function serializeRawGroups(groups: readonly RawLegendGroup[]): string {
	return joinLegendGroups(
		[...groups].sort((left, right) => left.styleSlot - right.styleSlot).map((group) => group.raw)
	);
}

function headerLegendEdit(
	section: Section,
	groups: readonly RawLegendGroup[]
): TextEdit | undefined {
	const header = section.header;
	if (!header) {
		return undefined;
	}

	const legend = serializeRawGroups(groups);
	if (header.legendRange) {
		return {
			from: header.legendRange.from,
			to: header.legendRange.to,
			insert: legend
		};
	}

	const insertionPoint = header.closed ? header.to - 1 : header.to;
	return { from: insertionPoint, to: insertionPoint, insert: `: ${legend}` };
}

/** Whether the `(` at `from` is matched by the `)` at `to - 1`. */
function enclosesOneParenthesisPair(text: string, range: TextRange): boolean {
	let depth = 0;
	for (let index = range.from; index < range.to; index += 1) {
		if (text[index] === '(') {
			depth += 1;
		} else if (text[index] === ')') {
			depth -= 1;
			if (depth === 0) {
				return index === range.to - 1;
			}
		}
	}
	return false;
}

/** Recognize the same complete ad-lib whether the selection includes either parenthesis. */
function selectionParenthetical(text: string, range: TextRange): TextRange | undefined {
	let { from, to } = range;
	if (text[from] !== '(') {
		while (from > 0 && /[^\S\r\n]/u.test(text[from - 1]!)) from -= 1;
	}
	if (text[to - 1] !== ')') {
		while (to < text.length && /[^\S\r\n]/u.test(text[to]!)) to += 1;
	}
	if (text[from] !== '(' && text[from - 1] === '(') from -= 1;
	if (text[to - 1] !== ')' && text[to] === ')') to += 1;
	return text[from] === '(' &&
		text[to - 1] === ')' &&
		enclosesOneParenthesisPair(text, { from, to }) &&
		hasSungText(text.slice(from + 1, to - 1))
		? { from, to }
		: undefined;
}

/** A complete reassigned ad-lib leaves its parentheses and adjacent spaces plain. */
function parentheticalPlainRanges(text: string, selection: TextRange): TextRange[] {
	const parenthetical = selectionParenthetical(text, selection);
	if (!parenthetical) return [];
	let { from, to } = parenthetical;
	for (;;) {
		while (from > 0 && /\s/u.test(text[from - 1]!)) from -= 1;
		while (to < text.length && /\s/u.test(text[to]!)) to += 1;
		if (text[from - 1] !== '(' || text[to] !== ')') break;
		from -= 1;
		to += 1;
	}
	return [
		{ from, to: selection.from },
		{ from: selection.to, to }
	];
}

/**
 * A selection that is exactly one parenthetical assigns the words inside it.
 * The reviewed guide keeps parentheses outside performer formatting:
 * `(<i>Yeah</i>)`, never `<i>(Yeah)</i>`, so wrapping from the parens outward
 * would write the very shape `performer.parenthetical-boundary` flags, and the
 * picker's own output must not argue with the linter.
 */
function shrinkInsideParentheses(text: string, range: TextRange): TextRange {
	let current = range;
	while (
		current.to - current.from >= 2 &&
		text[current.from] === '(' &&
		text[current.to - 1] === ')' &&
		enclosesOneParenthesisPair(text, current) &&
		hasSungText(text.slice(current.from + 1, current.to - 1))
	) {
		current = trimWhitespaceRange(text, { from: current.from + 1, to: current.to - 1 });
	}
	return current;
}

const STYLE_TAG = /^<\/?[ib]>$/u;

/** The style tag the offset sits strictly inside, if any (`</i` of `</i>`). */
function enclosingTag(text: string, offset: number): TextRange | undefined {
	const open = text.lastIndexOf('<', offset - 1);
	const close = open === -1 ? -1 : text.indexOf('>', open);
	return close >= offset && STYLE_TAG.test(text.slice(open, close + 1))
		? { from: open, to: close + 1 }
		: undefined;
}

/** The HTML entity (`&amp;`) the offset sits strictly inside, if any. */
function enclosingEntity(text: string, offset: number): TextRange | undefined {
	const from = text.lastIndexOf('&', offset - 1);
	if (from === -1 || offset - from > 10) return undefined;
	const match = /^&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/iu.exec(text.slice(from, from + 12));
	return match && from + match[0].length > offset
		? { from, to: from + match[0].length }
		: undefined;
}

/**
 * Whitespace and style tags at either end are not what a selection means: a
 * drag that starts on `</i> ` or stops on `</i` writes what the same visible
 * words write. Ends inside a tag step out of it first.
 */
function trimMarkupRange(text: string, range: TextRange): TextRange {
	// An entity is one character: an end inside it takes the whole of it.
	let from =
		enclosingTag(text, range.from)?.to ?? enclosingEntity(text, range.from)?.from ?? range.from;
	let to = enclosingTag(text, range.to)?.from ?? enclosingEntity(text, range.to)?.to ?? range.to;
	for (;;) {
		const trimmed = trimWhitespaceRange(text, { from, to });
		({ from, to } = trimmed);
		const lead = /^<\/?[ib]>/u.exec(text.slice(from, to));
		const trail = /<\/?[ib]>$/u.exec(text.slice(from, to));
		if (lead) from += lead[0].length;
		else if (trail) to -= trail[0].length;
		else return { from, to: Math.max(from, to) };
	}
}

/**
 * Keep an assignment from splitting an annotation link, `[fragment](id)`, whose
 * wrapper has to survive intact. An end inside the `](id)` tail grows to the
 * whole link (or, for a start, steps past it); a range that holds part of a
 * fragment and reaches outside the link grows to the whole link.
 */
function fitAnnotations(document: ParsedDocument, range: TextRange): TextRange {
	let { from, to } = range;
	for (const annotation of document.annotations) {
		if (annotation.fragmentRange.to <= from && from < annotation.to) from = annotation.to;
		if (annotation.fragmentRange.to < to && to < annotation.to) to = annotation.to;
		if (annotation.from < to && to <= annotation.fragmentRange.from) to = annotation.from;
		if (annotation.from < from && from <= annotation.fragmentRange.from)
			from = annotation.fragmentRange.from;
	}
	if (to <= from) return { from, to: from };
	for (const annotation of document.annotations) {
		const startsInside = annotation.from < from && from < annotation.to;
		const endsInside = annotation.from < to && to < annotation.to;
		if (startsInside !== endsInside) {
			from = Math.min(from, annotation.from);
			to = Math.max(to, annotation.to);
		}
	}
	return { from, to };
}

/** Why a selection names no assignable range, in the words the result reports. */
type SelectionRefusal = 'empty-selection' | 'whitespace-selection';

/** Whether normalizing a selection refused it rather than answering with a range. */
function isSelectionRefusal(
	normalized: TextRange | SelectionRefusal
): normalized is SelectionRefusal {
	return typeof normalized === 'string';
}

/**
 * The range an assignment actually acts on: a collapsed caret grows to its whole
 * line, surrounding whitespace comes off, and the ends land on grapheme
 * boundaries. Shared with `assignmentNeedsSectionVoice`, so the question the
 * picker asks is asked about the same text the edit would rewrite.
 */
function normalizeSelection(
	document: ParsedDocument,
	selection: SerializedSelection
): TextRange | SelectionRefusal {
	let range = orderedSelection(selection);
	if (range.from === range.to) {
		const caretSection = document.sections.find((section) => lineAtCaret(section, range.from));
		const line = caretSection && lineAtCaret(caretSection, range.from);
		if (!line) {
			return 'empty-selection';
		}
		range = { from: line.from, to: line.to };
	}

	range = fitAnnotations(document, trimMarkupRange(document.text, range));
	if (range.from === range.to) {
		return 'whitespace-selection';
	}
	range = shrinkInsideParentheses(
		document.text,
		selectionParenthetical(document.text, range) ?? range
	);
	return expandToGraphemeBoundaries(document.text, range);
}

/**
 * Whether a range could take a voice-group assignment at all.
 *
 * This is the question the selection picker asks before opening itself over a
 * selection nobody invited it to, so it has to be the transform's own answer
 * rather than a second opinion: it runs the three checks `assignVoiceGroup`
 * opens with, through the same helpers. The range has to normalize to real
 * text; it has to sit inside one section's lyric bounds, which is what rules
 * out a header, the legend inside it, a drag that crosses two sections, and a
 * document with no sections at all; and that section needs a header for the
 * legend to be written into.
 *
 * What it deliberately does not ask about is the roster. An empty one is
 * answered by the card's own inline add, and `too-many-groups` depends on which
 * performers are chosen, which is the question the card is open to ask.
 */
export function canAssignVoiceGroup(
	document: ParsedDocument,
	selection: SerializedSelection
): boolean {
	const range = assignmentSelectionRange(document, selection);
	if (!range) return false;
	if (document.profile === 'musixmatch') {
		const sections = document.sections.filter(
			(section) => section.from < range.to && range.from < section.to
		);
		return (
			sections.length > 0 &&
			!!sections[0].conversionSectionId &&
			sections.every((section) => section.conversionSectionId === sections[0].conversionSectionId)
		);
	}
	return sectionForRange(document.sections, range)?.header !== undefined;
}

/**
 * The range an assignment for this selection would actually rewrite, or
 * `undefined` where the selection names none.
 *
 * This is the range the picker's pre-selection is derived against, for the same
 * reason `canAssignVoiceGroup` above exists: the question of which voices
 * applying touches has to be the transform's own answer rather than a second
 * opinion read off the raw selection. Today the two readings agree on every
 * selection that can reach the picker, but only because the keyboard refuses a
 * collapsed selection and a voice group can only be overlapped through its own
 * non-whitespace characters, invariants that live in other files. The chips
 * lit on open are part of what Apply writes, so they ask the owner.
 */
export function assignmentSelectionRange(
	document: ParsedDocument,
	selection: SerializedSelection
): TextRange | undefined {
	if (document.profile === 'musixmatch') {
		let from = Math.min(selection.anchor, selection.head);
		let to = Math.max(selection.anchor, selection.head);
		while (from < to && /\s/u.test(document.text[from])) from++;
		while (from < to && /\s/u.test(document.text[to - 1])) to--;
		return from < to ? { from, to } : undefined;
	}
	const range = normalizeSelection(document, selection);
	return isSelectionRefusal(range) ? undefined : range;
}

/**
 * Whether assigning here would write a legend that does not begin at the plain
 * slot, because unstyled lyrics stay behind with nobody named for them.
 *
 * That document is invalid the moment it is written and `performer.style-order`
 * cannot repair it: the only reorder available to one group is moving it down
 * into plain, which would hand it the very lyrics it was meant to be
 * distinguished from. The missing fact is who sings the rest, so the picker asks
 * for it and `sectionPerformerIds` carries the answer back into the same edit.
 */
export function assignmentNeedsSectionVoice(
	document: ParsedDocument,
	selection: SerializedSelection
): boolean {
	const range = normalizeSelection(document, selection);
	if (isSelectionRefusal(range)) {
		return false;
	}
	const section = sectionForRange(document.sections, range);
	if (!section?.header || section.header.legendGroups.length > 0) {
		return false;
	}
	return retainedStyleSlots(document.text, section, range).has(1);
}

/**
 * The section a bare caret can be asked "who sings this section?" about.
 *
 * A caret names no passage, so the question it can carry is the section's own:
 * who sings its unstyled lyrics. The answer is one legend group written into
 * the header (`assignVoiceLegend` on the plain slot), so this asks what that
 * transform needs before it will rewrite a header: a closed header whose legend
 * parses, with one group for each slot. It also needs unstyled sung words for
 * the name to describe. A section styled all the way through has none, and a
 * plain name there is a legend slot nothing uses.
 *
 * The caret may sit anywhere in the section, the header line included.
 * Musixmatch drafts have no header to write and answer through a selection.
 */
export function sectionVoiceTarget(
	document: ParsedDocument,
	position: number
): { sectionFrom: number } | undefined {
	if (document.profile === 'musixmatch') return undefined;
	const section = document.sections.find(
		(candidate) => candidate.header && candidate.from <= position && position <= candidate.to
	);
	const header = section?.header;
	if (!section || !header?.closed) return undefined;
	if (header.legendGroups.some((group) => !group.markupSupported)) return undefined;
	if (
		new Set(header.legendGroups.map((group) => group.styleSlot)).size !== header.legendGroups.length
	) {
		return undefined;
	}
	return usedStyleSlots(section).has(1) ? { sectionFrom: section.from } : undefined;
}

/**
 * What `Assign voices` and `Ctrl-Alt-P` can ask about where the selection
 * stands: the selected lyrics, the caret's section, or nothing.
 *
 * One answer for the chord and for the tray's button, so the button is drawn
 * exactly where the chord will open a card.
 */
export function assignmentEntry(
	document: ParsedDocument,
	selection: SerializedSelection
): { kind: 'selection' } | { kind: 'section'; sectionFrom: number } | undefined {
	const { from, to } = orderedSelection(selection);
	if (from === to || document.text.slice(from, to).trim() === '') {
		const target = sectionVoiceTarget(document, selection.head);
		return target ? { kind: 'section', sectionFrom: target.sectionFrom } : undefined;
	}
	return canAssignVoiceGroup(document, selection) ? { kind: 'selection' } : undefined;
}

/** Roster records for a set of ids, in roster order, or `undefined` if any is unknown. */
function resolveMembers(
	roster: readonly PerformerRecord[],
	performerIds: readonly PerformerId[]
): PerformerRecord[] | undefined {
	const unique = [...new Set(performerIds)];
	const members = unique
		.map((id) => roster.find((performer) => performer.id === id))
		.filter((performer) => performer !== undefined)
		.sort((left, right) => left.order - right.order);
	return members.length === unique.length ? members : undefined;
}

function compareEdits(left: TextEdit, right: TextEdit): number {
	return left.from - right.from || left.to - right.to;
}

function makeAtomicEdit(
	baseRevision: number,
	textLength: number,
	edits: readonly TextEdit[],
	selectionAfter?: SerializedSelection
): AtomicDocumentEdit {
	const sorted = [...edits].sort(compareEdits);
	let previousTo = 0;
	let outputLength = textLength;

	for (const edit of sorted) {
		if (
			!Number.isInteger(edit.from) ||
			!Number.isInteger(edit.to) ||
			edit.from < previousTo ||
			edit.from < 0 ||
			edit.to < edit.from ||
			edit.to > textLength
		) {
			throw new RangeError('Performer transform produced an invalid or overlapping edit set.');
		}
		previousTo = edit.to;
		outputLength += edit.insert.length - (edit.to - edit.from);
	}
	if (
		selectionAfter &&
		(selectionAfter.anchor < 0 ||
			selectionAfter.head < 0 ||
			selectionAfter.anchor > outputLength ||
			selectionAfter.head > outputLength)
	) {
		throw new RangeError('Performer transform produced an invalid mapped selection.');
	}

	const atomic: AtomicDocumentEdit = { baseRevision, edits: sorted };
	if (selectionAfter) atomic.selectionAfter = selectionAfter;
	return atomic;
}

function mapOriginalOffset(offset: number, edits: readonly TextEdit[]): number {
	let mapped = offset;
	for (const edit of edits) {
		if (edit.to <= offset) {
			mapped += edit.insert.length - (edit.to - edit.from);
		} else if (edit.from < offset) {
			// An offset inside rewritten text (a drag that stopped on a tag) lands
			// at the end of what replaced it.
			mapped += edit.insert.length - (offset - edit.from);
		}
	}
	return mapped;
}

function insertedOffset(edit: TextEdit, localOffset: number, edits: readonly TextEdit[]): number {
	let mapped = edit.from + localOffset;
	for (const previous of edits) {
		if (previous === edit) {
			break;
		}
		mapped += previous.insert.length - (previous.to - previous.from);
	}
	return mapped;
}

function dominantLineEnding(text: string): string {
	const counts = new Map<string, number>();
	for (const match of text.matchAll(/\r\n|\r|\n/gu)) {
		const ending = match[0];
		counts.set(ending, (counts.get(ending) ?? 0) + 1);
	}

	return (
		[...counts.entries()].sort(
			([leftEnding, leftCount], [rightEnding, rightCount]) =>
				rightCount - leftCount || text.indexOf(leftEnding) - text.indexOf(rightEnding)
		)[0]?.[0] ?? '\n'
	);
}

function lineEndingForInsertion(text: string, offset: number): string {
	let nearest: { ending: string; distance: number; preceding: boolean } | undefined;

	for (const match of text.matchAll(/\r\n|\r|\n/gu)) {
		const from = match.index;
		const to = from + match[0].length;
		const preceding = to <= offset;
		const following = from >= offset;
		if (!preceding && !following) {
			continue;
		}
		const distance = preceding ? offset - to : from - offset;
		if (
			!nearest ||
			distance < nearest.distance ||
			(distance === nearest.distance && preceding && !nearest.preceding)
		) {
			nearest = { ending: match[0], distance, preceding };
		}
	}

	return nearest?.ending ?? dominantLineEnding(text);
}

/**
 * Rewrite every line the wrap range touches so its selected pieces carry
 * `styleSlot`, retaining the continuous wrappers around unselected lyrics.
 *
 * This is the lyric-body half of an assignment, shared by `assignVoiceGroup`
 * and `assignUnknownVoice`, which differ only in whether a legend edit
 * accompanies these rewrites, so a second copy of this machinery would let the
 * named and unknown paths disagree about what a wrap does to the lines.
 */
function wrapSelectionTransforms(
	text: string,
	section: Section,
	wrapRange: TextRange,
	styleSlot: StyleSlot,
	slotRemap?: ReadonlyMap<StyleSlot, StyleSlot>
):
	| {
			status: 'wrapped';
			lineTransforms: { line: LyricLine; transform: LineTransform }[];
			slotEdits: TextEdit[];
	  }
	| { status: 'blocked'; reason: 'invalid-range' | 'whitespace-selection' } {
	// Joining the parser's physical-line segments restores each original wrapper
	// before splitting at the selection. `narrowEdit` then leaves the untouched
	// prefix and suffix in place, instead of closing/reopening every prior line.
	const lines = assignmentLines(text, section);
	const lineTransforms: { line: LyricLine; transform: LineTransform }[] = [];
	const slotEdits: TextEdit[] = [];
	const renderedLines = new Set<LyricLine>();
	for (const line of lines) {
		const lineSelection = trimWhitespaceRange(text, {
			from: Math.max(wrapRange.from, line.from),
			to: Math.min(wrapRange.to, line.to)
		});
		if (lineSelection.from >= lineSelection.to) {
			continue;
		}
		const transform = transformLine(text, line, lineSelection, styleSlot, slotRemap);
		if (!transform) {
			return { status: 'blocked', reason: 'invalid-range' };
		}
		lineTransforms.push({ line, transform });
		renderedLines.add(line);
	}

	// Lines rewritten for the selection already apply the remap while rendering.
	// Everywhere else only the wrapper markers change, preserving a multiline
	// unknown as one multiline wrapper rather than splitting it into one per line.
	if (slotRemap && slotRemap.size > 0) {
		for (const line of lines) {
			if (renderedLines.has(line)) continue;
			for (const span of supportedSpans(line)) {
				const mapped = slotRemap.get(span.slot);
				if (!mapped) continue;
				const next = styleTags(mapped);
				if (span.from < span.contentFrom) {
					slotEdits.push({
						from: span.from,
						to: span.contentFrom,
						insert: next.opening
					});
				}
				if (span.contentTo < span.to) {
					slotEdits.push({
						from: span.contentTo,
						to: span.to,
						insert: next.closing
					});
				}
			}
		}
	}

	if (lineTransforms.length === 0) {
		return { status: 'blocked', reason: 'whitespace-selection' };
	}
	return { status: 'wrapped', lineTransforms, slotEdits };
}

/**
 * Drop the style tag at one end of a wrapped line, from the line's own rewrite
 * when it wrote the tag or from the untouched text when it did not. Answers the
 * extra edit to apply, or `undefined` when the end does not carry exactly that
 * wrapper (`<i>` opening a bold-italic `<i><b>` is not an italic wrapper).
 */
function dropLineTag(
	text: string,
	line: LyricLine,
	transform: LineTransform,
	styleSlot: StyleSlot,
	end: 'start' | 'end'
): TextEdit[] | undefined {
	const { opening, closing } = styleTags(styleSlot);
	const tag = end === 'start' ? opening : closing;
	const other = styleSlot === 2 ? (end === 'start' ? '<b>' : '</b>') : undefined;
	const edit = transform.edit;
	if (end === 'start') {
		if (edit && edit.from === line.from && edit.insert.startsWith(tag)) {
			if (other && edit.insert.startsWith(other, tag.length)) return undefined;
			edit.insert = edit.insert.slice(tag.length);
			transform.selectedFrom = Math.max(edit.from, transform.selectedFrom - tag.length);
			transform.selectedTo = Math.max(transform.selectedFrom, transform.selectedTo - tag.length);
		} else if ((!edit || edit.from >= line.from + tag.length) && text.startsWith(tag, line.from)) {
			if (other && text.startsWith(other, line.from + tag.length)) return undefined;
			return [{ from: line.from, to: line.from + tag.length, insert: '' }];
		} else {
			return undefined;
		}
	} else if (edit && edit.to === line.to && edit.insert.endsWith(tag)) {
		if (other && edit.insert.slice(0, -tag.length).endsWith(other)) return undefined;
		edit.insert = edit.insert.slice(0, -tag.length);
		transform.selectedTo = Math.min(transform.selectedTo, edit.from + edit.insert.length);
		transform.selectedFrom = Math.min(transform.selectedFrom, transform.selectedTo);
	} else if ((!edit || edit.to <= line.to - tag.length) && text.endsWith(tag, line.to)) {
		if (other && text.endsWith(other, line.to - tag.length)) return undefined;
		return [{ from: line.to - tag.length, to: line.to, insert: '' }];
	} else {
		return undefined;
	}
	if (edit.from === edit.to && edit.insert === '') transform.edit = undefined;
	return [];
}

/**
 * The edits a wrap writes: its line transforms, combined into one wrapper where
 * they can be, then joined to a wrapper of the same voice on the line directly
 * above or below. `<i>Hello</i>` over a newly wrapped `<i>there</i>` is one
 * passage split in two, which `performer.redundant-markup` would flag the moment
 * it was written, so the two tags between them come off and it reads
 * `<i>Hello\nthere</i>`. Joins are skipped while a slot remap is rewriting
 * neighbouring tags, and across a blank line, which ends a passage.
 */
function wrappedEdits(
	text: string,
	section: Section,
	wrapped: {
		lineTransforms: { line: LyricLine; transform: LineTransform }[];
		slotEdits: TextEdit[];
	},
	styleSlot: StyleSlot
) {
	const { lineTransforms, slotEdits } = wrapped;
	const combined = combineLineTransforms(text, lineTransforms, styleSlot);
	const transforms = combined ? [combined] : lineTransforms.map(({ transform }) => transform);
	const edits: TextEdit[] = [...slotEdits];
	const firstLine = lineTransforms[0]?.line;
	const lastLine = lineTransforms.at(-1)?.line;
	const head = transforms[0];
	const tail = transforms.at(-1);
	if (styleSlot !== 1 && slotEdits.length === 0 && firstLine && lastLine && head && tail) {
		const lines = assignmentLines(text, section);
		const index = lines.findIndex((line) => line.from === firstLine.from);
		const lastIndex = lines.findIndex((line) => line.from === lastLine.from);
		const before = lines[index - 1];
		const after = lines[lastIndex + 1];
		const joinable = (line: LyricLine | undefined): line is LyricLine =>
			line !== undefined && line.styleSpans.every((span) => !('unsupported' in span));
		const singleBreak = (from: number, to: number) =>
			/^(?:\r\n|\r|\n)$/u.test(text.slice(from, to));
		const beforeSpan = joinable(before) ? supportedSpans(before).at(-1) : undefined;
		if (
			before &&
			beforeSpan?.slot === styleSlot &&
			beforeSpan.to === before.to &&
			singleBreak(before.to, firstLine.from)
		) {
			const dropped = dropLineTag(text, firstLine, head, styleSlot, 'start');
			if (dropped) {
				edits.push(...dropped, { from: beforeSpan.contentTo, to: beforeSpan.to, insert: '' });
			}
		}
		const afterSpan = joinable(after) ? supportedSpans(after)[0] : undefined;
		if (
			after &&
			afterSpan?.slot === styleSlot &&
			afterSpan.from === after.from &&
			singleBreak(lastLine.to, after.from)
		) {
			const dropped = dropLineTag(text, lastLine, tail, styleSlot, 'end');
			if (dropped) {
				edits.push(...dropped, { from: afterSpan.from, to: afterSpan.contentFrom, insert: '' });
			}
		}
	}
	for (const transform of transforms) {
		if (transform.edit) edits.push(transform.edit);
	}
	return { transforms, edits };
}

/**
 * Where one end of a wrapped selection lands after the edit set applies: inside
 * the line's own rewrite when it has one, or shifted by the edits before it.
 */
function mappedTransformOffset(
	transform: LineTransform,
	end: 'from' | 'to',
	edits: readonly TextEdit[]
): number {
	const offset = end === 'from' ? transform.selectedFrom : transform.selectedTo;
	return transform.edit
		? insertedOffset(transform.edit, offset - transform.edit.from, edits)
		: mapOriginalOffset(offset, edits);
}

/**
 * Build one atomic edit containing the header legend update, every affected
 * lyric-line rewrite, and a direction-preserving semantic selection.
 */
export function assignVoiceGroup(request: AssignmentRequest): AssignmentResult {
	if (
		request.selection.anchor < 0 ||
		request.selection.head < 0 ||
		request.selection.anchor > request.text.length ||
		request.selection.head > request.text.length ||
		request.document.text !== request.text
	) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const normalized = normalizeSelection(request.document, request.selection);
	if (isSelectionRefusal(normalized)) {
		return { status: 'blocked', reason: normalized };
	}
	const selection = normalized;

	const section = sectionForRange(request.document.sections, selection);
	if (!section) {
		return { status: 'blocked', reason: 'cross-section' };
	}
	if (!section.header) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	if (request.performerIds.length === 0) {
		return removeSelectedDifferentiation(request, section, selection);
	}

	const selectedPerformers = resolveMembers(request.roster, request.performerIds);
	const sectionPerformers = resolveMembers(request.roster, request.sectionPerformerIds ?? []);
	if (!selectedPerformers || !sectionPerformers) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	const selectedKey = makeVoiceGroupKey(selectedPerformers.map((performer) => performer.id));

	// The same voice on both sides of the question is one voice: it sings the
	// selection and it sings everything around it, so there is nothing to tell
	// apart. Name it in the plain slot and leave the lyrics alone: wrapping a
	// passage to distinguish a performer from themselves is `Frikk & <i>Frikk</i>`,
	// two legend groups for one singer. Styling inside the selection (an unknown
	// voice) comes off too: the selection is now the named plain voice's.
	if (
		sectionPerformers.length > 0 &&
		makeVoiceGroupKey(sectionPerformers.map((performer) => performer.id)) === selectedKey
	) {
		const plainEdit = headerLegendEdit(section, [
			{ styleSlot: 1, raw: serializeLegend([{ styleSlot: 1, members: selectedPerformers }]) }
		]);
		if (!plainEdit) {
			return { status: 'blocked', reason: 'invalid-range' };
		}
		const unwrapped = wrapSelectionTransforms(request.text, section, selection, 1);
		if (unwrapped.status === 'blocked') {
			return { status: 'blocked', reason: unwrapped.reason };
		}
		const transforms = unwrapped.lineTransforms.map(({ transform }) => transform);
		const edits = [
			plainEdit,
			...transforms.flatMap((transform) => (transform.edit ? [transform.edit] : []))
		].sort(compareEdits);
		const first = transforms[0];
		const last = transforms.at(-1);
		const forwardSelection = request.selection.anchor <= request.selection.head;
		const from = first
			? mappedTransformOffset(first, 'from', edits)
			: mapOriginalOffset(selection.from, edits);
		const to = last
			? mappedTransformOffset(last, 'to', edits)
			: mapOriginalOffset(selection.to, edits);
		return {
			status: 'applied',
			styleSlot: 1,
			edit: makeAtomicEdit(
				request.revision,
				request.text.length,
				edits,
				forwardSelection ? { anchor: from, head: to } : { anchor: to, head: from }
			)
		};
	}

	const extraction = extractPerformers(request.document, request.roster);
	const resolvedGroups = extraction.voiceGroups
		.filter((group) => group.sectionFrom === section.from)
		.map((group) => ({
			id: group.groupKey,
			performerIds: group.performerIds,
			styleSlot: group.styleSlot,
			rawNameText: group.rawNameText,
			sourceRange: group.sourceRange
		}));
	const resolvedSection: Section = { ...section, voiceGroups: resolvedGroups };
	const retainedSlots = retainedStyleSlots(request.text, section, selection);
	let allocation = allocateStyleSlot(resolvedSection, selectedKey);
	if (allocation.status === 'unavailable') {
		// Every slot is named, but one may be named only for the selection being
		// reassigned (a fourth voice's only passage): that slot is free again.
		const freedSlot = STYLE_SLOTS.find((slot) => !retainedSlots.has(slot));
		if (freedSlot) allocation = { status: 'available', styleSlot: freedSlot };
	}
	let slotRemap = new Map<StyleSlot, StyleSlot>();
	if (allocation.status === 'available') {
		const reusableSlot = STYLE_SLOTS.find((slot) => !retainedSlots.has(slot));
		if (!reusableSlot) {
			allocation = { status: 'unavailable' };
		} else if (reusableSlot < allocation.styleSlot || allocation.styleSlot === 1) {
			allocation = { status: 'available', styleSlot: reusableSlot };
		} else if (
			retainedSlots.has(allocation.styleSlot) &&
			!selectionUsesSlot(request.text, section, selection, allocation.styleSlot)
		) {
			const remap = unknownSlotInsertionRemap(section, retainedSlots, allocation.styleSlot);
			allocation = remap ? allocation : { status: 'unavailable' };
			slotRemap = remap ?? slotRemap;
		}
	}

	if (allocation.status === 'unavailable') {
		return {
			status: 'blocked',
			reason: 'too-many-groups',
			blocked: 'too-many-groups',
			options: TOO_MANY_GROUP_OPTIONS
		};
	}

	// Slots follow the order the voices are heard: the section's first voice is
	// the plain one, and every voice after it is the styled one. The two-step
	// flow always asked its questions about the selection first and the rest
	// second, and writing the answers in that order is only honest while the
	// rest is what the section opens with. Where the selection is the section's
	// own opening lyrics, the selected voice sings first, so it keeps the plain
	// slot, its text untouched, and the *rest* is the passage that gets wrapped
	// and named second. Without this, selecting a verse's opening lines wrote
	// `[Verse: Rest & <i>Selected</i>]` with the first-heard voice in italics.
	// What may stand before a leading selection is anything nobody sings:
	// selecting the first phrase inside `(La oss feste litt, …)` starts one
	// character into the line, and the `(` must not demote the first voice to
	// italics: only words before the selection mean somebody sang first.
	const bounds = lyricBounds(section);
	// The rest starts after the selection's own ad-lib parenthesis, if any.
	const restFrom = selectionParenthetical(request.text, selection)?.to ?? selection.to;
	const trailing = bounds
		? trimWhitespaceRange(request.text, { from: restFrom, to: bounds.to })
		: undefined;
	const invert =
		allocation.status === 'available' &&
		section.header.legendGroups.length === 0 &&
		section.lines.every((line) => line.styleSpans.length === 0) &&
		bounds !== undefined &&
		trailing !== undefined &&
		trailing.from < trailing.to &&
		!hasSungText(request.text.slice(bounds.from, selection.from));
	const wrapRange = invert && trailing ? trailing : selection;

	// A skipped second step on a leading selection writes the legend and
	// nothing else: `[Verse: Selected]`, every lyric untouched. Skip is the
	// user declining to make a claim about the rest (often because it is
	// several voices singing different parts), and a wrapper with nobody named
	// in it is that claim made anyway, seventeen lines of
	// `performer.inline-mismatch` included. The plain name is incomplete rather
	// than wrong: each remaining part is claimed by its own later selection,
	// which takes the next styled slot and joins the legend, and nothing
	// written here has to be unwound on the way.
	if (invert && sectionPerformers.length === 0) {
		const plainEdit = headerLegendEdit(section, [
			{ styleSlot: 1, raw: serializeLegend([{ styleSlot: 1, members: selectedPerformers }]) }
		]);
		if (!plainEdit) {
			return { status: 'blocked', reason: 'invalid-range' };
		}
		const edits = [plainEdit];
		const forwardSelection = request.selection.anchor <= request.selection.head;
		const from = mapOriginalOffset(selection.from, edits);
		const to = mapOriginalOffset(selection.to, edits);
		return {
			status: 'applied',
			styleSlot: 1,
			edit: makeAtomicEdit(
				request.revision,
				request.text.length,
				edits,
				forwardSelection ? { anchor: from, head: to } : { anchor: to, head: from }
			)
		};
	}

	const wrapped = wrapSelectionTransforms(
		request.text,
		section,
		wrapRange,
		allocation.styleSlot,
		slotRemap
	);
	if (wrapped.status === 'blocked') {
		return { status: 'blocked', reason: wrapped.reason };
	}
	const { transforms: appliedTransforms, edits } = wrappedEdits(
		request.text,
		section,
		wrapped,
		allocation.styleSlot
	);
	if (allocation.status === 'available') {
		// Inverted, the rest is the styled passage, so the rest's voices are the
		// ones its legend group names. A skipped rest never reaches here; it
		// returned above with the legend alone.
		const styledMembers = invert ? sectionPerformers : selectedPerformers;
		const styledLegendGroups: RawLegendGroup[] = [
			{
				styleSlot: allocation.styleSlot,
				raw: serializeLegend([{ styleSlot: allocation.styleSlot, members: styledMembers }])
			}
		];
		const retainedLegendGroups = extraction.voiceGroups
			.filter((group) => group.sectionFrom === section.from)
			.sort((left, right) => (left.sourceRange?.from ?? 0) - (right.sourceRange?.from ?? 0))
			.filter((group) => retainedSlots.has(group.styleSlot))
			.map((group) => ({
				styleSlot: group.styleSlot,
				raw: group.sourceRange
					? request.text.slice(group.sourceRange.from, group.sourceRange.to)
					: (group.rawNameText ?? '')
			}));
		// The picker's second step, when it ran: the plain lyrics get their own
		// group so the legend begins at plain, instead of opening with the italic
		// group this assignment just created. Which voice that is follows the
		// order of appearance: the selection's own where it opens the section,
		// the rest's everywhere else. Nothing to add when the section already
		// names a plain voice, or when the user chose to name one later.
		const plainMembers = invert ? selectedPerformers : sectionPerformers;
		const plainVoiceGroup: RawLegendGroup[] =
			plainMembers.length > 0 &&
			allocation.styleSlot !== 1 &&
			!retainedLegendGroups.some((group) => group.styleSlot === 1)
				? [
						{
							styleSlot: 1,
							raw: serializeLegend([{ styleSlot: 1, members: plainMembers }])
						}
					]
				: [];
		const edit = headerLegendEdit(section, [
			...plainVoiceGroup,
			...retainedLegendGroups,
			...styledLegendGroups
		]);
		if (!edit) {
			return { status: 'blocked', reason: 'invalid-range' };
		}
		edits.push(edit);
	}
	edits.sort(compareEdits);
	if (edits.length === 0) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const first = appliedTransforms[0];
	const last = appliedTransforms.at(-1);
	if (!first || !last) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	// Inverted, the wrapped passage is the rest of the section and the user's
	// own selection is text no edit touches. It stays selected where it is,
	// shifted only by the legend rewrite above it. An edit inserted exactly at
	// its end is the rest's opening tag, which the selection must not swallow.
	const mappedFrom = invert
		? mapOriginalOffset(selection.from, edits)
		: mappedTransformOffset(first, 'from', edits);
	const mappedTo = invert
		? mapOriginalOffset(
				selection.to,
				edits.filter((edit) => edit.from < selection.to)
			)
		: mappedTransformOffset(last, 'to', edits);
	const forwards = request.selection.anchor <= request.selection.head;

	return {
		status: 'applied',
		styleSlot: invert ? 1 : allocation.styleSlot,
		edit: makeAtomicEdit(
			request.revision,
			request.text.length,
			edits,
			forwards ? { anchor: mappedFrom, head: mappedTo } : { anchor: mappedTo, head: mappedFrom }
		)
	};
}

/** What an unknown-voice request could do with the selection, resolved once. */
type UnknownSlotAnalysis =
	| {
			status: 'analyzed';
			section: Section;
			range: TextRange;
			/**
			 * Unaccounted slots whose reuse would change the selection: "the same
			 * unknown voice as the other passages in this style". A slot the whole
			 * selection already carries is left out: wrapping it again edits nothing.
			 */
			existingSlots: StyleSlot[];
			/** The slot a new unknown voice would take: the first styled slot free of both the legend and the section body. */
			newSlot: StyleSlot | undefined;
	  }
	| {
			status: 'blocked';
			reason: Exclude<AssignmentBlockReason, 'grapheme-boundary' | 'too-many-groups'>;
	  };

function analyzeUnknownSlots(
	document: ParsedDocument,
	selection: SerializedSelection
): UnknownSlotAnalysis {
	const normalized = normalizeSelection(document, selection);
	if (isSelectionRefusal(normalized)) {
		return { status: 'blocked', reason: normalized };
	}
	const section = sectionForRange(document.sections, normalized);
	if (!section) {
		return { status: 'blocked', reason: 'cross-section' };
	}
	if (!section.header) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const selectionSlots = new Set<StyleSlot>();
	const bodySlots = new Set<StyleSlot>();
	for (const line of section.lines) {
		for (const span of supportedSpans(line)) {
			bodySlots.add(span.slot);
		}
		const lineSelection = trimWhitespaceRange(document.text, {
			from: Math.max(normalized.from, line.from),
			to: Math.min(normalized.to, line.to)
		});
		if (lineSelection.from >= lineSelection.to) {
			continue;
		}
		for (const piece of buildLinePieces(document.text, line, lineSelection)) {
			if (piece.selected && piece.text.trim().length > 0) {
				selectionSlots.add(piece.slot);
			}
		}
	}
	const uniformSlot = selectionSlots.size === 1 ? [...selectionSlots][0] : undefined;

	const legendSlots = new Set(section.header.legendGroups.map((group) => group.styleSlot));
	return {
		status: 'analyzed',
		section,
		range: normalized,
		existingSlots: unaccountedStyledSlots(section)
			.map((unaccounted) => unaccounted.slot)
			.filter((slot) => slot !== uniformSlot),
		newSlot: STYLE_SLOTS.find(
			(slot) => slot !== 1 && !legendSlots.has(slot) && !bodySlots.has(slot)
		)
	};
}

/**
 * The unknown-voice answers the picker may draw for a selection.
 *
 * The transform's own reading, not a second opinion: `assignUnknownVoice`
 * resolves the same analysis, so a chip offered here is an assignment that
 * will not refuse when pressed. `existingSlots` are the section's unnamed
 * styled voices the selection could join, and `canAllocateNew` is whether a
 * fresh styled slot is free for a voice nobody has marked yet.
 */
export function unknownVoiceOffers(
	document: ParsedDocument,
	selection: SerializedSelection
): { existingSlots: StyleSlot[]; canAllocateNew: boolean } {
	const analysis = analyzeUnknownSlots(document, selection);
	return analysis.status === 'blocked'
		? { existingSlots: [], canAllocateNew: false }
		: { existingSlots: analysis.existingSlots, canAllocateNew: analysis.newSlot !== undefined };
}

/**
 * Wrap the selection as an unknown voice: a styled slot with no legend entry.
 *
 * The header is deliberately never edited. A legend group is an identity
 * claim, and the whole point of an unknown voice is that no identity is known
 * yet, and the styling alone records that a distinct voice sings here, which is
 * exactly the state `performer.inline-mismatch` keeps visible until somebody
 * names it. Same prologue as `assignVoiceGroup`, so `canAssignVoiceGroup`
 * remains the one predicate the picker asks before offering either.
 */
export function assignUnknownVoice(request: UnknownVoiceRequest): AssignmentResult {
	if (
		request.selection.anchor < 0 ||
		request.selection.head < 0 ||
		request.selection.anchor > request.text.length ||
		request.selection.head > request.text.length ||
		request.document.text !== request.text
	) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	const analysis = analyzeUnknownSlots(request.document, request.selection);
	if (analysis.status === 'blocked') {
		return { status: 'blocked', reason: analysis.reason };
	}

	const slot =
		request.styleSlot !== undefined
			? analysis.existingSlots.includes(request.styleSlot)
				? request.styleSlot
				: undefined
			: analysis.newSlot;
	if (slot === undefined) {
		// A named explicit slot that is not an unaccounted one is a stale request:
		// the document changed under the card, while a failed allocation is
		// the four slots genuinely spent.
		return request.styleSlot !== undefined
			? { status: 'blocked', reason: 'invalid-range' }
			: {
					status: 'blocked',
					reason: 'too-many-groups',
					blocked: 'too-many-groups',
					options: TOO_MANY_GROUP_OPTIONS
				};
	}

	const wrapped = wrapSelectionTransforms(request.text, analysis.section, analysis.range, slot);
	if (wrapped.status === 'blocked') {
		return { status: 'blocked', reason: wrapped.reason };
	}
	const { transforms: appliedTransforms, edits } = wrappedEdits(
		request.text,
		analysis.section,
		wrapped,
		slot
	);
	edits.sort(compareEdits);
	if (edits.length === 0) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const first = appliedTransforms[0];
	const last = appliedTransforms.at(-1);
	if (!first || !last) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	const mappedFrom = mappedTransformOffset(first, 'from', edits);
	const mappedTo = mappedTransformOffset(last, 'to', edits);
	const forwards = request.selection.anchor <= request.selection.head;

	return {
		status: 'applied',
		styleSlot: slot,
		edit: makeAtomicEdit(
			request.revision,
			request.text.length,
			edits,
			forwards ? { anchor: mappedFrom, head: mappedTo } : { anchor: mappedTo, head: mappedFrom }
		)
	};
}

/**
 * Assign performers to existing section-local style slots.
 *
 * This is used when imported inline formatting is valid but its header legend
 * is missing the performer identities. The lyric body is left alone except for
 * the slots named in `unwrapSlots`, whose wrappers are removed while their
 * text stays exactly as written.
 */
export function assignVoiceLegend(request: LegendAssignmentRequest): DocumentTransformResult {
	if (request.document.text !== request.text || request.assignments.length === 0) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	const section = request.document.sections.find(
		(candidate) => candidate.from === request.sectionFrom
	);
	const header = section?.header;
	if (
		!section ||
		!header ||
		!header.closed ||
		header.legendGroups.some((group) => !group.markupSupported)
	) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	// The retained groups are keyed by slot below, and the parser does not
	// guarantee one group per slot: `[Chorus: <i>A</i>, <i>B</i>]` is two groups
	// on slot 2. Keyed, the second silently overwrites the first, so a legend the
	// user wrote in two parts comes back as one and a voice is dropped from the
	// header without an edit anywhere naming it. Refused instead: a header this
	// function cannot rewrite losslessly is a header it must not rewrite.
	if (
		new Set(header.legendGroups.map((group) => group.styleSlot)).size !== header.legendGroups.length
	) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const unwrapped = new Set(request.unwrapSlots ?? []);
	// Touching the body is only safe when every wrapper in it parses, and a slot
	// cannot both receive a legend group and lose its markup in the same edit.
	if (
		unwrapped.size > 0 &&
		section.lines.some((line) => line.styleSpans.some((span) => 'unsupported' in span))
	) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	if (request.assignments.some((assignment) => unwrapped.has(assignment.styleSlot))) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const replacements = new Map<StyleSlot, RawLegendGroup>();
	for (const assignment of request.assignments) {
		if (replacements.has(assignment.styleSlot) || assignment.performerIds.length === 0) {
			return { status: 'blocked', reason: 'invalid-range' };
		}
		const uniqueIds = [...new Set(assignment.performerIds)];
		const members = uniqueIds
			.map((id) => request.roster.find((performer) => performer.id === id))
			.filter((performer) => performer !== undefined)
			.sort((left, right) => left.order - right.order);
		if (members.length !== uniqueIds.length) {
			return { status: 'blocked', reason: 'invalid-range' };
		}
		replacements.set(assignment.styleSlot, {
			styleSlot: assignment.styleSlot,
			raw: serializeLegend([{ styleSlot: assignment.styleSlot, members }])
		});
	}

	const groups = new Map<StyleSlot, RawLegendGroup>();
	for (const group of header.legendGroups) {
		// A slot losing its wrappers loses its legend group with them, otherwise
		// the legend would name a style the body no longer uses.
		if (unwrapped.has(group.styleSlot)) {
			continue;
		}
		groups.set(group.styleSlot, { styleSlot: group.styleSlot, raw: group.raw });
	}
	for (const [styleSlot, group] of replacements) {
		groups.set(styleSlot, group);
	}

	const edits: TextEdit[] = [];
	const headerEdit = headerLegendEdit(section, [...groups.values()]);
	if (
		headerEdit &&
		!(headerEdit.from === headerEdit.to && headerEdit.insert.length === 0) &&
		request.text.slice(headerEdit.from, headerEdit.to) !== headerEdit.insert
	) {
		edits.push(headerEdit);
	}
	for (const line of section.lines) {
		for (const span of supportedSpans(line)) {
			if (!unwrapped.has(span.slot)) {
				continue;
			}
			// A wrapper spanning several lines is projected onto each of them, so
			// the middle lines carry no marker and produce no edit.
			const content = request.text.slice(span.contentFrom, span.contentTo);
			if (request.text.slice(span.from, span.to) !== content) {
				edits.push({ from: span.from, to: span.to, insert: content });
			}
		}
	}
	if (edits.length === 0) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	return {
		status: 'applied',
		edit: makeAtomicEdit(request.revision, request.text.length, edits)
	};
}

/**
 * The span a chosen name is written into: the empty header's own brackets.
 *
 * `[]` is a header the user has opened and not named, and the one thing they
 * asked for by typing it is that the header goes *here*, so filling it is the
 * edit, not opening a second header line above it. The slot stops at the colon
 * where there is one, because a legend is a decision about voices that has
 * nothing to do with the part being named: `[: Ari]` becomes `[Chorus: Ari]`.
 */
function emptyHeaderNameSlot(text: string, header: SectionHeader): TextRange | undefined {
	if (!header.closed || !headerNameIsEmpty(header)) {
		return undefined;
	}
	const from = header.from + 1;
	const to = header.legendRange ? text.indexOf(':', header.from) : header.to - 1;
	return to >= from ? { from, to } : undefined;
}

/** Insert a chosen section header as one undoable atomic edit. */
export function insertSectionHeader(request: InsertSectionHeaderRequest): DocumentTransformResult {
	if (request.document.text !== request.text) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	const sectionIndex = request.document.sections.findIndex(
		(candidate) => candidate.from === request.sectionFrom
	);
	const section = request.document.sections[sectionIndex];
	const headerName = request.headerName.trim();
	const nameSlot = section?.header ? emptyHeaderNameSlot(request.text, section.header) : undefined;
	const targetIsLineStart =
		request.sectionFrom === 0 ||
		(request.sectionFrom > 0 &&
			(request.text[request.sectionFrom - 1] === '\n' ||
				(request.text[request.sectionFrom - 1] === '\r' &&
					request.text[request.sectionFrom] !== '\n')));
	// A section that already names its part is not something a picker overwrites.
	// An empty one is the exception. When no section begins at the target, a line
	// boundary creates one: empty documents and blank lines do not exist in the
	// parsed section list, while a lyric line inside an already headed section
	// needs to be split out before it can receive its own header.
	if (
		(section?.header && !nameSlot) ||
		(!section &&
			(!Number.isInteger(request.sectionFrom) ||
				request.sectionFrom < 0 ||
				request.sectionFrom > request.text.length ||
				!targetIsLineStart)) ||
		headerName.length === 0
	) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const ordinal = request.ordinal === undefined ? '' : ` ${request.ordinal}`;
	const insertionFrom = section?.from ?? request.sectionFrom;
	const lineEnding = lineEndingForInsertion(request.text, insertionFrom);
	const edits: TextEdit[] = [
		nameSlot
			? { from: nameSlot.from, to: nameSlot.to, insert: `${headerName}${ordinal}` }
			: {
					from: insertionFrom,
					to: insertionFrom,
					insert: `[${headerName}${ordinal}]${lineEnding}`
				}
	];
	// The header tool leaves the editor ready for lyrics, never on the header it
	// just wrote. A newly inserted header already opens a line before the target.
	// Naming an empty `[]` uses the line that follows it, or opens one when the
	// empty header is the document's final physical line.
	let lyricLineFrom = insertionFrom;
	if (nameSlot) {
		const ending = /\r\n|\r|\n/u.exec(request.text.slice(section!.header!.to));
		if (ending) {
			lyricLineFrom = section!.header!.to + ending.index + ending[0].length;
		} else {
			lyricLineFrom = request.text.length;
			edits.push({
				from: request.text.length,
				to: request.text.length,
				insert: lineEnding
			});
		}
	}
	if (request.ordinal !== undefined && request.numberedHeaderTerms?.length) {
		const matchingTerms = new Set(
			request.numberedHeaderTerms.map((term) => term.trim().toLocaleLowerCase())
		);
		for (const followingSection of request.document.sections.filter(
			(candidate) => candidate.from > insertionFrom
		)) {
			const header = followingSection.header;
			if (
				!header?.ordinalRange ||
				header.ordinal === undefined ||
				header.ordinal < request.ordinal ||
				!matchingTerms.has(header.namePart.trim().toLocaleLowerCase())
			) {
				continue;
			}
			edits.push({
				from: header.ordinalRange.from,
				to: header.ordinalRange.to,
				insert: String(header.ordinal + 1)
			});
		}
	}

	return {
		status: 'applied',
		edit: makeAtomicEdit(request.revision, request.text.length, edits, {
			anchor: mapOriginalOffset(lyricLineFrom, edits),
			head: mapOriginalOffset(lyricLineFrom, edits)
		})
	};
}

/** Remove supported header/body differentiation without touching malformed markup. */
export function removeDifferentiation(
	request: RemoveDifferentiationRequest
): DocumentTransformResult {
	if (request.document.text !== request.text) {
		return { status: 'blocked', reason: 'invalid-range' };
	}
	const section = request.document.sections.find(
		(candidate) => candidate.from === request.sectionFrom
	);
	if (!section) {
		return { status: 'blocked', reason: 'invalid-range' };
	}

	const edits: TextEdit[] = [];
	const header = section.header;
	const removal = header && legendRemovalRange(header);
	if (removal) {
		edits.push({ ...removal, insert: '' });
	}

	for (const line of section.lines) {
		for (const span of supportedSpans(line)) {
			edits.push({
				from: span.from,
				to: span.to,
				insert: request.text.slice(span.contentFrom, span.contentTo)
			});
		}
	}
	edits.sort(compareEdits);

	return {
		status: 'applied',
		edit: makeAtomicEdit(request.revision, request.text.length, edits)
	};
}
