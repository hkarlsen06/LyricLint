# Section links: shared passages retain their actual copies

Touches: `src/lib/core/link-passages.ts`, `src/lib/core/link-passage-extension.ts`,
`src/lib/core/link-record.ts`, `src/lib/core/link-shape.ts`, `src/lib/core/link-compare.ts`,
`src/lib/core/passage-targets.ts`,
`src/lib/editor/link-passage-edits.ts`, `src/lib/editor/pasted-section-links.ts`,
`src/lib/editor/section-links.ts`,
`src/lib/editor/extensions/section-links.ts`, `src/lib/editor/extensions/section-link-marker.ts`,
`src/lib/editor/extensions/linked-edit.ts`, `src/lib/editor/extensions/linked-scope.ts`,
`src/lib/editor/extensions/conversion-linked.ts`,
`src/lib/ui/linking/`, `src/lib/rules/catalog/section-unlinked-repeat.ts`,
`src/lib/performers/transform.ts`, `src/lib/persistence/copy.ts`,
`src/lib/conversion/links.ts`, `src/lib/conversion/link-ranges.ts`,
`src/lib/conversion/link-discovery.ts`, `src/lib/conversion/reconcile.ts`,
`src/lib/editor/extensions/conversion-sections.ts`,
`src/lib/editor/extensions/conversion-scope.ts`, `src/lib/editor/extensions/conversion-state.ts`

## The rules

- **A Musixmatch draft links tagged stanzas, found from the stanza and never from a header.**
  A section there is a stanza with a tag retained beside the text; hidden Genius headings are
  never parsed out of Musixmatch lyric text. `linkStanzas` (`conversion/link-discovery.ts`) reads
  every drawn section as its tag, its place among that tag (`Chorus 2`: kind and ordinal, the
  tag alone where it does not repeat), the line of its first lyric and the stanza
  `conversionLinkRanges` gives it. `discoverLink` applies the rule a Genius draft follows: every
  stanza with the opened one's tag is listed when the tag names a repeating part (chorus,
  pre-chorus, hook), any other stanza when its words share at least half of the shorter copy,
  and a link a listed stanza belongs to comes whole. Those of the opened one's kind whose lyrics
  are copies of it start ticked. Discovery reads and stores nothing: drawing the panel, a rule
  or a finding changes no link, and only an explicit press does.
- **The Musixmatch panel, review and rule are the Genius ones, fed from that discovery.**
  `stanzaReviewModel` and `stanzaOverview` (`ui/linking/stanza-links.ts`) produce the
  `ReviewModel` and the overview rows a Genius draft produces, so `LinkingPanel` and
  `LinkReviewDialog` draw either format with one markup. A review addresses a section by its
  position among the document's sections. `StanzaLinkReviewHost`, mounted at the workspace root
  beside the Genius host, opens it for `controller.openSectionLinking` (a section's rule, a
  Review finding, the overview). A link request that names only a caret (`requestSectionLink`)
  opens it for the tagged stanza the caret is in when that stanza is linked or has a copy
  (`openLinkingAt`); the caret anywhere else opens the Linking tab, which says what is missing.
  The model is unlocked: a member is unticked to unlink it, a candidate ticked to add it,
  `Unlink all` takes the link apart, and the opened section's `Edit … only` switch is offered
  when the review was asked from that section and not from a list.
- **One press of a Musixmatch review is one decision.** The plan goes to `resolveLinkDecision`
  as `reviewLinks`, with every section id and the plan's positions. Wording answers (`unify`,
  `fills`, in projection coordinates) are applied first, through one `reconcileEdit` with no
  mirror; then each `unlink` member leaves; then `headers` are linked unless they are one link
  already. A section that joins is therefore aligned on the lyrics it ends up with, and a line
  corrected in the same press is shared from then on. The editor applies the result as one
  transaction and one undo step. A range outside its member's stanza, a section that is gone or
  a projection that changed is a stale basis and nothing is applied; the host also refuses any
  document but the one the answer was read from, and a text change closes the review. Adding a
  member includes its entire existing group, and `extendPassages` preserves prior connections,
  local exclusions and independent wording. Unlinking removes that member without changing any
  lyrics or the remaining peers. In a link that already exists, equal corrected words do not
  acquire an implicit connection. An answer that would cut through a transformed unit is
  widened to that unit's whole line, never cut. Explicit empty
  fills carry section IDs into reconciliation, which owns separators and collocated boundaries.
  The older choices (`reviewLinkDifferences` with `unify` and `fills`, or `keepDifferent` and
  `replaceFromByDifference` narrowed through `narrowEdit`) are still resolved for callers that
  send them. When a choice
  corrects existing words and fills empty copies together, pure correction reconciliation
  precedes pure filling, and the returned editor changes address the original projection.
  Metadata follows each phase's actual words rather than a merged replacement span.
  Stored empty occurrences map by their exact identity and section-owned boundary before
  equality grouping or coalescing. A preceding section's end stays at that end; a section
  start follows its own insertion slot. No section-only lookup repairs passages afterward. Each filled copy
  receives fresh untimed lyric records; source annotations and voices stay on the source.
  `link-discovery.test.ts`, `stanza-links.test.ts`, `StanzaLinking.svelte.test.ts` and
  `conversion/links.test.ts` cover names, discovery, the overview, the one-press review,
  mirroring, retained variations and undo.
- **A repeat with no tag is found and named, never linked.** `untaggedRepeats` lists each
  untagged stanza beside the tagged one it repeats (the same words whatever the spacing or
  case, or at least half of the shorter copy) and each set of untagged stanzas that repeat only
  each other. Linking shows them under `Repeats without a tag`: a jump to the line, what it
  repeats, and `Tag as <Tag>`, which places that tag in one press (`insertSection`) so the
  stanza joins the offered set. A twin with a custom name has no one-press tag.
  `Tag sections in Song` opens the tab where tags are set. With no link and no set to offer the
  panel says what a link needs in the words the Song tab uses (stanza, tag, section), with that
  button whenever there is a stanza to tag and no control that would do nothing.
- **Review suggests a Musixmatch link where a Genius draft's rule would.** A tag is not text,
  so no rule can see it. `linkRepeatFindings` raises one `link-repeats` retained finding per
  unlinked set of a repeating kind that the overview offers, and one per copy left out of a
  link; `Review and link` or `Review and add` opens that set's review. Repeats of any other
  kind stay an offer in Linking, as `section.unlinked-repeat` leaves them.
- **A Musixmatch section's rule carries its link controls** (`conversion-sections.ts`). After
  the tag, a linked section's rule shows the `Link` glyph (`Manage linking`, opening that
  section's review), the mode toggle (`Pen`, named `Edit this section only`, with
  `aria-pressed`) and the word `Linked`. An unlinked section that `discoverLink` finds a copy
  for shows `Link repeats`, which opens the same review; a section with nothing to link shows
  no control. Editing one section alone changes both glyphs (`LinkBreak`, `PencilLine`), the
  word (`Editing this section only`) and the weight of the rule, so no state rests on colour.
  The controls are shared-silhouette buttons: the row is as tall with them as without, Enter
  and Space press them (`pressed`), a coarse pointer gets the shared 44px floor, and the widget
  patches itself in place (`updateDOM`) so a pressed toggle keeps the focus. Where the measure
  is too narrow for all of it the sentence is cut short first and the name wraps next; the
  controls keep their size, so nothing the rule states changes the row's height. `Mod-Shift-L`
  asks `conversionSectionAt` for the section whose own stanza holds the caret and refuses in
  an untagged stanza; an edit addressed to a range asks for the owning section instead.
  `conversion-sections.svelte.test.ts` covers the controls.
- **The rule of the linked section holding the caret states the scope in place of `Linked`.**
  It reads `sectionLinkScope`, so it says what a Genius header says in the same words
  (`Also edits Chorus 1 and Chorus 3`, `Only this section`, `Typing also edits …` with a keycap
  per key that lands somewhere else, `Editing this section only`), the `Manage linking` button's
  accessible name carries it with its detail, and a change of reach marks the words without
  moving them. Every other linked rule keeps `Linked`. On a phone the bar states the scope
  uncut, so the rule there keeps `Linked` for the active section too (the widget follows
  `PHONE_LAYOUT_QUERY` and draws only what the layout shows). The rule is redrawn when the
  section, the label or its keys change, never per caret move, and the search for copies is read
  once per conversion state (`linkControls`). A rule that was drawn keeps that height while it
  is out of view (`estimatedHeight`, `ruleHeightsField`), because one redrawn there would
  otherwise stand in for a text line and move the lyrics under it. A rule nobody has drawn is
  still one line high, and a change of format forgets every height, because the passage a
  switch returns to is found through those estimates (`conversion-scroll.ts`,
  `conversion-history.svelte.test.ts`). `conversion-linked.svelte.test.ts` covers the label,
  the keys, the row's height at four widths and the phone's word.
- **In Musixmatch a link reaches a tagged section's own stanza** (`conversionLinkRanges`).
  Where an untagged stanza follows inside the section, the range ends on the last line of the
  tagged one, read from the projection the writer tags. Those lines are never compared, aligned,
  filled over or mirrored: `expandMirrors` skips a source edit past that end and drops a
  destination past it, whatever passages are stored there. A line break with no words, typed
  exactly at that end, opens a line past it, so it is kept where the next keys will be: local
  in the section it is typed in, and written to no copy whose stanza ends there
  (`opensLine`). The break, the words typed on the new line and the break's removal therefore
  reach the same copies: none where an untagged stanza follows, every copy where none does. A
  break that comes with words (a pasted line) is the stanza growing, and mirrors. A section with no untagged stanza
  after it keeps everything it owns, blank separators included, and in the Genius view a header
  owns every line up to the next header. `conversionSectionRanges` stays the owned range, which
  voices, empty-section bookkeeping, tag placement and the export read; a new link's legacy
  `holes` cover it too. A record saved while a section ran on to the next tag is read as it is:
  loading rewrites neither lyrics nor the record, and its passages past a stanza are inert in
  Musixmatch. A paste that carries copied details is written to one section, so `pasteDocument`
  refuses it inside linked lyrics and leaves the ordinary mirrored paste to run. It tests the
  selection against the part of each stored member the link reaches, so the paste is refused
  inside the tagged stanza on such a record as on a new one, and allowed in the verse under it. A boundary placed inside linked lyrics cuts the stored members there
  (`retainLinksInsideSections`): the part every member still owns stays one passage and the
  rest stays connected among the sections that still own it. `link-ranges.test.ts` covers the
  ranges, the mirror, an older record and the cut.
- A section group records which performances belong together. Each stored **passage** names
  the actual subset sharing exact text; a chorus-only passage remains connected when an intro
  joins the group. Occurrences have non-overlapping absolute ranges and at most one occurrence
  per header in a passage. Linking preserves lyrics; changing wording requires an explicit choice.
- `alignPassages` establishes peer correspondence only on a linking or explicit reconnection action.
  Replacement paste may align each old body with its own new version to map existing intent;
  it never discovers connections between pasted peers.
  It matches complete Unicode lyric words, retaining internal apostrophes and lexical hyphens
  while separating surrounding punctuation. Performer tag names and annotation IDs are not
  lyric tokens: use `extractLineStyleSpans` and `scanAnnotations`, their existing owners.
  Mid-word formatting must not create standalone word fragments.
- Pairwise LCS evidence is accepted only where the pairing is forced in every optimal alignment.
  Neighboring matched words supply context; an isolated word needs nearby anchors on both sides,
  unless the complete lexical sequences already agree. Normalize pair evidence into compatible
  components; contradictory occurrences or order stay local. Intervening punctuation, whitespace,
  and line breaks join passages only when their exact text and adjacent word anchors agree.
- Work is bounded before syntax scanning and quadratic alignment. Non-identical bodies over
  32,768 UTF-16 units, over 2,000 words, or over the pair/total matrix budgets are not aligned.
  Exact duplicate bodies and subsets still connect without quadratic comparison. Discovery uses
  `linkBodySimilarity`, which scores `alignPassages` ranges and shares its lexical counting owner;
  the automatic discovery ceiling remains 400 words and the threshold half the shorter body.
- Discovery reuses lexical facts and pair scores by complete body text, in either order (an
  alignment and its mirror share the same characters), plus the boolean answer
  for unchanged same-kind groups. Cache limits never skip candidate pairs or retain diagnostic
  ranges. A pair with no common lexical word scores zero before alignment. A decision
  (`bodiesAreSimilarEnoughToLink`) may also reject a pair unaligned when `sharedTextLimit`, an upper
  bound on what the aligner could share, is already under the threshold. The bound only rejects:
  every accepted pair, and every score `linkBodySimilarity` returns for a pair with a common word,
  comes from the ordinary ambiguity-aware aligner. Caller token ceilings apply on cache hits.
- Stored correspondence is editing intent, never a fresh diff after typing. Membership changes
  use `extendPassages`: retain established connections, split at their boundaries, add compatible
  recipients, and preserve old local wording. Equal text does not silently reconnect exclusions.
- `passageTargets` owns automatic destinations for the mirror, header scope, and performer edits.
  A replacement reaches a peer only when its **entire** range maps contiguously and exactly there,
  including every intervening boundary. It may cross different passage subsets if that peer
  participates throughout. Never split arbitrary replacement text or widen it over a variation.
- An insertion first belongs to a unique stored empty passage, then an interior passage. A typing
  run then keeps its owner: where the previous insertion left the caret, the next one belongs to
  the passage ending there, and stays local when none ends there. Otherwise the adjacent word's
  passage owns it (word before the caret first, otherwise word after it). This lets a letter
  appended to `badekar` remain linked despite a local comma. At a remaining non-word boundary,
  a passage that reaches every copy the other reaches, and more, owns the insertion. Failing
  that, prefer the passage starting there, then the one ending there. A copy receives all of a
  continuous typing run or none of it. The scope label reports this insertion policy, the run
  included; Backspace and Delete can have different destinations at the same caret.
- An insertion that continues a typing run, or refills a stored empty position, also lands at
  the outer edge of a non-empty explicit local range: before a range that follows the shared
  words, after one that precedes them. The typing copy and every recipient follow this alike, so
  a run typed in the copy that holds the local words reaches the same copies as one typed in any
  other. The range is never entered and never grows over that text (`applyPassageTransfer`
  releases what mapping added, in the typing copy too). A newly placed caret at that edge has no
  run. In the copy that holds the range it types into the local words, and from another copy it
  is refused. A caret strictly inside the range stays local. A zero-width explicit local
  insertion point keeps every insertion there in its own copy and refuses every insertion from
  another.
- The run is `PassageState.run`, the caret offset, which `sectionPassageField` derives from each
  transaction. Text inserted up to the caret starts or continues it. A change that leaves the
  caret beside the same text (a Backspace, the other copies' half of an IME commit) carries it,
  and any other caret move ends it. Undo and redo type nothing, so their changes never start or
  carry a run. They return the run of the state they restore when the caret returns to it, so
  the next key reaches the copies that the key they took back, or replayed, reached. The run is
  editing context. It is never saved, `mapPassageState` never maps it, and a history effect
  mapped through a later change drops it. The mirror and `sectionLinkScope` read the same field
  value, so the label names the next key's recipients. The Musixmatch reconciler plans each
  change without a run and relies on the boundary preference alone.
- A line break inserted at a line end lands at each recipient's own line end, below any words
  only that copy trails on the line. `passageTargets` takes the inserted text for this; the text
  never changes who receives the edit, so the scope label omits it. The break stays at the mapped
  position when the words in between belong to a passage the source shares, or hold a stored
  empty position or an explicit local insertion point. A non-empty explicit local range in
  between holds the break only when the insertion starts fresh; a break that continues a run
  passes it like the copy's other own words. A terminal extension lands the same way.
- A deleted shared passage retains its paired empty positions. Coalescing must not absorb that
  insertion owner into its adjacent nonempty passages, including across membership subsets.
  Explicit local insertion points take precedence and also prevent coalescing across them; a
  selection spanning one stays local. A position emptied at the edge of a non-empty explicit
  local range stays paired with every copy that emptied it; only a position on a zero-width
  local point is excluded. Identical collapsed connections have one stored owner.
  Mapping splits only touched relationships; peers left unchanged remain connected to each other.
- A stored empty position follows the text before it. An edit that removes or replaces that
  text ends the position in the copy it edits (`mapPassageState`), and the copies it leaves
  untouched stay paired with each other. A mirrored edit then installs its own passage, or the
  position it emptied, in every copy it reached, so a mirrored Backspace still leaves a position
  that owns the retype. An edit one copy makes alone leaves that copy with no position there, so
  a line typed over a selection that ended on one stays in that copy for the whole run. An edit
  that begins at the position leaves it in place. The Musixmatch reconciler maps its empty
  occurrences by identity (`mapEmpty`), and this rule does not apply to it.
- Mirroring is a `transactionFilter` with `sequential: true`: all destinations are planned from
  one pre-edit snapshot and applied atomically with link changes. Reject overlapping destination
  edits. Multiple edits in one linked source can mirror; edits spanning sections or headers do
  not acquire a guessed source. Undo/redo replay the complete transaction without remirroring.
- A batch of fixes carries each one to its copies. A batch spread over several sections is one
  transaction with no single source, so the mirror leaves it alone, and a copy it did not
  name would stop being a copy. Each fix knows its own place, so the shell asks where a lone
  press of it would be written again (`linkedCopies` on the editor handle) and writes those
  copies out in the batch's own edit (`carryToLinkedCopies` in `diagnostics/fix-batch.ts`).
  The editor answers by planning the edit through its own transaction filters and
  dispatching nothing, so the answer is the mirror's in Genius and the reconciler's in
  Musixmatch, and it is empty for a section edited on its own and for a place a copy words
  its own way. Only an edit under a linked header is planned (`inLinkedSection`). Identical
  text written into every copy keeps them one passage (`mapPassageState`), exactly as a
  performer edit expanded over its peers does. Review ticks such lines as one
  (`docs/subsystems/diagnostics.md`). `linked-copies.svelte.test.ts` and
  `workspace-linked-batch.svelte.test.ts` cover it.
- IME preedit does not update peers or rederive scope. On commit, `narrowEdit` derives the minimal
  **net** correction from the saved precomposition document; that operation mirrors through the
  same passage planner. The committed correction and exact passage state form one undo event,
  even after a long character-selection pause. Cancelled composition restores its saved intent.
- A terminal bare line break stays local to leave room for a new section. If subsequent lyrics
  prove the same section grew, only the extension mirrors; a new header does not. A medial
  blank line retains the linked tail so filling the gap mirrors once, without duplicating that
  tail. Lyrics a copy already holds below the gap, with no link of their own, are not an
  extension. Text typed into the gap above them stays in that copy, and those lyrics are never
  sent to another. Section-only mode and independently worded endings keep their extensions
  local. The mirror plans the extension with `terminalExtension`, and `sectionLinkScope` asks the
  same function about a lyric that has not been typed yet, so the empty line below a linked
  section's last lyric already states where the next letter goes:
  `Typing also edits Chorus 2 and Chorus 3`, with `Backspace` and `Delete` drawn as
  `only this section` because they take back a break no other copy has. Where the endings are
  worded apart it reads `Only this section`, and under section-only mode
  `Editing this section only`. A second blank line starts no extension and has no scope.
  `linked-edit.test.ts` pins the label and the edit that follows it.
- Every edit must report its honest range. `narrowEdit` in `performers/transform.ts` prevents a
  performer wrapper from claiming to replace a whole line. An ad-lib present in one copy stays
  there; assignment on shared words uses the same exact destinations and updates linked legends
  through the established performer transaction. `expandLinkedPerformerEdit` carries a peer only
  whole: its legend matched the source's before the edit, every body edit lands in it, and the new
  legend gives its unshared words the singer they had (or, if unnamed, one who sings the rest of
  the source). Any other peer is left exactly as it was, and `linkedPerformerAnnotation` keeps the
  ordinary mirror from carrying the body half there alone. An edit that leaves the source header
  unchanged (an unknown voice) never rewrites a peer's legend. Pin: `linked-legend.svelte.test.ts`.
- The expansion also answers before the press. Its `reached` lists the peers an edit rewrites,
  and `linkedPerformerReach` names them, with every member of the link, as the Linking panel
  does (`linkingSectionNames`). The performer picker draws its scope line from that answer, so
  the sections named on the card are the sections the press writes
  (`docs/subsystems/performers.md`).
- The picker's `Only this section` keeps one performer edit in its own copy.
  `dispatchLinkedPerformer` then sends the edit unexpanded under `localPerformerAnnotation`: the
  mirror carries nothing to any peer and detaches the body ranges the edit rewrote in that copy,
  the exclusion `Edit this section only` records for a typed edit, in the same undo step. The
  header is no passage, so its legend simply differs afterwards, which is also what keeps later
  assignments from the other copies out of this one. It is one answer's choice, not a mode: the
  section's `Edit this section only` state is untouched, and while that mode is on the picker
  states it and offers no switch. Pin: `linked-legend.svelte.test.ts` (*linked performer scope*).
- `Edit this section only` (`Mod-Shift-L`) remains a section-scoped toggle. It detaches only that
  occurrence's touched range; the other copies stay connected. Moving the caret does not disable
  the mode, and neither does typing: a draft that carries a conversion model restates its links
  beside every lyric edit, in the edit's own transaction, and those are the same links, so the
  mode stays on for the next key (`linksFollowEdit`). Links set any other way end it
  (`typeOnlyHereField`). Pin: `linked-edit.test.ts` (*Edit this section only in a Genius draft
  that carries a conversion state*). Turning it off resumes untouched shared passages and preserves its local exclusions.
  With audio attached, `Escape` controls playback and leaves the mode active; without audio,
  it can turn the mode off. The mode control and `Mod-Shift-L` remain explicit ways to exit.
  On a phone the mode control is the scope bar's pair of choices (below).
  The chord answers with a selection as well as a caret: `create-editor.ts` drops search's own
  `Mod-Shift-l` (select every match), which used to take it whenever text was selected.
  The link review renders the switch only when it was asked for on that section (its header's
  link icon or a finding), never from the overview, where no one section was named; it waits
  while a change is pending, and the dialog answers `Mod-Shift-L` itself so the hint beside the
  switch stays true while the dialog holds the keyboard. The header retains its danger rail,
  wash, and explicit `Editing this section only` label. `makeDifferent` likewise records a source-only exclusion.
- **The scope of the next key is stated where the caret is.** `sectionLinkScope` is the one
  answer, kept per editor state, and the header label, the Musixmatch rule, the bar over the
  lyrics, the marks in the lyric and the phone's scope bar all draw it. It has two sources and
  one wording (`describeLinkedScope`, `linked-scope.ts`): a Genius draft's passages
  (`readSectionLinkScope`) and a Musixmatch draft's conversion mirror (`conversionLinkScope`,
  `conversion-linked.ts`). The Musixmatch reach is `linkedReachReader`'s answer for the exact
  operation (typing at the caret, replacing the selection, Backspace, Delete), read from the
  planner `expandMirrors` plans a committed edit with (`mirrorPlanner`, `reconcile.ts`), so the
  label names no section the key will not change. `linked-reach.test.ts` asks it for every
  position of three songs and checks the mirror then does exactly that, and that a break at a
  chorus's end, the line typed under it and its removal reach the same copies. A caret in an
  untagged stanza under a tag, or a selection that leaves the stanza, is in no linked section
  and has no scope. The one line past a stanza that has a scope is the empty line directly
  under its last lyric, where an untagged stanza follows: words typed there join the stanza and
  stay in it, so it reads `Only this section` before the key. Only the active linked section shows ordinary
  caret/selection scope: `Also edits …` or `Only this section`. If directional deletion differs
  from insertion, the label reads `Typing also edits …` / `Typing only in this section`, and each
  key that lands somewhere else is drawn after it as a keycap with its own reach
  (`Delete` `also edits Outro`). A key that lands where typing does is not drawn. The accessible
  name carries both keys. A mixed selection reports the actual complete-operation recipients; if
  none, its accessible description explains the independent wording. Section-only mode takes
  precedence. `passage-scope.svelte.test.ts` pins the label and its keys.
- The scope label is out of flow beside the fixed-size marker and bounded by the available line
  width. Long labels ellipsize visually but remain complete in the accessible name. Button
  hints state only their action, without repeating the adjacent scope. Scope changes briefly highlight without changing text geometry, respect reduced motion,
  and do not restart the highlight for an unchanged label. Selection-driven scope changes are
  announced; typing does not announce every character. Provisional IME retains settled scope.
- **A header that is out of view does not take the scope with it.** While the active section's
  header line is not wholly inside the scroller, `linked-edit.ts` draws a bar on the editor's top
  edge with the section's name, the same label and the same keys. The bar is laid over the
  lyrics, so no line changes height or position. It moves to the bottom edge when the caret's
  line would be under it, and `EditorView.scrollMargins` keeps a caret that is scrolled into view
  clear of it. It reads `LinkedScope.anchor`, the position whose line names the section, and asks
  only whether that line is in view, so it depends on no header widget. A Musixmatch section is
  named by the rule drawn above its first line (`LinkedScope.above`), so there the bar asks
  whether that rule's block is in view. Moving the caret up or down through 16-line choruses
  leaves the scope on screen at every stop. `linked-edit.svelte.test.ts` pins the bar, and
  `conversion-linked.svelte.test.ts` pins it over a Musixmatch rule.
- **Lyrics are marked only where a copy differs.** A dotted line marks words that are this
  copy's own, in every linked section, wherever the caret is. Shared words draw nothing: in a
  linked section that is nearly all of them, so an accent underline covered whole choruses and
  was removed at the user's request. Do not bring it back. The scope label says where a key
  lands. The line is `Decoration.mark` text decoration, so it adds no character, draws over a
  performer tint and is never copied. `ownWordMarks` (`linked-scope.ts`) draws it for both
  formats. A Musixmatch draft's shared stretches are its link's stored passages, cut to the
  stanza the link reaches (`conversionLinkMarks`).
- **Nothing about a link covers the lyrics being written.** The hints of the header's link
  controls open above them (`side: 'above'`), and an edit closes one a resting pointer opened.
- **On a phone the bar is the scope control.** The strip above the lyrics has no room for a
  sentence beside its commands (71px free at 390px wide, 41px at 360px), so the bar sits under
  it, across the editor's top edge, whenever the caret is in a linked section. It is one 44px
  button holding the section's name and `editingScopeLabel` (`ui/linking/scope.ts`), a count
  that cannot be clipped: `Editing 3 choruses`, `Editing 2 of 3 choruses`,
  `Editing 1 of 3 choruses`, `Editing this section only`, and `Typing edits …` when Backspace
  lands somewhere else. Pressing it opens, below it, the full label with its keys, the two ways
  of typing as a radio pair (`Edit linked sections together`, `Edit this section only`) and
  `Manage linking`. The choices close on Escape, on the button, on a press outside
  (`dismissOnOutside`), and when the caret or the lyrics change. Nothing in the bar takes focus
  from the lyrics. The header draws its link icon alone on a phone. The mode toggle and the
  label are not drawn there, except `Editing this section only`, which outlasts the caret.
  A Musixmatch draft gets the same bar. `Manage linking` sends the section's id, since no
  header line names it, and the two ways of typing are switched by the draft's own source
  (`LinkedSource.toggleLocal`), which announces what `Mod-Shift-L` announces in that format.
  `linked-scope-phone.svelte.test.ts` pins the bar, and `conversion-linked-phone.svelte.test.ts`
  pins it in a Musixmatch draft.
- **A linked edit leaves a receipt.** `linkedEditField` (`linked-edit.ts`) keeps one record per
  typing run: the document from before its first key, every change since, and the run's link
  state as a `LinkedRun`. It reads the draft's sections through a `LinkedSource`
  (`linked-scope.ts`), so one field, one receipt and one set of marks serve both formats:
  `sectionLinkSource` answers from Genius headers and passages, `conversionLinkedSource` from
  Musixmatch tagged stanzas and the conversion model. `LinkedSource.begin` starts the run from
  the links before its first key, and only that source reads what the run holds. A Musixmatch
  section owns its lyrics up to the next section, and text added exactly where the next one
  starts is that section's (`OwnedSpan.open`), as the mirror assigns it. Each mirror reports a
  mirrored transaction with `linkedEditEffect` (`sectionLinkMirror`, and the conversion filter
  for an edit made inside one linked Musixmatch section), so typing, deleting, a replaced
  selection, a paste and an IME commit are all covered. An edit spread over several Musixmatch
  sections, such as replace all, was typed in none of them: it mirrors and leaves no receipt.
  The record's changes outside the typing section are what the receipt says:
  `Also changed Chorus 2 and Chorus 3`, a `Line N` jump per section reached (the view scrolls and the caret stays), `Keep only here` and
  `Undo`. A Genius section owns its header line as well as its lyrics (`ownedSpan`), so the
  legend name cleanup takes from the typing section's header in the same edit is that section's
  own change: the receipt never names the section being typed in, and its header gets no mark. A run that leaves the other copies as they were (a letter typed and deleted) has no
  receipt. It is drawn and announced once per run, never per key, and its controls never take
  focus. The announcement is keyed on the run and its sentence (`LinkedEditSummary.run`), so a
  second run that reaches the same copies is heard again. It sits on the header row of the section
  typed in (a Musixmatch section's rule), after the link controls and in place of the scope
  stated there, inside the scroller. That is the one row beside the edit nobody writes on: at
  the end of the edited line it covered lyrics. It gives up its line jumps and then its key
  hint to fit. With no room, or with that row out of view, it is a row of the bar on the
  editor's edge, in place of the scope, and only while the caret stands where the edit left it
  (after `Keep only here` it stays, for its `Undo`). A phone always uses the bar. It stays through
  caret moves and scrolling until the next edit outside the run, or until the links change
  without an edit of the run (`LinkedSource.ends`). In a Genius draft that is linking, unlinking,
  a passage change from the Linking panel, the draft's links being replaced, and the undo or redo
  of any of those (`changesSectionLinks`): the receipt's two answers act on the links it was read
  from and on the last undo step, and after such a change neither is the run's. Undo and redo
  restore the receipt they pass (`invertedEffects`), so undoing the change that ended a receipt
  brings it back and redoing it ends it again, in both formats.
- **`Keep only here` (`Ctrl-Alt-H`) takes the run back out of the other sections.**
  `keepLinkedEditHere` reverts the other sections' changes to the run's base text, checks that
  the result equals the typing section's own changes applied to that base, and installs the link
  state those edits would have left under `Edit this section only` (`LinkedRun.keep`; in a
  Genius draft `localizedPassages`: `mapPassageState`, then `detachPassageRange` per edit to the lyrics). The mirror and
  legend cleanup both pass the transaction untouched (`keepOnlyHereAnnotation`), so every other
  section reads exactly as before the run, header and legend included, and the typing section
  keeps its edit and the header that edit left it. The effects that install the outcome map
  through a change a later filter adds: the passages follow it (`replacePassageStateEffect`),
  and so do the marks, though the receipt is then left behind. It is one undo step, and the receipt then reads
  `Kept only in Chorus 1` with `Undo`. With nothing to keep, or with the lyrics changed under
  it, it refuses out loud. The chord is its own because `Mod-Shift-L` arms a mode for the keys
  to come and never rewrites lyrics.
- **In a Musixmatch draft `Keep only here` leaves the model that typing with
  `Edit this section only` on leaves.** The link state there is the conversion model, and an
  edit's effect on it is the reconciler's, so the run is replayed and never approximated. The
  conversion filter records each reconciled edit made inside one linked section as a
  `conversionEditStepEffect`: the section and its changes counted from where the section
  starts, which the other copies' halves of a mirrored edit never move. The run keeps the
  steps (`LinkedRun.after`), an IME commit's included, and `conversionEditsKeptLocal` runs them
  again from the conversion state before the run with `onlySectionId`. The result is installed with the
  transaction that takes the run out of the other sections, and nothing is installed unless
  its text is the document that transaction leaves. `conversion-linked.svelte.test.ts` types
  the same words both ways and compares the models whole. Records a kept run adds are numbered
  from the allocator's high-water mark, so a run that added a line matches that typing record
  for record under other ids. A change to the model that is no edit of the run (a tag, a link,
  a timestamp) ends the receipt (`LinkedSource.ends`), so `Keep only here` is never offered
  over a model it would overwrite. Kept words are in no passage and are not stored as local
  words, exactly as words typed with the mode on are. A key typed where they end against
  shared words therefore reaches the copies again, and the rule says so before it is pressed.
- **Lines a linked edit changed in other sections are marked in the gutter**, in both formats:
  a dot before the line number, and the number in semibold (`ll-linked-change` on the line-number cell, so the
  gutter gains no column). Hovering one says what it means and that a click clears it
  (`anchorHintsOnLineNumbers`). Pressing the number clears that line's mark alone
  (`clearLinkedMark`), is no undo step, and on a timed line comes before playing: the next press plays. The marks outlast the receipt and later edits, follow undo and redo,
  and leave with `Keep only here`. History puts back the marks that stood before each step it
  passes, in either direction and however often: `linkedEditHistory` records them for a mirrored
  edit, for any edit made while lines are marked, and for every step that itself restores them
  (an undo, a redo, `Keep only here`), and the effect keeps its marks through the changes an
  IME commit joins to it. A line undo has put back as it was is therefore never left marked.
  `linked-edit.test.ts` and `conversion-linked.test.ts` pin that. A mark belongs to its line's
  words (`carryMarks`): it goes when they are deleted with one of the line's breaks, and when
  the break above them is deleted and they become the end of another line. It is never handed
  to the line that takes the place. Text typed at the line's start leaves it on the line, and a
  break typed there moves it down with the words. They clear at a save point. Here that is the lyrics being
  copied or exported (`settleLinkedEdits`, which the controller calls after `copy` and
  `exportText`) or the draft closing. Autosave is not one.
- **A link is reviewed over the lyrics, in one dialog, from every entry.** The header's link
  icon, a finding's `Manage linking` and the Linking overview all call `controller.openLinking`
  (`openSectionLinking` in a Musixmatch draft), which sets one `linkReview` request and nothing
  else: no tab switch, no dock change, no phone view change. `LinkReviewHost`, or
  `StanzaLinkReviewHost` for a Musixmatch draft (mounted at the workspace root, because two of
  the three entries have no panel open), builds the model and mounts `LinkReviewDialog`, a
  native modal. Only an
  explicit request opens or retargets it, never caret movement or hover; a text change or a
  draft switch closes it. It dismisses on Escape, `Close`, `Cancel` and a press outside
  (`dismissOnOutside`), and focus returns to what opened it.
- **One rule decides what starts ticked, whatever the entry.** `reviewModel` ticks the sections
  of the opened one's own kind whose lyrics are copies of it (identical, similar enough, or
  empty). A section that only shares a phrase (an intro quoting the chorus) is listed under
  `Also similar:` unticked; a same-kind section with unrelated lyrics is shown unticked and
  says `Different lyrics`. Opened on a linked section the review manages that link: its
  members are individually untickable (unlink), unlinked candidates are tickable (add), and any
  other link is one box that joins whole or not at all, because taking part of a link would
  silently take it apart. A section that is the only one of its kind may reach for the largest
  set it resembles; the overview turns that off (`reach: false`) so one set is offered once.
- **The review is one merged lyric.** `compareSections` (`core/link-compare.ts`) aligns the
  ticked copies line by line: a line every copy shares is drawn once, and a differing line
  stacks its distinct wordings, each with who sings it and the differing words marked.
  Identical copies are one wording, so three choruses with one typo read as two rows, not
  three. Nothing is hidden behind a disclosure and no approach has to be chosen first; past
  eight lines a filter can fold the matching ones into a count. No nested scrollbar inside the
  lyric, and no mandatory review: the primary button is focused on open and links as written.
- **A wording is chosen with `Use`, per line, and nothing is written until the one press.**
  `Use` is a toggle (`aria-pressed`, `Use` / `✓ Using`, named `Use <who> wording for line <n>`
  and described by the wording itself); pressing it again takes the choice back. Once chosen,
  the other wordings preview the change as deletions and insertions. Every reading of a wording
  occupies one grid cell so choosing moves no row. A choice whose row no longer reads the same
  (a section was unticked) lapses by not being found; nothing clears it. A populated copy's
  absent phrase can win; a wholly empty copy is filled, never compared, and can never erase
  populated peers. Where the remaining copies will still differ, the writer says whose lyrics
  the empty one takes.
- **The words on the dialog are arithmetic in `review.ts`, not markup.** `reviewState` returns
  the title, the live summary (`4 lines differ, none changing.`), the primary label
  (`Link 3 choruses`, `Change 1 line and link`, `Fill Chorus 3 and link`, `Unlink Chorus 2`,
  `Done` when a managed link has nothing pending), the outcome sentence, and the `ReviewPlan`
  the press commits. The component draws those and decides nothing, which is also what lets the
  Musixmatch projection feed the same dialog. The label always states the whole action, and a
  press that would change nothing is disabled with the reason beside it: fewer than two
  sections, or another link ticked on its own with no wording chosen, which is linked already.
- **One press is one transaction.** The plan goes to `linkSections` as `headers`, `unify`
  (per line: the text every copy will read and each member's range, addressed on whole lexical
  words), `fills` and `unlink`. The engine validates every range against its member's body and
  applies nothing if one is outside it or two overlap; unified ranges become one passage
  (`reconnectPassageEffect`), so a word that was a difference a moment ago mirrors afterwards.
  Each `unlink` member leaves on its own effect so the leavers are not regrouped together. The
  whole press is one undo step. `commitLinkReview` (`ui/linking/commit.ts`) is the only caller
  from the shell: it refuses against any text or links but the ones the answer was read from,
  announces the outcome, and (when lyrics changed) records `linkOutcome` and raises a toast
  with `Undo`.
- **A changed lyric is never only a toast.** While the lyrics still read as the review left
  them, the Linking tab shows the outcome sentence, a jump per changed line and `Undo`
  (`Last link change`). Undo in the editor removes it and redo brings it back. Any later undo
  step retires it for as long as that step stands, a link-only one and a letter typed and
  deleted included: the receipt holds the editor's undo depth (`getUndoDepth`) beside the text,
  so its `Undo` only ever takes back the review. A toast's `Undo` holds its own review's text and
  depth, so an older toast is refused after a newer review. A Musixmatch review leaves the same
  receipt. A link that wrote nothing only announces.
- **The Linking tab is an overview of sets, and each row is the review it opens.**
  `overviewOf` builds every row from the review a section opens and `reviewFact`, so the
  members and the count of differing lines a row states are the ones its review shows.
  `linkingOverview` feeds it a Genius draft's headers and `reviewModel`; `stanzaOverview` feeds
  it a Musixmatch draft's tagged stanzas and `stanzaReviewModel`. Existing links come
  first (`Manage`, and `Add …` for an unlinked copy of the same kind); then sets that could be
  links. A set with nothing differing links in one press (`Link`); any other opens the review
  (`Review and link`). Sections that are not copies of each other are not offered as a set.
  Explain once: matching lines stay in sync and variations stay local; a count of differing
  lines states what is there, it is not an outstanding-work status.
- `Link matching lyrics again` appears only when compatible exact connections can be added.
  It previews only the affected lyrics and named sections, explaining that future edits will
  update those copies even where the user previously edited them separately. `Link these lyrics
  again` clears only covered exclusions and changes no wording. Do not list already-connected
  lyrics or draw an empty recovery surface. There is no arbitrary manual pairing of ambiguous
  repeated occurrences. Wording alternatives remain the explicit comparison flow.
- Discovery itself stays with `linkOccurrences`: same-semantic chorus/pre-/post-chorus sets plus
  sufficiently similar differently named sections, always retaining existing peers.
  `reviewModel` only decides which of those start ticked. `section.unlinked-repeat` remains a
  same-semantic suggestion with no fix, gated by the same core similarity owner. Its action uses
  the exact primary or related occurrence that opened it. `filterForEditorState` suppresses it
  only when one group covers every reported occurrence; link-only changes republish the snapshot.
- Undo's mapped restore effect carries groups, passages, and exclusions. Persistence uses header
  lines plus occurrence line/column ends read from live coordinates. Presence of `passages` selects
  the new format; `passages: []` means no automatic connections. Every copier, backup, Scribe file,
  and supported clipboard path preserves passages, `detached`, and zero-width positions through
  `copySectionLinks` / `validateLinkPassages`.
- New records include whole-body legacy `holes` so an older reader leaves lyrics local rather than
  treating missing metadata as universal sharing. Legacy holes migrate as exclusions and their
  valid exact gaps become passages; do not rediscover inside those holes. A legacy record with
  no holes uses its old word alignment, preserving mismatched words rather than overwriting them.
  Invalid new metadata suspends the group's passages atomically, preserves lyrics, and cannot
  fall through to legacy alignment. Explicit connection review is the recovery route.
- Membership is a range over the header line; deleting it retires that member, and fewer than two
  members is no group. A replacement paste recovers known members when heading, occurrence order,
  and lyric evidence identify their new sections. Ambiguous or unrelated members drop; existing
  local exclusions remain local. Validated clipboard metadata takes precedence over recovery.
  Deletion followed by a separate plain paste retains no hidden link history.
  The link icon opens the link review for that section on click,
  Enter, or Space. The management icon is Phosphor `Link` during shared editing and `LinkBreak`
  during local editing; both open management rather than unlinking the section. The adjacent
  mode control uses `Pen` for shared editing and `PencilLine` for `Edit this section only`, with a
  stable accessible name, `aria-pressed`, and its own shared hint. It preserves the panel and
  caret. These inline actions follow one header-character space after `]`, with separate
  24px targets centered around a text-height background centered on the header’s capital height.
  The targets extend beyond the fill without increasing the line height. Artwork is no taller
  than the bracket. The scope
  readout is a noninteractive sibling, never part of either button. A subtle shared fill groups
  the two controls; the scope uses regular-weight muted text, retaining danger text in local mode.
  On a phone the link icon is the only control drawn there. Shared and local lyric ranges are
  `Decoration.mark`s, never content widgets.
