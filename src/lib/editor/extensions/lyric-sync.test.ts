import { EditorState } from '@codemirror/state';
import type { Transaction } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { lyricSyncDirectEdit } from './lyric-sync.js';

const state = EditorState.create({ doc: ['first line', 'second line'].join('\n') });

function edit(userEvent?: string): Transaction {
	return state.update({ changes: { from: 0, insert: 'x' }, userEvent });
}

// What a run refuses is read off the user event, and the list is written from
// the app's side: everything the hands can do to the text is refused, and only
// the events the app dispatches for a press made somewhere else go through.
describe('what a sync run takes as the hands writing into the lyric', () => {
	it('reads a typed character and a composition as typing', () => {
		expect(lyricSyncDirectEdit(edit('input.type'))).toBe('type');
		expect(lyricSyncDirectEdit(edit('input.type.compose'))).toBe('type');
	});

	// Every user event CodeMirror's own commands and DOM handlers give an edit.
	// `input.copyline` is `Shift+Alt+ArrowUp/Down`, which a list of the events
	// to refuse had missed: the line was duplicated and the run ended.
	it.each([
		'input',
		'input.paste',
		'input.drop',
		'input.indent',
		'input.complete',
		'input.copyline',
		'delete',
		'delete.backward',
		'delete.forward',
		'delete.selection',
		'delete.cut',
		'delete.line',
		'delete.dedent',
		'move.line',
		'move.character',
		'move.drop',
		'indent'
	])('refuses %s as an edit', (userEvent) => {
		expect(lyricSyncDirectEdit(edit(userEvent))).toBe('edit');
	});

	// A press made somewhere else: a Review fix, the performer rename receipt
	// and an assignment (`input.atomic`), a format switch and a resolved detail,
	// the find bar's replace, `Keep only here`, and the copied details applied
	// from Song. Each lands and ends the run. So does an edit with no user
	// event (a linked-section mirror and a legend cleanup ride the transaction
	// they follow), and undo and redo.
	it.each([
		'input.atomic',
		'input.profile',
		'input.profile.details',
		'input.replace',
		'input.replace.all',
		'input.keeponlyhere',
		'input.clipboard-review',
		'undo',
		'redo',
		undefined
	])('lets %s through', (userEvent) => {
		expect(lyricSyncDirectEdit(edit(userEvent))).toBeUndefined();
	});

	it('has nothing to say about a transaction that changes no text', () => {
		expect(
			lyricSyncDirectEdit(state.update({ selection: { anchor: 3 }, userEvent: 'input.type' }))
		).toBeUndefined();
	});
});
