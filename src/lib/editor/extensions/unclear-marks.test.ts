import { history, redo, undo } from '@codemirror/commands';
import { EditorState, type StateCommand, type TransactionSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { anchorLineEffect, lineAnchorField } from './line-anchors.js';
import {
	markUnclearEffect,
	setUnclearMarksEffect,
	unclearMarks,
	unclearMarksFor,
	unclearTimeAt
} from './unclear-marks.js';

const doc = 'First\nSeven silver [?] at noon\nLast [?]';
const first = doc.indexOf('[?]');
const second = doc.lastIndexOf('[?]');

function start(text = doc): EditorState {
	return EditorState.create({
		doc: text,
		extensions: [history(), lineAnchorField, unclearMarks()]
	});
}

function marked(): EditorState {
	return start().update({
		effects: setUnclearMarksEffect.of([
			{ from: first, time: 20 },
			{ from: second, time: 40 }
		])
	}).state;
}

function after(state: EditorState, ...specs: TransactionSpec[]): EditorState {
	return specs.reduce((current, spec) => current.update(spec).state, state);
}

function run(state: EditorState, command: StateCommand): EditorState {
	let next = state;
	command({ state, dispatch: (transaction) => (next = transaction.state) });
	return next;
}

describe('remembered [?] moments', () => {
	it('keeps a moment written with its marker, and takes both back and again as one step', () => {
		const written = after(start('Seven '), {
			changes: { from: 6, insert: '[?]' },
			effects: markUnclearEffect.of({ from: 6, time: 12 })
		});
		expect(unclearMarksFor(written)).toEqual([{ from: 6, time: 12 }]);
		const undone = run(written, undo);
		expect(undone.doc.toString()).toBe('Seven ');
		expect(unclearMarksFor(undone)).toEqual([]);
		expect(unclearMarksFor(run(undone, redo))).toEqual([{ from: 6, time: 12 }]);
	});

	it('moves with the words before it and beside it', () => {
		const edited = after(
			marked(),
			{ changes: { from: 0, insert: 'New line\n' } },
			{ changes: { from: first + 9, insert: 'the ' } }
		);
		expect(unclearMarksFor(edited)).toEqual([
			{ from: first + 13, time: 20 },
			{ from: second + 13, time: 40 }
		]);
	});

	it('drops the moment of an answered gap, and undo brings it back', () => {
		const answered = after(marked(), {
			changes: { from: first, to: first + 3, insert: 'sparrows' }
		});
		expect(unclearMarksFor(answered)).toEqual([{ from: second + 5, time: 40 }]);
		expect(unclearMarksFor(run(answered, undo))).toEqual([
			{ from: first, time: 20 },
			{ from: second, time: 40 }
		]);
	});

	it('drops the moment when the marker’s own characters are edited', () => {
		const broken = after(marked(), { changes: { from: first + 1, insert: '?' } });
		expect(unclearMarksFor(broken)).toEqual([{ from: second + 1, time: 40 }]);
		expect(unclearMarksFor(run(broken, undo))).toHaveLength(2);
	});

	it('survives an edit that rewrites the line around the gap', () => {
		const state = marked();
		const line = state.doc.line(2);
		const styled = after(state, {
			changes: { from: line.from, to: line.to, insert: `<i>${line.text}</i>` }
		});
		expect(unclearMarksFor(styled)[0]).toEqual({ from: first + 3, time: 20 });
	});

	it('replaces the moment when the same gap is marked again', () => {
		const again = after(marked(), {
			changes: { from: first, to: first + 3, insert: '[?]' },
			effects: markUnclearEffect.of({ from: first, time: 25 })
		});
		expect(unclearMarksFor(again)[0]).toEqual({ from: first, time: 25 });
		expect(unclearMarksFor(run(again, undo))[0]).toEqual({ from: first, time: 20 });
	});

	it('refuses a moment that points at anything but a marker', () => {
		const state = after(start(), {
			effects: setUnclearMarksEffect.of([
				{ from: 0, time: 3 },
				{ from: 999, time: 3 },
				{ from: first, time: Number.NaN }
			])
		});
		expect(unclearMarksFor(state)).toEqual([]);
	});

	it('plays an untimed line from its nearest gap, and a timed one from its own time', () => {
		const state = marked();
		expect(unclearTimeAt(state, first)).toBe(14);
		expect(unclearTimeAt(state, 0)).toBeUndefined();
		const timed = after(state, { effects: anchorLineEffect.of({ pos: first, time: 17 }) });
		expect(unclearTimeAt(timed, first)).toBe(17);
	});
});
