import { defaultKeymap, historyKeymap, redo } from '@codemirror/commands';
import { searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { keymap, type KeyBinding } from '@codemirror/view';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { lyricLintKeymap } from '#lib/editor/keymap.js';
import type { LyricEditorCallbacks } from '#lib/editor/contracts.js';
import { lyricSync } from '#lib/editor/extensions/lyric-sync.js';
import {
	matchEscapeAction,
	matchSyncChord,
	matchTransportAction,
	type TransportKeyEvent
} from '#lib/ui/state/media-shortcuts.js';
import { isLyricsReturnKey } from '#lib/editor/lyrics-return-key.js';
import { matchDraftKey } from '#lib/ui/state/draft-keys.js';
import { isShortcutsKey } from '#lib/ui/state/shortcuts-key.js';
import { docsPages } from './catalog.js';
import {
	currentSystem,
	shortcuts,
	shortcutSections,
	shortcutsFor,
	systemsLabel,
	type Shortcut,
	type ShortcutSystem
} from './shortcuts.js';

/** `Ctrl-Alt-J` and `alt-ctrl-j` are one keystroke: modifiers sorted, case folded. */
function normalize(combo: string): string {
	const parts = combo.toLowerCase().split('-');
	const key = parts.pop();
	return [...parts.sort(), key].join('-');
}

const documented = new Set(
	Object.values(shortcuts).flatMap((section) =>
		section.flatMap((shortcut) => shortcut.combos.map(normalize))
	)
);

function keysOf(bindings: readonly KeyBinding[]): string[] {
	const standard = new Set<KeyBinding>([...defaultKeymap, ...historyKeymap]);
	return bindings
		.filter((binding) => !standard.has(binding))
		.flatMap((binding) => [binding.key, binding.mac, binding.win, binding.linux])
		.filter((key): key is string => key !== undefined);
}

function editorKeys(): string[] {
	return keysOf(lyricLintKeymap({} as LyricEditorCallbacks));
}

function syncKeys(): string[] {
	// SAFETY: the options are only captured by the commands, never called while
	// building the extension, which is all this reads.
	const state = EditorState.create({ extensions: lyricSync({} as Parameters<typeof lyricSync>[0]) });
	return keysOf(state.facet(keymap).flat());
}

/**
 * The window transport binds by physical key, so ask its matchers about every
 * plausible keystroke on both platforms and keep the ones they answer.
 */
function transportKeys(platforms: readonly string[] = ['MacIntel', 'Win32']): string[] {
	const letters = [...'abcdefghijklmnopqrstuvwxyz'].map((letter) => ({
		code: `Key${letter.toUpperCase()}`,
		key: letter,
		name: letter
	}));
	const named = [
		...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
		'Escape',
		'Enter',
		'Backspace',
		'Tab',
		'ArrowUp',
		'ArrowDown',
		'ArrowLeft',
		'ArrowRight',
		'MediaPlayPause',
		'MediaTrackPrevious',
		'MediaTrackNext'
	].map((code) => ({ code, key: code, name: code }));
	const candidates = [...letters, ...named, { code: 'Space', key: ' ', name: 'Space' }];
	const found: string[] = [];
	for (const candidate of candidates) {
		for (let mask = 0; mask < 16; mask += 1) {
			const held = { ctrlKey: !!(mask & 1), altKey: !!(mask & 2), shiftKey: !!(mask & 4), metaKey: !!(mask & 8) };
			const event: TransportKeyEvent = {
				...held,
				code: candidate.code,
				key: candidate.key,
				target: null,
				getModifierState: () => false
			};
			const answered =
				matchEscapeAction(event) !== undefined ||
				matchSyncChord(event) ||
				platforms.some((platform) => matchTransportAction(event, platform) !== undefined);
			if (!answered) continue;
			const modifiers = [
				held.ctrlKey && 'Ctrl',
				held.altKey && 'Alt',
				held.shiftKey && 'Shift',
				held.metaKey && 'Meta'
			].filter(Boolean);
			found.push([...modifiers, candidate.name].join('-'));
		}
	}
	return found;
}

/**
 * The workbench's own window chords (the return to the lyrics, New and Open)
 * are matched by physical key too, so they are asked the same way.
 */
function workbenchKeys(): string[] {
	const candidates = [
		...[...'abcdefghijklmnopqrstuvwxyz'].map((letter) => ({
			code: `Key${letter.toUpperCase()}`,
			key: letter,
			name: letter
		})),
		...Array.from({ length: 12 }, (_, index) => `F${index + 1}`).map((code) => ({
			code,
			key: code,
			name: code
		}))
	];
	const found: string[] = [];
	for (const candidate of candidates) {
		for (let mask = 0; mask < 16; mask += 1) {
			const held = {
				ctrlKey: !!(mask & 1),
				altKey: !!(mask & 2),
				shiftKey: !!(mask & 4),
				metaKey: !!(mask & 8)
			};
			const event = { ...held, code: candidate.code, key: candidate.key };
			if (!isLyricsReturnKey(event) && matchDraftKey(event) === undefined) continue;
			const modifiers = [
				held.ctrlKey && 'Ctrl',
				held.altKey && 'Alt',
				held.shiftKey && 'Shift',
				held.metaKey && 'Meta'
			].filter(Boolean);
			found.push([...modifiers, candidate.name].join('-'));
		}
	}
	// The slash is asked without Shift, which some keyboards need to type it.
	for (const [platform, held] of [
		['MacIntel', { metaKey: true, ctrlKey: false }],
		['Win32', { metaKey: false, ctrlKey: true }]
	] as const)
		if (isShortcutsKey({ ...held, altKey: false, shiftKey: false, key: '/' }, platform)) found.push('Mod-/');
	return found;
}

describe('the shortcuts page', () => {
	// The bare-space check asks whether the press landed on an element, and the
	// server project has no DOM to supply the class it asks with.
	beforeAll(() => {
		if (typeof Element === 'undefined') vi.stubGlobal('Element', class {});
	});
	afterAll(() => vi.unstubAllGlobals());

	test.each([
		['the editor keymap', editorKeys],
		['the sync keymap', syncKeys],
		['the window transport', transportKeys],
		['the workbench chords', workbenchKeys]
	])('names every key %s binds', (_, collect) => {
		const bound = collect();
		expect(bound.length).toBeGreaterThan(0);
		const missing = bound.filter((key) => !documented.has(normalize(key)));
		expect(missing).toEqual([]);
	});

	// Off the Mac `Mod` is Ctrl, so a clash with a `Ctrl-Alt` chord never shows
	// on a Mac. The find keys and go to line come first and would win. Plain
	// Escape is shared on purpose: it closes whichever surface is open.
	test.each(['Ctrl', 'Meta'])('gives no editor key a second meaning with Mod as %s', (mod) => {
		const expand = (key: string) => normalize(key.replace('Mod', mod));
		const taken = new Set(
			searchKeymap
				// `create-editor.ts` drops this one for `Edit this section only`.
				.filter((binding) => binding.key !== 'Mod-Shift-l')
				.flatMap(({ key, shift }) => (key ? [key, ...(shift ? [`Shift-${key}`] : [])] : []))
				.concat(transportKeys(), workbenchKeys())
				.map(expand)
		);
		const chords = editorKeys().filter((key) => key !== 'Escape');
		expect(chords.filter((key) => taken.has(expand(key)))).toEqual([]);
	});

	test('reads the workbench chords through their matchers', () => {
		expect(workbenchKeys().map(normalize).sort()).toEqual(
			['F6', 'Ctrl-Alt-e', 'Ctrl-Alt-n', 'Ctrl-Alt-o', 'Mod-/', 'Mod-/'].map(normalize).sort()
		);
	});

	test('reads the transport through its matchers', () => {
		const keys = transportKeys().map(normalize);
		for (const expected of [
			'Ctrl-Alt-j',
			'Ctrl-k',
			'Alt-l',
			'F8',
			'Shift-Escape',
			'Space',
			'Ctrl-Alt-s'
		]) {
			expect(keys).toContain(normalize(expected));
		}
	});
});

describe('the list in the workbench', () => {
	beforeAll(() => {
		if (typeof Element === 'undefined') vi.stubGlobal('Element', class {});
	});
	afterAll(() => vi.unstubAllGlobals());

	const systems: [ShortcutSystem, string][] = [
		['mac', 'MacIntel'],
		['windows', 'Win32'],
		['linux', 'Linux x86_64']
	];
	const listed = (system: ShortcutSystem) =>
		new Set(
			shortcutsFor(system).flatMap((section) =>
				section.shortcuts.flatMap((shortcut) => shortcut.combos.map(normalize))
			)
		);

	// `one letter with one modifier` is the only transport shape a system owns.
	test.each(systems)('gives %s the playback keys it answers and no others', (system, platform) => {
		const answered = new Set(transportKeys([platform]).map(normalize));
		const own = listed(system);
		expect([...answered].filter((key) => !own.has(key))).toEqual([]);
		const foreign = ['Ctrl-j', 'Ctrl-k', 'Ctrl-l', 'Alt-j', 'Alt-k', 'Alt-l']
			.map(normalize)
			.filter((key) => !answered.has(key));
		expect(foreign).toHaveLength(3);
		expect(foreign.filter((key) => own.has(key))).toEqual([]);
	});

	// CodeMirror's own rule for which of a binding's keys a system reads.
	test.each(systems)('gives %s the redo keys the editor binds there', (system) => {
		const bound = historyKeymap
			.filter((binding) => binding.run === redo)
			.map((binding) => binding[system === 'windows' ? 'win' : system] ?? binding.key)
			.filter((key): key is string => key !== undefined)
			.map((key) => normalize(key.replace('Ctrl', 'Mod')));
		const rows = shortcutsFor(system).flatMap((section) => section.shortcuts);
		expect(
			rows
				.filter((row) => row.action === 'Redo')
				.flatMap((row) => row.combos.map(normalize))
				.sort()
		).toEqual([...new Set(bound)].sort());
	});

	// Option with a letter types a character on a Mac, so CodeMirror never reads
	// it as a chord there.
	test('gives a Mac no editor key that is Alt and a letter', () => {
		const altLetters = editorKeys().filter((key) => /^Alt-[a-z]$/u.test(key));
		expect(altLetters).toContain('Alt-u');
		expect(altLetters.filter((key) => listed('mac').has(normalize(key)))).toEqual([]);
		expect(altLetters.filter((key) => !listed('windows').has(normalize(key)))).toEqual([]);
	});

	test('drops nothing: every shortcut is on some system', () => {
		const everywhere = new Set(systems.flatMap(([system]) => [...listed(system)]));
		expect([...documented].filter((key) => !everywhere.has(key))).toEqual([]);
	});

	test('puts every key for one action under one condition on one row', () => {
		const playback = shortcutsFor('mac').find((section) => section.id === 'playback')!;
		expect(
			playback.shortcuts.find((row) => row.action === 'Play or pause' && !row.context)?.combos
		).toEqual(['Escape', 'F8', 'Ctrl-Alt-k', 'MediaPlayPause', 'Ctrl-k']);
	});

	test('names its sections as the page does', () => {
		expect(docsPages.find((page) => page.slug === 'shortcuts')?.sections).toEqual(shortcutSections);
	});

	test.each([
		['MacIntel', 'mac'],
		['iPad', 'mac'],
		['Win32', 'windows'],
		['Linux x86_64', 'linux'],
		['', 'linux']
	])('reads the platform %s as %s', (platform, system) => {
		expect(currentSystem(platform)).toBe(system);
	});

	test('says which systems a key is for', () => {
		const redoKey = (shortcuts.editing as readonly Shortcut[]).find((row) =>
			row.combos.includes('Mod-y')
		)!;
		expect(systemsLabel(redoKey)).toBe('Windows and Linux only');
		expect(systemsLabel({ combos: ['F6'], action: 'Return' })).toBeUndefined();
	});
});

describe('the key for the list', () => {
	const press = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: '/' };
	test('is Mod with a typed slash, whichever key types it, and nothing wider', () => {
		expect(isShortcutsKey({ ...press, metaKey: true }, 'MacIntel')).toBe(true);
		expect(isShortcutsKey({ ...press, ctrlKey: true }, 'Win32')).toBe(true);
		expect(isShortcutsKey({ ...press, ctrlKey: true }, 'MacIntel')).toBe(false);
		expect(isShortcutsKey({ ...press, metaKey: true }, 'Win32')).toBe(false);
		expect(isShortcutsKey({ ...press, ctrlKey: true, altKey: true }, 'Win32')).toBe(false);
		// The minus of a Nordic keyboard sits where a US one has the slash.
		expect(isShortcutsKey({ ...press, ctrlKey: true, key: '-' }, 'Win32')).toBe(false);
		expect(isShortcutsKey(press, 'Win32')).toBe(false);
	});

	// Real presses on a Norwegian layout: Command drops Shift from the character
	// in Chromium and WebKit on a Mac, and Control leaves it alone elsewhere.
	test('answers where the slash is Shift and 7', () => {
		const shifted = { ...press, shiftKey: true };
		expect(isShortcutsKey({ ...shifted, metaKey: true, key: '7' }, 'MacIntel')).toBe(true);
		expect(isShortcutsKey({ ...shifted, ctrlKey: true }, 'Win32')).toBe(true);
		expect(isShortcutsKey({ ...shifted, ctrlKey: true }, 'Linux x86_64')).toBe(true);
		// Command and 7 alone picks a browser tab.
		expect(isShortcutsKey({ ...press, metaKey: true, key: '7' }, 'MacIntel')).toBe(false);
		expect(isShortcutsKey({ ...shifted, ctrlKey: true, key: '7' }, 'Win32')).toBe(false);
	});
});
