# The editor's edges: composition, clipboard metadata, and the audio drop

Touches: `src/lib/editor/clipboard-metadata.ts`,
`src/lib/editor/extensions/clipboard-metadata.ts`, `src/lib/editor/create-editor.ts`
(`audioFileDrop`, `createCallbackProxy`), `src/lib/editor/extensions/update-bridge.ts`,
`src/lib/editor/extensions/editor-state.ts`, context-derived decoration fields,
`src/lib/editor/contracts.ts`, `src/lib/editor/caps-lock-chords.ts`, `src/lib/conversion/`,
`src/lib/editor/extensions/conversion-state.ts`, `src/lib/editor/extensions/conversion-sections.ts`

## The rules

- Each draft owns one main writing format, fixed after original content or semantic formatting
  begins, including after clearing the lyrics. Only an untouched new draft offers inline
  creation choices. The last deliberate choice is the `newDraftProfile` preference; opening
  or importing a saved draft never changes it. Legacy records use their saved conversion
  profile, or Genius when absent, regardless of retained model ancestry.
- The populated toolbar names the main format, copies its exact text, and offers Export to
  the other format. The native export dialog edits independent plain output, never editor
  history, source metadata or selection. Copy and Download use the exact edited output.
  Edited output persists per draft, and no edit to the original removes it. It is saved with
  `base`, the generated output its edits have answered for (`ExportCopy` in
  `persistence/writing.ts`). Target generation is the pure `generateExport`
  (`conversion/export-output.ts`) without upgrading primary storage. Live switching is superseded for the application UI;
  the pure conversion engine and editor history APIs remain internal.
- A plain draft's explicit main profile remains authoritative when rich initialization is
  refused by a conversion limit. Musixmatch bracket and tag text stays literal in the editable
  fallback; parsing, clipboard attachment and later retained-detail imports use that same
  source profile. Opening reports the refusal without replacing the original text or claiming
  a Genius envelope. Shortening the source can make its retained operations available again.

- A rich draft's section boundary (`conversion-sections.ts`) is drawn as structure: its name
  in the small semibold UI face on the lyric column, then a hairline rule in `--color-border`
  running to the editor measure. The name's own `--color-surface` hides the stretch of rule
  it stands on, and it keeps its quiet-button hit area and hover fill. The rule is a
  pseudo-element of the widget row, so nothing reaches the document or the clipboard.
- The caret's line number takes the accent and the semibold weight: the editor's one
  current-state mark, in the color the open tool and the open finding use.

- Native non-pointer focus synchronizes the DOM selection through `EditorView.focus()`
  before the next key can edit. Pointer entry retains native placement and an active
  composition retains its own selection. The focus extension keeps this handoff local
  to the editor; profile changes never focus the editor or change lyrics for it.
  The same handler then compares the native selection with the state and corrects it, because
  CodeMirror trusts a record that is stale until `selectionchange` arrives. Without that,
  opening Find and pressing Escape at once typed at the start of the lyrics.
  `native-focus.svelte.test.ts` pins synchronous entry, the stale record and the
  pointer/composition boundaries.

- Complete Genius header discovery precedes source reconciliation in the committed editor
  transaction. Invertible performer effects update the editor context as well as the shell
  roster before a snapshot publishes, so consecutive native edits and history do not depend
  on a later shell refresh. Composition waits for its existing committed boundary.
  `named-performer-discovery.svelte.test.ts` pins controller, renderer and history together.

- Rich main drafts keep one `ConversionDocument`. `renderProfile` derives Genius or Musixmatch text
  without allocating IDs, changing authored forms, applying lint fixes or mutating metadata.
  Repeated internal profile switches preserve each projection byte for byte; main edits reconcile through the
  projection's exact ranges. Malformed or ambiguous syntax stays literal. A failed reconciliation
  preserves the latest typed text and the last valid checkpoint separately for recovery.
- `conversion-state.ts` commits text, model, selection, timing and links atomically. Internal switching is
  isolated in undo history, including text-identical views; choosing the current view is a no-op.
  IME changes finish before a queued switch. Undo retains the allocator high-water mark, including
  after save/reload, so a new edit never reuses a retired occurrence's ID. Selection and viewport
  follow occurrence mappings rather than searching for identical words.
- Roster-only inverses in rich drafts use that same commit boundary and isolated editor
  history, with an invertible performer delta. They revalidate affected records and refuse
  changes to retained voice or legend identities. A roster Undo cannot leave older lyric
  Undo/Redo able to restore an association without its performer record.
- Displaced section boundaries stay retained metadata with a range-free placement finding. Genius
  withholds their generated headings and Musixmatch withholds their widgets until explicit placement
  at an eligible lyric line start. Literal partial headers remain exact shared text.
- Musixmatch section boundaries are editor widgets backed by stable retained IDs. The tag
  opens Song details, and a section that is linked or has a copy also carries its link controls
  on the same rule (`section-links.md`); none of it becomes copied text. Voice decorations update in the same editor
  transaction as the projection so a native caret cannot jump during asynchronous shell updates.
  Retained Genius headings use the mono face and character wrapping at lyric row height. A draft's
  format is fixed once it has text, so a heading row does not reserve the height of the Musixmatch
  control row that would replace it; Musixmatch keeps a separate control row for each coincident
  empty section.
  Literal bracket lines, including nameless headers and headers authored as Musixmatch lyrics,
  keep ordinary lyric-row geometry; their brackets inherit the lyric face.
  Coarse-pointer rows retain the control touch floor. The workbench's persistent Section action
  replaces in-document headerless helper rows, which would otherwise appear only in Genius.
  `conversion.svelte.test.ts`, `conversion-identities.svelte.test.ts`,
  `conversion-history.svelte.test.ts` cover internal switching, undo, native typing, selection
  and scrolled passage continuity. `e2e/profile-workbench.spec.ts` covers fixed primaries,
  independent export, source history, reload and native typing through the application UI.
- Censored-word tasks accept the complete starred token in Musixmatch after explicit audible-prefix
  and audio-cutoff confirmation. The original starred spelling stays retained for Genius. The
  decision's profile names its source representation, so removing a mask decision restores that mask.
- Explicit semantic decisions use `resolveDecision` for both preview and commit. Range decisions
  cannot cut through a retained wording's transformed unit. Ambiguous selections refuse before
  changing any form, preserving surrounding lyrics for direct editing. Quantities require a complete
  selection, role and pronunciation; intervals require adjacent confirmed
  section types and recording-bound listening facts. The engine's same-line repeat operation requires independently
  selected lyric and notation ranges, count and separator. Additional occurrences receive fresh
  untimed identities without copied annotations or voices. None of these decisions is inferred
  merely by changing format. Diagnostic decisions open focused tasks in Review and invalidate stale previews.
  Standalone repeat placeholders use an explicitly chosen earlier section and fresh-copy count.
  The separate same-line operation has no workbench entry point; transcribe these repetitions directly.
	When a Musixmatch replacement clips an annotation edge, its delimiters follow the surviving
	words and leave separator whitespace outside. Nested syntax stays within that attachment;
	empty children keep their identities at its nearest surviving boundary. The lyric text stays
	exact, and enclosed or unrelated edits preserve authored annotation spacing.

- Rich selection copies use clipboard metadata version 2 with a validated conversion fragment
  and only its referenced performer identities. The exact `text/plain` flavor must match the
  fragment's active projection. A copied fragment contains wholly selected wrappers and sections,
  selected language ranges, and owned timing/link records; neighboring hidden lyrics and names
  never travel. A partial generated delimiter falls back to the exact selected text.
- The legend voice of a styled passage is clipboard payload (`voices`, in both metadata
  versions). A paste that lands as text hands it to the legend cleanup in its own transaction
  (`arrivingVoices`); a paste that attaches a fragment does not need it. The rule is in
  [performers](performers.md).
- Same-profile carrying pastes attach the validated fragment and allocate fresh record identities
  in one editor transaction. Performer ID collisions are remapped deterministically and the shell
  receives additions before the snapshot. The fragment keeps its default and explicit passage
  languages; receiving language ranges remain unchanged outside the pasted passage.
  Foreign-profile payloads preserve the exact pasted text
  and hold incompatible metadata for explicit review in Song. The passage preview names its source
  format and shows the exact receiving-format text; Apply commits text and details together, while
  Keep current text discards the pending metadata. A deliberate Interpret as Genius/Musixmatch
  action uses this same preview and commit path for selected ordinary text.
  A plain paste into a Musixmatch draft is still exact and is still CodeMirror's own. When
  it carries at least one complete header naming a reviewed song part
  (`recognizedSectionHeaders`), the editor tells the shell after the paste has landed
  (`onGeniusFormattingPasted`, with the range the paste landed in), and the shell converts
  the headers in that range as a second history step and says so in a toast with Undo
  (`convertPastedGeniusHeaders`). The start tray's `Paste lyrics` replaces the document
  without a paste event, so the controller asks for the same conversion over the whole
  document. `readGeniusFormatting` is the commit: the previewed route's own, without the
  preview, over every recognized header or only those starting in a given range. It reads only passages: one recognized header line and the lyrics under it, up to
  the next bracketed header of any kind, with neighbours merged into one run and one history
  step. A passage in which the draft already keeps something (a section, an annotation, a
  voice, a wording, a timing, a link) is left as lyric text and counted in `kept`, because
  the commit replaces what it reads and would take those details with it; when every header
  is in that state the action refuses and says so. `steps` undos return the exact bracketed
  lines. A bracketed vocal or `[?]` is never a header and is never converted. Pending reviews map
  through outside edits, including insertions and deletions adjacent to its boundaries, and
  invalidate when the passage is touched or the profile changes; undo
  restores the previous reviewed basis. Rich attachment that cannot preserve
  the exact projection uses the ordinary text paste and reports that its details were withheld.

- Section-header choices follow a fixed typical song progression, with more common section
  types first at the same stage. Draft contents and the insertion position affect numbered
  labels, never ordering; aliases retain the selected language pack's preferred order.
  Enter takes the first row, so a search ranks its matches (`matchRank`): the whole name,
  then the start of the name, then the start of a later word in it, then anywhere inside
  it, with the song progression kept inside each rank. Letters and digits are what is
  compared, so `prechorus` and `pre chorus` both name `Pre-Chorus`. Every change to the
  search returns the active row to the first match. With nothing typed the active row is
  the header of a section worded exactly like the stanza being named
  (`repeatedSectionName`), marked `suggested`, unless that header is numbered; otherwise
  it is the first row. Only a pointer that moves changes the active row, and the list
  keeps the height it opened at, so the field never moves while it is typed into.
  `editor-helpers.test.ts`, `SectionPicker.svelte.test.ts` and `EditorPane.svelte.test.ts`
  cover the ordering, the ranking, the suggestion and positional numbering.

- Startup motion belongs to the shell attachment, which may temporarily mask and reveal
  existing viewport `.cm-line` elements (or empty-document `.ll-placeholder-line` elements) using only opacity. It never splits text, wraps lines, inserts decorations, changes
  editor state, or materializes offscreen lines. Input cancels it before editing continues;
  clipboard text and CodeMirror's DOM ownership remain intact. See [Motion usage](../motion.md).

- The workbench preloads the editor's dynamic entry and static dependencies without
  evaluating them with the shell. View creation stays inside the browser mount lifetime;
  either async startup yield may be cancelled. A failed import or construction must replace
  the pending screen with a visible, announced refusal, never a permanently blocked editor.

- A document-changing snapshot carries the actual serializable edits and their preceding
  revision in `documentChange`. The update bridge composes withheld IME transactions and
  publishes their net mapping once with the committed snapshot. Selection-only snapshots
  carry no repeated edit. This metadata is presentation continuity, never persisted state or
  authority to apply an old fix. `keyboard-commands.svelte.test.ts` pins the composition boundary.

- Linking opens only through an explicit editor request, forwarded by `createCallbackProxy`
  and `EditorPane` to the shell panel. Opening it closes the current anchored overlay.
  Selecting a whole header, hovering its link marker, and focusing the marker do not open
  or redirect Linking. Marker clicks and Enter/Space request it without editing lyrics.
  `section-links.svelte.test.ts` and `overlay-state.test.ts` pin these boundaries.

- When the shell requests `diagnosticsInPanel`, hover never opens a diagnostic overlay.
  Deliberate underline and badge presses use `onDiagnosticReviewRequest` through
  `createCallbackProxy`, carrying the exact hit range for related occurrences; the shell owns
  Review navigation and focus. Nonempty selections
  and composition retain their editing behavior. `e2e/mobile-workbench.spec.ts` pins the
  mobile route; `EditorPane.svelte.test.ts` retains the desktop hover coverage.

- The empty-document ghost uses a natural-width inline-block one line high, with visible
  overflow for its localized rows. Keep it in flow: Chromium bulk multiline input beside
  an absolute or zero-width widget can leave a nonterminal BR that becomes an extra
  document newline. Native and drawn carets remain one row tall; placeholder rows never
  become lyric or clipboard text. `e2e/placeholder-input.spec.ts` pins exact insertion,
  including intentional terminal breaks.

- Devices whose primary pointer is coarse keep a visible native caret and selection handles;
  the custom desktop caret layer is hidden with `(pointer: coarse)`. A fine-primary-pointer
  desktop keeps its drawn caret even if a touchscreen is also available.
  `e2e/mobile-workbench.spec.ts` pins the native caret color and hidden layer;
  `caret-layer.svelte.test.ts` pins switching between touch and desktop cursors. Native handle dragging still needs
  an iOS device or simulator.

- Every editor↔shell hook must be added to `createCallbackProxy` in `create-editor.ts`, an
  explicit allow-list where a missing callback looks exactly like a feature that silently
  does nothing.
- The snapshot gate withholds IME preedit, then releases on `compositionend` or on a finalized
  `insertText` from a dead key. Safari may omit the former; CodeMirror repairs its own state from
  the latter, and LyricLint must repair its separate state as well. Active preedit is
  `insertCompositionText` and never takes this fallback. Context queued during that handoff flushes
  on CodeMirror's settled view update, without waiting for another character. Pins:
  `keyboard-commands.svelte.test.ts`, `EditorPane.svelte.test.ts`.
- A finalized `insertText` is only a request to check CodeMirror's recovery, never authority to end
  a composition itself. The gate releases only after public `compositionStarted` becomes false, so
  the Safari workaround cannot truncate a longer-lived composition in another browser. Pin:
  `keyboard-commands.svelte.test.ts` (*does not treat insertText as an ended composition…*).
- Every context-derived display (diagnostic underlines and badges, performer washes and gutter
  bars, dimmed markup, section helpers) maps its settled decorations through a document change
  and derives nothing from the new text. The shell refreshes them in the same task, before the
  next frame. Clearing them on every edit is superseded: it drew each mark twice per key.
  - An edit the shell has not answered by the next frame loses the carried marks before they are
    painted (`clearStaleDisplayEffect`). A provisional composition change (`isCompositionChange`)
    keeps them, because its refresh is withheld on purpose. Findings for an older revision clear
    the carried underlines too.
  - An edit in more than 64 places clears them instead (`carriesSettledDisplay`): mapping every
    mark of a 5,000-line linked song through 140 mirrored edits cost more than drawing them.
  - A carried mark is only a picture. Between the edit and the refresh, no press, focus or rest on
    an underline, count badge or section helper opens anything, and `diagnosticsForState` is empty.
  - A count badge is redrawn for each revision, so an edit closes its open menu and its items
    never hold a fix from an older text.
  - The performer payload (`performerGroupsField`) and the fix preview still clear on a committed
    edit.

  Pins: `context-updates.svelte.test.ts`, `EditorPane.svelte.test.ts` (*keeps every settled
  context decoration while a dead-key preedit is open*).
- Context effects follow their actual inputs. Diagnostics-only changes leave performer and syntax
  decoration intact; headerless helpers still follow ignored prose-header findings. After a
  document change the next context redraws every display, even if the edit was reversed before
  it arrived. `context-updates.svelte.test.ts` pins both selective updates and that redraw.
- A copy carries timings and links in a `text/html` flavor (`data-lyriclint`); `text/plain`
  stays byte-for-byte the selection's own slice, including while a decorative widget previews
  an unapplied fix. Decorations never add words to that output. The toolbar's `Copy lyrics`
  deliberately carries no metadata.
- An `.lrc` file dropped on the lyrics goes to the shell (`onTimedLyricsFileDropped`), with a song
  dropped beside it, and pasted LRC text is reported after it lands (`onTimedLyricsPasted`). The
  rules are in `line-anchors.md`, *Timed import*.
- A replacement paste may recover existing section links from the previous document's heading
  and lyric evidence (see `section-links.md`); it preserves local intent and changes no pasted words.
  A validated carrying clipboard takes precedence over that recovery:
  its payload is fragment-relative, guarded by the fragment's own line count, versioned,
  parsed trust-nothing (unreadable pieces drop, the rest applies), and timed only where
  it still runs forward: a carried timing lands after the anchor above the paste and
  before the anchor below it, strictly increasing, and anything earlier drops while the
  words still land.
- The extension owns a copy outright or leaves it to CodeMirror untouched: only a single
  range with something to carry, and only where the live DOM selection is the editor's own.
  With nothing selected it owns the caret's line only for that line's legend voices
  (`linewise`), and then does what CodeMirror's line copy does: the plain flavor is the line,
  a cut takes the line and its break, and the paste lands above the caret's line. A copy that
  carries only voices does not stand in for the link recovery of a replacement paste. A link
  travels only where its whole group is inside the copy; landed links go through
  `setSectionLinkEffect` (a second transaction), never the restore effect.
- A media source rides only as an id, only as a rider on a carrying copy, and lands as a
  restored (pending) record: a draft with audio keeps it, a build that cannot carry the
  source out does not adopt it, a provisional name titles nothing. `clipboardSource` /
  `adoptPastedSource` in `media-store.svelte.ts` are the two answers.
  Pins: `clipboard-metadata.test.ts` (arithmetic),
  `clipboard-metadata.svelte.test.ts` (real `DataTransfer`s, both directions),
  `media-store.test.ts` (adoption; loads count of zero).
- The audio drop `preventDefault()`s **only** when actually taking a file, because
  unconditionally preventing on `dragover` breaks CodeMirror's native text drop. Detection on `dragover`
  treats an empty `type` as a candidate; `dragleave` ignores a `relatedTarget` inside
  `contentDOM`. The affordance is an inset outline on the editor's own edge, never a box.
  `audio-drop.svelte.test.ts` asserts both halves.

- Profile passage restoration rounds scroll movement symmetrically at the browser's native scroll
  precision in CodeMirror's public measurement phase. It keeps no reading anchor between changes:
  each switch captures the current passage, including after user scrolling or layout changes.
  The expected post-conversion state and editor input revision are captured when scheduling.
  Intervening wheel, touch, pointer or keyboard input cancels restoration; CodeMirror's own
  layout clamping does not. Later movement during measurement still cancels the pending write.
  Known fractional widget heights can otherwise accumulate native scrollTop rounding bias;
  `conversion-scroll.svelte.test.ts` covers that independently of widget estimation.
- Viewport continuity captures geometry only while the editor is in view and visible.
  Phone Tools keeps the editor mounted but hidden; internal profile transactions preserve the
  document and history without capturing stale layout as a new scroll target. Clearing
  retains the explicit profile and removes lyrics and retained details in one history event.
  `conversion.svelte.test.ts` and `e2e/mobile-workbench.spec.ts` cover clear and history.

- English Genius-owned backing-vocal openings such as `(Yeah)`, `(Oh yes I am)` and `(Whatever)` lowercase
  in Musixmatch through the same conservative primitive as the native finding. Genius source
  bytes, explicit target spellings, names, pronouns and sentence starts remain retained.
  Saved model converter versions 1 and 2 keep their rendering on load. Creating a Musixmatch
  export uses the current version without modifying the main model. At the internal editor
  boundary, a profile switch adopts version 3 in one history event and Undo restores the prior
  version and text.
  `backing-vocal-case.test.ts` and `conversion.svelte.test.ts` cover old envelopes and Scribe reload.

- Hidden editor document changes retain CodeMirror's bounded viewport validation. A large
  insertion must not map the previous whole-document viewport into thousands of mounted
  offscreen lyric lines. The local `@codemirror/view` patch removes its hidden-view bypass;
  normal height-map, selection and scroll-target handling remain in that owner.
  Revealing the editor still reaches the exact final line. Pin: `conversion.svelte.test.ts`.

- A `Ctrl-Alt` letter answers with Caps Lock on. CodeMirror matches the letter the browser
  reports and, on Windows, never falls back to the key while Ctrl and Alt are held, so
  `capsLockChords` (`caps-lock-chords.ts`) reads the same bindings by their small letter. A
  letter that AltGr typed is never read as a chord. Pin: `keyboard-commands.svelte.test.ts`
  (*with Caps Lock on, as Windows reports it*).
- A letter typed with AltGr always wins over a chord. Chrome and Firefox on Windows report
  AltGr, and Ctrl with Alt standing in for it, as `AltGraph` with neither Ctrl nor Alt, so the
  two cannot be told apart and a chord on such a key is out of reach. `Alt-U` writes `[?]` for
  the layouts that put a character on AltGr+U (US-International, Polish), and replaces
  CodeMirror's redo of a selection there. Firefox on a Mac sets `AltGraph` whenever Option is
  held, so the flag alone is not proof of AltGr there.
