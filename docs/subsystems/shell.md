# The shell: toolbar, tab strip, panels, and the surfaces that float over them

Touches: `src/lib/ui/layout/Workspace.svelte`, `src/lib/ui/layout/DocumentToolbar.svelte`,
`src/lib/ui/styles/panel.css`, `src/lib/ui/styles/overlays.css`,
`src/lib/ui/linter/` (each component styles itself), `src/lib/ui/layout/RightPanel.svelte`,
`src/lib/ui/layout/EditorActions.svelte`, `src/lib/ui/linter/LinterPanel.svelte`,
`src/lib/ui/state/control-tooltip.svelte.ts`, `src/lib/ui/primitives/ControlTooltip.svelte`,
`src/lib/interaction/dismiss.ts`, `src/lib/interaction/stick-to-bottom.ts`,
`src/lib/ui/primitives/select/`, `src/lib/conversion/stanzas.ts`,
`src/lib/editor/overlays/SectionTagPicker.svelte`,
`src/lib/ui/tools/` (SongPanel/PreferencesPanel: the Tools→Song+Preferences split), `src/lib/ui/layout/DocumentTitle.svelte`,
`src/lib/editor/extensions/document-placeholder.ts`, `src/lib/editor/extensions/tray-clearance.ts`,
`src/lib/ui/layout/workspace-entrance.ts`,
`src/lib/ui/layout/DraftStart.svelte`, `src/lib/ui/layout/ExportDialog.svelte`,
`src/lib/ui/layout/ExportChecks.svelte`, `src/lib/ui/state/export-checks.ts`,
`src/lib/core/export-merge.ts`, `src/lib/conversion/export-output.ts`,
`src/lib/editor/extensions/search-replace.ts`, `src/lib/editor/extensions/find-matches.ts`,
`src/lib/editor/lyrics-return-key.ts`, `src/lib/ui/state/draft-keys.ts`,
`src/lib/ui/layout/ShortcutsDialog.svelte`, `src/lib/ui/state/shortcuts-key.ts`

## Where each surface lives

Find a surface by what it shows, then open its file. Rows routed elsewhere name their doc.

| Surface (what a reader sees)                                                               | File                                                                                                  |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Workbench page: tab title, the second-tab notice (`TabBusyNotice.svelte`, `tab-guard.ts`)  | `src/routes/(app)/workbench/+page.svelte`, `DocumentTitle.svelte`                                     |
| Editor, right panel, media strip, phone `Write` / `Review` / `Tools` views                 | `src/lib/ui/layout/Workspace.svelte`                                                                  |
| Toolbar: wordmark, `New 'scribe`, Undo/Redo, autosave status, language, compare            | `DocumentToolbar.svelte`, `LanguagePicker.svelte`, `CompareDialog.svelte` + `CompareDialogBody.svelte` |
| `'Scribes` menu (`docs/subsystems/drafts.md`)                                              | `DraftMenu.svelte` + `DraftMenuBody.svelte`                                                           |
| Actions tray: `Find and replace`, `Section header`, `Assign voices`, `Show tools`, audio   | `EditorActions.svelte`                                                                                |
| Tab strip and its panes (each pane loads through `LazyContent.svelte`)                     | `RightPanel.svelte`                                                                                   |
| Review tab                                                                                 | `src/lib/ui/linter/LinterPanel.svelte` (cards: `docs/subsystems/diagnostics.md`)                      |
| Performers, Linking tabs (`performers.md`, `section-links.md`)                             | `PerformersPanel.svelte`, `LinkingPanel.svelte`                                                       |
| Song, Preferences tabs                                                                     | `src/lib/ui/tools/SongPanel.svelte`, `PreferencesPanel.svelte`                                        |
| Assistant: tab, site dialog, transcript                                                    | `AssistantPanel.svelte`, `AssistantDialog.svelte`, `AssistantConversation.svelte`, `AssistantAnswer.svelte` |
| Empty document guidance (`Paste or type your lyrics here`)                                 | `src/lib/editor/extensions/document-placeholder.ts`                                                   |
| New-draft format (`Where will these lyrics go?`)                                           | `src/lib/ui/layout/DraftStart.svelte`                                                                 |
| Tooltips and shortcut disclosure                                                           | `ControlTooltip.svelte`, `src/lib/ui/state/control-tooltip.svelte.ts`                                 |
| Toasts and announcements                                                                   | `ToastRegion.svelte`, `LiveRegion.svelte` (mounted in `src/routes/(app)/+layout.svelte`), `feedback.svelte.ts` |
| Boot screen and navigation splash (`docs/subsystems/site.md`)                              | `NavigationSplash.svelte`, `BootScreen.svelte`                                                        |

## The rules

- Each draft owns one main writing format, fixed after original content or semantic formatting
  begins, including after clearing the lyrics. Only an untouched new draft offers inline
  creation choices. The last deliberate choice is the `newDraftProfile` preference; opening
  or importing a saved draft never changes it. Legacy records use their saved conversion
  profile, or Genius when absent, regardless of retained model ancestry.
- The populated toolbar names the main format, copies its exact text, and offers Export to
  the other format. In a Genius draft the `Musixmatch tools` preference gates the tag and the
  export; while it is off neither draws and the copy reads `Copy lyrics`. A Musixmatch draft
  always draws both (`controller.showsFormatTools`). The native export dialog edits independent plain output, never editor
  history, source metadata or selection. It is a title bar (heading, the edit-scope sentence,
  an icon `Close`), a body, and a chrome action band: `Edit lyrics` at the leading
  end, `Download .txt` and the contrast `Copy` together at the trailing end. Copy and Download use the exact edited output.
  The body is the output pane in the editor's paper and lyric face with no resize grip, and
  beside it a review rail on chrome (`ExportChecks.svelte`): the destination format's own
  rules run over the output as it stands, because the main draft is only ever reviewed in
  its own format. Each finding is underlined in the output on a layer behind the field that
  shares its box, wrap and scroll; opening a row washes its words and line and brings them
  into view without taking focus. From the meta line down a row is the shared diagnostic
  (`DiagnosticMeta`, `DiagnosticActions`): a fix edits the output only, `Ignore` sets the
  finding aside for this open dialog, and `Fix N issues automatically` applies the safe
  fixes together. Findings carry offsets into the text they were found in, and typing is
  re-checked on a short delay, so marks and line numbers are drawn only against that text
  and a fix first settles against the output as it stands, finding its own row again by
  identity (rule, line, flagged text, and which such finding it is). When a fix or an ignore
  removes the row its press was made in, focus goes to the finding that takes its place,
  else the rail's heading. Findings whose only answer lives in the workbench are left out
  (`export-checks.ts`). A Musixmatch export also lists its section tags in song order under
  the findings, since they are not part of its text. Under 52rem the rail stacks below the
  output at up to two fifths of the dialog and scrolls as one column.
  Output too large to persist stays editable and guards departure. Closing points to an
  explicit discard-and-close action; discarding retains the last successfully saved export.
  Edited output persists per draft, and no edit to the original removes it. An output that
  reads as the draft generates it, with no row left to answer, is not an edited copy and is
  not kept. It is saved with
  `base`, the generated output its edits have answered for (`ExportCopy` in
  `persistence/writing.ts`); a copy saved before the base was kept gets one from its
  original on load. Opening Export when the draft generates something else brings the
  draft's changes into the kept output (`mergeExport` in `core/export-merge.ts`): a line only
  the draft changed takes the draft's wording, a line only the output changed keeps the
  output's, changes that only neighbour each other are separate answers, and one line
  both changed is merged by character where the two changes keep clear of each other. A
  line both changed otherwise keeps the output's wording and becomes a row at the head of
  the review rail carrying the draft's wording, with `Use the draft's wording` and `Ignore`;
  a pressed answer or an edit to that line answers it for good, an edit typed just before
  closing included, and an unanswered one is asked again on the next opening, because `base`
  holds it back. A row is about one line: a line either side added beside the edited one is
  that side's addition, kept or brought in on its own (`pairLines`), so taking the draft's
  wording never deletes a line added in the output. Only where nothing says which line is
  the old one (lines added by both at one point, a line dropped, a line rewritten past
  recognition beside an added one) is the stretch asked about whole, and the row then says
  how many lines it covers. A row stays with the lines it was raised on, followed through
  every edit (`followConflicts`) and never searched for by its words, because a chorus
  repeats. Lines the output removed
  ask nothing. What opening did is one row of prose between the title bar and the output
  (`Updated 2 lines from your Genius draft.`), with a jump per updated line, a wash and a
  leading bar on those lines, and `Undo`, which puts the kept output back and declines the
  update. The merged output is saved as the dialog opens, so Copy and Download use what
  the field shows. The row stays for as long as the dialog is open so the output never
  moves under the reader; its jumps and `Undo` last until the output is edited. Texts too
  far apart to line up keep the edited output and say so, and a draft that now holds
  another song is one of them (`sameSong`: under a quarter of the shorter text survives),
  since lines matched by position alone would carry the old song's edits into the new one.
  `Start over` in the action band,
  drawn only while a kept output differs from what the draft generates, drops the edits
  and shows the generated output, with `Undo` in the same row. The toolbar's Export button
  keeps its name and carries a corner dot, out of flow so the toolbar holds its widths, with
  `Edited copy kept` as its description and tooltip while a draft keeps an edited output.
  Target generation is the pure `generateExport` (`conversion/export-output.ts`) without
  upgrading primary storage. Historical live switching decisions below are superseded for the application UI;
  the pure conversion engine and editor history APIs remain internal.

- Shared writing commands keep their positions when the format changes. The Genius-only unknown
  marker and contextual voice assignment sit before Section and Find in the right-aligned tray,
  so their removal cannot move the shared commands.
  Section remains available for the active passage in both formats.

- Recording invalidation belongs to a captured conversion task. Once its recording changes,
  reselecting the earlier recording does not restore that task's listening confirmation or
  replace its recording-specific refusal with a lyrics-change explanation. Reopening the
  current finding starts a new task.

- Conversion diagnostic actions stay in Review. Requests capture the original range, revision, draft, format and recording identity. A replacement recording visibly asks the user to reopen the finding and reconfirm listening. Source selection never retargets the decision. Changed lyrics require returning to the current finding. Repeat placeholders replace only the captured standalone notation with an explicitly chosen earlier section and confirmed number of fresh copies; preview precedes application. Song retains its separate metadata tools.
- Repeat tasks keep source, count and Preview anchored across version selection and preparation.
  Source context follows Preview while choosing; the prepared proposal replaces that context.
  Apply follows the readable proposal.
	The full replacement viewer shares the Apply row and precedes Apply in reading order;
	full source access sits beside its selected identity before the proposal. The source chooser also offers
  full source inspection before choosing. Native surfaces focus the noneditable opener before
  showModal and restore it directly on dismissal. This is progressive disclosure,
  rather than the combined Preview/Confirm slot used for destructive confirmations.

- Focused conversion tasks show one lyric-line context with a bold target and one Edit in
  lyrics action. On phones the task takes the whole panel height while the editor remains
  mounted and hidden. Quantity values may be prefilled from exact unsigned ASCII digits;
  meaning and pronunciation still require independent confirmation. Role comes first; pronunciation and required exact sung words grow below it. Optional custom output opens deliberately,
  and Apply quantity describes the immediate edit.
  Quantity previews show the resulting lyric line below their Preview control,
  with the replacement emphasized. Censorship shows the same word-aligned local context around
  the complete original target and replacement. Distant context is elided only in these read-only
  views. Censorship previews pair the removed word and inserted replacement using the shared
  inline diff; opening Full lyric line reveals the exact original without lengthening the compact
  comparison at Apply. Short lines have
  no disclosure. The original target stays visible for comparison. Invalid
  quantity values get the shared policy guidance beside the field before Preview is available.
  Censorship offers Decide later beside Preview. It returns to the same Review finding without
  changing lyrics, recording listening facts or ignoring the finding.
  With no audible prefix, its listening confirmation explicitly names full-word censorship and
  the preview explains the single hyphen. Typing a prefix changes the listening fact and clears it.
  The audible prefix label states that it may be absent. Expanding or closing the lyric context
  preserves the captured target, listening facts and prepared preview without changing lyrics.

- Writing exposes Document language in the toolbar and Selection language at the start of the desktop editor actions tray for an eligible selection. On phones both live inside Document. Selection language reuses PassageLanguage in controls-only form, including eligibility, captured scope, effective languages and stale refusal. Its fixed label keeps selection and long language tags from moving commands. Document language always changes the default, regardless of selection. These are the only two language controls: Song sets neither, and lists only the passages already set apart (`PassageLanguages.svelte`).
  Opening captures the selected passage before focusing the trigger and showing the modal. Native close returns to that noneditable control directly; it must not briefly refocus the editor before explicit restoration.
  Document and passage language commands share bounded code validation. Invalid custom codes stay in the dialog with an announced field error and leave draft state unchanged. Escape from any dialog control returns to its trigger. Writing controls include their visible Selection language label in the accessible name; the dialog keeps its separate scope heading.

- Song answers one question per section, in this order: `Song details` (what the song is),
  `Unclear lyrics` (which `[?]` are left, `line-anchors.md`), `Sections` (how it is built), `Timing` (when its lines are sung), `Export` (the files it turns
  into). `Passages in another language` and `Format differences` follow only when the draft has
  some, and `Clear this transcription…` closes the tab. Every section draws only while it has an
  answer, so an empty untitled draft shows one row. There is no `Advanced tools`: that drawer hid
  the Genius link and the line timing from the facts they belong to. Do not bring back a
  catch-all, line and stanza counts, or a second language control. `Content type` is gone from
  the interface because nothing reads it: no rule or conversion consumes `contentKind`, which
  stays in the model for drafts that carry one. Put the control back only with a rule that uses it.
- `Song details` is one two-column list: the catalogue's facts, then `Video` and `Genius page` as
  rows of the same list (`SongFacts` takes extra rows as children). The Genius row holds
  `Open Genius page` and `Add link`/`Change`; its field opens under the list with `Save`, the
  toggle becomes `Cancel` in its own slot, and an unsaved link closes with its draft.
- `Timing` draws when the draft has audio, attached or remembered, or timed lines. `Export` is a
  row per file (`Lyrics`, `Timed lyrics`, `The whole 'scribe`) with every press on one trailing
  edge, and waits for something to write out.
- Song's two deletions share one snippet: the trigger becomes the confirmation in its own slot
  without moving, `Cancel` arrives beside it and the consequence is stated under it. Arming one
  puts the other away. Escape, `Cancel` and an outside press abandon it.
- `controller.openSections()` is how another panel sends the writer to tag: it opens Song and
  focuses the `Sections` heading past the details. `Tag sections in Song` uses it in both Linking
  and Review.
- `Sections` is an outline of the song (`SectionOutline.svelte`), one line per row in both formats.
  In a Musixmatch draft the tags live outside the text, so each stanza is a row: its tag as the
  shared `Select` (`Add tag` while untagged, `No tag` to take a removable tag off), its first
  line as a button that goes to it, a one-press `Chorus?` when an identically worded stanza is
  already tagged, and a `…` button that opens that section's options. The row holding the caret
  is `aria-current` with a rail. In a Genius draft the rows are the headers and only navigate,
  because a header is text. A blank line or a section boundary starts a row
  (`conversion/stanzas.ts` owns that, and which stanza a caret belongs to, for the outline and
  the editor's tag card alike). The outline is not a form: nothing is pending, each choice
  applies as one undoable step. This supersedes the earlier rule that Song had no section list
  and that adding a section was a command under Advanced tools; the `Add a section` form and
  the `Edit current section` and `Add section at cursor` commands are removed.
- The section command (`[+]`, `Mod-Shift-H`) answers inside the editor in both formats. Genius
  opens the header picker. Musixmatch opens the tag card (`SectionTagPicker.svelte`) on the
  stanza the caret is in: the stanza's first line, the seven types as a listbox that holds the
  focus, one key per type (`I V P C H B O`), and no confirm step. It starts on the stanza's own
  tag, or on the tag of an identically worded stanza so Enter repeats it. A tag pressed in the
  lyrics opens the same card with `Remove tag` (when no voice is assigned) and
  `Section options`, which opens the section editor in Song. Escape and an outside press
  cancel; every exit but `Section options` returns the caret. The shell carries out the choice
  through `onConversionAction`, so a refusal is the controller's toast and announcement.
- An explicit section request replaces the ordinary Song content with that section’s editor, with type and source label before Boundary and voice options. The requested identity stays fixed while the caret moves. Back to Song closes the editor and returns focus to that section's row in the outline, or to the Sections heading when the section is gone; Review requests retain Back to Review. Removing the last boundary closes the editor instead of leaving an empty chooser. Other-format wording, kept annotations, saved listening decisions and the selected passage's tools sit together under `Format differences` (`FormatDetails.svelte`), the last of them only while `showsFormatTools`. Preferences exposes the `Musixmatch tools` switch and workspace backup actions directly; Local data and Reviewed rules remain secondary disclosures.
  Local data explains reset consequences before its action. The warning and reset target stay
  in place through confirmation and cancellation.
  Escape closes a language picker even when its search has text, returning focus to its trigger.
  Long choices keep
  the trigger's height and full accessible name. Search matches English names, catalog
  languages' native names and codes, without changing the reviewed-language policy.
  The selected-lyrics excerpt is a bounded, labelled keyboard-scrollable region, so long
  selections do not bury filtered choices. Song owns one section gap, including sections
  rendered by its child components; child sections do not add another inter-section margin.
  Language options identify language-independent coverage; the dialog explains the
  selected language's scope. Review keeps unsupported document and passage
  languages visible even without findings, with reviewed languages and grammar limits in
  Checking coverage.

- The start tray (`DraftStart.svelte`) sits at the empty sheet's foot, not in the toolbar. It
  asks for the format once per workspace: `Where will these lyrics go?` over two equal buttons,
  `Genius` and `Musixmatch`, with neither shown as chosen. An answer puts the question away and
  hands the keyboard to the lyrics. So does writing or pasting without answering, which starts
  a Genius draft: any other saved draft settles the question (`controller.asksFormat`, false
  until the stored choice and the draft list are both read, so it never flashes).
- Every later new draft starts in the last chosen format and states it in one line, `Writing
  for Genius`, beside a quiet `Switch to Musixmatch`. The switch keeps its focus. Do not bring
  back cards that stay up after a choice: the user reported that they never felt decided. Under
  the format the tray holds `Paste lyrics` on the contrast tier and one line saying typing
  works too. It grows upward from the foot, so neither the answer nor the switch moves them. They
  stay for as long as the document is empty (`controller.isEmpty`), so a cleared draft shows
  them without the format. With the
  keyboard up (`data-keyboard-inset`) the tray keeps only the format and the paste. It stays
  clear of where a press starts writing, in the sheet's
  lower half, by shedding rows as the sheet gets shorter (the question's hint at 32rem, the
  typing hint at 27rem). Under 21rem, a phone zoomed for larger text, it covers the ghost
  transcription instead of being printed over it. Those tiers
  query the sheet's height, not the window's, through a size container on the tray's own
  full-sheet frame, because stacked panels halve the sheet; on the editor region the
  containment would capture the editor's fixed popovers. A floating YouTube player takes the
  sheet's corner, so Workspace hands the frame its size (`--draft-start-clear-end`, and
  `--draft-start-clear-bottom` in windows under 44rem) and the tray centers in the room left
  (`DesktopMedia.svelte.test.ts`). It is absolutely
  positioned with presses only on its controls, so the ghost transcription, typing and paste
  behave exactly as without it, and its exit moves no lyric line. It fades out over `--duration-fast` once writing begins, instantly under reduced
  motion. While it is open the toolbar draws no format and no format divider. Once writing
  begins the format is a static tag in the toolbar's track, never a raised face that invites
  a press. Once writing begins, the toolbar names that fixed format and offers its direct Copy action and the opposite-format export, unless `Musixmatch tools` hides them in a Genius draft.
  Recognized headings supply their supported section types automatically.
  Review owns the deliberate type choice and Save action for custom or unsupported labels. Song keeps advanced section editing, voices, annotations,
  language spans, authored forms and explicit conversion decisions. Hidden information is reviewed
  through its metadata location, never through invented lyric underlines. Main Copy uses the
  original text; the export dialog copies and downloads its independent output. Scribe export
  preserves both the complete main document and any remembered output.
  A retained-section prompt names its original header and active opening lyric so the passage can
  be recognized before choosing and saving its type in Review. Retained repeat instructions remain
  a separate concern even on typed sections. A Genius main draft can select its exact stable header
  for manual editing. A Musixmatch main draft opens the independent Genius export instead, without
  changing the main format or selecting a repeat source or count. Unsaved choices reset when the
  item changes; saving targets its stable section ID and returns focus to the retained-review
  heading, including after the last item. The Assistant introduction follows the main format.
  The opening excerpt follows the active projection, including authored spellings, without changing
  the retained original. A section with no projected lyric text says no visible lyrics.
  A displaced section uses the existing Review in Song action, focused on its stable section ID.
  Song opens its boundary options for explicit Move to cursor repair at a valid lyric line start.
  A section request opens at the section controls and return action, with focus on the requested
  section. Unrelated Song metadata stays above that reading position.
- Document edits and draft loads reset stale diagnostic and assistant proposals. Opening or
  editing independent output does not change the main editor's revision. Compare always renders
  the Genius projection against the Genius baseline and maps a
  chosen difference back to the active editor. Text checks and retained-detail review never claim
  that listening, attribution or external Musixmatch tagging have been completed.
  Comparison lyrics use the reading face at the normal body size; each desktop line target
  keeps at least the compact control height, and phone targets retain their touch floor.
  Line-break-only changes have a visible count, a named added or removed break, and a
  current-document line target; a different comparison never displays an empty result.
  Comparison rows use the shared passage handoff: phones reveal Write and focus its control,
  while desktop restores editor focus after the modal closes. Closing Compare retires the phone
  Document menu; cancellation and Escape restore its visible Document trigger.
  The active native modal owns Escape even when its focused content has just disappeared.
  Baseline replacement focuses its input; applying or cancelling it returns focus to Change baseline.

- A direct visit draws `WorkspaceLoading.svelte` until the workspace exists. It is prerendered, so
  it needs no script: the chrome frame and the bare sheet, exactly where the workspace draws them,
  so nothing flashes or moves when the workspace takes over. It is not the startup splash that was
  removed twice for flashing on quick loads; keep words, marks and motion out of it. The sheet
  holds no placeholder lyrics, which would read as lost work. After eight seconds a CSS step, not
  a script, shows `LyricLint is taking a long time to load.` with `Reload`, because a script that
  never arrived cannot report itself. `e2e/workbench-navigation.spec.ts` (*a direct visit draws
  the sheet in place…*) holds the two sheets together and pins the way out.
- `Paste lyrics` that the browser refuses puts the caret in the lyrics and names the way that
  still works: the paste shortcut, or on a touch screen `Touch and hold the lyrics, then choose
  Paste.` (`workbench.test.ts`).

- The workspace reveals its initial viewport's lyric lines and diagnostic rows on load and
  each ’scribe identity change, top-to-bottom, using only temporary opacity. A prepaint mask prevents a flash;
  its two-second limit reveals all content if startup is slow. Interaction immediately reveals
  everything; reduced motion and a hidden document skip the effect. Readiness never waits for
  completion, lyrics never wait for diagnostic readiness or an animation download, and ordinary edits never replay it. `../motion.md` owns usage and
  performance limits.

- A tool initializes on first selection, then keeps its local state mounted across tab changes
  and editor expansion. Hidden Review rows, Linking analysis, performer arrangements, and Song
  statistics retain their last displayed values without following document updates. Activation
  reads the current state before the controls are actionable. The unused Assistant loads no
  transcript or preview corpus. `RightPanel.svelte.test.ts` pins lazy initialization and retained
  unfinished input; `LinterPanel.svelte.test.ts` pins row continuity.

- Copying lyrics confirms in the toolbar button and never opens a metadata receipt.
  Song owns the available metadata. `Workspace.svelte.test.ts` pins the non-interruption.
- On desktop, the editor action tray can expand the editor and restore the panels without remounting either.
  Its expand/restore glyph rotates 90 degrees at the `68rem` stacked breakpoint,
  so the pictured panel follows the actual panel below the editor.
  Hidden panels retire their diagnostic preview; opening findings retains panel focus.
  Review offers Previous/Next controls with their shortcuts. `Workspace.svelte.test.ts`
  and `LinterPanel.svelte.test.ts` pin these paths.
- Assistant version skew has its own `ruleset_mismatch` recovery message; only the local
  question-length check asks the visitor to shorten their question. Failed questions stay in
  the transcript. `assistant-state.test.ts` and `api.test.ts` pin the error and retained text.
  A request that never reaches the worker says `You are offline` only when the browser reports
  it (`navigator.onLine === false`, before sending or by the time the fetch rejects). With the
  browser online the code is `unreachable` and the message says the assistant could not be
  reached: a rejected fetch cannot tell a CORS refusal, a blocked request and an outage apart,
  and blaming the visitor's connection for all three sent them to check one that was fine.
  Requests identify the exact reviewed corpus with a ruleset version and content hash;
  coordinated publication retains the actual live site's corpus during rollout (`../ci.md`).
- Assistant Enter and Ask share submission, retain refused input, and leave composing Enter
  to the IME. The composer discloses the Unicode character limit before sending and keeps
  oversized input editable. `AssistantPanel.svelte.test.ts` pins both paths and composition.

- The toolbar spans the whole window and splits on what a control acts on, not on how loud it
  is; the save readout draws nothing while saving is going well (`sr-only` otherwise).
  On desktop the fixed format tag is part of the draft's identity, after its title, Open and
  New; a hairline divider parts the command strip into the document's history and language
  (muted quiet controls) and its outputs: Compare and Export at full tone with their
  glyphs, then the contrast action. Dividers are decoration (`aria-hidden`) and never
  children the button order tests count. Phones keep the tag on the command row. When
  `Musixmatch tools` hides the tag and Export, the divider still parts language from Compare
  and the copy.
  The bar never scrolls sideways, at any width. The commands keep the trailing edge and
  the identity strip gives way: the draft-title group shrinks, truncating a long title
  before it can overlap Open, New or the document commands, and the complete title remains
  editable. Copy and Export are the last controls to leave. Between 56rem and 78rem a
  draft whose Export draws folds Undo, Redo, the document language and Compare into the
  `Document` disclosure, which sits before the outputs and opens the phone's menu (minus
  `New 'scribe`, which keeps its plus, and the selection language); the language row there
  names the language. A draft with no Export keeps all of it in the bar at those widths,
  because it fits. The fold reads the window and `showsFormatTools` only, never the title or
  whether there are lyrics yet, so no control moves when a name gets longer or on the first
  character. Under 62rem the outputs drop their glyphs, and under 56rem a mouse-driven
  window gives the identity and the commands a row each, with every command in the open.
  A failed save takes its room from the title and shortens its own words last. Pins:
  `DocumentToolbar.svelte.test.ts`, and `Workspace.svelte.test.ts` (*keeps every toolbar
  command on screen…*).
  Enter in the title commits it and focuses the lyrics on desktop; on the phone layout it
  only blurs, so no keyboard opens. Pins: `Workspace.svelte.test.ts` (*returns the keyboard
  to the lyrics…*), `MobileCommands.svelte.test.ts` (*commits a phone title…*).
- When Undo or Redo exhausts its history while holding focus, focus moves to the available
  opposite command. The Document menu stays open, on a phone and on a folded desktop bar;
  history never opens the editor keyboard.
- The keyboard follows an arrival into the lyrics. The controller counts each action that
  ends with the keyboard owed to them (`lyricsArrivals`): the page's own load, a draft
  arriving by New, Open (the open draft's own row included), a duplicate, an import or a
  hand-off, the answer to the format question, and `Paste lyrics` filling the empty draft. `Workspace.svelte`
  answers each once the editor for the session has reported ready (`settleArrival`). On a
  fine pointer the lyrics take focus at the draft's caret, and at a caret only: a range
  that came back with the draft, or that the panel put over its leading finding after a
  paste, collapses to its caret end first, so the first keystroke never writes over text
  nobody chose just now. Choosing the draft that is already open loads nothing and changes
  nothing: the lyrics take focus and a range the user is holding there stays selected. On a
  coarse pointer nothing moves, in the phone layout and on a
  tablet in the desktop one: focus there raises the keyboard for a press that asked for no
  typing. An open modal keeps its focus, and a page load never takes focus the reader has
  already placed. The focus is the workbench's own move and does not retire the entrance
  (`withoutRetiringEntrance`). Two loads raise no arrival, because the press that caused
  them is still on its control: the format switch, and a delete (the open draft from the menu
  or Review's recent list, and `Delete all`). Paste's two refusals focus the lyrics on every
  device, because the user still has to do the pasting there. Pins: `workbench.test.ts`
  (*the keyboard is owed to the lyrics on arrival*), `e2e/lyrics-focus.spec.ts`.
- One key returns the keyboard to the lyrics from anywhere in the workbench: `F6`, with
  `Ctrl-Alt-E` as its twin (`isLyricsReturnKey`). `create-editor.ts` binds it at the window
  on the `windowFind` gate, focuses the lyrics and reveals the caret. It stands down while
  a modal is open, and with focus already in the lyrics it leaves the press to the browser.
  It has no control to hang a hint on, so the lyrics carry it in `aria-keyshortcuts` and
  the shortcuts page lists it. `Ctrl-Alt-N` starts a draft and `Ctrl-Alt-O` opens the saved
  list (`matchDraftKey`, bound by `DocumentToolbar.svelte` in the capture phase); the plus
  and Open name their chord in the tooltip box and in `aria-keyshortcuts`. Opened by its
  chord the list takes the keyboard, on its search once there is one and else on its first
  row; opened by a press it leaves focus on Open. A held chord asks once: its repeats
  (`event.repeat`) are still claimed, so they never reach the lyrics, and do nothing. All four chords are matched by physical
  key, exclude Shift and Meta, and are never read while AltGr is held. Pins:
  `lyrics-return.svelte.test.ts`, `lyrics-return-key.test.ts`, `draft-keys.test.ts`,
  `DocumentToolbar.svelte.test.ts`, `shortcuts.test.ts` (*the workbench chords*).
- `Mod-/` opens the list of shortcuts over the workbench and closes it (`ShortcutsDialog.svelte`,
  `isShortcutsKey`), and so does `Show` in Preferences. The editor tray has no room for a control
  that writes nothing. The key is matched by the character it types, because the slash moves
  between keyboards and its US position is a Nordic keyboard's minus. A Mac reports `7` for
  Command, Shift and 7, the slash of those keyboards, so that press counts too. The list is
  `shortcutsFor(currentSystem())` over the same `src/lib/docs/shortcuts.ts` the shortcuts page prints, so a
  key that binds without being listed fails `shortcuts.test.ts`. It shows one system's keys only.
  The list takes focus so the arrow keys scroll it, and closing returns focus to where it was.
  Pins: `shortcuts.test.ts`, `ShortcutsDialog.svelte.test.ts`.
- Undo and redo answer from the whole window. `create-editor.ts` binds the editor's own
  history chords at the window (`windowHistory`, on the `windowFind` gate) and stands down
  for a text field or contenteditable, which covers the lyrics and leaves every field its
  native undo, and while a modal is open. The editor answers without taking focus.
  `keyboard-commands.svelte.test.ts` (*undoes and redoes from outside the lyrics…*) pins it.
- Diagnostics are inset rows separated by space, without hairlines. Resting rows are
  transparent; the active or expanded finding takes `--color-surface`, rounded corners,
  and `--shadow-raised` in both schemes, and an accent rail down its leading edge marks it
  as the window's current decision. No accent wash or ring. The panel and controls
  above it use `--color-chrome`. `RightPanel.svelte.test.ts` pins the treatment.
- Every tool panel sets its text on one column, `--panel-inset` in from the panel's content
  edge: Review's heading, chips, bulk command, empty states and finding text, and the
  Song, Preferences, Linking, Performers and Retained details content. A finding row's
  fill reaches back toward the edge and its padding makes up the rest of the inset. A quiet
  button standing alone under text is drawn flush with it. A field, a severity chip and the
  filled buttons stacked with them stand `--box-inset` outside that column (DESIGN.md, Spacing
  and Shape), so their labels stay on it. Preferences and Performers have no label above a box
  and keep their controls on the column.
- Review's heading is the panel heading size. Its finding pager rides the heading's row at
  the far end: two arrows around a tabular `1 of 11`, the words `Previous` and `Next` kept
  in the buttons' accessible names and the tooltip naming each keystroke. Inside an opened phone finding there is no heading, and the pager rides the row of `All findings`, the way back to the list. Severity chips
  carry their kind's color on the mark alone; the label stays in the text color and a
  pressed chip is its kind's tint.
- Desktop tools have an icon and visible name: Review, Linking, Assistant (when available), Performers,
  Song, Preferences. The open tool is a raised key: surface plus the control ring, its glyph in the accent. At `78rem` the dock runs vertically along the outside edge; below
  it runs horizontally. Bits UI orientation follows the same query so arrow keys follow
  the visible order. `.right-panel__content` owns the body and footer independently
  of the dock. `RightPanel.svelte.test.ts` pins orientation and pane visibility.
- The window ends on its columns: the toolbar spans above them and each column
  ends on its own controls, with no status bar under them. The composer's field
  uses the media strip's bottom padding; the pending transport uses
  the same control-row height and outer spacing as loaded playback.
  `Workspace.svelte.test.ts` pins the grid and the absence.
- The desktop dock has equal bottom and outer-side insets, owned by `--panel-edge-inset`.
  The composer field uses `--space-2-5` at its foot to match the media strip. The dock fits its
  labels rather than clipping a fixed width. `RightPanel.svelte.test.ts` pins these bounds.
- Empty, clean, and all-set-aside reviews are centered, unboxed states with distinct words
  and marks; setting findings aside never claims a clean draft. Filter-hidden findings
  stay beside their filters. `LinterPanel.svelte.test.ts` pins the states.
- Severity chips draw only the kinds the document has, unasked; a chip's count is over the
  unignored diagnostics and blind to the filters, or hiding a kind deletes the way back to it.
- On desktop the editor's command tray (`.editor-actions`) floats as a small ringed chrome
  toolbar inset `--editor-actions-inset` from the document sheet's top-right corner; phones
  give their larger labelled controls the sheet's own header strip, inside the sheet's ring
  and parted from the lyrics by a hairline, resting muted. A pressed tray toggle takes a fill as
  well as the accent.
  Desktop glyphs are the marks they insert; tooltips carry the name (and the keystroke where one exists). Up to four editing/source glyphs
  precede the icon-only expand/restore control at the right edge. The audio note
  stays in that row as the source changes. `Workspace.svelte.test.ts` measures its width
  and right edge. The tray floats level with the document's first line, which is nearly
  always a section header and so is where the editor writes beside the text (the linked
  scope, the rename receipt and its answers). That line ends where the tray begins
  (`extensions/tray-clearance.ts`, from the measured `--editor-actions-width`), so what does
  not fit wraps under the header instead of running under the tray. Only the first line
  gives the room: a padding that followed the scroll would rewrap lyrics as they pass.
  `EditorPane.svelte.test.ts` (*ends the first line where the floating action tray begins*).
- Find and replace reserves space for the measured action tray, including Selection language.
  Each group wraps within the available width. In narrow desktop windows the controls use
  the full width below the tray. CodeMirror panels use `--layer-editor-panel`.
  The magnifier is the visible exit, and `onSearchOpenChange` sets its pressed state.
  Closing with the magnifier focuses that control, including after the last replacement
  removes the focused Replace command. Escape returns to the editor.
  `e2e/search-focus.spec.ts` covers the tray clearance and both exits with native input.
  A changed query or replacement scrolls the current match into view without moving the
  caret. `Replace` on a match that is not on screen reveals it and changes nothing; the next
  press replaces. `Replace all` is not gated. `search-replace.svelte.test.ts` (*reveals the
  current match…*) pins it.
  A replace command that hides itself while focused hands its focus to the Find field
  (`keepFocus`), so Escape still closes the bar; a phone is left as it was.
  `search-replace.svelte.test.ts` (*hands focus to Find…*) pins it.
- The find bar is the editor's own (`search-replace.ts`), not CodeMirror's search extension.
  One list of matches (`findField`'s `scan.matches`, built by `scanFind` in `find-matches.ts`)
  feeds the count, the wash, the diff, `Replace` and `Replace all`, so none of them can describe
  a change another would not make. The bar has no option boxes; the search text answers for
  them.
  A search that starts or ends on a letter or a digit is a search for whole words: the same
  letters inside a longer word are left out of the list and stated after the count by a quiet
  command, `Include N inside other words`. Pressing it counts them in, and it then reads
  `Leave out N inside other words`; both labels share one cell so the press moves nothing. It
  draws only while there is something to include or leave out. A new search text or a closed
  bar returns to whole words.
  Letters are Unicode letters with their marks, so an accented or non-Latin neighbour makes a
  longer word. An apostrophe between letters joins them (`don't`, `ma'am`, `y'all`,
  `o'clock`, `aujourd'hui`) unless one side is a clitic from a closed list: an English ending
  after it (`'s`, `'ll`, `'re`, `'ve`, `'d`, `'m`, and the `'n` of `rock'n'roll`), or a word
  French, Italian or Catalan elides in front of it (one of `c d j l m n s t v`, `qu`, `un`:
  `l'amour`, `qu'il`, `un'altra`). A clitic leaves the word beside it standing and stands as a
  word itself, so `I` is found in `I'm` and `rock` and `roll` in `rock'n'roll`; a word that
  only begins with an apostrophe (`'em`, `'cause`) is whole. Scripts written without
  spaces (Han, kana, Thai, Lao, Khmer, Myanmar, Tibetan) have no word edge to test. A range
  that would cut a character in two (a base letter under a combining mark, half a ligature,
  an emoji without its skin tone, one person of a joined family, half a flag) is never a
  match: both of its ends are grapheme cluster breaks.
  A search typed in lower case matches either case and writes each replacement in its match's
  capitals (`replacementFor`, which reads the match with the rest of its line). `Hold` becomes
  `Wait`, and a one-letter capital passes on an initial capital only. A match capitalised word
  by word passes a capital to each word: `New York` becomes `Los Angeles`. A match all in
  capitals is a shout only where the rest of its line is in capitals too, leaving out markup
  and the match's own repeats: `HOLD` becomes `WAIT` in `NOW HOLD ME`. In any other line the
  capitals are the word's own spelling (`OK`, `DJ`) and the replacement is written as typed,
  with an initial capital only where the match begins its line: `It's gonna be OK` becomes
  `It's gonna be okay`, and `OK, OK` becomes `Okay, okay`. Capitals typed into the replacement
  are kept. A capital in the search means that exact spelling and a replacement written as
  typed.
  Reopening the bar on a selection its search already matches keeps the search and the
  replacement; any other single-line selection of up to 100 characters starts a new search.
  `Replace all` is one transaction, so one undo restores every match.
  An empty `Replace with` field offers neither command, and Enter in it changes nothing.
  A replace in a performer's name in a header changes that match only, and is not the typed
  rename that mirrors into the other headers; [performers](performers.md) says when the
  roster record follows it.
  Pins: `find-matches.test.ts`, `search-replace.svelte.test.ts` (*searches for whole words…*,
  *counts the matches inside other words in…*, *writes each replacement…*, *changes
  nothing for Enter…*, *reopens on the search…*).
- `describeControl`/`ControlTooltip` is the one tooltip: an attachment, never a wrapper; one
  box per application, mounted in `Workspace.svelte`; placement read off the control by
  `placeControlHint`; `aria-hidden` because both facts are already the control's own.
  Escape hides the hint without consuming the key, so a focused control's hint cannot
  block transport shortcuts or an enclosing surface's dismissal.
  Mouse hover and visible keyboard focus disclose hints. Touch entry and a pointer-origin
  programmatic focus handoff stay quiet; Tab still reveals the shortcut.
- A control with a keyboard twin names it in that box; only the leading fix names `Mod-.`,
  which answers from the whole window. A control whose label is already visible
  gets no box (it would only repeat it), but a glyph shows no label, so the
  tray's audio note names itself in the box with no keystroke to teach; a mark
  nobody can name is a control nobody can find. Gutter cells use
  the imperative `showControlHint` pair and disclose only on the caret's own line. Pins:
  `diagnostic-parity.svelte.test.ts`, `line-anchoring.svelte.test.ts`.
- A keyboard command that declines says why through `feedback.report`: a toast for
  `NOTICE_TOAST_DURATION` and an announcement. The keymap raises it as `onRefusal`, apart from
  `onAnnouncement`, which stays the `sr-only` commentary on changes the screen already shows;
  a host with no `onRefusal` gets the announcement. Pins: `keyboard-commands.svelte.test.ts`
  (*reports a chord that declines…*), `Workspace.svelte.test.ts` (*shows a refusing
  shortcut…*), `feedback.test.ts` (*reports a refusal…*).
- The empty document is one message split across surfaces: ghost transcription in the editor,
  the start tray at the sheet's foot (the format while the draft is new, then
  `Paste lyrics`; refusals toast *and* announce via `report`), a toolbar with no
  contrast action, a waiting panel that offers nothing, and no counts anywhere. `controller.isEmpty` is the single answer;
  `.right-panel__pane` must keep `[hidden]` out of its `display` rule
  (`RightPanel.svelte.test.ts` asserts exactly one pane draws).
- Keep Song and Preferences sections focused on their own decisions. Song does not repeat
  the toolbar's `Copy lyrics` action. Song lists the song's details and the files the draft
  turns into; listening decisions and repeat expansion are tasks Review discovers, so they draw
  only once a diagnostic's Review action asks for them. Clearing the lyrics and retained details
  is the last thing in Song, confirming in place, and never in the toolbar.
  Contextual actions may appear on other surfaces with
  shared behavior and the emphasis described in `DESIGN.md`. `SongPanel.svelte.test.ts` and
  `PreferencesPanel.svelte.test.ts` cover these sections.
- The grammar-checking section draws in both lyric formats while the document's language is English
  (`isEnglishLanguage`, the same predicate the catalog rules gate on). Harper refuses every
  other language before its download, so under Norwegian the switch would be an answer that
  cannot be carried out. The app-scoped preference keeps its stored value; only the control
  waits. Pinned in `PreferencesPanel.svelte.test.ts`.
- `Musixmatch tools` draws in every language. Its stored value (`musixmatchTools`) wins; with
  none stored it is on once any draft in the workspace is Musixmatch or carries an edited
  export, so Genius-only users start without the other format's tools. Choosing
  Musixmatch for a new draft stores it on; choosing Genius leaves it alone, since someone who
  moves between the formats uses both. The switch draws in Preferences only. A Musixmatch draft
  always draws the tools. The controller owns the derivation; components read only
  `musixmatchToolsEnabled` and `showsFormatTools`.
- Every transient surface dismisses on `Escape`, its own control, and an outside press: use
  `dismissOnOutside`, never a hand-rolled listener; the callback moves no focus and abandons
  pending state. Dropping the closing control requires naming the visible exit that replaces it.
  A shared `Select`'s list is portalled out of the surface that opened it, so `dismissOnOutside`
  counts a press on a list as inside when that list's combobox is inside the surface, and a
  surface with its own Escape handler stands down while `openListOwnsEscape` holds: the first
  Escape closes the list, the next closes the surface.
- The assistant transcript follows its own foot via `stickToBottom()`: unpinned only by an
  upward move (or wheel/touch intent), re-pinned only at the foot; instant scroll, deferred to
  `requestAnimationFrame`. No `Jump to latest` control.
- An assistant answer's citations collect once at its foot under `Sources`, one line each: the
  rule's title, which opens its reference page in a new tab, and its reviewed sources drawn by
  `SourceCitation` (section and verified date in the tooltip). No card, severity, fix behavior or
  explanation: those describe the rule's one worked example, and the foot must stay shorter than
  the answer it follows. Citation numbers are plain marks, never pressable. A change to what a
  row shows also changes the citation bullets of `services/rules-assistant/src/prompt.ts`.
- `SourceCitation`'s tooltip is `position: fixed` and corrects itself against its measured box,
  because a transformed or contained ancestor (the assistant dialog is both) captures fixed
  positioning. Keep the measurement when changing where the tooltip sits.
- Moving to a different 'scribe starts the assistant on a blank chat without deleting history;
  loading an earlier conversation is the explicit cross-'scribe path.
- The dev tab title (`PUBLIC_DEV_TAB_TITLE`) replaces the whole title, is gated on
  `import.meta.env.DEV`, and is pinned empty in `vite.config.ts` for the suite.
