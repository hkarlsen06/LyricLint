# Mobile workbench: writing, reviewing, and tools

Touches: `src/lib/ui/styles/responsive.css`, `src/lib/ui/styles/responsive-shared.css`,
`src/lib/ui/state/phone-layout.ts`,
`src/lib/ui/layout/Workspace.svelte`, `src/lib/ui/layout/RightPanel.svelte`,
`src/lib/ui/layout/EditorActions.svelte`, `src/lib/ui/layout/DocumentToolbar.svelte`,
`src/lib/editor/extensions/linked-edit.ts`,
`src/lib/ui/state/keyboard-inset.ts`, `src/app.html`

## The rules

- Phones open in Write, with the lyrics taking the available height. The labelled
  Write, Review (with the count of visible Review rows, one per decision: `Review (3)`), and
  Tools controls switch task views. They are one segmented control across the bar; the current
  view is raised out of the track and pressed, so the state never rests on color.
  The editor remains mounted; selection, undo history, and scroll position survive.
  Linking is a tool within Tools, and holds the overview. A deliberate editor or Review request
  opens the link review as a full-screen sheet over the view that is showing, without switching
  views or opening the keyboard. The sheet scrolls as one page: its title and its action band
  stay, and the tick boxes leave with the lyric, so there is no scroller inside a scroller. When
  the control that opened the review is gone after the press (a finding that linking settled),
  focus goes to the showing view's control, never to the lyrics. Linking line buttons return to
  Write and reveal the header, focusing the Write control instead of opening the typing keyboard.
  `e2e/mobile-workbench.spec.ts` pins the writing, tools, rotation, and recovery flow.
- `PHONE_WORKSPACE_QUERY` selects task views only on primary coarse pointers at or below
  `68rem`. It aliases the shared interaction query used by the editor. The matching CSS
  query must move with it. Fine-pointer windows retain the split and the explicit Expand
  editor control at every width. Their document commands stay in the toolbar too, except
  between 56rem and 78rem on a draft whose Export draws, where they fold into `Document`
  so the outputs stay in the window (`docs/subsystems/shell.md`, the toolbar rule); under
  56rem the bar takes a second row and draws them all. `DesktopWorkspace.svelte.test.ts` pins narrow
  mouse-driven windows; `DocumentToolbar.svelte.test.ts` pins the fold; `MobileWorkspace.svelte.test.ts` uses real coarse-pointer task views. `Workspace.svelte.test.ts` pins expansion.
- Review opens the list with no automatic preview. The list replaces the editor, so each row
  says what it is about where a desktop row says what it is drawn from: after the severity
  glyph and `Line 53` (or `5 places`) comes the flagged lyric line with its words marked, the
  first place's line for a row with several, and no source. A link row names the song part
  and its copies instead (`Chorus, 3 copies`, `repeatSummary` in `diagnostics/excerpt.ts`).
  The line wraps beside the location and never widens the page. The sources are on the open
  finding. Pin: `LinterPanel.svelte.test.ts` (*says what each row is about on a phone…*,
  *keeps the source on a desktop row…*). Selecting a finding reveals the real
  editor above one decision surface, sharing the ordinary diagnostic implementation and
  diff. Tapping an editor underline or count badge opens the chosen finding in this same
  Review surface and transfers focus out of the editor; mobile diagnostic popovers and
  cluster menus stay closed. A decision with several places draws its place stepper under
  the meta line, so it is in view above the bottom navigation when the decision opens, and
  the rows keep the order they were drawn in until Review is shown again. All findings
  returns to the list. Its row, with the pager, is pinned to the top of the pane and the finding
  scrolls under it (*the way out of a phone finding stays in view…*). Setting the last finding aside moves focus to that button and shows the
  pane from its top, so its message is read rather than scrolled past. Typing that removes the open finding never moves the editor's
  selection or focus (see the diagnostics rules). `e2e/mobile-workbench.spec.ts` pins the
  fix flow.
- A phone draws the last fix's receipt (see the diagnostics rules) on whichever of its two
  surfaces is showing. The Review list replaces the lyrics, so it holds the receipt at its
  foot, above the bottom navigation, whatever was pressed. An open finding sits under the
  real lyrics in a pane too short to give a row away, so there the receipt rides the foot
  of the lyrics, inside the sheet; Write and Tools draw it there too. Several changed lines
  fold behind their count (`7 lines`) so the strip is one finger-tall row until asked. A
  line pressed from the list opens Write on that line, with focus on the Write control so
  the keyboard stays down. Pins: `MobileWorkspace.svelte.test.ts` (*a phone fix leaves its
  receipt…*, *the phone list keeps the bulk fix receipt…*), `fix-receipt.test.ts`
  (`fixReceiptHome`).
- A focused conversion task uses the panel's full phone height. Its exact lyric-line excerpt
  marks the target in bold, and Edit in lyrics returns to Write with that range selected.
  Back to Review and Edit in lyrics share one wrapping navigation row above the task heading.
  The real editor stays mounted and hidden during the task, retaining history and playback;
  Back to Review restores the ordinary finding and its editor context. A retained repeat header opens its exact Genius range in Write. Passage handoffs restore their captured selection after Write becomes visible. Explicit Edit in lyrics and Edit header actions focus the editor for immediate typing; Show passage and comparison navigation focus the Write control without opening the keyboard. Quantity tasks use
  an exact selected canonical ASCII integer without a duplicate value field or assumptions about
  meaning or pronunciation. Other source forms retain the exact-value field. Custom exact
  output stays in a named disclosure; required sung words are visible and labelled required. When sung words are already required, the disclosure names its remaining custom digit form. Exact sung wording wraps in a four-row, vertically resizable field; its value still must describe one lyric line. The policy owner proves source digit identity against the supplied exact value without a duplicate digit field. Apply quantity names the deliberate lyric change.
  Instrumental start and end fields share one aligned row, with full labels and touch sizes,
  leaving room for the confirmed preview and Save action.
  Conversion task disclosures keep a full touch-height row as their contents expand below.
  `MobileWorkspace.svelte.test.ts` pins the single scroll region and edit handoff.
- Revealing a saved ignored or accepted finding opens its passage in Write without restoring
  the finding or opening the typing keyboard. `MobileWorkspace.svelte.test.ts` pins the reveal,
  selection, retained choice, and focus on the Write control.
- No arrival takes the keyboard on a coarse pointer. A load, New, Open, an import and `Paste
  lyrics` all leave focus where it was, in the phone layout and on a tablet
  in the desktop one, where a fine pointer hands the keyboard to the lyrics
  (`docs/subsystems/shell.md`, the arrival rule). `e2e/lyrics-focus.spec.ts` (*a phone*) pins it.
- Portrait and landscape both work. There is no orientation gate or desktop recommendation
  toast. `e2e/lyriclint.spec.ts` pins both orientations and the absence of the recommendation.
- Document and Selection language remain separate commands within Write, inside the phone Document disclosure. Closing the language modal returns to its trigger; Escape then closes Document and returns to Document without opening the keyboard.
- Mobile document commands live behind the named Document disclosure; identity, the fixed
  format tag, and Copy or Paste remain visible. A new draft's format question or line sits at the foot of the
  Write view's sheet. In a Genius 'scribe with `Musixmatch tools` off there is no tag or Export,
  so Copy joins the title row and the lyrics get the second one; under 22.5rem wide it stays on
  its own row, because the title would be cut to a few letters. A failed save takes a line under
  the title there and never moves Copy (`MobileCommands.svelte.test.ts`). Otherwise the toolbar reserves an identity row and a command
  row, with Document resting muted beside Open and the truncated title; switching formats in
  one click never moves the Copy target. The command row starts with the format tag and Export (default tier) as one group and ends
  with the contrast Copy, both outputs without glyphs. Export stays clear of the Document
  menu, which hangs over the row's far end and stays open after a history command. The editing commands (Section, Find, audio) are the sheet's header strip rather than
  a loose row between the toolbar and the sheet. Retained section
  widgets open Song, and Show passage returns to Write without opening the keyboard.
  `e2e/profile-workbench.spec.ts` covers these bounds and handoffs. Touch editing actions are named, and `Assign voices` draws from the shared
  `assignmentEntry` predicate: over selected lyrics, and for a bare caret in a section it can ask
  about (`docs/subsystems/performers.md`). `MobileCommands.svelte.test.ts` pins bounds, dismissal, and selection.
- In Write, a linked section's scope is one bar under the editing strip, in a Genius and in a
  Musixmatch draft, drawn by the editor across the top edge of the lyrics while the caret is in
  that section. The strip keeps its own
  commands: beside `Assign voices` and the other four it has 71px free at 390px wide and 41px
  at 360px, which holds no sentence. The bar is 44px high, lies over the lyrics without moving
  them, and moves to the bottom edge when the caret's line would be under it. It names the
  section and counts what the next key reaches (`Editing 3 choruses`), and pressing it opens
  both ways of typing and `Manage linking` below it. After a linked edit the receipt is a row of
  the same bar: the sentence, `Keep only here` and `Undo`, each 44px, with no line jumps. A
  linked Genius header draws its link icon alone. A linked Musixmatch rule keeps its two
  controls and the word `Linked`, and leaves the sentence to the bar, where it cannot be cut
  short. `docs/subsystems/section-links.md` holds the rules, and
  `linked-scope-phone.svelte.test.ts` and `conversion-linked-phone.svelte.test.ts` pin sizes and
  bounds in each format.
- Frequent buttons, icon controls, severity filters and text fields use `--control-height-touch` (44px)
  on touch screens at every width. Shared size floors outrank compact route styles even
  when those sheets load later. Switches keep their compact tracks with a shared hit area of at least
  44px in both dimensions; hit testing covers the target beyond its painted bounds.
  Nothing a finger types into is smaller than 16px. Preserve pinch zoom:
  `src/app.html` stays `width=device-width, initial-scale=1`. The reference search field
  has an explicit override because its class otherwise outranks the input selector. Workbench
  fields share a height floor on every surface, including panels outside the workspace. They
  have a stronger workspace-scoped font floor to beat component font shorthands, including
  the Assistant composer. Language search repeats the font floor in its component, where
  Svelte's scoped descendant selector otherwise outranks the shared rule.
  Language-choice rows and the header picker's rows repeat the touch-height floor in their
  scoped component styles.
  The performer picker's name field repeats both floors for the same reason: its scoped
  `.chip--input` class outranks the shared input rule (`EditorPane.svelte.test.ts` measures it
  under touch emulation).
- The media strip and visible YouTube frame have stable workspace lifetimes outside the
  editor and tool regions. Switching views never remounts playback. At narrow touch widths,
  Audio discloses artwork and secondary timing controls in its own surface; wider touch layouts
  show those controls directly. Active sync keeps its controls visible.
  `MediaStrip.svelte.test.ts` pins disclosure, target bounds, and playback focus behavior.
- Song keeps its file exports, including available timed lyrics, before the growing passage
  language controls so ordinary exports remain in the first usable phone viewport.
- The mobile workspace always fits the visual viewport's height and offset, including
  rotation with an already-open keyboard. Pinch zoom keeps the pre-zoom layout. Transport remains in flow. Write/Review/Tools hides while the keyboard is open and
  returns after dismissal; it never rides above the keys. This gives the editor or Assistant
  composer the remaining height. `MobileWorkspace.svelte.test.ts` pins hide and restore. Desktop keeps its existing floating transport behavior.
  Notifications clear the measured navigation and media-strip heights. A measured notification row outside phone task scrollports reserves their full wrapping height, so feedback cannot cover task actions. The row shrinks below the reading position when feedback leaves. Hidden navigation
  contributes no offset; unmounting the workspace removes its published height.
  `keyboard-inset.svelte.test.ts` pins measurement and cleanup; native keyboard behavior
  also needs simulator/device validation.
