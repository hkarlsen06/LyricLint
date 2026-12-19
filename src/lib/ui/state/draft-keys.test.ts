import { describe, expect, test } from 'vitest';
import { matchDraftKey, type DraftKeyEvent } from './draft-keys.js';

function press(overrides: Partial<DraftKeyEvent>): DraftKeyEvent {
	return {
		altKey: true,
		code: '',
		ctrlKey: true,
		key: '',
		metaKey: false,
		shiftKey: false,
		...overrides
	};
}

describe('the draft chords', () => {
	test('Ctrl-Alt-N starts a draft and Ctrl-Alt-O opens the saved ones', () => {
		expect(matchDraftKey(press({ key: 'n', code: 'KeyN' }))).toBe('new');
		expect(matchDraftKey(press({ key: 'o', code: 'KeyO' }))).toBe('open');
		expect(matchDraftKey(press({ key: 'p', code: 'KeyP' }))).toBeUndefined();
	});

	// Option on a Mac changes the character a key reports.
	test('reads the key by position, and by character only without a code', () => {
		expect(matchDraftKey(press({ key: 'Dead', code: 'KeyN' }))).toBe('new');
		expect(matchDraftKey(press({ key: 'ø', code: 'KeyO' }))).toBe('open');
		expect(matchDraftKey(press({ key: 'N' }))).toBe('new');
		expect(matchDraftKey(press({ key: 'Enter' }))).toBeUndefined();
	});

	// Control or Command with the bare letter is the browser's own: a new
	// window, the file picker.
	test('leaves the browser its own letters and every superset alone', () => {
		expect(matchDraftKey(press({ key: 'n', code: 'KeyN', altKey: false }))).toBeUndefined();
		expect(matchDraftKey(press({ key: 'o', code: 'KeyO', ctrlKey: false }))).toBeUndefined();
		expect(matchDraftKey(press({ key: 'n', code: 'KeyN', shiftKey: true }))).toBeUndefined();
		expect(matchDraftKey(press({ key: 'o', code: 'KeyO', metaKey: true }))).toBeUndefined();
	});

	// AltGr reports as Control and Alt together; AltGr+N and AltGr+O type
	// letters on several layouts.
	test('never reads a modifier held to write with', () => {
		const altGraph = (name: string) => name === 'AltGraph';
		expect(
			matchDraftKey(press({ key: 'ń', code: 'KeyN', getModifierState: altGraph }))
		).toBeUndefined();
		expect(
			matchDraftKey(press({ key: 'ó', code: 'KeyO', getModifierState: altGraph }))
		).toBeUndefined();
	});
});
