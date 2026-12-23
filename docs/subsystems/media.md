# The transport: playback, its keys, the strip, and what the song tells the draft

Touches: `src/lib/ui/state/media-player.svelte.ts`, `src/lib/ui/state/media-store.svelte.ts`,
`src/lib/ui/state/media-shortcuts.ts`, `src/lib/ui/state/stereo-sides.ts`,
`src/lib/ui/state/audio-excerpts.ts`,
`src/lib/ui/state/keyboard-inset.ts`,
`src/lib/ui/media/MediaStrip.svelte`, `src/lib/ui/media/MediaTransport.svelte`,
`src/lib/ui/media/MediaPicker.svelte`,
`src/lib/ui/media/MediaPickerBody.svelte`,
`src/lib/ui/styles/media.css`, `src/lib/persistence/media-repository.ts`,
`src/lib/ui/clipboard.ts`

## The rules

- `MediaStore.recordingId` identifies the recording behind audio-dependent decisions. Remote
  identity is the provider plus its actual video/track/song ID. Local attachments receive a
  fresh UUID outside the conversion engine; reconnecting the same remembered file handle keeps
  it, while selecting a replacement creates a new identity even for the same filename and size.
  The media record, conflict copies and workspace backups preserve this field. Backups cannot
  preserve a local handle, so reconnecting one through a picker counts as a new recording.
  The workspace synchronizes this identity only after the current draft's real editor and media
  restoration are ready. Active IME composition defers the update until the committed snapshot;
  a refused unchanged basis is not retried on every caret move. Updating the recording identity
  changes no editor history and leaves sync mode active when text and lyric profile stay the same.

- `storageSnapshot()` captures the local attachment, including its file handle and current
  position, alongside a draft save. It returns `undefined` while restoration is unresolved and
  `null` for an explicit detach. After an atomic conflict copy, `adoptDraftId()` moves the
  existing player's write ownership to the saved copy without detaching or restarting playback.
  In a generation-aware workbench, all media writes (attachment, detach, name, and playhead)
  schedule the guarded draft save instead of writing first under a potentially stale draft ID.
  Flush media checkpoints before flushing autosave. Standalone legacy media-store consumers
  retain their direct repository behavior.

- One transport, four sources behind `MediaSource`; a source reports, it never decides. Every
  rule (resume rewind, clamps, `liveTime()`, run-in cancellation) is written once against the
  interface. `media-test-audio.ts` is the stub both test files drive.
- Nothing draws in the transport while there is nothing to control. The editor
  tray's note button stays in place across empty, pending, and attached states:
  plus while empty, plain notes otherwise. It opens one shared dialog. When audio
  exists, the dialog leads with its cover, title, artist, and a minus button to
  detach it. Opening the dialog from the note button also starts reconnecting a
  remembered source. Source rows have their own icons, controls, and unboxed facts.
  The YouTube field shares the red play icon with Song, linking to YouTube. The Apple Music field
  uses the official music-note icon from the supplied badge;
  catalogue attribution keeps the full badge.
- Keys: `F7/F8/F9` and platform-modifier `J/K/L` (`Ctrl-` on macOS, `Alt-` elsewhere,
  `Ctrl-Alt-` universal); the reach-for keys are the `Escape` family (bare toggles,
  `Shift+Esc` back, `Alt+Esc` forward): bubble phase, standing down on `defaultPrevented`,
  while a native modal is active, or on presses targeted inside other dialogs.
  Diagnostic popovers dismiss at document bubble, before this window fallback, so attachment
  timing cannot change which action owns Escape.
  The toolbar and transport share `modalOwnsEscape`, including after modal content loses focus.
  `Edit this section only` stays active while
  attached audio takes Escape; without audio, that mode can claim Escape to exit.
  A control tooltip hides without consuming Escape, including when its owner has focus.
  Pointer interaction with YouTube returns focus to its video group; Tab entry and fullscreen
  keep provider keyboard access (`media-youtube.md`).
  A bare `Escape` with nothing attached loads
  a pending catalogue source, and never a pending local file: reopening a file takes a
  permission prompt or a file chooser, both need user activation, and `Escape` is the one
  key that never grants it. So the shell's `load` refuses a file, and `Reconnect audio`
  carries no `Esc` in its tooltip and no `aria-keyshortcuts`, while `Load audio` keeps both.
  `Escape` plays and pauses during a sync run exactly as outside one, from the lyric and
  from every other focus alike; no sync binding claims it. `Ctrl+Alt+S` (`matchSyncChord`,
  physical `KeyS`, capture phase, AltGr refused, standing down under a modal, once per
  press) starts a run where the strip offers one and stops a run wherever it is, and the
  sync control names it in its `title` and `aria-keyshortcuts`. While the retime question
  stands the strip offers no run, so the chord starts none: it is still taken, reports
  `Choose Keep new timing or Restore previous before syncing again.` (`feedback.report`) and
  focuses the question group (`line-anchors.md`). Only the one-modifier
  fallback is named on screen, in the shared tooltip.
- `bindTransportShortcuts` is window-level, capture phase, physical-key matched
  (`event.code`), and prevents nothing it did not handle; the editor does not know these keys
  exist. Alt-letter bindings never fire on a mac (`Alt-p` history). The alias tests pin
  existence, not the macOS failure. `keyboard-commands.svelte.test.ts` asserts the triad
  reaches the window from inside the editor.
- A press made before the source is ready is remembered (`playWhenReady`), reported
  (`playing` includes intent, so a second press cancels), cleared by failure, and drawn
  (`player.starting` puts the `LoadingMark` in the glyph's own slot; label stays `Pause`,
  `aria-busy` carries the wait). The loading mark is deliberately scarce: `currentColor`,
  `1em`, slowed not stopped under reduced motion, always in a slot that already had a size.
- Back/forward step between cue points only within `cueStepReach` (10s); beyond that the 2s
  nudge takes over in both directions (`cueBefore`/`cueAfter`, pinned in
  `media-player.test.ts`).
- Catalogue searches return an explicit `attached` outcome for a pasted link. Existing
  source state never decides whether a search should close (`MediaPicker.svelte.test.ts`).
- Side-control labels use the same cue lookup as transport: outside the 10s cue reach they
  name the 2s nudge, even when other lines are timed (`MediaStrip.svelte.test.ts`).
- `Sides only` (`stereo-sides.ts`) plays what a stereo file's two channels do not share. It never
  draws for mono, two identical channels, one empty channel, surround, raw AAC, an Ogg file whose own
  length differs from the player's by more than 0.1s, or a streaming source, whose sound this page
  never receives. Nor over 10 minutes or 150 MB, or on touch over 7 minutes or 30 MB, because a press
  decodes the whole song (measured in WebKit: about 25 MB a minute, and five times the file).
  `player.sidesOnly` is `undefined` for all of those.
- **Attaching a song never decodes it.** `findSides` reads the header and decodes a few pieces of
  about a second (`audio-excerpts.ts`), so somebody who never presses the button pays nothing. Where
  no piece can be cut (ALAC, WebM) or only the opening can (Ogg), the button draws and the press
  finds out. A press that finds nothing, or a length more than 0.1s off, says so and takes the button
  away.
- The sides are a second file, made on the device by the first press and played by a second plain
  `Audio` element. **Never route a playing element through Web Audio.** In WebKit the sound then sits
  0.1 to 1.2s from the element's `currentTime`, for the rest of that element's life, and lyrics are
  timed by that clock. `e2e/sides-only.spec.ts` counts live contexts and measures the sound.
- Only the element that is heard counts for events and the clock (`current()`). A change-over seeks the
  silent one a little ahead, starts it when the other gets there, and
  pauses the other once the new clock moves (WebKit reports playing about 0.4s too early), so going back
  is the untouched song. A new attachment and a sync run both return to the whole mix.
- The song plays on while its sides are made (`sidesPending`). After 600ms the button reads `Cancel`
  under an hourglass, and a press at any time stops the work. The made file is let go with its song:
  another source, detaching, another 'scribe, or leaving the workbench, which also stops the song.
- The makeup gain is one number for the whole file (BS.1770 loudness, over the moments with something
  at the sides). It does not follow the music; a limiter only catches the peaks.
- The player row never scrolls beside an open panel at 1100px and up. By its own width, the row first
  drops the words `Sides only` and shortens the file's name, then drops the name, which the audio
  dialog leads with. Pinned for the ordinary window in `e2e/sides-only.spec.ts`.
- A replay passage is explicit and session-scoped: Loop, End here, then press the active range to stop.
  It clears on source changes, outside seeks, and sync entry; pausing stays inside the passage
  (`media-player.test.ts`, `MediaStrip.svelte.test.ts`).
- Two defaults do the work: resume backs up 2s (cancelled by deliberate placement) and
  `preservesPitch` is on.
- The player lives in the stable `.workspace-media` sibling of `.editor-region`, on `--color-chrome`. Catalogue song
  identity and attribution sit above the controls in the same surface; the control row
  keeps compact targets on desktop and 44px transport targets on touch devices (`MediaStrip.svelte.test.ts`). At narrow touch widths,
  Audio explicitly discloses artwork and timing in the existing strip; wider touch layouts show those controls directly. Playback and seek stay visible.
  With a software keyboard up, the whole phone workspace fits the visual viewport and the
  transport stays in flow; task navigation hides until the keyboard is dismissed. Wider layouts retain the `--keyboard-top` fallback (visualViewport
  only, never `window.innerHeight`). `keepFocus` preserves focus on mouse and touch presses.
- The player is an unboxed chrome area with spacing from the editor and footer. Its seek input clears the shared input shadow and hover
  background, so only the track and thumb draw; Play uses the default button tier beside
  quiet step controls. `MediaStrip.svelte.test.ts` pins the scrubber reset.
- Audio and playhead belong to the draft, in the `mediaHandles` table (bytes never stored;
  handle, name, number). The boot draft goes through `openFor` directly; a restored position
  is held until metadata; the hide-flush reads `player.liveTime()`; writes go against
  `ownerDraftId`. `delete`/`deleteAll` clear media in their own transactions.
- The song names the draft only over `DEFAULT_DRAFT_TITLE`, decided in the media store: a
  pasted link's URL and an over-long filename are worse than nothing and stay quiet; the late
  `named` arrives through the same suggestion stream.
- `player.artwork` is the one cover fact; the player identity row draws on the *name*, not the
  picture; a video gets no band (its player already shows the frame). Artwork commands are
  one `ArtworkActions.svelte`; `downloadImage` falls back to opening a tab
  (`clipboard.svelte.test.ts`). Song details is a `<dl>` with `display: contents` rows,
  every value a press, credits split by `creditSegments` (joins back byte-for-byte:
  `SongFacts.svelte.test.ts` measures the pieces meeting). A copied value gains a double
  underline and an announcement without moving neighboring values. Clipboard refusal clears
  earlier success feedback and uses the shared visible and announced error report.
- `drawsCoverBand(sourceKind)` decides whether the player has a catalogue identity row; the
  third-party mark travels with the name (`MediaAttribution.svelte`, one component).
