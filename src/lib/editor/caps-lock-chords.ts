import type { KeyBinding } from '@codemirror/view';

/**
 * The Ctrl-Alt letters, for presses where Caps Lock or Shift changes the letter
 * the browser reports. Windows is the platform that needs it: CodeMirror takes
 * Ctrl with Alt for AltGr there and never looks past the letter to the key, so
 * `U` was not `Ctrl-Alt-u`. Everywhere, Shift under Caps Lock reports a small
 * letter, and `Ctrl-Alt-Shift-b` answered as `Ctrl-Alt-b`.
 *
 * It goes before the bindings it reads, or the unshifted chord answers first.
 */
export function capsLockChords(bindings: readonly KeyBinding[]): KeyBinding {
	const mod = /Mac|iPhone|iPad|iPod/u.test(navigator.platform) ? 'Meta' : 'Ctrl';
	return {
		any: (view, event) => {
			if (!event.ctrlKey || !event.altKey || event.metaKey) return false;
			// A letter AltGr types is a lyric, not a chord.
			if (event.getModifierState('AltGraph') || !/^[a-z]$/iu.test(event.key)) return false;
			const chord = `Ctrl-Alt-${event.shiftKey ? 'Shift-' : ''}${event.key.toLowerCase()}`;
			const binding = bindings.find(({ key }) => key?.replace('Mod', mod) === chord);
			return binding?.run?.(view) ?? false;
		}
	};
}
