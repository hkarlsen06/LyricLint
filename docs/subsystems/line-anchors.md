# Line anchors and sync mode: timing lines against the audio

Touches: `src/lib/editor/extensions/line-anchors.ts`,
`src/lib/editor/extensions/lyric-sync.ts`, `src/lib/editor/keymap.ts`
(`Ctrl-Alt-M`, `Ctrl-Alt-Enter`), `src/lib/editor/contracts.ts`
(`onLyricSyncChange`, `onLyricSyncRetimeChange`, `onLyricSyncFillChange`, `onSeekMedia`,
`onRequestMediaPlayback`),
`src/lib/editor/create-editor.ts`, `src/lib/ui/state/workbench.svelte.ts`,
`src/lib/ui/tools/SongPanel.svelte`, `src/lib/editor/extensions/unclear-marks.ts`,
`src/lib/core/unclear-lyrics.ts`, `src/lib/ui/tools/UnclearLyrics.svelte`,
`src/lib/core/read-lrc.ts`, `src/lib/core/text-encoding.ts`

## The rules

- Timed exports preserve line ownership while removing recognized Genius annotation wrappers and style tags; Musixmatch text remains literal. SRT and VTT cues end at the next distinct displayed timestamp, or three seconds later when none exists, so simultaneous lines remain visible. LRC keeps each anchor time.

- The audio never moves the document (sync mode is the one exception); the document never
  moves the audio unless the gesture meant only that (timestamp press, anchored line-number
  press, `Ctrl-Alt-Enter`, and nothing else); typing writes no anchor at all. There is no
  automatic stamp, and it must not come back: a timing derived from when someone typed is
  wrong by an amount nobody can see.
- An anchor is a range over the line's text, never a point at `line.from`; erasure is
  detected by mapping the ends toward each other, never by `touchesRange` (whose `'cover'`
  verdict cannot tell a deletion from an edit). On a merge the earlier time wins.
- Anchors live on the draft; every `DraftRecord` copier must carry them (see
  `docs/subsystems/drafts.md`); setting one schedules its own save through
  `onLineAnchorsChanged`. The hook stays quiet for the draft being read back, which is
  `setLineAnchorsEffect` outside history (`addToHistory` off), and for nothing else.
- Every timing change is one step of the editor's history. A tap, a stamp, a nudge and a
  cleared time are one step each. A linked fill is one transaction and one step.
  `Delete line timings` is one step (`deleteLineAnchors`, `clearAllLineAnchorsEffect`); the
  shell's `setLineAnchors` replacement is the draft being read back and is never a step.
  `lineAnchorHistory` gives any recorded transaction that wrote, corrected or lost a time an
  inverse holding the whole previous set as positions (`restoreLineAnchorsEffect`), so `Ctrl-Z`
  takes back the timing change and no text, redo works, and undoing an edit that erased a
  timed line brings its time back. An edit that only carried the times along records nothing,
  and that is tested by carrying the set the edit left back through the edit's own inverse
  (`undoCarriesBack`): unless that returns every time to the line it was on, the edit records
  the previous set. Comparing the times in order is not that test. A merge into an untimed
  line and a whole song pasted over itself keep the list and move or lose the times on undo.
  Undo and redo report through `onLineAnchorsChanged`, so what is saved follows them, and the
  conversion model's own inverse restores the same set for a draft with retained details.
  A run's `armed` flag travels with a tap's step; a move that writes no time (skip, a
  line-number press) is not a step. A timing-only undo brings the changed line nearest the
  caret into view instead of the caret. Pinned in `line-anchors.test.ts`,
  `line-anchoring.svelte.test.ts`, `conversion.svelte.test.ts` and `workbench.test.ts`.
- Restore rides `pendingLineAnchors` → `setEditorHandle`; the capability is **checked**, not
  optionally called (`?.` once dropped a whole synced song into the headless placeholder
  handle), and `bindings.lineAnchors` falls back to the pending list, never `[]`.
  `workbench.test.ts` pins both halves.
- The timestamp column occupies no space until audio is attached. Detaching audio collapses
  it while retaining saved line times. With audio attached, the time is the play control, with edit and delete glyphs beside timed
  lines (stamp on untimed, ± pair while editing, step 0.25s, precise `m:ss.cc` only while open); `.ll-time-gutter` is
  `overflow: visible`; the reserve is the widest state written out padding included; the
  inline end is the overlay scrollbar's lane, measured against the scrollport in
  `line-anchoring.svelte.test.ts`. Everything in the gutter is `aria-hidden` all the way
  down. Do not give a gutter control an accessible name and call it done.
  Showing or hiding it can wrap a line, so it also changes an empty decoration, which makes
  CodeMirror read line heights again; without that, a song shorter than the sheet keeps its
  numbers and times a row off (`line-anchoring.svelte.test.ts`, *the timestamp column arriving*).
- Song's `Timing` section offers the caret's lyric line under `Time one line by hand`, the accessible timing surface: exact seconds,
  quarter-second corrections, playback-time stamping, and clear-one. It uses the same
  stampable-line predicate and anchor effects as the gutter, saving through the existing hook
  (`line-anchoring.svelte.test.ts`, `SongPanel.svelte.test.ts`). Unsaved exact-time input survives
  same-line selection and checking updates. Changing the draft, lyric line, line text, or saved
  time resets it to that line's saved value. Completed sync says Retime lyrics,
  naming the action instead of presenting an actionable status (`MediaStrip.svelte.test.ts`).
- The marked cell is the last anchor at or before the playhead, keyed on `currentFrom`; a
  cell is one line tall regardless of wrap; every row reserves the same width.
- A pause that lasts `washRestDelayMs` rests the wash across the marked line's text (fading
  out, only the way out animated) while the line number and the timestamp keep the color; it
  snaps back the moment playback resumes, and a paused seek re-lights it on the line the tape
  landed on. The shell passes `playing` alongside the position (`setMediaPlayhead(time,
  playing)`; omitted reads as running). `line-anchoring.svelte.test.ts` pins all three.
- Sync mode: the editor owns the mode, the shell reacts (`onLyricSyncChange`); pausing holds
  the run and a tap against a paused tape is refused out loud; no `preventDefault: true` on
  any sync binding (it swallows keys when the command returns false, cost a green suite once).
- The sync keymap binds `Space`, `Enter`, `Backspace` and `ArrowUp`, and never `Escape`.
  `Escape` plays and pauses in a run as it does outside one (`media.md`, "Keys"). A run is
  left by its own press: the strip's `Stop syncing`, the sync chord `Ctrl+Alt+S`, or timing
  the last line. The control and the chord both go through the handle's `setLyricSync`, which
  announces `Sync stopped.` unless stopping raised the retime question, and `end` appends
  that question to its own message so it is never the sentence that gets overwritten.
  `shortcuts.test.ts` fails if the keymap binds a key the shortcuts page does not name.
- A run does not take typing. A `transactionFilter` refuses every edit the hands make straight
  into the lyric (`lyricSyncDirectEdit`: read off CodeMirror's user event, so a letter, a dead
  key, an IME composition, a paste, a cut, a drop, a delete key and a copied or moved line are
  all covered on any layout): no character, no moved caret, no history step, and the run and
  the tape carry on. Every `input`, `delete`, `move` and `indent` event is the hands, except
  the events the app gives its own edits (`appEdits`: `input.atomic`, `input.profile`,
  `input.replace`, `input.keeponlyhere`, `input.clipboard-review`). An app edit with a new
  user event joins that list, or a run refuses it. `lyric-sync.test.ts` pins both lists. The
  refusal is said on both channels (`announce` and `onLyricSyncNotice`), once per burst of
  keys (`refusalRestMs`): `Stop syncing to type.` for a character, `Stop syncing to edit.` for
  the rest. Any other change to the document (a fix applied from a panel, an undo that takes
  text back) still ends the run in its own transaction, via a `transactionExtender`, and says
  `Sync stopped: the document changed.` on both channels. The shell draws every sync notice
  for `NOTICE_TOAST_DURATION`. Pinned in `line-anchoring.svelte.test.ts`.
- A run ends with its audio. The strip that carries `Stop syncing` is drawn only while a
  source is attached and the sync chord is bound only then, so a run that outlived its audio
  would refuse every edit with no way out on screen. When the shell pushes no playhead
  (`setMediaPlayhead(undefined)`: the source was detached or lost) the sync field leaves the
  run in that transaction, and a tap that finds no reading leaves the same way
  (`leaveWithoutAudio`). It is a clean stop: the times the run wrote stay and no retime
  question is raised, because the question is drawn in the strip, which leaves the screen
  with the audio. Undo still takes each tap back. `Sync stopped: the audio was detached.` is
  said on both channels. The field reads the effect itself, and no `transactionExtender` may
  add to that transaction: an extender's addition re-maps the transaction's effects and
  drops one whose value is `undefined`, which the playhead leaving is. Pinned in
  `line-anchoring.svelte.test.ts` and `workspace-sync-run.svelte.test.ts`.
- A run stopped before its last line that replaced or cleared a time standing at entry leaves
  a question, and the answer is the user's. The sync field holds the entry set
  (`startedFrom`, carried through edits like the live set), `lyricSyncRetime` counts the held
  lines whose time now differs, and `onLyricSyncRetimeChange` hands that count to the shell.
  An edit that drops or merges a held line records the set in its own inverse
  (`holdTimesEffect`, tested by `lineAnchorSetLostBy`), so undo holds that line's previous
  time again, and brings the question back where the edit had left nothing to ask. The
  inverse is ignored once the set has been settled since (`settles`): undoing an edit made
  before an answer does not ask again.
  `MediaStrip` draws `Keep new timing` and `Restore previous` in the sync control's own slot
  until one is pressed: no toast, no timeout, and no sync control beside it, so a second run
  cannot start over an open question. The sync chord holds to the same rule: while the
  question stands it starts no run, moves focus to the question, and says on both channels
  (`feedback.report`):
  `Choose Keep new timing or Restore previous before syncing again.`
  (`Workspace.svelte`'s `sync` callback, pinned in `workspace-sync-run.svelte.test.ts`.)
  `Restore previous` puts the held lines' times back as one history step
  (`restoreLineAnchorSet`) and leaves a line the run timed for the first time alone. Five
  things keep the new times without a press: reaching the last line of the song or of the
  selection, a run started through the handle, leaving the draft or switching lyric format,
  the audio leaving mid-run, and `Delete line timings`. Undo that leaves no held line
  different drops the question. A run that only timed untimed lines asks nothing. Pinned in
  `line-anchoring.svelte.test.ts` and `MediaStrip.svelte.test.ts`.
- A run is shown by its own marks (the start pointer, the highlight) and by the strip: `Stop
  syncing`, `Tap` and the keys. (Superseded: an accent rail down the whole text. It marked no
  line, and beside the performer bars it read as another one.) The marks are keyed on the
  `ll-syncing` class that `editorAttributes` sets on the editor root. A theme rule for a root
  class starts with `&`: naming `.cm-editor` asks for an editor inside the editor and matches
  nothing. `line-anchoring.svelte.test.ts` reads the computed style, since the class alone
  proves nothing.
- A run has one highlight, the line being sung. The user reads along that line and taps on
  hearing the next one start, so nothing marks the line below it. (Superseded: a pointer on the
  line the next tap would write, all run long. It drew the eye off the line being read.) The
  highlight is the playhead's own mark, and during a run it follows the taps, not the saved
  times: `lyricSync` provides `syncRunLine`, which `currentLineStart` reads first, so a retime
  pass does not light the next line at its old moment. While that band is lit the theme draws
  no neutral row for the caret, on any line: on the sung line its inset shadow painted over the
  band, and on a clicked header or blank line it was a second highlight.
- Before a run's first tap no row is lit (`ll-sync-waiting`), and the line the tap will write
  has its number cell classed `ll-sync-start`, read off the tap's own choice (`stampableFrom`,
  nothing past a scope's end). The theme draws a triangle in the cell's trailing padding, on
  the number's baseline and centred on `1cap`, so it is level with the figures: a shape, so the
  state does not rest on the accent hue, and no width, so entering a run moves no column. A
  resumed run starts on a timed line and never draws it.
- The strip's run slot carries the run's four keys as text (`Space` when the next line starts,
  `Backspace` take back, `Esc` pause or play by tape state, `Ctrl+Alt+S` stop), hidden on
  coarse pointers. Pinned with the two rules above in `line-anchoring.svelte.test.ts` and
  `MediaStrip.svelte.test.ts`.
- Switching lyric profiles ends a sync run in the profile transaction, including when both
  profiles show identical text. The callback carries the explicit `profile` exit reason so the
  shell preserves playback and playhead; the format announcement says that sync ended. Metadata
  changes that leave text and profile unchanged keep the run active. Other exits retain their
  existing pause behavior and callback shape. `workspace-conversion.svelte.test.ts` pins both.
- Taps stamp `liveTime()` minus `tapOffsetSeconds` (50ms wall-clock, multiplied by rate), and
  publish the reading they took in the same transaction; the caret lands on the line just
  timed, advance deferred to the next tap; `Backspace`/`ArrowUp` clear and seek back through
  `onSeekMedia`; blank lines and headers are skipped via the parser's own
  `isSectionHeaderLine`; the run resumes on the last timed line, armed.
- A selection scopes a run (`selectionCoversLyricLine` ↔ `selectionScope`, both over
  `isLyricLine`); a scoped run does not scroll and withholds the skip; absent `startAt`
  means leave the tape alone. The document otherwise follows at a reading line a third from
  the top (`holdReadingLine`, instant, only once the caret would pass it).
- The linked fill times a repeat from an earlier tapped peer's intervals (shape, never
  times) with six refusals (way-in only, earlier copy, stop at gaps, at time reversals, at
  structure divergence via `linePairingLimits`, once per section per run). Inside a
  run the line number's seek also moves the caret, armed (`syncMoveTo`), and stays armed.
- A linked fill says what it wrote in the strip, and the notice is not a toast. The sync
  field holds the fill (`fill`), `lyricSyncFill` reports the two sections and how many lines
  still carry a copied time, and `onLyricSyncFillChange` hands that to the shell. `MediaStrip`
  draws `Chorus 2: 3 lines timed from Chorus 1` and `Time by hand` on a line of its own above
  the controls (ordered to the top in the phone layout), so no control moves when it arrives
  or leaves. Both sections are named by `linkingSectionNames`, the Linking panel's own
  naming. The notice stands while the caret is in that section: a tap in the next section, a
  skip, a line-number press elsewhere and stopping the run each take it down, and undo of the
  fill takes it with the times (redo brings both back). A fill that times the last line ends
  the run in the same press, so the notice outlives a run that reached its end, until the
  caret leaves the section, the document changes or another run starts. `Time by hand`
  (`lyricSyncTimeByHand`, `timeLyricSyncByHand` on the handle) inside a run puts the caret on
  the section's first line, armed, and seeks to that line's time. After the run it starts a
  run scoped to that section, entered the same way. It clears no time. The editor announces
  the fill once and the shell does not announce again. Pinned in
  `line-anchoring.svelte.test.ts` and `MediaStrip.svelte.test.ts`.
- A time a linked fill copied is marked in the time column until it is heard or rewritten.
  `markDerivedAnchorsEffect` records the copied times in the anchor field (`derived`: carried
  through edits as the anchors are, never written to the draft, emptied when a draft is read
  back or the lyric format changes, `setArrives`). A draft with a conversion model restates
  the whole set beside every recorded step, its undo and its redo (`setLineAnchorsEffect`
  inside history), and that restatement empties nothing: it rides the transaction that marks
  a fill's copies. The open ± pair follows the same test: it closes when the set arrives, and
  through a restated set it stays while its line holds a time, so a nudge on such a draft
  leaves the pair for the next press. A line draws `ll-time-cell--derived`, a tilde hung off the start of the number, out
  of flow and with no width, while the time it carries is the copied one. So a tap, a stamp,
  a nudge or a cleared time takes the mark off with no bookkeeping, and undo of any of them
  puts it back. An entry is removed only when the tape has played `derivedHeardSeconds` of
  that line, measured between two readings on the line (`listening`) and never from the
  line's own time: a seek to an anchor can land a hair before it, at the far end of the line
  above. The time's hint says it is a copy that has not been played. Pinned in
  `line-anchors.test.ts` and `line-anchoring.svelte.test.ts`.
- A redone tap or step back puts the caret where the step had put it. History restores the
  selection an effect-only step started from, on redo as on undo, so the step's inverse
  carries the caret (`caretEffect`) and a listener in `lyricSync` moves it. Left alone, the
  next tap rewrote the redone line. The move is made in a microtask, once the redo's update
  has reached every listener. Dispatched from inside the listener it nested an update, the
  listeners after it saw the two newest first, and the snapshot bridge, which is last, left
  the shell holding history's selection: the Song panel's line timing then read and wrote the
  line above the caret. A move not yet made is dropped by a later caret, selection or text
  change. `line-anchoring.svelte.test.ts` reads the last snapshot after undo and redo.
- The tap is also a control (`Tap each line`), bound to the `lyricSyncTap` command, drawn on
  every pointer, never focusing the editor; entry focus is deferred one frame. Phone task
  views focus the tap control on entry to dismiss the keyboard, while desktop focuses
  the editor. `e2e/mobile-workbench.spec.ts` pins entry, repeated taps, and saved anchors. While a run is
  on, a bare space taps from anywhere short of a surface that types or presses with it.

### Timed import

- An `.lrc` file comes in by the routes text already has: `Import…` in the Open menu, a drop on the
  lyrics, a paste, and the start tray's `Paste lyrics`. `core/read-lrc.ts` reads it for all of them,
  and `describeLrc` in the same file is the one wording for what was kept and left out.
- `Import…` and a drop on a draft with lyrics open a new draft through `importLyrics`, which saves
  the open one first and never replaces it. A drop on an empty draft fills that draft, because its
  song may already be attached. A song dropped in the same gesture attaches after the lyrics have
  landed, so it goes to the draft they are in.
- A paste lands exactly, then `readPastedTimes` moves the times onto the lines as a second step of
  history (`seatTimedLyrics`), so one undo returns the pasted text. A paste counts as LRC when a
  quarter of its lines open with a time (`looksLikeLrc`), so a `[1:23]` note in ordinary lyrics
  stays a note. When no time has a fraction it takes two timed lines and more than half of them, so
  a short passage around one note is left alone too. A pasted time that would run backwards against the timed lines around it is left
  off and counted aloud.
- A line with several times is written out at each. Lines go in time order, and lines that share a
  time are all kept. An untimed header stays above the next timed line; any other untimed line stays
  below the previous one. A header takes no time. Blank rows become one stanza break, except in a
  file that writes one after nearly every line.
- A positive `offset` makes the times earlier, and no time goes below zero. An `offset` over an hour
  is left out. A file whose repeats write out past a 'scribe's limit is refused, and a paste of one
  stays as it landed. The title names an
  unnamed draft. The file's text is kept in `originalText`.
- `core/text-encoding.ts` reads UTF-8 and UTF-16 with certainty. Any older encoding is a guess from
  the bytes and the draft's language, and the message names it.
- While no song is attached the message says to add one, because the time column is not drawn.
- Pinned in `read-lrc.test.ts`, `text-encoding.test.ts`, `scribe-integration.test.ts`,
  `timed-lyrics.svelte.test.ts` and `e2e/timed-import.spec.ts`.

### Unclear lyrics

- A `[?]` written with `Ctrl-Alt-U` or the tray's button keeps where the audio stood
  (`AtomicDocumentEdit.heardAt`, `unclear-marks.ts`, `DraftRecord.unclearMarks`). It is a place to
  listen again and never a line time: no time column, timed export, sync run or cue point reads
  it. The rule against automatic stamps stands. Only the command writes a moment. A `[?]` that is
  typed, pasted or written by a fix has none.
- The moment is kept only when this attachment has played (`MediaPlayer.heard`). A song restored
  with its draft sits where the last session stopped, which says nothing about the line being
  written.
- Playing a gap starts at its line's own time when the line is timed, else `unclearRunInSeconds`
  (6) before the moment, because the mark is written after the words went past. Every surface
  shows that start, so the time drawn is the time that plays.
- A moment belongs to its three characters. An edit to them drops it, and undo returns it with the
  marker. An edit that rewrites the words around the marker and writes every marker back (a
  performer's tags around the line) keeps it. A linked copy of a new `[?]` gets no moment, because
  the audio was at the other section. Writing `[?]` over a selected `[?]` replaces the moment.
- It is stored as an offset, since one line can hold two gaps. Every reader checks that `[?]`
  stands there, and `copyUnclearMarks` drops what it cannot read instead of refusing the draft.
  The field is absent when empty. The clipboard does not carry it.
- `Ctrl-Alt-B` and `Ctrl-Alt-Shift-B` select the next and previous `[?]` in either format, wrapping,
  and never move the audio. `Ctrl-Alt-Enter` plays the one the caret's line holds.
- `Unclear lyrics` in Song lists the gaps while there are any. It is a list and not a finding: a
  correct `[?]` draws no diagnostic, no count on a tab and no question before Copy
  (`rules-catalog.md`). Pressing a row selects the marker. The time beside it is the play control,
  drawn as plain text while no audio is attached.
- Pinned in `unclear-marks.test.ts`, `unclear-lyrics.test.ts`, `line-anchoring.svelte.test.ts`,
  `UnclearLyrics.svelte.test.ts`, `workbench.test.ts` and `persistence.test.ts`.
