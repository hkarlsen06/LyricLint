# Diagnostics: the card, the popover, the preview, and the panel's order

Touches: `src/lib/diagnostics/`, `src/lib/diagnostics/order.ts`, `src/lib/diagnostics/decisions.ts`,
`src/lib/diagnostics/excerpt.ts`, `src/lib/ui/linter/LyricExcerpt.svelte`,
`src/lib/editor/extensions/fix-preview.ts`, `src/lib/core/fix-preview.ts`,
`src/lib/rules/bulk-fix.ts`, `src/lib/diagnostics/fix-batch.ts`,
`src/lib/diagnostics/fix-receipt.ts`, `src/lib/ui/linter/FixReceipt.svelte`,
`src/lib/ui/state/panel-view.svelte.ts`, `src/lib/ui/state/whole-document.ts`,
`src/lib/rules/harper-ids.ts`, `src/lib/diagnostics/reworded-messages.ts`

## The rules

- Review keeps its existing checking state while eligible grammar coverage is pending,
  including a suspended navigation attempt. A canceled initialization never claims a
  clean document. Native findings remain available while grammar resumes.

- Ignore, accept and restore show brief, rule-named feedback with Undo. Announcements retain
  full draft context. Action grouping uses draft, rule and decision rather than caption text;
  unrelated findings never gain a shared Undo merely because their copy matches. Undo refuses
  visibly on another draft, preserving its choices and asking the reader to open the original.
  `rules/names.ts` owns the names shared by feedback and the ignored list; each is the check's
  guide title, and `reference.test.ts` compares the two. A name change never changes stored
  rule IDs or per-occurrence choices.
- A stored ignore is keyed on the finding's `message`. Rewording a message adds the old wording
  to `reworded-messages.ts`, or every finding set aside under it comes back. The rule ID and the
  flagged text are in the key too, so a finding that moves to another rule or flags other text
  needs a line in `identityPartMatches` (`ignore.ts`). An explanation or a fix label is in no key
  and can change freely.

- A bracketed Musixmatch label that is a complete Genius header naming a reviewed song part
  carries `readableAsSection`, set by the rule itself, and both surfaces then offer
  `Convert Genius headers to sections` through `conversionReviewAction`. It is the one
  conversion action that opens no Review task: it converts every such header in the draft
  whose passage holds no retained details yet (`convertGeniusHeaders`), and its toast's Undo
  belongs to that draft session and revision only. A bracketed vocal keeps `Ignore` alone.
  These findings read first in Review, under only a language-selection mismatch
  (`decisionOrder` in `order.ts`): while a header stands as lyric text, the findings below it
  describe a document in the wrong shape, and its `manual-review` severity would otherwise
  file it last. A paste converts its own headers without this row; the row is what remains
  after an undo, in an older draft, or for a header typed by hand.
- Conversion diagnostic actions stay in Review. Requests capture the original range, revision, draft and format. Source selection never retargets the decision. Changed lyrics require returning to the current finding. Repeat placeholders replace only the captured standalone notation with an explicitly chosen earlier section and confirmed number of fresh copies; preview precedes application. Song retains its separate metadata tools.

- Repeat review keeps source, blank copy count and Preview above variable source context.
	With no earlier source, the task offers direct lyric editing without source, count or preview controls.
  A native dialog offers readable source rows with the first two lyric lines, including
  distinguishing second lines. Long rows explicitly name their excerpt and offer exact full
  source text before choosing. A visible Selected cue and pressed state identify the choice.
  Opening, inspecting and cancelling never changes the chosen source, count or prepared preview.
  Changed preview facts retire the prepared result, including facts later restored to their
  earlier values. The same source choice and cancellation preserve it. Source selection never
  changes the target.
  The trigger keeps constant wording for a chosen version; complete selected identity follows
  Preview. Short source and result lyrics remain fully readable in the task. Long text has
  named excerpts and native full-text viewers with one scrollport each. The result viewer names
  source, captured target and copy count; closing restores the trigger without editor focus.
	Full replacement lyrics shares the Apply row, preceding Apply in reading order.
	Full source access sits beside the selected section identity, before the proposal.
	The result reader also offers Apply in a fixed footer, using the task's same captured
	target and validated proposal. Reading does not require closing the reader before applying.
	The full result remains one exact text node. Go to copy jumps to a prepared copy boundary,
	and Last line reaches the end without changing the lyrics. Go to copy names the last requested
	destination rather than tracking manual scrolling. Boundaries use the prepared replacement,
	not source markup that fresh copies omit.
  Apply follows the proposal. Source annotations, voices and timing are never copied.

- Text findings precede retained-detail Review, so a section-tag decision never obstructs a lyric finding. Retained-detail Review presents one finding with Previous detail and Next detail when several remain; a lone detail has no redundant navigation. Listening requests open only the relevant quantity or instrumental form. Song keeps saved decisions in a separate disclosure.
	Section-type findings offer a named selector and explicit Save in Review without opening Song.
	An unsaved type belongs to its draft, profile, finding and document revision. Document changes
	clear the shown choice, disable Save and explain that a new choice is needed; selection-only
	changes keep it. Other retained section requests reopen and focus their section even when requested repeatedly;
	missing boundaries open Song on its Sections outline (`Tag sections in Song`). Tagged repeats that are not one link
	are a retained finding too (`link-repeats`, `section-links.md`), whose button opens the link review over the lyrics. Back to Review restores focus to the next retained
	decision, or the Review tab when none remain. `e2e/profile-workbench.spec.ts` pins desktop
	and phone navigation.

- Genius and Musixmatch diagnostics use separate registries, sources and ignore namespaces.
  A profile change recomputes findings against that projection without applying fixes. Native
  checks in both profiles honor explicit language spans; Harper is withheld in Musixmatch until its
  behavior is reviewed for that profile. Metadata-only findings appear in retained-detail review
  with a focused section-type form or a Song destination for other metadata, never at a fabricated text offset.
- Quantity, instrumental, censored-word and repeat findings offer a shared Review action in
  both the card and popover. It selects the actual finding, opens only its focused task within Review
  and focuses its heading without opening the typing keyboard. Edit in lyrics then selects the captured passage and focuses the editor for immediate typing. Song retains metadata separately. The preview uses the commit
  validator and expires when its facts, captured request or document revision change.
  Moving the live editor selection preserves a focused task's original target and preview;
  it never retargets Apply. Song's selection-based decision previews expire when that
  selection changes. Ignoring a
  finding never confirms a semantic fact. `diagnostic-parity.svelte.test.ts` pins the shared
  controls; `e2e/profile-workbench.spec.ts` exercises the quantity workflow.

- The shell's entrance may reveal the initial viewport's diagnostic rows once per ’scribe opening using
  temporary opacity only, in their
  existing reading order. New findings, fixes, filter changes, and later Harper results do not
  replay it. Shared card and popover components contain no entrance animation; see
  [Motion usage](../motion.md).

- Diagnostic row identity follows unchanged occurrences through the editor's actual
  `documentChange`, separately from current diagnostic ranges and revision-bound fixes.
  Repeated text never acquires another occurrence's controls by ordinal or text search.
  Selection, collapse, focus, and row geometry survive edits above the finding. Missing change
  metadata starts fresh for changed text. Pins: `row-identity.test.ts`, `LinterPanel.svelte.test.ts`.
- Review draws one row per decision (`groupDecisions` in `decisions.ts`). `decisionKey` joins
  rule, severity, message, `identityText`, and every fix label; a finding with `relatedRanges`
  or `detectedLanguage` keys `null` and always has its own row, keyed by its row identity. The
  open row shows the unchanged per-place card for one member, held by that member's row
  identity and remounted per member, plus a `Places` group of `Previous place`, `Next place`,
  and `Place 2 of 10, line 9` directly under the meta line and above the explanation, at
  every width, so it sits beside the count it explains and is in view when a row opens on a
  phone. Its meta line reads `Line 7` alone and `10 places` grouped, so the line stays one
  line beside the derivation mark and `Sources`. The place is announced through the shared
  feedback only when the stepper is pressed, never after a fix. A stepper press that lands on
  either end hands focus to the other button; the handoff is decided from the target place
  when pressed and carried out once that place is drawn, because on a phone the open place
  follows a tick later. A fix or an ignore answers one place only; the batch beside a fix
  answers the listed lines (*A fix that repeats offers its batch beside it*). Pins: `decisions.test.ts`,
  `LinterPanel.svelte.test.ts` (*one row per decision*), `MobileWorkspace.svelte.test.ts`
  (*the phone place stepper hands focus…*).
- Rows never reorder on their own. `reviewDecisions` on the panel view is the order Review
  draws: a row that survives from one snapshot to the next keeps its position relative to the
  other surviving rows, whoever answered a place and wherever (the panel, the editor, its
  popover, `Mod-.`, the bulk strip, another row's `Fix all`). The state is every row drawn
  since the last release, absent ones included, so a row that leaves and comes back (a
  finding the native rules withdraw while its line is typed on, or a Harper finding dropped
  by the edit) takes its old slot. Every edit carries Harper's unaffected findings until
  Harper answers (`carryHarperDiagnosticsAcrossEdit`), so they do not blink out. An atomic
  edit (a fix, a `[?]` insertion, a performer or section-header pick, a performer rename, the
  toolbar paste that replaces the document) drops only the findings it touched; any other edit
  (typing, a keyboard paste, a drop, undo) drops every finding on a line it changed. The same
  text re-linted for a new key (the language detector loading, a language or performer
  change) keeps every Harper finding as it is until Harper answers. A row never drawn before enters above the first drawn row ranked below it, or after
  the last drawn row, and among the absent rows at that point by rank from their last members
  (`keepOrder` in `decisions.ts`), so every native row stays above every Harper row. The order
  returns to rank (`orderDiagnostics`) only when the reader changes what the list shows: a
  severity chip is toggled, the draft changes, the document is replaced wholesale (by the
  toolbar on the snapshot `leadOnNextSnapshot` arms, from the keyboard on the snapshot that
  carries the replacement, `armLeadReveal`), or Review is shown again after being hidden
  (`releaseReviewOrder`, called by `LinterPanel.svelte`). Each of those moments drops the
  state. Pins: `decisions.test.ts` (*keepOrder*), `workbench.test.ts` (*the order Review
  draws*), `Workspace.svelte.test.ts` (*…while a keystroke is re-linted*),
  `LinterPanel.svelte.test.ts` (*keeps the open row where it was drawn…*, *keeps every row where
  it was drawn…*, *returns to rank order when a severity chip…*, *…when Review is shown
  again…*).
- An open grouped row does not move while it is answered or stepped. It reserves its
  explanation's height from the tallest of its places at the current width, measured from an
  `aria-hidden` stack of every place's explanation drawn by `attr()`, and separately the height
  under the explanation, so the rows below stay still when `Fix all` leaves with the last
  sibling, and the height of its lyric lines, so the fix button holds still when an answered
  place leaves the list. All three are measured unrounded (never `offsetHeight`), grow while
  the row stays open at one width, and are measured afresh when the width changes. A row that falls to one place
  keeps an empty slot of the stepper's height while it stays open. A row that opens with one
  place reserves nothing and draws exactly as it did before decisions. Pins:
  `LinterPanel.svelte.test.ts` (*keeps an answered row where it was drawn…*, *holds the actions
  and the stepper still…*, *adds not even a fraction of a pixel…*, *measures its reserve
  afresh…*).
- Collapse and the chosen place are per draft (the list remounts on a draft switch). A row
  that leaves the current rows takes them with it, even while the list is hidden on another
  tab, so the same question arriving later starts fresh; a row that leaves and returns within
  one snapshot never left. Pins: `LinterPanel.svelte.test.ts` (*forgets a collapse whose row
  left while another tab was showing*, *starts each draft’s rows fresh…*).
- Review's counts use one vocabulary: an issue is one place, a decision is one row. Rows are
  counted from one grouping per snapshot (`unignoredDecisions` and `reviewDecisions` on the
  panel view): the tab badge (`3 decisions to review`), the phone `Review (3)`, `Show tools,
  3 decisions to review`, the severity chips, the filter notes (`2 more decisions hidden by the
  severity filters.`), `N of M`, and the navigator (`Navigate decisions`, `Previous decision`,
  `Next decision`). `Fix N issues automatically` and `Fix all N` count the places their press
  changes. The bulk strip's note (`in 9 of 46 decisions`) counts the drawn rows that hold a
  place the press settles, out of the rows drawn. Every count describes the list as it
  stands. None says what the list will hold after a press, because a fix can raise a finding
  of its own: the announcement is `Fixed 15 issues automatically.` and no remainder is
  promised. Pins: `RightPanel.svelte.test.ts` (*counts Review rows…*),
  `LinterPanel.svelte.test.ts` (*ends the row with how far the command reaches…*, *applies
  every safe fix as one transaction…*).
- Occurrence suppression and the ignored-list location use the same derived match result.
  Repeated line-number queries share `core/line-numbers.ts` and its indexed lookup.

- A line's cluster count is a small tinted tag in its severity's color: a tint and a hairline
  of the same hue, a semibold tabular count in the hue itself, `--radius-xs` corners. It is
  not a filled disc; the count sits with the type rather than over it.
- A cluster badge's menu opens from the badge's leading edge and is held between the text's two
  edges (`placeClusterMenu`), so it is never cut by the scroller or drawn under the line numbers.
  It closes on its badge, on an outside press through the shared `dismissOnOutside`, and on
  Escape. Escape is a window capture listener that exists only while a menu is open: a mouse
  press on the badge leaves focus in the lyrics, so the key arrives from the text, and the menu
  takes it before the editor's own Escape bindings or the transport. From inside the menu, focus
  returns to the badge. `EditorPane.svelte.test.ts` pins the bounds and all three exits.
- In phone task views, tapping an editor underline or count badge opens that finding in
  Review, with the real lyric context and shared actions, inside the decision row that holds
  the tapped place and on that place. A count badge starts with its first finding. Previous
  and Next step by decision and open a row on its first place; the place stepper reaches the
  row's other places. No diagnostic popover or cluster menu opens.
  Hover and native text selection do not navigate. `e2e/mobile-workbench.spec.ts` pins taps,
  the selected occurrence, fixes, focus handoff, and the absence of floating diagnostics.
- Only the reader's own press moves the editor to a finding: a row, a stepper, an underline
  or badge tap, the lead after a fix, an ignore or a replaced document, or a fix pressed for
  a line that is off screen. The list never navigates because the
  row it shows changed. When the open row leaves because the reader typed it away, Review
  shows another row, but the editor's selection and focus stay where the reader is typing.
  Pins: `MobileWorkspace.svelte.test.ts` (*typing away an open phone finding…*, *opening
  another finding after All findings navigates the editor once*).
- A hover owns its popover and nothing else. A pointer resting on an underline or a count
  badge opens that finding's popover in the lyrics (`onDiagnosticHover`); Review keeps its
  open row and its scroll position. The editor tells the shell which card to open
  (`onDiagnosticHighlight`) only for a pressed badge or cluster item and for the keyboard
  reaching a badge. Pin: `EditorPane.svelte.test.ts` (*shows a hovered diagnostic in place…*).

- Show, don't ask: selecting a diagnostic previews its fix in the document as a diff; the card
  carries one control labelled with the fix itself (no `Apply`, no `Preview`, no `Cancel`).
  Previewing never scrolls and never focuses the editor: a diff drawn out of view stays there
  until a press asks for it (*A fix pressed for a line that is off screen shows the line
  first*).
- The open card shows the lyric it decides. Between the meta line (or the place stepper) and
  the explanation, the desktop card draws the flagged line in the lyrics' face, with the fix
  the document is previewing as the same diff: the lead fix, or the alternate the reader
  reaches for. `lyricExcerpt` in `excerpt.ts` cuts the line and `LyricExcerpt.svelte` draws
  it; the strike, the wash and the stroke are the `--fix-preview-*` tokens that
  `fixPreviewTheme` reads, so the card and the document cannot drift. A row with several
  places lists every place under its line number and marks the open one (`aria-current`, a
  filled number). Each of those lines is a press that opens its place (`Show line 9`), as the
  stepper would. The list is ten lines tall at most and scrolls the rest inside itself,
  following the open place when that place changes and not on each key, so the fix stays within
  reach below it. A finding with nothing to write, and a fix computed for an older revision,
  mark the flagged words instead: a fill and the severity's wavy underline. A removed or
  added line break draws as `↵`. The lines are a preview and never the lyrics: they cannot
  be selected, so a copy of the card never carries a half-applied fix, and the document's
  own diff stays. The popover draws none, because it floats beside the real line, and
  neither does a phone's open finding, whose lyrics are in the editor above it. Pins:
  `excerpt.test.ts`, `LinterPanel.svelte.test.ts` (*draws every place of the open row…*,
  *marks the flagged words…*, *draws the fix the reader reaches for…*, *leaves the lyric to
  the real lyrics…*, *opens the place of a listed line that is pressed*, *brings the open place into the lyric list…*).
- An open card can be collapsed by pressing its heading again. Collapsing it, leaving Review,
  or hiding the panels releases that card's preview; returning to Review resumes an expanded
  card's preview. Pins: `LinterPanel.svelte.test.ts` (*collapses the open finding…*,
  *retires the review preview…*).
- Review offers Previous/Next and `Alt-Shift-Up/Down` in the order it draws, one
  decision per step, each opening a row on its first place; `F2` and `Ctrl-Alt-.` in the
  editor still step by place. These
  commands and opening a card reveal the lyric range without taking keyboard focus from the
  panel. Text fields, IME composition, and visible pickers keep ownership of their keys. Removing a finding resolves focus against the newly rendered rows, whose keys never
  include their array index. A press that leaves its own button in place removed nothing (a
  fix that showed its line first, a fix the editor refused), so focus stays on that button:
  the next press lands on the same control, and no heading is focused into view from under
  the pointer. Pins: `LinterPanel.svelte.test.ts` (*moves between findings…*,
  *keeps the next row mounted…*, *hands keyboard focus…*, *shows a fix’s line before writing
  it…*, *keeps a held press’s button under the pointer…*).
- Applying a fix hands the workbench to the next finding (`leadAfterFix`). A fix or an ignore
  on one place of a decision leads first to that decision's next place in document order,
  wrapping within it, so its row stays open and still; otherwise a deliberately
  selected passage advances to the next finding in document order from that passage, wrapping
  to the lead when none remain after it. Default triage leads with the row Review draws first.
  Both leads read the drawn rows, not a fresh ranking, so the panel and the selection agree on
  what comes next. Pins: `workbench.test.ts` (*continues from a deliberately chosen passage…*),
  `LinterPanel.svelte.test.ts` (*leads to the row drawn first…*). Any wholesale
  document replacement arms the same advance through `leadOnNextSnapshot`, which
  `replaceDocument`'s `aroundReplace` hook hands the dispatch: it arms before the dispatch,
  disarms if the dispatch throws, and never runs on a paste that failed.
- A whole document that arrives from the keyboard is shown at its leading finding, and the
  caret stays. `Ctrl+V` over everything or into an empty 'scribe, and the undo or redo of a
  replacement, are the toolbar's paste by another door: Review draws its list afresh and opens
  its first row, and the lyrics scroll to that row's line (`revealRange`), so the open card
  and its line are on screen together. Nothing is selected and the caret is not moved, because
  the reader's hands are on the keys and the next one must land where the paste left them.
  `replacedWholeDocument` in `whole-document.ts` reads the replacement from the snapshot's
  `documentChange`: one edit that covers the whole previous text and inserts several lines.
  The shell's own replacement arrives `atomic` and is left to `leadOnNextSnapshot`. A change
  of profile rewrites every line of the same song and carries the reader's place across, so
  it is no replacement and the lyrics stay where they are.
  `armLeadReveal` records the text and the caret as they arrived, and `revealLead` pays the
  scroll on the first snapshot of that text that lists a finding, which is a later one when
  the session's checks are still loading. The request lasts only as long as an answer is
  owed: the shell marks a snapshot `checksPending` while the rule catalog is loading or
  grammar is still reading (`withFindings` in `Workspace.svelte`), and a snapshot that lists
  nothing and carries no mark withdraws it. A song that pastes clean therefore stays where
  the reader left it when a language or a performer they change later raises its first
  finding. Another edit, or a caret the reader moves, withdraws it too. Pins:
  `whole-document.test.ts`, `workbench.test.ts` (*a paste from the keyboard that replaces the
  lyrics*, *leaves the lyrics where they are after a paste into part of them*),
  `Workspace.svelte.test.ts` (*marks a snapshot while a check has yet to answer for its
  text*).
- A fix pressed for a line that is off screen shows the line first. When the place the open
  card's fix writes to is not drawn inside the lyrics on screen (`isRangeVisible` on the
  editor handle, the test the find bar's `Replace` makes), the press scrolls the lyrics to
  it, where the fix's diff is drawn, announces `Line 2 is in view now. Press again to apply
  “Remove the period”.`, and writes nothing. The button keeps its place and its focus
  (`showsPlaceFirst` in the panel view). Every press asks again, so the next one writes only
  with the place on screen at that moment and shows it again otherwise, however long ago the
  line was shown and whatever was scrolled, opened or ignored since. A place the same fix's
  last press showed is accepted as far as the editor can draw it, so no fix is held for good:
  with any part of it on screen (`isRangeVisible` with `partly`), which is all a window
  shorter than a line can show, or with none of it on screen and the lyrics standing still
  since that press (`getScrollCount`), which means that showing it moved nothing. The place
  is where the fix first writes. The reveal is a scroll: the caret and the selection stay.
  Only the card's own fix is held. A popover floats beside the line it changes; `Fix all N`,
  `Apply to all N` and the bulk fix change places that are out of view by nature, and answer
  for them with their listed lines, their preview and the receipt. Pins: `workbench.test.ts`
  (*a fix whose place is out of view*), `LinterPanel.svelte.test.ts` (*shows a fix’s line
  before writing it…*), `range-visible.svelte.test.ts`.
- Every fix leaves a receipt where it was pressed. A single fix, `Fix all N`, `Apply to all N`
  and `Fix N issues automatically` each record what they wrote (`lastFix` on the panel view):
  the words (`Applied “Use [Verse 1]”.`, `Applied “Replace with don't” to 4 places.`,
  `Fixed 8 issues automatically.`), every line that reads differently, and where the press
  was. `changedLines` in `fix-receipt.ts` compares the two texts and not the edit, so the
  mirrored copies of a linked section are named too. `FixReceipt.svelte` draws one strip:
  the message, each line as a jump that selects and reveals it (`Show changed line 9`), and
  `Undo`. Up to four lines are named; past that it names three and folds the rest behind
  `and N more`, which Review's column holds in one row. The count is underlined like the
  line numbers, because it is a press too. Unfolded, they scroll inside a few rows. It is not a toast and has no timer. It stays while the fix is the last
  thing written: the lyrics read as the fix left them and the editor's undo depth has not
  moved on. Undo takes it away with the fix, redo returns both, and the next edit retires
  it. Its `Undo` is the editor's undo, refused once the receipt is no longer current.
  `fixReceiptHome` picks the one surface that draws it. A fix pressed in Review, while
  Review is the open tab, leaves it at Review's foot: a band under the scrolling list and
  above the ignored footer (`RightPanel.svelte`). A fix pressed in a popover, and any fix
  once Review is not showing, leaves it at the foot of the lyrics (`Workspace.svelte`). It
  never draws inside the list, so no row moves when it arrives. When its own `Undo` removes
  it, focus goes to the open row, else the first row, else the Review tab; under the lyrics
  it goes to the editor. The press is announced as before and the strip is not a live
  region. Phones: `responsive.md`. Pins: `fix-receipt.test.ts`, `workbench.test.ts` (*the
  receipt a fix leaves*), `FixReceipt.svelte.test.ts`,
  `workspace-fix-receipt.svelte.test.ts`, `e2e/mobile-workbench.spec.ts` (*phone review fixes
  a finding beside its lyric passage…*).
- The bulk command shows what it will do before it is pressed. While `Fix N issues
  automatically` is hovered or holds the keyboard's focus (`:focus-visible`), the lyrics draw
  every change of the batch as one preview (`previewBulkFix`, `mergeFixes` over the plan) and
  the list frames and tints each row that holds a place the press settles
  (`.diagnostic-card--settling`: an outline, so no row is measured again). The batch holds
  the preview slot while it is reached for. A card that asks for its own fix meanwhile is
  remembered and drawn when the reach ends (`endBulkFixPreview`). The viewport is the cap on
  a long song: the diffs in view are drawn, the framed rows say which decisions the rest
  belong to, and the keyboard's focus keeps the preview up while the lyrics are scrolled. A
  finger gets no preview, because it has no hover and its list has replaced the lyrics.
  After the press the receipt reports the count and the lines. When the press empties the
  strip it keeps its place and reads `Nothing left to fix automatically.` (`bulkFixHeld`),
  so the list does not jump up; the slot is given back when the list's order is released.
  Pins: `bulk-fix.test.ts`, `workbench.test.ts` (*draws the bulk fix over the open card’s
  preview…*, *holds the bulk strip’s place…*), `LinterPanel.svelte.test.ts` (*draws the whole
  batch in the lyrics and marks the rows…*, *keeps its strip in place…*).
- One document, one diff: the preview slot belongs to whichever surface mounted last, and a
  surface leaving hands it back (`shownPreviews` in `DiagnosticActions.svelte`).
  `selectDiagnostic` does not clear the preview.
- A hovered diagnostic also dismisses on Escape while focus remains elsewhere. It preserves
  that focus and leaves an already handled Escape or a native modal's Escape with its owner.
  Document-bubble dismissal precedes the window transport fallback regardless of binding order.
- The fix-preview insert widget must override `ignoreEvent` (mousemove only) and resolve
  through `posAtDOM`, or the inserted half of the diff is a dead zone.
- A live IME/dead-key preedit maps the settled diagnostic underline and diff preview through its
  provisional transaction. It does not erase either, expose the stale diagnostic for interaction,
  or re-lint before composition commits. The shared predicate is `isCompositionChange`; pin:
  `EditorPane.svelte.test.ts` (*keeps every settled context decoration…*).
- `presumedCorrect` findings lead with `It's correct` in the contrast tier; it is `onIgnore`
  under the hood, per occurrence. `acceptsAsCorrect` is one derived answer for both surfaces.
  No catalog rule sets `presumedCorrect` today. Its last producer, the ad-lib wrap offer, was
  retired (see *Some findings lead with the answer that nothing is wrong*), but the shell
  contract stays pinned in `diagnostic-parity.svelte.test.ts` for the next judgment-call rule.
  `section.header-unrecognized` still leads with `It's correct`, recognized by id.
  The other acceptance is `The performer is unknown`, for both unnamed-voice findings
  (`asksWhoSings`: `performer.inline-mismatch` and `performer.header-required`). It replaces the
  quiet `Ignore`, takes the contrast tier, and stands ahead of `Remove performer formatting`,
  which steps down to bordered: keeping the formatting is the reviewed advice when nobody can
  name the voice. `acceptsDiagnosticAsCorrect` in `ignore.ts` is the
  one predicate the button, the key's `accepted` marker, and the toast all read.
- A finding that declares `identityText` keys its per-occurrence ignores on that string in
  place of the flagged text (`performer.inline-mismatch` keys on the voice's name, never the
  lyrics it flags), and the picker's unknown-voice chip writes the acceptance itself at mint
  time (`unknownVoiceAcceptanceKey`, recorded via `recordAcceptedOccurrence`). The round trip
  is pinned in `workbench.test.ts` (*a minted unknown voice arrives accepted…*). The three
  style-derived unknown names are equivalent during matching so an automatic slot-order restyle
  does not revoke that acceptance; pin: `ignore.test.ts` (*keeps the acceptance when slot-order
  insertion restyles the unknown voice*).
- Restorable occurrences name their current section and line through the same occurrence
  matching that suppresses them; the location reveals the lyrics without restoring the finding.
  The section hides when no saved choice matches, without deleting those choices.
  While at least one matches, an unmatched saved choice says `No matching finding in the current lyrics` and offers no fabricated location.
  Saved choices for a retired check (`ignoredDiagnosticRetired`) stay stored but are never listed.
  Pin: `RightPanel.svelte.test.ts` (*distinguishes matching ignored words…*).
- An ignored occurrence belongs to its 'scribe until the reader explicitly restores it (or the
  'scribe is deleted). A lint pass in which the occurrence is absent does not erase that decision;
  if later edits recreate the occurrence, it stays hidden. Pin: `workbench.test.ts` (*keeps an
  ignored diagnostic hidden when edits remove and later recreate it*).
- A fix that repeats offers its batch beside it. A row that lists its places batches over
  those lines and no others (`collectPlaceFixes`), whatever the fix: `Fix all N` for a `safe`
  fix, `Apply to all N` for any other, a Harper one included, beside the leading fix. A
  decision is narrower than a rule and a label (the two halves of a pair of curly quotes are
  two rows with one fix label), so the row's press never reaches a place the row does not
  show, and the listed lines with their diffs are the evidence a `preview` fix needs before
  it repeats. Each listed line carries a tick (`Include line 9`), and the press writes
  exactly the ticked lines. The label counts them (`Fix 3`, `Apply to 8`) at the width of
  the full label, and with none ticked the button is disabled and writes nothing. An
  unticked line draws no diff unless it is the open place, which the single fix still
  writes. The popover and a phone's open finding list no lines. There `Fix all N` is a
  `safe` fix batched by rule *and* fix label over the visible diagnostics
  (`collectMatchingFixes`), N being every place it writes, and any other fix is decided one
  place at a time. While a batch button is hovered or focused, the document draws
  every place it would change as one preview (`previewFixBatch` in the panel,
  `diagnosticFixBatchEdit` on the editor contract for the popover), and the single fix is
  drawn again when the pointer or focus leaves. A batch is one `AtomicDocumentEdit`
  (`mergeFixes` drops `selectionAfter`); the row it was pressed in stays open on what it
  left. When an open row falls to one place its batch leaves and the slot stays, so `Ignore`
  does not slide under the pointer. Counts are diagnostics, not fixes, and come from the shell
  (`countDiagnosticFixBatch` on the contract, `fixBatchSize` with the row's scope in the
  panel), never the editor's own arithmetic. The linter's bulk fix plans over the visible
  `safe` fixes only. Pins: `bulk-fix.test.ts`, `fix-batch.test.ts`,
  `diagnostic-parity.svelte.test.ts` (*draws the whole batch…*, *never offers to repeat…*),
  `LinterPanel.svelte.test.ts` (*offers a fix that needs the reader’s eye…*, *leaves out the
  lines the reader unticks…*, *keeps the batch button’s slot…*, *draws every place of a
  batch…*, *takes an unticked line out of a reviewed-safe batch too*, *offers no ticks and no
  batch where the lines are not listed*, *a reviewed-safe batch in a row beside another row
  of the same fix*), `workbench.test.ts` (*the batch of a row that lists its places*).
- Lines a section link ties are ticked, drawn and written together. A linked copy is written
  with the line it copies (`docs/subsystems/section-links.md`), so two listed lines are tied
  when a lone press of one fix would write the other's too (`linkPlaces` in `fix-batch.ts`,
  asked of the editor's `linkedCopies` for each place). A tied set shares one tick: a press
  on any of its ticks moves them all and announces `Lines 2 and 9 are linked and change
  together. Both left out.`, each tick's name carries its partners (`Include line 2, linked
  with line 9`), and a sentence under the lines says it in words, never by a colour: `Linked
  lines change together: 2 and 9; 3 and 10.` The panel leaves out a line whose partner is
  unticked whatever the row sent (`matchingFixes`), so no press writes one copy and not the
  other, and an unticked copy is never left behind as a wording of its own. What is ticked,
  what the lyrics draw for the batch and what its press writes are one set: `batchOf` writes
  out every copy of the ticked fixes in the batch's own edit (`carryToLinkedCopies`), because
  a batch that crosses sections has no single source for the editor to carry. A copy that is
  already one of the batch's edits is written once. A line that a copy words its own way is
  no copy and keeps its own tick. A linked copy whose finding is ignored or filtered away is
  not listed and is still written with its line, so the sentence names it (`Line 9 is not
  listed here. It is linked to line 2 and changes with it.`), the button counts it, and the
  receipt counts it. The popover and a phone's open finding have no lines to say it under, so
  there the count on the button includes such a copy. A lone fix is carried by the editor as
  it always was. Pins: `fix-batch.test.ts` (*the lines of a row that a section link ties*),
  `workbench.test.ts` (*a batch over lines that a section link ties*),
  `workspace-linked-batch.svelte.test.ts`, `linked-copies.svelte.test.ts`.
- One diagnostic, one implementation: `src/lib/diagnostics/` owns everything from the meta
  line down, shared by the panel card and the popover;
  `diagnostic-parity.svelte.test.ts` renders both and compares them. The directory sits
  outside `src/lib/ui/` because the editor may not depend on the shell. The place stepper and
  the lyric lines above the explanation are the panel's own (`DiagnosticList.svelte`).
- The panel's rank (`orderDiagnostics`) puts provider first (native, then Harper), then
  severity, then position, a pure function of the findings, pinned in `order.test.ts`. Review
  draws that rank after each release and then keeps rows where they were drawn (above), so the
  drawn order also depends on what was drawn since the release; it still keeps every native
  row above every Harper row. The editor's document-order
  sorts are deliberately untouched. `harperRuleIds` lives in `harper-ids.ts` so `order.ts`
  never pulls the WASM bridge's imports.
- A diagnostic's facts are one line (severity glyph, line number, citation) with the
  citation's section and verified date in its tooltip (`aria-describedby` there, because the
  visible tooltip is the only copy). A row of a phone's Review list ends that line with the
  flagged lyric instead of the citation (`cited` and `detail` on `DiagnosticMeta.svelte`; see
  [Responsive](responsive.md)). Two or more citations fold behind `Sources ⌄`.
  The line number is a small tabular tag on a fill step. The citation is present but quiet:
  the meta line's muted tone, medium weight, no underline and a greyscale favicon at rest;
  under the pointer or focus it takes the text color, its underline and the favicon's color.
  The external-link mark stays at rest, so leaving the page is never carried by color.
  A decision row that opens on a quiet control draws it flush with the text above.
- Expanded native findings offer `Read the guide` in the shared actions row, linking to
  their published `/guidelines/checks/[rule]/` page. The lightweight shipped manifest and
  existing slug helper own the mapping; Harper and unknown IDs get no fabricated page.
  Like citations, this link opens a new tab with an icon and accessible disclosure, keeping
  the draft, selected passage, and preview in the original workbench. It does not replace
  external citations or add another disclosure. Pins: `guide-link.test.ts` and
  `diagnostic-parity.svelte.test.ts`.
- The card is the control all the way down: the stretched `::after` hit layer is measured
  against the `<li>`, the head stays unpositioned, and only interactive controls lift over it.
