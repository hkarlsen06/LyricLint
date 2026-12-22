// Rules: docs/subsystems/line-anchors.md ("Unclear lyrics"). Read it before changing this file, and update it with any behavior change.
import { invertedEffects } from '@codemirror/commands';
import {
	StateEffect,
	StateField,
	type ChangeDesc,
	type ChangeSet,
	type EditorState,
	type Extension,
	type Text
} from '@codemirror/state';
import type { UnclearMark } from '#lib/core/types.js';
import { findUnclearLyrics, unclearMarker, unclearStart } from '#lib/core/unclear-lyrics.js';
import { anchorTimeAt } from './line-anchors.js';

/**
 * Replace every remembered moment: a draft being read back, and what undo
 * dispatches to return a set an edit changed.
 */
export const setUnclearMarksEffect = StateEffect.define<readonly UnclearMark[]>({
	map: (marks, changes) => mapMarks(marks, changes)
});

/** The `[?]` this transaction wrote at `from` was written with the audio at `time`. */
export const markUnclearEffect = StateEffect.define<UnclearMark>({
	map: (mark, changes) => ({ ...mark, from: changes.mapPos(mark.from, 1) })
});

function mapMarks(marks: readonly UnclearMark[], changes: ChangeDesc): UnclearMark[] {
	return marks.map((mark) => ({ ...mark, from: changes.mapPos(mark.from, 1) }));
}

function markerAt(doc: Text, from: number): boolean {
	return doc.sliceString(from, from + unclearMarker.length) === unclearMarker;
}

/** The set as this document can hold it: on a `[?]`, one time each, in order. */
function seated(doc: Text, marks: Iterable<UnclearMark>): readonly UnclearMark[] {
	const times = new Map<number, number>();
	for (const { from, time } of marks) {
		if (Number.isFinite(time) && time >= 0 && markerAt(doc, from)) times.set(from, time);
	}
	return [...times]
		.map(([from, time]) => ({ from, time }))
		.sort((left, right) => left.from - right.from);
}

/** Where each `[?]` starts in a piece of text. */
function markerOffsets(text: string): number[] {
	return findUnclearLyrics(text).map((lyric) => lyric.from);
}

/**
 * Carry the set through an edit. A marker whose own characters changed has been
 * answered and its moment goes, except where the edit rewrote the words around
 * it and wrote every marker back: assigning a performer replaces the whole line
 * with `<i>…[?]…</i>`, and the gap in it is the same gap.
 */
function carry(
	marks: readonly UnclearMark[],
	startDoc: Text,
	changes: ChangeSet,
	doc: Text
): readonly UnclearMark[] {
	const carried: UnclearMark[] = [];
	for (const mark of marks) {
		const to = mark.from + unclearMarker.length;
		let touched = false;
		let rewritten: number | undefined;
		changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
			if (fromA >= to || toA <= mark.from) return;
			touched = true;
			if (fromA > mark.from || toA < to) return;
			const before = markerOffsets(startDoc.sliceString(fromA, toA));
			const after = markerOffsets(inserted.toString());
			const offset = after[before.indexOf(mark.from - fromA)];
			if (before.length === after.length && offset !== undefined) rewritten = fromB + offset;
		});
		const from = touched ? rewritten : changes.mapPos(mark.from, 1);
		if (from !== undefined) carried.push({ from, time: mark.time });
	}
	return seated(doc, carried);
}

function sameMarks(left: readonly UnclearMark[], right: readonly UnclearMark[]): boolean {
	return (
		left.length === right.length &&
		left.every((mark, index) => {
			const other = right[index]!;
			return mark.from === other.from && mark.time === other.time;
		})
	);
}

const unclearMarksField = StateField.define<readonly UnclearMark[]>({
	create: () => [],
	update(value, transaction) {
		let marks =
			transaction.docChanged && value.length > 0
				? carry(value, transaction.startState.doc, transaction.changes, transaction.newDoc)
				: value;
		for (const effect of transaction.effects) {
			if (effect.is(setUnclearMarksEffect)) marks = seated(transaction.newDoc, effect.value);
			else if (effect.is(markUnclearEffect))
				marks = seated(transaction.newDoc, [...marks, effect.value]);
		}
		return sameMarks(value, marks) ? value : marks;
	}
});

/** Undo returns the moment with the `[?]` it brings back, unless its own changes already do. */
const unclearMarkHistory = invertedEffects.of((transaction) => {
	const before = transaction.startState.field(unclearMarksField);
	const after = transaction.state.field(unclearMarksField);
	if (before.length === 0 && after.length === 0) return [];
	const startDoc = transaction.startState.doc;
	const undone = transaction.docChanged
		? carry(after, transaction.newDoc, transaction.changes.invert(startDoc), startDoc)
		: after;
	return sameMarks(before, undone) ? [] : [setUnclearMarksEffect.of(before)];
});

export function unclearMarks(): Extension {
	return [unclearMarksField, unclearMarkHistory];
}

export function unclearMarksFor(state: EditorState): UnclearMark[] {
	return (state.field(unclearMarksField, false) ?? []).map((mark) => ({ ...mark }));
}

/** Where playing the gap nearest `pos` on its own line starts, if anything says. */
export function unclearTimeAt(state: EditorState, pos: number): number | undefined {
	const line = state.doc.lineAt(pos);
	const nearest = unclearMarksFor(state)
		.filter((mark) => mark.from >= line.from && mark.from < line.to)
		.sort((left, right) => Math.abs(left.from - pos) - Math.abs(right.from - pos))[0];
	return unclearStart(anchorTimeAt(state, pos), nearest?.time);
}
