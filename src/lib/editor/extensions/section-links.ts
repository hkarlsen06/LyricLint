import { describeLinkDifferences } from '#lib/core/link-differences.js';
import { profileProjection, setConversionStateEffect } from './conversion-effects.js';
import { profileForState } from './conversion-state.js';
// Rules: docs/subsystems/section-links.md, read it before changing this file, and update it with any behavior change.
import { invertedEffects } from '@codemirror/commands';
import {
	Annotation,
	ChangeSet,
	EditorState,
	findClusterBreak,
	RangeSet,
	RangeValue,
	StateEffect,
	StateField
} from '@codemirror/state';
import type { ChangeDesc, Extension, Range, TransactionSpec } from '@codemirror/state';
import { Transaction } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import { randomId } from '#lib/core/random-id.js';
import { parseDocument } from '#lib/core/parser.js';
import { legendRemovalRange } from '#lib/core/legend.js';
import type {
	AtomicDocumentEdit,
	LinkDifference,
	LinkConnectionPreview,
	LinkedPerformerReach,
	LinkPassageOccurrence,
	ParsedDocument,
	Section,
	SectionHeader,
	SectionLink,
	SectionLinkChoice,
	StyleSlot,
	TextEdit,
	TextRange
} from '#lib/core/types.js';
import { alignBodies, holeContaining, translateSpan } from '#lib/core/link-shape.js';
import { narrowEdit } from '#lib/performers/transform.js';
import {
	alignPassages,
	coalescePassages,
	type PassageMember,
	type SharedPassage
} from '#lib/core/link-passages.js';
import { extendPassages } from '#lib/core/link-passage-extension.js';
import { validateLinkPassages } from '#lib/core/link-record.js';
import {
	applyPassageTransfer,
	clearPassageExclusions,
	detachPassageRange,
	mapPassageState,
	passageTargets,
	type PassageState
} from '../link-passage-edits.js';
import { linkingSectionKind, linkingSectionNames, sectionBodyRange } from '../section-links.js';
import { recoverPastedSectionLinks } from '../pasted-section-links.js';
import {
	editorCallbacksField,
	editorComposingField,
	editorContextField,
	setComposingEffect,
	parsedDocumentForState
} from './editor-state.js';
import { SectionLinkMarker } from './section-link-marker.js';
import { conversionLinkScope } from './conversion-linked.js';
import { describeLinkedScope, sharedStretchMarks, type LinkedScope } from './linked-scope.js';
export { sectionLinkTheme } from './section-link-marker.js';
export type { LinkedScope } from './linked-scope.js';

/**
 * Membership in one link group, carried on a range over the header's own line.
 *
 * A range over the line's text rather than a point at its start, which is the
 * distinction `line-anchors.ts` documents at length: a point sits on the
 * *boundary* of the deletion that removes the line, and a boundary is not
 * inside anything, so a deleted section would leave its membership behind to
 * be inherited by whatever line moved up into its place.
 */
class LinkValue extends RangeValue {
	constructor(readonly group: string) {
		super();
	}

	override eq(other: RangeValue): boolean {
		return other instanceof LinkValue && other.group === this.group;
	}
}

/** Replace every link, for a draft being opened. */
export const setSectionLinksEffect = StateEffect.define<readonly SectionLink[]>();

/**
 * Make these header positions one group, in the coordinates of the document
 * *before* this transaction's changes.
 *
 * Before, because the effect travels in the same transaction as any edit it
 * comes with (one press has to be one undo), and the picker chose its headers
 * against the document it was looking at. The field maps them.
 *
 * One effect covers linking, re-linking and unlinking: every named header
 * leaves whatever group it was in first, and fewer than two survivors is not a
 * link, so a lone header simply comes loose.
 */
export const setSectionLinkEffect = StateEffect.define<{
	headers: readonly number[];
	record?: SectionLink;
	refresh?: boolean;
}>();

const transferPassageEffect = StateEffect.define<readonly PassageMember[]>();
const reconnectPassageEffect = StateEffect.define<readonly PassageMember[]>();
const detachPassageEffect = StateEffect.define<PassageMember>();
/** Passages carried into the document a change leaves. The `run` stays behind with its coordinates. */
function mapPassages(value: PassageState, changes: ChangeDesc): PassageState {
	const mapped = (member: PassageMember): PassageMember => ({
		header: changes.mapPos(member.header, 1),
		from: changes.mapPos(member.from, -1),
		to: changes.mapPos(member.to, 1)
	});
	return {
		passages: value.passages.map((passage) => ({ members: passage.members.map(mapped) })),
		detached: value.detached.map(mapped)
	};
}

/**
 * Complete replacement in the resulting document's coordinates (a composition
 * commit, and `Keep only here`). A filter that runs later may add a change of
 * its own to the same transaction, and the passages follow it.
 */
export const replacePassageStateEffect = StateEffect.define<PassageState>({
	map: (value, changes) => (changes.empty ? value : mapPassages(value, changes))
});

/**
 * An edit the mirror carried into other copies: the section it was made in and
 * the sections it reached, as header offsets of the transaction's start state.
 * The receipt (`linked-edit.ts`) reads it; the mirror is its only author.
 */
export const linkedEditEffect = StateEffect.define<{
	source: number;
	reached: readonly number[];
}>();

/** `Keep only here` takes a mirrored edit back out of its copies; the mirror leaves it alone. */
export const keepOnlyHereAnnotation = Annotation.define<true>();

/**
 * Whether a transaction that leaves the lyrics alone changed the links: which
 * sections are linked, or what they share. Linking and unlinking, a passage
 * change from the Linking panel, a draft's links being replaced, and the undo
 * or redo of any of those. The mirror's own effects travel with an edit and
 * never match, and neither does a composition settling its text.
 */
export function changesSectionLinks(transaction: Transaction): boolean {
	return (
		!transaction.docChanged &&
		transaction.effects.some(
			(effect) =>
				effect.is(setSectionLinkEffect) ||
				effect.is(setSectionLinksEffect) ||
				effect.is(setLinkHolesEffect) ||
				effect.is(reconnectPassageEffect) ||
				effect.is(detachPassageEffect) ||
				effect.is(restoreSectionLinksEffect)
		)
	);
}

/**
 * Replace every divergent run in the document, in pre-change coordinates.
 *
 * The whole list rather than one group's, because the caller already holds the
 * state it needs to compute it and a field that had to work out which runs
 * belonged to the group being changed would have to parse the document to find
 * out, twice, once here and once in the caller.
 */
export const setLinkHolesEffect = StateEffect.define<readonly TextRange[]>();

/**
 * Keep this programmatic edit in the addressed linked copy. Unlike the
 * one-shot UI mode, the span travels on the edit itself, so resolving a model
 * proposal and applying it cannot be split by a selection change.
 */
export const applyOnlyHereAnnotation = Annotation.define<TextRange>();

/**
 * The linked section the user is editing independently.
 *
 * This is a working mode rather than draft content: its header maps through
 * edits, survives caret movement, and is deliberately not persisted.
 */
interface TypeOnlyHereState {
	header: number;
}

const setTypeOnlyHereEffect = StateEffect.define<TypeOnlyHereState | undefined>();

/** Marks the transaction that consumed `Type only here` and changed link shape. */
const typeOnlyHereAppliedEffect = StateEffect.define<null>();

/** A carrying clipboard supplies its own intent instead of recovering the old draft's. */
export const pastedSectionMetadata = Annotation.define<boolean>();

/**
 * Put the groups and their divergent runs back exactly as they were, in the
 * coordinates of the document the effect lands in.
 *
 * This is the history's, not the picker's. Undo restores the *words* by
 * reversing changes, and a `StateField` reversed nothing, so deleting a linked
 * section and pressing undo brought the section back with the link silently
 * gone, which is a half-reversal and the worst kind. The runs travel with the
 * membership for the same reason: undoing the press that made two lines agree
 * has to bring back the difference it closed.
 *
 * The `map` is not optional decoration: an effect stored in the history with no
 * `map` is **dropped** the moment it has to be mapped through a later change,
 * which is most of the time and fails silently.
 */
const restoreSectionLinksEffect = StateEffect.define<{
	groups: readonly (readonly number[])[];
	holes: readonly TextRange[];
	passages: PassageState;
}>({
	map: (value, changes) => ({
		groups: value.groups.map((group) => group.map((pos) => changes.mapPos(pos, 1))),
		holes: value.holes.map((hole) => ({
			from: changes.mapPos(hole.from, -1),
			to: changes.mapPos(hole.to, 1)
		})),
		// No `run`: it was read in coordinates this mapping leaves behind.
		passages: mapPassages(value.passages, changes)
	})
});

function clamp(state: EditorState, pos: number): number {
	return Math.min(Math.max(pos, 0), state.doc.length);
}

function rebuild(
	state: EditorState,
	groups: Iterable<[string, Iterable<number>]>
): RangeSet<LinkValue> {
	const ranges: Range<LinkValue>[] = [];
	for (const [group, positions] of groups) {
		const starts = new Set<number>();
		for (const position of positions) {
			starts.add(state.doc.lineAt(clamp(state, position)).from);
		}
		if (starts.size < 2) {
			continue;
		}
		const value = new LinkValue(group);
		for (const start of starts) {
			const line = state.doc.lineAt(start);
			ranges.push(value.range(line.from, line.to));
		}
	}
	return RangeSet.of(ranges, true);
}

function groupsOf(links: RangeSet<LinkValue>): Map<string, number[]> {
	const groups = new Map<string, number[]>();
	const cursor = links.iter();
	while (cursor.value) {
		const positions = groups.get(cursor.value.group) ?? [];
		positions.push(cursor.from);
		groups.set(cursor.value.group, positions);
		cursor.next();
	}
	return groups;
}

/**
 * Drop the members whose header line was wholly erased, before anything is
 * mapped. Map the start forward and the end backward: if they meet, every
 * character the membership described is gone. See `dropErasedAnchors`.
 */
function dropErased(links: RangeSet<LinkValue>, changes: ChangeDesc): RangeSet<LinkValue> {
	const survivors: Range<LinkValue>[] = [];
	const cursor = links.iter();
	while (cursor.value) {
		const erased =
			cursor.to > cursor.from && changes.mapPos(cursor.from, 1) >= changes.mapPos(cursor.to, -1);
		if (!erased) {
			survivors.push(cursor.value.range(cursor.from, cursor.to));
		}
		cursor.next();
	}
	return RangeSet.of(survivors, true);
}

function linksFromLines(state: EditorState, links: readonly SectionLink[]): RangeSet<LinkValue> {
	const groups: [string, number[]][] = [];
	for (const link of links) {
		const positions = (link.lines ?? [])
			.filter((line) => Number.isInteger(line) && line >= 1 && line <= state.doc.lines)
			.map((line) => state.doc.line(line).from);
		if (positions.length >= 2) {
			groups.push([randomId(), positions]);
		}
	}
	return rebuild(state, groups);
}

export const sectionLinkField = StateField.define<RangeSet<LinkValue>>({
	create: () => RangeSet.empty,
	update(value, transaction) {
		let links = transaction.docChanged
			? rebuild(
					transaction.state,
					groupsOf(dropErased(value, transaction.changes).map(transaction.changes))
				)
			: value;

		for (const effect of transaction.effects) {
			if (effect.is(setSectionLinksEffect)) {
				links = linksFromLines(transaction.state, effect.value);
			} else if (effect.is(restoreSectionLinksEffect)) {
				// Already in this document's coordinates: the history mapped it on the
				// way here, which is exactly what the effect's own `map` is for.
				links = rebuild(
					transaction.state,
					effect.value.groups.map((group): [string, readonly number[]] => [randomId(), group])
				);
			} else if (effect.is(setSectionLinkEffect)) {
				const seated = effect.value.headers.map(
					(header) =>
						transaction.state.doc.lineAt(
							clamp(transaction.state, transaction.changes.mapPos(header, 1))
						).from
				);
				const claimed = new Set(seated);
				const groups: [string, number[]][] = [];
				for (const [group, positions] of groupsOf(links)) {
					const kept = positions.filter((position) => !claimed.has(position));
					if (kept.length > 0) {
						groups.push([group, kept]);
					}
				}
				groups.push([randomId(), seated]);
				links = rebuild(transaction.state, groups);
			}
		}

		return links;
	}
});

/**
 * Carry the divergent runs through an edit, dropping the ones the edit wrote
 * over.
 *
 * The rule is one line and it is the whole invariant: a run survives a change
 * that is **contained** in it and dies to a change that merely **overlaps** it.
 *
 * Contained is the user editing the words they had already set aside: the run
 * absorbs it and nothing is carried to the peers. Overlapping is an edit that
 * reached across the run's edge, which is the user writing over a difference,
 * and `expandOverHoles` has already widened the mirrored span to swallow the
 * same run in every other copy. So the two rules name the same set from
 * opposite ends, and the counts stay equal without anything having to be
 * counted.
 *
 * The ends map outwards, `from` backwards and `to` forwards, so a run is greedy
 * at its edges: typing at the end of a word that was deliberately this copy's
 * own leaves it this copy's own.
 */
function carryHoles(holes: readonly TextRange[], changes: ChangeDesc): TextRange[] {
	if (holes.length === 0) {
		return [];
	}
	const doomed = new Set<number>();
	changes.iterChangedRanges((fromA, toA) => {
		holes.forEach((hole, index) => {
			const overlaps = fromA < hole.to && hole.from < toA;
			const contained = hole.from <= fromA && toA <= hole.to;
			if (overlaps && !contained) {
				doomed.add(index);
			}
		});
	});
	return holes
		.filter((_, index) => !doomed.has(index))
		.map((hole) => ({
			from: changes.mapPos(hole.from, -1),
			to: changes.mapPos(hole.to, 1)
		}))
		.filter((hole) => hole.from <= hole.to);
}

function sortHoles(holes: readonly TextRange[]): TextRange[] {
	return [...holes].sort((left, right) => left.from - right.from || left.to - right.to);
}

/** Every run this document's linked sections do not keep in step, in document order. */
export const linkHolesField = StateField.define<readonly TextRange[]>({
	create: () => [],
	update(value, transaction) {
		let holes = transaction.docChanged ? carryHoles(value, transaction.changes) : value;
		for (const effect of transaction.effects) {
			if (effect.is(setSectionLinksEffect)) {
				holes = holesFromRecords(transaction.state, effect.value);
			} else if (effect.is(restoreSectionLinksEffect)) {
				holes = sortHoles(effect.value.holes);
			} else if (effect.is(setLinkHolesEffect)) {
				holes = sortHoles(
					effect.value.map((hole) => ({
						from: transaction.changes.mapPos(hole.from, -1),
						to: transaction.changes.mapPos(hole.to, 1)
					}))
				);
			}
		}
		return holes;
	}
});

function emptyPassages(): PassageState {
	return { passages: [], detached: [] };
}

/** A stored passage may cross a temporary blank line, but never another header. */
function passageBounds(parsed: ParsedDocument, header: number): TextRange | undefined {
	const section = parsed.sections.find((candidate) => candidate.header?.from === header);
	if (!section?.header) return undefined;
	const next = parsed.sections.find(
		(candidate) => candidate.header && candidate.header.from > header
	);
	return { from: section.header.to, to: next?.header?.from ?? parsed.text.length };
}

function validPassages(state: EditorState, value: PassageState): PassageState {
	const parsed = parsedDocumentForState(state);
	const groups = memberGroups(state, parsed);
	const ownGroup = new Map(
		groups.flatMap((headers, index) => headers.map((header) => [header, index] as const))
	);
	const valid = (member: PassageMember) => {
		const bounds = passageBounds(parsed, member.header);
		return (
			ownGroup.has(member.header) &&
			bounds &&
			member.from >= bounds.from &&
			member.to <= bounds.to &&
			member.from <= member.to
		);
	};
	const passages: SharedPassage[] = [];
	for (const passage of value.passages) {
		const parts = new Map<number, PassageMember[]>();
		for (const member of passage.members) {
			if (!valid(member)) continue;
			const group = ownGroup.get(member.header)!;
			const members = parts.get(group) ?? [];
			members.push(member);
			parts.set(group, members);
		}
		for (const members of parts.values()) {
			if (
				members.length >= 2 &&
				members.every(
					(member) =>
						state.doc.sliceString(member.from, member.to) ===
						state.doc.sliceString(members[0]!.from, members[0]!.to)
				)
			) {
				passages.push({ members });
			}
		}
	}
	return {
		passages: coalescePassages(passages, value.detached),
		detached: value.detached.filter(valid)
	};
}

function passageRecordFor(state: EditorState, member: PassageMember): LinkPassageOccurrence {
	const from = state.doc.lineAt(clamp(state, member.from));
	const to = state.doc.lineAt(clamp(state, member.to));
	return {
		headerLine: state.doc.lineAt(clamp(state, member.header)).number,
		line: from.number,
		column: member.from - from.from,
		endLine: to.number,
		endColumn: member.to - to.from
	};
}

function passagesFromRecords(state: EditorState, records: readonly SectionLink[]): PassageState {
	const result = emptyPassages();
	const parsed = parsedDocumentForState(state);
	const lineTexts = state.doc.toString().split('\n');
	for (const record of records) {
		const headers = record.lines
			.filter((line) => Number.isInteger(line) && line >= 1 && line <= state.doc.lines)
			.map((line) => state.doc.line(line).from);
		if (headers.length < 2) continue;
		const checked = validateLinkPassages(record, record.lines, lineTexts);
		if (checked.passages !== undefined) {
			const read = (member: LinkPassageOccurrence): PassageMember => ({
				header: state.doc.line(member.headerLine).from,
				from: state.doc.line(member.line).from + member.column,
				to: state.doc.line(member.endLine).from + member.endColumn
			});
			result.passages.push(
				...checked.passages.map((passage) => ({ members: passage.members.map(read) }))
			);
			result.detached.push(...(checked.detached ?? []).map(read));
			continue;
		}
		// Old holes cannot distinguish detected variation from an explicit local
		// edit. Preserve them as exclusions, including deliberately equal wording.
		const holes = holesFromRecords(state, [record]);
		const members = headers.map((header) => memberShape(parsed, holes, header));
		if (members.some((member) => !member)) continue;
		// SAFETY: the preceding guard rejects every missing member.
		const shapes = members as MemberShape[];
		const bodies = shapes.map((member) => state.doc.sliceString(member.body.from, member.body.to));
		if (!record.holes) {
			const aligned = alignBodies(bodies);
			shapes.forEach((member, index) => {
				member.holes = aligned[index] ?? [];
			});
		}
		if (new Set(shapes.map((member) => member.holes.length)).size !== 1) {
			result.detached.push(...shapes.map((member) => ({ header: member.header, ...member.body })));
			continue;
		}
		const count = shapes[0]!.holes.length;
		for (let slot = 0; slot <= count; slot++) {
			const shared = shapes.map((member) => ({
				header: member.header,
				from: member.body.from + (slot === 0 ? 0 : member.holes[slot - 1]!.to),
				to: slot === count ? member.body.to : member.body.from + member.holes[slot]!.from
			}));
			if (
				shared.every(
					(member) =>
						member.from <= member.to &&
						state.doc.sliceString(member.from, member.to) ===
							state.doc.sliceString(shared[0]!.from, shared[0]!.to)
				) &&
				(shared[0]!.from < shared[0]!.to || count === 0)
			)
				result.passages.push({ members: shared });
		}
		result.detached.push(
			...shapes.flatMap((member) =>
				member.holes.map((hole) => ({
					header: member.header,
					from: member.body.from + hole.from,
					to: member.body.from + hole.to
				}))
			)
		);
	}
	return result;
}

/**
 * Where this transaction leaves a typing run (`PassageState.run`). Text inserted up to the
 * caret starts or continues one, an edit elsewhere (a mirrored copy, an IME commit's peers)
 * carries it with the caret, and any other caret move ends it. Undo and redo type nothing.
 * They return `restored`, the run of the state they put back, when the caret is back on it.
 * Read as typing, their changes would carry a run onto text that run never reached.
 */
function typingRun(
	previous: number | undefined,
	transaction: Transaction,
	restored: number | undefined
): number | undefined {
	const caret = transaction.newSelection.main;
	if (!caret.empty) return undefined;
	if (transaction.isUserEvent('undo') || transaction.isUserEvent('redo'))
		return restored === caret.head ? restored : undefined;
	if (!transaction.docChanged) return previous === caret.head ? previous : undefined;
	let typed = false;
	transaction.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
		if (fromB < toB && toB === caret.head) typed = true;
	}, true);
	if (typed) return caret.head;
	return previous !== undefined &&
		transaction.changes.mapPos(previous, -1) === caret.head &&
		transaction.changes.mapPos(previous, 1) === caret.head
		? caret.head
		: undefined;
}

/** The editing model; the legacy holes remain only a wording-comparison adapter. */
export const sectionPassageField = StateField.define<PassageState>({
	create: emptyPassages,
	update(value, transaction) {
		const edits: TextEdit[] = [];
		transaction.changes.iterChanges((from, to, _fromB, _toB, insert) => {
			edits.push({ from, to, insert: insert.toString() });
		});
		let next = transaction.docChanged
			? mapPassageState(
					value,
					transaction.changes,
					edits,
					transaction.startState.doc.toString(),
					transaction.newDoc.toString()
				)
			: value;
		const parsed = parsedDocumentForState(transaction.state);
		for (const effect of transaction.effects) {
			if (effect.is(setSectionLinksEffect)) {
				next = passagesFromRecords(transaction.state, effect.value);
			} else if (effect.is(replacePassageStateEffect)) {
				next = effect.value;
			} else if (effect.is(restoreSectionLinksEffect)) {
				next = effect.value.passages;
			} else if (effect.is(setSectionLinkEffect)) {
				const headers = effect.value.headers.map((header) => transaction.changes.mapPos(header, 1));
				const inGroup = (member: PassageMember) => headers.includes(member.header);
				if (effect.value.record) {
					const restored = passagesFromRecords(transaction.state, [effect.value.record]);
					next = {
						passages: [
							...next.passages.map((passage) => ({
								members: passage.members.filter((member) => !inGroup(member))
							})),
							...restored.passages
						],
						detached: [...next.detached.filter((member) => !inGroup(member)), ...restored.detached]
					};
					continue;
				}
				const bodies = headers.flatMap((header) => {
					const body = sectionBodyRange(parsed, header);
					return body
						? [
								{
									header,
									from: body.from,
									text: transaction.state.doc.sliceString(body.from, body.to)
								}
							]
						: [];
				});
				let candidates: PassageState = { passages: alignPassages(bodies), detached: [] };
				if (!effect.value.refresh) {
					for (const detached of next.detached.filter(inGroup))
						candidates = detachPassageRange(candidates, detached);
				}
				const oldGroups = memberGroups(
					transaction.startState,
					parsedDocumentForState(transaction.startState)
				).map((group) => group.map((header) => transaction.changes.mapPos(header, 1)));
				const extended = extendPassages(
					next.passages,
					candidates.passages,
					effect.value.refresh ? [] : oldGroups,
					effect.value.refresh ? [] : next.detached
				);
				next = {
					passages: extended,
					detached: effect.value.refresh
						? clearPassageExclusions(
								next.detached,
								extended.flatMap((passage) => passage.members.filter(inGroup))
							)
						: next.detached
				};
			} else if (effect.is(transferPassageEffect) || effect.is(reconnectPassageEffect)) {
				next = applyPassageTransfer(
					next,
					transaction.changes,
					effect.value,
					effect.is(reconnectPassageEffect)
				);
			} else if (effect.is(detachPassageEffect)) {
				const member = effect.value;
				next = detachPassageRange(next, {
					header: transaction.changes.mapPos(member.header, 1),
					from: transaction.changes.mapPos(member.from, -1),
					to: transaction.changes.mapPos(member.to, 1)
				});
			}
		}
		const settled = validPassages(transaction.state, next);
		// Restored and replaced states carry the run of the moment they were read.
		// Only this transaction says where the caret now stands, and only history
		// puts the caret back where that run was.
		const run = typingRun(value.run, transaction, next.run);
		return run === undefined ? settled : { ...settled, run };
	}
});

interface LinkComposition {
	base: EditorState;
	changes: ChangeSet;
}

/** Hold the settled correspondence while the browser rewrites provisional IME text. */
export const sectionLinkCompositionField = StateField.define<LinkComposition | undefined>({
	create: () => undefined,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setComposingEffect)) {
				if (!effect.value) return undefined;
				if (!value) return { base: transaction.startState, changes: transaction.changes };
			}
		}
		return value && transaction.docChanged
			? { ...value, changes: value.changes.compose(transaction.changes) }
			: value;
	}
});

/**
 * Whether the links this transaction sets are the draft's model following a
 * lyric edit, and not links arriving from somewhere else.
 *
 * A draft that carries a conversion model restates its links beside every
 * edit to the lyrics, in the transaction that makes the edit. A format switch,
 * an undo, a redo and a draft read back replace the links, and so does every
 * link command, which changes no lyric.
 */
function linksFollowEdit(transaction: Transaction): boolean {
	return (
		transaction.docChanged &&
		transaction.effects.some((effect) => effect.is(setConversionStateEffect)) &&
		transaction.annotation(Transaction.addToHistory) !== false &&
		!transaction.isUserEvent('input.profile') &&
		!transaction.isUserEvent('undo') &&
		!transaction.isUserEvent('redo')
	);
}

/** The linked section currently being edited independently, if any. */
export const typeOnlyHereField = StateField.define<TypeOnlyHereState | undefined>({
	create: () => undefined,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setTypeOnlyHereEffect)) {
				return effect.value;
			}
			// Links that arrive end the mode: the section it was switched on for
			// may be linked to something else now, or to nothing. Links restated
			// beside the writer's own key are the same links, and ending the
			// mode there sent the next key to every copy.
			if (
				(effect.is(setSectionLinksEffect) || effect.is(setSectionLinkEffect)) &&
				!linksFollowEdit(transaction)
			) {
				return undefined;
			}
		}
		if (!value) {
			return undefined;
		}
		return transaction.docChanged
			? { header: transaction.changes.mapPos(value.header, -1) }
			: value;
	}
});

/**
 * Make undo reverse the links along with the words.
 *
 * Every history event carries the groups and their runs as they stood before
 * it, so undoing anything (a deleted section, a difference closed, an unlink
 * that moved no text at all) puts the shape back with the text. Redo works out
 * of the same machinery: the undo transaction records its own before-state on
 * the way past.
 *
 * Emitted whenever links exist or a link effect is in flight, rather than only
 * where the field actually changed. Comparing would mean reading the new state
 * from inside the facet the new state is still being built for; a handful of
 * numbers per history event is the cheaper certainty.
 */
export const sectionLinkHistory = invertedEffects.of((transaction) => {
	const before = transaction.startState.field(sectionLinkField, false);
	const holes = transaction.startState.field(linkHolesField, false) ?? [];
	const passages = transaction.startState.field(sectionPassageField, false) ?? emptyPassages();
	const linkEffect = transaction.effects.some(
		(effect) =>
			effect.is(setSectionLinkEffect) ||
			effect.is(setLinkHolesEffect) ||
			effect.is(replacePassageStateEffect) ||
			effect.is(restoreSectionLinksEffect)
	);
	if (!before || (before.size === 0 && !linkEffect)) {
		return [];
	}
	if (!transaction.docChanged && !linkEffect) {
		return [];
	}
	return [
		restoreSectionLinksEffect.of({ groups: [...groupsOf(before).values()], holes, passages })
	];
});

/** One member of a group: where its body is, and which parts of it are its own. */
interface MemberShape {
	header: number;
	body: TextRange;
	/** Divergent runs, body-relative and in order. */
	holes: TextRange[];
}

function memberShape(
	parsed: ParsedDocument,
	holes: readonly TextRange[],
	header: number
): MemberShape | undefined {
	const body = sectionBodyRange(parsed, header);
	if (!body) {
		return undefined;
	}
	return {
		header,
		body,
		holes: holes
			.filter((hole) => body.from <= hole.from && hole.to <= body.to)
			.map((hole) => ({ from: hole.from - body.from, to: hole.to - body.from }))
	};
}

/**
 * Header offsets in every group, read off the membership ranges.
 *
 * Takes the parse rather than reaching for one, so a caller that already holds
 * it (which is every caller on a hot path) pays for one.
 */
function memberGroups(state: EditorState, parsed: ParsedDocument): number[][] {
	const links = state.field(sectionLinkField, false);
	if (!links || links.size === 0) {
		return [];
	}
	const groups: number[][] = [];
	for (const positions of groupsOf(links).values()) {
		const headers = positions.flatMap((position) => {
			const line = state.doc.lineAt(clamp(state, position));
			const header = parsed.sections.find(
				(section) =>
					section.header && section.header.from >= line.from && section.header.to <= line.to
			)?.header;
			return header ? [header.from] : [];
		});
		if (headers.length >= 2) {
			groups.push(headers.sort((left, right) => left - right));
		}
	}
	return groups;
}

/**
 * Whether an edit here sits under the header of a linked section, which is the
 * only place the mirror carries one from. A caller about to plan many edits
 * asks this first and plans only the ones that could have a copy.
 */
export function inLinkedSection(state: EditorState, range: TextRange): boolean {
	const parsed = parsedDocumentForState(state);
	return memberGroups(state, parsed)
		.flat()
		.some((header) => {
			const owned = passageBounds(parsed, header);
			return !!owned && owned.from <= range.from && range.to <= owned.to;
		});
}

/**
 * The other members of this header's group, in document order.
 *
 * Exported for sync mode, which needs to know that the section a run has just
 * walked into is the same words as one it has already timed. It answers off the
 * membership ranges alone and never looks at the divergent runs: a peer whose
 * last line is its own is still a peer whose *first* lines were typed once, and
 * a run copying its timings is copying a rhythm rather than any text.
 *
 * Takes the parse rather than reaching for one, like `memberGroups` itself, so
 * a caller on the tap path pays for one.
 */
export function linkedPeerHeaders(
	state: EditorState,
	parsed: ParsedDocument,
	headerFrom: number
): number[] {
	const group = memberGroups(state, parsed).find((headers) => headers.includes(headerFrom));
	return group ? group.filter((header) => header !== headerFrom) : [];
}

/**
 * How far down two linked members a run may pair lines by position.
 *
 * `linkedFill` dates a repeat's lines from a peer's by index, and that
 * arithmetic assumes the two copies share a line structure, which the merge
 * model deliberately does not require: a chorus carrying a line its peer lacks
 * is the shape the whole feature was rebuilt for. Every line at or after such a
 * difference pairs with the wrong peer line, and the time it would take is
 * plausible and wrong by an amount nobody can see, the automatic anchor
 * stamp's failure, arriving through the link. Nothing downstream can catch it:
 * the derived times still increase, so the monotonicity guard passes.
 *
 * A shared run is byte-identical in every member by construction, so pairing is
 * provably safe up to the first divergent run that moves a line boundary, one
 * whose text, in either member, contains a line break. A word-level difference
 * (`my love` against `my friend`) moves nothing and pairs on, which is the
 * common case the fill must keep.
 *
 * It aligns the pair afresh rather than reading the stored runs, and that is
 * the semantics rather than caution. Stored intent is the mirror's question
 * (a mistake against a decision), and the fill is not asking it: what pairs a
 * line with a line is the text as it stands, and a record written without runs
 * (`{ lines: [...] }`, every draft from before differences existed) describes
 * exactly the group this most needs to be true of.
 *
 * Returns each member's own document position for that run's start: line starts
 * strictly *before* it pair one-to-one. `Infinity` where nothing in either copy
 * moves a line boundary, and `undefined` where the pair's shape cannot be
 * described at all, which is a peer no fill should trust.
 */
export function linePairingLimits(
	state: EditorState,
	parsed: ParsedDocument,
	headerFrom: number,
	peerFrom: number
): { own: number; peer: number } | undefined {
	const shapes = groupShape(state, parsed, [headerFrom, peerFrom], { realign: true });
	const own = shapes?.[0];
	const peer = shapes?.[1];
	if (!own || !peer || own.holes.length !== peer.holes.length) {
		return undefined;
	}
	for (let index = 0; index < own.holes.length; index += 1) {
		const ownHole = own.holes[index];
		const peerHole = peer.holes[index];
		if (!ownHole || !peerHole) {
			return undefined;
		}
		const moved = [
			{ member: own, hole: ownHole },
			{ member: peer, hole: peerHole }
		].some(({ member, hole }) =>
			state.doc.sliceString(member.body.from + hole.from, member.body.from + hole.to).includes('\n')
		);
		if (moved) {
			return { own: own.body.from + ownHole.from, peer: peer.body.from + peerHole.from };
		}
	}
	return { own: Infinity, peer: Infinity };
}

/** Current wording comparison for review; stored passages alone govern mirroring. */
function groupShape(
	state: EditorState,
	parsed: ParsedDocument,
	headers: readonly number[],
	options: { realign?: boolean } = {}
): MemberShape[] | undefined {
	const shapes = headers.map((header) => memberShape(parsed, [], header));
	if (shapes.some((shape) => !shape)) return undefined;
	// SAFETY: the preceding guard rejects every missing shape.
	const members = shapes as MemberShape[];
	const bodies = members.map((member) => state.doc.sliceString(member.body.from, member.body.to));
	const aligned = alignBodies(bodies);
	members.forEach((member, index) => {
		member.holes = aligned[index] ?? [];
	});
	// A comparison explains current wording. Explicit exclusions that happen to
	// have equal text remain reviewable, but never drive automatic mirroring.
	if (!options.realign) {
		for (const detached of state.field(sectionPassageField, false)?.detached ?? []) {
			const source = members.find((member) => member.header === detached.header);
			if (!source) continue;
			const ordered = [source, ...members.filter((member) => member !== source)];
			addDifference(ordered, ordered, detached, true);
		}
	}
	return members;
}

function applyTextEdits(text: string, edits: readonly TextEdit[]): string {
	let cursor = 0;
	let output = '';
	for (const edit of edits) {
		output += text.slice(cursor, edit.from);
		output += edit.insert;
		cursor = edit.to;
	}
	return output + text.slice(cursor);
}

/** Make one peer header carry the source header's exact performer legend. */
function mirroredLegendEdit(
	text: string,
	header: SectionHeader,
	legend: string | undefined
): TextEdit | undefined {
	if (legend === undefined) {
		const removal = legendRemovalRange(header);
		return removal ? { ...removal, insert: '' } : undefined;
	}
	if (header.legendRange) {
		if (text.slice(header.legendRange.from, header.legendRange.to) === legend) return undefined;
		return { from: header.legendRange.from, to: header.legendRange.to, insert: legend };
	}
	const at = header.closed ? header.to - 1 : header.to;
	return { from: at, to: at, insert: `: ${legend}` };
}

/**
 * Expand a validated performer assignment across one linked section group.
 *
 * The ordinary mirror deliberately refuses scattered edits. Performer
 * assignment is the exception whose meaning is known: its header edit names
 * the slots used by its body edits. Leaving either half local creates markup a
 * linked peer cannot interpret, so every peer receives both halves in the same
 * atomic edit and therefore in the same undo step.
 *
 * A peer is carried only whole: when its legend matched the source's before
 * the edit and every body edit has a destination in it. A peer whose legend
 * already differed (its own ad-lib voice) or whose wording diverged is left
 * exactly as it was, and `peersSkipped` tells the dispatcher to keep the
 * ordinary mirror from carrying the body half there on its own.
 *
 * `reached` names the peers the edit actually rewrites, by header position.
 * It is the picker's scope line: the same computation that will write the
 * peers says, before the press, which ones they are.
 */
/** Style slots of a section's sung characters, other than those `skip` excludes. */
function sungSlots(section: Section, skip: (at: number) => boolean): Set<StyleSlot> {
	const slots = new Set<StyleSlot>();
	for (const line of section.lines) {
		for (let index = 0; index < line.text.length; index += 1) {
			const at = line.from + index;
			if (!/[\p{L}\p{N}]/u.test(line.text[index] ?? '') || skip(at)) continue;
			const span = line.styleSpans.find((candidate) => candidate.from <= at && at < candidate.to);
			if (!span) slots.add(1);
			else if (!('unsupported' in span) && span.contentFrom <= at && at < span.contentTo)
				slots.add(span.slot);
		}
	}
	return slots;
}

/**
 * The slots of a peer's sung words that no shared passage covers: the lyrics a
 * performer edit cannot reach there, whose singer is read off the legend.
 */
function unsharedSungSlots(section: Section, passages: PassageState): Set<StyleSlot> {
	const header = section.header?.from;
	const covers = (members: readonly PassageMember[], at: number) =>
		members.some((member) => member.header === header && member.from <= at && at < member.to);
	const shared = passages.passages.flatMap((passage) => passage.members);
	return sungSlots(section, (at) => covers(shared, at) && !covers(passages.detached, at));
}

function nameInSlot(header: SectionHeader, slot: StyleSlot): string | undefined {
	return header.legendGroups.find((group) => group.styleSlot === slot)?.rawNameText;
}

/** An expanded performer edit, and whether any linked peer was left out of it. */
interface LinkedPerformerEdit {
	edit: AtomicDocumentEdit;
	peersSkipped: boolean;
	/** Headers of the linked peers the expanded edit rewrites. */
	reached: number[];
}

/** Marks an edit whose linked peers were already decided; the mirror stays out. */
export const linkedPerformerAnnotation = Annotation.define<true>();

/**
 * A performer edit kept in its own linked section: the body ranges it rewrites
 * there, in pre-change coordinates. The mirror carries nothing to the peers and
 * records each range as that copy's own wording, the exception `Edit this
 * section only` records for a typed edit.
 */
export const localPerformerAnnotation = Annotation.define<{
	header: number;
	ranges: readonly TextRange[];
}>();

/** The headed section a performer edit anchored at `anchor` is made in. */
function performerSourceSection(parsed: ParsedDocument, anchor: number): Section | undefined {
	return parsed.sections.find(
		(section) =>
			section.header &&
			(section.from === anchor ||
				section.header.from === anchor ||
				(section.from <= anchor && anchor <= section.to))
	);
}

/** Where a performer edit stands among linked sections, by header position. */
export interface LinkedPerformerScope {
	/** The section the edit is made in. */
	section: number;
	/** Every other member of its link, in document order. */
	peers: number[];
	/** `Edit this section only` is on there, so no edit leaves the section. */
	sectionOnly: boolean;
}

/**
 * The link a performer edit at `anchor` would be made inside, or `undefined`
 * for a section no link holds. Membership alone: which peers a given edit
 * rewrites is `expandLinkedPerformerEdit`'s `reached`.
 */
export function linkedPerformerScope(
	state: EditorState,
	anchor: number
): LinkedPerformerScope | undefined {
	const parsed = parsedDocumentForState(state);
	const header = performerSourceSection(parsed, anchor)?.header;
	if (!header) return undefined;
	const peers = linkedPeerHeaders(state, parsed, header.from);
	return peers.length
		? { section: header.from, peers, sectionOnly: isTypeOnlyHere(state, header.from) }
		: undefined;
}

/**
 * The same, in the words a reader is shown: sections named as the Linking
 * panel names them, and with `edit` the peers that edit would rewrite. The
 * names come from the expansion that will do the writing, so the list a card
 * shows before the press is the list of what the press changes.
 */
export function linkedPerformerReach(
	state: EditorState,
	anchor: number,
	edit?: AtomicDocumentEdit
): LinkedPerformerReach | undefined {
	const scope = linkedPerformerScope(state, anchor);
	if (!scope) return undefined;
	const names = linkingSectionNames(parsedDocumentForState(state));
	const name = (header: number) => names.get(header) ?? 'linked section';
	const reach: LinkedPerformerReach = {
		peers: scope.peers.map(name),
		sectionOnly: scope.sectionOnly
	};
	if (edit) reach.reached = expandLinkedPerformerEdit(state, edit, anchor).reached.map(name);
	return reach;
}

/**
 * What keeps a performer edit in its own linked section: the annotation that
 * stops the mirror and names the body ranges to record as local. `undefined`
 * where no link holds the section, and the edit is then an ordinary one.
 */
export function localPerformerEdit(
	state: EditorState,
	edit: AtomicDocumentEdit,
	anchor: number
): { header: number; ranges: TextRange[] } | undefined {
	const scope = linkedPerformerScope(state, anchor);
	if (!scope) return undefined;
	const body = sectionBodyRange(parsedDocumentForState(state), scope.section);
	return {
		header: scope.section,
		ranges: body
			? edit.edits
					.filter((change) => body.from <= change.from && change.to <= body.to)
					.map(({ from, to }) => ({ from, to }))
			: []
	};
}

export function expandLinkedPerformerEdit(
	state: EditorState,
	edit: AtomicDocumentEdit,
	anchor: number
): LinkedPerformerEdit {
	const parsed = parsedDocumentForState(state);
	const sourceSection = performerSourceSection(parsed, anchor);
	const sourceHeader = sourceSection?.header;
	const unexpanded: LinkedPerformerEdit = { edit, peersSkipped: false, reached: [] };
	if (!sourceSection || !sourceHeader) return unexpanded;
	if (isTypeOnlyHere(state, sourceHeader.from)) return unexpanded;

	const group = memberGroups(state, parsed).find((headers) => headers.includes(sourceHeader.from));
	if (!group) return unexpanded;
	const ordered = [sourceHeader.from, ...group.filter((header) => header !== sourceHeader.from)];
	const members = groupShape(state, parsed, ordered);
	const source = members?.[0];
	if (!members || !source) return unexpanded;

	const changedText = applyTextEdits(state.doc.toString(), edit.edits);
	const changedSource = parseDocument(changedText).sections.find(
		(section) => section.header?.from === sourceHeader.from
	);
	const changedSourceHeader = changedSource?.header;
	if (!changedSource || !changedSourceHeader) return unexpanded;
	// Who sings the rest of the source once the edit lands: the singers a
	// peer's own unshared words may newly be given.
	const selected = edit.selectionAfter;
	const restNames = new Set(
		[
			...sungSlots(
				changedSource,
				(at) =>
					selected !== undefined &&
					Math.min(selected.anchor, selected.head) <= at &&
					at < Math.max(selected.anchor, selected.head)
			)
		].map((slot) => nameInSlot(changedSourceHeader, slot))
	);

	const bodyEdits = edit.edits.filter(
		(change) => source.body.from <= change.from && change.to <= source.body.to
	);
	const passages = state.field(sectionPassageField, false) ?? emptyPassages();
	const text = state.doc.toString();
	const targetsByEdit = bodyEdits.map((change) =>
		passageTargets(passages, text, sourceHeader.from, change)
	);
	const legendChanged = changedSourceHeader.legend !== sourceHeader.legend;
	const additions: TextEdit[] = [];
	const reached: number[] = [];
	let skippedPeer = false;
	for (const peer of members.slice(1)) {
		const peerHeader = parsed.sections.find(
			(section) => section.header?.from === peer.header
		)?.header;
		if (!peerHeader) continue;
		// A peer is carried only whole: its legend already said what the source's
		// did, every body edit lands in it, and the new legend gives its own
		// unshared words to the singer they already had (or, if unnamed, to one
		// who sings the rest of the source). Otherwise its styling means
		// something else (its own ad-lib, a slot another voice holds) or the new
		// legend would misdescribe lyrics it alone has, so it is left as it was.
		const peerTargets = targetsByEdit.map((targets) =>
			targets.find((target) => target.header === peer.header)
		);
		const peerSection = parsed.sections.find((section) => section.header === peerHeader);
		const reassigned =
			legendChanged &&
			peerSection !== undefined &&
			[...unsharedSungSlots(peerSection, passages)].some((slot) => {
				const before = nameInSlot(sourceHeader, slot);
				const after = nameInSlot(changedSourceHeader, slot);
				return before === undefined ? !restNames.has(after) : before !== after;
			});
		if (
			(peerHeader.legend ?? '') !== (sourceHeader.legend ?? '') ||
			peerTargets.some((target) => !target) ||
			reassigned
		) {
			skippedPeer = true;
			continue;
		}
		const carried = additions.length;
		const headerEdit = legendChanged
			? mirroredLegendEdit(text, peerHeader, changedSourceHeader.legend)
			: undefined;
		if (headerEdit) additions.push(headerEdit);
		peerTargets.forEach((target, index) => {
			const change = bodyEdits[index];
			if (target && change && text.slice(target.from, target.to) !== change.insert) {
				additions.push({ from: target.from, to: target.to, insert: change.insert });
			}
		});
		if (additions.length > carried) reached.push(peer.header);
	}

	if (additions.length === 0) return { edit, peersSkipped: skippedPeer, reached };
	const edits = [...edit.edits, ...additions].sort(
		(left, right) => left.from - right.from || left.to - right.to
	);
	const precedingDelta = additions
		.filter((change) => change.to <= sourceHeader.from)
		.reduce((delta, change) => delta + change.insert.length - (change.to - change.from), 0);
	const expanded: AtomicDocumentEdit = { ...edit, edits };
	if (edit.selectionAfter) {
		expanded.selectionAfter = {
			anchor: edit.selectionAfter.anchor + precedingDelta,
			head: edit.selectionAfter.head + precedingDelta
		};
	}
	return { edit: expanded, peersSkipped: skippedPeer, reached: reached.sort((a, b) => a - b) };
}

/** Body-relative runs put back into document coordinates. */
function absoluteHoles(members: readonly MemberShape[]): TextRange[] {
	return sortHoles(
		members.flatMap((member) =>
			member.holes.map((hole) => ({
				from: member.body.from + hole.from,
				to: member.body.from + hole.to
			}))
		)
	);
}

/** Every hole outside these members, which another group's shape may still need. */
function holesOutside(state: EditorState, members: readonly MemberShape[]): TextRange[] {
	const holes = state.field(linkHolesField, false) ?? [];
	return holes.filter(
		(hole) => !members.some((member) => member.body.from <= hole.from && hole.to <= member.body.to)
	);
}

/** What the mode says when it is switched, by its key or by the phone's scope bar. */
export const SECTION_ONLY_ON =
	'Editing only this section. Changes anywhere in it stay here until you turn this off.';
export const SECTION_ONLY_OFF =
	'Editing only this section turned off. Future edits to shared words will update the linked sections.';
export const SECTION_ONLY_REFUSED =
	'Place the caret or a selection in a linked section before toggling Edit this section only.';

/** Whether this header still belongs to a coherent linked group. */
export function canTypeOnlyHere(state: EditorState, headerFrom: number): boolean {
	const parsed = parsedDocumentForState(state);
	const group = memberGroups(state, parsed).find((headers) => headers.includes(headerFrom));
	return !!group && !!groupShape(state, parsed, group);
}

export function isTypeOnlyHere(state: EditorState, headerFrom: number): boolean {
	return state.field(typeOnlyHereField, false)?.header === headerFrom;
}

/** Toggle independent editing for one linked section. */
export function typeOnlyHere(view: EditorView, headerFrom: number): boolean {
	if (!canTypeOnlyHere(view.state, headerFrom)) {
		return false;
	}
	const active = isTypeOnlyHere(view.state, headerFrom);
	view.dispatch({
		effects: setTypeOnlyHereEffect.of(active ? undefined : { header: headerFrom }),
		annotations: Transaction.addToHistory.of(false)
	});
	return true;
}

/** Turn off local section editing; Escape uses this only without attached audio. */
export function cancelTypeOnlyHere(view: EditorView): boolean {
	if (!view.state.field(typeOnlyHereField, false)) {
		return false;
	}
	view.dispatch({
		effects: setTypeOnlyHereEffect.of(undefined),
		annotations: Transaction.addToHistory.of(false)
	});
	view.state
		.field(editorCallbacksField, false)
		?.onAnnouncement('Editing only this section turned off.');
	return true;
}

/** Persist exact passage intent, with a local-only fallback for older applications. */
export function sectionLinksFor(state: EditorState): SectionLink[] {
	const value = state.field(sectionPassageField, false) ?? emptyPassages();
	const parsed = parsedDocumentForState(state);
	return memberGroups(state, parsed).map((headers) => {
		const lines = headers.map((header) => state.doc.lineAt(header).number);
		const passages = value.passages.flatMap((passage) => {
			const members = passage.members.filter((member) => headers.includes(member.header));
			return members.length >= 2
				? [{ members: members.map((member) => passageRecordFor(state, member)) }]
				: [];
		});
		// An older tab ignores passages. Whole-body holes ensure it never treats
		// this richer link as permission to replace every version with one body.
		const holes = headers.flatMap((header) => {
			const body = sectionBodyRange(parsed, header);
			if (!body) return [];
			const range = passageRecordFor(state, { header, ...body });
			return [
				{
					line: range.line,
					column: range.column,
					endLine: range.endLine,
					endColumn: range.endColumn
				}
			];
		});
		const detached = value.detached
			.filter((member) => headers.includes(member.header))
			.map((member) => passageRecordFor(state, member));
		const record: SectionLink = { lines, holes, passages };
		if (detached.length) record.detached = detached;
		return record;
	});
}

/** Preview exactly the compatible connections an explicit refresh can establish. */
export function linkConnectionsFor(
	state: EditorState,
	headers: readonly number[]
): LinkConnectionPreview[] {
	const parsed = parsedDocumentForState(state);
	const current = state.field(sectionPassageField, false) ?? emptyPassages();
	const bodies = headers.flatMap((header) => {
		const body = sectionBodyRange(parsed, header);
		return body
			? [{ header, from: body.from, text: state.doc.sliceString(body.from, body.to) }]
			: [];
	});
	return extendPassages(current.passages, alignPassages(bodies)).flatMap((passage) => {
		const members = passage.members.filter((member) => headers.includes(member.header));
		const source = members[0];
		if (!source || members.length < 2) return [];
		const text = state.doc.sliceString(source.from, source.to);
		if (!text.trim()) return [];
		const existing = passageTargets(current, state.doc.toString(), source.header, source);
		return [
			{
				text,
				from: source.from,
				headers: members.map((member) => member.header),
				added: members
					.slice(1)
					.some(
						(member) =>
							!existing.some(
								(peer) =>
									peer.header === member.header &&
									peer.from === member.from &&
									peer.to === member.to
							)
					)
			}
		];
	});
}

/** Stored runs put back on the document, dropping any the text no longer has room for. */
function holesFromRecords(state: EditorState, links: readonly SectionLink[]): TextRange[] {
	const holes: TextRange[] = [];
	for (const link of links) {
		for (const hole of link.holes ?? []) {
			if (
				!Number.isInteger(hole.line) ||
				hole.line < 1 ||
				hole.line > state.doc.lines ||
				!Number.isInteger(hole.endLine) ||
				hole.endLine < 1 ||
				hole.endLine > state.doc.lines
			) {
				continue;
			}
			const start = state.doc.line(hole.line);
			const end = state.doc.line(hole.endLine);
			const from = Math.min(start.from + Math.max(0, hole.column), start.to);
			const to = Math.min(end.from + Math.max(0, hole.endColumn), end.to);
			if (from <= to) {
				holes.push({ from, to });
			}
		}
	}
	return sortHoles(holes);
}

/** What the picker shows in its second list, read off the group's shape. */
export function linkDifferencesFor(
	state: EditorState,
	headers: readonly number[],
	options: { realign?: boolean } = {}
): LinkDifference[] {
	const members = groupShape(state, parsedDocumentForState(state), headers, options);
	if (!members || members.length < 2) {
		return [];
	}
	return describeLinkDifferences(state.doc.toString(), members);
}

/**
 * The wording a difference collapses to when the user stops keeping it.
 *
 * The chosen copy's, including an absent phrase. Only a wholly empty body is the one
 * case where the section in front of the user cannot win: an untyped
 * `[Chorus 3]` is a request to be *filled*, and letting its emptiness win would
 * answer it by emptying the chorus that had the words. The group, never the
 * document, because a copy the user did not tick is not part of what they asked
 * for.
 */
function winningWording(
	state: EditorState,
	members: readonly MemberShape[],
	index: number,
	replaceFrom?: number
): string {
	const textFor = (member: MemberShape): string => {
		const hole = member.holes[index];
		return hole
			? state.doc.sliceString(member.body.from + hole.from, member.body.from + hole.to)
			: '';
	};
	// Whichever copy the user named, and the opened one only as the default.
	const source = members.find((member) => member.header === replaceFrom) ?? members[0];
	const own = source ? textFor(source) : '';
	if (
		own.trim().length > 0 ||
		!source ||
		state.doc.sliceString(source.body.from, source.body.to).trim().length > 0
	) {
		return own;
	}
	return members.map(textFor).find((text) => text.trim().length > 0) ?? own;
}

/**
 * Tie these sections together, keeping every word they already disagree on.
 *
 * This is the correction the whole feature turned on. A group used to be one
 * body repeated, so linking meant overwriting every copy from the one in front
 * of the user, which made a chorus that differed by a single line unlinkable,
 * because the only offer on the table destroyed the difference the user meant
 * to keep. Linking now writes nothing at all by default: `alignBodies` works
 * out which words the copies already share, those become the shared runs, and
 * everything else is set aside as each copy's own.
 *
 * Making copies agree is still available and is now expressed in the same call:
 * `keepDifferent[i] === false` collapses difference `i` to one wording, so
 * the destructive act is something the user asks for per difference rather than
 * the price of linking at all.
 */
export function linkSections(view: EditorView, choice: SectionLinkChoice): number {
	const { headers } = choice;
	const parsed = parsedDocumentForState(view.state);
	// Each leaves on an effect of its own, ahead of the group that stays: named
	// together they would simply become a second group of their own.
	const leaving = (choice.unlink ?? [])
		.filter((header) => !headers.includes(header))
		.map((header) => setSectionLinkEffect.of({ headers: [header] }));
	if (headers.length < 2) {
		view.dispatch({
			selection: { anchor: headers[0] ?? view.state.selection.main.head },
			effects: [
				...leaving,
				...(headers.length > 0 || leaving.length === 0
					? [setSectionLinkEffect.of({ headers: [...headers] })]
					: []),
				setLinkHolesEffect.of(
					holesOutside(view.state, groupShape(view.state, parsed, headers) ?? [])
				)
			]
		});
		return headers.length;
	}

	// `groupShape` decides for itself whether this set already has a shape worth
	// honouring: a membership that is changing is aligned afresh, while a group
	// answering only for its own differences keeps the intent it carries.
	const members = groupShape(view.state, parsed, headers);
	if (!members) {
		return 0;
	}

	const shaped = members.map((member) => ({ ...member, holes: [...member.holes] }));

	// The answer about existing differences is resolved against the shape the
	// card was showing, *before* a new one is added: inserting first would shift
	// every index the user's ticks were given against, silently, and collapse the
	// wrong difference.
	const changes: TextEdit[] = [];
	const reconnected: PassageMember[][] = [];
	const keep = choice.keepDifferent;
	const surviving: MemberShape[] = shaped.map((member) => ({ ...member, holes: [] }));
	const count = shaped[0]?.holes.length ?? 0;
	for (let index = 0; index < count; index += 1) {
		const kept = keep?.[index] ?? true;
		if (kept) {
			shaped.forEach((member, position) => {
				const hole = member.holes[index];
				if (hole) surviving[position]?.holes.push(hole);
			});
			continue;
		}
		const text = winningWording(
			view.state,
			shaped,
			index,
			choice.replaceFromByDifference?.[index] ?? choice.replaceFrom
		);
		reconnected.push(
			shaped.flatMap((member) => {
				const hole = member.holes[index];
				return hole
					? [
							{
								header: member.header,
								from: member.body.from + hole.from,
								to: member.body.from + hole.to
							}
						]
					: [];
			})
		);
		for (const member of shaped) {
			const hole = member.holes[index];
			if (!hole) continue;
			const from = member.body.from + hole.from;
			const to = member.body.from + hole.to;
			if (view.state.doc.sliceString(from, to) !== text) {
				changes.push({ from, to, insert: text });
			}
		}
	}
	// The review dialog's answers name whole lines' differing words directly, in
	// this document's coordinates, so nothing here depends on how the group's
	// shape happened to cut them. A range outside its member's lyrics means the
	// answer was given against a different document, and nothing is applied.
	for (const answer of choice.unify ?? []) {
		const ranges = answer.ranges.filter((range) => headers.includes(range.header));
		for (const range of ranges) {
			const body = shaped.find((member) => member.header === range.header)?.body;
			if (!body || range.from > range.to || range.from < body.from || range.to > body.to) return 0;
		}
		if (ranges.length < 2) continue;
		reconnected.push(ranges.map(({ header, from, to }) => ({ header, from, to })));
		for (const range of ranges) {
			if (view.state.doc.sliceString(range.from, range.to) !== answer.text) {
				changes.push({ from: range.from, to: range.to, insert: answer.text });
			}
		}
	}
	changes.sort((left, right) => left.from - right.from);
	if (changes.some((change, index) => index > 0 && change.from < changes[index - 1]!.to)) return 0;

	// An empty copy takes its source's lyrics as they will read, corrections
	// included. It is written whole and joined by the alignment that follows, the
	// same way two identical choruses are: there is no older wording to keep.
	const fills: TextEdit[] = [];
	for (const fill of choice.fills ?? []) {
		const target = shaped.find((member) => member.header === fill.header);
		const source = shaped.find((member) => member.header === fill.from);
		if (!target || !source || target === source) continue;
		if (view.state.doc.sliceString(target.body.from, target.body.to).trim()) continue;
		const lyrics = applyTextEdits(
			view.state.doc.sliceString(source.body.from, source.body.to),
			changes
				.filter((change) => source.body.from <= change.from && change.to <= source.body.to)
				.map((change) => ({
					from: change.from - source.body.from,
					to: change.to - source.body.from,
					insert: change.insert
				}))
		);
		if (!lyrics.trim()) continue;
		fills.push({ from: target.body.from, to: target.body.to, insert: lyrics });
	}
	changes.push(...fills);
	changes.sort((left, right) => left.from - right.from);

	// Translated against the shape as it stood, because that is the layout the
	// selection's offsets were measured in; the run then joins the survivors and
	// the effect carries it in the same pre-change coordinates every other run is
	// carried in, so closing a neighbouring difference shifts it correctly.
	if (choice.makeDifferent) {
		addDifference(shaped, surviving, choice.makeDifferent);
	}

	// The header stops being selected, and that is load-bearing rather than
	// tidiness: the card opened *because* the header was selected whole, and the
	// selection survives the edit, so leaving it there would reopen the card the
	// user just answered on the next settled anchor report. A collapsed selection
	// reports no anchor at all.
	const opened = headers[0] ?? 0;
	const caret =
		opened +
		changes
			.filter((change) => change.to <= opened)
			.reduce((shift, change) => shift + change.insert.length - (change.to - change.from), 0);

	const spec: TransactionSpec = {
		selection: { anchor: caret },
		effects: [
			...leaving,
			setSectionLinkEffect.of({ headers: [...headers], refresh: choice.refreshConnections }),
			setLinkHolesEffect.of([...holesOutside(view.state, shaped), ...absoluteHoles(surviving)]),
			...reconnected.map((members) => reconnectPassageEffect.of(members)),
			...(choice.makeDifferent
				? [detachPassageEffect.of({ header: headers[0]!, ...choice.makeDifferent })]
				: [])
		]
	};
	if (changes.length > 0) spec.changes = changes;
	view.dispatch(spec);
	return headers.length;
}

/**
 * Set a span of the source aside as its own, and the words facing it in every
 * peer with it.
 *
 * The span is translated rather than searched for, through the same arithmetic
 * the mirror uses: a position in shared text is the same distance from the
 * nearest difference in every copy, so "these five characters" means the same
 * five characters everywhere without a word of either copy being compared.
 */
function addDifference(
	members: MemberShape[],
	into: MemberShape[],
	span: TextRange,
	allowEmpty = false
): boolean {
	const source = members[0];
	if (!source) {
		return false;
	}
	const relative = { from: span.from - source.body.from, to: span.to - source.body.from };
	if (
		relative.from < 0 ||
		relative.to > source.body.to - source.body.from ||
		(allowEmpty ? relative.from > relative.to : relative.from >= relative.to) ||
		holeContaining(source.holes, relative.from, relative.to) !== undefined
	) {
		return false;
	}
	let widenedFrom = relative.from;
	let widenedTo = relative.to;
	for (const hole of source.holes) {
		if (hole.to >= widenedFrom && hole.from <= widenedTo) {
			widenedFrom = Math.min(widenedFrom, hole.from);
			widenedTo = Math.max(widenedTo, hole.to);
		}
	}
	let firstHole = 0;
	while (firstHole < source.holes.length && (source.holes[firstHole]?.to ?? 0) < widenedFrom) {
		firstHole += 1;
	}
	let lastHole = firstHole;
	while (lastHole < source.holes.length && (source.holes[lastHole]?.from ?? 0) <= widenedTo) {
		lastHole += 1;
	}
	const widened = { from: widenedFrom, to: widenedTo, firstHole, lastHole };
	if (widened.firstHole !== widened.lastHole) {
		// The selection reached across a difference that is already there, so what
		// it names is not one new run but a rewrite of several. Left alone.
		return false;
	}
	const sourceLength = source.body.to - source.body.from;
	const added = members.map((member) =>
		member === source
			? relative
			: translateSpan(
					{ holes: source.holes, length: sourceLength },
					{ holes: member.holes, length: member.body.to - member.body.from },
					widened
				)
	);
	// All or none. A run that landed in some copies and not others would leave the
	// group with different counts, which every translation downstream refuses:
	// the link would go quiet rather than fail, which is the worse failure.
	if (added.some((range) => !range)) {
		return false;
	}
	added.forEach((range, position) => {
		const member = into[position];
		if (!range || !member) return;
		member.holes.push(range);
		member.holes.sort((left, right) => left.from - right.from || left.to - right.to);
	});
	return true;
}

/** Find the linked owner, retaining a body split temporarily by an internal blank line. */
function passageSource(state: EditorState, range: TextRange): number | undefined {
	const parsed = parsedDocumentForState(state);
	const passages = state.field(sectionPassageField, false)?.passages ?? [];
	for (const header of memberGroups(state, parsed).flat()) {
		const body = sectionBodyRange(parsed, header);
		if (!body) continue;
		const end = Math.max(
			body.to,
			...passages.flatMap((passage) =>
				passage.members.filter((member) => member.header === header).map((member) => member.to)
			)
		);
		if (body.from <= range.from && range.to <= end) return header;
	}
	return undefined;
}

/** A linked section, and the gap between its last lyric and a position below it. */
interface SectionAbove {
	header: number;
	body: TextRange;
}

/**
 * The linked section whose last lyric stands above `at` with nothing between
 * them but blank space and at least one line break: the place Enter at a
 * section's end leaves the caret.
 */
function linkedSectionAbove(
	state: EditorState,
	parsed: ParsedDocument,
	at: number
): SectionAbove | undefined {
	for (const header of memberGroups(state, parsed).flat()) {
		const body = sectionBodyRange(parsed, header);
		if (!body || body.to >= at) continue;
		const gap = state.doc.sliceString(body.to, at);
		if (/^[\t\r\n ]+$/u.test(gap) && gap.includes('\n')) return { header, body };
	}
	return undefined;
}

/** Lyrics typed below a linked section that made it longer, and the copies that grow with it. */
interface TerminalExtension {
	header: number;
	/** The gap the typed text closed, as the section's own member. */
	own: PassageMember;
	/** What each recipient is given: the break and the lyrics below it. */
	insert: string;
	/** Where each recipient takes it. None where the endings are worded apart. */
	targets: PassageMember[];
}

/**
 * The plan for text typed at `at`, below `above`'s last lyric. `after` is the
 * document with the text in it, ending at `typedTo`. The section has to have
 * grown over the text, with no lyric of its own left below it: lyrics a copy
 * already held under the gap are in no link and are never sent on.
 *
 * The mirror plans a committed edit with it and `sectionLinkScope` asks it
 * about a lyric that has not been typed yet, so the scope stated on the empty
 * line names the copies the next key writes to.
 */
function terminalExtension(
	state: EditorState,
	value: PassageState,
	above: SectionAbove,
	at: number,
	after: ParsedDocument,
	typedTo: number
): TerminalExtension | undefined {
	const { header, body } = above;
	// The header stands above the insertion, so it is where it was.
	const grown = sectionBodyRange(after, header);
	if (!grown || grown.to < typedTo) return undefined;
	if (after.text.slice(typedTo, grown.to).trim()) return undefined;
	const insert = after.text.slice(body.to, grown.to);
	return {
		header,
		own: { header, from: body.to, to: at },
		insert,
		targets: passageTargets(
			value,
			state.doc.toString(),
			header,
			{ from: body.to, to: body.to },
			insert
		)
	};
}

function commitLinkedComposition(transaction: Transaction): TransactionSpec | undefined {
	if (!transaction.effects.some((effect) => effect.is(setComposingEffect) && !effect.value))
		return undefined;
	const composing = transaction.startState.field(sectionLinkCompositionField, false);
	if (!composing) return undefined;
	const base = composing.base;
	const value = base.field(sectionPassageField, false);
	if (!value) return undefined;
	if (base.doc.eq(transaction.newDoc)) {
		return {
			effects: replacePassageStateEffect.of(value),
			userEvent: 'input.type.compose',
			sequential: true
		};
	}
	const change = narrowEdit(0, base.doc.toString(), transaction.newDoc.toString());
	const header = passageSource(base, change);
	if (header === undefined) return undefined;
	const local = isTypeOnlyHere(base, header);
	const targets = local
		? []
		: passageTargets(value, base.doc.toString(), header, change, change.insert);
	// Preedit may have replaced a whole word several times. Its historical
	// ChangeSet does not describe the size of the final correction honestly;
	// use the minimal NET edit for both source and peer coordinates.
	const composed = ChangeSet.of(change, base.doc.length);
	const additions = targets.map((member) => ({
		from: composed.mapPos(member.from, 1),
		to: composed.mapPos(member.to, 1),
		insert: change.insert
	}));
	const peerChanges = ChangeSet.of(additions, transaction.newDoc.length);
	const complete = composed.compose(peerChanges);
	const after = peerChanges.apply(transaction.newDoc);
	const edits: TextEdit[] = [];
	complete.iterChanges((from, to, _fromB, _toB, insert) => {
		edits.push({ from, to, insert: insert.toString() });
	});
	let next = mapPassageState(value, complete, edits, base.doc.toString(), after.toString());
	if (targets.length)
		next = applyPassageTransfer(next, complete, [
			{ header, from: change.from, to: change.to },
			...targets
		]);
	if (local)
		next = detachPassageRange(next, {
			header: complete.mapPos(header, 1),
			from: complete.mapPos(change.from, -1),
			to: complete.mapPos(change.to, 1)
		});
	return {
		changes: peerChanges,
		effects: [
			replacePassageStateEffect.of(next),
			...(targets.length
				? [
						linkedEditEffect.of({
							source: composing.changes.mapPos(header, 1),
							reached: targets.map((member) => composing.changes.mapPos(member.header, 1))
						})
					]
				: [])
		],
		// CodeMirror deliberately joins a compose commit to its provisional edits,
		// even after a long pause choosing a character. One composition, one undo.
		userEvent: 'input.type.compose',
		sequential: true
	};
}

export function sectionLinkMirror(): Extension {
	return EditorState.transactionFilter.of((transaction) => {
		if (
			transaction.annotation(profileProjection) ||
			profileForState(transaction.startState) === 'musixmatch'
		)
			return transaction;
		const composition = commitLinkedComposition(transaction);
		if (composition) return [transaction, composition];
		if (
			!transaction.docChanged ||
			transaction.isUserEvent('undo') ||
			transaction.isUserEvent('redo')
		)
			return transaction;
		if (
			transaction.effects.some(
				(effect) => effect.is(setSectionLinkEffect) || effect.is(setSectionLinksEffect)
			)
		)
			return transaction;
		const before = transaction.startState;
		const value = before.field(sectionPassageField, false);
		if (!value || before.field(editorComposingField, false)) return transaction;
		if (
			transaction.isUserEvent('input.paste') &&
			!transaction.annotation(pastedSectionMetadata) &&
			!transaction.annotation(applyOnlyHereAnnotation)
		) {
			const links = before.field(sectionLinkField);
			// Ordinary body pastes still use the mirror. Recovery is only needed
			// when a replacement erased an existing member's header.
			if (dropErased(links, transaction.changes).size < links.size) {
				const recovered = recoverPastedSectionLinks(
					parsedDocumentForState(before),
					parsedDocumentForState(transaction.state),
					[...groupsOf(links).values()],
					value
				);
				if (recovered)
					return [
						transaction,
						{
							effects: restoreSectionLinksEffect.of({ ...recovered, holes: [] }),
							sequential: true
						}
					];
			}
		}
		if (transaction.annotation(linkedPerformerAnnotation)) return transaction;
		if (transaction.annotation(keepOnlyHereAnnotation)) return transaction;
		// A performer edit the picker kept in its own section: nothing is carried,
		// and what it rewrote there becomes that copy's own wording, so later
		// shared typing does not write over the variation.
		const local = transaction.annotation(localPerformerAnnotation);
		if (local) {
			const ranges = local.ranges.filter(
				(range) =>
					!value.detached.some(
						(member) =>
							member.header === local.header && member.from <= range.from && range.to <= member.to
					)
			);
			if (!ranges.length) return transaction;
			return [
				transaction,
				{
					effects: [
						...ranges.map((range) =>
							detachPassageEffect.of({ header: local.header, from: range.from, to: range.to })
						),
						typeOnlyHereAppliedEffect.of(null)
					]
				}
			];
		}
		const onlyHere = transaction.annotation(applyOnlyHereAnnotation);
		if (
			onlyHere &&
			(!Number.isSafeInteger(onlyHere.from) ||
				!Number.isSafeInteger(onlyHere.to) ||
				onlyHere.from < 0 ||
				onlyHere.from > onlyHere.to ||
				onlyHere.to > before.doc.length)
		) {
			throw new RangeError('The local linked-section edit has an invalid range.');
		}
		const changes: TextEdit[] = [];
		transaction.changes.iterChanges((from, to, _fromB, _toB, insert) => {
			if (onlyHere && (from < onlyHere.from || to > onlyHere.to))
				throw new RangeError('The local linked-section edit leaves its addressed range.');
			changes.push({ from, to, insert: insert.toString() });
		});
		const source = passageSource(
			before,
			onlyHere ?? { from: changes[0]!.from, to: changes.at(-1)!.to }
		);
		const parsed = parsedDocumentForState(before);
		if (source === undefined) {
			// Enter at the terminal edge first creates space outside the body.
			// Once lyrics fill it, the same parsed section has demonstrably grown.
			if (onlyHere || changes.length !== 1 || changes[0]!.from !== changes[0]!.to)
				return transaction;
			const change = changes[0]!;
			const above = linkedSectionAbove(before, parsed, change.from);
			if (!above || isTypeOnlyHere(before, above.header)) return transaction;
			const extension = terminalExtension(
				before,
				value,
				above,
				change.from,
				parsedDocumentForState(transaction.state),
				change.from + change.insert.length
			);
			if (!extension?.targets.length) return transaction;
			const { header, own, insert, targets } = extension;
			const edits = targets.map((member) => ({
				from: transaction.changes.mapPos(member.from, 1),
				to: transaction.changes.mapPos(member.to, 1),
				insert
			}));
			return [
				transaction,
				{
					changes: edits,
					effects: [
						transferPassageEffect.of([own, ...targets]),
						linkedEditEffect.of({
							source: header,
							reached: targets.map((member) => member.header)
						})
					],
					sequential: true
				}
			];
		}
		if (onlyHere || isTypeOnlyHere(before, source)) {
			const ranges = (onlyHere ? [onlyHere] : changes).filter(
				(range) =>
					!value.detached.some(
						(member) =>
							member.header === source && member.from <= range.from && range.to <= member.to
					)
			);
			if (!ranges.length) return transaction;
			return [
				transaction,
				{
					effects: [
						...ranges.map((range) =>
							detachPassageEffect.of({ header: source, from: range.from, to: range.to })
						),
						typeOnlyHereAppliedEffect.of(null)
					]
				}
			];
		}
		const additions: TextEdit[] = [];
		const transfers: PassageMember[][] = [];
		for (const change of changes) {
			const body = sectionBodyRange(parsed, source);
			if (body && change.from === body.to && change.to === body.to) {
				const grown = sectionBodyRange(
					parsedDocumentForState(transaction.state),
					transaction.changes.mapPos(source, 1)
				);
				if (!grown || grown.to <= transaction.changes.mapPos(body.to, -1)) continue;
			}
			const targets = passageTargets(value, before.doc.toString(), source, change, change.insert);
			for (const target of targets)
				additions.push({ from: target.from, to: target.to, insert: change.insert });
			if (targets.length)
				transfers.push([{ header: source, from: change.from, to: change.to }, ...targets]);
		}
		if (!additions.length) return transaction;
		additions.sort((a, b) => a.from - b.from || a.to - b.to);
		// Every destination is planned from one snapshot. Refuse an inconsistent
		// mapping as a unit rather than apply overlapping edits to another copy.
		if (additions.some((edit, index) => index > 0 && additions[index - 1]!.to > edit.from))
			return transaction;
		return [
			transaction,
			{
				changes: additions.map((edit) => ({
					...edit,
					from: transaction.changes.mapPos(edit.from, 1),
					to: transaction.changes.mapPos(edit.to, 1)
				})),
				effects: [
					...transfers.map((members) => transferPassageEffect.of(members)),
					linkedEditEffect.of({
						source,
						reached: [
							...new Set(transfers.flatMap((members) => members.slice(1).map((m) => m.header)))
						]
					})
				],
				sequential: true
			}
		];
	});
}

/** Keep the shell's persisted copy of link ranges current after apply and undo. */
export function typeOnlyHereNotifier(): Extension {
	return EditorView.updateListener.of((update) => {
		const changed = update.transactions.some((transaction) =>
			transaction.effects.some(
				(effect) => effect.is(typeOnlyHereAppliedEffect) || effect.is(restoreSectionLinksEffect)
			)
		);
		if (changed) {
			update.state.field(editorCallbacksField, false)?.onSectionLinksChanged?.();
		}
		if (update.selectionSet && !update.state.field(editorComposingField, false)) {
			const before = sectionLinkScope(update.startState);
			const after = sectionLinkScope(update.state);
			if (after && (before?.header !== after.header || before.scope.label !== after.scope.label)) {
				update.state.field(editorCallbacksField, false)?.onAnnouncement(after.scope.label);
			}
		}
	});
}

const scopes = new WeakMap<EditorState, { scope: LinkedScope | undefined }>();

/**
 * Where the next key lands. The same complete-operation planner supplies both
 * the readout and actual mirroring: a Genius draft's passages here, a
 * Musixmatch draft's conversion mirror in `conversion-linked.ts`.
 */
export function sectionLinkScope(state: EditorState): LinkedScope | undefined {
	// One answer per state: the decorations, the pinned strip, the announcer and
	// the shell all ask after the same transaction.
	const known = scopes.get(state);
	if (known) return known.scope;
	const scope = settledSectionLinkScope(state);
	scopes.set(state, { scope });
	return scope;
}

/** Provisional IME text keeps the scope that was settled before it. */
function settledSectionLinkScope(state: EditorState): LinkedScope | undefined {
	const composition = state.field(sectionLinkCompositionField, false);
	if (!composition)
		return profileForState(state) === 'musixmatch'
			? conversionLinkScope(state)
			: readSectionLinkScope(state);
	const settled = sectionLinkScope(composition.base);
	const at = (position: number) => composition.changes.mapPos(position, 1);
	return settled
		? {
				...settled,
				header: at(settled.header),
				anchor: at(settled.anchor),
				members: settled.members.map(at),
				peers: settled.peers.map(at)
			}
		: undefined;
}

/** A letter stands in for the lyric a caret below a section has not typed yet. */
const LYRIC_PROBE = 'a';

/**
 * What the mirror would do with a lyric typed at a caret below a linked
 * section's last line: its own plan (`terminalExtension`), asked about a
 * document that holds one letter there.
 */
function extensionAt(
	state: EditorState,
	value: PassageState,
	at: number
): TerminalExtension | undefined {
	const above = linkedSectionAbove(state, parsedDocumentForState(state), at);
	if (!above) return undefined;
	const text = state.doc.toString();
	const after = parseDocument(`${text.slice(0, at)}${LYRIC_PROBE}${text.slice(at)}`, {
		profile: profileForState(state),
		language: state.field(editorContextField, false)?.language
	});
	return terminalExtension(state, value, above, at, after, at + LYRIC_PROBE.length);
}

function readSectionLinkScope(state: EditorState): LinkedScope | undefined {
	const range = state.selection.main;
	const value = state.field(sectionPassageField, false);
	if (!value) return undefined;
	// Below a section's last line the caret is in no body yet. A lyric typed
	// there makes the section longer, and the scope is that lyric's.
	const extension =
		passageSource(state, range) === undefined && range.empty
			? extensionAt(state, value, range.from)
			: undefined;
	const header = extension?.header ?? passageSource(state, range);
	if (header === undefined) return undefined;
	const parsed = parsedDocumentForState(state);
	const names = linkingSectionNames(parsed);
	const name = names.get(header) ?? 'linked section';
	const members = memberGroups(state, parsed).find((group) => group.includes(header)) ?? [header];
	const pack = state.field(editorContextField, false)?.languagePack;
	const written = new Map(
		parsed.sections.flatMap((section) =>
			section.header ? [[section.header.from, section.header.rawNamePart] as const] : []
		)
	);
	const named = members.map((member) => {
		const word = written.get(member);
		return {
			name: names.get(member) ?? 'linked section',
			kind: word === undefined ? undefined : linkingSectionKind(pack, word)
		};
	});
	if (isTypeOnlyHere(state, header))
		return {
			header,
			anchor: header,
			name,
			members,
			named,
			peers: [],
			local: true,
			scope: { label: 'Editing this section only' }
		};
	const peersFor = (span: TextRange) =>
		passageTargets(value, state.doc.toString(), header, span).map((peer) => peer.header);
	const reached = (found: readonly number[]) =>
		found.map((peer) => ({ key: peer, name: names.get(peer) ?? 'linked section' }));
	const peers = extension ? extension.targets.map((peer) => peer.header) : peersFor(range);
	let keys: Parameters<typeof describeLinkedScope>[1];
	if (range.empty) {
		const text = state.doc.toString();
		keys = {
			backward: reached(
				peersFor({ from: findClusterBreak(text, range.from, false), to: range.from })
			),
			forward: reached(peersFor({ from: range.from, to: findClusterBreak(text, range.from, true) }))
		};
	}
	const scope = describeLinkedScope(reached(peers), keys);
	return { header, anchor: header, name, scope, members, named, peers, local: false };
}

/**
 * Headers carry scope. Every linked section marks the words it shares with no
 * other copy, and the section holding the caret also marks what it shares:
 * with every copy, or with only some of them.
 */
export const sectionLinkDecorations = EditorView.decorations.compute(
	[
		'selection',
		sectionLinkField,
		sectionPassageField,
		typeOnlyHereField,
		sectionLinkCompositionField
	],
	(state): DecorationSet => {
		const field = state.field(sectionLinkField, false);
		if (!field || field.size === 0) return Decoration.none;
		const marks: Range<Decoration>[] = [];
		const local = state.field(typeOnlyHereField, false);
		const scope = sectionLinkScope(state);
		const cursor = field.iter();
		while (cursor.value) {
			const localHeader = local?.header === cursor.from;
			if (localHeader)
				marks.push(Decoration.line({ class: 'll-section-only-header' }).range(cursor.from));
			marks.push(
				Decoration.widget({
					widget: new SectionLinkMarker(
						cursor.from,
						localHeader,
						typeOnlyHere,
						scope?.header === cursor.from ? scope.scope : undefined
					),
					side: 1
				}).range(cursor.to)
			);
			cursor.next();
		}
		const parsed = parsedDocumentForState(state);
		const passages = state.field(sectionPassageField, false)?.passages ?? [];
		for (const group of memberGroups(state, parsed)) {
			for (const header of group) {
				const body = sectionBodyRange(parsed, header);
				if (!body) continue;
				const shared = passages
					.flatMap((passage) => {
						const own = passage.members.find(
							(member) => member.header === header && member.from < member.to
						);
						if (!own) return [];
						const others = passage.members
							.filter((member) => member.header !== header && group.includes(member.header))
							.map((member) => member.header);
						return [{ from: own.from, to: own.to, others }];
					})
					.sort((a, b) => a.from - b.from);
				// Shared stretches are drawn where the next key is about to land and
				// nowhere else: one section at a time, and none while it edits alone.
				const active = scope?.header === header && !scope.local;
				marks.push(...sharedStretchMarks(body, shared, group.length - 1, active));
			}
		}
		return Decoration.set(marks, true);
	}
);

/**
 * `Keep only here`, as link state: the passages `base` would hold had `edits`
 * been made with `Edit this section only` on. `edits` and `changes` describe the
 * typing copy's own net change against `base`, and the answer is in the
 * coordinates of the document they produce. `lyrics` is where that copy's
 * lyrics start: a change to the header above them (its legend, cleaned up with
 * the edit) is the copy's own and is no passage.
 */
export function localizedPassages(
	base: PassageState,
	header: number,
	lyrics: number,
	edits: readonly TextEdit[],
	changes: ChangeSet,
	before: string,
	after: string
): PassageState {
	let next = mapPassageState(base, changes, edits, before, after);
	for (const edit of edits) {
		if (edit.to < lyrics) continue;
		next = detachPassageRange(next, {
			header: changes.mapPos(header, 1),
			from: changes.mapPos(Math.max(edit.from, lyrics), -1),
			to: changes.mapPos(edit.to, 1)
		});
	}
	return { passages: next.passages, detached: next.detached };
}

/**
 * What one header owns: its own line and the lyrics below it, down to the next
 * header, wherever that is. `lyrics` is where the lyrics start.
 */
export function ownedSpan(
	state: EditorState,
	header: number
): (TextRange & { lyrics: number }) | undefined {
	const lyrics = passageBounds(parsedDocumentForState(state), header);
	return lyrics && { from: header, to: lyrics.to, lyrics: lyrics.from };
}
