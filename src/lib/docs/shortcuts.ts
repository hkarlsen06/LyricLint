// Rules: docs/subsystems/docs.md and docs/subsystems/shell.md
/** The systems the workbench binds different keys on. */
export type ShortcutSystem = 'mac' | 'windows' | 'linux';

/**
 * Every key the workbench binds, as the shortcuts page and the workbench's own
 * list print it: one list per section, keyed by the page section's catalog id. Combos are CodeMirror-style
 * (`Mod` is Command on a Mac and Ctrl elsewhere). `shortcuts.test.ts` fails when
 * the editor keymap, the sync keymap, the window transport, or one of the
 * workbench's own window chords binds a key this list does not name.
 */
export interface Shortcut {
	combos: readonly string[];
	action: string;
	/** Where or when the key answers. */
	context?: string;
	/** The only systems that bind it. Absent means all of them. */
	systems?: readonly ShortcutSystem[];
}

export type ShortcutSection = 'workbench' | 'editing' | 'findings' | 'playback' | 'sync';

export const shortcuts = {
	workbench: [
		{
			combos: ['F6', 'Ctrl-Alt-e'],
			action: 'Return to the lyrics, at the caret',
			context: 'Focus anywhere outside the lyrics'
		},
		{ combos: ['Mod-/'], action: 'Show or close this list of shortcuts' },
		{ combos: ['Ctrl-Alt-n'], action: "Start a new 'scribe" },
		{
			combos: ['Ctrl-Alt-o'],
			action: "Open the saved 'scribes, with the keyboard in the list"
		}
	],
	editing: [
		{ combos: ['Mod-Shift-h'], action: "Choose a section header for the caret's section" },
		{ combos: ['Ctrl-Alt-u'], action: 'Write [?] over the selection, or at the caret' },
		{
			combos: ['Alt-u'],
			action: 'Write [?] over the selection, or at the caret',
			systems: ['windows', 'linux']
		},
		{ combos: ['Ctrl-Alt-b'], action: 'Select the next [?]' },
		{ combos: ['Ctrl-Alt-Shift-b'], action: 'Select the previous [?]' },
		{
			combos: ['Ctrl-Alt-w'],
			action: "Open clues for the [?] on the caret's line",
			context: 'English lyrics'
		},
		{
			combos: ['Ctrl-Alt-p'],
			action: "Assign performers to the selected lines, or to the caret's section",
			context: 'Inside one section that has a header'
		},
		{
			combos: ['Alt-p'],
			action: "Assign performers to the selected lines, or to the caret's section",
			context: 'Inside one section that has a header',
			systems: ['windows', 'linux']
		},
		{
			combos: ['Mod-Shift-l'],
			action: 'Turn Edit this section only on or off',
			context: 'Caret or selection in a linked section'
		},
		{
			combos: ['Escape'],
			action: 'Turn Edit this section only off',
			context: 'No audio attached (with audio, Escape plays and pauses)'
		},
		{
			combos: ['Ctrl-Alt-h'],
			action: 'Keep the last linked edit in this section only',
			context: 'After an edit that also changed other linked sections'
		},
		{ combos: ['Mod-f'], action: 'Open find and replace', context: 'Anywhere in the workbench' },
		{ combos: ['Mod-g', 'F3'], action: 'Next match' },
		{ combos: ['Mod-Shift-g', 'Shift-F3'], action: 'Previous match' },
		{ combos: ['Mod-z'], action: 'Undo' },
		{ combos: ['Mod-Shift-z'], action: 'Redo', systems: ['mac', 'linux'] },
		{ combos: ['Mod-y'], action: 'Redo', systems: ['windows', 'linux'] }
	],
	findings: [
		{
			combos: ['Mod-.'],
			action: 'Open the nearest finding with a fix; press again to apply the fix',
			context: 'Anywhere in the workbench'
		},
		{ combos: ['F2', 'Mod-Shift-.', 'Ctrl-Alt-.'], action: 'Next finding' },
		{ combos: ['Shift-F2', 'Ctrl-Alt-,'], action: 'Previous finding' },
		{
			combos: ['Alt-Shift-ArrowDown'],
			action: 'Next decision in the Review list',
			context: 'Focus outside the lyrics and text fields'
		},
		{
			combos: ['Alt-Shift-ArrowUp'],
			action: 'Previous decision in the Review list',
			context: 'Focus outside the lyrics and text fields'
		},
		{ combos: ['Escape'], action: "Close a finding's popover in the lyrics" }
	],
	playback: [
		{ combos: ['Escape', 'F8', 'Ctrl-Alt-k', 'MediaPlayPause'], action: 'Play or pause' },
		{
			combos: ['Shift-Escape', 'F7', 'Ctrl-Alt-j', 'MediaTrackPrevious'],
			action: 'Back to the previous timed line, or 2 seconds'
		},
		{
			combos: ['Alt-Escape', 'F9', 'Ctrl-Alt-l', 'MediaTrackNext'],
			action: 'Forward to the next timed line, or 2 seconds'
		},
		{
			combos: ['Space'],
			action: 'Play or pause',
			context: 'Focus outside the lyrics, text fields, and buttons'
		},
		{ combos: ['Ctrl-k'], action: 'Play or pause', systems: ['mac'] },
		{
			combos: ['Ctrl-j'],
			action: 'Back to the previous timed line, or 2 seconds',
			systems: ['mac']
		},
		{
			combos: ['Ctrl-l'],
			action: 'Forward to the next timed line, or 2 seconds',
			systems: ['mac']
		},
		{ combos: ['Alt-k'], action: 'Play or pause', systems: ['windows', 'linux'] },
		{
			combos: ['Alt-j'],
			action: 'Back to the previous timed line, or 2 seconds',
			systems: ['windows', 'linux']
		},
		{
			combos: ['Alt-l'],
			action: 'Forward to the next timed line, or 2 seconds',
			systems: ['windows', 'linux']
		},
		{
			combos: ['Escape'],
			action: "Load the 'scribe's remembered streaming song",
			context: 'The player shows Load audio'
		},
		{
			combos: ['Ctrl-Alt-Enter'],
			action: "Play from the caret's line, its [?], or the nearest timed line above it"
		}
	],
	sync: [
		{
			combos: ['Ctrl-Alt-s'],
			action: 'Start syncing, or stop the run',
			context: 'Audio attached; from anywhere in the workbench'
		},
		{ combos: ['Ctrl-Alt-m'], action: "Time the caret's line at the current playback position" },
		{
			combos: ['Space', 'Enter'],
			action: 'Time the line that is starting now',
			context: 'While syncing; Space also works outside the lyrics'
		},
		{
			combos: ['Backspace', 'ArrowUp'],
			action: 'Take back the last tap and back the audio up to the line before',
			context: 'While syncing'
		},
		{
			combos: ['Escape'],
			action: 'Pause or resume without leaving the run',
			context: 'While syncing'
		}
	]
} satisfies Record<ShortcutSection, readonly Shortcut[]>;

/** The sections in reading order, under the shortcuts page's own headings. */
export const shortcutSections = [
	{ id: 'workbench', title: 'Around the workbench' },
	{ id: 'editing', title: 'Editing' },
	{ id: 'findings', title: 'Findings' },
	{ id: 'playback', title: 'Playback' },
	{ id: 'sync', title: 'Timing and sync' }
] as const satisfies readonly { id: ShortcutSection; title: string }[];

const systemNames = { mac: 'Mac', windows: 'Windows', linux: 'Linux' } satisfies Record<
	ShortcutSystem,
	string
>;

/** `Windows and Linux only`, for a reader who may be on any of them. */
export function systemsLabel(shortcut: Shortcut): string | undefined {
	return shortcut.systems && `${shortcut.systems.map((id) => systemNames[id]).join(' and ')} only`;
}

export function currentSystem(platform = globalThis.navigator?.platform ?? ''): ShortcutSystem {
	if (/Mac|iPhone|iPad|iPod/iu.test(platform)) return 'mac';
	return /^Win/iu.test(platform) ? 'windows' : 'linux';
}

/**
 * The keys one system answers to. What another system calls the same action
 * under the same condition is one row here, with every key that does it.
 */
export function shortcutsFor(
	system: ShortcutSystem
): { id: ShortcutSection; title: string; shortcuts: Shortcut[] }[] {
	return shortcutSections.map(({ id, title }) => {
		const rows = new Map<string, Shortcut>();
		const bound: readonly Shortcut[] = shortcuts[id];
		for (const { combos, action, context, systems } of bound) {
			if (systems && !systems.includes(system)) continue;
			const key = JSON.stringify([action, context]);
			const row = rows.get(key);
			rows.set(key, {
				combos: [...(row?.combos ?? []), ...combos],
				action,
				...(context !== undefined && { context })
			});
		}
		return { id, title, shortcuts: [...rows.values()] };
	});
}
