import { profileForState } from './conversion-state.js';
// Rules: docs/subsystems/line-anchors.md, read it before changing this file, and update it with any behavior change.
import { profileProjection } from './conversion-effects.js';
import { invertedEffects } from '@codemirror/commands';
import {
	EditorState,
	Prec,
	RangeSet,
	StateEffect,
	StateField,
	Transaction
} from '@codemirror/state';
import type { Extension, Line, TransactionSpec } from '@codemirror/state';
import { EditorView, GutterMarker, keymap, lineNumberMarkers } from '@codemirror/view';
import type { Section } from '#lib/core/types.js';
import {
	anchorLineEffect,
	anchorTimeAt,
	clearAllLineAnchorsEffect,
	clearLineAnchorEffect,
	formatAnchorTime,
	holdReadingLine,
	isStampableLine,
	lineAnchorSetAt,
	lineAnchorSetFor,
	lineAnchorSetLostBy,
	lineAnchorSetOverwritten,
	lineAnchorsChangedBy,
	mapLineAnchorSet,
	markDerivedAnchorsEffect,
	restoreLineAnchorSet,
	setPlayheadEffect,
	suppressPlayheadFollow,
	syncRunLine
} from './line-anchors.js';
import type { LineAnchorSet } from './line-anchors.js';
import { parsedDocumentForState } from './editor-state.js';
import { linePairingLimits, linkedPeerHeaders } from './section-links.js';
import { linkingSectionNames } from '../section-links.js';

/**
 * Timing a whole lyric by tapping along with the song.
 *
 * Automatic stamping only ever anchors lines typed *while* the audio runs, so a
 * draft pasted in from somewhere else has nothing, which is most drafts. This is
 * the way to time one: press play, tap a key at the start of each line, and the
 * caret walks down the document ahead of you.
 *
 * It is a mode, and that is deliberate. The whole value is one key hit in rhythm
 * without thinking about it, which rules out a chord; and a bare `Space` is only
 * free while the run owns it, which the mode's own keymap sees to at the highest
 * precedence. Every way out is said: the strip's own control, the sync chord,
 * running off the end of the document, and a change made to the text from
 * somewhere other than the lyric. `Escape` is not one of them (it plays and
 * pauses), and a character typed at the lyric is refused, not taken.
 *
 * **This is the one place the audio is allowed to move the document.** Everywhere
 * else, following the playhead with the caret or the scroll position is the
 * fastest way to ruin a transcription tool. It is safe here because the user
 * pressed a button to enter a mode in which they are not typing.
 */

/**
 * How far ahead of the press the anchor is written, in seconds.
 *
 * Every human tap lands late. Without this, jumping to a line starts just after
 * its first syllable, the annoying direction, because the word you came back to
 * check is the one you miss. A small constant biases the error the other way,
 * where it costs a moment of the previous line's tail and nothing else.
 *
 * It is small because one number is serving two jobs that want opposite things.
 * A *seek* wants a lead; a *follow* wants none, and the marked cell and the
 * document scroll that hangs off it are read against the audio continuously
 * rather than once. At 120ms (where this started) the mark landed visibly
 * ahead of the line being sung, which is roughly where a visual event leading
 * audio stops reading as simultaneous. 50ms is under that and still keeps a
 * jump off the first syllable.
 *
 * If the lead is ever wanted back for seeking, the answer is a second constant
 * spent at the four places that seek to an anchor (the timestamp press, the
 * line-number press, `Ctrl-Alt-Enter` and `stepBack`), and not this one growing.
 * An anchor is a claim about when a line started, and it should stay one.
 *
 * **It is a wall-clock quantity, so the tap spends it in track time by
 * multiplying by the playback rate.** The lateness it compensates belongs to a
 * hand, and a hand is no later at 0.5×, but the track only advances half as
 * far during that lateness, so the fixed 50ms would over-correct every anchor
 * written at a practice rate and stamp them early. Slowing the tape down is
 * exactly what a transcriber does when the lines come too fast to tap, so the
 * practice rate is where a run's accuracy matters most, not a corner case.
 */
export const tapOffsetSeconds = 0.05;

const setLyricSyncEffect = StateEffect.define<boolean>();

/** Internal: the caret's line has been timed by this run, or it has not. */
const armEffect = StateEffect.define<boolean>();

/**
 * Internal: where the caret stood before a run's timing step, carried by the
 * step's inverse.
 *
 * History puts back the selection an effect-only step *started* from, on redo
 * as on undo, because it only learns where a step ended from the edits in it
 * and a tap has none. Redone, a tap's time came back while the caret stayed on
 * the line above, so the next tap wrote the redone line a second time. The
 * inverse of the undo holds the caret the undo left, which is where the tap
 * had put it, and the listener in `lyricSync` moves the caret there.
 */
const caretEffect = StateEffect.define<number>({
	map: (pos, changes) => changes.mapPos(pos)
});

/** Internal: this section has had its timings written from a linked peer. */
const markFilledEffect = StateEffect.define<number>();

/**
 * Internal: a linked fill has something standing on screen, or (`null`) it no
 * longer has. See `fill` in `LyricSyncState`.
 *
 * `null` and never `undefined`: an effect is mapped whenever a transaction
 * extender adds to its transaction, and one whose value maps to `undefined`
 * is dropped as deleted. Undo carries this effect beside a restore, which an
 * extender in `line-anchors.ts` always adds to.
 */
const setFillEffect = StateEffect.define<FillNotice | null>();

/** Internal: this run ends on the line starting here: it covers a selection. */
const scopeEffect = StateEffect.define<number>();

/**
 * Internal: the times the last run started from are no longer wanted back.
 * A run that reached its last line dispatches it, and so does either answer
 * to the question a run stopped early leaves behind.
 */
const settleRetimeEffect = StateEffect.define<null>();

/**
 * Internal: the times the last run started from, as they stood before an
 * edit, carried by that edit's inverse.
 *
 * The held set follows the text by mapping, and mapping only goes one way: an
 * edit that deletes a held line or merges two drops a held time, and undoing
 * the edit brings the line back without it. The count then stayed short, and
 * `Restore previous` left that line on the abandoned run's time while its
 * neighbour went back. So such an edit remembers the set, as positions, and
 * undo seats it again with the text.
 *
 * `settles` is the field's count when the edit was made. The set goes back
 * only while the count is still that: an edit made while the question stood,
 * then `Keep new timing`, then `Ctrl+Z` takes the edit back and must not ask
 * the answered question a second time.
 */
const holdTimesEffect = StateEffect.define<{
	settles: number;
	anchors: readonly { pos: number; time: number }[];
}>({
	map: ({ settles, anchors }, changes) => ({
		settles,
		anchors: anchors.map((anchor) => ({ pos: changes.mapPos(anchor.pos, 1), time: anchor.time }))
	})
});

/**
 * Internal: a run refused an edit made straight into the lyric. `type` is a
 * character from the keyboard, `edit` anything else the hands can do to the
 * text (a paste, a cut, a drop, a delete key).
 */
const refuseEditEffect = StateEffect.define<'type' | 'edit'>();

/**
 * How long a refusal stays said. A fumbled key is rarely one key: a word typed
 * at a run would otherwise raise a notice a letter, each read out in turn.
 */
const refusalRestMs = 2000;

/**
 * The user events the app gives an edit it makes for a press somewhere other
 * than the lyric. Each lands, and ends the run in its own transaction:
 *
 * - `input.atomic`: a fix applied from Review, a performer assignment, the
 *   rename receipt's answers, an unknown-lyric marker (`dispatchAtomicEdit`).
 * - `input.profile`: a format switch, and a detail resolved in Song
 *   (`input.profile.details`).
 * - `input.replace`: the find bar's replace, one match or all of them.
 * - `input.keeponlyhere`: `Keep only here` on a linked edit.
 * - `input.clipboard-review`: copied details applied from Song.
 *
 * A linked-section mirror and a legend cleanup carry no event of their own:
 * they ride the transaction they follow, and are whatever that one is.
 */
const appEdits = [
	'input.atomic',
	'input.profile',
	'input.replace',
	'input.keeponlyhere',
	'input.clipboard-review'
] as const;

/**
 * Whether a transaction is the hands writing straight into the lyric, and how.
 *
 * Read off the user event CodeMirror gives every direct edit, never off a list
 * of keys: a dead key, an IME composition, a paste, a cut, a drop and a delete
 * key are all named there, on any keyboard layout.
 *
 * **Every `input`, `delete`, `move` and `indent` event is the hands, except
 * the ones the app names as its own (`appEdits`).** It was the other way
 * round, a list of the events to refuse, and a list like that is only as long
 * as the commands somebody remembered: `Shift+Alt+ArrowDown` is
 * `input.copyline`, which was not on it, so the line was duplicated and the
 * run ended. An edit with no user event, an undo and a redo are not the hands
 * either.
 */
export function lyricSyncDirectEdit(transaction: Transaction): 'type' | 'edit' | undefined {
	if (!transaction.docChanged) return undefined;
	if (appEdits.some((event) => transaction.isUserEvent(event))) return undefined;
	if (transaction.isUserEvent('input.type')) return 'type';
	return ['input', 'delete', 'move', 'indent'].some((event) => transaction.isUserEvent(event))
		? 'edit'
		: undefined;
}

interface LyricSyncState {
	active: boolean;
	/**
	 * Whether the line the caret is on has already been timed by this run.
	 *
	 * This is the whole of what makes the caret sit on the line being *heard*
	 * rather than the line coming next. A tap stamps where the caret is and leaves
	 * it there, so the row that lights up is the row whose time just changed; the
	 * advance is deferred to the front of the following tap, which is the moment it
	 * stops being wrong. Without the flag there is no way to tell the first tap on
	 * a line from the second.
	 */
	armed: boolean;
	/**
	 * The headers this run has already filled from a linked peer.
	 *
	 * One fill per section per run, and that is what makes the way out real: a
	 * user who does not want the copied rhythm presses the section's first line
	 * number, which sends the tape and the caret back there, and a tap that
	 * filled the section a second time would take the escape hatch away on the
	 * very press it exists for. Bare offsets rather than mapped positions,
	 * because a document change ends the run and clears this with it.
	 */
	filled: readonly number[];
	/**
	 * Where this run stops: the start of the last line it may time, or undefined
	 * for a pass over the whole song.
	 *
	 * A run entered over a selection covers the selection and nothing else: the
	 * selection is the one gesture that deliberately names a region, so the run
	 * ends the moment that line is timed, exactly as an unscoped run ends on the
	 * document's last stampable line. A bare offset for `filled`'s reason: a
	 * document change ends the run and clears this with it.
	 */
	until?: number;
	/**
	 * The times this run started from, kept until the run is settled.
	 *
	 * **A run over lines that are already timed is a retime, and a retime
	 * overwrites from its first tap.** Finished, that is the point: the new pass
	 * replaces the old one. Stopped early, it has replaced the first lines of a
	 * finished song with a second attempt nobody completed, and the old times
	 * are the ones the user may have meant to keep. So every run remembers what
	 * it started from, and a run that stops short of its last line after
	 * overwriting any of it leaves a question standing: keep the new times, or
	 * put the previous ones back (`lyricSyncRetime`, `answerLyricSyncRetime`).
	 *
	 * It is carried through edits exactly as the live anchors are, so the answer
	 * is still exact after the document changes under it, which is one of the
	 * ways a run ends. Three things settle it without a press, each recorded in
	 * the rules: reaching the last line, starting another run, and the lyric
	 * format changing (a format switch replaces the whole text, so there is no
	 * line left for a remembered time to belong to). The question also goes when
	 * there is nothing left to decide: undo has taken every new time back.
	 */
	startedFrom?: LineAnchorSet;
	/**
	 * How many times the held set has been settled or replaced: an answer,
	 * another run starting, `Delete line timings`, a format switch. It is what
	 * tells an edit's inverse whether the set it remembers is still the one in
	 * question (`holdTimesEffect`). A set dropped because nothing differed any
	 * more is not counted: the edit that made it so can be undone.
	 */
	settles: number;
	/**
	 * The last linked fill, for as long as its notice stands.
	 *
	 * One tap wrote a section's worth of times, moved the caret to its last
	 * line and sent the tape there, none of which the press asked for by name.
	 * The strip says so, with the way to refuse it, and goes on saying so
	 * while the caret is in that section: the next tap is the next section
	 * starting, and by then the user has gone on.
	 *
	 * A fill that times the last line ends the run in the same press, which is
	 * every song that closes on a chorus, so the notice outlives a run it
	 * finished (`end`). Outside a run its offsets have nothing to keep them
	 * true, so any change to the document drops it.
	 */
	fill?: FillNotice;
}

/** What a linked fill wrote, kept while the strip is still saying so. */
interface FillNotice {
	/** The filled section, from its header to its end. */
	from: number;
	to: number;
	/** The section's first and last lyric lines: the tapped one, and where `Time by hand` stops. */
	first: number;
	last: number;
	label: string;
	peerLabel: string;
	/** The times the fill wrote, each on its own line. */
	anchors: readonly { pos: number; time: number }[];
}

/** Whether this transaction switches the lyric format. */
function reformats(transaction: Transaction): boolean {
	return (
		transaction.annotation(profileProjection) === true &&
		profileForState(transaction.startState) !== profileForState(transaction.state)
	);
}

const lyricSyncField = StateField.define<LyricSyncState>({
	create: () => ({ active: false, armed: false, filled: [], settles: 0 }),
	update(value, transaction) {
		let next = value;
		if (value.startedFrom && transaction.docChanged) {
			next = { ...next, startedFrom: mapLineAnchorSet(value.startedFrom, transaction) };
		}
		for (const effect of transaction.effects) {
			// Entering or leaving always disarms and drops the scope: a new run
			// starts by timing the line it starts on, over whatever region its own
			// entry names. Entering remembers the times as they stand, which also
			// settles whatever an earlier run left asked; leaving keeps them.
			if (effect.is(setLyricSyncEffect)) {
				next = {
					active: effect.value,
					armed: false,
					filled: [],
					startedFrom: effect.value ? lineAnchorSetFor(transaction.startState) : next.startedFrom,
					settles: effect.value ? next.settles + 1 : next.settles
				};
			} else if (effect.is(armEffect)) next = { ...next, armed: effect.value };
			else if (effect.is(setFillEffect)) next = { ...next, fill: effect.value ?? undefined };
			else if (effect.is(holdTimesEffect)) {
				if (effect.value.settles === next.settles) {
					next = {
						...next,
						startedFrom: lineAnchorSetAt(transaction.state, effect.value.anchors)
					};
				}
			} else if (effect.is(scopeEffect)) next = { ...next, until: effect.value };
			else if (effect.is(markFilledEffect)) {
				next = { ...next, filled: [...next.filled, effect.value] };
			} else if (effect.is(settleRetimeEffect) || effect.is(clearAllLineAnchorsEffect)) {
				next = { ...next, startedFrom: undefined, settles: next.settles + 1 };
			} else if (next.active && effect.is(setPlayheadEffect) && effect.value === undefined) {
				// **A run ends with its audio.** A run is one pass over the lyric
				// against one pass of the tape. Detached mid-run (the audio dialog
				// stays in reach from the action bar), the strip that carries
				// `Stop syncing` is no longer drawn and the transport keys, the sync
				// chord among them, are unbound, so the run had no way out on
				// screen while the lyric went on refusing every key with a
				// sentence naming a control that was not there.
				//
				// Read here, in the transaction that says the audio went, and not
				// added by an extender: an extender's addition re-maps the
				// transaction's effects, and one whose value is `undefined` is
				// dropped as deleted, which is this very effect. The time column
				// would never have heard that the audio had gone.
				//
				// A clean stop, for `leaveWithoutAudio`'s reason.
				next = {
					active: false,
					armed: false,
					filled: [],
					startedFrom: undefined,
					settles: next.settles + 1
				};
			}
		}
		// The notice is about one section and stands while the caret is in it.
		// A redone step names its own caret (`caretEffect`), which the selection
		// has not caught up with yet.
		if (next.fill) {
			const redone = transaction.effects.find((effect) => effect.is(caretEffect));
			const head = redone ? redone.value : transaction.newSelection.main.head;
			const left = head < next.fill.from || head > next.fill.to;
			if (left || (!next.active && transaction.docChanged)) next = { ...next, fill: undefined };
		}
		if (next.startedFrom === undefined) return next;
		// A format switch replaces the document, and positions mapped through a
		// whole-text replacement describe nothing.
		const reformatted = reformats(transaction);
		// Outside a run the set is only worth holding while it differs from what
		// is there: a run stopped before it overwrote anything asks nothing, and
		// neither does one whose new times undo has since taken back.
		const moot =
			!next.active && lineAnchorSetOverwritten(transaction.state, next.startedFrom) === 0;
		if (reformatted) return { ...next, startedFrom: undefined, settles: next.settles + 1 };
		return moot ? { ...next, startedFrom: undefined } : next;
	}
});

export function lyricSyncActive(state: EditorState): boolean {
	return state.field(lyricSyncField, false)?.active ?? false;
}

/** What a run that was stopped early leaves asked. */
export interface LyricSyncRetime {
	/** How many lines that were timed before the run now hold another time, or none. */
	changed: number;
}

/**
 * The question standing after a run that was stopped early, if there is one:
 * the run overwrote times that existed when it began and did not reach its
 * last line, so the previous times are still held and can be put back.
 */
export function lyricSyncRetime(state: EditorState): LyricSyncRetime | undefined {
	const sync = state.field(lyricSyncField, false);
	if (!sync || sync.active || !sync.startedFrom) return undefined;
	const changed = lineAnchorSetOverwritten(state, sync.startedFrom);
	return changed > 0 ? { changed } : undefined;
}

/**
 * Answer it: keep the new times, or put the previous ones back.
 *
 * Restoring is one step of the editor's history, so `Ctrl-Z` after it brings
 * the new times back. It restores the lines that were timed when the run
 * began and leaves alone any line the run timed for the first time: putting
 * back what was there must not delete a time written where there was none.
 */
export function answerLyricSyncRetime(view: EditorView, keep: boolean): boolean {
	const sync = view.state.field(lyricSyncField, false);
	if (!sync || sync.active || !sync.startedFrom) return false;
	view.dispatch({
		effects: keep
			? [settleRetimeEffect.of(null)]
			: [restoreLineAnchorSet(view.state, sync.startedFrom), settleRetimeEffect.of(null)]
	});
	return true;
}

/** What a linked fill leaves said in the strip. */
export interface LyricSyncFill {
	/** The section the tap walked into, named as the Linking panel names it. */
	section: string;
	/** The earlier copy its rhythm came from. */
	from: string;
	/** How many of its lines still carry the copied time. */
	lines: number;
	/** Whether a run is on, which decides what `Time by hand` has to do. */
	syncing: boolean;
}

/**
 * The linked fill still standing on screen, if there is one.
 *
 * The count is read off the document and not remembered: a line stepped back
 * over, tapped again or undone no longer holds the copied time, and a notice
 * with nothing left to refuse is not drawn.
 */
export function lyricSyncFill(state: EditorState): LyricSyncFill | undefined {
	const sync = state.field(lyricSyncField, false);
	const fill = sync?.fill;
	if (!sync || !fill) return undefined;
	const lines = fill.anchors.filter(
		(anchor) => anchorTimeAt(state, Math.min(anchor.pos, state.doc.length)) === anchor.time
	).length;
	if (lines === 0) return undefined;
	return { section: fill.label, from: fill.peerLabel, lines, syncing: sync.active };
}

/** The first stampable line at or after `number`, if the document has one. */
function stampableFrom(state: EditorState, number: number): Line | undefined {
	for (let candidate = Math.max(1, number); candidate <= state.doc.lines; candidate += 1) {
		const line = state.doc.line(candidate);
		if (isStampableLine(line, state.doc, profileForState(state))) return line;
	}
	return undefined;
}

/**
 * The line the first tap will write, while a run is waiting for it.
 *
 * Nothing is being sung yet, so nothing is highlighted, and this names where
 * the run begins. After a tap the highlight is on the line being sung
 * (`lyricSyncSungLine`) and nothing marks the one below it: the user reads
 * along the line they are on and taps when they hear the next one start.
 *
 * Read exactly as the tap reads it (`lyricSyncTap`), so the mark and the press
 * cannot disagree. A scoped run names nothing past its own last line.
 */
function lyricSyncStartLine(state: EditorState): Line | undefined {
	const sync = state.field(lyricSyncField, false);
	if (!sync?.active || sync.armed) return undefined;
	const line = stampableFrom(state, state.doc.lineAt(state.selection.main.head).number);
	if (!line) return undefined;
	return sync.until !== undefined && line.from > sync.until ? undefined : line;
}

/**
 * The line being sung as the run knows it: the one the last tap reached.
 * `null` before the first tap, `undefined` with no run. See `syncRunLine`.
 */
function lyricSyncSungLine(state: EditorState): number | null | undefined {
	const sync = state.field(lyricSyncField, false);
	if (!sync?.active) return undefined;
	if (!sync.armed) return null;
	return stampableBefore(state, state.doc.lineAt(state.selection.main.head).number)?.from ?? null;
}

/**
 * Marks the number of the line the first tap will write.
 *
 * `elementClass` and no `toDOM`, for `seekableLineMarker`'s reason: a marker
 * that draws would replace the line number, and the number is how the line is
 * found. The theme hangs a pointer off the cell instead.
 */
const syncStartMarker = new (class extends GutterMarker {
	override elementClass = 'll-sync-start';
})();

/** The last stampable line at or before `number`, if the document has one. */
function stampableBefore(state: EditorState, number: number): Line | undefined {
	for (let candidate = Math.min(number, state.doc.lines); candidate >= 1; candidate -= 1) {
		const line = state.doc.line(candidate);
		if (isStampableLine(line, state.doc, profileForState(state))) return line;
	}
	return undefined;
}

interface LyricSyncOptions {
	/**
	 * One reading of the transport, or undefined when nothing is attached.
	 *
	 * A tap asks three things at the moment of the press: where the tape is
	 * (`liveTime()`, the source's own playhead rather than the mirrored readout),
	 * how fast it is running (the offset is a wall-clock quantity, spent in track
	 * time), and whether it is running at all: a paused tape still reports its
	 * parked position, and a tap spent against that would stamp the pause's own
	 * moment onto the next line, wrong by the length of the pause.
	 */
	playback(): { time: number; rate: number; playing: boolean } | undefined;
	/**
	 * Put the tape at `time`.
	 *
	 * Stepping back is the one thing in a run that moves the audio, and it moves
	 * it the same way every other seek in the workbench does, which is to say it
	 * plays from there, because a run that is being backed up is a run in
	 * progress.
	 */
	onSeek(time: number): void;
	/**
	 * The mode turned on or off, however it happened.
	 *
	 * `startAt` is where the audio has to be for the run to line up with the caret:
	 * 0 for a fresh pass, the resumed line's own time for a half-timed song, and
	 * absent when the tape must be left where the user parked it: a
	 * selection-scoped run with no timed line above the selection has no moment of
	 * its own to name, and the user's own placement is the only honest answer.
	 * It is the editor's answer because the anchors are the editor's. `scoped`
	 * says the run covers a selection rather than the song.
	 */
	onChange(active: boolean, startAt?: number, scoped?: boolean, reason?: 'profile'): void;
	/**
	 * The question a run stopped early leaves behind appeared, changed its
	 * count, or was settled (`undefined`). See `lyricSyncRetime`.
	 */
	onRetimeChange?(retime: LyricSyncRetime | undefined): void;
	/**
	 * A linked fill's notice appeared, changed its count, or went (`undefined`).
	 * See `lyricSyncFill`.
	 */
	onFillChange?(fill: LyricSyncFill | undefined): void;
	announce(message: string): void;
	/**
	 * Something happened in the run that the user has to be able to *see*, and
	 * that nothing on screen shows: a tap refused against a paused tape, an edit
	 * refused, a run ended by a change made somewhere else.
	 *
	 * `announce` reaches the `sr-only` live region and nothing else, which is the
	 * right channel for every other thing a run says: entering, resuming, stepping
	 * back and stopping are all loud on screen already: the rail, the caret and
	 * the times say them.
	 *
	 * Both are called, because the toast region is not a live region and either
	 * alone loses an audience, the same split `report` in `editor-session` makes.
	 * A linked fill is not said here: its notice stands in the strip
	 * (`onFillChange`), because a sentence that carries the only way to refuse
	 * several written times cannot be one that leaves on a timer.
	 */
	notify(message: string): void;
}

/** Every line of one section a run would tap, in order. */
function stampableLines(state: EditorState, section: Section): Line[] {
	const lines: Line[] = [];
	const first = state.doc.lineAt(Math.min(section.from, state.doc.length)).number;
	const last = state.doc.lineAt(Math.min(section.to, state.doc.length)).number;
	for (let number = first; number <= last; number += 1) {
		const line = state.doc.line(number);
		if (isStampableLine(line, state.doc, profileForState(state))) lines.push(line);
	}
	return lines;
}

/**
 * A section as the Linking panel names it.
 *
 * The header as written, numbered where the song writes the same header more
 * than once: two sections both headed `Chorus` are `Chorus 1` and `Chorus 2`.
 * The fill is the one sentence that has to tell a section from its own copy,
 * and the header alone made it `Chorus timed from Chorus`. One naming
 * (`linkingSectionNames`), so the strip and the panel cannot disagree about
 * which chorus is which.
 */
function sectionLabel(names: ReadonlyMap<number, string>, section: Section | undefined): string {
	const header = section?.header;
	if (!header) return '';
	return names.get(header.from) ?? (header.rawNamePart.trim() || header.raw.trim());
}

/** What a run writes when it walks into a section it has already timed elsewhere. */
interface LinkedFill {
	/** The filled section's header, so one run fills it at most once. */
	header: number;
	/** Where the section ends, and its first and last lyric lines. */
	to: number;
	first: number;
	final: number;
	label: string;
	peerLabel: string;
	/** Every line after the tapped one this peer can date, and when. */
	anchors: readonly { pos: number; time: number }[];
	/** The last line the fill reached, which is where the run carries on from. */
	last: Line;
	lastTime: number;
}

/**
 * Time the rest of a linked section from the copy that is already timed.
 *
 * A chorus is typed once and sung three times, so a run that has timed the first
 * one already knows the shape of the other two: the words are the same words
 * (that is what a link *is*), and what is left to establish is where in the song
 * this repeat starts, which is exactly what the tap that walks into it says. So
 * the tap dates the first line and the peer's own intervals date the rest.
 *
 * **What is carried is the shape, never the times.** A peer's absolute anchors
 * belong to its own moment in the song; copied outright they would send every
 * jump into the second chorus back to the first. Each line is written at the
 * tap plus that line's distance from the peer's opening line, so what repeats is
 * the rhythm the transcriber already tapped by hand.
 *
 * Five things it refuses, and each is a case where a guess would be worse than
 * the dash it replaces:
 *
 * - **Only on the way in.** A tap in the middle of a section is the user timing
 *   that line, and nothing about it asks for the rest to be written for them.
 * - **Only from a copy that comes earlier.** A later peer is the same words and
 *   would date this section just as well, but a section written by the one below
 *   it reads as the document filling itself in backwards, and the run has not
 *   been there yet, so its times are the ones the user is on their way to
 *   correcting.
 * - **It stops at the peer's first gap** rather than skipping over it. Dating the
 *   lines after a hole would leave an untimed line behind the caret, which is a
 *   line the run never comes back to; stopping there hands the tapping back.
 * - **It stops where the peer's own times go backwards.** Everything downstream
 *   (the marked cell, the step back, the follow) reads anchors as ordered, and a
 *   peer with broken data must not spread it.
 * - **It stops where the copies' line structures part ways.** The pairing is by
 *   line index, and a copy carrying a line its peer lacks (the shape the link
 *   model was rebuilt for) puts every later line against the wrong peer line.
 *   `linePairingLimits` says how far the two structures agree, and past that the
 *   tapping is handed back, exactly as at a gap. A word-level difference moves
 *   no line boundary and fills on.
 *
 * And among the peers that remain, **one this run tapped outranks one it
 * derived**, nearest-first within each. A filled section's times are a rhythm at
 * one remove already, and a chain of fills would carry any error of the first
 * one down the whole song; `filled` is the record of which is which.
 */
function linkedFill(
	state: EditorState,
	line: Line,
	at: number,
	filled: readonly number[]
): LinkedFill | undefined {
	const parsed = parsedDocumentForState(state);
	const section = parsed.sections.find(
		(candidate) => candidate.from <= line.from && line.to <= candidate.to
	);
	const header = section?.header;
	if (!section || !header) return undefined;

	const own = stampableLines(state, section);
	if (own[0]?.from !== line.from || own.length < 2) return undefined;

	const nearest = linkedPeerHeaders(state, parsed, header.from)
		.filter((peer) => peer < header.from)
		.sort((left, right) => right - left);
	const peers = [
		...nearest.filter((peer) => !filled.includes(peer)),
		...nearest.filter((peer) => filled.includes(peer))
	];

	for (const peer of peers) {
		const peerSection = parsed.sections.find((candidate) => candidate.header?.from === peer);
		if (!peerSection) continue;
		const limits = linePairingLimits(state, parsed, header.from, peer);
		if (!limits) continue;
		const peerLines = stampableLines(state, peerSection);
		const base = peerLines[0] ? anchorTimeAt(state, peerLines[0].from) : undefined;
		if (base === undefined) continue;

		// Line pairing is only trusted up to the first divergent run that moves a
		// line boundary, in either copy.
		const cap = Math.min(
			own.filter((candidate) => candidate.from < limits.own).length,
			peerLines.filter((candidate) => candidate.from < limits.peer).length
		);

		const anchors: { pos: number; time: number }[] = [];
		let last = line;
		let lastTime = at;
		for (let index = 1; index < cap; index += 1) {
			const target = own[index];
			const peerLine = peerLines[index];
			if (!target || !peerLine) break;
			const peerTime = anchorTimeAt(state, peerLine.from);
			if (peerTime === undefined) break;
			const time = at + (peerTime - base);
			if (time <= lastTime) break;
			anchors.push({ pos: target.from, time });
			last = target;
			lastTime = time;
		}
		if (anchors.length === 0) continue;
		const names = linkingSectionNames(parsed);
		return {
			header: header.from,
			to: section.to,
			first: line.from,
			final: own[own.length - 1]!.from,
			label: sectionLabel(names, section),
			peerLabel: sectionLabel(names, peerSection),
			anchors,
			last,
			lastTime
		};
	}
	return undefined;
}

/**
 * What a fill wrote, as the strip words it: `Chorus 2: 3 lines timed from
 * Chorus 1`. The count is the copied lines, not the tapped one: that line is
 * the user's own.
 */
function fillSentence(fill: Pick<LyricSyncFill, 'section' | 'from' | 'lines'>): string {
	const name = fill.section || 'This section';
	const from = fill.from || 'its earlier copy';
	return `${name}: ${fill.lines} ${fill.lines === 1 ? 'line' : 'lines'} timed from ${from}`;
}

/**
 * The same, read out once when it happens, with where the way out is. The
 * strip draws the notice and its control; a screen reader has no other way to
 * learn that one press wrote several times.
 */
function fillAnnouncement(fill: LinkedFill): string {
	return `${fillSentence({ section: fill.label, from: fill.peerLabel, lines: fill.anchors.length })}. Time by hand is in the player.`;
}

/**
 * Leave the run. `finished` says it reached its last line, which settles the
 * times it started from: a pass that ran to the end replaces the one before it.
 */
function end(
	view: EditorView,
	options: LyricSyncOptions,
	message: string,
	finished = false
): boolean {
	// A fill that timed the last line finished the run in the same press, so
	// its notice has had no time on screen at all. It is set again after the
	// leave, which drops it: a run that reached its end keeps the notice, and a
	// run that was stopped does not, because stopping is the user going on.
	const standing = finished ? view.state.field(lyricSyncField).fill : undefined;
	view.dispatch({
		effects: finished
			? [
					setLyricSyncEffect.of(false),
					settleRetimeEffect.of(null),
					...(standing ? [setFillEffect.of(standing)] : [])
				]
			: [setLyricSyncEffect.of(false)]
	});
	// Said after the dispatch, so it is the last word. Where stopping left the
	// retime question standing, the question has to survive being the last
	// word too, or a screen reader hears that the run stopped and never that
	// there is something to answer.
	const asked = lyricSyncRetime(view.state);
	options.announce(asked ? `${message} ${retimeQuestion(asked)}` : message);
	return true;
}

/**
 * How a run leaves when its audio goes: off, with the times it started from
 * let go.
 *
 * **A clean stop, and not the retime question.** The question is drawn in the
 * player, in the sync control's own slot, and the player leaves the screen
 * with the audio. Raised here it would be asked out loud with nowhere on
 * screen to answer it. So the new times stay, as they do when a draft is
 * left, and undo still takes each tap back.
 */
const leaveWithoutAudio = [setLyricSyncEffect.of(false), settleRetimeEffect.of(null)];

const audioGoneMessage = 'Sync stopped: the audio was detached.';

/**
 * Whether this transaction is the shell saying nothing is attached: it pushes
 * no playhead (`setMediaPlayhead(undefined)`), which is also how the time
 * column learns to leave.
 */
function audioGone(transaction: Transaction): boolean {
	return transaction.effects.some(
		(effect) => effect.is(setPlayheadEffect) && effect.value === undefined
	);
}

/** The retime question as it is read out, once, when it appears. */
function retimeQuestion(retime: LyricSyncRetime): string {
	return `${retime.changed} ${retime.changed === 1 ? 'line has a new time' : 'lines have new times'}. Keep the new timing or restore the previous timing in the player.`;
}

/**
 * Time the line the song is on.
 *
 * **The caret lands on the line that was just timed, not on the one coming
 * next.** A tap is a claim about the line starting *now*, so the row that lights
 * up has to be the row whose time just changed: that is the whole of the
 * feedback for the press, and read on the following line it is feedback about the
 * wrong thing. It is also what the user is doing between taps: reading along with
 * the line they are hearing, to check that the words match the music.
 *
 * So the advance is deferred to the front of the next tap, which is exactly when
 * it stops being wrong. `armed` is what distinguishes a run's first tap on a line
 * from its second.
 *
 * One transaction, not two: the anchor and the move are one press and have to be
 * one undo, and a selection change and an effect fit in the same dispatch.
 *
 * Exported because a finger has no `Space`. The transport's tap control is bound
 * to the command itself rather than to a synthesised key event, so the two paths
 * cannot drift into meaning different things, and everything the tap has to get
 * right (the offset, the deferred advance, ending on the last line) is written
 * once, here.
 */
export function lyricSyncTap(options: LyricSyncOptions) {
	return (view: EditorView): boolean => {
		const sync = view.state.field(lyricSyncField);
		if (!sync.active) return false;

		const reading = options.playback();
		if (reading === undefined || !Number.isFinite(reading.time)) {
			// The same exit the shell's own word that the audio is gone makes
			// (`leaveWithoutAudio`), for a tap that finds out first.
			view.dispatch({ effects: leaveWithoutAudio });
			options.announce(audioGoneMessage);
			options.notify(audioGoneMessage);
			return true;
		}

		// **A tap against a paused tape is refused, and the run holds.** The
		// transcription loop is listen, pause, think, and the transport keys are
		// bound to the window, so the tape can be stopped mid-run without the mode
		// ending. What a pause must not do is take taps: `liveTime()` goes on
		// reporting wherever the tape was parked, so a tap spent there would write
		// the pause's own moment onto the next line, wrong by however long the
		// pause lasted, with nothing on screen saying so, which is the automatic
		// stamp's failure arriving through `F8`. Refusing changes nothing visible
		// at all, so the sentence goes out on both channels: `announce` for the
		// live region, `notify` for a toast, because either alone loses an
		// audience. The key is still claimed: `Space` belongs to the run, paused
		// or not, and must not fall through to the document.
		if (!reading.playing) {
			const message = 'Sync is paused. Press play to keep tapping.';
			options.announce(message);
			options.notify(message);
			return true;
		}
		const time = reading.time;

		const caret = view.state.doc.lineAt(view.state.selection.main.head);
		// **The caret's line is not a promise that it can be timed.** A run ends on
		// the document changing, and a selection change is not one, so between
		// entering a run and its first tap the user can click a section header or a
		// blank line, and an un-armed tap taken at face value would stamp it. Every
		// downstream reader assumes that cannot happen: the linked fill pairs by
		// stampable line, the gutter draws no cell beside structure, and the skip
		// walks stampable lines only. So the un-armed tap walks forward from the
		// caret's own line exactly as an armed one walks forward from the line below,
		// and a caret already on a lyric line is what `stampableFrom` hands back
		// unchanged, which is every ordinary tap.
		const line = stampableFrom(view.state, sync.armed ? caret.number + 1 : caret.number);
		if (!line) return end(view, options, 'Every line is timed. Sync finished.', true);

		// The offset is a hand's wall-clock lateness, so what it costs in track
		// time scales with how fast the track is moving under that hand.
		const at = Math.max(0, time - tapOffsetSeconds * reading.rate);
		// A section this run has already filled taps like any other: the user went
		// back to it on purpose, and writing it again would be the shortcut taking
		// the correction away from them.
		const candidate = linkedFill(view.state, line, at, sync.filled);
		let fill = candidate && !sync.filled.includes(candidate.header) ? candidate : undefined;
		// A scoped run stops the fill at its own boundary, exactly as the fill
		// already stops at a peer's first gap: the user selected these lines and no
		// others, and a shortcut that dated lines outside the selection would break
		// the one promise the scope makes. Truncated rather than refused, so a
		// whole linked chorus selected at once still times itself in one tap.
		if (fill && sync.until !== undefined) {
			const boundary = sync.until;
			const kept = fill.anchors.filter((anchor) => anchor.pos <= boundary);
			if (kept.length === 0) fill = undefined;
			else if (kept.length < fill.anchors.length) {
				const lastKept = kept[kept.length - 1]!;
				fill = {
					...fill,
					anchors: kept,
					last: view.state.doc.lineAt(lastKept.pos),
					lastTime: lastKept.time
				};
			}
		}
		const landed = fill?.last ?? line;

		view.dispatch({
			effects: [
				// It overwrites, because timing a song is the act of replacing whatever
				// the last pass got wrong: a sync that refused would do nothing on a
				// second run over a part-timed draft, which is the common case.
				anchorLineEffect.of({ pos: line.from, time: at }),
				// One transaction for the whole section, so the fill is one undo and one
				// save exactly as a single tap is.
				...(fill?.anchors ?? []).map((anchor) =>
					anchorLineEffect.of({ pos: anchor.pos, time: anchor.time })
				),
				armEffect.of(true),
				...(fill
					? [
							markFilledEffect.of(fill.header),
							// The copied times are marked in the column until they are
							// heard, and the strip says what was written.
							markDerivedAnchorsEffect.of(fill.anchors),
							setFillEffect.of({
								from: fill.header,
								to: fill.to,
								first: fill.first,
								last: fill.final,
								label: fill.label,
								peerLabel: fill.peerLabel,
								anchors: fill.anchors
							})
						]
					: []),
				// The wash moves with the caret, in the same transaction.
				//
				// The marked line is the last anchor at or before the *playhead*, and the
				// playhead the field holds is `currentTime`, a `timeupdate`-fed mirror,
				// up to a tick stale. A tap stamps its line at `liveTime` minus the tap
				// offset, so whenever the mirror is more than that behind, the line just
				// timed sorts *after* the playhead on record: the caret moved, and the
				// yellow band stayed on the previous line until the next tick caught up.
				// That is about half of all taps, and it is the one moment in a run where
				// the two are read against each other.
				//
				// So the tap publishes the reading it already has. This is not a guessed
				// position: `playback().time` is `liveTime()`, the source's own playhead
				// read at the moment of the press, which is strictly fresher than the
				// mirror it replaces, and the next tick can only confirm it.
				//
				// A fill publishes where the tape is being sent instead, because the seek
				// below is issued in this same synchronous block: published live, the wash
				// would land on the section's first line while the caret sat on its last,
				// and the follow listener would scroll to one and then the other.
				setPlayheadEffect.of(fill?.lastTime ?? time),
				// A scoped run nudges nearest-edge instead of holding a reading line:
				// nothing moves while the landed line is visible, which it is in every
				// selection short of a viewport, and a taller one still keeps its
				// caret on screen.
				...(sync.until !== undefined ? [EditorView.scrollIntoView(landed.from)] : [])
			],
			selection: { anchor: landed.from }
		});
		if (sync.until === undefined) holdReadingLine(view, landed.from);

		if (fill) {
			// The tape goes where the caret went. A run is one pass over the document
			// against one pass of the audio, and the section between them has just been
			// answered: leaving the user to listen through a chorus that is already
			// timed is asking them to wait for a tap they are not going to make.
			options.onSeek(fill.lastTime);
		}
		// Said once, and last: where the fill also finished the run, the two are
		// one sentence, or the second announcement would replace the first.
		const said = fill ? fillAnnouncement(fill) : undefined;

		// Nothing left to time, so the run is over, and it ends here rather than on
		// a further tap, because a press that only stopped the mode would be a press
		// the user made expecting to time something. A scoped run's "nothing left"
		// is the selection's own last line, timed just now.
		const scopeDone = sync.until !== undefined && landed.from >= sync.until;
		if (scopeDone || !stampableFrom(view.state, landed.number + 1)) {
			return end(
				view,
				options,
				`${said ? `${said} ` : ''}Last ${scopeDone ? 'selected ' : ''}line timed at ${formatAnchorTime(fill?.lastTime ?? time)}. Sync finished.`,
				true
			);
		}
		if (said) options.announce(said);
		return true;
	};
}

/**
 * Refuse a linked fill: go back to the section's first line and time the rest
 * by hand.
 *
 * The copied times stay where they are, marked as copies, and each tap
 * replaces one. Clearing them first would leave a section of dashes behind a
 * user who pressed this and then stopped, which is less than they had; kept,
 * the worst case is the rhythm of the copy, still marked.
 *
 * Inside a run it is the line-number press on the section's first line, as
 * one control: the caret goes there armed and the tape goes to that line's
 * own time, so the next tap is the second line with a whole line of run-up.
 * After a run the fill itself finished, there is no run to move, so it starts
 * one over this section alone, entered exactly as a selection over those lines
 * would enter it. Either way this run does not fill the section again: the
 * tap that fills is the one on a section's first line, and that line is the
 * one already timed.
 */
export function lyricSyncTimeByHand(options: LyricSyncOptions) {
	return (view: EditorView): boolean => {
		const sync = view.state.field(lyricSyncField, false);
		const fill = sync?.fill;
		if (!sync || !fill) return false;
		const line = view.state.doc.lineAt(Math.min(fill.first, view.state.doc.length));
		const time = anchorTimeAt(view.state, line.from);
		const label = fill.label || 'This section';
		if (sync.active) {
			view.dispatch({
				effects: [
					armEffect.of(time !== undefined),
					setFillEffect.of(null),
					...(time !== undefined ? [setPlayheadEffect.of(time)] : []),
					...(sync.until !== undefined ? [EditorView.scrollIntoView(line.from)] : [])
				],
				selection: { anchor: line.from }
			});
			if (sync.until === undefined) holdReadingLine(view, line.from);
			if (time !== undefined) options.onSeek(time);
		} else {
			// Entering drops the notice with everything else a run starts clean
			// of, and the mode's own listener sends the tape to the line's time.
			view.dispatch({
				effects: [
					setLyricSyncEffect.of(true),
					scopeEffect.of(Math.min(fill.last, view.state.doc.length)),
					...(time !== undefined ? [armEffect.of(true)] : []),
					EditorView.scrollIntoView(line.from)
				],
				selection: { anchor: line.from }
			});
		}
		// The last word either way, so it is the one a screen reader keeps.
		options.announce(
			time === undefined
				? `${label}: tap each line to time it by hand.`
				: `${label}: back to ${formatAnchorTime(time)}. Tap each line to time it by hand.`
		);
		return true;
	};
}

/**
 * Undo the last tap.
 *
 * Without a way back one fumble means restarting the run, because every later tap
 * lands on the wrong line. It clears the line it leaves rather than merely
 * stepping off it, so that line is genuinely un-timed and the next tap writes it
 * fresh, and it goes back to the previous line, which is still timed and is
 * therefore still `armed`.
 *
 * **The tape backs up with the caret**, to the time that previous line already
 * carries. A run is one pass over the document against one pass of the audio, so
 * a step back that moved only the caret would leave the two ends in different
 * places: the user would be looking at the line before the fumble while hearing
 * whatever came after it, and the next tap would land as wrong as the one being
 * taken back. Seeking to the stored anchor rather than to the moment of the tap
 * also carries `tapOffsetSeconds` back with it, so the line starts a beat after
 * playback resumes and there is a run-up to tap against.
 *
 * Nothing is seeked where there is no line to go back to (the first tap of a run)
 * or where the one there is carries no time of its own. There is no moment to
 * go to, so the tap comes off and the audio is left where it is rather than being
 * sent somewhere invented.
 */
function stepBack(options: LyricSyncOptions) {
	return (view: EditorView): boolean => {
		const sync = view.state.field(lyricSyncField);
		if (!sync.active) return false;
		// Nothing has been timed yet, so there is no tap to take back.
		if (!sync.armed) return true;

		const line = view.state.doc.lineAt(view.state.selection.main.head);
		const previous = stampableBefore(view.state, line.number - 1);
		const resumeAt = previous ? anchorTimeAt(view.state, previous.from) : undefined;
		const spec: TransactionSpec = {
			effects: [
				clearLineAnchorEffect.of({ pos: line.from }),
				armEffect.of(previous !== undefined),
				...(previous && sync.until !== undefined ? [EditorView.scrollIntoView(previous.from)] : [])
			]
		};
		if (previous) spec.selection = { anchor: previous.from };
		view.dispatch(spec);
		if (previous && sync.until === undefined) holdReadingLine(view, previous.from);
		if (resumeAt !== undefined) options.onSeek(resumeAt);
		return true;
	};
}

/**
 * Where a skip forward would land: the timed line standing directly before the
 * next untimed one, and the moment it carries.
 *
 * `undefined` is most of the answer, and each branch is a refusal rather than a
 * miss. No untimed line ahead means there is nothing to skip to. An untimed
 * line whose predecessor is the caret's own line (or the caret line itself)
 * means the run is already aimed at it: the next tap times that line, and a
 * jump would move nothing or, worse, leave an untimed line behind the caret,
 * which is a line the run never comes back to.
 *
 * Exported on its own because the strip has to know whether to draw the
 * control at all: a skip that is offered and refuses is a press that reads as
 * broken, which is the failure `availableRates` exists to prevent.
 */
export function lyricSyncSkipTarget(state: EditorState): { line: Line; time: number } | undefined {
	// A scoped run's skip may not reach past its own boundary: the strip hides
	// the control for those runs, and this is the same refusal kept where the
	// command lives, so a caller that never learned about scopes cannot jump one.
	const until = state.field(lyricSyncField, false)?.until;
	const caret = state.doc.lineAt(state.selection.main.head);
	for (let candidate = caret.number; candidate <= state.doc.lines; candidate += 1) {
		const line = state.doc.line(candidate);
		if (until !== undefined && line.from > until) return undefined;
		if (!isStampableLine(line, state.doc, profileForState(state))) continue;
		if (anchorTimeAt(state, line.from) !== undefined) continue;
		// The first untimed stampable line at or after the caret. Everything
		// stampable between the caret and it is timed by construction, so landing
		// on its immediate predecessor never jumps over a line that still wants a
		// time.
		const previous = stampableBefore(state, line.number - 1);
		if (!previous || previous.number <= caret.number) return undefined;
		const time = anchorTimeAt(state, previous.from);
		if (time === undefined) return undefined;
		return { line: previous, time };
	}
	return undefined;
}

/**
 * Jump a run past the lines that are already timed.
 *
 * A song synced once and then edited (a long line split into two, in several
 * places) is timed everywhere except the new lines, and a resumed run only
 * knows how to pick up before the *first* gap. Reaching the later ones meant
 * listening through whole verses that were already right, or aiming a
 * line-number press by eye. This is that jump as one press: the caret lands on
 * the last timed line before the next untimed one, `armed`, and the tape goes
 * to that line's own anchor, so there is a whole line of run-up to tap
 * against, exactly as a resumed run gives itself.
 *
 * The seek goes through `onSeek`, the hook every other jump to an anchor uses,
 * so skipping and pressing a line number cannot come to mean different things
 * about where the tape ends up. The playhead is published in the same
 * transaction for the fill's reason: the seek is issued in this same
 * synchronous block, and read live the wash would land a tick behind the line
 * the caret just moved to.
 */
export function lyricSyncSkip(options: LyricSyncOptions) {
	return (view: EditorView): boolean => {
		if (!view.state.field(lyricSyncField).active) return false;
		const target = lyricSyncSkipTarget(view.state);
		if (!target) return false;
		view.dispatch({
			// Armed, because the landing line already has a time: the next tap
			// belongs to the untimed line below it, which is the whole point of the
			// jump.
			effects: [armEffect.of(true), setPlayheadEffect.of(target.time)],
			selection: { anchor: target.line.from }
		});
		holdReadingLine(view, target.line.from);
		options.onSeek(target.time);
		options.announce(
			`Skipped the timed lines to ${formatAnchorTime(target.time)}. The next line is untimed.`
		);
		return true;
	};
}

/**
 * Put a run's caret on the line the pointer just sent the tape to.
 *
 * A press on an anchored line's number plays from that moment, and outside a run
 * that is the whole of what it does. Inside one it cannot be: the caret is where
 * the next tap lands, so a tape that moved without it would leave the two ends of
 * the run in different places, which is the failure `stepBack` seeks for, met
 * from the other side.
 *
 * It is also a way out of a section filled from a linked peer, the one the
 * strip's `Time by hand` makes as a single press (`lyricSyncTimeByHand`):
 * pressing that section's first line number rewinds the tape to it and the run
 * walks the copy by hand from the line after, which is the first one the fill
 * wrote rather than the user's own tap.
 *
 * Called only from the line-number press, which is already narrowed to lines that
 * carry a time, so nothing here promises a rewind on a row the pointer cursor
 * says nothing about.
 */
export function syncMoveTo(view: EditorView, pos: number): boolean {
	const sync = view.state.field(lyricSyncField, false);
	if (!sync?.active) return false;
	const line = view.state.doc.lineAt(Math.min(Math.max(pos, 0), view.state.doc.length));
	if (!isStampableLine(line, view.state.doc, profileForState(view.state))) return false;
	view.dispatch({
		// Armed, for the same reason a resumed run is: the press landed on a line
		// that already has a time, so the next tap belongs to the one after it.
		//
		// It was disarmed once, on the reading that the press names the line the user
		// wants timed, and that tap could not have timed anything. The seek goes to
		// the pressed line's own stored anchor, so a tap against it can only rewrite
		// the moment it just rewound to, to within the reaction it takes to make it:
		// the caret does not move, the cell redraws the same `m:ss`, and the press
		// reads as swallowed. Every tap after it then works, which is the shape this
		// was reported in: one dead press per jump.
		//
		// A line whose time is actually wrong is not fixable that way either. Wrong
		// late means the rewind starts *after* the line began, so its opening is gone
		// before the tape is playing. Re-timing one line is `Ctrl-Alt-M` and the
		// column's own ± pair; stepping back onto one is `Backspace`, which clears the
		// anchor first and seeks to the line *before* it, so there is a run-up.
		effects: [
			armEffect.of(true),
			...(sync.until !== undefined ? [EditorView.scrollIntoView(line.from)] : [])
		],
		selection: { anchor: line.from }
	});
	if (sync.until === undefined) holdReadingLine(view, line.from);
	return true;
}

export function lyricSync(options: LyricSyncOptions): Extension {
	// When this editor last said a refused edit out loud. See `refusalRestMs`.
	let lastRefusal = Number.NEGATIVE_INFINITY;
	// The caret move a redone step is waiting to make, if one is. See the
	// `caretEffect` listener below.
	let pendingCaret: object | undefined;
	return [
		lyricSyncField,
		// A tap and a step back are steps of the editor's history (the anchors
		// see to that, in `line-anchors.ts`), and `armed` has to travel with them:
		// undo puts the caret back on the line it left, and whether the next tap
		// times that line or the one after is exactly what the flag says. Taken
		// back without it, the run's first tap would leave its line untimed and
		// time the second. Only steps that changed a time are answered here: a
		// skip or a line-number press arms without writing anything, and must not
		// become an undo step of its own.
		//
		// A fill's notice travels the same way, for the same reason: undo takes
		// the copied times back, and a notice left standing would be reporting
		// times that are no longer there, while redo has to say it again.
		invertedEffects.of((transaction) => {
			if (!lineAnchorsChangedBy(transaction)) return [];
			const before = transaction.startState.field(lyricSyncField);
			return [
				...(transaction.effects.some((effect) => effect.is(armEffect))
					? [armEffect.of(before.armed), caretEffect.of(transaction.startState.selection.main.head)]
					: []),
				...(transaction.effects.some((effect) => effect.is(setFillEffect))
					? [setFillEffect.of(before.fill ?? null)]
					: [])
			];
		}),
		// The held times travel with an edit that would otherwise lose one. See
		// `holdTimesEffect`. Only an edit asks: a set settled by an answer, by
		// another run or by `Delete line timings` changes no text, and a format
		// switch settles it for good, so undoing the switch does not ask again.
		invertedEffects.of((transaction) => {
			if (!transaction.docChanged || reformats(transaction)) return [];
			const before = transaction.startState.field(lyricSyncField);
			if (!before.startedFrom) return [];
			const anchors = lineAnchorSetLostBy(
				before.startedFrom,
				transaction.state.field(lyricSyncField).startedFrom ?? RangeSet.empty,
				transaction
			);
			return anchors ? [holdTimesEffect.of({ settles: before.settles, anchors })] : [];
		}),
		// **A scoped run does not scroll, and that includes the playhead follow.**
		// The reading-line hold exists for a pass over the whole song, where the
		// caret descends out of view; a scoped run's lines were on screen when the
		// user selected them, so pulling the document to a reading position on
		// entry (or on every playhead crossing while the run plays through its
		// few lines) is a jump nobody asked for, right after they carefully put
		// a selection where they were looking. The run's own moves use a
		// nearest-edge nudge instead, which scrolls nothing while the line is
		// visible; this facet is what stands the follow listener down.
		suppressPlayheadFollow.compute([lyricSyncField], (state) => {
			const sync = state.field(lyricSyncField);
			return sync.active && sync.until !== undefined;
		}),
		// **A run does not take typing, and says so where it can be seen.**
		//
		// A run is rhythmic pressing on the space bar with the eyes on the lyric,
		// so the keys beside it get hit. Taking the character ended the run,
		// paused the tape and left a stray letter at a line start, all on a press
		// nobody meant; ignoring it in silence, which is what holding the document
		// `EditorState.readOnly` once did, left the user typing at a line that
		// would not take it with no sign of why. So the edit is refused, the run
		// and the tape carry on, and the refusal is a sentence on both channels
		// naming the control that ends the mode (`refuseEditEffect`, below).
		//
		// A filter, because the edit must not happen at all: no character, no
		// moved caret, no history step. The transaction is replaced by one that
		// carries only the refusal, and CodeMirror redraws the line the browser
		// had already typed into.
		EditorState.transactionFilter.of((transaction) => {
			if (!transaction.startState.field(lyricSyncField).active) return transaction;
			const kind = lyricSyncDirectEdit(transaction);
			if (!kind) return transaction;
			return {
				effects: refuseEditEffect.of(kind),
				annotations: Transaction.addToHistory.of(false)
			};
		}),
		// **Any other change to the document ends the run.** A fix applied from
		// a panel, an undo that takes text back, a format switch: each is a
		// deliberate press somewhere other than the lyric, and each moves the
		// lines the run was counting through.
		//
		// An extender rather than a filter, because the effect has to ride the very
		// transaction that carried the edit: one undo step, one snapshot, and no
		// instant in which the document has changed while the mode is still on.
		EditorState.transactionExtender.of((transaction) =>
			(transaction.docChanged || reformats(transaction)) &&
			transaction.startState.field(lyricSyncField).active
				? { effects: setLyricSyncEffect.of(false) }
				: null
		),
		// Highest precedence, because `Space`, `Enter` and `Backspace` all belong to
		// the default keymap and every one of them has to be taken back while the
		// mode is on. Each command returns false when it is not, so the keys fall
		// straight through to their usual owners the rest of the time.
		//
		// This is the whole of what keeps the run's keys out of the document, now
		// that the document is not held read-only: while a run is under way each of
		// these commands returns true down every path it has, so the key is
		// answered here and its default never runs.
		//
		// **`Escape` is not here, and must not come back.** It plays and pauses,
		// in a run exactly as outside one, through the window's transport
		// binding. Bound here it ended the run, so the reflex every other moment
		// in the workbench teaches (pause with `Escape`) threw the user out
		// mid-song, and only while the caret happened to be in the lyric. Leaving
		// is its own press: the strip's control and the shell's sync chord, both
		// through the handle's `setLyricSync`.
		//
		// **No `preventDefault: true` on any of these.** That option prevents the
		// default even when the command returns *false*, so it would swallow the
		// space bar, backspace and the up arrow in an editor that is not syncing,
		// which is to say, almost always. Returning true already prevents the
		// default, and returning false is exactly the case that must not.
		Prec.highest(
			keymap.of([
				{ key: 'Space', run: lyricSyncTap(options) },
				{ key: 'Enter', run: lyricSyncTap(options) },
				{ key: 'Backspace', run: stepBack(options) },
				{ key: 'ArrowUp', run: stepBack(options) }
			])
		),
		// The refusal, said. Once per burst: the first refused key speaks and the
		// ones that follow it within `refusalRestMs` are the same mistake.
		EditorView.updateListener.of((update) => {
			let kind: 'type' | 'edit' | undefined;
			for (const transaction of update.transactions) {
				for (const effect of transaction.effects) {
					if (effect.is(refuseEditEffect)) kind = effect.value;
				}
			}
			if (!kind) return;
			const now = Date.now();
			const resting = now - lastRefusal < refusalRestMs;
			lastRefusal = now;
			if (resting) return;
			const message = kind === 'type' ? 'Stop syncing to type.' : 'Stop syncing to edit.';
			options.announce(message);
			options.notify(message);
		}),
		// A redone tap or step back puts the caret where the step had put it.
		// See `caretEffect`. Undo carries the effect too, and there it names the
		// selection history has already restored, so nothing moves.
		//
		// **The move waits for the update it answers to finish.** Dispatched from
		// inside this listener it nested a second update in the first: every
		// listener registered after this one saw the caret's update and then the
		// redo's, newest first. The snapshot bridge is the last of them, so the
		// shell was left holding history's selection, the line above the caret,
		// and the Song panel's line timing read and wrote that line. A microtask
		// runs once the redo's update has been handed to every listener, and
		// before the next key, so nothing sees the two out of order.
		//
		// A move not yet made is dropped by anything that places the caret or
		// changes the text after it: an undo made in the same breath as the redo
		// names its own caret, and the redone one must not land on top of it.
		EditorView.updateListener.of((update) => {
			let caret: number | undefined;
			for (const transaction of update.transactions) {
				for (const effect of transaction.effects) {
					if (effect.is(caretEffect)) caret = effect.value;
				}
			}
			if (caret === undefined) {
				if (update.docChanged || update.selectionSet) pendingCaret = undefined;
				return;
			}
			pendingCaret = undefined;
			const pos = Math.min(caret, update.state.doc.length);
			if (update.state.selection.main.head === pos) return;
			const move = {};
			pendingCaret = move;
			const { view } = update;
			queueMicrotask(() => {
				if (pendingCaret !== move) return;
				pendingCaret = undefined;
				const at = Math.min(pos, view.state.doc.length);
				if (view.state.selection.main.head === at) return;
				view.dispatch({
					selection: { anchor: at },
					effects: EditorView.scrollIntoView(at, { y: 'nearest' }),
					annotations: Transaction.addToHistory.of(false)
				});
			});
		}),
		// The linked fill's notice, reported whenever what the strip draws would
		// change: it appeared, its count moved, the run around it ended, it went.
		EditorView.updateListener.of((update) => {
			const before = lyricSyncFill(update.startState);
			const after = lyricSyncFill(update.state);
			if (
				before?.section === after?.section &&
				before?.from === after?.from &&
				before?.lines === after?.lines &&
				before?.syncing === after?.syncing
			)
				return;
			options.onFillChange?.(after);
		}),
		// The question a run stopped early leaves behind, reported whenever its
		// answer on screen would change. It is asked out loud once, when it first
		// appears: the strip draws it, and a screen reader has no other way to
		// learn that stopping left something to decide.
		EditorView.updateListener.of((update) => {
			const before = lyricSyncRetime(update.startState);
			const after = lyricSyncRetime(update.state);
			if (before?.changed === after?.changed) return;
			options.onRetimeChange?.(after);
			if (after && !before) {
				options.announce(`Sync stopped early. ${retimeQuestion(after)}`);
			}
		}),
		// One place the mode's change is reported, so it reads the same whether the
		// shell turned it on or off, the document ran out, or a change to the text
		// ended it.
		EditorView.updateListener.of((update) => {
			const before = update.startState.field(lyricSyncField).active;
			const state = update.state.field(lyricSyncField);
			if (before === state.active) return;
			if (!state.active) {
				const changedProfile = profileForState(update.startState) !== profileForState(update.state);
				if (changedProfile) options.onChange(false, undefined, undefined, 'profile');
				else options.onChange(false);
				// The one exit that was not asked for by name. `end` speaks for the
				// deliberate ones; this is a change made to the text from somewhere
				// else, and the run stopping is its side effect, so it is said on
				// both channels like every other thing a run does unasked.
				if (update.docChanged && !changedProfile) {
					const message = 'Sync stopped: the document changed.';
					options.announce(message);
					options.notify(message);
				} else if (update.transactions.some(audioGone)) {
					// The other exit nobody asked for by name.
					options.announce(audioGoneMessage);
					options.notify(audioGoneMessage);
				}
				return;
			}

			// Where the tape has to start, decided here rather than in the shell,
			// because the anchors are the editor's and this is the one moment their
			// answer matters to anyone else. `armed` on entry means exactly one
			// thing: the run begins on a line that already has a time (a resumed
			// pass, or a scoped run entering with a run-up), so that is the moment
			// to play from. A scoped run with no such line names no moment at all:
			// the tape stays where the user parked it, which is the only position
			// anybody deliberately chose.
			const scoped = state.until !== undefined;
			const resumeAt = state.armed
				? anchorTimeAt(update.state, update.state.selection.main.head)
				: undefined;
			options.onChange(true, resumeAt ?? (scoped ? undefined : 0), scoped);
			options.announce(
				scoped
					? resumeAt === undefined
						? 'Syncing the selection. The tape is where you left it.'
						: `Syncing the selection from ${formatAnchorTime(resumeAt)}.`
					: resumeAt === undefined
						? 'Sync started from the top.'
						: `Sync resumed at ${formatAnchorTime(resumeAt)}.`
			);
		}),
		EditorView.editorAttributes.of((view) =>
			lyricSyncActive(view.state)
				? {
						class: view.state.field(lyricSyncField).armed
							? 'll-syncing'
							: 'll-syncing ll-sync-waiting'
					}
				: null
		),
		syncRunLine.computeN(['doc', 'selection', lyricSyncField], (state) => {
			const sung = lyricSyncSungLine(state);
			return sung === undefined ? [] : [sung];
		}),
		// The line the first tap will write, marked in its own line-number cell.
		// `lineNumberMarkers` and not `gutterLineClass`: the fact is about this one
		// cell, and the latter would class the timestamp cell and the performer
		// bar beside it too.
		lineNumberMarkers.compute(['doc', 'selection', lyricSyncField], (state) => {
			const start = lyricSyncStartLine(state);
			return start ? RangeSet.of(syncStartMarker.range(start.from)) : RangeSet.empty;
		})
	];
}

/** The first line that still wants a time, if the song has one. */
function firstUntimed(state: EditorState): Line | undefined {
	for (let candidate = 1; candidate <= state.doc.lines; candidate += 1) {
		const line = state.doc.line(candidate);
		if (
			isStampableLine(line, state.doc, profileForState(state)) &&
			anchorTimeAt(state, line.from) === undefined
		)
			return line;
	}
	return undefined;
}

/**
 * Where a run begins, and whether that line is already timed: `armed`, so the
 * first tap advances off it rather than rewriting it. No line at all is a
 * document with nothing stampable in it.
 */
interface LyricSyncRunStart {
	line: Line | undefined;
	armed: boolean;
}

/**
 * Where a run begins, and whether it begins mid-song.
 *
 * A half-timed song picks up where it was left rather than starting over: the run
 * resumes on the **last line that already has a time**, `armed`, so the first tap
 * advances onto the first untimed line exactly as any other tap would. Landing
 * directly on the untimed line instead would mean tapping its opening syllable
 * from a standing start, with no run-up to hear it coming, and a whole line of
 * run-up is what makes the rhythm findable again.
 *
 * A song with nothing timed, and a song timed all the way through, both start
 * over from the top. The second is the only sensible reading of pressing sync on
 * finished work: there is nothing to resume, so it is a fresh pass.
 *
 * The line is the first *stampable* one rather than line 1: the top of a lyric is
 * usually a section header, and a tap spent on one is a tap thrown away.
 */
function runStart(state: EditorState): LyricSyncRunStart {
	const untimed = firstUntimed(state);
	if (!untimed) return { line: stampableFrom(state, 1), armed: false };
	const resume = stampableBefore(state, untimed.number - 1);
	if (!resume) return { line: untimed, armed: false };
	return { line: resume, armed: true };
}

/**
 * The lines a selection would scope a run to, if it names any.
 *
 * A selection is the one gesture that deliberately names a region: a caret is
 * parked somewhere after every interaction and carries no intent, which is why
 * the caret was refused this job. The scope is the stampable lines the
 * selection touches: headers and blanks inside it are skipped exactly as a
 * full pass skips them, and a selection touching none falls back to an
 * ordinary run, which is also what the strip's label promised in that state:
 * both read the same `isLyricLine` underneath, so the two cannot drift.
 *
 * A selection ending exactly at a line's start does not include that line:
 * sweeping over two whole lines routinely lands the head on the third's first
 * character, and timing a line nobody swept over would be the run guessing.
 */
function selectionScope(state: EditorState): { first: Line; last: Line } | undefined {
	const range = state.selection.main;
	if (range.empty) return undefined;
	const firstNumber = state.doc.lineAt(range.from).number;
	let lastNumber = state.doc.lineAt(range.to).number;
	if (lastNumber > firstNumber && range.to === state.doc.line(lastNumber).from) lastNumber -= 1;
	let first: Line | undefined;
	let last: Line | undefined;
	for (let number = firstNumber; number <= lastNumber; number += 1) {
		const line = state.doc.line(number);
		if (!isStampableLine(line, state.doc, profileForState(state))) continue;
		first ??= line;
		last = line;
	}
	return first && last ? { first, last } : undefined;
}

/**
 * Turn the mode on or off from outside.
 *
 * The caret and the tape have to begin in the same place: a run is one pass over
 * the lyric against one pass of the audio, so starting the tape at 0:00 and the
 * caret at whichever line was last clicked would time the wrong lines from the
 * first press. Which place that is comes from `runStart`; the shell learns the
 * matching moment through `onChange`.
 */
export function setLyricSync(view: EditorView, active: boolean): void {
	if (active === lyricSyncActive(view.state)) return;
	if (!active) {
		view.dispatch({ effects: setLyricSyncEffect.of(false) });
		return;
	}

	// A standing selection scopes the run to its own lines: the first tap times
	// the selection's first line, and timing its last ends the run. Where the
	// stampable line directly above the selection already has a time, the run
	// enters resume-style (caret on that line, armed, tape sent to its anchor),
	// so there is a whole line of run-up to tap against, exactly as a resumed
	// pass gives itself. Where it has none, the run starts disarmed on the
	// selection's first line and the tape is left alone (see `onChange`):
	// wherever the user parked it is the only position anybody chose, and the
	// worst a badly parked tape costs is waiting, never a wrong anchor: a tap
	// stamps `liveTime()`, so it is true whenever it is made. Entering collapses
	// the selection, which is also what consumed it: the run is its answer.
	const scope = selectionScope(view.state);
	if (scope) {
		const before = stampableBefore(view.state, scope.first.number - 1);
		const runup =
			before && anchorTimeAt(view.state, before.from) !== undefined ? before : undefined;
		const start = runup ?? scope.first;
		view.dispatch({
			// Order matters twice here: `setLyricSyncEffect` disarms and drops the
			// scope as it enters, so both the scope and any arming have to follow it.
			// No reading-line hold on the way in: the selection was on screen when
			// the user made it, and entry throwing the document to a reading
			// position is the scroll this mode has no use for. The nearest-edge
			// nudge moves nothing while the start line is visible and covers the one
			// case it is not: a run-up line sitting just above the fold.
			effects: [
				setLyricSyncEffect.of(true),
				scopeEffect.of(scope.last.from),
				...(runup ? [armEffect.of(true)] : []),
				EditorView.scrollIntoView(start.from)
			],
			selection: { anchor: start.from }
		});
		return;
	}

	const { line, armed } = runStart(view.state);
	const spec: TransactionSpec = {
		// Order matters: `setLyricSyncEffect` disarms as it enters, so the arming
		// for a resumed run has to come after it.
		effects: armed
			? [setLyricSyncEffect.of(true), armEffect.of(true)]
			: [setLyricSyncEffect.of(true)]
	};
	if (line) spec.selection = { anchor: line.from };
	view.dispatch(spec);
	if (line) holdReadingLine(view, line.from);
}

export const lyricSyncTheme = EditorView.baseTheme({
	// The mode is modal (`Space` is the tap rather than a character), so it has
	// to look like somewhere else. Typing still lands, and ends the run as it
	// does. A rail down the text's own edge, not a tint over it: the words are
	// what the user is reading against the music.
	//
	// `&` is the editor root, which is the element `editorAttributes` puts the
	// class on. Spelled as `.cm-editor.ll-syncing`, CodeMirror scopes the rule
	// under its own root class and asks for an editor inside the editor, which
	// matches nothing and draws nothing.
	'&.ll-syncing .cm-content': {
		boxShadow: 'inset 2px 0 0 0 var(--color-accent)'
	},
	// **One highlight in a run, and it is the line being sung.** The caret sits on
	// that line too, and its neutral row is an inset shadow, which paints over
	// the playhead's band. The band wins here. Once a long pause rests the band,
	// the caret's row is what is left.
	'&.ll-syncing .cm-activeLine.ll-current-line:not(.ll-current-line--rested)': {
		boxShadow: 'none'
	},
	// Before the first tap nothing is being sung, so no row is lit. A header that
	// says edits stay in this section keeps its own rail.
	'&.ll-sync-waiting .cm-activeLine:not(.ll-section-only-header)': {
		boxShadow: 'none'
	},
	// **The line the run starts on gets a pointer until the first tap.**
	//
	// A shape and not a hue: a triangle in the line number's own cell, hard
	// against the rail and aimed at the words, on one line and no other.
	//
	// Drawn with borders, not a glyph: `▸` is not in the lyric or mono faces,
	// and a fallback face would set its size and baseline for us.
	//
	// It is set in the number's own line of text, so the two are level whatever
	// the face does: centred on the line box, it stayed behind when a face put
	// its figures lower in that box. The figures stand on the baseline, one
	// `cap` tall. An empty inline block stands there too, by its bottom margin,
	// and half the difference in height puts the two middles together.
	//
	// The inline margins sum with its width to nothing, so the number does not
	// move and neither does the column: it is drawn in the cell's padding.
	'&.ll-syncing .cm-lineNumbers .ll-sync-start': {
		color: 'var(--color-text)',
		fontWeight: 'var(--font-weight-semibold)'
	},
	'&.ll-syncing .cm-lineNumbers .ll-sync-start::after': {
		content: '""',
		display: 'inline-block',
		// Ten by seven, ending `--space-0-5` short of the rail.
		borderBlock: 'calc(var(--space-1) * 1.25) solid transparent',
		borderInlineStart: 'calc(var(--space-1) * 1.75) solid var(--color-accent)',
		marginBlockEnd: 'calc((1cap - var(--space-1) * 2.5) / 2)',
		marginInline:
			'calc(var(--space-3) - var(--space-0-5) - var(--space-1) * 1.75) calc(var(--space-0-5) - var(--space-3))'
	}
});
