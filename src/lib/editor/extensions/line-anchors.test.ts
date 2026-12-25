import { history, redo, undo } from '@codemirror/commands';
import { EditorState, Transaction } from '@codemirror/state';
import type { TransactionSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
	anchorDerivedAt,
	anchorLineEffect,
	anchorTimeAt,
	clearAllLineAnchorsEffect,
	clearLineAnchorEffect,
	hasAnchorAt,
	lineAnchorField,
	lineAnchorHistory,
	lineAnchorSetFor,
	lineAnchorSetOverwritten,
	derivedHeardSeconds,
	lineAnchorsFor,
	mapLineAnchorSet,
	markDerivedAnchorsEffect,
	restoreLineAnchorSet,
	setLineAnchorsEffect,
	setPlayheadEffect,
	setPlayingEffect
} from './line-anchors.js';
import type { LineAnchor } from './line-anchors.js';

const document = ['[Verse 1]', 'first line', 'second line', 'third line'].join('\n');

function stateWith(anchors: readonly LineAnchor[] = [], doc = document): EditorState {
	const state = EditorState.create({ doc, extensions: [lineAnchorField] });
	if (anchors.length === 0) return state;
	return state.update({ effects: setLineAnchorsEffect.of(anchors) }).state;
}

function lineStart(state: EditorState, line: number): number {
	return state.doc.line(line).from;
}

describe('line anchors', () => {
	it('round-trips anchors as line numbers', () => {
		const state = stateWith([
			{ line: 2, time: 12.5 },
			{ line: 4, time: 30 }
		]);

		expect(lineAnchorsFor(state)).toEqual([
			{ line: 2, time: 12.5 },
			{ line: 4, time: 30 }
		]);
	});

	it('discards anchors for lines the document does not have', () => {
		const state = stateWith([
			{ line: 2, time: 12.5 },
			{ line: 99, time: 30 },
			{ line: 0, time: 5 },
			{ line: 3, time: Number.NaN }
		]);

		expect(lineAnchorsFor(state)).toEqual([{ line: 2, time: 12.5 }]);
	});

	// The reason anchors are a mapped RangeSet rather than an array of line
	// numbers: typing anywhere earlier in the document renumbers everything after
	// it, and an anchor that did not move would start describing another line.
	it('keeps an anchor on its own line when text is inserted above it', () => {
		const state = stateWith([{ line: 3, time: 42 }]);

		const edited = state.update({
			changes: { from: lineStart(state, 2), insert: 'inserted line\n' }
		}).state;

		expect(lineAnchorsFor(edited)).toEqual([{ line: 4, time: 42 }]);
		expect(anchorTimeAt(edited, lineStart(edited, 4))).toBe(42);
	});

	it('keeps an anchor through an edit inside its own line', () => {
		const state = stateWith([{ line: 2, time: 42 }]);

		const edited = state.update({
			changes: { from: lineStart(state, 2) + 5, insert: ' more' }
		}).state;

		expect(lineAnchorsFor(edited)).toEqual([{ line: 2, time: 42 }]);
	});

	it('drops an anchor when its line is deleted', () => {
		const state = stateWith([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		const secondLine = state.doc.line(2);

		const edited = state.update({
			changes: { from: secondLine.from, to: secondLine.to + 1, insert: '' }
		}).state;

		expect(lineAnchorsFor(edited)).toEqual([{ line: 2, time: 20 }]);
	});

	// The counterpart to the test above, and the reason the field inspects the
	// change set rather than the result. Deleting a line and merging two lines
	// both end with two anchors on one line; only the change set says which
	// happened, and they want opposite answers.
	it('keeps the earlier anchor when backspace merges two lines', () => {
		const state = stateWith([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		const secondLine = state.doc.line(2);

		const edited = state.update({
			changes: { from: secondLine.to, to: secondLine.to + 1, insert: '' }
		}).state;

		expect(edited.doc.line(2).text).toBe('first linesecond line');
		expect(lineAnchorsFor(edited)).toEqual([{ line: 2, time: 10 }]);
	});

	it('stamps a line that has no anchor yet', () => {
		const state = stateWith([{ line: 2, time: 10 }]);

		const stamped = state.update({
			effects: anchorLineEffect.of({ pos: lineStart(state, 3) + 2, time: 25 })
		}).state;

		expect(lineAnchorsFor(stamped)).toEqual([
			{ line: 2, time: 10 },
			{ line: 3, time: 25 }
		]);
	});

	// Two lines of one held note are a legitimate repeat, and every stamp is
	// deliberate now, so nothing arbitrates one.
	it('lets a stamp repeat a time already on another line', () => {
		const state = stateWith([{ line: 2, time: 8 }]);

		const stamped = state.update({
			effects: anchorLineEffect.of({ pos: lineStart(state, 3), time: 8 })
		}).state;

		expect(lineAnchorsFor(stamped)).toEqual([
			{ line: 2, time: 8 },
			{ line: 3, time: 8 }
		]);
	});

	it('corrects an existing anchor', () => {
		const state = stateWith([{ line: 2, time: 10 }]);

		const stamped = state.update({
			effects: anchorLineEffect.of({ pos: lineStart(state, 2), time: 99 })
		}).state;

		expect(lineAnchorsFor(stamped)).toEqual([{ line: 2, time: 99 }]);
	});

	it('clears the anchor on a line without touching its neighbours', () => {
		const state = stateWith([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);

		const cleared = state.update({
			effects: clearLineAnchorEffect.of({ pos: lineStart(state, 2) + 3 })
		}).state;

		expect(lineAnchorsFor(cleared)).toEqual([{ line: 3, time: 20 }]);
		expect(hasAnchorAt(cleared, lineStart(cleared, 2))).toBe(false);
	});

	it('answers which line the caret is on', () => {
		const state = stateWith([{ line: 3, time: 20 }]);

		expect(anchorTimeAt(state, lineStart(state, 3) + 4)).toBe(20);
		expect(anchorTimeAt(state, lineStart(state, 2))).toBeUndefined();
		expect(hasAnchorAt(state, lineStart(state, 3))).toBe(true);
	});
});

describe('line anchors and the playhead', () => {
	// An anchor owns the audio from its own time until the next one's, so the
	// marker belongs to the last anchor at or before the playhead. The *nearest*
	// anchor would light the next line up halfway through the current one.
	it('marks the last anchor at or before the playhead', () => {
		const state = stateWith([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 },
			{ line: 4, time: 30 }
		]);

		const at25 = state.update({ effects: setPlayheadEffect.of(25) }).state;
		expect(at25.field(lineAnchorField).currentFrom).toBe(lineStart(state, 3));

		const at30 = state.update({ effects: setPlayheadEffect.of(30) }).state;
		expect(at30.field(lineAnchorField).currentFrom).toBe(lineStart(state, 4));
	});

	it('marks nothing before the first anchor, or while not playing', () => {
		const state = stateWith([{ line: 2, time: 10 }]);

		expect(
			state.update({ effects: setPlayheadEffect.of(4) }).state.field(lineAnchorField).currentFrom
		).toBeUndefined();
		expect(
			state.update({ effects: setPlayheadEffect.of(undefined) }).state.field(lineAnchorField)
				.currentFrom
		).toBeUndefined();
	});

	// The playhead ticks several times a second for the length of a song. The
	// column's `lineMarkerChange` is keyed on `currentFrom`, so a tick that stays
	// inside one line has to leave that value alone, otherwise this feature costs
	// a rebuild per tick for a picture that changes once a line.
	it('holds `currentFrom` still while the playhead stays inside one anchor', () => {
		const state = stateWith([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);

		const first = state.update({ effects: setPlayheadEffect.of(12) }).state;
		const second = first.update({ effects: setPlayheadEffect.of(13) }).state;
		const crossed = second.update({ effects: setPlayheadEffect.of(21) }).state;

		expect(second.field(lineAnchorField)).toBe(first.field(lineAnchorField));
		expect(second.field(lineAnchorField).currentFrom).toBe(
			first.field(lineAnchorField).currentFrom
		);
		expect(crossed.field(lineAnchorField).currentFrom).not.toBe(
			first.field(lineAnchorField).currentFrom
		);
	});

	it('keeps the field value identical when nothing it cares about changed', () => {
		const state = stateWith([{ line: 2, time: 10 }]);
		const unchanged = state.update({ selection: { anchor: 3 } }).state;

		expect(unchanged.field(lineAnchorField)).toBe(state.field(lineAnchorField));
	});
});

/**
 * A document with a history, driven without a view: each `apply` is one
 * transaction, and `undo`/`redo` are the commands the keymap runs.
 */
function historied(anchors: readonly LineAnchor[] = [], doc = document) {
	let state = EditorState.create({
		doc,
		// A wide join window would fold separate test edits into one step; zero
		// keeps every transaction its own, as a pause between keystrokes does.
		extensions: [lineAnchorField, lineAnchorHistory, history({ newGroupDelay: 0 })]
	});
	const dispatch = (transaction: Transaction): void => {
		state = transaction.state;
	};
	const editor = {
		get state() {
			return state;
		},
		apply(spec: TransactionSpec): void {
			dispatch(state.update(spec));
		},
		undo: (): boolean => undo({ state, dispatch }),
		redo: (): boolean => redo({ state, dispatch }),
		anchors: (): LineAnchor[] => lineAnchorsFor(state),
		text: (): string => state.doc.toString()
	};
	// The draft being read back: never a step, exactly as the handle restores it.
	if (anchors.length > 0) {
		editor.apply({
			effects: setLineAnchorsEffect.of(anchors),
			annotations: Transaction.addToHistory.of(false)
		});
	}
	return editor;
}

describe('line anchors in the undo history', () => {
	// The reported failure: timing rode effects history never saw, so the undo
	// that should have taken a tap back took back the last *text* edit instead,
	// wherever in the document it was.
	it('takes back a time and leaves an earlier text edit alone', () => {
		const editor = historied();
		editor.apply({ changes: { from: editor.state.doc.length, insert: ' again' } });
		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 2), time: 12 }) });

		expect(editor.undo()).toBe(true);

		expect(editor.anchors()).toEqual([]);
		expect(editor.text()).toBe(`${document} again`);

		editor.undo();
		expect(editor.text()).toBe(document);
	});

	it('gives each time its own step, newest first', () => {
		const editor = historied();
		for (const [line, time] of [
			[2, 10],
			[3, 20],
			[4, 30]
		] as const) {
			editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, line), time }) });
		}

		editor.undo();
		expect(editor.anchors()).toEqual([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		editor.undo();
		expect(editor.anchors()).toEqual([{ line: 2, time: 10 }]);
	});

	it('puts a corrected time back to what it was', () => {
		const editor = historied([{ line: 2, time: 10 }]);
		editor.apply({
			effects: anchorLineEffect.of({ pos: lineStart(editor.state, 2), time: 10.25 })
		});
		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 2), time: 10.5 }) });

		editor.undo();
		expect(editor.anchors()).toEqual([{ line: 2, time: 10.25 }]);
		editor.undo();
		expect(editor.anchors()).toEqual([{ line: 2, time: 10 }]);
	});

	it('brings a cleared time back', () => {
		const editor = historied([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		editor.apply({ effects: clearLineAnchorEffect.of({ pos: lineStart(editor.state, 3) }) });
		expect(editor.anchors()).toEqual([{ line: 2, time: 10 }]);

		editor.undo();

		expect(editor.anchors()).toEqual([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
	});

	// A linked fill writes a section in one transaction, and `Delete line
	// timings` empties the column in one: each is one press and one step back.
	it('takes several times written together back together', () => {
		const editor = historied([{ line: 2, time: 10 }]);
		editor.apply({
			effects: [
				anchorLineEffect.of({ pos: lineStart(editor.state, 3), time: 20 }),
				anchorLineEffect.of({ pos: lineStart(editor.state, 4), time: 30 })
			]
		});

		editor.undo();

		expect(editor.anchors()).toEqual([{ line: 2, time: 10 }]);
	});

	it('brings every time back after they were all deleted', () => {
		const timed = [
			{ line: 2, time: 10 },
			{ line: 3, time: 20 },
			{ line: 4, time: 30 }
		];
		const editor = historied(timed);
		editor.apply({ effects: clearAllLineAnchorsEffect.of(null) });
		expect(editor.anchors()).toEqual([]);

		editor.undo();
		expect(editor.anchors()).toEqual(timed);

		editor.redo();
		expect(editor.anchors()).toEqual([]);
	});

	it('redoes a time that was taken back', () => {
		const editor = historied();
		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 2), time: 12 }) });
		editor.undo();

		expect(editor.redo()).toBe(true);

		expect(editor.anchors()).toEqual([{ line: 2, time: 12 }]);
		editor.undo();
		expect(editor.anchors()).toEqual([]);
	});

	// The remembered set is positions, and history applies it with the changes
	// that bring the older document back, so a step taken back across an edit
	// still lands each time on its own line.
	it('keeps times on their lines when undo crosses an edit above them', () => {
		const editor = historied();
		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 3), time: 20 }) });
		editor.apply({ changes: { from: 0, insert: 'intro\n' } });
		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 5), time: 30 }) });
		expect(editor.anchors()).toEqual([
			{ line: 4, time: 20 },
			{ line: 5, time: 30 }
		]);

		editor.undo();
		expect(editor.anchors()).toEqual([{ line: 4, time: 20 }]);
		editor.undo();
		expect(editor.text()).toBe(document);
		expect(editor.anchors()).toEqual([{ line: 3, time: 20 }]);
		editor.undo();
		expect(editor.anchors()).toEqual([]);
	});

	// Deleting a line deletes its time, and that is the edit's doing, so taking
	// the edit back has to bring the time back with the words.
	it('brings a deleted line back with its time', () => {
		const editor = historied([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		const second = editor.state.doc.line(2);
		editor.apply({ changes: { from: second.from, to: second.to + 1 } });
		expect(editor.anchors()).toEqual([{ line: 2, time: 20 }]);

		editor.undo();

		expect(editor.text()).toBe(document);
		expect(editor.anchors()).toEqual([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
	});

	// An edit that only carried the times along with the text remembers no set
	// of its own: its inverse moves them back.
	it('adds no timing step for an edit that only moved the times', () => {
		const editor = historied([{ line: 3, time: 20 }]);
		editor.apply({ changes: { from: 0, insert: 'intro\n' } });

		editor.undo();
		expect(editor.anchors()).toEqual([{ line: 3, time: 20 }]);
		// One step was all there was.
		expect(editor.undo()).toBe(false);
	});

	it('never makes a step of the draft being read back', () => {
		const editor = historied([{ line: 2, time: 10 }]);

		expect(editor.undo()).toBe(false);
		expect(editor.anchors()).toEqual([{ line: 2, time: 10 }]);
	});
});

// An edit can leave the list of times as it was and still move a time to
// another line, or leave it somewhere the edit's inverse cannot bring it back
// from. Undo has to return the text and every time on its own line, and redo
// has to return what the edit made, whatever the edit was.
describe('an edit and its undo keep every time on its line', () => {
	const chorus = ['[Chorus]', 'first line', 'second line'].join('\n');
	const timed = [
		{ line: 2, time: 20 },
		{ line: 3, time: 24 }
	];

	/** Apply one step, then check undo, redo and undo again against both ends. */
	function roundTrip(editor: ReturnType<typeof historied>, step: TransactionSpec): void {
		const before = { text: editor.text(), anchors: editor.anchors() };
		editor.apply(step);
		const after = { text: editor.text(), anchors: editor.anchors() };

		expect(editor.undo()).toBe(true);
		expect({ text: editor.text(), anchors: editor.anchors() }).toEqual(before);
		expect(editor.redo()).toBe(true);
		expect({ text: editor.text(), anchors: editor.anchors() }).toEqual(after);
		expect(editor.undo()).toBe(true);
		expect({ text: editor.text(), anchors: editor.anchors() }).toEqual(before);
	}

	// Backspace at the start of a timed line under an untimed one. The merged
	// line holds the time, and the unmerge alone left it on the line above.
	it('gives a time back to its line when a merge into an untimed line is undone', () => {
		const editor = historied(timed, chorus);
		const first = editor.state.doc.line(2);

		roundTrip(editor, { changes: { from: first.from - 1, to: first.from } });
	});

	it('gives a time back when a selection from an untimed line into a timed one is deleted', () => {
		const editor = historied(timed, chorus);
		const first = editor.state.doc.line(2);

		roundTrip(editor, { changes: { from: 3, to: first.from + 6 } });
	});

	// The same song pasted over itself with another line count: the times and
	// their order are the ones the document held, on other lines. Undo brought
	// the text back with no time at all.
	it('keeps every time when the whole song is replaced by a copy with more lines', () => {
		const editor = historied(timed, chorus);
		const pasted = ['[Intro]', '', '[Chorus]', 'first line', 'second line'].join('\n');
		const starts = [pasted.indexOf('first line'), pasted.indexOf('second line')];

		roundTrip(editor, {
			changes: { from: 0, to: editor.state.doc.length, insert: pasted },
			effects: [
				anchorLineEffect.of({ pos: starts[0]!, time: 20 }),
				anchorLineEffect.of({ pos: starts[1]!, time: 24 })
			]
		});
	});

	it('keeps a time through typing inside its line', () => {
		const editor = historied(timed, chorus);

		roundTrip(editor, { changes: { from: lineStart(editor.state, 2) + 5, insert: ' more' } });
	});

	it('keeps times through a line inserted above them, and one deleted above them', () => {
		const editor = historied(timed, ['[Intro]', 'la la', chorus].join('\n'));

		roundTrip(editor, { changes: { from: 0, insert: 'spoken\n' } });
		const second = editor.state.doc.line(2);
		roundTrip(editor, { changes: { from: second.from, to: second.to + 1 } });
	});

	it('keeps both times apart when a merge of two timed lines is undone', () => {
		const editor = historied(timed, chorus);
		const first = editor.state.doc.line(2);

		roundTrip(editor, { changes: { from: first.to, to: first.to + 1 } });
	});

	it('keeps a time on the first half when a timed line is split, and through its undo', () => {
		const editor = historied(timed, chorus);

		roundTrip(editor, { changes: { from: lineStart(editor.state, 2) + 5, insert: '\n' } });
		// Enter at the very start of a timed line moves the words, and the time
		// goes with them.
		roundTrip(editor, { changes: { from: lineStart(editor.state, 2), insert: '\n' } });
	});

	// A timed line with no text keeps its time through a character typed into
	// it, and deleting that character again must not read as deleting the line.
	it('keeps a time on an empty line through typing into it and its undo', () => {
		const editor = historied([], ['[Chorus]', '', 'second line'].join('\n'));
		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 2), time: 20 }) });

		roundTrip(editor, { changes: { from: lineStart(editor.state, 2), insert: 'a' } });
	});

	// Replace all, a rename and a batch of fixes arrive as many changes in one
	// step, and each line has to be answered by its own.
	it('judges each line by its own change when one step changes many', () => {
		const song = ['aa', 'Gamma', 'gone', 'last', 'one', 'two', '', 'end'];
		const editor = historied(
			song.map((_, index) => ({ line: index + 1, time: 10 * (index + 1) })),
			song.join('\n')
		);
		const start = (line: number) => lineStart(editor.state, line);

		roundTrip(editor, {
			changes: [
				{ from: 0, to: 1, insert: 'b' },
				{ from: 1, to: 2, insert: 'c' },
				{ from: start(2), to: start(2) + 5, insert: '<i>Gamma</i>' },
				{ from: start(3), to: start(4) },
				{ from: start(6) - 1, to: start(6) },
				{ from: start(8), insert: 'the ' }
			]
		});
		editor.redo();

		expect(editor.text()).toBe('bc\n<i>Gamma</i>\nlast\nonetwo\n\nthe end');
		expect(editor.anchors()).toEqual([
			{ line: 1, time: 10 },
			{ line: 2, time: 20 },
			{ line: 3, time: 40 },
			{ line: 4, time: 50 },
			{ line: 5, time: 70 },
			{ line: 6, time: 80 }
		]);
	});
});

// What sync mode holds for the length of a run, so a retime stopped early can
// be weighed against, and put back over, the times it started from.
describe('a held set of line anchors', () => {
	const finished = [
		{ line: 2, time: 10 },
		{ line: 3, time: 20 },
		{ line: 4, time: 30 }
	];

	it('counts the lines retimed or cleared since, and no line it never timed', () => {
		const editor = historied([finished[0]!, finished[1]!]);
		const held = lineAnchorSetFor(editor.state);
		expect(lineAnchorSetOverwritten(editor.state, held)).toBe(0);

		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 2), time: 11 }) });
		expect(lineAnchorSetOverwritten(editor.state, held)).toBe(1);

		editor.apply({ effects: clearLineAnchorEffect.of({ pos: lineStart(editor.state, 3) }) });
		expect(lineAnchorSetOverwritten(editor.state, held)).toBe(2);

		// Line 4 had no time when the set was taken, so timing it replaces nothing.
		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 4), time: 31 }) });
		expect(lineAnchorSetOverwritten(editor.state, held)).toBe(2);
	});

	it('puts its own lines back in one step and keeps a time written where it held none', () => {
		const editor = historied([finished[0]!, finished[1]!]);
		const held = lineAnchorSetFor(editor.state);
		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 2), time: 11 }) });
		editor.apply({ effects: clearLineAnchorEffect.of({ pos: lineStart(editor.state, 3) }) });
		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 4), time: 31 }) });

		editor.apply({ effects: restoreLineAnchorSet(editor.state, held) });

		expect(editor.anchors()).toEqual([finished[0], finished[1], { line: 4, time: 31 }]);
		expect(lineAnchorSetOverwritten(editor.state, held)).toBe(0);

		editor.undo();
		expect(editor.anchors()).toEqual([
			{ line: 2, time: 11 },
			{ line: 4, time: 31 }
		]);
	});

	it('follows its lines through an edit, as the live set does', () => {
		const editor = historied(finished);
		let held = lineAnchorSetFor(editor.state);
		const edit = editor.state.update({ changes: { from: 0, insert: '[Intro]\nla la\n\n' } });
		held = mapLineAnchorSet(held, edit);
		editor.apply({ changes: { from: 0, insert: '[Intro]\nla la\n\n' } });
		expect(lineAnchorSetOverwritten(editor.state, held)).toBe(0);

		editor.apply({ effects: anchorLineEffect.of({ pos: lineStart(editor.state, 5), time: 12 }) });
		expect(lineAnchorSetOverwritten(editor.state, held)).toBe(1);

		editor.apply({ effects: restoreLineAnchorSet(editor.state, held) });
		expect(editor.anchors()).toEqual(finished.map(({ line, time }) => ({ line: line + 3, time })));
	});

	// Deleting a line takes its time with it on both sides, so a held line that
	// no longer exists is not a line that was retimed.
	it('drops a held line whose text was deleted', () => {
		const editor = historied(finished);
		let held = lineAnchorSetFor(editor.state);
		const from = lineStart(editor.state, 3);
		const spec = { changes: { from, to: lineStart(editor.state, 4) } };
		held = mapLineAnchorSet(held, editor.state.update(spec));
		editor.apply(spec);

		expect(lineAnchorSetOverwritten(editor.state, held)).toBe(0);
		expect(editor.anchors()).toEqual([
			{ line: 2, time: 10 },
			{ line: 3, time: 30 }
		]);
	});
});

// A time a linked fill copied is a rhythm at one remove. It is marked until it
// is the user's own, and "the user's own" is one of two things: they heard it,
// or they wrote over it.
describe('times copied from a linked section', () => {
	/** Lines 2 and 3 timed by a tap, line 4 copied in the same step. */
	function copied() {
		const editor = historied([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		const pos = lineStart(editor.state, 4);
		editor.apply({
			effects: [
				anchorLineEffect.of({ pos, time: 30 }),
				markDerivedAnchorsEffect.of([{ pos, time: 30 }]),
				setPlayheadEffect.of(0),
				setPlayingEffect.of(false)
			]
		});
		return { editor, pos };
	}
	const play = (time: number, playing = true): TransactionSpec => ({
		effects: [setPlayheadEffect.of(time), setPlayingEffect.of(playing)],
		annotations: Transaction.addToHistory.of(false)
	});

	it('marks the copied line and no other', () => {
		const { editor, pos } = copied();

		expect(anchorDerivedAt(editor.state, pos)).toBe(true);
		expect(anchorDerivedAt(editor.state, lineStart(editor.state, 3))).toBe(false);
	});

	// Hearing is half a second of the line played, measured between two
	// readings on it. A parked tape plays nothing, wherever it is parked.
	it('keeps the mark until the tape has played half a second of the line', () => {
		const { editor, pos } = copied();

		editor.apply(play(30));
		expect(anchorDerivedAt(editor.state, pos)).toBe(true);
		editor.apply(play(30 + derivedHeardSeconds * 4, false));
		expect(anchorDerivedAt(editor.state, pos)).toBe(true);
		// Playing in another line hears nothing of this one.
		editor.apply(play(25));
		expect(anchorDerivedAt(editor.state, pos)).toBe(true);

		// A pause ends the stretch, and the next one is counted from its start.
		editor.apply(play(31));
		editor.apply(play(31 + derivedHeardSeconds / 2, false));
		editor.apply(play(31 + derivedHeardSeconds / 2));
		editor.apply(play(31 + derivedHeardSeconds));
		expect(anchorDerivedAt(editor.state, pos)).toBe(true);

		editor.apply(play(31 + derivedHeardSeconds * 1.5));
		expect(anchorDerivedAt(editor.state, pos)).toBe(false);
		// Heard is heard: the tape leaving and coming back does not mark it again.
		editor.apply(play(0));
		expect(anchorDerivedAt(editor.state, pos)).toBe(false);
	});

	// A seek to an anchor can land a hair before it, at the far end of the line
	// above, and a fill sends the tape to its last line with such a seek. That
	// one reading is seconds into the line above with none of it played.
	it('hears nothing of the line above when a seek lands just short', () => {
		const editor = historied([{ line: 2, time: 10 }]);
		const above = lineStart(editor.state, 3);
		const landing = lineStart(editor.state, 4);
		const copies = [
			{ pos: above, time: 20 },
			{ pos: landing, time: 30 }
		];
		editor.apply({
			effects: [
				...copies.map((copy) => anchorLineEffect.of(copy)),
				markDerivedAnchorsEffect.of(copies),
				// The fill publishes where it sends the tape, and the tape is running.
				setPlayheadEffect.of(30),
				setPlayingEffect.of(true)
			]
		});

		editor.apply(play(30 - 1e-6));
		expect(anchorDerivedAt(editor.state, above)).toBe(true);

		// The tape plays on into the landing line, and that one is heard.
		editor.apply(play(30.2));
		editor.apply(play(30.2 + derivedHeardSeconds));
		expect(anchorDerivedAt(editor.state, landing)).toBe(false);
		expect(anchorDerivedAt(editor.state, above)).toBe(true);
	});

	// No flag to keep in step: the line is a copy while it holds the copied
	// time, so a correction ends that and undoing the correction restores it.
	it('follows the time, through a correction and its undo', () => {
		const { editor, pos } = copied();

		editor.apply({ effects: anchorLineEffect.of({ pos, time: 30.25 }) });
		expect(anchorDerivedAt(editor.state, pos)).toBe(false);

		editor.undo();
		expect(anchorTimeAt(editor.state, pos)).toBe(30);
		expect(anchorDerivedAt(editor.state, pos)).toBe(true);

		// Taking the fill itself back leaves no time to mark, and redo marks it.
		editor.undo();
		expect(anchorDerivedAt(editor.state, pos)).toBe(false);
		editor.redo();
		expect(anchorDerivedAt(editor.state, pos)).toBe(true);
	});

	it('travels with its line through an edit above it', () => {
		const { editor } = copied();

		editor.apply({ changes: { from: 0, insert: 'A new first line\n' } });

		expect(anchorDerivedAt(editor.state, lineStart(editor.state, 5))).toBe(true);
		expect(anchorDerivedAt(editor.state, lineStart(editor.state, 4))).toBe(false);
	});

	// A draft with a conversion model restates the whole set beside every
	// timing step (`setLineAnchorsEffect`, appended to the same transaction).
	// That is the model following the step, not a draft arriving, and the
	// marks belong to the step.
	it('survives the set being restated in the step that marked it', () => {
		const editor = historied([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		const pos = lineStart(editor.state, 4);
		const filled = [
			{ line: 2, time: 10 },
			{ line: 3, time: 20 },
			{ line: 4, time: 30 }
		];
		editor.apply({
			effects: [
				anchorLineEffect.of({ pos, time: 30 }),
				markDerivedAnchorsEffect.of([{ pos, time: 30 }]),
				setLineAnchorsEffect.of(filled)
			]
		});
		expect(anchorDerivedAt(editor.state, pos)).toBe(true);

		// A correction by hand, restated the same way, takes the mark off, and
		// its undo puts the copied time and the mark back.
		editor.apply({
			effects: [
				anchorLineEffect.of({ pos, time: 30.25 }),
				setLineAnchorsEffect.of([...filled.slice(0, 2), { line: 4, time: 30.25 }])
			]
		});
		expect(anchorDerivedAt(editor.state, pos)).toBe(false);
		editor.undo();
		expect(anchorTimeAt(editor.state, pos)).toBe(30);
		expect(anchorDerivedAt(editor.state, pos)).toBe(true);
	});

	// A draft read back starts clean: the marks are this session's, and a set
	// of times arriving from storage says nothing about how each was written.
	it('is forgotten when the draft is read back', () => {
		const { editor, pos } = copied();

		editor.apply({
			effects: setLineAnchorsEffect.of(lineAnchorsFor(editor.state)),
			annotations: Transaction.addToHistory.of(false)
		});

		expect(anchorTimeAt(editor.state, pos)).toBe(30);
		expect(anchorDerivedAt(editor.state, pos)).toBe(false);
	});
});
