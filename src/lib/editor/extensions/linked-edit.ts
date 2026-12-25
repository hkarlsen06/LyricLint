// Rules: docs/subsystems/section-links.md.
import { invertedEffects, undo } from '@codemirror/commands';
import { ChangeSet, RangeSet, StateEffect, StateField } from '@codemirror/state';
import type {
	ChangeDesc,
	EditorState,
	Extension,
	Range,
	Text,
	Transaction
} from '@codemirror/state';
import {
	BlockType,
	EditorView,
	GutterMarker,
	lineNumberMarkers,
	ViewPlugin
} from '@codemirror/view';
import type { ViewUpdate } from '@codemirror/view';
import type { EditorAnchorRequest, TextEdit } from '#lib/core/types.js';
import { dismissOnOutside } from '#lib/interaction/dismiss.js';
import { PHONE_LAYOUT_QUERY } from '#lib/interaction/phone-layout.js';
import { hideControlHint } from '#lib/ui/state/control-tooltip.svelte.js';
import { editingScopeLabel } from '#lib/ui/linking/scope.js';
import { linkingSectionNames } from '../section-links.js';
import { conversionLinkedSource } from './conversion-linked.js';
import { profileForState } from './conversion-state.js';
import {
	editorCallbacksField,
	parsedDocumentForState,
	setComposingEffect
} from './editor-state.js';
import { ownsChange, type LinkedRun, type LinkedSource, type OwnedSpan } from './linked-scope.js';
import { renderLinkScope } from './section-link-marker.js';
import {
	changesSectionLinks,
	keepOnlyHereAnnotation,
	linkedEditEffect,
	localizedPassages,
	ownedSpan,
	replacePassageStateEffect,
	SECTION_ONLY_OFF,
	SECTION_ONLY_ON,
	SECTION_ONLY_REFUSED,
	sectionLinkCompositionField,
	sectionLinkScope,
	sectionPassageField,
	typeOnlyHere,
	type LinkedScope
} from './section-links.js';

/**
 * A Genius draft's sections, as the receipt reads them: a section is addressed
 * by the start of its header and owns that header's line and the lyrics down
 * to the next one. The legend a header loses or gains with an edit to its
 * lyrics is therefore that section's own change. The Musixmatch reading is
 * `conversionLinkedSource`.
 */
const sectionLinkSource: LinkedSource = {
	span(state, key) {
		const owned = ownedSpan(state, key);
		return owned && { from: owned.from, to: owned.to };
	},
	sections(state) {
		const parsed = parsedDocumentForState(state);
		const names = linkingSectionNames(parsed);
		const headers = parsed.sections.flatMap((section) =>
			section.header ? [section.header.from] : []
		);
		return {
			name: (key) => names.get(key),
			at(position) {
				const key = headers.findLast((header) => header <= position);
				return key === undefined ? undefined : { key, name: names.get(key) ?? 'a linked section' };
			}
		};
	},
	begin(state) {
		const passages = state.field(sectionPassageField, false);
		if (!passages) return undefined;
		// The passages before the run and its net change are all `keep` reads.
		const run: LinkedRun = {
			after: () => run,
			keep({ key, edits, changes, before, after }) {
				const owned = ownedSpan(state, key);
				if (!owned) return undefined;
				return [
					replacePassageStateEffect.of(
						localizedPassages(
							passages,
							key,
							owned.lyrics,
							edits,
							changes,
							before.toString(),
							after.toString()
						)
					)
				];
			}
		};
		return run;
	},
	ends: changesSectionLinks,
	toggleLocal(view, scope) {
		const turnsOn = !scope.local;
		return typeOnlyHere(view, scope.header)
			? { ok: true, message: turnsOn ? SECTION_ONLY_ON : SECTION_ONLY_OFF }
			: { ok: false, message: SECTION_ONLY_REFUSED };
	}
};

/** Who reads the sections and links of the draft a state belongs to. */
function linkedSource(state: EditorState): LinkedSource {
	return profileForState(state) === 'musixmatch' ? conversionLinkedSource : sectionLinkSource;
}

/**
 * What a mirrored edit did outside the section it was typed in, for as long as
 * that can still be read off the document: the receipt beside the edit, the
 * marks on the lines it touched, and `Keep only here`.
 *
 * One record covers a whole run. It holds the document and the link state from
 * before the run's first key and every change since, so the copies it reached
 * and the way back out of them are arithmetic on those, never a second
 * bookkeeping of what the mirror did.
 */
interface LinkedEditReceipt {
	source: LinkedSource;
	/** The links `baseDoc` had and what the run's edits added, as the source keeps them. */
	run: LinkedRun;
	baseDoc: Text;
	/** The typing section, and the lyrics it owns, in `baseDoc`. */
	baseKey: number;
	baseSpan: OwnedSpan;
	baseMarks: RangeSet<GutterMarker>;
	/** `baseDoc` to the document this value belongs to. */
	total: ChangeSet;
	/** Where the run's caret stands. Gone once the caret leaves it: the next edit starts over. */
	caret: number | undefined;
	/** The sentence left by `Keep only here`. */
	kept?: string;
}

interface LinkedEdits {
	receipt?: LinkedEditReceipt;
	/** Line starts a mirrored edit changed in a copy nobody was typing in. */
	marks: RangeSet<GutterMarker>;
}

class TouchedLine extends GutterMarker {
	override elementClass = 'll-linked-change';
	override eq(other: GutterMarker): boolean {
		return other instanceof TouchedLine;
	}
}
const touchedLine = new TouchedLine();

/**
 * The marks after `changes`, each still on the line it was on. A mark belongs
 * to its line's words. It goes when they are taken out with one of the line's
 * breaks, and when the break above them is taken out and they become the end
 * of another line. It is never handed to the line that takes the place. Text
 * typed at the line's start leaves the mark on the line, and a break typed
 * there moves it down with the words.
 *
 * Mapping a position cannot tell these apart: the start of a deleted line and
 * the start of the line below it map to one place. So this reads both
 * documents. Where only the positions are known (`restoreLinkedEditsEffect`
 * mapped through a later change) the gutter's own mapping stands in.
 */
function carryMarks(
	marks: RangeSet<GutterMarker>,
	changes: ChangeDesc,
	before: Text,
	after: Text
): RangeSet<GutterMarker> {
	if (!marks.size || changes.empty) return marks;
	const replaced: { from: number; to: number }[] = [];
	changes.iterChangedRanges((from, to) => {
		replaced.push({ from, to });
	});
	const kept: Range<GutterMarker>[] = [];
	let last = -1;
	for (const cursor = marks.iter(); cursor.value; cursor.next()) {
		const line = before.lineAt(cursor.from);
		if (line.from !== cursor.from) continue;
		const removed = replaced.some(
			(range) =>
				(range.from <= line.from && range.to > line.to) ||
				(range.from < line.from && range.to >= line.to)
		);
		if (removed) continue;
		const at = changes.mapPos(line.from, 1);
		const start = after.lineAt(at).from;
		const joined = replaced.some((range) => range.from < line.from && range.to >= line.from);
		if ((joined && start !== at) || start === last) continue;
		kept.push(cursor.value.range(start));
		last = start;
	}
	return RangeSet.of(kept);
}

/**
 * Put the receipt and the marks back as they stood, in the coordinates of the
 * document the effect lands in. History carries it so the receipt follows undo
 * and redo, and `Keep only here` installs its own outcome with it. Mapped
 * through a real change the marks follow their lines and the receipt is left
 * behind: a receipt describes one document.
 */
const restoreLinkedEditsEffect = StateEffect.define<LinkedEdits>({
	map: (value, changes) => (changes.empty ? value : { marks: value.marks.map(changes) })
});

/** A save point: the lyrics were copied or exported, and the marks have done their job. */
export const settleLinkedEditsEffect = StateEffect.define<null>();

/** One line's mark pressed away: the writer has looked at it. Holds the line's start. */
const clearLinkedMarkEffect = StateEffect.define<number>({
	map: (from, changes) => changes.mapPos(from, 1)
});

function typing(transaction: Transaction): boolean {
	return (
		transaction.isUserEvent('input.type') ||
		transaction.isUserEvent('delete.backward') ||
		transaction.isUserEvent('delete.forward')
	);
}

interface Chunk {
	fromA: number;
	toA: number;
	fromB: number;
	toB: number;
}

/** The receipt's changes, parted into the typing section's own and every other section's. */
function partChanges(receipt: LinkedEditReceipt) {
	const own: Chunk[] = [];
	const peers: Chunk[] = [];
	receipt.total.iterChangedRanges((fromA, toA, fromB, toB) => {
		const inside = ownsChange(receipt.baseSpan, fromA, toA);
		(inside ? own : peers).push({ fromA, toA, fromB, toB });
	});
	return { own, peers };
}

function touchedStarts(state: EditorState, fromB: number, toB: number): number[] {
	const doc = state.doc;
	// Text added below a line end changes the line it starts, not the one it follows.
	const first =
		toB > fromB && doc.sliceString(fromB, fromB + 1) === '\n'
			? doc.lineAt(fromB + 1)
			: doc.lineAt(fromB);
	const last = doc.lineAt(toB);
	const starts: number[] = [];
	for (let number = first.number; number <= Math.max(first.number, last.number); number += 1)
		starts.push(doc.line(number).from);
	return starts;
}

function markTouched(
	marks: RangeSet<GutterMarker>,
	transaction: Transaction,
	source: LinkedSource,
	key: number
): RangeSet<GutterMarker> {
	const span = source.span(transaction.startState, key);
	if (!span) return marks;
	const starts = new Set<number>();
	transaction.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
		if (ownsChange(span, fromA, toA)) return;
		for (const start of touchedStarts(transaction.state, fromB, toB)) starts.add(start);
	});
	const add = [...starts]
		.filter((start) => {
			let marked = false;
			marks.between(start, start, () => {
				marked = true;
			});
			return !marked;
		})
		.sort((left, right) => left - right)
		.map((start) => touchedLine.range(start));
	return add.length ? marks.update({ add }) : marks;
}

function startReceipt(
	value: LinkedEdits,
	transaction: Transaction,
	source: LinkedSource,
	key: number
): LinkedEditReceipt | undefined {
	const composing = transaction.startState.field(sectionLinkCompositionField, false);
	const committed =
		composing !== undefined &&
		transaction.effects.some((effect) => effect.is(setComposingEffect) && !effect.value);
	// A composed character was written into the typing section before this
	// transaction. The run starts where the composition did.
	const base = committed ? composing.base : transaction.startState;
	const back = committed ? composing.changes.invertedDesc : undefined;
	const baseKey = back ? back.mapPos(key, 1) : key;
	const baseSpan = source.span(base, baseKey);
	const run = source.begin(base);
	if (!baseSpan || !run) return undefined;
	const caret = transaction.newSelection.main;
	return {
		source,
		run: run.after(transaction),
		baseDoc: base.doc,
		baseKey,
		baseSpan,
		baseMarks: back
			? carryMarks(value.marks, back, transaction.startState.doc, base.doc)
			: value.marks,
		total: committed ? composing.changes.compose(transaction.changes) : transaction.changes,
		caret: caret.empty ? caret.head : undefined
	};
}

export const linkedEditField = StateField.define<LinkedEdits>({
	create: () => ({ marks: RangeSet.empty }),
	update(value, transaction) {
		let restored: LinkedEdits | undefined;
		let settled = false;
		const cleared = new Set<number>();
		let mirrored: { source: number } | undefined;
		for (const effect of transaction.effects) {
			if (effect.is(restoreLinkedEditsEffect)) restored = effect.value;
			else if (effect.is(settleLinkedEditsEffect)) settled = true;
			else if (effect.is(clearLinkedMarkEffect)) cleared.add(effect.value);
			else if (effect.is(linkedEditEffect)) mirrored = effect.value;
		}
		if (restored) return restored;
		let marks = settled ? RangeSet.empty : value.marks;
		if (cleared.size) marks = marks.update({ filter: (from) => !cleared.has(from) });
		let receipt = value.receipt;
		// The links were changed from outside the lyrics: what the receipt would
		// take back is no longer what stands.
		if (receipt?.source.ends?.(transaction)) receipt = undefined;
		const run = receipt && !receipt.kept ? receipt.run.after(transaction) : undefined;
		if (!transaction.docChanged) {
			// An IME commit that reached no other section settles its text without
			// changing the lyrics again. It is still an edit of the run.
			if (receipt && run && run !== receipt.run) receipt = { ...receipt, run };
			const caret = transaction.newSelection.main;
			if (
				receipt?.caret !== undefined &&
				transaction.selection &&
				(!caret.empty || caret.head !== receipt.caret)
			)
				receipt = { ...receipt, caret: undefined };
			return receipt === value.receipt && marks === value.marks ? value : { receipt, marks };
		}
		marks = carryMarks(marks, transaction.changes, transaction.startState.doc, transaction.newDoc);
		// History restores what it recorded. With nothing recorded, the document
		// it produces is one no receipt was read from.
		if (transaction.isUserEvent('undo') || transaction.isUserEvent('redo')) return { marks };
		const start = transaction.startState.selection.main;
		const caret = transaction.newSelection.main;
		if (
			receipt &&
			!receipt.kept &&
			receipt.caret !== undefined &&
			start.empty &&
			start.head === receipt.caret &&
			typing(transaction)
		) {
			receipt = {
				...receipt,
				total: receipt.total.compose(transaction.changes),
				run: run ?? receipt.run,
				caret: caret.empty ? caret.head : undefined
			};
		} else {
			receipt = mirrored
				? startReceipt(value, transaction, linkedSource(transaction.startState), mirrored.source)
				: undefined;
		}
		if (mirrored)
			marks = markTouched(
				marks,
				transaction,
				linkedSource(transaction.startState),
				mirrored.source
			);
		return { receipt, marks };
	},
	provide: (field) => lineNumberMarkers.from(field, (value) => value.marks)
});

/**
 * Undo takes the receipt and the marks back with the edit, and redo returns
 * them. A step that changes the links and no lyric ends the receipt, and
 * undoing that step returns it.
 *
 * A step that puts them back (an undo, a redo, `Keep only here`) is recorded
 * like the edit it reverses: history runs each step both ways any number of
 * times, and every pass has to leave what stood before it. So is any edit made
 * while lines are marked, since undoing it returns those lines as marked.
 */
const linkedEditHistory = invertedEffects.of((transaction) => {
	const before = transaction.startState.field(linkedEditField, false);
	if (!before) return [];
	const restores = transaction.effects.some((effect) => effect.is(restoreLinkedEditsEffect));
	if (!transaction.docChanged) {
		return restores || before.receipt?.source.ends?.(transaction)
			? [restoreLinkedEditsEffect.of(before)]
			: [];
	}
	const mirrored = transaction.effects.some((effect) => effect.is(linkedEditEffect));
	return before.receipt || before.marks.size || mirrored || restores
		? [restoreLinkedEditsEffect.of(before)]
		: [];
});

export interface LinkedEditSummary {
	/** `Also changed Chorus 2 and Chorus 3`, or what `Keep only here` left. */
	message: string;
	/** The copies were put back, and the change stands in one section. */
	kept: boolean;
	/** The section the edit was typed in. */
	source: string;
	/** The sections it reached. */
	names: string[];
	/** The first changed line in each of them. */
	lines: { line: number; from: number; name: string }[];
	/** The section it was typed in: where a Genius header starts, or a Musixmatch section's id. */
	section: number | string;
	/** The caret still stands where the edit left it. */
	fresh: boolean;
	/** The typing run the receipt belongs to: one object per run, shared by all its keys. */
	run: object;
}

const summaries = new WeakMap<LinkedEditReceipt, LinkedEditSummary | null>();

/** What the receipt says, or nothing when the run has left the other copies as they were. */
export function linkedEditSummary(state: EditorState): LinkedEditSummary | undefined {
	const receipt = state.field(linkedEditField, false)?.receipt;
	if (!receipt) return undefined;
	const known = summaries.get(receipt);
	if (known !== undefined) return known ?? undefined;
	const sections = receipt.source.sections(state);
	const key = receipt.total.mapPos(receipt.baseKey, 1);
	const source = sections.name(key) ?? 'this section';
	const section = sections.at(key)?.sectionId ?? key;
	const parts = partChanges(receipt);
	let summary: LinkedEditSummary | null = null;
	if (receipt.kept) {
		summary = {
			message: receipt.kept,
			kept: true,
			source,
			names: [],
			lines: [],
			section,
			fresh: false,
			run: receipt.baseDoc
		};
	} else {
		const lines = new Map<number, { line: number; from: number; name: string }>();
		for (const chunk of parts.peers) {
			const peer = sections.at(chunk.fromB);
			if (!peer || lines.has(peer.key)) continue;
			const from = touchedStarts(state, chunk.fromB, chunk.toB)[0] ?? chunk.fromB;
			lines.set(peer.key, { line: state.doc.lineAt(from).number, from, name: peer.name });
		}
		if (lines.size > 0) {
			const reached = [...lines.values()].sort((left, right) => left.from - right.from);
			const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
			summary = {
				message: `Also changed ${list.format(reached.map((entry) => entry.name))}`,
				kept: false,
				source,
				names: reached.map((entry) => entry.name),
				lines: reached,
				section,
				fresh: receipt.caret !== undefined,
				// A run starts from the document before its first key, and keeps it.
				run: receipt.baseDoc
			};
		}
	}
	summaries.set(receipt, summary);
	return summary ?? undefined;
}

const mac = 'navigator' in globalThis && /Mac|iPhone|iPad|iPod/iu.test(navigator.platform);
/** The chord for `Keep only here`, written the way it is pressed here. */
export const keepOnlyHereShortcut = mac ? '⌃⌥H' : 'Ctrl+Alt+H';

function refuse(view: EditorView, message: string): boolean {
	const callbacks = view.state.field(editorCallbacksField, false);
	if (callbacks?.onRefusal) callbacks.onRefusal(message);
	else callbacks?.onAnnouncement(message);
	return true;
}

/**
 * Take the last linked edit back out of the other sections and keep it in the
 * one it was typed in, as words only that section holds. One undo step.
 */
export function keepLinkedEditHere(view: EditorView): boolean {
	const state = view.state;
	const receipt = state.field(linkedEditField, false)?.receipt;
	const summary = linkedEditSummary(state);
	if (!receipt || !summary || summary.kept)
		return refuse(
			view,
			'The last edit changed no other section, so there is nothing to keep here.'
		);
	const { own, peers } = partChanges(receipt);
	const revert = peers.map((chunk) => ({
		from: chunk.fromB,
		to: chunk.toB,
		insert: receipt.baseDoc.sliceString(chunk.fromA, chunk.toA)
	}));
	const edits: TextEdit[] = own.map((chunk) => ({
		from: chunk.fromA,
		to: chunk.toA,
		insert: state.doc.sliceString(chunk.fromB, chunk.toB)
	}));
	const ownChanges = ChangeSet.of(edits, receipt.baseDoc.length);
	const revertChanges = ChangeSet.of(revert, state.doc.length);
	const expected = ownChanges.apply(receipt.baseDoc);
	// The document this leaves must be the one the typing section's own edit
	// makes from the run's start. Anything else is not this run's to take back.
	if (!expected.eq(revertChanges.apply(state.doc)))
		return refuse(view, 'The lyrics changed since that edit. Use Undo to take it back.');
	const links = receipt.run.keep({
		state,
		key: receipt.baseKey,
		edits,
		changes: ownChanges,
		before: receipt.baseDoc,
		after: expected
	});
	if (!links) return refuse(view, 'The lyrics changed since that edit. Use Undo to take it back.');
	const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
	const kept = `Kept only in ${summary.source}`;
	view.dispatch({
		changes: revertChanges,
		effects: [
			...links,
			restoreLinkedEditsEffect.of({
				receipt: {
					...receipt,
					total: receipt.total.compose(revertChanges),
					caret: undefined,
					kept
				},
				marks: carryMarks(receipt.baseMarks, ownChanges, receipt.baseDoc, expected)
			})
		],
		annotations: keepOnlyHereAnnotation.of(true),
		userEvent: 'input.keeponlyhere'
	});
	const callbacks = view.state.field(editorCallbacksField, false);
	callbacks?.onSectionLinksChanged?.();
	callbacks?.onAnnouncement(`${kept}. ${list.format(summary.names)} read as before.`);
	return true;
}

/** Clear the touched-line marks: the lyrics have been copied or exported. */
export function settleLinkedEdits(view: EditorView): void {
	if (view.state.field(linkedEditField, false)?.marks.size)
		view.dispatch({ effects: settleLinkedEditsEffect.of(null) });
}

/**
 * Clear the mark on the line whose number was pressed. False when it has none,
 * so the press is still the number's own.
 */
export function clearLinkedMark(view: EditorView, line: { from: number }, event: Event): boolean {
	if (event instanceof MouseEvent && event.button !== 0) return false;
	let marked = false;
	view.state.field(linkedEditField, false)?.marks.between(line.from, line.from, () => {
		marked = true;
	});
	if (!marked) return false;
	// The cell stops being hinted under the pointer, so nothing else would release it.
	hideControlHint();
	view.dispatch({ effects: clearLinkedMarkEffect.of(line.from) });
	return true;
}

const OUTCOME_LINES = 4;

function quietButton(label: string, run: () => void): HTMLButtonElement {
	const button = document.createElement('button');
	button.type = 'button';
	// Reached by the pointer and by its chord. It never takes the caret out of
	// the lyrics, and Tab still leaves the editor in one key.
	button.tabIndex = -1;
	button.textContent = label;
	button.addEventListener('mousedown', (event) => event.preventDefault());
	button.addEventListener('click', run);
	return button;
}

function drawReceipt(target: HTMLElement, summary: LinkedEditSummary, view: EditorView): void {
	const sentence = document.createElement('span');
	sentence.className = 'll-linked-receipt__text';
	sentence.textContent = summary.message;
	const parts: HTMLElement[] = [sentence];
	for (const [index, entry] of summary.lines.slice(0, OUTCOME_LINES).entries()) {
		const jump = quietButton(`Line ${entry.line}`, () => {
			// Read when pressed: the run may have typed more since this was drawn.
			const from = linkedEditSummary(view.state)?.lines[index]?.from ?? entry.from;
			// The caret stays where the writer is typing; only the view moves.
			view.dispatch({
				effects: EditorView.scrollIntoView(Math.min(from, view.state.doc.length), { y: 'center' })
			});
		});
		jump.className = 'll-linked-receipt__line';
		jump.setAttribute('aria-label', `Show changed line ${entry.line} in ${entry.name}`);
		parts.push(jump);
	}
	if (summary.lines.length > OUTCOME_LINES) {
		const more = document.createElement('span');
		more.className = 'll-linked-receipt__more';
		more.textContent = `and ${summary.lines.length - OUTCOME_LINES} more`;
		parts.push(more);
	}
	if (!summary.kept) {
		const keep = quietButton('Keep only here', () => keepLinkedEditHere(view));
		keep.className = 'll-linked-receipt__keep';
		keep.setAttribute('aria-keyshortcuts', 'Control+Alt+H');
		const chord = document.createElement('kbd');
		chord.textContent = keepOnlyHereShortcut;
		keep.append(' ', chord);
		parts.push(keep);
	}
	const back = quietButton('Undo', () => undo(view));
	back.className = 'll-linked-receipt__undo';
	parts.push(back);
	target.replaceChildren(...parts);
}

/** How much of the receipt fits on the section's header row: all of it, without its line jumps, or without the key either. */
type Seat = 'full' | 'brief' | 'bare';

interface Placement {
	/** The scope row is showing. */
	scope: boolean;
	receipt: 'none' | 'inline' | 'dock';
	seat: Seat;
	/** The link controls an inline receipt sits after. */
	controls: HTMLElement | undefined;
	side: 'top' | 'bottom';
	top: number;
	left: number;
	x: number;
	y: number;
	/** The dock's height and its gap from the edge it sits on, once it has been laid out. */
	height: number;
	inset: number;
	/** The width the action tray holds at the top right corner, with its margins. */
	clear: number;
}

let surfaces = 0;

/**
 * The two things drawn over the lyrics without moving them.
 *
 * The dock is a bar on the editor's top edge (the bottom one when the caret's
 * line would be under it). Its first row names the section and states the
 * scope: with a pointer, while the header that states them is out of view; on
 * a phone, whenever the caret is in a linked section, as the one control that
 * opens both ways of typing. Its second row is the receipt, when the header
 * row has no room for it or is out of view. The receipt's own seat is that
 * row, after the link controls and in place of the scope stated there. It is
 * the one row beside the edit that nobody writes on.
 */
class LinkedEditSurface {
	private readonly dock = document.createElement('div');
	private readonly row = document.createElement('div');
	private readonly name = document.createElement('span');
	private readonly status = document.createElement('span');
	private readonly chooser = document.createElement('button');
	private readonly chooserName = document.createElement('span');
	private readonly chooserLabel = document.createElement('span');
	private readonly choices = document.createElement('div');
	private readonly docked = document.createElement('div');
	private readonly inline = document.createElement('div');
	private readonly phone = window.matchMedia(PHONE_LAYOUT_QUERY);
	private readonly stopDismissing: (() => void) | void;
	private drawn: LinkedEditSummary | undefined;
	private drawnKey = '';
	/** The seated receipt's width at each size, read once per drawing. */
	private widths: Record<Seat, number> | undefined;
	private placed: Placement | undefined;
	/** The link controls the receipt is seated after, whose own sentence rests meanwhile. */
	private seat: HTMLElement | undefined;
	private announced: string | undefined;
	private announcedRun: object | undefined;
	private open = false;
	/** Kept clear of the caret by CodeMirror while the dock is showing. */
	margins = { top: 0, bottom: 0 };

	private readonly measure = {
		key: this,
		read: (view: EditorView): Placement => this.read(view),
		write: (placement: Placement, view: EditorView) => this.write(placement, view)
	};
	private readonly onScroll = () => this.view.requestMeasure(this.measure);
	private readonly onLayout = () => {
		this.setOpen(false);
		this.view.requestMeasure(this.measure);
	};
	private readonly onKey = (event: KeyboardEvent) => {
		if (event.key !== 'Escape' || !this.open) return;
		// The choices are the surface Escape closes; the lyrics keep the caret.
		event.preventDefault();
		event.stopPropagation();
		this.setOpen(false);
		this.view.focus();
	};

	constructor(private readonly view: EditorView) {
		surfaces += 1;
		const choicesId = `ll-link-choices-${surfaces}`;
		this.dock.className = 'll-link-dock';
		this.dock.hidden = true;
		this.row.className = 'll-link-dock__row';
		// With a pointer the header's link button and the announcer already say
		// this; a second copy in the accessibility tree would be the scope read twice.
		this.name.className = 'll-link-dock__name';
		this.name.setAttribute('aria-hidden', 'true');
		this.status.className = 'll-link-dock__scope';
		this.status.setAttribute('aria-hidden', 'true');
		this.chooser.type = 'button';
		this.chooser.className = 'll-link-dock__chooser';
		this.chooser.tabIndex = -1;
		this.chooser.setAttribute('aria-expanded', 'false');
		this.chooser.setAttribute('aria-controls', choicesId);
		this.chooserName.className = 'll-link-dock__name';
		this.chooserLabel.className = 'll-link-dock__label';
		this.chooser.append(this.chooserName, this.chooserLabel);
		this.chooser.addEventListener('mousedown', (event) => event.preventDefault());
		this.chooser.addEventListener('click', () => this.setOpen(!this.open));
		this.choices.id = choicesId;
		this.choices.className = 'll-link-dock__choices';
		this.choices.hidden = true;
		this.docked.className = 'll-linked-receipt';
		this.inline.className = 'll-linked-receipt ll-linked-receipt--inline';
		this.inline.hidden = true;
		for (const receipt of [this.docked, this.inline]) {
			receipt.setAttribute('role', 'group');
			receipt.setAttribute('aria-label', 'Last linked edit');
		}
		this.row.append(this.name, this.status, this.chooser);
		this.dock.append(this.row, this.choices, this.docked);
		view.dom.append(this.dock);
		view.scrollDOM.append(this.inline);
		view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
		view.dom.addEventListener('keydown', this.onKey, true);
		this.phone.addEventListener('change', this.onLayout);
		this.stopDismissing = dismissOnOutside(() => this.setOpen(false))(this.dock);
		this.draw();
		view.requestMeasure(this.measure);
	}

	update(update: ViewUpdate): void {
		// The choices answer for one caret position.
		if (this.open && (update.docChanged || update.selectionSet)) this.setOpen(false);
		this.draw();
		if (
			update.docChanged ||
			update.selectionSet ||
			update.geometryChanged ||
			update.viewportChanged ||
			update.transactions.length > 0
		)
			this.view.requestMeasure(this.measure);
	}

	private setOpen(open: boolean): void {
		if (this.open === open) return;
		this.open = open;
		this.chooser.setAttribute('aria-expanded', String(open));
		this.choices.hidden = !open;
		this.view.requestMeasure(this.measure);
	}

	private draw(): void {
		const state = this.view.state;
		const scope = sectionLinkScope(state);
		const label = scope?.scope.label ?? '';
		const key = `${scope?.header ?? ''}|${scope?.name ?? ''}|${label}|${JSON.stringify(scope?.scope.keys ?? [])}`;
		if (this.status.dataset.key !== key) {
			this.status.dataset.key = key;
			this.name.textContent = scope?.name ?? '';
			renderLinkScope(this.status, label, scope?.scope);
			this.status.classList.toggle('ll-section-only-status', scope?.local === true);
			this.chooserName.textContent = scope?.name ?? '';
			this.chooserLabel.textContent = scope
				? editingScopeLabel({
						members: scope.named,
						reach: scope.peers.length,
						local: scope.local,
						// A touch keyboard has Backspace and no Delete.
						keysDiffer: scope.scope.keys?.some((entry) => entry.key === 'Backspace') ?? false
					})
				: '';
			this.chooser.classList.toggle('ll-link-dock__chooser--local', scope?.local === true);
			this.drawChoices(scope);
			if (!scope) this.setOpen(false);
		}
		const summary = linkedEditSummary(state);
		if (summary !== this.drawn) {
			this.drawn = summary;
			// A run redraws only when its sentence or its lines change, not per key.
			const drawnKey = summary
				? `${summary.message}|${summary.kept}|${summary.lines.map((entry) => entry.line).join(',')}`
				: '';
			if (drawnKey !== this.drawnKey) {
				this.drawnKey = drawnKey;
				if (summary) {
					drawReceipt(this.docked, summary, this.view);
					drawReceipt(this.inline, summary, this.view);
				} else {
					this.docked.replaceChildren();
					this.inline.replaceChildren();
				}
				this.inline.classList.remove(
					'll-linked-receipt--seated',
					'll-linked-receipt--brief',
					'll-linked-receipt--bare'
				);
				this.widths = undefined;
			}
			// Laid out at once, still unseen, so the next measure knows its width.
			this.inline.hidden = summary === undefined;
			this.announce(summary);
		}
	}

	/** Both ways of typing in this section, and the way to its link. */
	private drawChoices(scope: LinkedScope | undefined): void {
		if (!scope) {
			this.choices.replaceChildren();
			return;
		}
		const detail = document.createElement('p');
		detail.className = 'll-link-dock__detail';
		if (scope.local) detail.textContent = `Changes anywhere in ${scope.name} stay in it.`;
		else renderLinkScope(detail, scope.scope.label, scope.scope);
		const group = document.createElement('div');
		group.className = 'll-link-dock__group';
		group.setAttribute('role', 'radiogroup');
		group.setAttribute('aria-label', `What typing in ${scope.name} edits`);
		const option = (label: string, local: boolean) => {
			const button = quietButton(label, () => this.choose(local));
			button.className = 'll-link-dock__choice';
			button.setAttribute('role', 'radio');
			button.setAttribute('aria-checked', String(scope.local === local));
			return button;
		};
		const manage = quietButton('Manage linking', () => this.manage());
		manage.className = 'll-link-dock__manage';
		group.append(
			option('Edit linked sections together', false),
			option('Edit this section only', true)
		);
		this.choices.replaceChildren(detail, group, manage);
	}

	private choose(local: boolean): void {
		const scope = sectionLinkScope(this.view.state);
		this.setOpen(false);
		if (scope && scope.local !== local) {
			const switched = linkedSource(this.view.state).toggleLocal(this.view, scope);
			if (switched.ok)
				this.view.state.field(editorCallbacksField, false)?.onAnnouncement(switched.message);
			else refuse(this.view, switched.message);
		}
		this.view.focus();
	}

	private manage(): void {
		const state = this.view.state;
		const scope = sectionLinkScope(state);
		this.setOpen(false);
		if (!scope) return;
		const line = state.doc.lineAt(Math.max(0, Math.min(state.doc.length, scope.anchor)));
		const request: EditorAnchorRequest = {
			range: { from: line.from, to: line.to },
			prefer: 'above'
		};
		// A tagged stanza has no header line to point at: the request names it.
		if (scope.sectionId !== undefined) request.sectionId = scope.sectionId;
		state.field(editorCallbacksField, false)?.onSectionLinkRequest?.(request, {
			takesFocus: true,
			returnFocus: () => {
				this.view.focus();
				return true;
			}
		});
	}

	/**
	 * Once per run: the sentence, and the key that takes it back out. A later
	 * run is heard even when it reaches the same copies and so reads the same,
	 * and so is a run whose sentence changes as it reaches another copy.
	 */
	private announce(summary: LinkedEditSummary | undefined): void {
		const said = summary && !summary.kept ? summary : undefined;
		const message = said?.message;
		if (message === this.announced && said?.run === this.announcedRun) return;
		this.announced = message;
		this.announcedRun = said?.run;
		if (!message) return;
		const callbacks = this.view.state.field(editorCallbacksField, false);
		callbacks?.onAnnouncement(`${message}. ${keepOnlyHereShortcut} keeps the change only here.`);
	}

	/** The link controls on the header row of the section the last edit was typed in. */
	private controls(section: number | string): HTMLElement | undefined {
		const content = this.view.contentDOM;
		if (typeof section === 'number')
			return (
				content.querySelector<HTMLElement>(`.ll-section-link-controls[data-header="${section}"]`) ??
				undefined
			);
		return (
			content
				.querySelector(`.ll-conversion-link__open[data-section-link="${CSS.escape(section)}"]`)
				?.closest<HTMLElement>('.ll-conversion-link') ?? undefined
		);
	}

	private read(view: EditorView): Placement {
		const state = view.state;
		const scroller = view.scrollDOM.getBoundingClientRect();
		const scope = sectionLinkScope(state);
		const phone = this.phone.matches;
		let pinned = false;
		if (scope && phone) {
			pinned = true;
		} else if (scope) {
			// The header states the scope only while its whole line is in view. A
			// Musixmatch section is named by the rule drawn above its first line.
			const line = view.lineBlockAt(Math.min(scope.anchor, state.doc.length));
			const rule =
				scope.above && Array.isArray(line.type)
					? line.type.find((part) => part.type === BlockType.WidgetBefore)
					: undefined;
			const block = rule ?? line;
			const top = view.documentTop + block.top;
			const bottom = view.documentTop + block.bottom;
			pinned = top < scroller.top - 0.5 || bottom > scroller.bottom + 0.5;
		}
		const style = getComputedStyle(view.dom);
		const reserve = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
		const trayInset = reserve('--editor-actions-inset');
		let receipt: Placement['receipt'] = 'none';
		let seat: Seat = 'full';
		let controls: HTMLElement | undefined;
		let x = 0;
		let y = 0;
		if (this.drawn) {
			// Over the lyrics only while it answers the edit under the caret.
			if (phone || this.drawn.fresh || this.drawn.kept) receipt = 'dock';
			controls = phone ? undefined : this.controls(this.drawn.section);
			const end = [...(controls?.querySelectorAll('button') ?? [])].at(-1)?.getBoundingClientRect();
			if (!this.widths && this.inline.offsetWidth > 0) {
				const gap = parseFloat(getComputedStyle(this.inline).columnGap) || 0;
				const span = (selector: string) =>
					[...this.inline.querySelectorAll<HTMLElement>(selector)].reduce(
						(sum, element) => sum + element.offsetWidth + gap,
						0
					);
				const full = this.inline.offsetWidth;
				const brief = full - span('.ll-linked-receipt__line, .ll-linked-receipt__more');
				this.widths = { full, brief, bare: brief - span('.ll-linked-receipt__keep kbd') };
			}
			// The action tray floats over the top right corner of the lyrics.
			const tray =
				end && end.top < scroller.top + reserve('--editor-actions-height') + 2 * trayInset
					? reserve('--editor-actions-width') + 2 * trayInset
					: 0;
			const gap = view.defaultCharacterWidth;
			const room = end ? scroller.right - tray - view.defaultCharacterWidth - end.right - gap : 0;
			// As much of it as fits after the controls: the sentence and its two
			// answers always, the line jumps and the key while there is room.
			const fits = this.widths
				? (['full', 'brief', 'bare'] as const).find((size) => this.widths![size] <= room)
				: undefined;
			if (end && fits && end.top >= scroller.top && end.bottom <= scroller.bottom) {
				receipt = 'inline';
				seat = fits;
				x = end.right - scroller.left + view.scrollDOM.scrollLeft + gap;
				y =
					end.top -
					scroller.top +
					view.scrollDOM.scrollTop +
					(end.bottom - end.top - this.inline.offsetHeight) / 2;
			}
		}
		// One sentence at a time. While the caret still stands where the edit left
		// it, the receipt says what the scope would; once it moves, the scope is
		// about somewhere else and returns.
		const scopeRow = pinned && !(receipt === 'dock' && this.drawn?.fresh === true);
		const dock = this.dock.hidden ? undefined : this.dock.getBoundingClientRect();
		const height = dock?.height ?? 0;
		const inset = dock
			? this.placed?.side === 'bottom'
				? scroller.bottom - dock.bottom
				: dock.top - scroller.top
			: (this.placed?.inset ?? 0);
		const caret = view.coordsAtPos(state.selection.main.head);
		// The top edge, unless the line holding the caret would be under the bar.
		const side: Placement['side'] =
			caret &&
			height > 0 &&
			caret.top < scroller.top + inset + height &&
			caret.bottom > scroller.top
				? 'bottom'
				: 'top';
		return {
			scope: scopeRow,
			receipt,
			seat,
			controls,
			side,
			top: view.scrollDOM.offsetTop,
			left: view.contentDOM.getBoundingClientRect().left - view.dom.getBoundingClientRect().left,
			x,
			y,
			height,
			inset,
			clear: reserve('--editor-actions-width') + 3 * trayInset
		};
	}

	private write(placement: Placement, view: EditorView): void {
		const previous = this.placed;
		this.placed = placement;
		const docked = placement.receipt === 'dock';
		const showDock = placement.scope || docked;
		if (!showDock) this.setOpen(false);
		this.dock.hidden = !showDock;
		this.dock.classList.toggle('ll-link-dock--bottom', placement.side === 'bottom');
		this.dock.classList.toggle('ll-link-dock--scope', placement.scope);
		this.dock.classList.toggle('ll-link-dock--receipt', docked);
		this.dock.style.setProperty('--ll-link-dock-left', `${placement.left}px`);
		this.dock.style.setProperty('--ll-link-dock-top', `${placement.top}px`);
		this.dock.style.setProperty('--ll-link-dock-clear', `${placement.clear}px`);
		const seated = placement.receipt === 'inline';
		const seat = seated ? placement.controls : undefined;
		if (this.seat !== seat) this.seat?.classList.remove('ll-link-receipt-seat');
		seat?.classList.add('ll-link-receipt-seat');
		this.seat = seat;
		this.inline.classList.toggle('ll-linked-receipt--seated', seated);
		this.inline.classList.toggle('ll-linked-receipt--brief', seated && placement.seat !== 'full');
		this.inline.classList.toggle('ll-linked-receipt--bare', seated && placement.seat === 'bare');
		this.inline.style.transform = `translate(${placement.x}px, ${placement.y}px)`;
		const reserved =
			showDock && placement.height > 0
				? placement.inset + placement.height + view.defaultLineHeight / 2
				: 0;
		this.margins = {
			top: placement.side === 'top' ? reserved : 0,
			bottom: placement.side === 'bottom' ? reserved : 0
		};
		// What the dock holds or where it sits changed, so its size and its gap
		// from the edge are known only after this write.
		if (
			showDock &&
			(previous?.scope !== placement.scope ||
				previous.receipt !== placement.receipt ||
				previous.side !== placement.side ||
				placement.height === 0)
		)
			view.requestMeasure(this.measure);
	}

	destroy(): void {
		this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
		this.view.dom.removeEventListener('keydown', this.onKey, true);
		this.phone.removeEventListener('change', this.onLayout);
		if (this.stopDismissing) this.stopDismissing();
		this.dock.remove();
		this.inline.remove();
	}
}

const linkedEditSurface = ViewPlugin.fromClass(LinkedEditSurface);

const linkedEditTheme = EditorView.baseTheme({
	'.ll-link-dock': {
		// Where the lyrics start and how much of the top edge the action tray
		// holds, measured and written by the plugin.
		'--ll-link-dock-top': '0px',
		'--ll-link-dock-left': '0px',
		'--ll-link-dock-clear': '0px',
		position: 'absolute',
		insetBlockStart: 'calc(var(--ll-link-dock-top) + var(--space-2))',
		insetInlineStart: 'var(--ll-link-dock-left)',
		// Clear of the action tray, which floats over the opposite corner.
		maxInlineSize: 'calc(100% - var(--ll-link-dock-left) - var(--ll-link-dock-clear))',
		zIndex: 'var(--layer-editor-panel)',
		display: 'flex',
		flexDirection: 'column',
		boxSizing: 'border-box',
		padding: '0 var(--space-3)',
		borderRadius: 'var(--radius-control)',
		background: 'var(--color-chrome)',
		boxShadow: 'var(--shadow-control)',
		color: 'var(--color-text-muted)',
		fontFamily: 'var(--font-ui)',
		fontSize: 'var(--font-size-xs)',
		lineHeight: 'var(--line-height-body)'
	},
	'.ll-link-dock[hidden], .ll-linked-receipt[hidden], .ll-link-dock__choices[hidden]': {
		display: 'none'
	},
	'.ll-link-dock--bottom': {
		insetBlockStart: 'auto',
		insetBlockEnd: 'var(--space-2)',
		maxInlineSize: 'calc(100% - var(--ll-link-dock-left) - var(--space-2))'
	},
	'.ll-link-dock__row': {
		display: 'flex',
		alignItems: 'center',
		flexWrap: 'wrap',
		gap: '0 var(--space-3)',
		minBlockSize: 'var(--control-height-sm)'
	},
	'.ll-link-dock:not(.ll-link-dock--scope) .ll-link-dock__row': { display: 'none' },
	'.ll-link-dock__name': {
		color: 'var(--color-text)',
		fontWeight: 'var(--font-weight-semibold)',
		whiteSpace: 'nowrap'
	},
	'.ll-link-dock__scope.ll-section-only-status': { color: 'var(--color-danger)' },
	// The scope as a control is the phone's; a pointer has the header's own.
	'.ll-link-dock__chooser, .ll-link-dock__choices': { display: 'none' },
	'.ll-link-dock:not(.ll-link-dock--receipt) > .ll-linked-receipt': { display: 'none' },
	'.ll-linked-receipt': {
		display: 'flex',
		alignItems: 'center',
		flexWrap: 'wrap',
		gap: '0 var(--space-1)',
		minInlineSize: '0',
		minBlockSize: 'var(--control-height-sm)',
		color: 'var(--color-text)',
		fontFamily: 'var(--font-ui)',
		fontSize: 'var(--font-size-xs)',
		lineHeight: 'var(--line-height-body)'
	},
	'.ll-linked-receipt--inline': {
		position: 'absolute',
		insetBlockStart: '0',
		insetInlineStart: '0',
		zIndex: 'var(--layer-editor-panel)',
		flexWrap: 'nowrap',
		inlineSize: 'max-content',
		boxSizing: 'border-box',
		padding: '0 var(--space-1) 0 var(--space-3)',
		borderRadius: 'var(--radius-control)',
		background: 'var(--color-chrome)',
		boxShadow: 'var(--shadow-control)',
		// Measured here, drawn only once it is known to fit on the header row.
		visibility: 'hidden'
	},
	'.ll-linked-receipt--seated': { visibility: 'visible' },
	// The receipt names the sections the scope would, so one of them is read.
	'.ll-link-receipt-seat > .ll-section-link-status, .ll-link-receipt-seat > .ll-conversion-link__status':
		{ visibility: 'hidden' },
	'.ll-linked-receipt--brief .ll-linked-receipt__line, .ll-linked-receipt--brief .ll-linked-receipt__more, .ll-linked-receipt--bare .ll-linked-receipt__keep kbd':
		{ display: 'none' },
	'.ll-linked-receipt__text': {
		marginInlineEnd: 'var(--space-2)',
		whiteSpace: 'nowrap'
	},
	'.ll-linked-receipt button, .ll-link-dock__choices button': {
		appearance: 'none',
		minBlockSize: 'var(--control-height-sm)',
		padding: '0 var(--space-2)',
		border: '0',
		borderRadius: 'var(--radius-control)',
		background: 'transparent',
		color: 'var(--color-text-muted)',
		font: 'inherit',
		whiteSpace: 'nowrap',
		cursor: 'pointer'
	},
	'.ll-linked-receipt button:hover, .ll-link-dock__choices button:hover': {
		background: 'var(--color-control-hover)',
		color: 'var(--color-text)'
	},
	'.ll-linked-receipt__line': {
		fontVariantNumeric: 'tabular-nums',
		textDecoration: 'underline',
		textUnderlineOffset: 'var(--space-0-5)'
	},
	'.ll-linked-receipt__more': { color: 'var(--color-text-muted)' },
	'.ll-linked-receipt button.ll-linked-receipt__keep': {
		color: 'var(--color-text)',
		fontWeight: 'var(--font-weight-semibold)'
	},
	'.ll-linked-receipt__keep kbd': {
		marginInlineStart: 'var(--space-1)',
		color: 'var(--color-text-muted)',
		fontFamily: 'var(--font-mono)',
		fontSize: 'var(--font-size-2xs)',
		fontWeight: 'var(--font-weight-regular)'
	},
	// A line a linked edit changed in a section nobody was typing in: a dot
	// before its number, so its presence carries it without the colour.
	'.cm-lineNumbers .cm-gutterElement.ll-linked-change': {
		position: 'relative',
		cursor: 'pointer',
		color: 'var(--color-text)',
		fontWeight: 'var(--font-weight-semibold)'
	},
	'.cm-lineNumbers .cm-gutterElement.ll-linked-change::before': {
		content: '""',
		position: 'absolute',
		insetInlineStart: '0',
		insetBlockStart: '50%',
		inlineSize: 'var(--space-1-5)',
		blockSize: 'var(--space-1-5)',
		borderRadius: '50%',
		background: 'var(--color-accent)',
		transform: 'translateY(-50%)'
	},
	[`@media ${PHONE_LAYOUT_QUERY}`]: {
		// A second row of the strip above the lyrics, laid over their top edge:
		// that strip has no room left for a sentence beside its own commands.
		'.ll-link-dock': {
			insetBlockStart: 'var(--ll-link-dock-top)',
			insetInlineStart: '0',
			insetInlineEnd: '0',
			maxInlineSize: 'none',
			padding: '0',
			borderRadius: '0',
			borderBlockEnd: 'var(--border-width) solid var(--color-border)',
			boxShadow: 'none',
			fontSize: 'var(--font-size-sm)'
		},
		'.ll-link-dock--bottom': {
			insetBlockStart: 'auto',
			insetBlockEnd: '0',
			maxInlineSize: 'none',
			borderBlockEnd: '0',
			borderBlockStart: 'var(--border-width) solid var(--color-border)'
		},
		'.ll-link-dock__row > .ll-link-dock__name, .ll-link-dock__row > .ll-link-dock__scope': {
			display: 'none'
		},
		'.ll-link-dock__chooser': {
			appearance: 'none',
			display: 'flex',
			alignItems: 'center',
			gap: 'var(--space-2)',
			flex: '1 1 auto',
			minInlineSize: '0',
			minBlockSize: 'var(--control-height-touch)',
			padding: '0 var(--space-3)',
			border: '0',
			background: 'transparent',
			color: 'var(--color-text)',
			font: 'inherit',
			textAlign: 'start',
			cursor: 'pointer'
		},
		// A chevron drawn from the control's own colour: it opens downward, and
		// points back up while it is open.
		'.ll-link-dock__chooser::after': {
			content: '""',
			flex: 'none',
			marginInlineStart: 'auto',
			inlineSize: 'var(--space-1-5)',
			blockSize: 'var(--space-1-5)',
			borderInlineEnd: 'var(--space-0-5) solid currentColor',
			borderBlockEnd: 'var(--space-0-5) solid currentColor',
			color: 'var(--color-text-muted)',
			transform: 'translateY(-25%) rotate(45deg)'
		},
		'.ll-link-dock__chooser[aria-expanded=true]::after': {
			transform: 'translateY(25%) rotate(-135deg)'
		},
		'.ll-link-dock__label': { color: 'var(--color-text-muted)' },
		'.ll-link-dock__chooser--local .ll-link-dock__label': { color: 'var(--color-danger)' },
		'.ll-link-dock__choices': {
			display: 'flex',
			flexDirection: 'column',
			padding: '0 var(--space-1) var(--space-1)'
		},
		'.ll-link-dock__detail': {
			margin: '0',
			padding: '0 var(--space-2) var(--space-1)',
			color: 'var(--color-text-muted)'
		},
		'.ll-link-dock__detail .ll-link-scope-label, .ll-link-dock__detail .ll-link-scope-key': {
			whiteSpace: 'normal'
		},
		'.ll-link-dock__group': { display: 'flex', flexDirection: 'column' },
		'.ll-link-dock__choices button': {
			display: 'flex',
			alignItems: 'center',
			gap: 'var(--space-2)',
			minBlockSize: 'var(--control-height-touch)',
			color: 'var(--color-text)',
			textAlign: 'start'
		},
		// A ring, filled for the way of typing that is on: the choice reads
		// without its colour.
		'.ll-link-dock__choice::before': {
			content: '""',
			flex: 'none',
			boxSizing: 'border-box',
			inlineSize: 'var(--space-4)',
			blockSize: 'var(--space-4)',
			border: 'var(--space-0-5) solid var(--color-border-strong)',
			borderRadius: '50%'
		},
		'.ll-link-dock__choice[aria-checked=true]::before': {
			borderColor: 'var(--color-accent)',
			background: 'var(--color-accent)',
			boxShadow: 'inset 0 0 0 var(--space-0-5) var(--color-chrome)'
		},
		'.ll-link-dock__choice[aria-checked=true]': { fontWeight: 'var(--font-weight-semibold)' },
		'.ll-link-dock > .ll-linked-receipt': {
			flexWrap: 'nowrap',
			padding: '0 var(--space-1) 0 var(--space-3)',
			fontSize: 'var(--font-size-sm)'
		},
		'.ll-link-dock--scope > .ll-linked-receipt': {
			borderBlockStart: 'var(--border-width) solid var(--color-border)'
		},
		// The sentence wraps beside its two answers, so the row stays one control
		// high. The changed lines are found by their marks in the gutter.
		'.ll-link-dock > .ll-linked-receipt .ll-linked-receipt__text': {
			flex: '1 1 0',
			minInlineSize: '0',
			whiteSpace: 'normal'
		},
		'.ll-linked-receipt__line, .ll-linked-receipt__more, .ll-linked-receipt__keep kbd': {
			display: 'none'
		},
		'.ll-linked-receipt button': {
			minBlockSize: 'var(--control-height-touch)',
			minInlineSize: 'var(--control-height-touch)'
		}
	}
});

/** The receipt, its marks, and the bar that keeps a linked section's scope on screen. */
export function linkedEdits(): Extension {
	return [
		linkedEditField,
		linkedEditHistory,
		linkedEditSurface,
		EditorView.scrollMargins.of((view) => view.plugin(linkedEditSurface)?.margins ?? null),
		linkedEditTheme
	];
}
