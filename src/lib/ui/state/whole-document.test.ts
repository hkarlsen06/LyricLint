import { describe, expect, it } from 'vitest';
import { parseDocument } from '#lib/core/parser.js';
import type { EditorSnapshot, TextEdit } from '#lib/core/types.js';
import { replacedWholeDocument } from './whole-document.js';

const song = '[Verse 1]\nCity lights\nKeep me up';

function snapshot(text: string, revision: number, edits?: TextEdit[]): EditorSnapshot {
	const result: EditorSnapshot = {
		revision,
		text,
		selection: { anchor: text.length, head: text.length },
		parsed: parseDocument(text),
		diagnostics: [],
		composing: false,
		canUndo: true,
		canRedo: false
	};
	if (edits) result.documentChange = { baseRevision: revision - 1, edits };
	return result;
}

describe('replacedWholeDocument', () => {
	it('answers a paste into an empty document', () => {
		const next = snapshot(song, 1, [{ from: 0, to: 0, insert: song }]);
		expect(replacedWholeDocument(snapshot('', 0), next)).toBe(true);
	});

	it('answers a paste over everything, and the undo that puts the old lyrics back', () => {
		const old = 'Old first line\nOld second line';
		const pasted = snapshot(song, 1, [{ from: 0, to: old.length, insert: song }]);
		expect(replacedWholeDocument(snapshot(old, 0), pasted)).toBe(true);
		const undone = snapshot(old, 2, [{ from: 0, to: song.length, insert: old }]);
		expect(replacedWholeDocument(pasted, undone)).toBe(true);
	});

	it('leaves a paste into part of the lyrics alone', () => {
		const next = snapshot(`${song}\nMore\nLines`, 1, [
			{ from: song.length, to: song.length, insert: '\nMore\nLines' }
		]);
		expect(replacedWholeDocument(snapshot(song, 0), next)).toBe(false);
	});

	it('leaves typing over a full selection to the caret that is typing', () => {
		const letter = snapshot('H', 1, [{ from: 0, to: song.length, insert: 'H' }]);
		expect(replacedWholeDocument(snapshot(song, 0), letter)).toBe(false);
		const line = snapshot('One pasted line', 1, [{ from: 0, to: 0, insert: 'One pasted line' }]);
		expect(replacedWholeDocument(snapshot('', 0), line)).toBe(false);
		const blank = snapshot('\n', 1, [{ from: 0, to: 0, insert: '\n' }]);
		expect(replacedWholeDocument(snapshot('', 0), blank)).toBe(false);
	});

	it('leaves the shell’s own replacement to the lead it armed itself', () => {
		const next = {
			...snapshot(song, 1, [{ from: 0, to: 0, insert: song }]),
			atomic: true as const
		};
		expect(replacedWholeDocument(snapshot('', 0), next)).toBe(false);
	});

	it('leaves a change of profile alone, and its undo', () => {
		const other = 'City lights\nKeep me up';
		const envelope = (profile: 'genius' | 'musixmatch') =>
			({ profile }) as NonNullable<EditorSnapshot['conversion']>;
		const genius = { ...snapshot(song, 0), conversion: envelope('genius') };
		const switched = {
			...snapshot(other, 1, [{ from: 0, to: song.length, insert: other }]),
			conversion: envelope('musixmatch')
		};
		expect(replacedWholeDocument(genius, switched)).toBe(false);
		const undone = {
			...snapshot(song, 2, [{ from: 0, to: other.length, insert: song }]),
			conversion: envelope('genius')
		};
		expect(replacedWholeDocument(switched, undone)).toBe(false);
		// A legacy draft has no envelope and is a Genius one.
		expect(replacedWholeDocument(snapshot(song, 0), switched)).toBe(false);
	});

	it('answers nothing without the change, or for a change read against another revision', () => {
		expect(replacedWholeDocument(snapshot('', 0), snapshot(song, 1))).toBe(false);
		const stale = snapshot(song, 5, [{ from: 0, to: 0, insert: song }]);
		expect(replacedWholeDocument(snapshot('', 0), stale)).toBe(false);
	});
});
