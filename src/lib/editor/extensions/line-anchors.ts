import { profileForState } from './conversion-state.js';
// Rules: docs/subsystems/line-anchors.md, read it before changing this file, and update it with any behavior change.
import { invertedEffects } from '@codemirror/commands';
import {
	EditorState,
	Facet,
	RangeSet,
	RangeValue,
	StateEffect,
	StateField,
	Transaction
} from '@codemirror/state';
import type { ChangeSet, Extension, Range, Text } from '@codemirror/state';
import {
	Decoration,
	EditorView,
	GutterMarker,
	ViewPlugin,
	gutter,
	gutterLineClass,
	lineNumberMarkers
} from '@codemirror/view';
import type { BlockInfo, ViewUpdate } from '@codemirror/view';
import { isLyricLine } from '#lib/core/parser.js';
import { annotationSpansFor } from './annotation-spans.js';
import { prefersReducedMotion } from '#lib/interaction/motion.js';
import {
	hideControlHint,
	releaseControlHint,
	showControlHint
} from '#lib/ui/state/control-tooltip.svelte.js';
import type { Line } from '@codemirror/state';
import type { LineAnchor } from '#lib/core/types.js';

export type { LineAnchor };

/**
 * Whether this line is one of the ones that gets timed.
 *
 * The answer is the parser's, not a rule of the editor's: sync mode taps through
 * these lines and the column draws a cell only for them, so the two disagreeing
 * would offer a stamp control for a line a run refuses to visit. The document
 * rides along because a line's own text cannot answer alone any more: the
 * opening line of a multi-line annotation starts with `[` and carries no `]`,
 * and only the document knows the `](id)` that closes it: sung text that gets
 * timed, not structure.
 */
export function isStampableLine(
	line: Line,
	doc: Text,
	profile: 'genius' | 'musixmatch' = 'genius'
): boolean {
	return isLyricLine(line.text, {
		annotations: annotationSpansFor(doc),
		lineFrom: line.from,
		profile
	});
}

/**
 * The anchor's own value: a time, over the line's text.
 *
 * This is a `RangeValue` and not a plain array of line numbers because deleting
 * the line an anchor sits on has to delete the anchor. A line number would
 * quietly point at whatever text slid up into the gap (`dropErasedAnchors`).
 *
 * It spans the line rather than marking its start, and that distinction is
 * load-bearing. A point at `line.from` sits on the *boundary* of the deletion
 * that removes the line, and a boundary is not inside anything, so deleting a
 * line left its anchor behind, sharing the next line with that line's own
 * anchor, and a jump went to whichever of the two came first. An anchor belongs
 * to the line's text, so it covers the line's text and dies with it.
 */
class AnchorValue extends RangeValue {
	constructor(readonly time: number) {
		super();
	}

	override eq(other: AnchorValue): boolean {
		return other.time === this.time;
	}
}

/** Replace every anchor, for a draft being opened. */
export const setLineAnchorsEffect = StateEffect.define<readonly LineAnchor[]>();

/**
 * Anchor the line containing `pos` to `time`, replacing whatever was there.
 *
 * Every anchor is deliberate (`Ctrl-Alt-M`, the column's own control, or a tap
 * in sync mode), so there is nothing to arbitrate: correcting a wrong time is
 * most of what all three are for. There used to be a second, automatic kind
 * that never overwrote, and the flag telling them apart went when it did.
 */
export const anchorLineEffect = StateEffect.define<{ pos: number; time: number }>();

/** Drop the anchor on the line containing `pos`. */
export const clearLineAnchorEffect = StateEffect.define<{ pos: number }>();

/** Drop every anchor, as one step that undo can take back. */
export const clearAllLineAnchorsEffect = StateEffect.define<null>();

/**
 * Replace the whole set of anchors with one given as positions: what undo and
 * redo dispatch, and what `Restore previous` dispatches after a retime that
 * was stopped early (`restoreLineAnchorSet`).
 *
 * It carries positions rather than line numbers because the step it reverses
 * may have been an edit: the set is the one the document held *before* that
 * step, and history applies it together with the changes that bring that
 * document back. A position also maps, which a line number cannot, so a change
 * history never recorded (a draft detail written with `addToHistory` off) moves
 * the remembered set along with the text.
 */
export const restoreLineAnchorsEffect = StateEffect.define<
	readonly { pos: number; time: number }[]
>({
	map: (anchors, changes) =>
		anchors.map((anchor) => ({ pos: changes.mapPos(anchor.pos, 1), time: anchor.time }))
});

/**
 * These lines' times were copied from a linked section, not tapped: the linked
 * fill in sync mode dispatches it beside the anchors it writes.
 *
 * A copied time is a rhythm at one remove. It is right when the repeat is sung
 * as its peer was and wrong where the song departs from itself, and nothing
 * about the number says which, so the column marks it until one of two things
 * makes it the user's own: the tape plays half a second of the line, or the
 * time is written by hand. See `derived` in `LineAnchorState`.
 */
export const markDerivedAnchorsEffect =
	StateEffect.define<readonly { pos: number; time: number }[]>();

/**
 * How much of a line the tape has to play before a copied time on it counts
 * as heard, in seconds of the track. Long enough to tell whether the line
 * sounds where the time says, and far more than the moment a seek spends on
 * the wrong side of an anchor.
 */
export const derivedHeardSeconds = 0.5;

/**
 * Open the nudge pair on the line containing `pos`, or close it with `undefined`.
 *
 * The stamp control on an *anchored* line no longer writes the playhead over its
 * time. A line that already carries one is usually a line whose time is nearly
 * right (a tap landed late, or a run was a beat behind), so re-stamping it from
 * wherever the tape happens to be sitting is almost never the correction wanted.
 * The pencil opens `−` and `+` beside the time instead.
 */
const setAnchorAdjustEffect = StateEffect.define<number | undefined>();

/**
 * One press of `−` or `+`.
 *
 * A quarter second, which is about the smallest correction a transcriber can
 * actually hear the difference of, and the size a late tap is usually out by. It
 * is why the column shows hundredths: a step nothing on screen answers is a
 * press that reads as broken. Exact in binary, so a run of presses does not
 * drift.
 */
const anchorNudgeSeconds = 0.25;

/**
 * Tell the column where the audio is, or `undefined` when nothing is attached.
 *
 * This moves nothing. It marks one cell, and that is the entire extent of what
 * playback is allowed to do to the document, outside sync mode, which is a
 * mode the user deliberately entered and is not typing in.
 */
export const setPlayheadEffect = StateEffect.define<number | undefined>();

/**
 * Whether the tape is actually running, alongside where it is.
 *
 * The wash reads this and nothing else does: a paused tape still has a
 * position (the column keeps drawing, the marked cell stays marked), but a
 * pause that lasts puts the band across the text to rest, because the pause is
 * the typing half of the transcription loop and a bright band under the words
 * being edited shouts about audio that is not running.
 */
export const setPlayingEffect = StateEffect.define<boolean>();

/**
 * The pause has lasted, so the wash may go. Dispatched only by the timer
 * plugin below; the field itself decides every way the wash comes *back*.
 */
const setWashRestedEffect = StateEffect.define<boolean>();

/** Whether the document follows the playhead. On until the shell says otherwise. */
export const setFollowPlayheadEffect = StateEffect.define<boolean>();

const followPlayheadField = StateField.define<boolean>({
	create: () => true,
	update(value, transaction) {
		let next = value;
		for (const effect of transaction.effects) {
			if (effect.is(setFollowPlayheadEffect)) next = effect.value;
		}
		return next;
	}
});

/**
 * Extensions that need the reading-line follow to stand down contribute true.
 *
 * This is not the user's follow toggle: that is `followPlayheadField`, and it
 * must stay the user's alone. A selection-scoped sync run is the contributor
 * today: its lines were on screen when the user selected them, and the follow
 * pulling the document to a reading position mid-run is exactly the scroll
 * that mode has no use for. A facet rather than a read of the sync field,
 * because this module is what `lyric-sync.ts` imports from: asking the
 * question directly would close an import cycle.
 */
export const suppressPlayheadFollow = Facet.define<boolean, boolean>({
	combine: (values) => values.some(Boolean)
});

interface LineAnchorState {
	anchors: RangeSet<AnchorValue>;
	/**
	 * Where the audio is, and (because the shell pushes `undefined` whenever
	 * nothing is attached) whether there is any audio at all. The timestamp
	 * column draws off exactly this: a workbench with no song has no times to
	 * show and no line worth stamping, so the whole column stays out of the
	 * editor rather than standing there as an empty rail.
	 */
	playhead: number | undefined;
	/**
	 * Whether the tape is running. `true` until the shell says otherwise, so a
	 * shell that only ever pushes positions keeps the wash it always had.
	 */
	playing: boolean;
	/**
	 * The wash has been put to rest by a pause that lasted `washRestDelayMs`.
	 *
	 * Only the band across the text answers to this: the line number and the
	 * timestamp keep the playhead's color, which is how a parked tape stays
	 * findable. It clears here, in the field, the moment playback resumes or the
	 * marked line changes; only the *setting* arrives from outside, because a
	 * field cannot count time.
	 */
	washRested: boolean;
	/** Start position of the anchor the playhead is currently inside. */
	currentFrom: number | undefined;
	/**
	 * The times a linked fill copied, each on the line it was written to, until
	 * the line is heard.
	 *
	 * A line draws as derived while the time it carries is the one held here,
	 * and that comparison is the whole of "written by hand": a tap, a nudge, a
	 * stamp or a cleared time leaves the line holding something else, and undo
	 * of any of them puts the copied time back, mark and all, because the mark
	 * was never a flag to keep in step. The one thing that removes an entry is
	 * the tape playing its line (`listening`). Session state: it is not written
	 * to the draft, and a draft read back starts with none.
	 */
	derived: RangeSet<AnchorValue>;
	/**
	 * The copied time the tape is playing on, and the first reading of this
	 * stay on its line, or `undefined` while the tape is not playing on one.
	 *
	 * It is replaced when the tape reaches another line and dropped when it
	 * stops, so it holds one object for a whole stay and playback ticks leave
	 * the field's value identical, as they do everywhere else.
	 */
	listening: { time: number; since: number } | undefined;
	/**
	 * A position on the one line showing its nudge pair, or `undefined`.
	 *
	 * One at a time, like every other transient surface in the workbench: the
	 * pair is a question about one time, and two of them open at once would be
	 * two questions with one answer between them.
	 */
	adjusting: number | undefined;
}

/**
 * `m:ss`, duplicated from the media player on purpose.
 *
 * The editor may not import from `#lib/ui` (it is the rule that keeps the
 * shell replaceable), and four lines of arithmetic is a cheaper price than the
 * dependency.
 */
export function formatAnchorTime(seconds: number): string {
	const whole = Math.max(0, Math.floor(seconds));
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * `m:ss.cc`, for a cell whose nudge pair is open and nothing else.
 *
 * The anchors are not whole seconds and never were (a sync tap is written 50ms
 * early, and the pair moves a quarter second at a time), so `m:ss` alone answers
 * three presses in every four with no visible change. At rest it is the right
 * readout and this one is noise, which is why the two are separate functions
 * rather than a flag. The announcements stay whole for the same reason:
 * hundredths read aloud say nothing anyone asked.
 */
function formatAnchorTimePrecise(seconds: number): string {
	// Rounded to hundredths first and split afterwards, so a time a hair under a
	// second cannot round its fraction up to `00` while the seconds still read low.
	const hundredths = Math.round(Math.max(0, seconds) * 100);
	return `${formatAnchorTime(Math.floor(hundredths / 100))}.${String(hundredths % 100).padStart(2, '0')}`;
}

/**
 * One cell of the timestamp column.
 *
 * Everything in it is a pointer affordance and only that, because CodeMirror
 * puts `aria-hidden="true"` on the whole `.cm-gutters` container and a descendant
 * cannot opt back in: `aria-hidden="false"` under a hidden ancestor does
 * nothing. So nothing here carries an accessible name: a name nothing can read is
 * a claim to accessibility rather than the thing itself, and `tabIndex = -1`
 * follows from the same fact, since a focusable control inside an `aria-hidden`
 * subtree is a genuine violation and a hundred anchored lines would otherwise be
 * a hundred tab stops before the first word.
 *
 * The equivalent path for everyone else is `Ctrl-Alt-Enter` (play from this
 * line), `Ctrl-Alt-M` (anchor it), and sync mode, all of which announce what they
 * did and need no aiming.
 *
 * Timestamp controls stay in the gutter, separate from lyric selection and
 * copy. The keyboard and sync paths above provide accessible equivalents.
 * Decorative widgets elsewhere, such as fix previews, must preserve the same
 * exact plain-text clipboard output; timestamps must never enter copied lyrics.
 */
class TimeGutterMarker extends GutterMarker {
	constructor(
		readonly time: number | undefined,
		readonly current: boolean,
		readonly adjusting: boolean,
		readonly derived = false
	) {
		super();
	}

	override eq(other: TimeGutterMarker): boolean {
		return (
			other.time === this.time &&
			other.current === this.current &&
			other.adjusting === this.adjusting &&
			other.derived === this.derived
		);
	}

	override toDOM(): HTMLElement {
		const cell = document.createElement('div');
		cell.className = this.adjusting ? 'll-time-cell ll-time-cell--adjusting' : 'll-time-cell';
		// A time copied from a linked section wears a tilde until it is heard.
		// Not while the pair is open: `−` hangs in the same lane, and a time
		// being corrected by hand is about to stop being a copy.
		if (this.derived && !this.adjusting) cell.classList.add('ll-time-cell--derived');

		// One at each end of the number, lifted off the rail: `−` hangs outside the
		// cell entirely and `+` follows the last digit. Set as two glyphs after the
		// time they change, they read as a suffix of it (`0:12.88 −+`), which is
		// three things in a row where there is one control, one value and one
		// control.
		if (this.adjusting) cell.append(nudgeButton(-1));

		// The time is the play control. A visible timestamp is the most obvious
		// thing in the world to press to hear that moment, so it needs no icon of
		// its own, and a separate play glyph would be a second control for the
		// gesture the pointer is already on.
		const time = document.createElement('button');
		time.type = 'button';
		time.tabIndex = -1;
		time.className = 'll-time-value';
		if (this.time === undefined) {
			// A dash, not a blank. A column of empty cells is an invisible column:
			// there is nothing on screen to say the rail exists, what it holds, or
			// that a line can be timed at all, so the feature reads as absent until
			// the pointer happens to cross the one cell that answers. A dash is the
			// quietest mark that says "a value goes here and is not set yet", which is
			// exactly true, and it costs one muted glyph per line against a column
			// that is a full timestamp per line the moment the song is synced.
			time.textContent = '–';
			time.classList.add('ll-time-value--empty');
			time.disabled = true;
		} else {
			if (this.current) time.classList.add('ll-time-value--current');
			// Hundredths only while the pair is open. A column of `m:ss.cc` is a
			// column of two digits nobody is reading. The resting job of this rail is
			// to say where a line sits in the song, which whole seconds answer, but
			// they are exactly what a quarter-second step needs on screen, and a press
			// nothing answers reads as broken. So the precision arrives with the
			// controls that spend it and leaves with them.
			time.textContent = this.adjusting
				? formatAnchorTimePrecise(this.time)
				: formatAnchorTime(this.time);
			// No `title`: the cell names itself through the shared box instead (the
			// delegated hover below), which carries the keystroke a `title` never
			// could, and two tooltips for one control is the platform's and ours
			// disagreeing in front of the user.
			time.dataset.anchorSeek = String(this.time);
			// The hover is delegated and reads the element, never editor state.
			if (this.derived) time.dataset.anchorDerived = 'true';
		}
		cell.append(time);

		// `+` stays in flow, so it hugs the last digit however wide the number is,
		// and the cell packs from the left while the pair is open rather than
		// spreading its children to both ends. `−` is out of flow, so neither of
		// them moves the number: the whole open cell is the closed one plus two
		// things drawn beside it.
		if (this.adjusting) {
			cell.append(nudgeButton(1));
			return cell;
		}

		// One control for the write, whichever write it is: on an empty line it
		// stamps the playhead, on a timed one it opens the pair above. It carries no
		// time in its hint on purpose: the playhead moves several times a second
		// and a label that named it would go stale between the hover and the press.
		// Which write is on offer rides the element as data, because the hover that
		// names it is delegated and must not read editor state to answer.
		const stamp = document.createElement('button');
		stamp.type = 'button';
		stamp.tabIndex = -1;
		stamp.className = 'll-time-stamp ll-time-action';
		stamp.dataset.anchorStamp = 'true';
		stamp.dataset.anchored = String(this.time !== undefined);
		stamp.append(stampGlyph(this.time !== undefined));
		const actions = document.createElement('span');
		actions.className = 'll-time-actions';
		actions.append(stamp);
		if (this.time !== undefined) {
			const clear = document.createElement('button');
			clear.type = 'button';
			clear.tabIndex = -1;
			clear.className = 'll-time-clear ll-time-action';
			clear.dataset.anchorClear = 'true';
			clear.append(stampGlyph('clear'));
			actions.append(clear);
		}
		cell.append(actions);

		return cell;
	}
}

/**
 * Marks an anchored line's *number* as pressable.
 *
 * It carries `elementClass` and deliberately no `toDOM`: `lineNumbers` drops its
 * own number marker for any line whose markers include one that draws
 * (`others.some(m => m.toDOM)`), so a marker with a body here would replace the
 * line number rather than decorate it.
 *
 * It rides the `lineNumberMarkers` facet rather than `gutterLineClass`, because
 * the latter classes the matching element in *every* gutter (the timestamp cell
 * and the performer bar included) for a fact that is only about this one.
 */
const seekableLineMarker = new (class extends GutterMarker {
	override elementClass = 'll-line-seek';
})();

/**
 * The line the audio is inside, washed end to end.
 *
 * Tinting the timestamp alone asked the eye to follow four muted characters at
 * one edge of the document while reading the words at the other. The lyric gets
 * a band and its rails go yellow with it, and that is the one thing playback is
 * allowed to draw on the document: it still moves nothing.
 *
 * This is the case `gutterLineClass` is for and `seekableLineMarker` is not: the
 * row includes its line number and its timestamp cell, so classing the matching
 * element in *every* gutter is exactly the fact being stated.
 */
const currentLine = Decoration.line({ class: 'll-current-line' });

/**
 * The same line once a pause has lasted: the band fades out and only the rails
 * keep the color. The pause is the typing half of the transcription loop, so
 * the one thing that leaves is the tint sitting directly under the words being
 * worked on: the line number and the timestamp stay yellow, which is how a
 * parked tape stays findable, and the marked cell never stops being marked.
 */
const currentLineRested = Decoration.line({ class: 'll-current-line ll-current-line--rested' });

const currentLineGutterMarker = new (class extends GutterMarker {
	override elementClass = 'll-current-line-gutter';
})();

/**
 * The line a sync run has reached, which the mark follows while one is on.
 *
 * `undefined` with no run, when the mark is the playhead's; `null` before a
 * run's first tap, when nothing is being sung yet as far as the run knows. In
 * a run the taps say which line is being sung, and the saved times do not: a
 * pass over a song that already has times would otherwise light the next line
 * at its old moment, before the tap that is about to move it.
 */
export const syncRunLine = Facet.define<number | null, number | null | undefined>({
	combine: (values) => values[0]
});

function currentLineStart(state: EditorState): number | undefined {
	const run = state.facet(syncRunLine);
	if (run !== undefined) return run ?? undefined;
	const { currentFrom } = state.field(lineAnchorField);
	return currentFrom === undefined ? undefined : state.doc.lineAt(currentFrom).from;
}

/** The start of the line whose nudge pair is open, if one is. */
function adjustingLineStart(state: EditorState): number | undefined {
	const { adjusting } = state.field(lineAnchorField);
	if (adjusting === undefined) return undefined;
	return state.doc.lineAt(Math.min(adjusting, state.doc.length)).from;
}

/**
 * Printed as pressed, the action tray's idiom (`EditorActions.svelte`).
 *
 * The gutters are pointer-only surfaces (CodeMirror holds them `aria-hidden`
 * and nothing in them may pretend otherwise), so the shared box these captions
 * feed is the one place their keyboard equivalents are ever named on screen.
 * The commands themselves announce, but an announcement is feedback for a press
 * already made, not how anybody discovers the key.
 */
const mac = 'navigator' in globalThis && /Mac|iPhone|iPad|iPod/iu.test(navigator.platform);
const anchorKeystroke = mac ? '⌃⌥M' : 'Ctrl+Alt+M';
const seekKeystroke = mac ? '⌃⌥⏎' : 'Ctrl+Alt+Enter';

/**
 * The control under a pointer event in the timestamp column, and what the
 * shared box should say about it.
 *
 * Delegated off the gutter rather than attached per cell, because the column
 * rebuilds whenever the playhead crosses a line: a listener pair tied to one
 * element would be orphaned mid-hover. These are the native `title`s the cells
 * used to carry, moved into the box every named control uses, plus the one fact
 * a `title` never held: the keystroke that does the same thing without aiming.
 * Everything is read off the element itself, never off editor state, so a hover
 * cannot disagree with the cell it is over.
 *
 * **The keystroke is named only on the caret's own line.** `Ctrl-Alt-Enter` and
 * `Ctrl-Alt-M` act on the line the caret is in, and a cell is any line the
 * pointer happens to cross, so on every other row the caption promised "the
 * keystroke that does the same thing" and delivered an action somewhere the
 * user was not looking, which was reported exactly that way. Hovering your own
 * line's cell is also the moment the disclosure is true *and* wanted: the
 * keyboard flow these keys serve is replay-and-restamp of the line being
 * worked on. `highlightActiveLineGutter` marks the row in every gutter, so the
 * class is the same field the commands answer from, read off the DOM.
 */
function onCaretLine(node: Element): boolean {
	return node.closest('.cm-gutterElement')?.classList.contains('cm-activeLineGutter') === true;
}

function timeGutterHint(
	event: Event
): { node: Element; label: string; shortcut?: string } | undefined {
	const target = event.target instanceof Element ? event.target : null;
	const seek = target?.closest<HTMLElement>('[data-anchor-seek]');
	if (seek) {
		// A copied time says what it is and what makes it stop being one, on
		// the control that does it: playing from here is hearing it.
		const play = `Play from ${formatAnchorTime(Number(seek.dataset.anchorSeek))}`;
		return {
			node: seek,
			label:
				seek.dataset.anchorDerived === 'true'
					? `${play}. Copied from a linked section, not played yet`
					: play,
			shortcut: onCaretLine(seek) ? seekKeystroke : undefined
		};
	}
	const nudge = target?.closest<HTMLElement>('[data-anchor-nudge]');
	if (nudge) {
		return {
			node: nudge,
			label: `${anchorNudgeSeconds}s ${Number(nudge.dataset.anchorNudge) < 0 ? 'earlier' : 'later'}`
		};
	}
	const clear = target?.closest<HTMLElement>('[data-anchor-clear]');
	if (clear) return { node: clear, label: 'Delete this line’s timing' };
	const stamp = target?.closest<HTMLElement>('[data-anchor-stamp]');
	if (!stamp) return undefined;
	// The pencil opens the ± pair, and re-stamping a timed line is `Ctrl-Alt-M`'s
	// own press: different writes, so the pencil names no keystroke it does not
	// perform. Only the pin, whose press *is* the pointer's `Ctrl-Alt-M`, teaches
	// it.
	return stamp.dataset.anchored === 'true'
		? { node: stamp, label: 'Adjust this line’s time' }
		: {
				node: stamp,
				label: 'Anchor this line',
				shortcut: onCaretLine(stamp) ? anchorKeystroke : undefined
			};
}

/** Show whatever the pointer is over; stand down for everything else. */
function timeGutterHintOver(_view: EditorView, _line: BlockInfo, event: Event): boolean {
	const hint = timeGutterHint(event);
	if (hint) showControlHint(hint.node, { label: hint.label, shortcut: hint.shortcut });
	return false;
}

/** Release only on a true leave: crossing into a child is not one. */
function timeGutterHintOut(_view: EditorView, _line: BlockInfo, event: Event): boolean {
	const hint = timeGutterHint(event);
	if (!hint) return false;
	const related = event instanceof MouseEvent ? event.relatedTarget : null;
	if (related instanceof Node && hint.node.contains(related)) return false;
	releaseControlHint(hint.node);
	return false;
}

/**
 * Names an anchored line's number, and the keystroke that plays without aiming.
 *
 * The number is the second way to play a line, and its whole affordance was a
 * cursor change, which answers on some rows and silently not on others, and is
 * the faintest signal in the editor. `seekableLineMarker` is an `elementClass`
 * with deliberately no DOM of its own, so there is nothing for an attachment to
 * hold; the hover is delegated off the gutter exactly as the timestamp column's
 * is, and the class (computed from the same field the press answers from) is
 * what says a row is pressable at all.
 */
export function anchorHintsOnLineNumbers() {
	const hintedCell = (event: Event) =>
		event.target instanceof Element
			? event.target.closest('.ll-line-seek, .ll-linked-change')
			: null;
	return {
		mouseover: (_view: EditorView, _line: BlockInfo, event: Event): boolean => {
			const cell = hintedCell(event);
			if (!cell) return false;
			// The dot a linked edit leaves (`linked-edit.ts`) has no words of its own.
			// The press clears it before the number plays again.
			if (cell.classList.contains('ll-linked-change'))
				showControlHint(cell, {
					label: 'Changed by your edit in a linked section',
					note: 'Click to clear.'
				});
			else
				showControlHint(cell, {
					label: 'Play from this line',
					// Only on the caret's own line, `timeGutterHint`'s rule: `Ctrl-Alt-Enter`
					// plays the caret's line, and this cell is any line.
					shortcut: cell.classList.contains('cm-activeLineGutter') ? seekKeystroke : undefined
				});
			return false;
		},
		mouseout: (_view: EditorView, _line: BlockInfo, event: Event): boolean => {
			const cell = hintedCell(event);
			if (!cell) return false;
			const related = event instanceof MouseEvent ? event.relatedTarget : null;
			if (related instanceof Node && cell.contains(related)) return false;
			releaseControlHint(cell);
			return false;
		}
	};
}

/**
 * Play from a line by pressing its number.
 *
 * The line number is a wider, always-drawn target than a timestamp that is four
 * characters of muted text, and it is on the side of the document the eye is
 * already using to find a line. It is safe to make it seek for the same reason
 * the timestamp is: a gutter sits outside `.cm-content`, so a press there never
 * places a caret, and the rule that keeps seeking out of the text (clicking a
 * line is how a caret is placed, and is the most frequent gesture in the editor)
 * does not reach here.
 *
 * It answers only on a line that has a time. Returning false leaves the press
 * unclaimed, and only anchored lines are given the pointer cursor, because an
 * affordance that works on some rows and silently not on others is worse than no
 * affordance at all.
 */
export function anchorSeekOnLineNumber(
	options: LineAnchorOptions
): (view: EditorView, line: BlockInfo, event: Event) => boolean {
	return (view, line) => {
		// A press is a control the user has finished asking about, the rule the
		// attachment's own click listener states, kept by hand here because the
		// hover is delegated.
		hideControlHint();
		const time = anchorTimeAt(view.state, line.from);
		if (time === undefined) return false;
		options.onSeek(time);
		return true;
	};
}

/**
 * One half of the nudge pair, as a character rather than a drawn glyph.
 *
 * `−` and `+` are one `ch` each in the gutter's mono font, which is what keeps
 * the open cell inside the width every row already reserves.
 */
function nudgeButton(direction: 1 | -1): HTMLButtonElement {
	const button = document.createElement('button');
	button.type = 'button';
	button.tabIndex = -1;
	button.className = `ll-time-nudge ll-time-nudge--${direction < 0 ? 'back' : 'on'}`;
	button.textContent = direction < 0 ? '−' : '+';
	button.dataset.anchorNudge = String(direction);
	return button;
}

/** Timing controls: stamp, edit, and delete. */
function stampGlyph(anchored: boolean | 'clear'): SVGElement {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.setAttribute('viewBox', '0 0 16 16');
	svg.setAttribute('width', '13');
	svg.setAttribute('height', '13');
	svg.setAttribute('fill', 'none');
	svg.setAttribute('stroke', 'currentColor');
	svg.setAttribute('stroke-width', '1.5');
	svg.setAttribute('stroke-linecap', 'round');
	svg.setAttribute('stroke-linejoin', 'round');
	const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
	path.setAttribute(
		'd',
		anchored === 'clear'
			? 'M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.5 9h7l.5-9M6.5 7v4M9.5 7v4'
			: anchored
				? 'm10 2.5 3.5 3.5-8 8H2v-3.5Z'
				: 'M8 3.5v9M3.5 8h9'
	);
	svg.append(path);
	return svg;
}

function rangesForLines(doc: Text, times: ReadonlyMap<number, number>): RangeSet<AnchorValue> {
	const ranges: Range<AnchorValue>[] = [];
	for (const [lineNumber, time] of [...times].sort(([left], [right]) => left - right)) {
		const line = doc.line(lineNumber);
		ranges.push(new AnchorValue(time).range(line.from, line.to));
	}
	return RangeSet.of(ranges, true);
}

function anchorsFromLines(
	state: EditorState,
	anchors: readonly LineAnchor[]
): RangeSet<AnchorValue> {
	const times = new Map<number, number>();
	for (const anchor of [...anchors].sort((left, right) => left.line - right.line)) {
		if (
			!Number.isInteger(anchor.line) ||
			anchor.line < 1 ||
			anchor.line > state.doc.lines ||
			!Number.isFinite(anchor.time) ||
			anchor.time < 0 ||
			times.has(anchor.line)
		) {
			continue;
		}
		times.set(anchor.line, anchor.time);
	}
	return rangesForLines(state.doc, times);
}

/** The set a history step remembered, re-seated on the lines its positions now sit in. */
function anchorsFromPositions(
	state: EditorState,
	anchors: readonly { pos: number; time: number }[]
): RangeSet<AnchorValue> {
	const times = new Map<number, number>();
	for (const anchor of anchors) {
		const line = state.doc.lineAt(Math.min(Math.max(anchor.pos, 0), state.doc.length)).number;
		const existing = times.get(line);
		if (existing === undefined || anchor.time < existing) times.set(line, anchor.time);
	}
	return rangesForLines(state.doc, times);
}

/** The first of `count` ordered items that `reached` accepts, or `count`. */
function firstIndex(count: number, reached: (index: number) => boolean): number {
	let low = 0;
	let high = count;
	while (low < high) {
		const middle = (low + high) >>> 1;
		if (reached(middle)) high = middle;
		else low = middle + 1;
	}
	return low;
}

/**
 * A change set read once, so that each anchor finds its own changes by binary
 * search. `ChangeSet` answers every question by walking from the start of the
 * document, and Replace all in a timed song asks for every line about
 * thousands of changes.
 */
class IndexedChanges {
	/** Every change on its own, which is how `ChangeDesc.mapPos` reads them. */
	private readonly changes: { fromA: number; toA: number; fromB: number; toB: number }[] = [];
	/** The same changes with adjacent ones joined, and the text each run inserted. */
	private readonly runs: { fromA: number; toA: number; fromB: number; inserted: Text }[] = [];

	constructor(changes: ChangeSet) {
		changes.iterChangedRanges((fromA, toA, fromB, toB) => {
			this.changes.push({ fromA, toA, fromB, toB });
		}, true);
		changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
			this.runs.push({ fromA, toA, fromB, inserted });
		});
	}

	/** What `ChangeDesc.mapPos` answers. */
	mapPos(pos: number, assoc: 1 | -1): number {
		let index = firstIndex(this.changes.length, (at) => this.changes[at]!.toA >= pos);
		for (; index < this.changes.length; index += 1) {
			const { fromA, toA, fromB, toB } = this.changes[index]!;
			if (fromA > pos) break;
			if (toA > pos || (assoc < 0 && fromA === toA)) {
				return pos === fromA || assoc < 0 ? fromB : toB;
			}
		}
		const before = this.changes[index - 1];
		return before ? before.toB + (pos - before.toA) : pos;
	}

	/** Whether the text on both sides of `pos` went in one change (`MapMode.TrackDel`). */
	deletesAround(pos: number): boolean {
		const change =
			this.changes[firstIndex(this.changes.length, (at) => this.changes[at]!.toA > pos)];
		return change !== undefined && change.fromA < pos;
	}

	/** The run of changes that overlaps a range, when exactly one does. */
	onlyRunOver(from: number, to: number) {
		const index = firstIndex(this.runs.length, (at) => this.runs[at]!.toA > from);
		const run = this.runs[index];
		const next = this.runs[index + 1];
		return run && run.fromA < to && !(next && next.fromA < to) ? run : undefined;
	}
}

/**
 * Drop the anchors whose line was wholly erased, and map the start of the rest.
 *
 * Mapping cannot answer this on its own, and the reason is worth keeping: after
 * a line is deleted its anchor and the following line's anchor both land on the
 * same line, which is *also* exactly what happens when backspace merges two
 * lines. The two are indistinguishable from the result and want opposite
 * answers (the deleted line's anchor should go, the merged line's earlier
 * anchor should stay), so only the change set can separate them.
 *
 * `touchesRange` is the obvious tool and the wrong one. Its `'cover'` verdict is
 * strict on both sides (`pos < from && end > to`), and deleting a line produces
 * a change that starts *at* the anchor's own `from`, so it answers `true` like
 * any ordinary edit. What actually distinguishes the two is whether the line's
 * span survived: map its start forward and its end backward, and if they meet,
 * every character the anchor described is gone.
 *
 * The `to > from` guard is for an anchor on an empty line, whose span is a point
 * and would otherwise always look collapsed. Those go when the text around them does.
 */
function dropErasedAnchors(
	anchors: RangeSet<AnchorValue>,
	changes: IndexedChanges
): { pos: number; time: number }[] {
	const survivors: { pos: number; time: number }[] = [];
	const cursor = anchors.iter();
	while (cursor.value) {
		const pos = changes.mapPos(cursor.from, 1);
		const erased =
			cursor.to > cursor.from
				? pos >= changes.mapPos(cursor.to, -1)
				: changes.deletesAround(cursor.from);
		if (!erased) survivors.push({ pos, time: cursor.value.time });
		cursor.next();
	}
	return survivors;
}

/**
 * The lines a change set rewrote in place, each with the time it carried.
 *
 * A replacement covering a line's whole span reads as erasure to the collapse
 * test above, and for a deleted line that is the right answer. But an edit can
 * cover every character of a line without removing the line. Wrapping a lyric in performer tags replaces `Gamma` with
 * `<i>Gamma</i>` (no shared first or last character, so even the narrowed
 * edit spans the whole line), and a wrapper closed several lines down arrives
 * as one change spanning every line between. Assigning performers to a
 * selection therefore silently cleared its timestamps.
 *
 * The line survived exactly when the change adds and removes no line break:
 * then the k-th line of what was deleted is the k-th line of what was
 * inserted, and the anchor's time still belongs to it. These times only fill
 * lines the mapped set left bare, so nothing here overrides an anchor the
 * ordinary pipeline kept, and a change that leaves the line with no text is
 * not rescued, because deleting every word of a line stays what it always
 * was: the end of that anchor.
 */
function rescueRewrittenLines(
	anchors: RangeSet<AnchorValue>,
	{ startDoc, doc }: Edit,
	changes: IndexedChanges
): Map<number, number> {
	const rescued = new Map<number, number>();
	const cursor = anchors.iter();
	while (cursor.value) {
		const { from, to, value } = cursor;
		const overlap = changes.onlyRunOver(from, to);
		if (overlap) {
			const removedBreaks =
				startDoc.lineAt(overlap.toA).number - startDoc.lineAt(overlap.fromA).number;
			if (removedBreaks === overlap.inserted.lines - 1) {
				// A line whose start the change never reached keeps it in place;
				// one swallowed whole re-seats on its ordinal line of the insert.
				const point =
					from < overlap.fromA
						? changes.mapPos(from, 1)
						: overlap.fromB +
							overlap.inserted.line(
								startDoc.lineAt(from).number - startDoc.lineAt(overlap.fromA).number + 1
							).from;
				const line = doc.lineAt(Math.min(point, doc.length));
				if (line.length > 0) {
					const existing = rescued.get(line.number);
					if (existing === undefined || value.time < existing) {
						rescued.set(line.number, value.time);
					}
				}
			}
		}
		cursor.next();
	}
	return rescued;
}

/**
 * Re-seat every anchor on the line it now covers, one anchor per line.
 *
 * Mapping keeps an anchor with its text but not necessarily flush with the
 * line's bounds, and it cannot prevent two anchors arriving on one line: press
 * backspace at the start of a line and two of them merge along with the text.
 * Where that happens the earlier time wins, because the merged line begins with
 * the earlier line's words and that is the moment its audio starts.
 *
 * `fills` are the rescued in-place rewrites, and they only land on lines the
 * mapped anchors left bare.
 */
function normalize(
	doc: Text,
	anchors: readonly { pos: number; time: number }[],
	fills: ReadonlyMap<number, number>
): RangeSet<AnchorValue> {
	const times = new Map<number, number>();
	for (const { pos, time } of anchors) {
		const lineNumber = doc.lineAt(pos).number;
		const existing = times.get(lineNumber);
		if (existing === undefined || time < existing) {
			times.set(lineNumber, time);
		}
	}
	for (const [lineNumber, time] of fills) {
		if (!times.has(lineNumber)) {
			times.set(lineNumber, time);
		}
	}
	return rangesForLines(doc, times);
}

/**
 * One edit as carrying a set through it needs it: the document either side
 * and the changes between. A transaction is one, and so is its inverse, which
 * is how `undoCarriesBack` asks what undo would do before there is an undo.
 */
interface Edit {
	startDoc: Text;
	changes: ChangeSet;
	doc: Text;
}

function editOf(transaction: Transaction): Edit {
	return {
		startDoc: transaction.startState.doc,
		changes: transaction.changes,
		doc: transaction.newDoc
	};
}

/** A set of anchors as an edit leaves it: erased lines dropped, the rest re-seated. */
function carryThrough(anchors: RangeSet<AnchorValue>, edit: Edit): RangeSet<AnchorValue> {
	if (anchors.size === 0) return anchors;
	const changes = new IndexedChanges(edit.changes);
	return normalize(
		edit.doc,
		dropErasedAnchors(anchors, changes),
		rescueRewrittenLines(anchors, edit, changes)
	);
}

/** The anchor whose line contains `pos`, if there is one. */
function anchorOnLine(
	state: EditorState,
	anchors: RangeSet<AnchorValue>,
	pos: number
): { from: number; time: number } | undefined {
	const line = state.doc.lineAt(pos);
	let found: { from: number; time: number } | undefined;
	anchors.between(line.from, line.to, (from, _to, value) => {
		found = { from, time: value.time };
		return false;
	});
	return found;
}

function withAnchor(
	state: EditorState,
	anchors: RangeSet<AnchorValue>,
	pos: number,
	time: number
): RangeSet<AnchorValue> {
	const line = state.doc.lineAt(pos);
	const existing = anchorOnLine(state, anchors, pos);
	return anchors.update({
		filter: (from) => from !== (existing?.from ?? -1),
		add: [new AnchorValue(time).range(line.from, line.to)],
		sort: true
	});
}

/**
 * Which anchor the playhead is inside.
 *
 * An anchor owns the audio from its own time until the next anchor's, so this
 * is the last anchor at or before the playhead, not the nearest one, which
 * would jump the marker forward halfway through a line.
 */
function currentAnchorFrom(
	anchors: RangeSet<AnchorValue>,
	playhead: number | undefined
): number | undefined {
	if (playhead === undefined) return undefined;
	let best: { from: number; time: number } | undefined;
	const cursor = anchors.iter();
	while (cursor.value) {
		if (cursor.value.time <= playhead && (!best || cursor.value.time >= best.time)) {
			best = { from: cursor.from, time: cursor.value.time };
		}
		cursor.next();
	}
	return best?.from;
}

function derive(
	anchors: RangeSet<AnchorValue>,
	playhead: number | undefined,
	adjusting: number | undefined
): LineAnchorState {
	return {
		anchors,
		playhead,
		playing: true,
		washRested: false,
		currentFrom: currentAnchorFrom(anchors, playhead),
		derived: RangeSet.empty,
		listening: undefined,
		adjusting
	};
}

/**
 * Whether a whole set carried by this transaction (`setLineAnchorsEffect`) is
 * a set arriving from somewhere else: the draft being read back, which stays
 * out of history, or a format switch, which replaces every line.
 */
function setArrives(transaction: Transaction): boolean {
	return (
		transaction.annotation(Transaction.addToHistory) === false ||
		profileForState(transaction.startState) !== profileForState(transaction.state)
	);
}

export const lineAnchorField = StateField.define<LineAnchorState>({
	create: () => derive(RangeSet.empty, undefined, undefined),
	update(value, transaction) {
		let anchors = transaction.docChanged
			? carryThrough(value.anchors, editOf(transaction))
			: value.anchors;
		// Carried exactly as the anchors are, so a copied time and the line
		// holding it cannot drift apart under an edit.
		let derived =
			transaction.docChanged && value.derived.size > 0
				? carryThrough(value.derived, editOf(transaction))
				: value.derived;
		let playhead = value.playhead;
		let playing = value.playing;
		let washRested = value.washRested;
		// The open pair belongs to a line, so it travels with the text like an
		// anchor does, and it closes with the draft being read back.
		let adjusting =
			value.adjusting !== undefined && transaction.docChanged
				? transaction.changes.mapPos(value.adjusting)
				: value.adjusting;
		for (const effect of transaction.effects) {
			if (effect.is(setLineAnchorsEffect)) {
				anchors = anchorsFromLines(transaction.state, effect.value);
				// The marks go when the set arrives from somewhere else: a draft
				// read back, or another lyric format, whose lines are not these
				// lines. A draft with a conversion model also restates the set
				// beside every recorded step (a tap, a fill, an edit, their undo and
				// redo), in the very transaction that marks a fill's copies, and
				// that is the model following the step. Emptying there left a fill
				// on such a draft with no marks at all. A mark left on a line that
				// now holds another time is inert, so nothing needs removing.
				//
				// The open pair follows the same line: it closes when the set
				// arrives, and through a restated set it stays for as long as its
				// line holds a time, so a nudge leaves the pair for the next press.
				if (setArrives(transaction)) {
					derived = RangeSet.empty;
					adjusting = undefined;
				} else if (
					adjusting !== undefined &&
					!anchorOnLine(
						transaction.state,
						anchors,
						Math.min(adjusting, transaction.state.doc.length)
					)
				) {
					adjusting = undefined;
				}
			} else if (effect.is(markDerivedAnchorsEffect)) {
				for (const mark of effect.value) {
					derived = withAnchor(
						transaction.state,
						derived,
						Math.min(mark.pos, transaction.state.doc.length),
						mark.time
					);
				}
			} else if (effect.is(setAnchorAdjustEffect)) {
				adjusting = effect.value;
			} else if (effect.is(anchorLineEffect)) {
				anchors = withAnchor(
					transaction.state,
					anchors,
					Math.min(effect.value.pos, transaction.state.doc.length),
					effect.value.time
				);
			} else if (effect.is(clearLineAnchorEffect)) {
				const existing = anchorOnLine(
					transaction.state,
					anchors,
					Math.min(effect.value.pos, transaction.state.doc.length)
				);
				if (existing) {
					anchors = anchors.update({ filter: (from) => from !== existing.from });
					adjusting = undefined;
				}
			} else if (effect.is(clearAllLineAnchorsEffect)) {
				anchors = RangeSet.empty;
				adjusting = undefined;
			} else if (effect.is(restoreLineAnchorsEffect)) {
				anchors = anchorsFromPositions(transaction.state, effect.value);
				// The pair is a question about one time. It stays open through an
				// undone nudge, whose line is still timed, and closes when the step
				// taken back was the stamp itself.
				if (
					adjusting !== undefined &&
					!anchorOnLine(
						transaction.state,
						anchors,
						Math.min(adjusting, transaction.state.doc.length)
					)
				) {
					adjusting = undefined;
				}
			} else if (effect.is(setPlayheadEffect)) {
				playhead = effect.value;
			} else if (effect.is(setPlayingEffect)) {
				playing = effect.value;
			} else if (effect.is(setWashRestedEffect)) {
				washRested = effect.value;
			}
		}

		const currentFrom = currentAnchorFrom(anchors, playhead);
		// The rested wash belongs to one pause on one line. Playback resuming ends
		// the pause, and the mark moving means the tape was sent somewhere, a
		// paused seek included, where the wash coming back *is* the feedback for
		// where it landed. The old mark is mapped through the edit first, exactly
		// as the follow listener maps it: an edit above the marked line shifts its
		// offset without the playhead crossing anything.
		const restedFrom =
			value.currentFrom !== undefined && transaction.docChanged
				? transaction.changes.mapPos(value.currentFrom)
				: value.currentFrom;
		if (playing || playhead === undefined || currentFrom !== restedFrom) washRested = false;

		// **A copied time is heard once the tape has played half a second of its
		// line.** That is when the user can judge it: the wash is on the line and
		// the line has been sounding. A parked tape hears nothing.
		//
		// It is measured between two readings on the line and never from the
		// line's own time. A seek to an anchor can land a hair before it, which
		// puts the tape at the far end of the line above for one reading, and a
		// fill sends the tape to its last line with exactly such a seek. Read
		// against the line's time, that one reading is deep into the line above
		// and its mark went with nothing played.
		let listening = value.listening;
		const copied =
			derived.size > 0 && playing && playhead !== undefined && currentFrom !== undefined
				? anchorOnLine(transaction.state, derived, currentFrom)?.time
				: undefined;
		if (
			copied === undefined ||
			playhead === undefined ||
			currentFrom === undefined ||
			anchorOnLine(transaction.state, anchors, currentFrom)?.time !== copied
		) {
			listening = undefined;
		} else if (listening?.time !== copied || playhead < listening.since) {
			// A new stay, or the tape went back inside this one.
			listening = { time: copied, since: playhead };
		} else if (playhead - listening.since >= derivedHeardSeconds) {
			const line = transaction.state.doc.lineAt(currentFrom);
			derived = derived.update({ filter: (from) => from < line.from || from > line.to });
			listening = undefined;
		}

		// Exact time has no visual consumer here: attachment is its definedness and
		// the marked cell is `currentFrom`. Keeping the value identical within that
		// cell prevents every dependent facet from recomputing on playback ticks.
		if (
			anchors === value.anchors &&
			derived === value.derived &&
			listening === value.listening &&
			currentFrom === value.currentFrom &&
			adjusting === value.adjusting &&
			playing === value.playing &&
			washRested === value.washRested &&
			(playhead === undefined) === (value.playhead === undefined)
		) {
			return value;
		}
		return { anchors, playhead, playing, washRested, currentFrom, derived, listening, adjusting };
	}
});

/** Every anchor as a position and a time, in document order. */
function anchorPositions(anchors: RangeSet<AnchorValue>): { pos: number; time: number }[] {
	const positions: { pos: number; time: number }[] = [];
	const cursor = anchors.iter();
	while (cursor.value) {
		positions.push({ pos: cursor.from, time: cursor.value.time });
		cursor.next();
	}
	return positions;
}

/**
 * Timing is part of the editor's history: one step per change, taken back by
 * the same `Ctrl-Z` that takes back a word.
 *
 * It used to ride effects that history never saw. A tap, a nudge and a cleared
 * time could not be undone at all, and the reflex that should have undone one
 * reverted the last *text* edit instead, wherever in the document that was.
 *
 * What a step remembers is the whole set as it stood before it, not the one
 * line it touched. A linked fill writes a section in one transaction, deleting
 * every timing empties the column, and an edit can erase a timed line or merge
 * two: one rule covers all of them, and redo falls out of it, because history
 * inverts its own undo through this same function.
 *
 * A step that only carried the anchors along with the text remembers nothing,
 * and "only carried" is tested, not assumed: the set the step left is carried
 * back through the step's own inverse, exactly as undo will carry it, and the
 * step is remembered unless that gives the set it started from, every time on
 * the line it was on (`undoCarriesBack`). The times in order used to be the
 * test, and an edit can keep that list and still move a time. Backspace at the
 * start of a timed line under an untimed one merges the two, the merged line
 * holds the time from its first character, and the unmerge leaves the time on
 * the upper line. A whole song pasted over itself with another line count
 * keeps the list too, and its inverse erases every line a time was on.
 *
 * History asks only about transactions it records, so a draft being read back
 * (`setLineAnchorsEffect` with `addToHistory` off) never becomes a step.
 */
export const lineAnchorHistory = invertedEffects.of((transaction) => {
	const before = transaction.startState.field(lineAnchorField, false)?.anchors;
	const after = transaction.state.field(lineAnchorField, false)?.anchors;
	if (!before || !after || before === after) return [];
	return undoCarriesBack(before, after, transaction)
		? []
		: [restoreLineAnchorsEffect.of(anchorPositions(before))];
});

/** Whether two sets hold the same times on the same lines of one document. */
function sameAnchorSet(left: RangeSet<AnchorValue>, right: RangeSet<AnchorValue>): boolean {
	if (left === right) return true;
	if (left.size !== right.size) return false;
	const a = left.iter();
	const b = right.iter();
	while (a.value && b.value) {
		if (a.from !== b.from || a.value.time !== b.value.time) return false;
		a.next();
		b.next();
	}
	return !a.value && !b.value;
}

/**
 * Whether undoing `transaction` would, by its changes alone, turn the set it
 * left (`after`) back into the set it started from (`before`).
 *
 * Without an edit there is nothing to carry, so the two have to be the same
 * set. With one, the answer is what the field itself will compute when
 * history applies the inverse: `carryThrough` over the inverted changes.
 */
function undoCarriesBack(
	before: RangeSet<AnchorValue>,
	after: RangeSet<AnchorValue>,
	transaction: Transaction
): boolean {
	if (!transaction.docChanged) return sameAnchorSet(before, after);
	const startDoc = transaction.startState.doc;
	return sameAnchorSet(
		before,
		carryThrough(after, {
			startDoc: transaction.newDoc,
			changes: transaction.changes.invert(startDoc),
			doc: startDoc
		})
	);
}

/**
 * A copy of the anchors as they stood at some moment, for a caller that may
 * want them back. Opaque on purpose: what it holds is the field's own value,
 * and everything done with it goes through the functions below.
 *
 * Sync mode keeps one for the length of a run. A run over lines that are
 * already timed overwrites them from its first tap, and one stopped early has
 * replaced half a finished song with a second attempt nobody finished, so the
 * run remembers what it started from and the user is asked which to keep.
 */
export type LineAnchorSet = RangeSet<AnchorValue>;

export function lineAnchorSetFor(state: EditorState): LineAnchorSet {
	return state.field(lineAnchorField, false)?.anchors ?? RangeSet.empty;
}

/** Carry a held set through an edit exactly as the live one is carried. */
export function mapLineAnchorSet(set: LineAnchorSet, transaction: Transaction): LineAnchorSet {
	return transaction.docChanged ? carryThrough(set, editOf(transaction)) : set;
}

/**
 * A held set as positions, when undoing `transaction` would not carry what
 * the edit made of it (`after`) back to what it was (`before`), or
 * `undefined` when the edit's own inverse does. The same test the live set's
 * history step makes (`undoCarriesBack`), for a holder that keeps its own
 * history: an edit that erases or merges a held line shortens the set, and
 * the text coming back does not bring the held time with it.
 */
export function lineAnchorSetLostBy(
	before: LineAnchorSet,
	after: LineAnchorSet,
	transaction: Transaction
): readonly { pos: number; time: number }[] | undefined {
	return undoCarriesBack(before, after, transaction) ? undefined : anchorPositions(before);
}

/** A held set seated again from the positions `lineAnchorSetLostBy` gave. */
export function lineAnchorSetAt(
	state: EditorState,
	anchors: readonly { pos: number; time: number }[]
): LineAnchorSet {
	return anchorsFromPositions(state, anchors);
}

/**
 * How many lines of a held set no longer carry the time it holds for them:
 * retimed since, or cleared. A line the set never timed is not counted,
 * whatever it holds now, because nothing of the set's was replaced there.
 */
export function lineAnchorSetOverwritten(state: EditorState, set: LineAnchorSet): number {
	let overwritten = 0;
	const cursor = set.iter();
	while (cursor.value) {
		if (anchorTimeAt(state, Math.min(cursor.from, state.doc.length)) !== cursor.value.time) {
			overwritten += 1;
		}
		cursor.next();
	}
	return overwritten;
}

/**
 * Put a held set's times back on its own lines, as one step undo can take
 * back. A line the set never timed keeps whatever it has now: restoring what
 * was there must not delete a time written where there was none.
 */
export function restoreLineAnchorSet(
	state: EditorState,
	set: LineAnchorSet
): StateEffect<readonly { pos: number; time: number }[]> {
	const times = new Map<number, { pos: number; time: number }>();
	for (const anchor of [...anchorPositions(lineAnchorSetFor(state)), ...anchorPositions(set)]) {
		const pos = Math.min(anchor.pos, state.doc.length);
		times.set(state.doc.lineAt(pos).number, { pos, time: anchor.time });
	}
	return restoreLineAnchorsEffect.of([...times.values()]);
}

/** Whether this transaction changed the set of anchors by anything but an edit's own mapping. */
export function lineAnchorsChangedBy(transaction: Transaction): boolean {
	return (
		!transaction.docChanged &&
		transaction.startState.field(lineAnchorField, false)?.anchors !==
			transaction.state.field(lineAnchorField, false)?.anchors
	);
}

/**
 * A timing step taken back or redone shows the time it changed.
 *
 * History scrolls the caret into view after every undo, which is right for a
 * word: the caret is where the word was. A time is not where the caret is. A
 * nudge made in the column forty lines below the caret would be undone off
 * screen while the document jumped back to the caret, so the step names its own
 * place instead: the changed line nearest the caret, brought into view only if
 * it is out of it. Nearest, because a step that changed many lines (a linked
 * fill, every timing deleted) has no single place, and the one beside the caret
 * is the one that moves nothing.
 */
const revealRestoredTiming = EditorState.transactionExtender.of((transaction) => {
	if (transaction.docChanged) return null;
	const restore = transaction.effects.find((effect) => effect.is(restoreLineAnchorsEffect));
	if (!restore) return null;
	const before = anchorPositions(transaction.startState.field(lineAnchorField).anchors);
	const key = (anchor: { pos: number; time: number }) => `${anchor.pos}:${anchor.time}`;
	const was = new Set(before.map(key));
	const becomes = new Set(restore.value.map(key));
	const changed = [
		...before.filter((anchor) => !becomes.has(key(anchor))),
		...restore.value.filter((anchor) => !was.has(key(anchor)))
	];
	if (changed.length === 0) return null;
	const caret = transaction.newSelection.main.head;
	const nearest = changed.reduce((best, anchor) =>
		Math.abs(anchor.pos - caret) < Math.abs(best.pos - caret) ? anchor : best
	);
	return {
		effects: EditorView.scrollIntoView(Math.min(nearest.pos, transaction.newDoc.length), {
			y: 'nearest'
		})
	};
});

/** Whether there is audio behind this document at all. */
function hasAudio(state: EditorState): boolean {
	return state.field(lineAnchorField, false)?.playhead !== undefined;
}

/** Every anchor, as line numbers, ready to be written down. */
export function lineAnchorsFor(state: EditorState): LineAnchor[] {
	const field = state.field(lineAnchorField, false);
	if (!field) return [];
	const anchors: LineAnchor[] = [];
	const cursor = field.anchors.iter();
	while (cursor.value) {
		anchors.push({ line: state.doc.lineAt(cursor.from).number, time: cursor.value.time });
		cursor.next();
	}
	return anchors;
}

/** The time anchored to the line containing `pos`, if any. */
export function anchorTimeAt(state: EditorState, pos: number): number | undefined {
	const field = state.field(lineAnchorField, false);
	if (!field) return undefined;
	return anchorOnLine(state, field.anchors, pos)?.time;
}

/**
 * Whether the line containing `pos` carries a time copied from a linked
 * section that has not been heard or rewritten since.
 */
export function anchorDerivedAt(state: EditorState, pos: number): boolean {
	const field = state.field(lineAnchorField, false);
	if (!field || field.derived.size === 0) return false;
	const time = anchorOnLine(state, field.anchors, pos)?.time;
	return time !== undefined && anchorOnLine(state, field.derived, pos)?.time === time;
}

/** Whether the line containing `pos` already carries an anchor. */
export function hasAnchorAt(state: EditorState, pos: number): boolean {
	return anchorTimeAt(state, pos) !== undefined;
}

/**
 * The nearest anchored time at or above the line containing `pos`.
 *
 * `Ctrl-Alt-Enter`'s question. Answering only for the caret's own line made
 * the chord a refusal on most of a part-timed song: the caret is usually a
 * line or two past the last timed line, and "play the passage I am in" is what
 * the press means. The nearest anchor above is that passage's own start: the
 * same reading the marked cell gives the playhead, from the other direction.
 */
export function anchorTimeAtOrAbove(state: EditorState, pos: number): number | undefined {
	const field = state.field(lineAnchorField, false);
	if (!field) return undefined;
	const line = state.doc.lineAt(pos);
	let time: number | undefined;
	// In position order, so the last hit is the nearest line at or above.
	field.anchors.between(0, line.to, (_from, _to, value) => {
		time = value.time;
	});
	return time;
}

/**
 * Where the line being timed sits in the viewport once the document is moving.
 *
 * A third from the top: far enough down that the lines already timed stay
 * readable above it, and high enough that the two thirds below show what is
 * coming, which is what the user is reading ahead into while they wait for the
 * next line to start.
 */
const readingLineFraction = 1 / 3;

/**
 * Park the line being timed at the reading line.
 *
 * Every advance targets the third, wherever the run started. It used to leave the
 * caret alone anywhere between the top and the reading line, so a run resumed
 * mid-song never came down to it: the caret just sat wherever the document
 * happened to be scrolled. Near the top of the document the browser clamps the
 * negative target away at zero, which is the behaviour that band was really
 * providing.
 *
 * `scrollTo` rather than `scrollIntoView`, because CodeMirror's own scroll is a
 * nearest-edge nudge with no notion of a fixed reading position. Smooth, because
 * the document moving a line at a time under someone reading along is easier to
 * follow than a jump: a new `scrollTo` supersedes an in-flight one, so taps
 * faster than the animation just retarget it, and each tap recomputes from live
 * positions so any mid-animation drift corrects itself on the next one.
 *
 * `lineBlockAt` rather than `coordsAtPos`, because the target is routinely not
 * on screen: a seek across the song marks a line far outside the rendered
 * viewport, and `coordsAtPos` answers null there, which made the follow silently
 * do nothing for exactly the jumps most worth following. The block's estimated
 * top is near enough: CodeMirror re-measures as the scroll brings the region in,
 * and the next mark movement recomputes from the corrected layout.
 */
export function holdReadingLine(view: EditorView, pos: number): void {
	const scroller = view.scrollDOM;
	const to =
		view.lineBlockAt(pos).top +
		view.documentPadding.top -
		scroller.clientHeight * readingLineFraction;
	tweenScroll(scroller, to);
}

/** Roughly one line's worth of travel, eased. */
const readingScrollMs = 380;

/** `cubic-bezier(0.65, 0, 0.35, 1)`, the standard ease-in-out, solved directly. */
function easeInOutCubic(t: number): number {
	return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

let running: { scroller: Element; frame: number } | undefined;

/**
 * Scroll on an eased curve instead of `behavior: 'smooth'`.
 *
 * The native smooth scroll has no easing control and restarts abruptly when a
 * new target arrives, which is what made following the playhead read as a series
 * of jerks rather than one movement. This starts from wherever the scroller is,
 * so a retarget mid-flight continues from the current position.
 */
function tweenScroll(scroller: HTMLElement, to: number): void {
	if (running) cancelAnimationFrame(running.frame);
	running = undefined;

	const from = scroller.scrollTop;
	const distance = to - from;
	if (prefersReducedMotion() || Math.abs(distance) < 1) {
		scroller.scrollTop = to;
		return;
	}

	const start = performance.now();
	const step = (now: number) => {
		const progress = Math.min(1, (now - start) / readingScrollMs);
		scroller.scrollTop = from + distance * easeInOutCubic(progress);
		if (progress < 1) running = { scroller, frame: requestAnimationFrame(step) };
		else running = undefined;
	};
	running = { scroller, frame: requestAnimationFrame(step) };
}

/**
 * Close the nudge pair on a press anywhere else.
 *
 * The same rule every transient surface in the workbench follows, and the same
 * two decisions behind `dismissOnOutside`: `pointerdown` in the capture phase,
 * because waiting for `click` leaves the pair up through the press and the
 * bubble phase never arrives for a press CodeMirror cancels; and nothing here
 * moves focus, because the press has already said where the user is going.
 *
 * It listens on the document rather than the editor, since most of what is
 * "anywhere else" (the panel, the toolbar, the transport) is outside it. The
 * cell's own two controls are exempt: the pair has to survive being pressed, and
 * the pencil is its own way back out.
 */
const dismissAdjustOnOutside = ViewPlugin.fromClass(
	class {
		constructor(private readonly view: EditorView) {
			document.addEventListener('pointerdown', this.onPointerDown, true);
		}

		private readonly onPointerDown = (event: PointerEvent): void => {
			if (this.view.state.field(lineAnchorField).adjusting === undefined) return;
			const target = event.target instanceof Element ? event.target : null;
			if (target?.closest('[data-anchor-nudge],[data-anchor-stamp]')) return;
			this.view.dispatch({ effects: setAnchorAdjustEffect.of(undefined) });
		};

		destroy(): void {
			document.removeEventListener('pointerdown', this.onPointerDown, true);
		}
	}
);

/**
 * How long a pause lasts before the wash rests.
 *
 * Long enough that the pause half of the listen–pause–type loop does not
 * flicker the band on every stop-and-resume; short enough that the tint is
 * gone by the time typing is properly under way. Exported for the test that
 * pins it, which cannot assert "a short time" without knowing how short.
 */
export const washRestDelayMs = 2000;

/**
 * Count the pause down, and say so when it lasts.
 *
 * The timer lives out here because a field cannot count time; everything else
 * about the rested wash (every way it comes back) is the field's own rule.
 * The countdown belongs to one pause on one line: playback resuming or the
 * mark moving cancels it, and the mark moving *while paused* restarts it, so a
 * paused seek shows the band on the line it landed on and then rests it again.
 */
const restWashAfterPause = ViewPlugin.fromClass(
	class {
		private timer: number | undefined;

		constructor(private readonly view: EditorView) {}

		update(update: ViewUpdate): void {
			const before = update.startState.field(lineAnchorField);
			const after = update.state.field(lineAnchorField);
			const counting =
				after.playhead !== undefined &&
				!after.playing &&
				after.currentFrom !== undefined &&
				!after.washRested;
			if (!counting) {
				this.clear();
				return;
			}
			// The same pause on the same line keeps its countdown, mapped through
			// the edit for the follow listener's reason, so typing above the marked
			// line does not hand the pause a fresh delay.
			const beforeFrom =
				before.currentFrom === undefined ? undefined : update.changes.mapPos(before.currentFrom);
			const wasCounting = before.playhead !== undefined && !before.playing && !before.washRested;
			if (this.timer !== undefined && wasCounting && after.currentFrom === beforeFrom) return;
			this.clear();
			this.timer = window.setTimeout(() => {
				this.timer = undefined;
				// Re-read at the moment of firing: a resume the plugin has not been
				// updated for yet must not put a running tape's wash to rest.
				const field = this.view.state.field(lineAnchorField);
				if (
					field.playhead === undefined ||
					field.playing ||
					field.currentFrom === undefined ||
					field.washRested
				) {
					return;
				}
				this.view.dispatch({ effects: setWashRestedEffect.of(true) });
			}, washRestDelayMs);
		}

		private clear(): void {
			if (this.timer !== undefined) {
				window.clearTimeout(this.timer);
				this.timer = undefined;
			}
		}

		destroy(): void {
			this.clear();
		}
	}
);

interface LineAnchorOptions {
	/**
	 * Seek the audio. Called only from a press on a timestamp, never from a caret
	 * move, a click in the text, or a selection.
	 */
	onSeek(time: number): void;
	/**
	 * The moment the audio is at, or undefined when nothing is attached.
	 *
	 * Read from a press on the column's stamp control, so it must never throw.
	 */
	currentTime(): number | undefined;
	/**
	 * The set of anchors changed, so the shell can write them down.
	 *
	 * No anchor is ever a side effect of typing, and none of the three ways one
	 * is set changes any text: a sync tap writes an anchor and moves the caret,
	 * and `Ctrl-Alt-M` and this column's own control move nothing. A shell that
	 * saved only on a document change would therefore lose every anchor there is.
	 */
	onAnchorsChanged?(): void;
}

const remeasureWithColumn = Decoration.set(Decoration.line({}).range(0));

/**
 * The timestamp column, on the far side of the text.
 *
 * It is the whole of what line anchoring draws. There was a dot in a left gutter
 * before this, and it lost on both counts: the left side already carries line
 * numbers and the performer voice bars, so a third lane crowded it, and a dot
 * says only *that* a line is anchored, never to when. A column of times says
 * both, and it is where the eye already goes to check timings.
 *
 * It draws whenever audio is attached, anchors or not, because an empty cell that
 * offers a control on hover is how anyone discovers that lines can be anchored at
 * all. With no audio there is nothing to anchor to, and the column goes entirely.
 *
 * Nothing here scrolls, focuses, or moves the selection. A press on a timestamp
 * moves the audio and only the audio: clicking a line is how a caret is placed
 * and is the most frequent gesture in the editor, so seeking lives in the gutter
 * where no ordinary click can reach it.
 */
export function lineAnchors(options: LineAnchorOptions): Extension {
	return [
		lineAnchorField,
		lineAnchorHistory,
		revealRestoredTiming,
		dismissAdjustOnOutside,
		// A class on the editor rather than a reconfigured gutter: attachment flips
		// rarely and a compartment swap would rebuild the gutter's DOM, while a
		// class costs one attribute and lets CSS collapse the column.
		EditorView.editorAttributes.of((view) =>
			hasAudio(view.state) ? { class: 'll-has-audio' } : null
		),
		// The column narrows the text, so lines can wrap or unwrap. CodeMirror
		// reads line heights again when the content is redrawn or grows, and a
		// class does neither when the lyrics are shorter than the sheet: every
		// number and time below the wrap sat a row high until the next click.
		// This draws nothing; a decoration changing is what makes it measure.
		EditorView.decorations.compute([lineAnchorField], (state) =>
			hasAudio(state) ? remeasureWithColumn : Decoration.none
		),
		// Which line numbers are pressable. Gated on there being audio at all, so
		// the cursor never promises a seek a draft with no song cannot perform.
		lineNumberMarkers.compute([lineAnchorField], (state) => {
			const field = state.field(lineAnchorField);
			if (field.playhead === undefined) return RangeSet.empty;
			const marks: Range<GutterMarker>[] = [];
			const cursor = field.anchors.iter();
			while (cursor.value) {
				marks.push(seekableLineMarker.range(cursor.from));
				cursor.next();
			}
			return RangeSet.of(marks, true);
		}),
		EditorView.decorations.compute([lineAnchorField, syncRunLine], (state) => {
			const from = currentLineStart(state);
			if (from === undefined) return Decoration.none;
			const rested = state.field(lineAnchorField).washRested;
			return Decoration.set((rested ? currentLineRested : currentLine).range(from));
		}),
		restWashAfterPause,
		gutterLineClass.compute([lineAnchorField, syncRunLine], (state) => {
			const from = currentLineStart(state);
			return from === undefined ? RangeSet.empty : RangeSet.of(currentLineGutterMarker.range(from));
		}),
		// The playhead moving onto another anchored line pulls the document with it,
		// parked at the same reading line sync mode uses. This is the one thing
		// playback is allowed to do to the document outside sync mode, and it is
		// keyed on `currentFrom` (the marked line), so a tick that stays inside one
		// line costs nothing.
		followPlayheadField,
		EditorView.updateListener.of((update) => {
			if (!update.state.field(followPlayheadField)) return;
			if (update.state.facet(suppressPlayheadFollow)) return;
			const before = update.startState.field(lineAnchorField).currentFrom;
			const after = update.state.field(lineAnchorField).currentFrom;
			if (after === undefined) return;
			// `currentFrom` is an offset, and an edit above the marked line shifts
			// every offset below it, so the raw values differ on a keystroke that
			// moved no mark at all, and comparing them scrolled the document under
			// someone typing. Map the old position through the edit first: a mark
			// that only travelled with the text is not the playhead crossing lines.
			const mapped = before === undefined ? undefined : update.changes.mapPos(before);
			if (after !== mapped) holdReadingLine(update.view, after);
		}),
		EditorView.updateListener.of((update) => {
			// A restore is the draft being read back, not a change worth writing. Left
			// in, opening a draft would schedule a save of what had just been loaded.
			// It is told from every other use of the effect by staying out of history:
			// an undo or a redo that puts a set back is a change, and what is saved
			// has to follow it.
			const restoring = update.transactions.some(
				(transaction) =>
					transaction.annotation(Transaction.addToHistory) === false &&
					transaction.effects.some((effect) => effect.is(setLineAnchorsEffect))
			);
			if (restoring) return;
			if (
				update.startState.field(lineAnchorField).anchors !==
				update.state.field(lineAnchorField).anchors
			) {
				options.onAnchorsChanged?.();
			}
		}),
		gutter({
			class: 'll-time-gutter',
			side: 'after',
			// `lineMarker` rather than a marker `RangeSet`, because every line gets a
			// cell: an unanchored one is an empty slot holding the column's width
			// and offering the control that fills it.
			lineMarker: (view, line) => {
				const field = view.state.field(lineAnchorField);
				if (field.playhead === undefined) return null;
				const found = anchorOnLine(view.state, field.anchors, line.from);
				// A line that will never be timed is drawn nothing: no dash, and no
				// control to time it with. The dash means "a value goes here and is not
				// set yet", which is false on a blank line and on a section header, and
				// it cost a real bug, because an untimed lyric line wore the same mark as
				// the structure around it and read as finished work. A cell still draws
				// where a time exists, since `Ctrl-Alt-M` may put one anywhere and a
				// deliberate anchor must not vanish.
				if (
					found === undefined &&
					!isStampableLine(
						view.state.doc.lineAt(line.from),
						view.state.doc,
						profileForState(view.state)
					)
				) {
					return null;
				}
				return new TimeGutterMarker(
					found?.time,
					found !== undefined && currentLineStart(view.state) === line.from,
					found !== undefined && adjustingLineStart(view.state) === line.from,
					found !== undefined &&
						field.derived.size > 0 &&
						anchorOnLine(view.state, field.derived, line.from)?.time === found.time
				);
			},
			// The playhead arrives several times a second and almost never crosses an
			// anchor. Keying the rebuild on the marked line rather than on the time is
			// the difference between a rebuild per tick and a rebuild per line.
			lineMarkerChange: (update) => {
				const before = update.startState.field(lineAnchorField);
				const after = update.state.field(lineAnchorField);
				return (
					before.anchors !== after.anchors ||
					before.derived !== after.derived ||
					currentLineStart(update.startState) !== currentLineStart(update.state) ||
					before.adjusting !== after.adjusting ||
					(before.playhead === undefined) !== (after.playhead === undefined)
				);
			},
			// No `initialSpacer`. The column's width is a constant in the theme, so a
			// spacer reserves nothing CSS has not already reserved, and it is a real
			// marker, drawn with its own controls, in the gutter of a document that
			// may have no anchors at all.
			domEventHandlers: {
				// The hover names the control and its keystroke; the press below is
				// unchanged. Delegated, for the reason `timeGutterHint` gives.
				mouseover: timeGutterHintOver,
				mouseout: timeGutterHintOut,
				mousedown: (view, line, event) => {
					// The box must not survive the state it described: a press on the
					// pin turns it into the pencil.
					hideControlHint();
					const target = event.target instanceof Element ? event.target : null;

					const seek = target?.closest<HTMLElement>('[data-anchor-seek]');
					if (seek) {
						// The press must not reach CodeMirror, which would otherwise move
						// the caret to this line for a gesture that was about the audio.
						event.preventDefault();
						options.onSeek(Number(seek.dataset.anchorSeek));
						return true;
					}

					const nudge = target?.closest<HTMLElement>('[data-anchor-nudge]');
					if (nudge) {
						event.preventDefault();
						const anchored = anchorTimeAt(view.state, line.from);
						if (anchored === undefined) return true;
						view.dispatch({
							effects: anchorLineEffect.of({
								pos: line.from,
								time: Math.max(0, anchored + Number(nudge.dataset.anchorNudge) * anchorNudgeSeconds)
							})
						});
						return true;
					}

					if (target?.closest('[data-anchor-clear]')) {
						event.preventDefault();
						view.dispatch({ effects: clearLineAnchorEffect.of({ pos: line.from }) });
						return true;
					}

					if (!target?.closest('[data-anchor-stamp]')) return false;

					// A timed line's pencil opens the pair rather than writing anything,
					// and pressing it again is the way back out: the same press that
					// asked the question answers it.
					if (hasAnchorAt(view.state, line.from)) {
						event.preventDefault();
						const open = adjustingLineStart(view.state) === line.from;
						view.dispatch({ effects: setAnchorAdjustEffect.of(open ? undefined : line.from) });
						return true;
					}

					const time = options.currentTime();
					if (time === undefined || !Number.isFinite(time)) return false;
					event.preventDefault();
					// This is the pointer's `Ctrl-Alt-M`, for a line that has no time yet.
					view.dispatch({ effects: anchorLineEffect.of({ pos: line.from, time }) });
					return true;
				}
			}
		})
	];
}

export const lineAnchorTheme = EditorView.baseTheme({
	// Collapsed until there is a song. `display: none` rather than a zero width,
	// so the column contributes nothing to the content's measure either.
	// CodeMirror's gutter display is important, so this conditional override is too.
	'&:not(.ll-has-audio) .ll-time-gutter': {
		display: 'none !important'
	},
	// CodeMirror clips every gutter column (`.cm-gutter { overflow: hidden }`),
	// which cut the `−` hanging off the start of the number down to a sliver. This
	// one column may spill: everything in it is ours, the only thing that ever
	// leaves it is a control that lives for the length of one correction, and it
	// spills inwards over the text rather than outwards past the scroller.
	'.ll-time-gutter': {
		overflow: 'visible'
	},
	'.ll-time-gutter .cm-gutterElement': {
		display: 'flex',
		// The width every row reserves, in `ch` against the gutter's own mono font,
		// and it is the *widest* state written out rather than a number that happens
		// to fit: seven for `m:ss.cc`, the gap, and two for the nudge pair. The stamp
		// glyph is narrower than the pair, so it fits the same slot. It is the same on
		// an empty row as on an anchored one, and the same open as closed, so neither
		// anchoring a song nor correcting a time moves a wrap point in the document.
		// It is a `min-width` on a `border-box` element, so it has to cover the
		// element's own inline padding as well: reserving only the content leaves
		// the row's contents governing the width, which is how the number slid
		// sideways once already: `+` is a shade wider than the glyph it replaces,
		// and with no slack the gutter grew by exactly that. One `--space-4` is that
		// padding and the row's own slack; the other is the lane below.
		minWidth: 'calc(9ch + var(--space-4) + var(--space-4))',
		// The inline end is the scrollbar's lane, and it is wider than the inline
		// start on purpose: this column is the last thing before the scroller's own
		// edge, so whatever sits at the end of the cell (`+` while the pair is open,
		// the stamp glyph the rest of the time) is what a vertical scrollbar lands
		// on. At `--space-2` it did. A classic bar takes its width out of the
		// scrollport, so the sticky column stops beside it and eight pixels is merely
		// a tight gap; an overlay bar (macOS, and any touch device) takes no layout
		// space at all and paints over the last dozen or so pixels of the scrollport,
		// where it also wins the press, so aiming at `+` scrubbed the document
		// instead. The lane is the width the widest of those bars needs, which is the
		// same answer `.rules__index` reaches from the other side: padding rather
		// than `scrollbar-gutter`, because only padding is a lane an overlay bar can
		// float in. It costs the document `--space-2` of width it did not spend
		// before, and the lyric column is capped at `--measure-editor` anyway, so on
		// anything but the narrowest pane it costs nothing at all.
		padding: 'var(--space-0-5) var(--space-4) 0 var(--space-2)',
		gap: 'var(--space-1)',
		// Top, not centre, because a gutter element is as tall as the block it
		// stands beside: a lyric long enough to wrap makes this box two or three
		// lines deep, and centred in it the time slid to the middle of the block
		// while the line number stayed on the first row, two facts about one line,
		// drawn on different rows. The cell below takes one line of that height and
		// centres inside it, so where the time sits is decided by the row it is
		// about rather than by how far the words ran on.
		alignItems: 'flex-start',
		justifyContent: 'flex-end'
	},
	'.ll-time-value': {
		padding: '0',
		border: 'none',
		background: 'transparent',
		color: 'var(--color-text-muted)',
		font: 'inherit',
		fontVariantNumeric: 'tabular-nums',
		cursor: 'pointer'
	},
	'.ll-time-value:disabled': {
		cursor: 'default'
	},
	// The placeholder is a step quieter than a real time, so a synced document
	// reads as times with gaps rather than as two kinds of mark competing.
	'.ll-time-value--empty': {
		color: 'var(--color-text-disabled)'
	},
	'.ll-time-value:hover:not(:disabled)': {
		color: 'var(--color-text)'
	},
	// Where the audio is. Yellow rather than the accent, because the accent is the
	// caret's own tint and the two are on screen together: a blue wash under a
	// blue-washed active line says one thing twice and neither clearly.
	'.ll-time-value--current': {
		color: 'var(--color-playhead)'
	},
	// The wash is the text's alone. A gutter is a rail of marks a few characters
	// wide, and a band behind one is mostly empty tint at the edge of the row,
	// so the number and the time take the color themselves and the band stops at
	// the content's edge.
	'.cm-line.ll-current-line': {
		backgroundColor: 'var(--color-playhead-soft)'
	},
	// A pause that lasts sends the band away by fading, not by cutting out: a
	// tint vanishing on the instant reads as something breaking. The transition
	// is declared on the modifier so only the way out animates: resuming answers
	// a press and snaps the band straight back, and the band crossing lines
	// during playback never fades either.
	'.cm-line.ll-current-line--rested': {
		backgroundColor: 'transparent',
		transitionProperty: 'background-color',
		transitionDuration: 'var(--duration-slow)'
	},
	// Written two classes deep on purpose: `.cm-activeLineGutter` sets the text
	// color at one, and `StyleModule` does not promise this theme comes out after
	// that one, so a tie on specificity would be a coin toss.
	'.cm-gutterElement.ll-current-line-gutter': {
		color: 'var(--color-playhead)'
	},
	// Hidden rather than transparent, and `visibility` rather than `opacity`:
	// opacity is never a state carrier here, and `visibility: hidden` keeps the
	// slot's width so revealing the control moves nothing.
	'.ll-time-actions': {
		display: 'flex',
		// Reserve both glyphs even when only stamping is available.
		width: 'calc(var(--font-size-sm) * 2 + var(--space-1))',
		flexShrink: '0',
		gap: 'var(--space-1)'
	},
	'.ll-time-action': {
		display: 'flex',
		width: 'var(--font-size-sm)',
		justifyContent: 'center',
		visibility: 'hidden',
		padding: '0',
		border: 'none',
		background: 'transparent',
		color: 'var(--color-text-muted)',
		cursor: 'pointer'
	},
	// Three ways it shows, and the first is the one that makes it findable: the
	// caret's own line always offers it. Hover alone meant the control existed only
	// where the pointer happened to already be, which is nowhere until you know to
	// look: a control discovered by hovering a blank column is a control nobody
	// discovers. `highlightActiveLineGutter` is what puts the class here.
	'.cm-activeLineGutter .ll-time-action': {
		visibility: 'visible'
	},
	'.ll-time-cell:hover .ll-time-action': {
		visibility: 'visible'
	},
	'.ll-time-action:hover': {
		color: 'var(--color-text)'
	},
	// **A time copied from a linked section is marked until it is heard.** A
	// tilde, the mark for "about" a reader already knows, so the state is a
	// glyph and not a tint. It hangs off the start of the number, in the cell's
	// own leading padding and out of flow, as `−` does: set in flow it would
	// push the digits one character right and break the column the times are
	// read down.
	'.ll-time-cell--derived::before': {
		content: '"~"',
		position: 'absolute',
		top: '50%',
		insetInlineEnd: '100%',
		transform: 'translateY(-50%)',
		color: 'var(--color-text-muted)'
	},
	// Packed from the left while the pair is open, so `+` lands against the last
	// digit instead of being spread to the far side of the reserved slot.
	'.ll-time-cell--adjusting': {
		justifyContent: 'flex-start'
	},
	// Each one is a small lifted surface rather than a glyph in the rail: they are
	// on screen for as long as one correction takes, over a column of quiet text
	// that they must not read as part of. Border, fill and shadow are what say
	// "pressable and temporary", the same three the workbench's other popovers
	// use, at the size the gutter has room for.
	'.ll-time-nudge': {
		// One `ch` of glyph, stated rather than left to the font: `−` is not in
		// every mono face and a fallback one is wider, which would push `+` past the
		// slot it fits into and slide the whole column sideways.
		width: '1ch',
		padding: 'var(--space-0-5)',
		border: 'var(--border-width) solid var(--color-border)',
		borderRadius: 'var(--radius-xs)',
		boxShadow: 'var(--shadow-popover)',
		background: 'var(--color-surface)',
		boxSizing: 'content-box',
		color: 'var(--color-text-muted)',
		font: 'inherit',
		lineHeight: '1',
		textAlign: 'center',
		cursor: 'pointer'
	},
	// `−` hangs off the start of the number, outside the cell and therefore out of
	// flow: in flow it would push the number right by its own width, which is the
	// one thing this cell is arranged never to do. `+` needs no such treatment:
	// it follows the last digit, where the reserved slot already has room.
	'.ll-time-nudge--back': {
		position: 'absolute',
		top: '50%',
		right: 'calc(100% + var(--space-1))',
		transform: 'translateY(-50%)'
	},
	'.ll-time-nudge:hover': {
		color: 'var(--color-text)',
		borderColor: 'var(--color-border-strong)'
	},
	// The gutter's own active-line wash is turned off: the row is already marked
	// in the content by `.cm-activeLine`, and a second band starting at the text's
	// edge would draw the row as two pieces.
	'.cm-activeLineGutter': {
		backgroundColor: 'transparent'
	},
	// Only the line numbers that will actually play something. An untimed line is
	// left exactly as it was, so the cursor is the whole of the distinction.
	'.cm-lineNumbers .ll-line-seek': {
		cursor: 'pointer'
	},
	'.cm-lineNumbers .ll-line-seek:hover': {
		color: 'var(--color-text)'
	},
	'.ll-time-cell': {
		display: 'flex',
		// The containing block for the `−` hanging off its start.
		position: 'relative',
		width: '100%',
		// The cell's own line box plus one `--space-0-5` of slack at each end, so
		// centring the time inside it lands the glyphs exactly one `--space-0-5`
		// below the cell's top, which is where the line number's glyphs land too,
		// pushed there by `lineNumbers`' hidden width spacer (a border-box element
		// cannot be shorter than what it pads by). Stated in the cell's *own* `1lh`
		// rather than the editor's type arithmetic, because the two columns are
		// level by construction only while the offset is independent of the
		// document's size: the old `font-size-editor × line-height` form was tuned
		// to one rung and drifted the moment the editor's type moved. Stated as a
		// height at all, rather than left to the content, or a wrapped row would
		// centre the time in the whole block again.
		height: 'calc(1lh + var(--space-0-5) + var(--space-0-5))',
		gap: 'var(--space-1)',
		alignItems: 'center',
		justifyContent: 'space-between'
	}
});
