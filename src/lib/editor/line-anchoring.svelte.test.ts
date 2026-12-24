import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { isLyricLine, parseDocument } from '#lib/core/parser.js';
import type { EditorHandle, PerformerRecord } from '#lib/core/types.js';
import { hideControlHint } from '#lib/ui/state/control-tooltip.svelte.js';
import ControlTooltip from '#lib/ui/primitives/ControlTooltip.svelte';
import { assignVoiceGroup } from '#lib/performers/transform.js';
import type { EditorDisplayContext, LyricEditorCallbacks } from './contracts.js';
import { derivedHeardSeconds, washRestDelayMs } from './extensions/line-anchors.js';
import { tapOffsetSeconds } from './extensions/lyric-sync.js';
import EditorPane from './EditorPane.svelte';

// A Mac undoes with Command and prints its own symbols for a chord.
const mac = /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
const UNDO = mac ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}';
const REDO = mac ? '{Meta>}{Shift>}z{/Shift}{/Meta}' : '{Control>}y{/Control}';
const PLAY_CAPTION = mac ? '⌃⌥⏎' : 'Ctrl+Alt+Enter';
const ANCHOR_CAPTION = mac ? '⌃⌥M' : 'Ctrl+Alt+M';

afterEach(() => {
	vi.useRealTimers();
});

function context(): EditorDisplayContext {
	return {
		language: 'en',
		performers: [],
		ruleSetVersion: 'anchor-test',
		diagnostics: { revision: 0, items: [] }
	};
}

/** What the strip is told about a linked fill. */
interface FillReport {
	section: string;
	from: string;
	lines: number;
	syncing: boolean;
}

async function mount(options: {
	text: string;
	selection?: { anchor: number; head: number };
	/** What the shell's audio would answer, or undefined for "nothing attached". */
	mediaTime?: () => number | undefined;
	/** The transport's playback rate, 1 unless a test says otherwise. */
	mediaRate?: () => number;
	/** Whether the tape is running, true unless a test pauses it. */
	mediaPlaying?: () => boolean;
	/** Mirror the shell: focus the editor when a run starts, as `Workspace` does. */
	focusEditorOnSync?: boolean;
}): Promise<{
	handle: EditorHandle;
	seek: ReturnType<typeof vi.fn>;
	syncChanges: { active: boolean; startAt?: number; scoped?: boolean }[];
	announcements: string[];
	/** What the shell would have drawn as a toast. */
	notices: string[];
	/** Every report of the question a run stopped early leaves, newest last. */
	retimes: ({ changed: number } | undefined)[];
	/** Every report of a linked fill's notice, newest last. */
	fills: (FillReport | undefined)[];
	anchorsChanged: ReturnType<typeof vi.fn>;
	/** The caret in the last snapshot the shell was handed, which is the one it holds. */
	reportedCaret: () => number | undefined;
}> {
	let handle: EditorHandle | undefined;
	const seek = vi.fn();
	const anchorsChanged = vi.fn();
	const syncChanges: { active: boolean; startAt?: number; scoped?: boolean }[] = [];
	const announcements: string[] = [];
	const notices: string[] = [];
	const retimes: ({ changed: number } | undefined)[] = [];
	const fills: (FillReport | undefined)[] = [];
	let reported: number | undefined;
	const callbacks: LyricEditorCallbacks = {
		onSnapshot: (snapshot) => {
			reported = snapshot.selection.head;
		},
		onAssignRequest: vi.fn(),
		onSectionHeaderRequest: vi.fn(),
		onDiagnosticActivate: vi.fn(),
		onAnnouncement: (message: string) => void announcements.push(message),
		onRequestMediaTime: options.mediaTime ?? (() => undefined),
		// The tap's own hook, derived from the same time so the two cannot
		// disagree about whether audio is attached.
		onRequestMediaPlayback: () => {
			const time = options.mediaTime?.();
			if (time === undefined) return undefined;
			return {
				time,
				rate: options.mediaRate?.() ?? 1,
				playing: options.mediaPlaying?.() ?? true
			};
		},
		onSeekMedia: seek,
		onLyricSyncChange: (active: boolean, startAt?: number, scoped?: boolean) => {
			syncChanges.push({ active, startAt, scoped });
			// Deferred a frame exactly as the shell defers it, so this drives the
			// call with the timing it really has.
			if (active && options.focusEditorOnSync) {
				requestAnimationFrame(() => handle?.focus());
			}
		},
		onLyricSyncRetimeChange: (retime) => void retimes.push(retime),
		onLyricSyncFillChange: (fill) => void fills.push(fill),
		onLyricSyncNotice: (message: string) => void notices.push(message),
		onLineAnchorsChanged: anchorsChanged
	};

	await render(EditorPane, {
		props: {
			initialText: options.text,
			initialSelection: options.selection,
			context: context(),
			callbacks,
			onready: (ready: EditorHandle) => {
				handle = ready;
			}
		}
	});
	await expect.element(page.getByRole('textbox', { name: 'Lyrics editor' })).toBeVisible();
	await vi.waitFor(() => expect(handle).toBeDefined());
	if (!handle) throw new Error('CodeMirror did not publish its editor handle.');
	// Gutter hit testing uses measured line heights, settled on CodeMirror's next frame.
	await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
	return {
		handle,
		seek,
		syncChanges,
		announcements,
		notices,
		retimes,
		fills,
		anchorsChanged,
		reportedCaret: () => reported
	};
}

/**
 * The timestamp column only draws once the shell has said where the audio is:
 * `setMediaPlayhead(undefined)` is also how "nothing is attached" is stated, so
 * the push is what brings the column into existence.
 */
async function withColumn(handle: EditorHandle, time = 0): Promise<void> {
	handle.setMediaPlayhead?.(time);
	await vi.waitFor(() => {
		if (!document.querySelector('.ll-time-cell')) throw new Error('no timestamp column yet');
	});
}

/**
 * The drawn line numbers. `lineNumbers` keeps a hidden spacer element in the
 * same gutter to reserve its width, so a bare `querySelectorAll` counts one more
 * row than the document has.
 */
function lineNumberElements(): HTMLElement[] {
	return [...document.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')].filter(
		(element) => element.style.visibility !== 'hidden'
	);
}

/**
 * The cell beside a line, counted among the lines that *have* one. Structure
 * (blanks and section headers) is drawn no cell at all, so the cells and the
 * document's lines are not the same list and cannot share an index.
 */
function cellFor(lineText: string): HTMLElement {
	const cells = [...document.querySelectorAll<HTMLElement>('.ll-time-cell')];
	const timeable = [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')]
		.map((line) => line.textContent ?? '')
		.filter((text) => isLyricLine(text));
	const cell = cells[timeable.indexOf(lineText)];
	if (!cell) throw new Error(`no timestamp cell beside “${lineText}”`);
	return cell;
}

const lyric = ['[Verse 1]', 'first line', 'second line'].join('\n');

/** A two-name roster for the performer-assignment regression below. */
const anchorRoster: PerformerRecord[] = ['A', 'B'].map((displayName, order) => ({
	id: `performer-${order + 1}`,
	displayName,
	normalizedKey: displayName.toLowerCase(),
	aliases: [],
	colorId: `performer-${order + 1}` as PerformerRecord['colorId'],
	order
}));

/** A press on one of a cell's controls, which the gutter reads on `mousedown`. */
function press(cell: HTMLElement, selector: string): void {
	const control = cell.querySelector<HTMLElement>(selector);
	if (!control) throw new Error(`no “${selector}” in this cell`);
	control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
}

describe('line anchoring while transcribing', () => {
	/*
	 * Typing used to stamp the line being typed with wherever the playhead was.
	 * It was the feature and it was also the thing most able to ruin the data it
	 * collected: what it recorded was the moment you *started typing* a line, which
	 * is after you heard it and after however long you spent working out the words,
	 * a lag with no fixed size and nothing on screen disclosing it. Typing a verse
	 * at one pause put every line of it on one second, and typing along with the
	 * tape put every line late by a different amount.
	 *
	 * Sync mode is the accurate answer to the same job, so this one went. Every
	 * anchor is deliberate now, and typing writes none.
	 */
	it('anchors nothing for typing, whatever the audio is doing', async () => {
		const { handle } = await mount({
			text: lyric,
			selection: { anchor: lyric.length, head: lyric.length },
			mediaTime: () => 42
		});

		handle.focus();
		await userEvent.keyboard('!');

		expect(handle.getSnapshot().text).toBe(`${lyric}!`);
		expect(handle.getLineAnchors?.()).toEqual([]);
	});

	it('leaves an existing anchor alone through an edit to its line', async () => {
		const { handle } = await mount({
			text: lyric,
			selection: { anchor: lyric.length, head: lyric.length },
			mediaTime: () => 300
		});
		handle.setLineAnchors?.([{ line: 3, time: 42 }]);

		handle.focus();
		await userEvent.keyboard('!');

		expect(handle.getLineAnchors?.()).toEqual([{ line: 3, time: 42 }]);
	});

	it('anchors the caret line deliberately with Ctrl+Alt+M', async () => {
		const { handle } = await mount({
			text: lyric,
			selection: { anchor: lyric.length, head: lyric.length },
			mediaTime: () => 300
		});

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}m{/Alt}{/Control}');

		expect(handle.getLineAnchors?.()).toEqual([{ line: 3, time: 300 }]);
	});

	it('corrects a line already anchored with Ctrl+Alt+M', async () => {
		const { handle } = await mount({
			text: lyric,
			selection: { anchor: lyric.length, head: lyric.length },
			mediaTime: () => 300
		});
		handle.setLineAnchors?.([{ line: 3, time: 42 }]);

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}m{/Alt}{/Control}');

		expect(handle.getLineAnchors?.()).toEqual([{ line: 3, time: 300 }]);
	});

	/*
	 * Wrapping a lyric in performer tags replaces `Gamma` with `<i>Gamma</i>`:
	 * no shared first or last character, so even the narrowed edit covers the
	 * line's whole span, and a wrapper closed several lines down covers every
	 * line between as one change. Both read as the line being erased, so
	 * assigning performers to a selection silently cleared its timestamps. The
	 * change adds no line break, so the lines survived, and their times must.
	 */
	it('keeps the timestamps of lines a performer assignment wraps', async () => {
		const song = ['[Verse 1]', 'first line', 'second line', 'third line'].join('\n');
		const { handle } = await mount({ text: song });
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 },
			{ line: 4, time: 30 }
		]);

		const snapshot = handle.getSnapshot();
		const from = song.indexOf('first line');
		const result = assignVoiceGroup({
			revision: snapshot.revision,
			text: snapshot.text,
			document: parseDocument(snapshot.text),
			selection: { anchor: from, head: from + 'first line'.length },
			performerIds: [anchorRoster[0]!.id],
			sectionPerformerIds: [anchorRoster[1]!.id],
			roster: anchorRoster
		});
		expect(result.status).toBe('applied');
		if (result.status !== 'applied') throw new Error(result.reason);
		handle.dispatchAtomic(result.edit);

		expect(handle.getSnapshot().text).toBe(
			['[Verse 1: A & <i>B</i>]', 'first line', '<i>second line', 'third line</i>'].join('\n')
		);
		expect(handle.getLineAnchors?.()).toEqual([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 },
			{ line: 4, time: 30 }
		]);
	});

	it('still drops the timestamp of a line that is deleted', async () => {
		const { handle } = await mount({ text: lyric });
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);

		const from = lyric.indexOf('first line');
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from, to: lyric.indexOf('second line'), insert: '' }]
		});

		expect(handle.getLineAnchors?.()).toEqual([{ line: 2, time: 20 }]);
	});

	it('plays from the caret line with Ctrl+Alt+Enter', async () => {
		const { handle, seek } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.([{ line: 3, time: 96 }]);
		handle.setSelection({ anchor: lyric.length, head: lyric.length });

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}{Enter}{/Alt}{/Control}');

		expect(seek).toHaveBeenCalledWith(96);
	});

	it('says so rather than seeking when the caret line has no anchor', async () => {
		const { handle, seek } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.([{ line: 3, time: 96 }]);
		handle.setSelection({ anchor: 0, head: 0 });

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}{Enter}{/Alt}{/Control}');

		expect(seek).not.toHaveBeenCalled();
	});
});

describe('the timestamp column arriving', () => {
	// Attaching audio narrows the text without redrawing it, and a short song
	// fills the sheet either way, so nothing else tells CodeMirror a line now
	// wraps. The numbers and times below it sat a row high until the next click.
	it('keeps every line number beside its line when a line starts or stops wrapping', async () => {
		const { handle } = await mount({
			text: 'the first line runs longest\nsecond line\nthird line'
		});
		const lines = () => [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')];
		const content = document.querySelector<HTMLElement>('.cm-content')!;
		// As the workspace sheet does, so a wrap leaves the content's height alone.
		content.style.minHeight = '400px';
		const row = lines()[1]!.getBoundingClientRect().height;
		const first = () => lines()[0]!.getBoundingClientRect().height;
		const beside = () => {
			const offsets = lineNumberElements().map((number, index) =>
				Math.abs(number.getBoundingClientRect().top - lines()[index]!.getBoundingClientRect().top)
			);
			expect(offsets).toHaveLength(3);
			expect(Math.max(...offsets)).toBeLessThan(row / 2);
		};
		// The narrowest editor that still holds the first line on one row, so the
		// column is what wraps it.
		const editor = content.closest<HTMLElement>('.cm-editor')!;
		// CodeMirror drops a resize that comes within 75ms of its last update.
		await new Promise((resolve) => setTimeout(resolve, 150));
		let width = Math.round(editor.getBoundingClientRect().width);
		while (first() < row * 1.5) editor.style.width = `${(width -= 4)}px`;
		editor.style.width = `${width + 4}px`;
		await vi.waitFor(beside);
		// Outlast that resize, so it cannot stand in for the column's own measure.
		await new Promise((resolve) => setTimeout(resolve, 150));

		await withColumn(handle);
		await vi.waitFor(() => expect(first()).toBeGreaterThan(row * 1.5));
		await vi.waitFor(beside);

		handle.setMediaPlayhead?.(undefined);
		await vi.waitFor(() => expect(first()).toBeCloseTo(row, 0));
		await vi.waitFor(beside);
	});
});

describe('going back to a [?]', () => {
	const gaps = 'First line\nSeven silver [?] at noon\nLast [?]';
	const first = gaps.indexOf('[?]');
	const second = gaps.lastIndexOf('[?]');
	const next = '{Control>}{Alt>}b{/Alt}{/Control}';
	const previous = '{Control>}{Alt>}{Shift>}B{/Shift}{/Alt}{/Control}';

	it('selects each gap in turn, wrapping, and types over it', async () => {
		const { handle, seek, announcements } = await mount({ text: gaps, mediaTime: () => 0 });
		handle.focus();

		await userEvent.keyboard(next);
		expect(handle.getSnapshot().selection).toEqual({ anchor: first, head: first + 3 });
		expect(announcements.at(-1)).toBe('Unclear lyric 1 of 2, line 2.');
		await userEvent.keyboard(next);
		expect(handle.getSnapshot().selection.anchor).toBe(second);
		await userEvent.keyboard(next);
		expect(handle.getSnapshot().selection.anchor).toBe(first);
		await userEvent.keyboard(previous);
		expect(handle.getSnapshot().selection.anchor).toBe(second);
		// Moving through the gaps is moving the caret, so the song is left alone.
		expect(seek).not.toHaveBeenCalled();

		await userEvent.keyboard('sparrows');
		expect(handle.getSnapshot().text).toContain('Last sparrows');
	});

	// Windows reports the shifted letter, and there CodeMirror will not look past
	// it to the key while Ctrl and Alt are held, because the two together are AltGr.
	it('goes back on Windows, and leaves what AltGr types alone', async () => {
		const { handle } = await mount({ text: gaps });
		handle.focus();
		const content = document.querySelector<HTMLElement>('.cm-content')!;
		const press = (init: KeyboardEventInit) =>
			content.dispatchEvent(
				new KeyboardEvent('keydown', {
					ctrlKey: true,
					altKey: true,
					shiftKey: true,
					bubbles: true,
					cancelable: true,
					...init
				})
			);

		expect(press({ key: 'B' })).toBe(false);
		expect(handle.getSnapshot().selection).toEqual({ anchor: second, head: second + 3 });
		expect(press({ key: 'B', modifierAltGraph: true })).toBe(true);
		expect(press({ key: '{', shiftKey: false })).toBe(true);
		expect(handle.getSnapshot().selection.anchor).toBe(second);
	});

	it('plays the gap from before the moment it was written at', async () => {
		const { handle, seek } = await mount({ text: gaps, mediaTime: () => 0 });
		handle.setUnclearMarks?.([{ from: first, time: 40 }]);
		handle.focus();
		await userEvent.keyboard(next);
		await userEvent.keyboard('{Control>}{Alt>}{Enter}{/Alt}{/Control}');
		expect(seek).toHaveBeenCalledWith(34);
	});

	it('says so when no gap is left', async () => {
		const { handle, announcements } = await mount({ text: lyric });
		handle.focus();
		await userEvent.keyboard(next);
		expect(announcements.at(-1)).toBe('No [?] in the lyrics.');
	});

	it('keeps the moment with the marker an atomic edit writes, linked copies untouched', async () => {
		const linked = '[Chorus]\nTake the way home\n\n[Chorus]\nTake the way home';
		const { handle } = await mount({ text: linked });
		handle.linkSections?.({ headers: [0, linked.lastIndexOf('[Chorus]')] });
		const from = linked.lastIndexOf('way');
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from, to: from + 3, insert: '[?]' }],
			heardAt: 12
		});
		const { text } = handle.getSnapshot();
		expect(text.match(/\[\?\]/gu)).toHaveLength(2);
		expect(handle.getUnclearMarks?.()).toEqual([{ from: text.lastIndexOf('[?]'), time: 12 }]);
	});
});

describe('line anchoring stays out of the way', () => {
	// The rule the whole design hangs on. Clicking a line is how a caret is
	// placed, and it is the single most frequent gesture in the editor: a click
	// that also moved the audio would make the document unusable for the one
	// activity this feature exists to serve.
	it('does not seek when the text of an anchored line is clicked', async () => {
		const { handle, seek } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);

		await userEvent.click(page.getByText('second line'));

		expect(seek).not.toHaveBeenCalled();
	});

	it('does not seek when the caret is moved across anchored lines', async () => {
		const { handle, seek } = await mount({
			text: lyric,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 0
		});
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);

		handle.focus();
		await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}');

		expect(seek).not.toHaveBeenCalled();
	});

	it('seeks only from a press on a timestamp', async () => {
		const { handle, seek } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle);

		const time = cellFor('first line').querySelector<HTMLElement>('.ll-time-value');
		expect(time?.textContent).toBe('0:10');
		time?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

		expect(seek).toHaveBeenCalledWith(10);
	});

	// `Ctrl-Alt-Enter` plays the passage the caret is in: its own line where
	// that line is timed, else the nearest timed line above it. Answering only
	// for the caret's own line made the chord a refusal on most of a part-timed
	// song: the caret is usually a line or two past the last tap.
	it('plays from the nearest timed line at or above the caret', async () => {
		const caretOnUntimedLine = lyric.indexOf('second line');
		const { handle, seek, announcements } = await mount({
			text: lyric,
			selection: { anchor: caretOnUntimedLine, head: caretOnUntimedLine },
			mediaTime: () => 0
		});
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);

		handle.focus();
		await userEvent.keyboard('{Control>}{Alt>}{Enter}{/Alt}{/Control}');
		expect(seek).toHaveBeenCalledWith(10);
		expect(announcements.at(-1)).toBe('Playing from 0:10.');

		// Above every timed line there is nothing to play, and the refusal says so.
		handle.setSelection({ anchor: 0, head: 0 });
		await userEvent.keyboard('{Control>}{Alt>}{Enter}{/Alt}{/Control}');
		expect(seek).toHaveBeenCalledTimes(1);
		expect(announcements.at(-1)).toBe('No timed line at or above the caret.');
	});

	/*
	 * The column is queried through the DOM rather than by role, and that is the
	 * finding rather than a convenience: CodeMirror sets `aria-hidden="true"` on
	 * the whole `.cm-gutters` container, and `aria-hidden` cannot be undone by a
	 * descendant. Nothing in any gutter is reachable by assistive technology.
	 *
	 * So nothing in a cell carries an accessible name to be found by: the whole
	 * column is a pointer affordance, and the equivalent for everyone else is
	 * `Ctrl-Alt-Enter`, `Ctrl-Alt-M`, and sync mode, all tested here. Nothing in it
	 * is focusable either, because a focusable control inside an `aria-hidden`
	 * subtree is a real violation, and because a hundred anchored lines would
	 * otherwise be two hundred tab stops before the first word.
	 */
	it('keeps the column out of the tab sequence and claims no accessible name', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle);

		const controls = [...cellFor('first line').querySelectorAll<HTMLElement>('button')];
		expect(controls).toHaveLength(3);
		for (const control of controls) {
			expect(control.getAttribute('tabindex')).toBe('-1');
			expect(control.getAttribute('aria-label')).toBeNull();
			expect(control.closest('[aria-hidden="true"]')).not.toBeNull();
		}
	});
});

describe('the timestamp column', () => {
	// The column is how anchoring is discovered at all, so it does not wait for a
	// first anchor the way the transport waits for a first file, and an untimed
	// line draws a dash rather than nothing. A column of blank cells is an
	// invisible column: there is no mark on screen to say the rail exists or that a
	// line can be timed, so the feature reads as absent until the pointer happens
	// to cross the one cell that answers.
	it('draws a cell for every timeable line as soon as there is audio, and a dash where no time is set', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 0 });
		expect(document.querySelector('.ll-time-cell')).toBeNull();

		await withColumn(handle);

		expect(document.querySelectorAll('.ll-time-cell')).toHaveLength(2);
		const empty = cellFor('first line').querySelector<HTMLButtonElement>('.ll-time-value');
		expect(empty?.textContent).toBe('–');
		expect(empty?.disabled).toBe(true);
		expect(cellFor('first line').querySelector('.ll-time-stamp')).not.toBeNull();
	});

	/*
	 * The column is a pointer-only surface (`aria-hidden` all the way down), so
	 * the shared box is the one place its keyboard equivalents are ever named on
	 * screen: the timestamp teaches `Ctrl-Alt-Enter` and the pin teaches
	 * `Ctrl-Alt-M`, at the moment somebody is already aiming at the pointer
	 * version. The hover is delegated off the gutter rather than attached per
	 * cell, because the column rebuilds whenever the playhead crosses a line and
	 * a per-cell listener pair would be orphaned mid-hover.
	 *
	 * The keystroke is named only on the caret's own line, because that is the
	 * only line it acts on: taught on any other row, the caption promised "the
	 * keystroke that does the same thing" and delivered an action at the caret,
	 * somewhere the user was not looking, which is exactly how it was reported.
	 */
	it('names each cell control, with the keystroke on the caret’s line alone', async () => {
		hideControlHint();
		const caretOnFirstLine = lyric.indexOf('first line');
		const { handle } = await mount({
			text: lyric,
			selection: { anchor: caretOnFirstLine, head: caretOnFirstLine },
			mediaTime: () => 0
		});
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle);
		await render(ControlTooltip, { props: {} });

		const hover = (element: Element) =>
			element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		const box = () => document.querySelector('.control-tooltip');

		// The timestamp is the play control; on the caret's line the box carries
		// the keystroke that plays without aiming.
		hover(cellFor('first line').querySelector('.ll-time-value')!);
		await vi.waitFor(() => {
			expect(box()?.textContent).toContain('Play from 0:10');
		});
		expect(box()?.querySelector('kbd')?.textContent).toBe(PLAY_CAPTION);

		// A timed line's pencil opens the ± pair, which is not `Ctrl-Alt-M`'s
		// write, so it names no keystroke it does not perform, caret or no caret.
		hover(cellFor('first line').querySelector('.ll-time-stamp')!);
		await vi.waitFor(() => {
			expect(box()?.textContent).toContain('Adjust this line’s time');
		});
		expect(box()?.querySelector('kbd')).toBeNull();

		// Another line's pin still names itself, and stays quiet about a keystroke
		// that would stamp the caret's line instead of this one.
		hover(cellFor('second line').querySelector('.ll-time-stamp')!);
		await vi.waitFor(() => {
			expect(box()?.textContent).toContain('Anchor this line');
		});
		expect(box()?.querySelector('kbd')).toBeNull();

		// With the caret moved onto it, the pin is the pointer's `Ctrl-Alt-M` and
		// says so.
		const caretOnSecondLine = lyric.indexOf('second line');
		handle.setSelection({ anchor: caretOnSecondLine, head: caretOnSecondLine });
		await vi.waitFor(() => {
			hover(cellFor('second line').querySelector('.ll-time-stamp')!);
			expect(box()?.querySelector('kbd')?.textContent).toBe(ANCHOR_CAPTION);
		});

		// No native titles beside the box: two tooltips for one control is the
		// platform's and ours disagreeing in front of the user.
		expect(cellFor('first line').querySelector('[title]')).toBeNull();
		expect(cellFor('second line').querySelector('[title]')).toBeNull();
	});

	// The number is the second way to play a line, and its whole affordance was
	// a cursor change. The hover answers only where a press would (a hint on an
	// untimed number would promise a rewind the press refuses), and the
	// keystroke follows the caret's line, `timeGutterHint`'s rule.
	it('names an anchored line number as a way to play, and an untimed one not at all', async () => {
		hideControlHint();
		const caretOnFirstLine = lyric.indexOf('first line');
		const { handle } = await mount({
			text: lyric,
			selection: { anchor: caretOnFirstLine, head: caretOnFirstLine },
			mediaTime: () => 0
		});
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle);
		await render(ControlTooltip, { props: {} });

		const numbers = lineNumberElements();
		const anchored = numbers.find((element) => element.classList.contains('ll-line-seek'));
		const untimed = numbers.find((element) => !element.classList.contains('ll-line-seek'));
		expect(anchored).toBeDefined();
		expect(untimed).toBeDefined();

		anchored?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		await vi.waitFor(() => {
			expect(document.querySelector('.control-tooltip')?.textContent).toContain(
				'Play from this line'
			);
		});
		expect(document.querySelector('.control-tooltip kbd')?.textContent).toBe(PLAY_CAPTION);

		// A true leave retires the box.
		anchored?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
		await vi.waitFor(() => {
			expect(document.querySelector('.control-tooltip')).toBeNull();
		});

		// Off the caret's line the number still names itself, without a keystroke
		// that would play the caret's line instead.
		const caretOnSecondLine = lyric.indexOf('second line');
		handle.setSelection({ anchor: caretOnSecondLine, head: caretOnSecondLine });
		await vi.waitFor(() => {
			anchored?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
			const shown = document.querySelector('.control-tooltip');
			expect(shown?.textContent).toContain('Play from this line');
			expect(shown?.querySelector('kbd')).toBeNull();
		});
		anchored?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
		await vi.waitFor(() => {
			expect(document.querySelector('.control-tooltip')).toBeNull();
		});

		untimed?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		await new Promise((resolve) => setTimeout(resolve, 25));
		expect(document.querySelector('.control-tooltip')).toBeNull();
	});

	// The dash means "a value goes here and is not set yet", which is false on a
	// blank line and on a section header, and saying it there cost a real bug: an
	// untimed lyric line wore the same mark as the structure around it, so a song
	// with one line missing read as finished. Nothing is drawn beside a line no run
	// will ever visit, stamp control included, because there is nothing to time.
	it('draws nothing beside a line that cannot be timed', async () => {
		const text = ['[Verse 1]', 'first line', '', 'second line'].join('\n');
		const { handle } = await mount({ text, mediaTime: () => 0 });
		await withColumn(handle);

		expect(
			[...document.querySelectorAll<HTMLElement>('.ll-time-cell')].map((cell) => cell.textContent)
		).toEqual(['–', '–']);

		// A skipped line leaves no element behind, so the rows that remain keep their
		// place by the margin the gutter gives them. Worth asserting rather than
		// assuming: a column that drew the right cells against the wrong lines would
		// be a worse bug than the dash it replaces.
		const offset = (lineText: string) => {
			const line = [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')].find(
				(candidate) => candidate.textContent === lineText
			)!;
			return cellFor(lineText).getBoundingClientRect().top - line.getBoundingClientRect().top;
		};
		// Measured against its own neighbour rather than against zero: the cell sits
		// inside a padded row, so what matters is that the row after a skipped line
		// is off by exactly as much as the row before it.
		expect(offset('second line')).toBeCloseTo(offset('first line'), 1);

		// A deliberate anchor is still shown wherever it was put: `Ctrl-Alt-M` may
		// time any line, and a cell that vanished would lose the timing with it.
		handle.setLineAnchors?.([{ line: 1, time: 10 }]);
		await vi.waitFor(() => expect(document.querySelectorAll('.ll-time-cell')).toHaveLength(3));
	});

	/*
	 * The line number is the second way to play a line, and a wider target than
	 * four characters of muted time. It is safe for the same reason the timestamp
	 * is: a gutter sits outside `.cm-content`, so a press there never places a
	 * caret, and CodeMirror binds nothing to the line-number gutter itself.
	 */
	it('plays from a line when its number is pressed', async () => {
		const { handle, seek } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle);

		const anchored = lineNumberElements().find((element) =>
			element.classList.contains('ll-line-seek')
		);
		// The marker classes the element and must not draw: `lineNumbers` drops its
		// own number for any line whose markers include one with a `toDOM`.
		expect(anchored?.textContent).toBe('2');
		expect(getComputedStyle(anchored!).cursor).toBe('pointer');

		anchored?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
		expect(seek).toHaveBeenCalledWith(10);
	});

	// An affordance that works on some rows and silently not on others is worse
	// than none, so an untimed line number is left exactly as it was and its press
	// goes unclaimed.
	it('leaves an untimed line number alone', async () => {
		const { handle, seek } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle);

		const untimed = lineNumberElements().filter(
			(element) => !element.classList.contains('ll-line-seek')
		);
		expect(untimed).toHaveLength(2);
		expect(getComputedStyle(untimed[0]!).cursor).not.toBe('pointer');

		const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
		untimed[0]?.dispatchEvent(press);

		expect(seek).not.toHaveBeenCalled();
		expect(press.defaultPrevented).toBe(false);
	});

	// Hover alone put the control only where the pointer already was, which is
	// nowhere until you know to look. The caret's own line offers it at rest, so
	// the way to find it is to click into a line, which is what a user does first.
	it('offers the stamp control at rest on the caret’s own line', async () => {
		const { handle } = await mount({
			text: lyric,
			selection: { anchor: lyric.length, head: lyric.length },
			mediaTime: () => 0
		});
		await withColumn(handle);

		const shown = (lineText: string) =>
			getComputedStyle(cellFor(lineText).querySelector('.ll-time-stamp')!).visibility;
		expect(shown('second line')).toBe('visible');
		expect(shown('first line')).toBe('hidden');
	});

	// A gutter element is as tall as the block it stands beside, so a line long
	// enough to wrap makes this cell two or three lines deep. Centred in that box
	// the time sat in the middle of the block while the line number stayed at the
	// top, and the two facts about one line were drawn on different rows.
	it('keeps a wrapped line’s time level with its line number', async () => {
		const long = `long ${'la '.repeat(120)}line`;
		const text = ['[Verse 1]', 'first line', long].join('\n');
		const { handle } = await mount({ text, mediaTime: () => 0 });
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		await withColumn(handle);

		// Where each column's glyphs start: the box's own top plus whatever it pads
		// by. Both are set in the gutter's own type at the same line height, so a
		// difference here is the time having drifted down the row.
		const numberTop = (element: Element) =>
			element.getBoundingClientRect().top + parseFloat(getComputedStyle(element).paddingTop);
		const timeTop = (lineText: string) =>
			cellFor(lineText).querySelector('.ll-time-value')!.getBoundingClientRect().top;
		const numbers = lineNumberElements();
		const rowHeight = numbers[1].getBoundingClientRect().height;

		// The wrapped assertion is worth nothing unless the row really did wrap.
		expect(numbers[2].getBoundingClientRect().height).toBeGreaterThan(rowHeight * 1.5);

		expect(timeTop('first line')).toBeCloseTo(numberTop(numbers[1]), 0);
		expect(timeTop(long)).toBeCloseTo(numberTop(numbers[2]), 0);
	});

	// With no song there is nothing to show a time for and nothing to anchor to,
	// so the column goes rather than standing there as an empty rail, which is
	// also what keeps it out of the landing page's demo editor.
	it('goes entirely when the audio is detached', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 0 });
		await withColumn(handle);

		handle.setMediaPlayhead?.(undefined);

		await vi.waitFor(() => {
			if (document.querySelector('.ll-time-cell')) throw new Error('the column is still drawn');
		});
	});
	it.each([1280, 360, 390])(
		'reserves timing space only while audio is attached at %ipx',
		async (width) => {
			await page.viewport(width, 844);
			try {
				const { handle } = await mount({ text: lyric, mediaTime: () => 0 });
				const gutter = document.querySelector<HTMLElement>('.ll-time-gutter')!;
				const content = document.querySelector<HTMLElement>('.cm-content')!;
				expect(gutter.getBoundingClientRect().width).toBe(0);
				const fullWidth = content.getBoundingClientRect().width;
				handle.setLineAnchors?.([{ line: 2, time: 12 }]);
				await withColumn(handle);
				expect(gutter.getBoundingClientRect().width).toBeGreaterThan(0);
				expect(content.getBoundingClientRect().width).toBeLessThan(fullWidth);
				handle.setMediaPlayhead?.(undefined);
				await vi.waitFor(() => expect(gutter.getBoundingClientRect().width).toBe(0));
				expect(content.getBoundingClientRect().width).toBe(fullWidth);
				expect(handle.getSnapshot().text).toBe(lyric);
				expect(handle.getLineAnchors?.()).toEqual([{ line: 2, time: 12 }]);
			} finally {
				await page.viewport(800, 600);
			}
		}
	);

	it('anchors an untimed line to the playhead from a press on its own cell', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 75 });
		await withColumn(handle);

		press(cellFor('first line'), '.ll-time-stamp');

		expect(handle.getLineAnchors?.()).toEqual([{ line: 2, time: 75 }]);
	});

	it.each([1200, 390])(
		'deletes only the chosen timing without moving the controls at %ipx',
		async (width) => {
			await page.viewport(width, 800);
			try {
				const longLine =
					'A long lyric line that wraps on a phone while its timing controls stay beside it';
				const text = `${lyric}\n${longLine}`;
				const { handle, seek, anchorsChanged } = await mount({ text, mediaTime: () => 75 });
				handle.setLineAnchors?.([
					{ line: 2, time: 10 },
					{ line: 4, time: 20 }
				]);
				await withColumn(handle);
				const snapshot = handle.getSnapshot();
				const box = (selector: string) =>
					cellFor(longLine).querySelector(selector)!.getBoundingClientRect();
				const timeLeft = box('.ll-time-value').left;
				const editLeft = box('.ll-time-stamp').left;
				const gutterWidth = document
					.querySelector('.ll-time-gutter')!
					.getBoundingClientRect().width;
				expect(box('.ll-time-clear').left).toBeGreaterThan(box('.ll-time-stamp').right);
				expect(
					document.querySelector('.cm-scroller')!.getBoundingClientRect().right -
						box('.ll-time-clear').right
				).toBeGreaterThanOrEqual(16);
				expect(cellFor('second line').querySelector('.ll-time-clear')).toBeNull();
				anchorsChanged.mockClear();

				press(cellFor(longLine), '.ll-time-clear');

				expect(handle.getLineAnchors?.()).toEqual([{ line: 2, time: 10 }]);
				expect(anchorsChanged).toHaveBeenCalledTimes(1);
				expect(seek).not.toHaveBeenCalled();
				expect(handle.getSnapshot().text).toBe(snapshot.text);
				expect(handle.getSnapshot().selection).toEqual(snapshot.selection);
				await vi.waitFor(() =>
					expect(cellFor(longLine).querySelector('.ll-time-clear')).toBeNull()
				);
				expect(cellFor(longLine).querySelector('.ll-time-value')?.textContent).toBe('–');
				expect(box('.ll-time-value').left).toBe(timeLeft);
				expect(box('.ll-time-stamp').left).toBe(editLeft);
				expect(document.querySelector('.ll-time-gutter')!.getBoundingClientRect().width).toBe(
					gutterWidth
				);
			} finally {
				await page.viewport(800, 600);
			}
		}
	);

	// A line that already carries a time is nearly always a line whose time is
	// nearly right (a tap landed late, or a run was a beat behind), so writing the
	// playhead over it is almost never the correction wanted. The pencil offers the
	// correction that is: a second either way, which is what `m:ss` can show.
	it('offers a nudge either side of the time instead of re-stamping it', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 75 });
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle);

		const restingLeft = cellFor('first line')
			.querySelector('.ll-time-value')!
			.getBoundingClientRect().left;

		press(cellFor('first line'), '.ll-time-stamp');

		await vi.waitFor(() => {
			const nudges = [...cellFor('first line').querySelectorAll('.ll-time-nudge')];
			expect(nudges.map((button) => button.textContent)).toEqual(['−', '+']);
		});
		// One at each end of the number: `−` off its start, `+` against its last
		// digit. The time itself does not move, because a number sliding sideways
		// when a control opens beside it is the reflow this cell is arranged to
		// avoid, which is what keeps `−` out of flow.
		const box = (selector: string) =>
			cellFor('first line').querySelector(selector)!.getBoundingClientRect();
		expect([...cellFor('first line').querySelectorAll('button')].map((b) => b.textContent)).toEqual(
			['−', '0:10.00', '+']
		);
		expect(box('.ll-time-value').left).toBe(restingLeft);
		expect(box('.ll-time-nudge--back').right).toBeLessThanOrEqual(box('.ll-time-value').left);
		expect(box('.ll-time-nudge--on').left).toBeGreaterThanOrEqual(box('.ll-time-value').right);
		// CodeMirror clips every gutter column, which cut the chip hanging off the
		// start of the number down to a sliver: a control that is there, is
		// pressable, and cannot be seen.
		expect(getComputedStyle(document.querySelector('.ll-time-gutter')!).overflow).toBe('visible');
		expect(handle.getLineAnchors?.()).toEqual([{ line: 2, time: 10 }]);

		press(cellFor('first line'), '[data-anchor-nudge="1"]');
		expect(handle.getLineAnchors?.()).toEqual([{ line: 2, time: 10.25 }]);

		press(cellFor('first line'), '[data-anchor-nudge="-1"]');
		press(cellFor('first line'), '[data-anchor-nudge="-1"]');
		expect(handle.getLineAnchors?.()).toEqual([{ line: 2, time: 9.75 }]);

		// A quarter second is only worth stepping if the cell can answer it, so the
		// open one shows hundredths: `m:ss` alone said nothing for three presses in
		// every four. Every other row is left in whole seconds.
		await vi.waitFor(() =>
			expect(cellFor('first line').querySelector('.ll-time-value')?.textContent).toBe('0:09.75')
		);
		expect(cellFor('second line').querySelector('.ll-time-value')?.textContent).toBe('–');
	});

	/*
	 * This column is the last thing before the scroller's own edge, so whatever
	 * sits at the end of a cell (`+` while the pair is open, the stamp glyph the
	 * rest of the time) is what a vertical scrollbar lands on. An overlay bar
	 * takes no layout space at all and paints over the last dozen or so pixels of
	 * the scrollport, where it also wins the press, so at the eight pixels this
	 * used to reserve, aiming at `+` scrubbed the document instead of moving the
	 * time.
	 *
	 * Measured rather than trusted, and against the scrollport rather than against
	 * the padding it comes from: a cell's own contents can grow into that lane
	 * without the stylesheet changing, which is how the number slid sideways once
	 * already, and the lane going quietly back to a gap looks exactly like working
	 * CSS.
	 */
	it('keeps a scrollbar lane between the cell’s last control and the scrollport', async () => {
		// The widest an overlay scrollbar draws itself, expanded, on the platforms
		// that have them. A classic bar takes its width out of the scrollport
		// instead, so the column simply stops beside it and this is the gap.
		const overlayScrollbarWidth = 16;
		const { handle } = await mount({ text: lyric, mediaTime: () => 75 });
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle);

		const scrollport = () => document.querySelector('.cm-scroller')!.getBoundingClientRect().right;
		const clearance = (selector: string) =>
			scrollport() - cellFor('first line').querySelector(selector)!.getBoundingClientRect().right;

		expect(clearance('.ll-time-stamp')).toBeGreaterThanOrEqual(overlayScrollbarWidth);

		press(cellFor('first line'), '.ll-time-stamp');
		await vi.waitFor(() => {
			if (!document.querySelector('.ll-time-nudge--on')) throw new Error('the pair never opened');
		});

		expect(clearance('.ll-time-nudge--on')).toBeGreaterThanOrEqual(overlayScrollbarWidth);
	});

	// The precision arrives with the controls that spend it and leaves with them: a
	// column of `m:ss.cc` is two digits per row nobody is reading, and the resting
	// job of this rail is to say where a line sits in the song.
	it('goes back to whole seconds once the pair is closed', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 75 });
		handle.setLineAnchors?.([{ line: 2, time: 9.75 }]);
		await withColumn(handle);

		const value = () => cellFor('first line').querySelector('.ll-time-value')?.textContent;
		expect(value()).toBe('0:09');

		press(cellFor('first line'), '.ll-time-stamp');
		await vi.waitFor(() => expect(value()).toBe('0:09.75'));

		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await vi.waitFor(() => expect(value()).toBe('0:09'));
	});

	// Every transient surface in the workbench closes on a press anywhere else, and
	// this one is no different: the press that opened it is the only thing keeping
	// it up.
	it('dismisses the nudge pair on a press outside it', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 75 });
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle);

		press(cellFor('first line'), '.ll-time-stamp');
		await vi.waitFor(() => {
			if (!document.querySelector('.ll-time-nudge')) throw new Error('the pair never opened');
		});

		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

		await vi.waitFor(() => {
			if (document.querySelector('.ll-time-nudge')) throw new Error('the pair is still open');
		});
		expect(cellFor('first line').querySelector('.ll-time-stamp')).not.toBeNull();
	});

	// Where the audio is, read off the same rail as the times themselves. It is
	// the last anchor at or before the playhead, so it does not jump to the next
	// line halfway through the current one.
	it('marks the anchor the playhead is inside and no other', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		await withColumn(handle, 15);

		const current = () =>
			[...document.querySelectorAll<HTMLElement>('.ll-time-value--current')].map(
				(value) => value.textContent
			);
		expect(current()).toEqual(['0:10']);

		handle.setMediaPlayhead?.(21);
		await vi.waitFor(() => expect(current()).toEqual(['0:20']));
	});

	// The mark is a band across the whole row, not four characters at the far edge
	// of the document: the line's text, its number, and its timestamp cell.
	it('washes the whole playing line, gutters included', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle, 15);

		await vi.waitFor(() => {
			expect(document.querySelector('.cm-line.ll-current-line')?.textContent).toBe('first line');
			// One per gutter: the line number, the performer bar, the timestamp cell.
			expect(document.querySelectorAll('.cm-gutterElement.ll-current-line-gutter')).toHaveLength(3);
		});
	});

	// The transcription loop is listen, pause, type, so a pause that lasts rests
	// the band across the text, and the rails keep the color: a paused tape still
	// has a position, and the number and the time are where it stays findable.
	// Resuming answers a press, so the band snaps straight back.
	it('rests the wash once a pause lasts, and snaps it back on resume', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 15 });
		handle.setLineAnchors?.([{ line: 2, time: 10 }]);
		await withColumn(handle, 15);
		// Control the pause countdown only; layout and CSS animation frames stay real.
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		handle.setMediaPlayhead?.(15, false);

		// The pause itself changes nothing: the wash stays until the delay passes.
		expect(document.querySelector('.cm-line.ll-current-line')).not.toBeNull();
		expect(document.querySelector('.ll-current-line--rested')).toBeNull();

		await vi.advanceTimersByTimeAsync(washRestDelayMs - 1);
		expect(document.querySelector('.ll-current-line--rested')).toBeNull();
		await vi.advanceTimersByTimeAsync(1);
		await vi.waitFor(() =>
			expect(document.querySelector('.cm-line.ll-current-line--rested')).not.toBeNull()
		);
		// Only the band rests. The rails keep the playhead's color: every gutter
		// still marks the row, and the cell still shows the current time.
		expect(document.querySelectorAll('.cm-gutterElement.ll-current-line-gutter')).toHaveLength(3);
		expect(document.querySelector('.ll-time-value--current')?.textContent).toBe('0:10');

		handle.setMediaPlayhead?.(15, true);
		await vi.waitFor(() => {
			expect(document.querySelector('.ll-current-line--rested')).toBeNull();
			expect(document.querySelector('.cm-line.ll-current-line')).not.toBeNull();
		});
	});

	// The mark moving while paused is the tape landing somewhere (the cue-point
	// step keys work against a paused tape), and the wash coming back is the whole
	// of the on-document feedback for where it landed.
	it('re-lights a rested wash when the paused tape is seeked', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 15 });
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
		await withColumn(handle, 15);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		handle.setMediaPlayhead?.(15, false);
		await vi.advanceTimersByTimeAsync(washRestDelayMs);
		await vi.waitFor(() =>
			expect(document.querySelector('.cm-line.ll-current-line--rested')).not.toBeNull()
		);

		handle.setMediaPlayhead?.(25, false);
		await vi.waitFor(() => {
			const washed = document.querySelector('.cm-line.ll-current-line');
			expect(washed?.textContent).toBe('second line');
			expect(washed?.classList.contains('ll-current-line--rested')).toBe(false);
		});
	});

	// The playhead arrives several times a second for the length of a song. It
	// marks one cell. It does not move the caret, and it does not put a step in the
	// history for something the user never did.
	it('moves nothing when the playhead is pushed in', async () => {
		const { handle } = await mount({
			text: lyric,
			selection: { anchor: 4, head: 4 },
			mediaTime: () => 0
		});
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);

		for (const time of [5, 11, 15, 21, 25]) {
			handle.setMediaPlayhead?.(time);
		}

		expect(handle.getSnapshot().selection).toEqual({ anchor: 4, head: 4 });
		expect(handle.getSnapshot().text).toBe(lyric);

		handle.undo();
		expect(handle.getSnapshot().text).toBe(lyric);
		expect(handle.getLineAnchors?.()).toEqual([
			{ line: 2, time: 10 },
			{ line: 3, time: 20 }
		]);
	});
});

describe('line anchors in linked sections', () => {
	// The mirror used to dispatch a peer's whole shared run as one replacement,
	// and `dropErasedAnchors` reads a line wholly inside a replacement as erased,
	// so typing one character in a linked chorus silently deleted every line
	// timing its peers carried. The mirrored edit is narrowed now, so an anchor
	// on a line the edit did not actually change maps through like any other.
	it('keeps the peer sections’ timings when an edit is mirrored into them', async () => {
		const doc = [
			'[Chorus]',
			'Hold on tight',
			'Never let go',
			'',
			'[Chorus 2]',
			'Hold on tight',
			'Never let go'
		].join('\n');
		const { handle } = await mount({ text: doc, mediaTime: () => 0 });
		handle.linkSections?.({ headers: [doc.indexOf('[Chorus]'), doc.indexOf('[Chorus 2]')] });
		handle.setLineAnchors?.([
			{ line: 2, time: 1 },
			{ line: 3, time: 3 },
			{ line: 6, time: 20 },
			{ line: 7, time: 23 }
		]);

		const caret = doc.indexOf('tight');
		handle.focus();
		handle.setSelection({ anchor: caret, head: caret });
		await userEvent.keyboard('x');

		// The edit reached both copies…
		expect(handle.getSnapshot().text.split('xtight')).toHaveLength(3);
		// …and took no timing with it.
		expect(handle.getLineAnchors?.()).toEqual([
			{ line: 2, time: 1 },
			{ line: 3, time: 3 },
			{ line: 6, time: 20 },
			{ line: 7, time: 23 }
		]);
	});
});

/*
 * Timing a whole lyric by tapping along with the song.
 *
 * The document under test has both kinds of line the run has to walk past: a
 * blank one, and a section header, which sits in the gap before its verse, so a
 * tap that landed on it would be spent at the exact moment the verse's first
 * line starts.
 */
const song = ['[Verse 1]', 'first line', '', '[Chorus]', 'second line'].join('\n');

describe('following the playhead', () => {
	async function settleReadingScroll(): Promise<void> {
		await new Promise((resolve) => setTimeout(resolve, 500));
		// A delayed frame must finish the easing before the reader takes the viewport back.
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
	}

	// Sync mode is not the only time the document follows: playing a timed song
	// pulls the marked line to the same reading line, so reading along does not
	// mean scrolling by hand.
	it('parks the marked line a third down as the playhead crosses into it', async () => {
		const long = ['[Verse 1]', ...Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)].join('\n');
		const { handle } = await mount({ text: long, mediaTime: () => 0 });
		handle.setLineAnchors?.(Array.from({ length: 60 }, (_, i) => ({ line: i + 2, time: i + 1 })));

		const pane = document.querySelector<HTMLElement>('.editor-pane')!;
		pane.style.height = '300px';
		const scroller = document.querySelector<HTMLElement>('.cm-scroller')!;
		await vi.waitFor(() => {
			if (scroller.clientHeight < 200) throw new Error('the pane has no height yet');
		});

		handle.setMediaPlayhead?.(1);
		expect(scroller.scrollTop).toBe(0);

		handle.setMediaPlayhead?.(30);

		await vi.waitFor(() => {
			const row = [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')].find(
				(element) => element.textContent === 'line 30'
			);
			if (!row) throw new Error('the marked row is not rendered');
			const viewport = scroller.getBoundingClientRect();
			const offset = row.getBoundingClientRect().top - viewport.top;
			expect(Math.abs(offset - viewport.height / 3)).toBeLessThan(row.offsetHeight);
		});
	});

	// A scoped run does not scroll, not on entry, not on the playhead follow,
	// not on a tap. The reading-line hold exists for a pass over the whole song,
	// where the caret descends out of view; a scoped run's lines were on screen
	// when the user selected them, and the document jumping to a reading
	// position right after they carefully put a selection where they were
	// looking is a jump nobody asked for. The follow stands down through the
	// `suppressPlayheadFollow` facet, and the run's own moves are a nearest-edge
	// nudge, which scrolls nothing while the line is visible.
	it('holds the document still through a scoped run', async () => {
		const long = ['[Verse 1]', ...Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)].join('\n');
		const { handle } = await mount({ text: long, mediaTime: () => 30 });
		// Timed lines far below the viewport, so the follow would have somewhere
		// dramatic to go when the playhead crosses them: the top-of-document clamp
		// must not be what passes this test.
		handle.setLineAnchors?.([
			{ line: 41, time: 1 },
			{ line: 42, time: 2 }
		]);

		const pane = document.querySelector<HTMLElement>('.editor-pane')!;
		pane.style.height = '300px';
		const scroller = document.querySelector<HTMLElement>('.cm-scroller')!;
		await vi.waitFor(() => {
			if (scroller.clientHeight < 200) throw new Error('the pane has no height yet');
		});
		handle.setMediaPlayhead?.(0.5);

		// Two visible lines low enough in the viewport that the reading-line hold
		// would have pulled them up on entry, and high enough to still be wholly
		// on screen in the 300px pane at the editor's own type size, or the
		// nearest-edge nudge fires for the honest reason and the assertion stops
		// being about the hold.
		const from = long.indexOf('line 7');
		handle.setSelection({ anchor: from, head: long.indexOf('line 8') + 'line 8'.length });
		handle.setLyricSync?.(true);
		await settleReadingScroll();
		expect(scroller.scrollTop).toBe(0);

		// The playhead crossing a marked line is the follow's own trigger, and the
		// marked lines sit forty rows down: suppressed, nothing moves.
		handle.setMediaPlayhead?.(1.5);
		await settleReadingScroll();
		expect(scroller.scrollTop).toBe(0);

		// A tap lands on a visible line, so the nearest-edge nudge moves nothing.
		handle.tapLyricSync?.();
		await settleReadingScroll();
		expect(scroller.scrollTop).toBe(0);
	});

	// Typing is not the playhead moving. `currentFrom` is an offset, so an edit
	// above the marked line shifts it, and the follow used to read that raw
	// difference as the mark crossing onto another line, so any keystroke hauled
	// the reader from the line they were editing back to the reading line.
	it('does not scroll for a keystroke that only shifted the marked line', async () => {
		const long = ['[Verse 1]', ...Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)].join('\n');
		const { handle } = await mount({ text: long, mediaTime: () => 30 });
		handle.setLineAnchors?.(Array.from({ length: 60 }, (_, i) => ({ line: i + 2, time: i + 1 })));

		const pane = document.querySelector<HTMLElement>('.editor-pane')!;
		pane.style.height = '300px';
		const scroller = document.querySelector<HTMLElement>('.cm-scroller')!;
		await vi.waitFor(() => {
			if (scroller.clientHeight < 200) throw new Error('the pane has no height yet');
		});

		handle.setMediaPlayhead?.(30);
		await vi.waitFor(() => {
			if (scroller.scrollTop === 0) throw new Error('the follow has not scrolled yet');
		});
		// Let the eased scroll finish, or its remaining frames overwrite the
		// reader's own position below.
		await settleReadingScroll();

		// The reader scrolls back up to fix an earlier line and types into it.
		scroller.scrollTop = 0;
		await userEvent.click(page.getByText('line 1', { exact: true }));
		scroller.scrollTop = 0;
		await userEvent.keyboard('!');

		await settleReadingScroll();
		expect(scroller.scrollTop).toBe(0);
	});

	// The report this pins: with follow on and the marked line inside a linked
	// section, typing in the *other* linked section scrolled the reader away.
	// The mirror's whole-run replacement erased the peer's anchors, the mark
	// fell back to the last survivor, and the follow read that as the playhead
	// moving. With the mirrored edit narrowed, nothing moves and nothing is lost.
	it('stays put when typing in a linked section while the mark is in its peer', async () => {
		const lines = Array.from({ length: 24 }, (_, i) => `line ${i + 1}`);
		const doc = ['[Chorus]', ...lines, '', '[Chorus 2]', ...lines].join('\n');
		const { handle } = await mount({ text: doc, mediaTime: () => 50 });
		handle.linkSections?.({ headers: [doc.indexOf('[Chorus]'), doc.indexOf('[Chorus 2]')] });
		handle.setLineAnchors?.([
			...lines.map((_, i) => ({ line: 2 + i, time: 1 + i })),
			...lines.map((_, i) => ({ line: 28 + i, time: 40 + i }))
		]);

		const pane = document.querySelector<HTMLElement>('.editor-pane')!;
		pane.style.height = '300px';
		const scroller = document.querySelector<HTMLElement>('.cm-scroller')!;
		await vi.waitFor(() => {
			if (scroller.clientHeight < 200) throw new Error('the pane has no height yet');
		});

		// Playhead at 50 marks a line deep in the second chorus; the follow parks it.
		handle.setMediaPlayhead?.(50);
		await vi.waitFor(() => {
			if (scroller.scrollTop === 0) throw new Error('the follow has not scrolled yet');
		});
		await settleReadingScroll();

		// The reader scrolls back up and types into the first chorus.
		handle.focus();
		const caret = doc.indexOf('line 1');
		handle.setSelection({ anchor: caret, head: caret });
		scroller.scrollTop = 0;
		await userEvent.keyboard('!');

		await settleReadingScroll();
		expect(scroller.scrollTop).toBe(0);
		// And the second chorus kept every timing it had.
		expect(handle.getLineAnchors?.()).toHaveLength(48);
	});

	it('stops following once the shell turns it off', async () => {
		const long = ['[Verse 1]', ...Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)].join('\n');
		const { handle } = await mount({ text: long, mediaTime: () => 0 });
		handle.setLineAnchors?.(Array.from({ length: 60 }, (_, i) => ({ line: i + 2, time: i + 1 })));

		const pane = document.querySelector<HTMLElement>('.editor-pane')!;
		pane.style.height = '300px';
		const scroller = document.querySelector<HTMLElement>('.cm-scroller')!;
		await vi.waitFor(() => {
			if (scroller.clientHeight < 200) throw new Error('the pane has no height yet');
		});

		handle.setFollowPlayhead?.(false);
		handle.setMediaPlayhead?.(30);

		await settleReadingScroll();
		expect(scroller.scrollTop).toBe(0);
	});
});

describe('sync mode', () => {
	// A run is one pass over the whole lyric against one pass of the audio, and the
	// shell rewinds the song to 0:00 at this same moment, so the caret goes to the
	// top whatever it was doing, or the first press would time the last line the
	// user happened to click against the opening bar.
	it('starts at the top of the document, wherever the caret was', async () => {
		const { handle, syncChanges } = await mount({
			text: song,
			selection: { anchor: song.length, head: song.length },
			mediaTime: () => 30
		});

		handle.setLyricSync?.(true);

		expect(syncChanges).toEqual([{ active: true, startAt: 0, scoped: false }]);
		// Line 2, not line 1: the top of a lyric is usually a section header, and a
		// tap spent on one is a tap thrown away.
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('first line'));
	});

	// A tap is a claim about the line starting *now*, so the caret stays on the
	// line it just timed rather than jumping ahead of the music. That row is what
	// the user is reading while it plays, and it is the whole of the feedback for
	// the press. Read on the next line it is feedback about the wrong thing.
	it('times the caret’s own line and stays on it', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard(' ');

		const [anchor] = handle.getLineAnchors?.() ?? [];
		expect(anchor?.line).toBe(2);
		// Biased early by the tap offset, because every human tap lands late and
		// starting a moment before the line is the forgiving direction.
		expect(anchor?.time).toBeCloseTo(30 - tapOffsetSeconds, 5);
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('first line'));
	});

	// The transport's tap control, for a pointer with no `Space`. It runs the same
	// command the key does (that is the whole reason it is a command and not a
	// synthesised key event), so a run driven entirely from the strip has to time
	// the same lines, at the same offset, in the same order, with the editor never
	// focused.
	it('times a line from the transport control, with the editor unfocused', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);

		handle.tapLyricSync?.();
		handle.tapLyricSync?.();

		const anchors = handle.getLineAnchors?.() ?? [];
		expect(anchors.map((anchor) => anchor.line)).toEqual([2, 5]);
		expect(anchors[0]?.time).toBeCloseTo(30 - tapOffsetSeconds, 5);
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('second line'));
	});

	// A run ends on the document changing, and a selection change is not one, so
	// the caret can be put on a section header between entering a run and its first
	// tap. Timed at face value that header would carry an anchor, which every
	// downstream reader assumes cannot happen: the fill pairs by stampable line,
	// the gutter draws no cell beside structure, and the skip walks lyric lines
	// only. The tap walks forward to the next line it can actually time.
	it('never times a section header the caret was moved onto before the first tap', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);

		const header = song.indexOf('[Chorus]');
		handle.setSelection?.({ anchor: header, head: header });
		handle.tapLyricSync?.();

		const anchors = handle.getLineAnchors?.() ?? [];
		// Line 4 is the header; line 5 is the lyric under it, which is what a tap
		// against a caret parked on structure can honestly claim.
		expect(anchors.map((anchor) => anchor.line)).toEqual([5]);
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('second line'));
	});

	// Outside a run it is a no-op, exactly like the binding it stands in for: a
	// control the shell leaves wired must not write an anchor when nothing asked
	// for one.
	it('does nothing from the transport control while no run is under way', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});

		handle.tapLyricSync?.();

		expect(handle.getLineAnchors?.() ?? []).toEqual([]);
	});

	// The tap offset is a wall-clock fact about a hand, so what it costs in track
	// time scales with the playback rate: at 0.5× the tape moves half as far
	// during the same human lateness, and a fixed 50ms would stamp every anchor
	// written at a practice rate early. Slowing the tape down is exactly what a
	// transcriber does when the lines come too fast, so the practice rate is where
	// a run's accuracy matters most.
	it('scales the tap offset by the playback rate', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30,
			mediaRate: () => 0.5
		});
		handle.setLyricSync?.(true);

		handle.tapLyricSync?.();

		const [anchor] = handle.getLineAnchors?.() ?? [];
		expect(anchor?.time).toBeCloseTo(30 - tapOffsetSeconds * 0.5, 5);
	});

	// Pausing holds the run rather than ending it (the transcription loop is
	// listen, pause, think, and the transport keys are bound to the window), and a
	// tap made against the parked tape is refused out loud instead of spent. Spent,
	// it would write the pause's own moment onto the next line, wrong by the length
	// of the pause with nothing on screen saying so. Refusing changes nothing
	// visible either, so the sentence goes out on both channels.
	it('refuses a tap while the tape is paused and keeps the run armed', async () => {
		let time = 30;
		let playing = true;
		const { handle, syncChanges, announcements, notices } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => time,
			mediaPlaying: () => playing
		});
		handle.setLyricSync?.(true);

		handle.tapLyricSync?.();
		playing = false;
		handle.tapLyricSync?.();

		// The refused tap wrote nothing and moved nothing.
		expect(handle.getLineAnchors?.() ?? []).toHaveLength(1);
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('first line'));
		expect(announcements.at(-1)).toBe('Sync is paused. Press play to keep tapping.');
		expect(notices.at(-1)).toBe('Sync is paused. Press play to keep tapping.');
		// And the mode never turned off: nothing reported an exit to the shell.
		expect(syncChanges.every((change) => change.active)).toBe(true);

		// Resuming needs no re-entry: the next tap is an ordinary tap, advancing
		// onto the next line exactly as if the pause had never happened.
		playing = true;
		time = 42;
		handle.tapLyricSync?.();
		const anchors = handle.getLineAnchors?.() ?? [];
		expect(anchors.map((anchor) => anchor.line)).toEqual([2, 5]);
		expect(anchors[1]?.time).toBeCloseTo(42 - tapOffsetSeconds, 5);
	});

	// A selection scopes a run: entering collapses it, the first tap times the
	// selection's first line, and timing its last ends the run: the selection is
	// the one gesture that deliberately names a region, so the run covers it and
	// nothing else. With no timed line above it the editor names no start moment
	// at all (`startAt` undefined), because wherever the user parked the tape is
	// the only position anybody chose, and a tap stamps `liveTime()`, so it is
	// true whenever it is made.
	it('scopes a run to the selection and finishes on its last line', async () => {
		const verse = ['[Verse 1]', 'first line', 'second line', '', '[Chorus]', 'third line'].join(
			'\n'
		);
		const from = verse.indexOf('first line');
		const { handle, syncChanges, announcements } = await mount({
			text: verse,
			selection: { anchor: from, head: verse.indexOf('second line') + 'second line'.length },
			mediaTime: () => 30
		});

		handle.setLyricSync?.(true);

		expect(syncChanges.at(-1)).toEqual({ active: true, startAt: undefined, scoped: true });
		expect(handle.getSnapshot().selection.head).toBe(from);
		expect(announcements.at(-1)).toBe('Syncing the selection. The tape is where you left it.');

		handle.tapLyricSync?.();
		handle.tapLyricSync?.();

		// Both selected lines are timed, the chorus line is not this run's to
		// time, and the run said so on its way out.
		const anchors = handle.getLineAnchors?.() ?? [];
		expect(anchors.map((anchor) => anchor.line)).toEqual([2, 3]);
		expect(syncChanges.at(-1)?.active).toBe(false);
		expect(announcements.at(-1)).toContain('Last selected line timed');
	});

	// Where the stampable line directly above the selection already has a time,
	// a scoped run enters resume-style (caret on that line, armed, tape sent to
	// its anchor), so there is a whole line of run-up to tap against, exactly as
	// a resumed pass gives itself.
	it('enters a scoped run with a run-up from the timed line above the selection', async () => {
		const verse = ['[Verse 1]', 'first line', 'second line', 'third line'].join('\n');
		const { handle, syncChanges } = await mount({ text: verse, mediaTime: () => 50 });
		handle.setLineAnchors?.([{ line: 2, time: 12 }]);
		const from = verse.indexOf('second line');
		handle.setSelection({ anchor: from, head: from + 'second line'.length });

		handle.setLyricSync?.(true);

		expect(syncChanges.at(-1)).toEqual({ active: true, startAt: 12, scoped: true });
		expect(handle.getSnapshot().selection.head).toBe(verse.indexOf('first line'));

		// The first tap advances off the run-up line and times the selection's own
		// first line, which is what the arming is for, and that line is also the
		// selection's last, so the run is done.
		handle.tapLyricSync?.();
		expect((handle.getLineAnchors?.() ?? []).map((anchor) => anchor.line)).toEqual([2, 3]);
		expect(syncChanges.at(-1)?.active).toBe(false);
	});

	// The run's first tap is a keystroke, so entry must leave the editor holding
	// focus even when the press that started the run was made with focus parked
	// somewhere else, on the scrubber the user just aimed, most likely, since
	// parking the tape is exactly what a scoped run's own design tells them to
	// do. The shell focuses on entry; this drives that call from where it really
	// runs, inside the dispatch that turned the mode on.
	it('taps from the keyboard immediately after a scoped entry made with focus elsewhere', async () => {
		const verse = ['[Verse 1]', 'first line', 'second line'].join('\n');
		const from = verse.indexOf('first line');
		const { handle } = await mount({
			text: verse,
			selection: { anchor: from, head: verse.length },
			mediaTime: () => 30,
			focusEditorOnSync: true
		});
		const outside = document.createElement('button');
		document.body.append(outside);
		try {
			outside.focus();
			expect(document.activeElement).toBe(outside);

			handle.setLyricSync?.(true);
			// The shell's focus lands one frame after the press has played out.
			await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
			await userEvent.keyboard(' ');

			const anchors = handle.getLineAnchors?.() ?? [];
			expect(anchors.map((anchor) => anchor.line)).toEqual([2]);
		} finally {
			outside.remove();
		}
	});

	// A selection touching no lyric line at all is not a scope: the press falls
	// back to the ordinary pass, which is also what the strip's label promised in
	// that state: both read the same `isLyricLine` underneath.
	it('falls back to a full pass when the selection covers no lyric line', async () => {
		const { handle, syncChanges } = await mount({
			text: song,
			selection: { anchor: 0, head: '[Verse 1]'.length },
			mediaTime: () => 30
		});

		handle.setLyricSync?.(true);

		expect(syncChanges.at(-1)).toEqual({ active: true, startAt: 0, scoped: false });
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('first line'));
	});

	// A scoped run stops the linked fill at its own boundary, exactly as the fill
	// already stops at a peer's first gap: the user selected these lines and no
	// others, and a shortcut that dated lines outside the selection would break
	// the one promise the scope makes. Truncated rather than refused, so the
	// selected part of the copy still times itself in one tap.
	it('truncates a linked fill at the selection boundary', async () => {
		const doc = [
			'[Chorus]',
			'Hold on tight',
			'Never let go',
			'Stay with me',
			'',
			'[Chorus 2]',
			'Hold on tight',
			'Never let go',
			'Stay with me'
		].join('\n');
		const { handle, fills, syncChanges } = await mount({ text: doc, mediaTime: () => 60 });
		handle.linkSections?.({ headers: [doc.indexOf('[Chorus]'), doc.indexOf('[Chorus 2]')] });
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 3, time: 13 },
			{ line: 4, time: 16 }
		]);
		// The second chorus's first two lines only.
		const from = doc.lastIndexOf('Hold on tight');
		handle.setSelection({
			anchor: from,
			head: doc.lastIndexOf('Never let go') + 'Never let go'.length
		});
		handle.setLyricSync?.(true);

		handle.tapLyricSync?.();

		// The tap timed line 7, the fill dated line 8 from the peer's interval and
		// stopped there (line 9 is outside the selection and stays untimed), and
		// landing on the boundary ended the run.
		expect((handle.getLineAnchors?.() ?? []).map((anchor) => anchor.line)).toEqual([2, 3, 4, 7, 8]);
		// One copied line, and the notice outlives the run the fill finished.
		expect(fills.at(-1)).toEqual({
			section: 'Chorus 2',
			from: 'Chorus',
			lines: 1,
			syncing: false
		});
		expect(syncChanges.at(-1)?.active).toBe(false);
	});

	// The advance is deferred to the front of the next tap, which is the moment it
	// stops being wrong, and it walks past the blank line and `[Chorus]` in one
	// step, so no tap is spent on structure nobody sings.
	it('advances at the start of the following tap, past the structure between verses', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard('  ');

		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 5]);
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('second line'));
	});

	// The document is no longer held read-only, so the run's own keymap is the
	// whole of what keeps its keys out of the text. Each of these commands returns
	// true down every path it has while a run is under way, so none of them ever
	// reaches the document: a run that typed a space into the lyric on its first
	// tap would be worse than no run at all.
	it('keeps the run’s own keys out of the document', async () => {
		const { handle, syncChanges } = await mount({ text: song, mediaTime: () => 30 });
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard(' {Backspace}{ArrowUp}');

		expect(handle.getSnapshot().text).toBe(song);
		expect(syncChanges.at(-1)?.active).toBe(true);
	});

	// A run is rhythmic pressing on the space bar, so the keys beside it get
	// hit. The character is refused, the run and its work carry on, and the
	// refusal is said where it can be seen and heard, naming the way out.
	it('refuses a typed character, keeps the run, and says how to type', async () => {
		const { handle, syncChanges, announcements, notices } = await mount({
			text: song,
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard(' x');

		expect(handle.getSnapshot().text).toBe(song);
		expect(syncChanges.at(-1)?.active).toBe(true);
		expect(announcements.at(-1)).toBe('Stop syncing to type.');
		expect(notices).toEqual(['Stop syncing to type.']);
		// The browser had already drawn the letter. The line reads as the
		// document does once the refusal has gone through.
		expect(document.querySelector('.cm-content')?.textContent).not.toContain('xfirst');
		// The caret is where the tap left it, and the next tap carries on from it.
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('first line'));
		await userEvent.keyboard(' ');
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 5]);
	});

	// A fumble is rarely one key. A word typed at a run is one mistake and is
	// answered once, not a notice a letter.
	it('says a burst of refused keys once', async () => {
		const { handle, notices } = await mount({ text: song, mediaTime: () => 30 });
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard(' word');

		expect(handle.getSnapshot().text).toBe(song);
		expect(notices).toEqual(['Stop syncing to type.']);
	});

	// A refused key is not a step: there is nothing of it for undo to find, so
	// the next undo takes back the tap before it.
	it('leaves nothing of a refused key in the undo history', async () => {
		const { handle } = await mount({ text: song, mediaTime: () => 30 });
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard(' x');
		handle.undo?.();

		expect(handle.getSnapshot().text).toBe(song);
		expect(handle.getLineAnchors?.()).toEqual([]);
	});

	// The delete key, a paste and a cut write into the lyric as surely as a
	// letter does. They are refused the same way, with the sentence that fits.
	it('refuses a delete key and a paste the same way', async () => {
		const { handle, syncChanges, notices } = await mount({ text: song, mediaTime: () => 30 });
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard(' {Delete}');

		expect(handle.getSnapshot().text).toBe(song);
		expect(syncChanges.at(-1)?.active).toBe(true);
		expect(notices).toEqual(['Stop syncing to edit.']);

		const paste = () => {
			const pasted = new DataTransfer();
			pasted.setData('text/plain', 'pasted words');
			document
				.querySelector('.cm-content')
				?.dispatchEvent(
					new ClipboardEvent('paste', { clipboardData: pasted, bubbles: true, cancelable: true })
				);
		};
		paste();

		expect(handle.getSnapshot().text).toBe(song);
		expect(syncChanges.at(-1)?.active).toBe(true);

		// The same paste lands once the run is over, which is what makes the
		// refusal above the run's doing and not the event's.
		handle.setLyricSync?.(false);
		paste();
		expect(handle.getSnapshot().text).toContain('pasted words');
	});

	// `Shift+Alt+ArrowDown` copies the caret's line below itself, and
	// `Shift+Alt+ArrowUp` above. Both are the hands writing into the lyric, and
	// both went through: the line was duplicated and the run ended.
	it('refuses the copy-line keys, and keeps the run', async () => {
		const { handle, syncChanges, notices } = await mount({ text: song, mediaTime: () => 30 });
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard(' {Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}');

		expect(handle.getSnapshot().text).toBe(song);
		expect(syncChanges.at(-1)?.active).toBe(true);
		expect(notices).toEqual(['Stop syncing to edit.']);

		await userEvent.keyboard('{Shift>}{Alt>}{ArrowUp}{/Alt}{/Shift}');

		expect(handle.getSnapshot().text).toBe(song);
		expect(syncChanges.at(-1)?.active).toBe(true);
		// The same key copies the line once the run is over.
		handle.setLyricSync?.(false);
		await userEvent.keyboard('{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}');
		expect(handle.getSnapshot().text).toBe(song.replace('first line', 'first line\nfirst line'));
	});

	// An edit made from somewhere else is a deliberate press, and it moves the
	// lines the run was counting through. It lands, the run ends, and the exit
	// is said on both channels because nobody asked for it by name.
	it('ends the run when a fix is applied from outside the lyric, and says so', async () => {
		const { handle, syncChanges, announcements, notices } = await mount({
			text: song,
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();
		await userEvent.keyboard(' ');

		const from = song.indexOf('first line');
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from, to: from, insert: 'The ' }]
		});

		expect(syncChanges.at(-1)?.active).toBe(false);
		expect(handle.getSnapshot().text).toBe(song.replace('first line', 'The first line'));
		expect(announcements.at(-1)).toBe('Sync stopped: the document changed.');
		expect(notices.at(-1)).toBe('Sync stopped: the document changed.');
		// The run's work survives it. Ending is not undoing.
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2]);
	});

	// A run is one pass against the audio. With the audio gone the strip that
	// carries `Stop syncing` is gone too, and so are the transport keys, so a
	// run left on had no way out on screen while the lyric refused every key.
	// The shell says the audio is gone by pushing no playhead, and that ends it.
	it('ends the run when the audio is detached, and takes typing again', async () => {
		const { handle, syncChanges, announcements, notices } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		await withColumn(handle, 0);
		handle.setLyricSync?.(true);
		handle.focus();
		await userEvent.keyboard(' ');

		handle.setMediaPlayhead?.(undefined);

		expect(syncChanges.at(-1)?.active).toBe(false);
		expect(announcements.at(-1)).toBe('Sync stopped: the audio was detached.');
		expect(notices).toEqual(['Sync stopped: the audio was detached.']);
		expect(document.querySelector('.cm-editor')?.classList.contains('ll-syncing')).toBe(false);
		// The run's work survives it, and the lyric is an editor again.
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2]);
		await userEvent.keyboard('x');
		expect(handle.getSnapshot().text).toBe(song.replace('first line', 'xfirst line'));
	});

	// A tap finding no audio is the same exit, said the same way.
	it('ends the run the same way when a tap finds no audio', async () => {
		let attached = true;
		const { handle, syncChanges, announcements, notices } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => (attached ? 30 : undefined)
		});
		handle.setLyricSync?.(true);
		attached = false;

		handle.tapLyricSync?.();

		expect(syncChanges.at(-1)?.active).toBe(false);
		expect(announcements.at(-1)).toBe('Sync stopped: the audio was detached.');
		expect(notices).toEqual(['Sync stopped: the audio was detached.']);
		expect(handle.getLineAnchors?.()).toEqual([]);
	});

	// Without a way back, one fumbled tap means restarting the run: every later
	// press lands on the wrong line. Backspace undoes the last tap: it clears the
	// line it leaves rather than merely stepping off it, so that line is genuinely
	// un-timed and the next tap writes it fresh.
	it('undoes the last tap on Backspace', async () => {
		// A third lyric line, so the run is still going after two taps: timing the
		// last line ends it, and Backspace after that is an ordinary edit.
		const longer = [...song.split('\n'), 'third line'].join('\n');
		const { handle } = await mount({
			text: longer,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard('  ');
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 5]);

		await userEvent.keyboard('{Backspace}');

		// The second line is un-timed and the caret is back on the first, which is
		// still timed, so the next tap advances and writes the second one again.
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2]);
		expect(handle.getSnapshot().selection.head).toBe(longer.indexOf('first line'));

		await userEvent.keyboard(' ');
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 5]);
		expect(handle.getSnapshot().text).toBe(longer);
	});

	// The caret alone is half a step back: a run is one pass over the document
	// against one pass of the audio, so leaving the tape where the fumble happened
	// would have the user reading the line before it while hearing the line after,
	// and the next tap would land as wrong as the one just taken back.
	it('backs the tape up to the previous line on Backspace', async () => {
		const longer = [...song.split('\n'), 'third line'].join('\n');
		// Two distinguishable taps, so the seek can be checked against the earlier
		// one rather than against whatever the tape happens to say now.
		let now = 30;
		const { handle, seek } = await mount({
			text: longer,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard(' ');
		now = 45;
		await userEvent.keyboard(' ');
		seek.mockClear();

		await userEvent.keyboard('{Backspace}');

		// The first line's own anchor, offset and all, so the line the caret is on
		// starts a beat after playback resumes.
		expect(seek).toHaveBeenCalledWith(30 - tapOffsetSeconds);
	});

	// The first tap of a run has no line behind it, so there is no moment to go
	// back to. The tap comes off and the tape is left where it is, rather than
	// being sent somewhere invented.
	it('leaves the tape alone stepping back off the first line of a run', async () => {
		const { handle, seek } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard(' ');
		seek.mockClear();
		await userEvent.keyboard('{Backspace}');

		expect(seek).not.toHaveBeenCalled();
		expect(handle.getLineAnchors?.()).toEqual([]);
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('first line'));
	});

	/*
	 * The save path, and the reason it needs one of its own: no way of setting an
	 * anchor changes any text, so the shell's snapshot (which is what schedules a
	 * write) never fires. Without this hook a whole synced song was lost on
	 * reload.
	 */
	it('tells the shell to write the anchors down, since no text changed', async () => {
		const { handle, anchorsChanged } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();
		anchorsChanged.mockClear();

		await userEvent.keyboard(' ');
		expect(anchorsChanged).toHaveBeenCalled();
		expect(handle.getSnapshot().text).toBe(song);
	});

	// A tap is a step of the editor's history. Taking it back is not leaving the
	// run: nothing was typed, so the mode holds, the caret returns to the line
	// it left, and the next tap times the line that was just un-timed.
	it('takes the last tap back on undo and keeps the run going', async () => {
		const longer = [...song.split('\n'), 'third line'].join('\n');
		const { handle, syncChanges, anchorsChanged } = await mount({
			text: longer,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();
		await userEvent.keyboard('  ');
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 5]);
		anchorsChanged.mockClear();

		handle.undo?.();

		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2]);
		expect(handle.getSnapshot().selection.head).toBe(longer.indexOf('first line'));
		expect(syncChanges.at(-1)?.active).toBe(true);
		// What is saved follows undo: the shell is told, as it is for the tap.
		expect(anchorsChanged).toHaveBeenCalled();

		await userEvent.keyboard(' ');
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 5]);
		expect(handle.getSnapshot().text).toBe(longer);
	});

	// `armed` travels with the step. The run's first tap arms the line it timed;
	// taken back, that line is untimed again and the next tap has to time *it*,
	// not walk on to the second line and leave a hole behind the caret.
	it('times the first line again after its tap is undone', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();
		await userEvent.keyboard(' ');

		handle.undo?.();
		expect(handle.getLineAnchors?.()).toEqual([]);

		await userEvent.keyboard(' ');
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2]);

		handle.undo?.();
		handle.redo?.();
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2]);
		await userEvent.keyboard(' ');
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 5]);
	});

	// History restores the selection a tap started from, on redo as on undo,
	// and the run moves the caret to where the tap had put it. The shell reads
	// the caret off the last snapshot it was handed (the Song panel's line
	// timing does), and that snapshot was the one history's selection made:
	// the caret was on the redone line and the shell held the line above.
	it('hands the shell the caret a redone tap leaves, and an undone one', async () => {
		const longer = [...song.split('\n'), 'third line'].join('\n');
		const { handle, reportedCaret } = await mount({
			text: longer,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();
		await userEvent.keyboard('  ');
		expect(reportedCaret()).toBe(longer.indexOf('second line'));

		await userEvent.keyboard(UNDO);
		expect(handle.getSnapshot().selection.head).toBe(longer.indexOf('first line'));
		expect(reportedCaret()).toBe(longer.indexOf('first line'));

		await userEvent.keyboard(REDO);
		expect(handle.getSnapshot().selection.head).toBe(longer.indexOf('second line'));
		expect(reportedCaret()).toBe(longer.indexOf('second line'));

		// A step back is a step too: taken back and redone, the caret and the
		// snapshot agree at both ends.
		await userEvent.keyboard('{Backspace}');
		expect(reportedCaret()).toBe(longer.indexOf('first line'));
		await userEvent.keyboard(UNDO);
		expect(handle.getSnapshot().selection.head).toBe(longer.indexOf('second line'));
		expect(reportedCaret()).toBe(longer.indexOf('second line'));
		await userEvent.keyboard(REDO);
		expect(handle.getSnapshot().selection.head).toBe(longer.indexOf('first line'));
		expect(reportedCaret()).toBe(longer.indexOf('first line'));
	});

	// A redo and an undo made in one breath: the redo's caret has not been
	// placed yet when the undo lands, and must not be placed after it.
	it('drops a redone caret that an undo overtook', async () => {
		const longer = [...song.split('\n'), 'third line'].join('\n');
		const { handle, reportedCaret } = await mount({
			text: longer,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();
		await userEvent.keyboard('  ');
		handle.undo?.();

		handle.redo?.();
		handle.undo?.();
		await Promise.resolve();

		expect(handle.getSnapshot().selection.head).toBe(longer.indexOf('first line'));
		expect(reportedCaret()).toBe(longer.indexOf('first line'));
		await userEvent.keyboard(' ');
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 5]);
	});

	// The reported failure, in the editor itself: a word typed far away, a run at
	// the top, then `Ctrl+Z`. The times stayed and the word went.
	it('undoes the tap and not the word typed before the run', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: song.length, head: song.length },
			mediaTime: () => 30
		});
		handle.focus();
		await userEvent.keyboard(' again');
		handle.setLyricSync?.(true);
		await userEvent.keyboard(' ');
		handle.setLyricSync?.(false);

		await userEvent.keyboard(UNDO);

		expect(handle.getLineAnchors?.()).toEqual([]);
		expect(handle.getSnapshot().text).toBe(`${song} again`);
	});

	// A skip and a line-number press arm the run without writing a time. Neither
	// is a step: undo after one goes straight to the tap before it.
	it('makes no undo step of a move that wrote no time', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		await withColumn(handle, 0);
		handle.setLyricSync?.(true);
		handle.focus();
		await userEvent.keyboard(' ');
		const depth = handle.getUndoDepth?.();

		const first = lineNumberElements().find((element) => element.textContent === '2');
		first?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

		expect(handle.getUndoDepth?.()).toBe(depth);
	});

	// A restore is the draft being read back, not a change worth writing. Left in,
	// opening a draft would schedule a save of what had just been loaded.
	it('says nothing when the anchors are being restored', async () => {
		const { handle, anchorsChanged } = await mount({ text: song, mediaTime: () => 30 });
		anchorsChanged.mockClear();

		handle.setLineAnchors?.([{ line: 2, time: 10 }]);

		expect(anchorsChanged).not.toHaveBeenCalled();
	});

	it('has nothing to undo before the first tap', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard('{Backspace}');

		expect(handle.getLineAnchors?.()).toEqual([]);
		expect(handle.getSnapshot().text).toBe(song);
		expect(handle.getSnapshot().selection.head).toBe(song.indexOf('first line'));
	});

	/*
	 * The wash and the caret are read against each other on every tap, and they
	 * were not moving together. The marked line is the last anchor at or before the
	 * *playhead*, and the playhead the editor holds is `currentTime` (a
	 * `timeupdate`-fed mirror, up to a tick stale) while a tap stamps its line
	 * from `liveTime`. Whenever the mirror was more than the tap offset itself
	 * behind, the line just timed sorted after the playhead on record: the caret
	 * moved and the yellow band stayed a line behind it until the next tick.
	 *
	 * The mirror is deliberately never pushed here, so the only thing that can put
	 * the band on the right line is the tap publishing the reading it took.
	 */
	it('moves the wash with the caret, without waiting for the next playhead tick', async () => {
		let now = 30;
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		// A tick from a second ago, which is what the shell would still be holding.
		await withColumn(handle, 29);

		handle.setLyricSync?.(true);
		handle.tapLyricSync?.();

		const washed = () => document.querySelector('.cm-line.ll-current-line')?.textContent;
		await vi.waitFor(() => expect(washed()).toBe('first line'));

		now = 40;
		handle.tapLyricSync?.();

		await vi.waitFor(() => expect(washed()).toBe('second line'));
		// One band, not two: the previous line gives the mark up in the same
		// transaction it hands the caret on.
		expect(document.querySelectorAll('.cm-line.ll-current-line')).toHaveLength(1);
	});

	it('ends itself on the last line, and says so', async () => {
		const { handle, syncChanges, announcements } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();

		await userEvent.keyboard('  ');

		expect(handle.getLineAnchors?.()).toHaveLength(2);
		expect(syncChanges.map(({ active }) => active)).toEqual([true, false]);
		expect(announcements.at(-1)).toContain('Sync finished');
		// The document takes typing again the moment the run is over.
		handle.setSelection({ anchor: song.length, head: song.length });
		await userEvent.keyboard('!');
		expect(handle.getSnapshot().text).toBe(`${song}!`);
	});

	// The document follows the run, and every advance parks the line being timed at
	// the reading line a third down, including a run resumed mid-song, which used
	// to sit wherever the document happened to be scrolled and never come down.
	it('parks the line being timed a third down, wherever the run started', async () => {
		const long = ['[Verse 1]', ...Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)].join('\n');
		const { handle } = await mount({
			text: long,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});

		// A real viewport to measure against: the pane is `height: 100%` of a
		// container the test harness gives no height of its own.
		const pane = document.querySelector<HTMLElement>('.editor-pane')!;
		pane.style.height = '300px';
		const scroller = document.querySelector<HTMLElement>('.cm-scroller')!;
		await vi.waitFor(() => {
			if (scroller.clientHeight < 200) throw new Error('the pane has no height yet');
		});

		handle.setLyricSync?.(true);
		handle.focus();

		// Near the top there is nowhere to scroll to: the target is negative and the
		// browser clamps it away. Two taps, not three: the third tap's line sits
		// within a pixel of the reading third at the editor's own metrics, and this
		// assertion is about the clamp, not about where the hold's boundary falls.
		await userEvent.keyboard('  ');
		expect(scroller.scrollTop).toBe(0);

		await userEvent.keyboard('             ');
		await vi.waitFor(() => {
			if (scroller.scrollTop === 0) throw new Error('the document has not moved yet');
		});

		const rowFor = (head: number) => {
			const text = handle.getSnapshot().text;
			const from = text.lastIndexOf('\n', head - 1) + 1;
			const to = text.indexOf('\n', head);
			const caretText = text.slice(from, to === -1 ? undefined : to);
			return [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')].find(
				(element) => element.textContent === caretText
			);
		};

		await vi.waitFor(() => {
			const row = rowFor(handle.getSnapshot().selection.head);
			if (!row) throw new Error('the caret row is not rendered');
			const viewport = scroller.getBoundingClientRect();
			const offset = row.getBoundingClientRect().top - viewport.top;
			expect(Math.abs(offset - viewport.height / 3)).toBeLessThan(row.offsetHeight);
		});
	});

	// Escape plays and pauses, in a run exactly as outside one, and the window's
	// transport binding is what answers it. The run's own keymap once took the
	// key and ended the run, so the reflex taught everywhere else (pause with
	// Escape) threw the user out mid-song. The editor must leave the key alone:
	// not handled, not prevented, the run still on.
	it('leaves Escape to the transport and stays in the run', async () => {
		const { handle, syncChanges } = await mount({ text: song, mediaTime: () => 30 });
		handle.setLyricSync?.(true);
		handle.focus();
		const seen: boolean[] = [];
		const listen = (event: KeyboardEvent) => {
			if (event.key === 'Escape') seen.push(event.defaultPrevented);
		};
		window.addEventListener('keydown', listen);

		await userEvent.keyboard(' {Escape}');
		window.removeEventListener('keydown', listen);

		expect(seen).toEqual([false]);
		expect(syncChanges.map(({ active }) => active)).toEqual([true]);
		// And the run carries on from where it was.
		await userEvent.keyboard(' ');
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 5]);
	});

	// Leaving is its own press: the strip's control and the sync chord, both
	// through the handle. The chord answers from anywhere, so the exit is said.
	it('leaves through the handle, and says so', async () => {
		const { handle, syncChanges, announcements } = await mount({
			text: song,
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);

		handle.setLyricSync?.(false);

		expect(syncChanges.map(({ active }) => active)).toEqual([true, false]);
		expect(announcements.at(-1)).toBe('Sync stopped.');
		// Asked to stop a run that is not on, it has nothing to say.
		handle.setLyricSync?.(false);
		expect(announcements.filter((message) => message === 'Sync stopped.')).toHaveLength(1);
	});

	// The run changes what `Space`, `Enter` and `Backspace` mean, so the editor
	// has to say it is somewhere else, in the text the user is reading. The rail
	// is asserted on the computed style because its class was always there: the
	// rule beside it was written against a selector that no element could match,
	// so the mode set its class and drew nothing, and nothing failed.
	it('draws a rail down the text for as long as the run lasts', async () => {
		const { handle } = await mount({ text: song, mediaTime: () => 30 });
		const content = document.querySelector<HTMLElement>('.cm-content');
		if (!content) throw new Error('the editor drew no content');
		expect(getComputedStyle(content).boxShadow).toBe('none');

		handle.setLyricSync?.(true);

		await vi.waitFor(() => {
			expect(content.closest('.cm-editor')?.classList.contains('ll-syncing')).toBe(true);
			expect(getComputedStyle(content).boxShadow).toContain('inset');
		});

		handle.setLyricSync?.(false);

		await vi.waitFor(() => expect(getComputedStyle(content).boxShadow).toBe('none'));
	});

	const startMarks = () =>
		lineNumberElements()
			.filter((element) => element.classList.contains('ll-sync-start'))
			.map((element) => element.textContent);
	const sung = () =>
		[...document.querySelectorAll<HTMLElement>('.cm-line.ll-current-line')].map(
			(line) => line.textContent
		);

	// A run is read along the line being sung and tapped as the next one starts,
	// so the highlight means one thing: this line is being sung. Before the first
	// tap that is no line at all, and the pointer says where the run begins.
	it('points at the first line until the first tap, then lights only the line being sung', async () => {
		const longer = [...song.split('\n'), 'third line'].join('\n');
		const { handle } = await mount({
			text: longer,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		await withColumn(handle, 30);
		const caretRow = () =>
			getComputedStyle(document.querySelector<HTMLElement>('.cm-line.cm-activeLine')!).boxShadow;
		expect(startMarks()).toEqual([]);
		expect(caretRow()).not.toBe('none');

		handle.setLyricSync?.(true);
		handle.focus();
		await vi.waitFor(() => expect(startMarks()).toEqual(['2']));
		expect(sung()).toEqual([]);
		expect(caretRow()).toBe('none');

		await userEvent.keyboard(' ');
		await vi.waitFor(() => expect(sung()).toEqual(['first line']));
		expect(startMarks()).toEqual([]);
		// The caret's neutral row is on this line too, and painted over the band.
		expect(caretRow()).toBe('none');

		await userEvent.keyboard(' ');
		await vi.waitFor(() => expect(sung()).toEqual(['second line']));

		await userEvent.keyboard('{Backspace}');
		await vi.waitFor(() => expect(sung()).toEqual(['first line']));
		expect(startMarks()).toEqual([]);

		// The first tap taken back is a run nobody has started.
		await userEvent.keyboard('{Backspace}');
		await vi.waitFor(() => expect(startMarks()).toEqual(['2']));
		expect(sung()).toEqual([]);

		handle.setLyricSync?.(false);
		await vi.waitFor(() => expect(startMarks()).toEqual([]));
		expect(caretRow()).not.toBe('none');
	});

	// A retime pass runs over lines that still hold their old times. Followed by
	// the playhead, the highlight would reach the next line at its old moment,
	// ahead of the tap that is about to move it.
	it('moves the highlight with the taps and not the saved times during a retime', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 12
		});
		handle.setLineAnchors?.([
			{ line: 2, time: 10 },
			{ line: 5, time: 20 }
		]);
		await withColumn(handle, 11);
		await vi.waitFor(() => expect(sung()).toEqual(['first line']));

		handle.setLyricSync?.(true);
		await vi.waitFor(() => expect(sung()).toEqual([]));

		handle.tapLyricSync?.();
		await vi.waitFor(() => expect(sung()).toEqual(['first line']));

		handle.setMediaPlayhead?.(25);
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		expect(sung()).toEqual(['first line']);
		expect(
			[...document.querySelectorAll('.ll-time-value--current')].map((time) => time.textContent)
		).toEqual(['0:11']);

		// Out of the run the mark is the playhead's again, on every part of the row.
		handle.setLyricSync?.(false);
		await vi.waitFor(() => expect(sung()).toEqual(['second line']));
		expect(
			[...document.querySelectorAll('.ll-time-value--current')].map((time) => time.textContent)
		).toEqual(['0:20']);
	});

	// The mark has to be a shape. The rail and the caret's number already carry
	// the accent, so a line that differed from them in hue alone would be
	// unmarked for anyone who cannot see the hue. Asserted on the computed
	// style for the rail's own reason: a class with no rule behind it draws
	// nothing, and nothing fails.
	it('draws the start mark as a pointer that moves neither the number nor the column', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => 30
		});
		const gutter = document.querySelector<HTMLElement>('.cm-lineNumbers');
		if (!gutter) throw new Error('the editor drew no line numbers');
		const widthBefore = gutter.getBoundingClientRect().width;
		const figure = () => {
			const range = document.createRange();
			range.selectNodeContents(lineNumberElements()[1]!.firstChild!);
			return range.getBoundingClientRect();
		};
		const topBefore = figure().top;

		handle.setLyricSync?.(true);

		await vi.waitFor(() => {
			const cell = document.querySelector<HTMLElement>('.cm-lineNumbers .ll-sync-start');
			if (!cell) throw new Error('no line is marked');
			const pointer = getComputedStyle(cell, '::after');
			expect(pointer.content).toBe('""');
			// A triangle: a filled leading edge between two transparent ones.
			expect(parseFloat(pointer.borderInlineStartWidth)).toBeGreaterThan(0);
			expect(parseFloat(pointer.borderBlockStartWidth)).toBeGreaterThan(0);
			expect(pointer.borderBlockStartColor).toBe('rgba(0, 0, 0, 0)');
			expect(pointer.borderInlineStartColor).not.toBe('rgba(0, 0, 0, 0)');
			// It stands beside the number, inside the cell's trailing padding.
			const padding = cell.getBoundingClientRect().right - figure().right;
			expect(parseFloat(pointer.marginInlineStart)).toBeGreaterThanOrEqual(0);
			expect(
				parseFloat(pointer.marginInlineStart) + parseFloat(pointer.borderInlineStartWidth)
			).toBeLessThan(padding);
		});
		// Entering the run moves nothing: the pointer is in the cell's own padding,
		// and the number's semibold cut has the regular one's metrics (`fonts.css`).
		expect(gutter.getBoundingClientRect().width).toBe(widthBefore);
		expect(figure().top).toBe(topBefore);
	});

	// A scoped run times the selection and nothing after it, so the
	// tap that ends it leaves no line pointed at.
	it('marks nothing past the end of a scoped run', async () => {
		const longer = [...song.split('\n'), 'third line'].join('\n');
		const from = longer.indexOf('first line');
		const { handle, syncChanges } = await mount({
			text: longer,
			selection: { anchor: from, head: from + 'first line'.length },
			mediaTime: () => 30
		});
		handle.setLyricSync?.(true);
		handle.focus();
		await vi.waitFor(() => expect(startMarks()).toEqual(['2']));

		await userEvent.keyboard(' ');

		expect(syncChanges.at(-1)?.active).toBe(false);
		await vi.waitFor(() => expect(startMarks()).toEqual([]));
	});

	// Space, Enter, Backspace and Up all belong to somebody else the rest of the
	// time, and a mode that kept them afterwards would be a document that had
	// quietly stopped working.
	it('gives the keys back when it is not running', async () => {
		const { handle } = await mount({
			text: song,
			selection: { anchor: song.length, head: song.length },
			mediaTime: () => 30
		});

		handle.focus();
		await userEvent.keyboard(' still typing');

		expect(handle.getSnapshot().text).toBe(`${song} still typing`);
		// The space went to the document rather than timing a line, which is the
		// other half of the same claim.
		expect(handle.getLineAnchors?.()).toEqual([]);
	});

	/*
	 * A song synced once and then edited (a line split into two, in several
	 * places) is timed everywhere except the new lines. A resumed run only knows
	 * how to pick up before the *first* gap; the skip is how the run reaches the
	 * later ones without re-listening through verses that are already right.
	 */
	describe('skipping past timed lines', () => {
		// Line 3 (`second line`) and line 6 (`fifth line`) are the halves a split
		// left untimed; everything else already carries a time.
		const gapped = [
			'[Verse 1]',
			'first line',
			'second line',
			'third line',
			'fourth line',
			'fifth line',
			'sixth line'
		].join('\n');
		const gappedAnchors = [
			{ line: 2, time: 10 },
			{ line: 4, time: 30 },
			{ line: 5, time: 40 },
			{ line: 7, time: 60 }
		];

		it('lands the run on the last timed line before the next untimed one, tape rewound to it', async () => {
			let now = 20;
			const { handle, seek, announcements } = await mount({
				text: gapped,
				selection: { anchor: 0, head: 0 },
				mediaTime: () => now
			});
			handle.setLineAnchors?.(gappedAnchors);

			// The run resumes before the first gap and the tap times it, exactly as
			// it always has. The second gap is now three timed lines away.
			handle.setLyricSync?.(true);
			handle.tapLyricSync?.();
			expect(handle.getSnapshot().selection.head).toBe(gapped.indexOf('second line'));
			seek.mockClear();

			handle.skipLyricSync?.();

			// The landing is `fourth line` (timed, directly before the untimed
			// `fifth line`), and the tape goes to its own anchor, so there is a whole
			// line of run-up to tap against.
			expect(handle.getSnapshot().selection.head).toBe(gapped.indexOf('fourth line'));
			expect(seek).toHaveBeenCalledWith(40);
			expect(announcements.at(-1)).toBe(
				'Skipped the timed lines to 0:40. The next line is untimed.'
			);

			// Armed by the jump: the next tap belongs to the untimed line below.
			now = 50;
			handle.tapLyricSync?.();
			const anchors = handle.getLineAnchors?.() ?? [];
			expect(anchors.find((anchor) => anchor.line === 6)?.time).toBeCloseTo(
				50 - tapOffsetSeconds,
				5
			);
		});

		// The next tap is already aimed at the gap, so a jump would move nothing,
		// and a jump anywhere further would leave an untimed line behind the caret,
		// which is a line the run never comes back to.
		it('refuses when the next untimed line is the one the next tap already times', async () => {
			const { handle, seek } = await mount({
				text: gapped,
				selection: { anchor: 0, head: 0 },
				mediaTime: () => 20
			});
			handle.setLineAnchors?.(gappedAnchors);
			handle.setLyricSync?.(true);
			const resumed = handle.getSnapshot().selection.head;
			seek.mockClear();

			handle.skipLyricSync?.();

			expect(handle.getSnapshot().selection.head).toBe(resumed);
			expect(seek).not.toHaveBeenCalled();
		});

		// Outside a run it is a no-op, exactly like the tap it sits beside.
		it('does nothing while no run is under way', async () => {
			const { handle, seek } = await mount({
				text: gapped,
				selection: { anchor: 0, head: 0 },
				mediaTime: () => 20
			});
			handle.setLineAnchors?.(gappedAnchors);

			handle.skipLyricSync?.();

			expect(handle.getSnapshot().selection.head).toBe(0);
			expect(seek).not.toHaveBeenCalled();
		});
	});
});

/*
 * A chorus is typed once and sung three times, and a link is the document saying
 * so. A run that has already timed one copy therefore knows the shape of the
 * next: the words are the same words, and all that is left to establish is where
 * in the song this repeat starts, which is exactly what the tap walking into it
 * says. So the tap dates the first line and the peer's own intervals date the
 * rest, the tape moves past what it just answered, and a toast says what happened
 * and how to refuse it.
 */
describe('sync mode across linked sections', () => {
	const linkedLines = [
		'[Verse 1]', // 1
		'first line', // 2
		'', // 3
		'[Chorus]', // 4
		'hold on tight', // 5
		'we go again', // 6
		'all night long', // 7
		'', // 8
		'[Verse 2]', // 9
		'second line', // 10
		'', // 11
		'[Chorus 2]', // 12
		'hold on tight', // 13
		'we go again', // 14
		'all night long', // 15
		'', // 16
		'[Outro]', // 17
		'fade away' // 18
	];
	const linkedSong = linkedLines.join('\n');

	/** The first chorus timed by hand, the verses with it, the repeat still bare. */
	const timedFirstCopy = [
		{ line: 2, time: 5 },
		{ line: 5, time: 10 },
		{ line: 6, time: 12 },
		{ line: 7, time: 14.5 },
		{ line: 10, time: 20 }
	];

	async function halfTimed(now: () => number) {
		const mounted = await mount({
			text: linkedSong,
			selection: { anchor: 0, head: 0 },
			mediaTime: now
		});
		// The column only draws once the shell has said where the audio is, and the
		// line numbers only answer a press while it has.
		await withColumn(mounted.handle, 0);
		mounted.handle.setLineAnchors?.(timedFirstCopy);
		mounted.handle.setSectionLinks?.([{ lines: [4, 12] }]);
		return mounted;
	}

	function times(handle: EditorHandle): Record<number, number> {
		return Object.fromEntries(
			(handle.getLineAnchors?.() ?? []).map(({ line, time }) => [line, time])
		);
	}

	// The times themselves are never copied: a peer's anchors belong to its own
	// moment in the song, and carried over outright every jump into the second
	// chorus would land in the first. What repeats is the distance between lines.
	it('times a linked repeat from the intervals of the copy already timed', async () => {
		let now = 0;
		const { handle, seek, syncChanges, notices, fills, announcements } = await halfTimed(() => now);

		handle.setLyricSync?.(true);
		// The run resumes on the last line that already has a time, so its first tap
		// advances onto the repeat exactly as any other tap would.
		expect(syncChanges.at(-1)).toEqual({ active: true, startAt: 20, scoped: false });

		now = 100;
		handle.tapLyricSync?.();

		const anchored = times(handle);
		// The tap dates the first line, biased early by the usual offset.
		expect(anchored[13]).toBeCloseTo(100 - tapOffsetSeconds, 5);
		// And the peer's own 2s and 4.5s gaps date the two after it.
		expect(anchored[14]).toBeCloseTo(102 - tapOffsetSeconds, 5);
		expect(anchored[15]).toBeCloseTo(104.5 - tapOffsetSeconds, 5);
		// The copy it was taken from is untouched.
		expect(anchored[5]).toBe(10);

		// The caret is on the last line of the repeat, so the next tap starts the
		// section after it.
		expect(handle.getSnapshot().selection.head).toBe(linkedSong.lastIndexOf('all night long'));
		// And the wash is on that same line rather than on the one the tap landed
		// on: a fill publishes where the tape is being sent, or the band would sit at
		// the top of the section the caret has just left. Read off the marked
		// timestamp, which is unique where the lyric is not: the repeat's last line
		// reads the same words as the first copy's.
		await vi.waitFor(() => {
			expect(
				[...document.querySelectorAll<HTMLElement>('.ll-time-value--current')].map(
					(value) => value.textContent
				)
			).toEqual(['1:44']);
			expect(document.querySelector('.cm-line.ll-current-line')?.textContent).toBe(
				'all night long'
			);
		});
		// And the tape goes with it: listening through a chorus that is already timed
		// is waiting for a tap nobody is going to make.
		expect(seek).toHaveBeenCalledTimes(1);
		expect(seek.mock.calls[0]?.[0]).toBeCloseTo(104.5 - tapOffsetSeconds, 5);

		// What was written is reported for the strip to draw, and it is not a
		// toast: the sentence carries the only way to refuse two written times, so
		// it cannot be one that leaves on a timer. The count is the copied lines;
		// the tapped one is the user's own.
		expect(fills).toEqual([{ section: 'Chorus 2', from: 'Chorus', lines: 2, syncing: true }]);
		expect(notices).toEqual([]);
		// Said once for a screen reader, with where the way out is.
		expect(announcements).toContain(
			'Chorus 2: 2 lines timed from Chorus. Time by hand is in the player.'
		);

		// The run carries on into the outro rather than ending on the fill, and the
		// next section starting is what takes the notice down.
		expect(syncChanges.at(-1)?.active).toBe(true);
		now = 120;
		handle.tapLyricSync?.();
		expect(times(handle)[18]).toBeCloseTo(120 - tapOffsetSeconds, 5);
		expect(fills.at(-1)).toBeUndefined();
	});

	// Two sections under the same header are told apart by number, the way the
	// Linking panel tells them apart. The header alone made the one sentence that
	// has to name both read `Chorus timed from Chorus`.
	it('names two sections with the same header as the Linking panel does', async () => {
		const sameHeader = linkedSong.replace('[Chorus 2]', '[Chorus]');
		let now = 0;
		const { handle, fills, announcements } = await mount({
			text: sameHeader,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		await withColumn(handle, 0);
		handle.setLineAnchors?.(timedFirstCopy);
		handle.setSectionLinks?.([{ lines: [4, 12] }]);

		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		expect(fills.at(-1)).toEqual({
			section: 'Chorus 2',
			from: 'Chorus 1',
			lines: 2,
			syncing: true
		});
		expect(announcements).toContain(
			'Chorus 2: 2 lines timed from Chorus 1. Time by hand is in the player.'
		);
	});

	// The copied times look like any other time unless the column says so, and
	// the section may be the one place the song departs from itself. Each wears a
	// mark until the tape has played half a second of its line: that is when it
	// can be judged.
	it('marks the copied times until the tape plays them', async () => {
		let now = 0;
		const { handle } = await halfTimed(() => now);
		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		const marked = () =>
			['hold on tight', 'we go again', 'all night long'].map((text) => {
				const cells = [...document.querySelectorAll<HTMLElement>('.ll-time-cell')];
				// The repeat's cells are the last three before the outro's.
				const cell = cells.at(text === 'hold on tight' ? -4 : text === 'we go again' ? -3 : -2);
				return cell?.classList.contains('ll-time-cell--derived') ?? false;
			});
		// The tapped line is the user's own; the two after it are copies. The first
		// chorus, which they were copied from, is not marked at all.
		await vi.waitFor(() => expect(marked()).toEqual([false, true, true]));
		expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(2);
		// The mark is a glyph hung off the number, not a tint, and takes no width.
		const copied = document.querySelector<HTMLElement>('.ll-time-cell--derived')!;
		const mark = getComputedStyle(copied, '::before');
		expect(mark.content).toBe('"~"');
		expect(mark.position).toBe('absolute');

		const skipped = 102 - tapOffsetSeconds;
		const landing = 104.5 - tapOffsetSeconds;
		// The tape was sent to the last line's own first moment. That is not yet
		// hearing it, and neither is a tape parked further in.
		handle.setMediaPlayhead?.(landing + 1, false);
		await vi.waitFor(() => expect(marked()).toEqual([false, true, true]));

		// The seek that sent it there can land a hair short, which is one reading
		// at the far end of the line above with none of that line played.
		handle.setMediaPlayhead?.(landing - 1e-6, true);
		expect(marked()).toEqual([false, true, true]);

		// Half a second of the last line played, and it has been heard.
		handle.setMediaPlayhead?.(landing + 0.1, true);
		handle.setMediaPlayhead?.(landing + 0.1 + derivedHeardSeconds, true);
		await vi.waitFor(() => expect(marked()).toEqual([false, true, false]));

		// The line the tape skipped keeps its mark until it is played too.
		handle.setMediaPlayhead?.(skipped + 0.1, true);
		handle.setMediaPlayhead?.(skipped + 0.1 + derivedHeardSeconds, true);
		await vi.waitFor(() => expect(marked()).toEqual([false, false, false]));
	});

	// A draft that has been through a format switch keeps a conversion model,
	// and the model restates the whole set of times beside every timing step.
	// That restatement emptied the marks in the transaction that set them: the
	// fill wrote its times and said so, and no line wore a tilde.
	it('marks the copied times on a draft with a conversion model, through undo and redo', async () => {
		let now = 0;
		const { handle, fills } = await halfTimed(() => now);
		expect(handle.switchProfile?.('musixmatch')).toEqual({ ok: true });
		expect(handle.switchProfile?.('genius')).toEqual({ ok: true });
		expect(handle.getSnapshot().conversion).toBeDefined();
		expect(handle.getSnapshot().text).toBe(linkedSong);
		await withColumn(handle, 0);

		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		expect(fills.at(-1)).toEqual({ section: 'Chorus 2', from: 'Chorus', lines: 2, syncing: true });
		await vi.waitFor(() =>
			expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(2)
		);

		// Undo takes the copied times and their marks back, and redo brings both.
		handle.undo?.();
		await vi.waitFor(() =>
			expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(0)
		);
		handle.redo?.();
		await vi.waitFor(() =>
			expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(2)
		);
	});

	// "Written by hand" is the time no longer being the copied one, so a nudge
	// takes the mark off and undoing the nudge puts it back: the time is the
	// copy again.
	it('drops the mark from a copied time corrected by hand, and undo brings it back', async () => {
		let now = 0;
		const { handle } = await halfTimed(() => now);
		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();
		const cell = () => [...document.querySelectorAll<HTMLElement>('.ll-time-cell')].at(-3)!;
		await vi.waitFor(() => expect(cell().classList).toContain('ll-time-cell--derived'));

		handle.setLineTiming?.(14, 101);
		await vi.waitFor(() => expect(cell().classList).not.toContain('ll-time-cell--derived'));

		handle.undo?.();
		await vi.waitFor(() => expect(cell().classList).toContain('ll-time-cell--derived'));
	});

	// The mark says what it is on the control that clears it: playing from the
	// time is hearing it.
	it('says a copied time is one on its own hint', async () => {
		let now = 0;
		const { handle } = await halfTimed(() => now);
		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();
		await vi.waitFor(() =>
			expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(2)
		);

		await render(ControlTooltip, { props: {} });

		const copied = document.querySelector<HTMLElement>('.ll-time-cell--derived .ll-time-value')!;
		copied.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		await vi.waitFor(() =>
			expect(document.querySelector('.control-tooltip')?.textContent).toContain(
				'Play from 1:41. Copied from a linked section, not played yet'
			)
		);
	});

	// One press refuses the fill: the caret and the tape go back to the section's
	// first line, the copied times stay as marked copies, and each tap replaces
	// one. The count in the notice is read off the document, so it follows.
	it('goes back to the first line on Time by hand, and times the rest by taps', async () => {
		let now = 0;
		const { handle, seek, fills, announcements } = await halfTimed(() => now);
		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		expect(handle.timeLyricSyncByHand?.()).toBe(true);

		expect(seek.mock.calls.at(-1)?.[0]).toBeCloseTo(100 - tapOffsetSeconds, 5);
		expect(handle.getSnapshot().selection.head).toBe(linkedSong.lastIndexOf('hold on tight'));
		// The notice has been answered, so it goes; the times it was about stay.
		expect(fills.at(-1)).toBeUndefined();
		expect(times(handle)[14]).toBeCloseTo(102 - tapOffsetSeconds, 5);
		expect(announcements.at(-1)).toBe('Chorus 2: back to 1:39. Tap each line to time it by hand.');
		// Nothing is standing, so a second press has nothing to refuse.
		expect(handle.timeLyricSyncByHand?.()).toBe(false);

		// Armed on the tapped line: the next tap is the second line, and the
		// section is not written a second time.
		now = 200;
		handle.tapLyricSync?.();
		expect(times(handle)[13]).toBeCloseTo(100 - tapOffsetSeconds, 5);
		expect(times(handle)[14]).toBeCloseTo(200 - tapOffsetSeconds, 5);
		expect(times(handle)[15]).toBeCloseTo(104.5 - tapOffsetSeconds, 5);
		expect(fills.at(-1)).toBeUndefined();
	});

	// Every song that closes on a chorus: the fill times the last line, so the
	// same press ends the run. The notice has had no time on screen, so it
	// outlives that run, and its action starts one over that section alone.
	it('keeps the notice after a run the fill finished, and Time by hand starts a run there', async () => {
		const closing = linkedLines.slice(0, 15).join('\n');
		let now = 0;
		const { handle, fills, syncChanges, announcements } = await mount({
			text: closing,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		await withColumn(handle, 0);
		handle.setLineAnchors?.(timedFirstCopy);
		handle.setSectionLinks?.([{ lines: [4, 12] }]);
		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		expect(syncChanges.at(-1)?.active).toBe(false);
		expect(fills.at(-1)).toEqual({ section: 'Chorus 2', from: 'Chorus', lines: 2, syncing: false });
		// One sentence for both facts, so the second does not replace the first.
		expect(announcements.at(-1)).toBe(
			'Chorus 2: 2 lines timed from Chorus. Time by hand is in the player. Last line timed at 1:44. Sync finished.'
		);
		// The run is over, so the tape stopping on the last line is not hearing it.
		await vi.waitFor(() =>
			expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(2)
		);

		expect(handle.timeLyricSyncByHand?.()).toBe(true);

		// A run over that section, entered as a selection of its lines would be:
		// on the tapped line, armed, with the tape sent to that line's own time.
		expect(syncChanges.at(-1)?.active).toBe(true);
		expect(syncChanges.at(-1)?.scoped).toBe(true);
		expect(syncChanges.at(-1)?.startAt).toBeCloseTo(100 - tapOffsetSeconds, 5);
		expect(handle.getSnapshot().selection.head).toBe(closing.lastIndexOf('hold on tight'));
		expect(fills.at(-1)).toBeUndefined();

		now = 200;
		handle.tapLyricSync?.();
		expect(times(handle)[14]).toBeCloseTo(200 - tapOffsetSeconds, 5);
		expect(syncChanges.at(-1)?.active).toBe(true);
		now = 203;
		handle.tapLyricSync?.();
		expect(times(handle)[15]).toBeCloseTo(203 - tapOffsetSeconds, 5);
		// The section's last line ends it.
		expect(syncChanges.at(-1)?.active).toBe(false);
	});

	// Stopping is the user going on, so the notice goes with the run. The marks
	// in the column stay: those times are still copies nobody has heard.
	it('drops the notice when the run is stopped, and keeps the marks', async () => {
		let now = 0;
		const { handle, fills } = await halfTimed(() => now);
		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();
		expect(fills.at(-1)?.lines).toBe(2);

		handle.setLyricSync?.(false);

		expect(fills.at(-1)).toBeUndefined();
		expect(handle.timeLyricSyncByHand?.()).toBe(false);
		await vi.waitFor(() =>
			expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(2)
		);
	});

	// The same way out by pointer. Pressing the repeat's first line number sends
	// the tape back to it and the run's caret with it (the two ends of a run
	// cannot be in different places), and the section is not written a second time,
	// or the shortcut would take the correction away on the very press it exists
	// for.
	it('hands the section back on a press of its line number, and does not refill it', async () => {
		let now = 0;
		const { handle, seek, fills } = await halfTimed(() => now);
		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		const first = lineNumberElements().find((element) => element.textContent === '13');
		expect(first?.classList.contains('ll-line-seek')).toBe(true);
		first?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

		// The press plays from the line, as it does outside a run.
		expect(seek.mock.calls.at(-1)?.[0]).toBeCloseTo(100 - tapOffsetSeconds, 5);
		expect(handle.getSnapshot().selection.head).toBe(linkedSong.lastIndexOf('hold on tight'));

		// Armed, exactly as a resumed run is: the press landed on a line that already
		// carries a time (the user's own tap, in this case), so the next tap belongs
		// to the line after it, which is the first one the fill wrote. A press that
		// cost a dead tap here is what this run was reported as doing.
		now = 200;
		handle.tapLyricSync?.();
		expect(times(handle)[13]).toBeCloseTo(100 - tapOffsetSeconds, 5);
		expect(times(handle)[14]).toBeCloseTo(200 - tapOffsetSeconds, 5);
		// And it stays a plain tap, with nothing written below it.
		expect(times(handle)[15]).toBeCloseTo(104.5 - tapOffsetSeconds, 5);
		// The notice counts the lines that still carry a copied time.
		expect(fills.at(-1)?.lines).toBe(1);

		now = 210;
		handle.tapLyricSync?.();
		expect(times(handle)[15]).toBeCloseTo(210 - tapOffsetSeconds, 5);
		// With none left there is nothing to refuse, and it is not drawn.
		expect(fills.map((fill) => fill?.lines)).toEqual([2, 1, undefined]);
	});

	// One tap wrote the section, so one undo takes the section back: the tapped
	// line and every line derived from it, and nothing of the copy it came from.
	it('takes a whole linked fill back in one undo', async () => {
		let now = 0;
		const { handle, fills } = await halfTimed(() => now);
		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();
		expect(Object.keys(times(handle)).map(Number)).toEqual([2, 5, 6, 7, 10, 13, 14, 15]);

		handle.undo?.();

		expect(times(handle)).toEqual({ 2: 5, 5: 10, 6: 12, 7: 14.5, 10: 20 });
		// The notice was about times that are no longer there, and redo writes
		// them again, so it goes and comes back with them.
		expect(fills.at(-1)).toBeUndefined();
		handle.redo?.();
		expect(fills.at(-1)).toEqual({ section: 'Chorus 2', from: 'Chorus', lines: 2, syncing: true });
		await vi.waitFor(() =>
			expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(2)
		);
		handle.undo?.();
		expect(fills.at(-1)).toBeUndefined();
		expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(0);
		// Back on the line the run resumed from, still armed, so the next tap is
		// the repeat's first line again. It is a plain tap now: the section was
		// refused once and is not written a second time.
		expect(handle.getSnapshot().selection.head).toBe(linkedSong.indexOf('second line'));
		now = 150;
		handle.tapLyricSync?.();
		expect(Object.keys(times(handle)).map(Number)).toEqual([2, 5, 6, 7, 10, 13]);
	});

	// The complaint this arrived as: hit sync, press a numbered line that already
	// has a time, and the first tap went nowhere. It could not have gone anywhere:
	// the press seeks to that line's own stored anchor, so a tap against it rewrites
	// the moment it just rewound to and the caret does not move.
	it('times the next line on the first tap after a jump', async () => {
		let now = 0;
		const { handle } = await halfTimed(() => now);
		handle.setLyricSync?.(true);

		const second = lineNumberElements().find((element) => element.textContent === '6');
		second?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
		expect(handle.getSnapshot().selection.head).toBe(linkedSong.indexOf('we go again'));

		now = 50;
		handle.tapLyricSync?.();
		// One press, one line timed: the line pressed keeps the time that sent the
		// tape there, and the tap lands on the one below it.
		expect(times(handle)[6]).toBeCloseTo(12, 5);
		expect(times(handle)[7]).toBeCloseTo(50 - tapOffsetSeconds, 5);
	});

	// Only from a copy that comes earlier. A later peer is the same words and would
	// date this section just as well, but a section written by the one below it
	// reads as the document filling itself in backwards, and the run has not been
	// there yet, so those are the times the user is on their way to correcting.
	it('never fills a copy from the one below it', async () => {
		let now = 0;
		const { handle, fills } = await mount({
			text: linkedSong,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		await withColumn(handle, 0);
		// This time the *second* chorus is the one already timed.
		handle.setLineAnchors?.([
			{ line: 13, time: 60 },
			{ line: 14, time: 62 },
			{ line: 15, time: 64.5 }
		]);
		handle.setSectionLinks?.([{ lines: [4, 12] }]);

		handle.setLyricSync?.(true);
		now = 10;
		handle.tapLyricSync?.();
		now = 20;
		handle.tapLyricSync?.();

		// The first chorus's opening line is timed by the tap and nothing else is.
		expect(times(handle)[5]).toBeCloseTo(20 - tapOffsetSeconds, 5);
		expect(times(handle)[6]).toBeUndefined();
		expect(handle.getSnapshot().selection.head).toBe(linkedSong.indexOf('hold on tight'));
		expect(fills).toEqual([]);
	});

	// A link the user has not made says nothing about the words, so two choruses
	// that happen to match are still tapped one line at a time.
	it('says nothing about a repeat that is not linked', async () => {
		let now = 0;
		const { handle, seek, fills } = await mount({
			text: linkedSong,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		await withColumn(handle, 0);
		handle.setLineAnchors?.(timedFirstCopy);

		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		expect(times(handle)[13]).toBeCloseTo(100 - tapOffsetSeconds, 5);
		expect(times(handle)[14]).toBeUndefined();
		expect(handle.getSnapshot().selection.head).toBe(linkedSong.lastIndexOf('hold on tight'));
		expect(seek).not.toHaveBeenCalled();
		expect(fills).toEqual([]);
		expect(document.querySelectorAll('.ll-time-cell--derived')).toHaveLength(0);
	});

	/*
	 * The fill pairs lines by index, and the link model deliberately allows the
	 * copies to differ: a chorus carrying a line its peer lacks is the shape the
	 * merge model was rebuilt for. Pairing past such a line dates every later line
	 * with the *next* peer line's offset: times that still increase, so the
	 * monotonicity guard passes, and nothing on screen says they are wrong. So the
	 * fill stops where the line structures part ways, exactly as it stops at a
	 * peer's first gap, and the tapping is handed back.
	 */
	it('refuses to fill past a line the timed copy does not have', async () => {
		const divergedLines = [
			'[Verse 1]', // 1
			'first line', // 2
			'', // 3
			'[Chorus]', // 4
			'hold on tight', // 5
			'we go again', // 6
			'all night long', // 7
			'', // 8
			'[Verse 2]', // 9
			'second line', // 10
			'', // 11
			'[Chorus 2]', // 12
			'hold on tight', // 13
			'oh yeah', // 14, this copy's own line, second from the top
			'we go again', // 15
			'all night long' // 16
		];
		const divergedSong = divergedLines.join('\n');
		let now = 0;
		const { handle, seek, fills } = await mount({
			text: divergedSong,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		await withColumn(handle, 0);
		handle.setLineAnchors?.(timedFirstCopy);
		handle.setSectionLinks?.([{ lines: [4, 12] }]);

		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		// The structures part ways one line in, so there is nothing left for the
		// peer to date and the tap is a plain tap: positional pairing would have put
		// 'we go again' (+2s in the copy it repeats) at +4.5s, and left the last
		// line untimed behind a caret that had moved past it.
		expect(times(handle)[13]).toBeCloseTo(100 - tapOffsetSeconds, 5);
		expect(times(handle)[14]).toBeUndefined();
		expect(times(handle)[15]).toBeUndefined();
		expect(times(handle)[16]).toBeUndefined();
		expect(handle.getSnapshot().selection.head).toBe(divergedSong.lastIndexOf('hold on tight'));
		expect(seek).not.toHaveBeenCalled();
		expect(fills).toEqual([]);

		// The run carries on by hand, and the copy's own line is timed like any
		// other.
		now = 110;
		handle.tapLyricSync?.();
		expect(times(handle)[14]).toBeCloseTo(110 - tapOffsetSeconds, 5);
	});

	// The commonest divergence is a trailing line one copy adds, and there the
	// fill still earns its keep: everything before the difference is dated, and
	// the tapping is handed back exactly at the line the peer cannot vouch for.
	it('fills up to a trailing difference and hands the rest back', async () => {
		const trailingLines = [
			'[Verse 1]', // 1
			'first line', // 2
			'', // 3
			'[Chorus]', // 4
			'hold on tight', // 5
			'we go again', // 6
			'all night long', // 7
			'', // 8
			'[Verse 2]', // 9
			'second line', // 10
			'', // 11
			'[Chorus 2]', // 12
			'hold on tight', // 13
			'we go again', // 14
			'all night long', // 15
			'and never let go' // 16, this copy's own closing line
		];
		const trailingSong = trailingLines.join('\n');
		let now = 0;
		const { handle, seek, fills } = await mount({
			text: trailingSong,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		await withColumn(handle, 0);
		handle.setLineAnchors?.(timedFirstCopy);
		handle.setSectionLinks?.([{ lines: [4, 12] }]);

		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		// The shared lines take the peer's intervals; the copy's own line does not.
		expect(times(handle)[13]).toBeCloseTo(100 - tapOffsetSeconds, 5);
		expect(times(handle)[14]).toBeCloseTo(102 - tapOffsetSeconds, 5);
		expect(times(handle)[15]).toBeCloseTo(104.5 - tapOffsetSeconds, 5);
		expect(times(handle)[16]).toBeUndefined();
		// The caret and the tape stop on the last line the peer could date, so the
		// next tap belongs to the line the fill refused.
		expect(handle.getSnapshot().selection.head).toBe(trailingSong.lastIndexOf('all night long'));
		expect(seek.mock.calls.at(-1)?.[0]).toBeCloseTo(104.5 - tapOffsetSeconds, 5);
		expect(fills).toEqual([{ section: 'Chorus 2', from: 'Chorus', lines: 2, syncing: true }]);

		// The line the fill refused is in the same section, so the notice is still
		// standing when the tap on it ends the run, and it stays.
		now = 110;
		handle.tapLyricSync?.();
		expect(times(handle)[16]).toBeCloseTo(110 - tapOffsetSeconds, 5);
		expect(fills.at(-1)).toEqual({ section: 'Chorus 2', from: 'Chorus', lines: 2, syncing: false });
	});

	// A word-level difference moves no line boundary, so it must not cost the
	// fill: two choruses kept deliberately apart on one word are still the same
	// rhythm, which is all the fill copies.
	it('fills across a difference that stays inside its line', async () => {
		const wordedLines = [...linkedLines];
		wordedLines[14] = 'all night here';
		const wordedSong = wordedLines.join('\n');
		let now = 0;
		const { handle, fills } = await mount({
			text: wordedSong,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		await withColumn(handle, 0);
		handle.setLineAnchors?.(timedFirstCopy);
		handle.setSectionLinks?.([{ lines: [4, 12] }]);

		handle.setLyricSync?.(true);
		now = 100;
		handle.tapLyricSync?.();

		expect(times(handle)[13]).toBeCloseTo(100 - tapOffsetSeconds, 5);
		expect(times(handle)[14]).toBeCloseTo(102 - tapOffsetSeconds, 5);
		expect(times(handle)[15]).toBeCloseTo(104.5 - tapOffsetSeconds, 5);
		expect(fills).toHaveLength(1);
	});

	// A peer this run derived is a rhythm at one remove, and a chain of fills
	// would carry any error of the first one down the whole song, so a peer the
	// user actually tapped outranks a nearer one the run wrote itself. The label
	// in the notice is what says which peer won.
	it('fills a third copy from the tapped peer, not the derived one', async () => {
		const threeLines = [
			'[Verse 1]', // 1
			'first line', // 2
			'', // 3
			'[Chorus]', // 4
			'hold on tight', // 5
			'we go again', // 6
			'', // 7
			'[Chorus 2]', // 8
			'hold on tight', // 9
			'we go again', // 10
			'', // 11
			'[Chorus 3]', // 12
			'hold on tight', // 13
			'we go again' // 14
		];
		const threeSong = threeLines.join('\n');
		let now = 0;
		const { handle, fills } = await mount({
			text: threeSong,
			selection: { anchor: 0, head: 0 },
			mediaTime: () => now
		});
		await withColumn(handle, 0);
		handle.setLineAnchors?.([
			{ line: 2, time: 5 },
			{ line: 5, time: 10 },
			{ line: 6, time: 12 }
		]);
		handle.setSectionLinks?.([{ lines: [4, 8, 12] }]);

		handle.setLyricSync?.(true);
		now = 50;
		handle.tapLyricSync?.();
		expect(fills).toEqual([{ section: 'Chorus 2', from: 'Chorus', lines: 1, syncing: true }]);

		now = 150;
		handle.tapLyricSync?.();
		// Nearest-first alone would name Chorus 2 here. The fill timed the song's
		// last line, so the notice it leaves is one for a finished run.
		expect(fills.at(-1)).toEqual({ section: 'Chorus 3', from: 'Chorus', lines: 1, syncing: false });
		expect(times(handle)[13]).toBeCloseTo(150 - tapOffsetSeconds, 5);
		expect(times(handle)[14]).toBeCloseTo(152 - tapOffsetSeconds, 5);
	});
});

describe('accessible line timing correction', () => {
	it('corrects and clears one lyric line through the saving hook without changing words or moving playback', async () => {
		const text = '[Verse]\nFirst line\nSecond line';
		const { handle, anchorsChanged, seek } = await mount({ text });
		expect(handle.getTimingLine?.(0)).toBeUndefined();
		expect(handle.getTimingLine?.(8)).toEqual({ line: 2, text: 'First line' });
		expect(handle.setLineTiming?.(1, 3)).toBe(false);
		expect(handle.setLineTiming?.(2, -1)).toBe(false);
		expect(handle.setLineTiming?.(2, 12.34)).toBe(true);
		expect(handle.setLineTiming?.(3, 20)).toBe(true);
		expect(handle.getLineAnchors?.()).toEqual([
			{ line: 2, time: 12.34 },
			{ line: 3, time: 20 }
		]);
		expect(handle.setLineTiming?.(2, undefined)).toBe(true);
		expect(handle.getLineAnchors?.()).toEqual([{ line: 3, time: 20 }]);
		expect(anchorsChanged).toHaveBeenCalledTimes(3);
		expect(seek).not.toHaveBeenCalled();
		expect(handle.getSnapshot().text).toBe(text);
	});
});

describe('a retime that is stopped early', () => {
	const lines = ['[Verse 1]', 'first line', 'second line', 'third line', 'fourth line'];
	const text = lines.join('\n');
	const finished = [
		{ line: 2, time: 10 },
		{ line: 3, time: 20 },
		{ line: 4, time: 30 },
		{ line: 5, time: 40 }
	];

	async function retiming(anchors = finished) {
		let now = 100;
		const mounted = await mount({ text, selection: { anchor: 0, head: 0 }, mediaTime: () => now });
		mounted.handle.setLineAnchors?.(anchors);
		mounted.handle.setLyricSync?.(true);
		return {
			...mounted,
			tap(at: number) {
				now = at;
				mounted.handle.tapLyricSync?.();
			}
		};
	}

	// `Retime lyrics` overwrites from the first tap, so a run stopped after two
	// has replaced the opening of a finished song. The previous times are held
	// and the shell is told how many lines differ, so it can ask.
	it('asks which timing to keep, and puts the previous one back in one step', async () => {
		const { handle, retimes, announcements, tap } = await retiming();
		tap(101);
		tap(102);
		expect(retimes).toEqual([]);

		handle.setLyricSync?.(false);

		expect(retimes).toEqual([{ changed: 2 }]);
		expect(announcements.at(-1)).toBe(
			'Sync stopped early. 2 lines have new times. Keep the new timing or restore the previous timing in the player.'
		);
		expect(handle.getLineAnchors?.()[0]?.time).toBeCloseTo(101 - tapOffsetSeconds, 5);

		expect(handle.answerLyricSyncRetime?.(false)).toBe(true);

		expect(handle.getLineAnchors?.()).toEqual(finished);
		expect(retimes.at(-1)).toBeUndefined();
		// Answered, so there is nothing to answer twice.
		expect(handle.answerLyricSyncRetime?.(false)).toBe(false);

		// The restore is a step like any other: undo brings the new times back.
		handle.undo?.();
		expect(handle.getLineAnchors?.()[1]?.time).toBeCloseTo(102 - tapOffsetSeconds, 5);
	});

	it('keeps the new times when told to, and stops asking', async () => {
		const { handle, retimes, tap } = await retiming();
		tap(101);
		handle.setLyricSync?.(false);
		expect(retimes).toEqual([{ changed: 1 }]);

		expect(handle.answerLyricSyncRetime?.(true)).toBe(true);

		expect(retimes.at(-1)).toBeUndefined();
		expect(handle.getLineAnchors?.()[0]?.time).toBeCloseTo(101 - tapOffsetSeconds, 5);
		expect(handle.getLineAnchors?.().slice(1)).toEqual(finished.slice(1));
	});

	// A pass that reaches the last line replaces the one before it. That is the
	// whole point of retiming, so it asks nothing.
	it('asks nothing when the run reaches the last line', async () => {
		const { handle, retimes, syncChanges, tap } = await retiming();
		for (const at of [101, 102, 103, 104]) tap(at);

		expect(syncChanges.at(-1)?.active).toBe(false);
		expect(retimes).toEqual([]);
		expect(handle.answerLyricSyncRetime?.(false)).toBe(false);
		expect(handle.getLineAnchors?.()[3]?.time).toBeCloseTo(104 - tapOffsetSeconds, 5);
	});

	// Stopping a first pass halfway is ordinary work: nothing that existed was
	// replaced, so nothing is held and nothing is asked.
	it('asks nothing when the run only timed lines that had no time', async () => {
		const { handle, retimes, tap } = await retiming(finished.slice(0, 1));
		tap(101);
		handle.setLyricSync?.(false);

		expect(retimes).toEqual([]);
		expect((handle.getLineAnchors?.() ?? []).map(({ line }) => line)).toEqual([2, 3]);
	});

	// Restoring puts back what was there. A line the run timed for the first
	// time had nothing there, and deleting its new time would be the restore
	// destroying work the question never mentioned.
	it('restores the overwritten lines and leaves a newly timed one alone', async () => {
		// Timed, a gap, then timed again: the resumed run fills the gap and its
		// next tap lands on a line that already had a time.
		const { handle, retimes, tap } = await retiming([finished[0]!, finished[2]!, finished[3]!]);
		tap(101);
		tap(102);
		handle.setLyricSync?.(false);
		expect(retimes).toEqual([{ changed: 1 }]);

		handle.answerLyricSyncRetime?.(false);

		const anchors = handle.getLineAnchors?.() ?? [];
		expect(anchors.map(({ line }) => line)).toEqual([2, 3, 4, 5]);
		expect(anchors[1]?.time).toBeCloseTo(101 - tapOffsetSeconds, 5);
		expect(anchors[2]).toEqual(finished[2]);
	});

	// A tap taken back with `Backspace` leaves its line untimed, which is also a
	// line that no longer holds what it held.
	it('counts a line the run cleared, and gives its time back', async () => {
		const { handle, retimes, tap } = await retiming();
		tap(101);
		tap(102);
		handle.focus();
		await userEvent.keyboard('{Backspace}');
		handle.setLyricSync?.(false);

		expect(retimes).toEqual([{ changed: 2 }]);
		handle.answerLyricSyncRetime?.(false);
		expect(handle.getLineAnchors?.()).toEqual(finished);
	});

	// Undo is the other way back. Once it has taken every new time back there
	// is nothing left to decide, and the question goes with the last of them.
	it('stops asking once undo has taken every new time back', async () => {
		const { handle, retimes, tap } = await retiming();
		tap(101);
		tap(102);
		handle.setLyricSync?.(false);

		handle.undo?.();
		expect(retimes.at(-1)).toEqual({ changed: 1 });
		handle.undo?.();

		expect(retimes.at(-1)).toBeUndefined();
		expect(handle.getLineAnchors?.()).toEqual(finished);
	});

	// Starting another run is an answer: the new run remembers the times as they
	// stand now, which are the ones the earlier run wrote.
	it('keeps the new times when another run starts', async () => {
		const { handle, retimes, tap } = await retiming();
		tap(101);
		handle.setLyricSync?.(false);
		expect(retimes.at(-1)).toEqual({ changed: 1 });

		handle.setLyricSync?.(true);
		expect(retimes.at(-1)).toBeUndefined();
		handle.setLyricSync?.(false);

		expect(retimes.at(-1)).toBeUndefined();
		expect(handle.answerLyricSyncRetime?.(false)).toBe(false);
		expect(handle.getLineAnchors?.()[0]?.time).toBeCloseTo(101 - tapOffsetSeconds, 5);
	});

	// A run also ends when the document changes under it, and the held times are
	// carried through that edit like the live ones, so the answer is still exact.
	it('still asks, and still restores, when an edit ended the run', async () => {
		const { handle, retimes, syncChanges, tap } = await retiming();
		tap(101);
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: 0, to: 0, insert: '[Intro]\nla la\n\n' }]
		});

		expect(syncChanges.at(-1)?.active).toBe(false);
		expect(retimes.at(-1)).toEqual({ changed: 1 });
		handle.answerLyricSyncRetime?.(false);
		expect(handle.getLineAnchors?.()).toEqual(
			finished.map(({ line, time }) => ({ line: line + 3, time }))
		);
	});

	// The question is drawn in the player, and the player leaves with the
	// audio. A run its audio ended therefore stops clean: the new times stay,
	// nothing is asked that cannot be answered, and undo still takes each tap
	// back.
	it('asks nothing when the audio is detached mid-retime', async () => {
		const { handle, retimes, syncChanges, announcements, tap } = await retiming();
		tap(101);
		tap(102);

		handle.setMediaPlayhead?.(undefined);

		expect(syncChanges.at(-1)?.active).toBe(false);
		expect(retimes).toEqual([]);
		expect(announcements.at(-1)).toBe('Sync stopped: the audio was detached.');
		expect(handle.answerLyricSyncRetime?.(false)).toBe(false);
		expect(handle.getLineAnchors?.()[1]?.time).toBeCloseTo(102 - tapOffsetSeconds, 5);
		handle.undo?.();
		handle.undo?.();
		expect(handle.getLineAnchors?.()).toEqual(finished);
	});

	// The held times are carried through an edit by mapping, and an edit can
	// drop or merge a held line. Undo brought the live time back and not the
	// held one: the count stayed short, and `Restore previous` left that line
	// on the abandoned run's time while its neighbour went back.
	it('holds a deleted line’s previous time again once the deletion is undone', async () => {
		const { handle, retimes, tap } = await retiming();
		tap(101);
		tap(102);
		handle.setLyricSync?.(false);
		expect(retimes.at(-1)).toEqual({ changed: 2 });

		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: text.indexOf('first line'), to: text.indexOf('second line'), insert: '' }]
		});
		expect(retimes.at(-1)).toEqual({ changed: 1 });

		handle.undo?.();

		expect(handle.getSnapshot().text).toBe(text);
		expect(retimes.at(-1)).toEqual({ changed: 2 });
		handle.answerLyricSyncRetime?.(false);
		expect(handle.getLineAnchors?.()).toEqual(finished);
	});

	it('holds both previous times again once a Backspace merge is undone', async () => {
		const { handle, retimes, tap } = await retiming();
		tap(101);
		tap(102);
		handle.setLyricSync?.(false);
		const caret = text.indexOf('second line');
		handle.focus();
		handle.setSelection({ anchor: caret, head: caret });

		await userEvent.keyboard('{Backspace}');
		expect(handle.getSnapshot().text).toBe(text.replace('first line\n', 'first line'));
		await userEvent.keyboard(UNDO);

		expect(handle.getSnapshot().text).toBe(text);
		expect(retimes.at(-1)).toEqual({ changed: 2 });
		handle.answerLyricSyncRetime?.(false);
		expect(handle.getLineAnchors?.()).toEqual(finished);
	});

	// An answer is an answer. Undoing an edit made while the question stood
	// brings the text back and does not ask it a second time.
	it('does not ask an answered question again when an earlier edit is undone', async () => {
		const { handle, retimes, tap } = await retiming();
		tap(101);
		tap(102);
		handle.setLyricSync?.(false);
		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: text.indexOf('first line'), to: text.indexOf('second line'), insert: '' }]
		});
		expect(retimes.at(-1)).toEqual({ changed: 1 });
		handle.answerLyricSyncRetime?.(true);
		expect(retimes.at(-1)).toBeUndefined();

		handle.undo?.();

		expect(handle.getSnapshot().text).toBe(text);
		expect(retimes.at(-1)).toBeUndefined();
		expect(handle.answerLyricSyncRetime?.(false)).toBe(false);
		expect(handle.getLineAnchors?.()[0]?.time).toBeCloseTo(101 - tapOffsetSeconds, 5);
	});

	// The question went with the only line it was about, and comes back with it.
	it('asks again when undo brings back the only retimed line', async () => {
		const { handle, retimes, tap } = await retiming();
		tap(101);
		handle.setLyricSync?.(false);
		expect(retimes.at(-1)).toEqual({ changed: 1 });

		handle.dispatchAtomic({
			baseRevision: handle.getSnapshot().revision,
			edits: [{ from: text.indexOf('first line'), to: text.indexOf('second line'), insert: '' }]
		});
		expect(retimes.at(-1)).toBeUndefined();

		handle.undo?.();
		expect(retimes.at(-1)).toEqual({ changed: 1 });
		handle.redo?.();
		expect(retimes.at(-1)).toBeUndefined();
		handle.undo?.();
		handle.answerLyricSyncRetime?.(false);
		expect(handle.getLineAnchors?.()).toEqual(finished);
	});
});

describe('timing in the undo history', () => {
	const timed = [
		{ line: 2, time: 10 },
		{ line: 3, time: 20 }
	];

	// Each press of the pair is one correction and one step back, and the pair
	// stays open through it: the line is still timed, so the question it asks
	// still has a subject.
	it('takes one nudge back per undo and leaves the pair open', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 0 });
		await withColumn(handle, 0);
		handle.setLineAnchors?.(timed);
		await vi.waitFor(() => expect(cellFor('first line').textContent).toContain('0:10'));
		press(cellFor('first line'), '[data-anchor-stamp]');
		await vi.waitFor(() => expect(cellFor('first line').textContent).toContain('0:10.00'));
		press(cellFor('first line'), '[data-anchor-nudge="1"]');
		press(cellFor('first line'), '[data-anchor-nudge="1"]');
		await vi.waitFor(() => expect(cellFor('first line').textContent).toContain('0:10.50'));

		handle.undo?.();

		await vi.waitFor(() => expect(cellFor('first line').textContent).toContain('0:10.25'));
		expect(handle.getLineAnchors?.()).toEqual([{ line: 2, time: 10.25 }, timed[1]]);
		handle.undo?.();
		expect(handle.getLineAnchors?.()).toEqual(timed);
		// The read-back was never a step, so there is nothing further to take back.
		expect(handle.getUndoDepth?.()).toBe(0);
	});

	// A draft that has been through a format switch restates the whole set
	// beside every timing step. The pair asks about one line's time, and that
	// line is still timed after a nudge, so the second press has its button.
	it('keeps the pair open through a nudge on a draft with a conversion model', async () => {
		const { handle } = await mount({ text: lyric, mediaTime: () => 0 });
		expect(handle.switchProfile?.('musixmatch')).toEqual({ ok: true });
		expect(handle.switchProfile?.('genius')).toEqual({ ok: true });
		expect(handle.getSnapshot().conversion).toBeDefined();
		await withColumn(handle, 0);
		handle.setLineAnchors?.(timed);
		await vi.waitFor(() => expect(cellFor('first line').textContent).toContain('0:10'));
		press(cellFor('first line'), '[data-anchor-stamp]');
		await vi.waitFor(() => expect(cellFor('first line').textContent).toContain('0:10.00'));

		press(cellFor('first line'), '[data-anchor-nudge="1"]');
		await vi.waitFor(() => expect(cellFor('first line').textContent).toContain('0:10.25'));
		press(cellFor('first line'), '[data-anchor-nudge="1"]');
		await vi.waitFor(() => expect(cellFor('first line').textContent).toContain('0:10.50'));

		// Clearing the time takes the pair's subject away, and the pair with it.
		handle.setLineTiming?.(2, undefined);
		await vi.waitFor(() =>
			expect(cellFor('first line').querySelector('[data-anchor-nudge]')).toBeNull()
		);
	});

	// The reported failure, through the keys: Backspace at the start of a timed
	// line under an untimed one, then `Ctrl+Z`. The text came back and the time
	// stayed on the header.
	it('gives a time back to its line when Backspace merged it into the line above', async () => {
		const chorus = ['[Chorus]', 'first line', 'second line'].join('\n');
		const heard = [
			{ line: 2, time: 20 },
			{ line: 3, time: 24 }
		];
		const caret = chorus.indexOf('first line');
		const { handle } = await mount({ text: chorus, selection: { anchor: caret, head: caret } });
		handle.setLineAnchors?.(heard);
		handle.focus();

		await userEvent.keyboard('{Backspace}');
		expect(handle.getSnapshot().text).toBe('[Chorus]first line\nsecond line');
		const merged = handle.getLineAnchors?.();
		expect(merged).toEqual([
			{ line: 1, time: 20 },
			{ line: 2, time: 24 }
		]);

		await userEvent.keyboard(UNDO);
		expect(handle.getSnapshot().text).toBe(chorus);
		expect(handle.getLineAnchors?.()).toEqual(heard);

		handle.redo?.();
		expect(handle.getSnapshot().text).toBe('[Chorus]first line\nsecond line');
		expect(handle.getLineAnchors?.()).toEqual(merged);
		handle.undo?.();
		expect(handle.getLineAnchors?.()).toEqual(heard);
	});

	// A run of Backspaces is one step in the history. Only its last press
	// merged the lines, and the one undo still has to seat the time.
	it('gives the time back when one undo takes a whole run of Backspaces back', async () => {
		const chorus = ['[Chorus]', 'first line', 'second line'].join('\n');
		const heard = [
			{ line: 2, time: 20 },
			{ line: 3, time: 24 }
		];
		const caret = chorus.indexOf('rst line');
		const { handle } = await mount({ text: chorus, selection: { anchor: caret, head: caret } });
		handle.setLineAnchors?.(heard);
		handle.focus();

		await userEvent.keyboard('{Backspace}{Backspace}{Backspace}');
		expect(handle.getSnapshot().text).toBe('[Chorus]rst line\nsecond line');
		expect(handle.getUndoDepth?.()).toBe(1);

		await userEvent.keyboard(UNDO);

		expect(handle.getSnapshot().text).toBe(chorus);
		expect(handle.getLineAnchors?.()).toEqual(heard);
	});

	// A linked section's mirror writes the same edit into every copy, and the
	// copies' times have to come back with the text on undo and go with it on
	// redo.
	it('keeps every copy’s times through a mirrored edit, its undo and its redo', async () => {
		const doc = [
			'[Chorus]',
			'Hold on tight',
			'Never let go',
			'',
			'[Chorus 2]',
			'Hold on tight',
			'Never let go'
		].join('\n');
		const heard = [
			{ line: 2, time: 1 },
			{ line: 3, time: 3 },
			{ line: 6, time: 20 },
			{ line: 7, time: 23 }
		];
		const { handle } = await mount({ text: doc, mediaTime: () => 0 });
		handle.linkSections?.({ headers: [doc.indexOf('[Chorus]'), doc.indexOf('[Chorus 2]')] });
		handle.setLineAnchors?.(heard);
		// Backspace at the start of a timed line: the merge, mirrored into the copy.
		const caret = doc.indexOf('Never let go');
		handle.focus();
		handle.setSelection({ anchor: caret, head: caret });

		await userEvent.keyboard('{Backspace}');
		const mirrored = handle.getSnapshot().text;
		expect(mirrored.split('Hold on tightNever let go')).toHaveLength(3);
		const merged = handle.getLineAnchors?.();
		expect(merged).toEqual([
			{ line: 2, time: 1 },
			{ line: 5, time: 20 }
		]);

		handle.undo?.();
		expect(handle.getSnapshot().text).toBe(doc);
		expect(handle.getLineAnchors?.()).toEqual(heard);

		handle.redo?.();
		expect(handle.getSnapshot().text).toBe(mirrored);
		expect(handle.getLineAnchors?.()).toEqual(merged);

		handle.undo?.();
		expect(handle.getSnapshot().text).toBe(doc);
		expect(handle.getLineAnchors?.()).toEqual(heard);
	});

	it('brings a time deleted in the column back', async () => {
		const { handle, anchorsChanged } = await mount({ text: lyric, mediaTime: () => 0 });
		await withColumn(handle, 0);
		handle.setLineAnchors?.(timed);
		await vi.waitFor(() => expect(cellFor('second line').textContent).toContain('0:20'));
		press(cellFor('second line'), '[data-anchor-clear]');
		expect(handle.getLineAnchors?.()).toEqual([timed[0]]);
		anchorsChanged.mockClear();

		handle.undo?.();

		expect(handle.getLineAnchors?.()).toEqual(timed);
		expect(anchorsChanged).toHaveBeenCalledTimes(1);
		handle.redo?.();
		expect(handle.getLineAnchors?.()).toEqual([timed[0]]);
	});

	// `Delete line timings` is one press and one step, and the step is the
	// editor's: the shell's replacement (`setLineAnchors`) stays out of history
	// because it is also how a draft is read back.
	it('deletes every time as one step and brings them all back', async () => {
		const { handle, anchorsChanged } = await mount({ text: lyric, mediaTime: () => 0 });
		handle.setLineAnchors?.(timed);
		anchorsChanged.mockClear();

		expect(handle.deleteLineAnchors?.()).toBe(true);
		expect(handle.getLineAnchors?.()).toEqual([]);
		expect(anchorsChanged).toHaveBeenCalledTimes(1);

		handle.undo?.();
		expect(handle.getLineAnchors?.()).toEqual(timed);
		expect(anchorsChanged).toHaveBeenCalledTimes(2);
		expect(handle.getSnapshot().text).toBe(lyric);
	});

	// History scrolls the caret into view after an undo. A time is not where the
	// caret is, so a timing step names its own place: the changed line, brought
	// into view only when it is out of it.
	it('shows the line whose time an undo changed, not the caret', async () => {
		const long = ['[Verse 1]', ...Array.from({ length: 120 }, (_, index) => `line ${index + 1}`)];
		const text = long.join('\n');
		const { handle } = await mount({
			text,
			selection: { anchor: text.length, head: text.length },
			mediaTime: () => 0
		});
		const scroller = document.querySelector<HTMLElement>('.cm-scroller');
		if (!scroller) throw new Error('no scroller');
		expect(handle.setLineTiming?.(3, 12)).toBe(true);
		scroller.scrollTop = 0;
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

		handle.undo?.();
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

		expect(handle.getLineAnchors?.()).toEqual([]);
		// Line 3 was on screen, so nothing moved, and the caret at the far end of
		// the document did not pull the view down to it.
		expect(scroller.scrollTop).toBe(0);
	});
});

it('refuses timing correction during an active composed character', async () => {
	const { handle, anchorsChanged } = await mount({ text: 'First lyric' });
	const textbox = document.querySelector('.cm-content') as HTMLElement;
	textbox.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'に' }));
	expect(handle.setLineTiming?.(1, 3)).toBe(false);
	expect(handle.getLineAnchors?.()).toEqual([]);
	expect(anchorsChanged).not.toHaveBeenCalled();
	textbox.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'に' }));
});
