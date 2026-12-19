import { describe, expect, test } from 'vitest';
import { isLyricsReturnKey, type LyricsReturnKeyEvent } from './lyrics-return-key.js';

function press(overrides: Partial<LyricsReturnKeyEvent>): LyricsReturnKeyEvent {
	return {
		altKey: false,
		code: '',
		ctrlKey: false,
		key: '',
		metaKey: false,
		shiftKey: false,
		...overrides
	};
}

describe('the key that returns to the lyrics', () => {
	test('answers F6 and its Ctrl-Alt-E twin', () => {
		expect(isLyricsReturnKey(press({ key: 'F6', code: 'F6' }))).toBe(true);
		expect(isLyricsReturnKey(press({ key: 'e', code: 'KeyE', ctrlKey: true, altKey: true }))).toBe(
			true
		);
	});

	// Option on a Mac changes the character a key reports, so the twin is read
	// off the key's position; a synthetic event with no code falls back to it.
	test('reads the twin by position, and by character only without a code', () => {
		expect(
			isLyricsReturnKey(press({ key: 'Dead', code: 'KeyE', ctrlKey: true, altKey: true }))
		).toBe(true);
		expect(isLyricsReturnKey(press({ key: 'E', ctrlKey: true, altKey: true }))).toBe(true);
		expect(isLyricsReturnKey(press({ key: 'e', code: 'KeyF', ctrlKey: true, altKey: true }))).toBe(
			false
		);
	});

	test('leaves a superset or a subset of either chord to its owner', () => {
		expect(isLyricsReturnKey(press({ key: 'F6', shiftKey: true }))).toBe(false);
		expect(isLyricsReturnKey(press({ key: 'F6', ctrlKey: true }))).toBe(false);
		expect(isLyricsReturnKey(press({ key: 'F6', altKey: true }))).toBe(false);
		expect(isLyricsReturnKey(press({ key: 'F6', metaKey: true }))).toBe(false);
		expect(isLyricsReturnKey(press({ key: 'e', code: 'KeyE', ctrlKey: true }))).toBe(false);
		expect(isLyricsReturnKey(press({ key: 'e', code: 'KeyE', altKey: true }))).toBe(false);
		expect(
			isLyricsReturnKey(
				press({ key: 'e', code: 'KeyE', ctrlKey: true, altKey: true, shiftKey: true })
			)
		).toBe(false);
		expect(isLyricsReturnKey(press({ key: 'F5' }))).toBe(false);
	});

	// AltGr reports as Control and Alt together, and AltGr+E types the euro sign.
	test('never reads a modifier held to write with', () => {
		expect(
			isLyricsReturnKey(
				press({
					key: '€',
					code: 'KeyE',
					ctrlKey: true,
					altKey: true,
					getModifierState: (name) => name === 'AltGraph'
				})
			)
		).toBe(false);
	});
});
