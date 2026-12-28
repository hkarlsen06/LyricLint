# Performers: the roster, the two-way rename, and the picker that opens itself

Touches: `src/lib/performers/`, `src/lib/editor/overlays/PerformerPicker.svelte`,
`src/lib/editor/extensions/performer-decorations.ts`,
`src/lib/editor/extensions/header-rename.ts`, `src/lib/editor/extensions/header-rename-receipt.ts`,
`src/lib/editor/extensions/legend-cleanup.ts`, `src/lib/editor/overlays/link-scope.ts`,
`src/lib/ui/state/roster-store.svelte.ts`, `src/lib/ui/state/workbench.svelte.ts`,
`src/lib/ui/performers/` (each component styles itself), `src/lib/ui/styles/performers.css` (the
disclosure chevron the roster help and the legend share), `src/lib/core/legend.ts` (header legend
parsing), `src/lib/serialization/genius-markup.ts` (the only legend serializer). The Genius
format itself: `docs/performer-tagging.md`

## The rules

- Settled Genius source edits discover performers from complete headers before rich
  reconciliation, regardless of inserted text length. Discovery uses the shared legend
  extractor, never lyric words. Its additions travel with the source edit through roster
  history, before snapshot publication; Undo preserves unrelated identities. Incomplete
  brackets, unsupported legend markup, empty styled names and composition preedit create no identities.
  Neither does a spelling typed over a roster performer's name in a header: the rename session
  carries the record there (the two-way rename rules below).
  Composition completion joins discovery to its text history event in legacy and rich drafts.
  Native discovery reads the roster store's next position, including positions reserved by Undo.
  Placeholder retirement checks existing header and retained-model references independently
  of the eligibility to discover new names. Header references use the complete imported roster,
  so newly discovered joint partners or malformed neighbours cannot delete an identity.
  Discovery does not reassign retained anonymous voices. Genius text-file import supplies
  the discovered roster before constructing its rich model. Pins:
  `named-performer-discovery.svelte.test.ts`.

- The Performers tool shows current lyric voices below the roster, beside its section
  reference. It reads the cached profile voice ranges and the shared caret predicate,
  also used by the caret announcer. For the visible context at a range end, an immediately following voice wins;
  otherwise the preceding voice remains identified after typing. A joint voice joins names with ` & `; distinct selected
  passages use `; `. Anonymous styled ranges say Unknown voice, and an unassigned position
  says Voice not identified. No identity is inferred from lyric words. The readout stays out
  of the document and floating action tray, so it does not change lyric measure or viewport.
  Hidden panels and composition retain the last settled context. Long context wraps below
  the roster without moving its controls. On phones this context belongs to Tools, Performers.
  Pins: `PerformerContext.svelte.test.ts`.

- In Musixmatch, the retained plain section voice is a fallback. Projected voice ranges
  exclude styled passages from that fallback, including unnamed wrappers and assignments
  beyond the Genius style limit. A secondary singer's words carry only that singer's label,
  gutter attribution and caret announcement. Projection never rewrites retained assignments.

- Roster toast Undo applies only its affected identities and keeps independent additions and
  edits. It refuses visibly and announces if an affected record changed, or removal would
  orphan a retained rich voice or legend. Record ordering stays stable across independent Undo.
  Toasts, including legacy header rename inverses, belong to the draft load session that
  created them. Switching drafts invalidates them even when returning or opening a duplicate
  with identical performer IDs. Rich editor model/roster history remains atomic and independent.
  Pins: `workbench.test.ts` (performer imports and renames).
- A roster-only toast inverse in a rich draft commits an invertible roster effect through
  editor history. It starts a new history branch, so earlier Redo cannot resurrect a voice
  without its performer. Undo restores that identity before older lyric associations return.
  Referenced name changes, alias removals and performer removals refuse, including names still present in retained
  section legends. New roster positions do not reuse an order held by a pending Undo.
  Pins: `roster-undo-history.svelte.test.ts` and `workbench.test.ts`.

- Rich drafts retain voice assignments independently of the visible format. Musixmatch selection
  uses retained section identity and writes a metadata action; Genius markup is derived when
  representable. Anonymous voices remain anonymous, and excess Genius style groups remain
  review findings. They are never discarded to fit a platform's presentation limit.
- Rich rename, merge and removal pair the model action with an invertible roster delta. The
  top-level performer roster remains authoritative; undo restores affected identities and their
  exact spelling before publishing the editor snapshot, without replacing unrelated additions.
  `conversion-roster.svelte.test.ts` pins those atomic transitions.

- A rename runs in both directions: `headerRenameFilter` pairs mirrored header edits with an
  invertible affected-record delta, and `renamePerformer` on the controller is the reverse:
  one atomic edit over `headerNameAtoms` paired with an invertible affected-record delta.
  The shared history listener publishes the roster before the snapshot and import, including
  for legacy Genius drafts without promoting them to rich state. Editor Undo and Redo restore
  both halves; toast Undo recomputes the reverse rename against current text.
  Typed header sessions use the same history owner. Grouped inverses reverse effect order,
  so multi-character Undo and Redo restore the final spelling rather than an intermediate one.
  Rich reconciliation reads the prospective roster in that transaction, preserving voice IDs.
  `renamedPerformer` owns alias construction across the header, roster and controller paths.
  Names failing `isMirrorableHeaderName` are refused out loud. Regressions:
  `workbench performer renames` in `workbench.test.ts`.
- A name typed over a performer in a header renames that performer whether or not another
  header names them. `findHeaderRenameTargets` finds a performer named in the edited header
  alone with no `targets`, and the session runs every step of the rules below with nothing to
  mirror: the record follows the name letter by letter, in its place, with its id and its
  color (`renamedPerformer`, so the spelling the session began on becomes an alias). Its delta
  rides the keystroke's transaction ahead of discovery, which extracts against the roster the
  delta leaves, so no spelling typed on the way is added as somebody new. Another performer's
  name, or a joint of roster performers, gives the header away and returns the record the
  session began with: that performer stays in the roster, named in no header. An empty or
  padded name keeps the session open, a name typed back restores the record, a composition is
  a step, and the letters share their undo group with their roster deltas. A name pasted over
  the selected name is the same rename in one step. Pins: `header-rename.test.ts` (*a
  performer named in only one header*), `named-performer-discovery.svelte.test.ts` (*renames a
  performer typed over in the only header…*, *renames once through an emptied name…*).
- A header that is already closed is complete at the first letter typed into it (`[Verse 1]`,
  then `: Kito`), so discovery adds `K` before the name is finished. The letters after it
  rename that one performer, and the session is `unfinished`: `typedDiscoveryField` holds the
  performers the last document change discovered and the region it wrote, and a session that
  begins on one of them inside that region keeps the spelling it began on as no alias.
  `headerRenameEffect` then reports an empty `previousName`, so the shell's `adoptHeaderRename`
  adds none either. An alias `K` would answer for the next name typed that begins with it, and
  the letter after that would rename this performer in every header. The flag ends with the
  session: once the caret has left the name, editing it is a rename that keeps the old
  spelling. A header typed left to right is complete only at its `]` and is discovered once.
  Pins: `header-rename.test.ts` (*keeps no alias for the first letters…*),
  `named-performer-discovery.svelte.test.ts` (*adds one performer for a name typed into a
  closed header…*).
- The header of a linked section is no passage (`docs/subsystems/section-links.md`), so the
  link mirror carries no part of a typed rename. The copies' own headers are the rename's
  other headers: one rename, one receipt. Pin: `named-performer-discovery.svelte.test.ts`
  (*renames once across the headers of linked sections…*).
- A typed name renames the performer only when nobody else has the name. What the other
  headers read is a function of the name as it stands: when it is
  another roster performer's (`otherPerformerNamed`: exact display name before alias, the
  renamed performer left out, and a spelling that performer itself answered to counts as a
  rename back), every other header reads the spelling it had when the session began, the
  performer gets the record it had then (`HeaderRenameSession.original`), and the edited header
  alone changes hands. Spellings typed on the way there are renames and are taken back by the
  letter that completes the name; typing on past it renames again. A name typed back to where
  it began restores the same way. Typing never merges two performers; the only merge is the
  roster's `Possible duplicates` answer. `headerRenameEffect` then carries the performer's own
  name as `displayName` plus `reassignedTo`, so a shell that follows names restores it. Pins:
  `header-rename.test.ts` (*a typed name that is already another performer*).
- A typed joint of roster performers is singers taking the header, not a new name: `Kito &
  June` over a name, or ` & June` added after it, changes that header alone. The rule is
  import's (`jointMembers`, which `headerNameAtoms` splits a group by): a name is read as a
  joint only when every `&` member is already an exact roster identity, checked against the
  roster with the renamed performer's record as the session found it. One unknown member
  makes it a single name and so a rename (`Mara Lune & The Tide`), with its receipt. A name
  that ends on a joint's `&` (`Kito &`, `endsOnJointSeparator`) is still being typed: like an
  empty or padded name it keeps the session open and mirrors nothing. The letters of the last
  member are renames like any spelling typed on the way (`Kito & J`), and the letter that
  completes it takes them back. The receipt names who joined: `Kito and June are already
  performers, so only this header changed.`, or `June is already a performer, …` when the
  header's own performer stays in the joint (`reassignedSentence`). Pin: `header-rename.test.ts`
  (*a typed joint of existing performers*).
- Headers may spell one performer differently, its name in one and an alias in another. Each
  mirrored occurrence keeps the spelling it had when the session began (`MirroredName.original`,
  from `findHeaderRenameTargets`), and every restore writes that spelling back into its own
  header: the letter that completes another performer's name, a name typed back, a new group
  typed in front of the name, and both receipt answers. The edited header's old spelling is
  written only into the edited header. Pin: `header-rename.test.ts` (*headers that spell one
  performer differently*).
- A typed rename is never silent about a header the user is not typing in.
  `headerRenameReceiptField` holds what the name did to the other headers, and
  `header-rename-receipt.ts` draws it as a widget at the end of the edited header's line:
  `Renamed Jun to June in 2 other headers.` with `Undo` and `Only this header`, or `Kito is
  already a performer, so only this header changed.` with no answers (a joint names each
  performer who took the header). A session with no other header (`targets` empty) draws no
  receipt and announces nothing, for a rename and for a header that changed hands alike: the
  header being typed in is the whole of the change in the document, and the roster has either
  the name that header reads or the record it had when the session began. The receipt
  outlives the rename session (a caret move ends the session, not the receipt) and ends at the
  next document change that is not a step of the same rename, undo and redo included. It is
  not a toast and has no timer. `headerRenameReceiptAction` builds each answer as one atomic,
  isolated history step against the document as it stands, never through history, because a
  typed rename can span several undo groups: `undo` writes into every header the spelling it
  had, `only-here` into every header but the edited one, and both return the performer's
  original record. The name left in one header is then an ordinary unknown name, which import adds to
  the roster. The widget sits in the line's flow after the caret and ahead of the linked
  marker (`side: 0.5`); on a narrow line it wraps under the header and never covers a lyric.
  Its buttons restate the coarse-pointer touch floor, and its `Undo` is named `Undo rename` for
  assistive tech, because the toolbar has an `Undo` of its own. A clearing receipt effect is `null`,
  because an effect whose `map` returns `undefined` is dropped. Pins: `header-rename.test.ts`
  (*header rename receipt*), `EditorPane.svelte.test.ts` (*keeps the rename receipt…*).
- A composition (a dead key, an accent popup, an IME) inside the name being renamed is a step
  of that rename. Its provisional text is never mirrored. `composedRename` carries the open
  session through each composition change, so the receipt stays, and the transaction that
  ends the composition (`setComposingEffect` false) mirrors the name it settled on, with the
  roster delta and the receipt, as `input.type.compose`: they join the composition's history
  event, and one undo takes back the composed letter and its mirrors. A composition that
  writes outside the name ends the rename. A composition with no session open begins none,
  so a name typed entirely through an IME changes its own header only. Pins:
  `header-rename.test.ts` (*a composed character in the middle of a rename*),
  `named-performer-discovery.svelte.test.ts` (*mirrors a letter composed mid-rename…*).
- The find bar's replace (`input.replace`, both `Replace` and `Replace all`) is never mirrored:
  it changes the matches the bar counted, so a header the search did not match keeps its
  spelling. The roster follows through `replacedRename`. When the replace leaves no header on
  the spelling it changed, every header it changed reads one new name, and that name is not
  another performer's or a joint of roster performers, the record is renamed
  (`renamedPerformer`, so the identity, the color and the aliases stay and the old spelling
  becomes an alias) in the same transaction: one undo puts back the text and the record. No
  receipt is drawn, because the press was the whole decision. While another header still
  carries the old spelling, or the replace changed two spellings of one performer, the
  changed headers name somebody new, as any other edit there would. The answer reads only
  the document and the changes, so `Replace all` and a `Replace` of the same matches agree,
  and a name replaced in the only header that spells it is renamed as typing over it renames.
  Pins: `header-rename.test.ts` (*a find-bar replace in a performer's header name*),
  `named-performer-discovery.svelte.test.ts` (*replaces only the header match it previewed…*,
  *renames a performer whose only header name the find bar replaced*).
- Atomic domain edits (`input.atomic`), including performer assignments and lint fixes, never
  start or continue a header rename. They carry their complete scope; assigning a different
  voice in one section must not rename the previous performer across the document. Pins:
  `header-rename.test.ts` and `EditorPane.svelte.test.ts`.
- Exact current display names resolve before aliases, regardless of roster order. An old alias
  may identify a performer only when no current name matches. Pin: `performers.test.ts`.
- Only a settled rename re-derives the color (`recolorPerformer`), never `adoptHeaderRename`,
  which fires per keystroke. Re-deriving there strobes every bar through the palette.
- A live IME/dead-key preedit follows the editor-wide `isCompositionChange` policy: map the settled
  performer payload and decorations through its transaction, never clear every other line's wash,
  and wait for the committed snapshot before fresh performer resolution. Pin:
  `EditorPane.svelte.test.ts` (*keeps every settled context decoration…*).
- Mapping a performer range may change its positional identity on every provisional character. The
  caret announcer updates that identity during composition but stays silent, so it neither repeats
  the performer over the IME nor mistakes the first settled caret move for entering a new voice.
  Pin: `EditorPane.svelte.test.ts` (*announces performer identity only…*).
- `narrowEdit` in `performers/transform.ts` keeps every edit's range honest (common text at
  both ends trimmed, clamped to the selection's span, never splitting a surrogate pair). This
  is what keeps performer tagging from ending section-link differences nobody touched. The
  fix lives in the transform, not the mirror. Pinned in `transform-boundaries.test.ts` and
  `section-links.svelte.test.ts`.
- Partial voice assignments preserve surrounding multiline wrappers: `assignmentLines` joins
  the parser's continued segments before rewriting, and `narrowEdit` leaves unchanged text
  outside the edit. A complete parenthetical assigns its words whether either parenthesis was
  selected; when its voice changes, both parentheses and adjacent whitespace stay plain.
  Partial ad-lib selections retain unselected words' voices. Pin: `transform-boundaries.test.ts`.
- The picker opens uninvited for `select.pointer` gestures over `canAssignVoiceGroup` ranges,
  except in the touch task layout (coarse pointer through `68rem`), where native selection
  handles and editing menus own that gesture. One flag on the anchor, `offersAssignment`. An
  anchor with nothing to offer leaves an open picker standing; only `undefined` retires it, and
  it never retires the section question, which opened on the bare caret that reports it.
- Assign voices and `Ctrl-Alt-P` ask `assignmentEntry`, one answer for the chord and for the
  tray's button, so the button draws exactly where the chord opens a card. Selected lyrics ask
  about the selection. A bare caret asks about its section (`sectionVoiceTarget`): a closed
  header whose legend `assignVoiceLegend` can rewrite, over unstyled sung words for a name to
  describe. Anything else refuses out loud, with the route that works from there. Musixmatch
  has no header to write, so its bare caret refuses.
- The section question, `Who sings <section>?`, is one step. Its answer is the section's plain
  legend group, written through `assignVoiceLegend` and never through a body edit. It lights
  the plain voice the header already names and Apply waits for a different answer
  (`requireChange`). It offers no unknown voice, no removal and no second step.
- `Who sings this?`, the first of the two questions, offers `Whole section`: one press gives
  the selection and the rest of the section to the chosen voice (`applyWholeSection`, both
  answers the same singer, which the transform writes as one plain legend group and no
  wrapper). It draws only where a second question would follow and is disabled with nobody
  chosen.
- The second question names its section, `Who sings the rest of <section>?`, and repeats the
  first answer under it: who, and the words they were given. Sections are named as the Linking
  panel names them (`linkingSectionNames`), so a repeated header carries its number.
- A card that asks about a whole section (the second question and the section question) opens
  clear of that section's lines: `clearOfPlacement` puts it just above or just below the
  section, on the side nearer the selection, below on a tie. Where neither side has room it
  falls back to the selection's own anchor. Pinned in `anchored-position.svelte.test.ts`,
  `overlay-state.test.ts`, `transform-boundaries.test.ts` (*sectionVoiceTarget*,
  *assignmentEntry*), `PerformerPicker.svelte.test.ts` (*section questions*),
  `keyboard-commands.svelte.test.ts` and `EditorPane.svelte.test.ts`.
- The uninvited surface does not take focus (`takesFocus`, same flag the diagnostic popover
  carries); the `↵` glyph on the action comes off with it. Pinned in
  `PerformerPicker.svelte.test.ts` and end to end in `EditorPane.svelte.test.ts`.
- A picked performer is the chip: border and fill in the performer's own color, no width
  change on press, `aria-pressed` the carrier. The action button has a `min-width` floor
  sized to its three flow labels (`Next`/`Skip`/`Apply`); `Skip` is bordered, never contrast,
  and the labeled `Add voice` button sits beneath it in the action column, away from the voice
  chips. Add voice carries contrast until a named answer is ready; then Apply takes it
  (`actionLabel`/`showsEmptyAnswer`, one derived answer). While the name field is drawn, Add
  voice stays in place and submits it (an empty field takes the caret instead).
- An empty roster opens with the name field already drawn, first in the roster row: with no
  voice to pick, a name is the answer. It takes the focus only when the card does
  (`takesFocus`), and Escape there closes the card, since the field is its resting state and not
  a level to back out of. Pinned in `EditorPane.svelte.test.ts`.
- The roster never scrolls: chips wrap onto further rows in stable roster order, so no chip
  (above all no pressed chip, which is what Apply writes) is ever off screen.
- The chips lit on open say who sings the passage now. They are the voice groups overlapping the
  selection, read against `assignmentSelectionRange` (the transform's own reading of what the
  assignment would rewrite, never the raw range). Apply stays disabled until the pressed set
  differs from them.
- The first press on a performer replaces every chip lit on open, and each press after it adds a
  performer to the answer or takes one out (`answering` in `PerformerPicker.svelte`). The lit
  chips are who sings now and not an answer given here, so adding to them wrote a joint voice
  nobody asked for. Everything lit after the first press is the reader's own, so several singers
  are several presses. A voice added from the name field counts as a press. Pressing the one
  performer lit leaves nobody, which is the route to `Remove formatting`. (Superseded: every
  press replaced, and a `Together` switch made presses add. Choosing two singers looked broken.)
- A Shift, Ctrl or Command press on a chip, and Shift+Space, keep the chips lit on open and add
  that performer to them. Pinned in `PerformerPicker.svelte.test.ts` (*presses*) and
  `transform-boundaries.test.ts`.
- In a linked section the card's last row is its scope: one line and `Only this section`. The
  line is `linkScopeLine` over the link engine's own answer (`linkedPerformerReach`), asked with
  the edit the pressed answer would write (`prospectiveEdit` in `EditorPane.svelte`, the host's
  transforms over the editor's text). It names every section that answer also changes
  (`Also changes Chorus 2 and Outro`), names the linked sections it leaves alone beside them
  (`…, not Outro`), and names the link (`Linked with …`) while no answer would write anything.
  The first of two questions writes only through `Whole section`, so its line describes that
  press. The line is `aria-live`; the row draws for every linked section and never otherwise.
- `Only this section` is a pressed toggle in that row, off on every open and carried between
  the steps of one card (`keepOnlyHere`). On, the answer is applied through
  `dispatchLinkedPerformer` with `onlyHere`, named and unknown voices alike
  (`docs/subsystems/section-links.md`), and the line says which sections stay as they are.
  `Mod-Shift-L` flips it while the card holds the keyboard, and Tab reaches it after the
  actions. A section already in `Edit this section only` gets the line without the switch. Pinned
  in `link-scope.test.ts`, `PerformerPicker.svelte.test.ts` (*linked scope*) and
  `linked-legend.svelte.test.ts`.
- The question heads the card over an `aria-hidden` step bar spanning its width, with a
  `sr-only` `Step 2 of 2` carrying the fact; the roster and the action column share the row
  beneath, so the card is only as wide as those two.
- The roster is `.list-row`: the name *is* the rename (press to edit in place, with a visible Rename word inside the same control, no pencil), no
  `<strong>`, trash via the shared `RemoveButton`. The collapsed Performers by section reference
  groups identical voice arrangements once, preserving style differences
  (`PerformerLegend.svelte.test.ts`).
- In legacy Genius editing, an **unknown voice** is derived from the text: a styled slot the section's
  legend does not name (`unaccountedStyledSlots` in `legend-cleanup.ts`, the one owner). The
  picker draws one act-on-press chip per unaccounted slot in that slot's own styling (no dot,
  no performer colour: an unknown has no identity) plus a quiet `+ Unknown` action
  while a styled slot is free of both legend and body (`unknownVoiceOffers`, the transform's own
  reading). Adding a named identity is the labeled `Add voice` button in the separate action
  column beneath Apply: it takes the contrast tier until a named answer is ready, then steps
  down to the filled default tier, so it always outranks the unknown fallback without
  competing with Apply. Pressing an unknown chip wraps the selection via `assignUnknownVoice`
  and **never writes a
  legend edit**: the missing legend group is what records the voice as unidentified, and
  `performer.inline-mismatch` records the remaining work. That finding arrives *already
  accepted* when the state came from these chips: the press is the answer
  `The performer is unknown`, so `Workspace.svelte` writes the acceptance as the wrap applies
  (`unknownVoiceAcceptanceKey`, plus `unknownHeaderAcceptanceKey` when the header names nobody
  and `performer.header-required` is the finding that would ask), and the card only shows for styled markup that arrived by
  typing or paste. `docs/subsystems/diagnostics.md` carries the keying, which is on the
  voice's name (`unknownVoiceName`, the shared owner beside the predicate), never on the
  lyrics it flags. No second step ever: nothing
  goes in the header, so there is no rest-of-section question. Chips appear only in the plain
  selection flow, not the legend flow or step two. Pinned in `unknown-voice.test.ts`,
  `PerformerPicker.svelte.test.ts`, and `EditorPane.svelte.test.ts`.
- A new named voice inserts ahead of retained unknown slots: the named group takes the next
  canonical legend slot and the contiguous unknown run moves down atomically (`<i>` → `<b>` →
  `<i><b>`). It never writes a legend that skips the unknown slot and immediately triggers
  `performer.style-order`; a full run with nowhere to move refuses as `too-many-groups`. Pin:
  `performers.test.ts` (*moves an earlier unknown voice down* and *cascades contiguous unknown
  voices*).

- `legendCleanupFilter` drops a legend group only when the transaction stopped its slot's use
  (`cleanupLegendSlots`' `usedBefore`, sections matched by mapped header position). A legend
  typed ahead of its lyrics, or an unused slot the user kept, is never pruned by an unrelated
  keystroke; `performer.unused-legend-slot` still offers the whole-document cleanup. Undo, redo,
  IME composition and `Keep only here` are exempt: the last puts the other linked sections back
  as they read before an edit, legend included (`docs/subsystems/section-links.md`). Kept groups
  rejoin through `joinLegendGroups`, and a whole-legend removal goes through
  `legendRemovalRange` (from the end of the name part, so `[Couplet 1 : A]` leaves `[Couplet 1]`).
  Only letters and digits count as a plain voice in `usedStyleSlots`: the parentheses around
  `(<i>ad-lib</i>)` and an annotation's `](id)` are syntax. Pin: `legend-cleanup-edges.test.ts`.
- A styled passage that is cut or copied takes its legend voice with it, in the copy itself.
  The clipboard's `text/html` flavor (`clipboard-metadata.ts`) carries, for each styled slot in
  the passage, the legend group that names the slot in its section (`voices`, from
  `voicesInRange`); the editor keeps no memory of what was cut. The cut still prunes the name
  at once. A paste hands the voices it read from the clipboard to the legend cleanup as the
  `arrivingVoices` annotation, and `cleanupLegendSlots` (`arriving`) adds the group to every
  section whose body began to use the slot in that transaction and whose legend has no group
  for it, after the last kept group of a lower style, in the paste's own transaction, so one
  undo takes back the paste and the name. Lyrics pasted from anywhere else carry no voices and
  name nobody, whatever was cut before them and however much of it they repeat. A voice is
  read from the clipboard only when it is one legend group of the style it claims
  (`readVoice`), so a payload cannot write a bracket, a line break or a second group into a
  header. The cleanup stands down for a section with no legend, a legend that already has a
  group in that style, and a legend that already names the same singer in another style
  (`Blair & <i>Blair</i>` would claim two voices); the Review finding is the route there. The
  plain voice never travels: plain lyrics take the singer of the section they land in. With
  nothing selected the cut or copy takes the caret's line and the voices of that line, and
  lands as a line again. Pins: `legend-cleanup-edges.test.ts` (*a cut passage brings its
  legend voice back…*), `clipboard-metadata.test.ts` (the payload), `EditorPane.svelte.test.ts`
  (real `DataTransfer`s).
- The rename session and receipt effects hold positions in the document the mirrored edits
  leave, and map through changes other filters append. They ride a `sequential` spec of their
  own after the edits (`appended`): on one spec with edits that grow the text, CodeMirror maps
  them against the document before those edits, and a position past its end throws and drops
  the keystroke. A structural character that leaves the old name whole beside it
  (`Kim, Mara`) was a new group, not a rename: the mirrored headers go back to the old name. An
  emptied name keeps the session open. Names reach the roster decoded (`decodeLegendText`), and
  `headerNameAtoms` groups legends through import's `logicalHeaderGroups`, so `Tyler, The Creator`
  resolves in both. Pin: `header-rename-edges.test.ts`.
- `normalizeSelection` steps out of style tags, HTML entities, and annotation syntax before
  anything else reads the range: tags and whitespace at either end come off, an entity is one
  character, and a range that reaches into an annotation's `](id)` or crosses its boundary grows
  to the whole link (an id-only selection refuses). Pin: `transform-edges.test.ts`.
- A wrap never writes markup `performer.redundant-markup` would flag. Same-line neighbours of one
  voice fold into one run in `renderPieces`; `wrappedEdits` (shared by named and unknown
  assignment) joins the wrap to a same-voice wrapper ending the line above or starting the line
  below, dropping the two tags between, from the rewrite or the untouched text. It does not join
  italic to bold italic, and it stands down while a slot remap rewrites neighbouring tags. Pin:
  `transform-edges.test.ts` (*joins a wrap to the same voice…*).
