# Section links: shared passages retain their actual copies

Touches: `src/lib/core/link-passages.ts`, `src/lib/core/link-passage-extension.ts`,
`src/lib/core/link-record.ts`, `src/lib/core/link-shape.ts`,
`src/lib/editor/link-passage-edits.ts`, `src/lib/editor/pasted-section-links.ts`,
`src/lib/editor/section-links.ts`,
`src/lib/editor/extensions/section-links.ts`, `src/lib/editor/extensions/section-link-marker.ts`,
`src/lib/ui/linking/`, `src/lib/rules/catalog/section-unlinked-repeat.ts`,
`src/lib/performers/transform.ts`, `src/lib/persistence/copy.ts`

## The rules

- Musixmatch's Linking panel addresses retained sections by stable identity; hidden Genius
  headings are never parsed out of Musixmatch lyric text. `conversion/links.ts` adapts those
  identities to the existing passage aligner only after an explicit linking action. Adding a
  member includes its entire existing group, and `extendPassages` preserves prior connections,
  local exclusions and independent wording. Unlinking removes that member without changing any
  lyrics or the remaining peers. Rendering the panel or switching profiles discovers nothing.
  `RichLinking.svelte.test.ts` and `conversion/links.test.ts` cover projected navigation,
  explicit membership, mirroring, retained variations, exact projections and undo.
  Manage opens one retained group in the shared `LinkingDetail` comparison while the writer
  stays in Musixmatch. Membership stays fixed during wording review; the overview owns linking
  and each section's Unlink action. Genius overview Manage exposes a named Unlink control
  for every existing member, independent of the pending link selection. Unlinking that member
  preserves the other members' connections and every lyric word. `conversionLinkDifferences` supplies projected bounds from
  retained IDs to the existing alignment and comparison formatter. An explicit wording choice
  uses one atomic `reconcileEdit` action with preplanned edits, preserving unchosen variations, exclusions
  and retained markup. Equal corrected words do not acquire an implicit connection. The task
  captures draft, revision, profile and model; Apply and both section and lyric navigation refuse
  changes to that basis, including after an asynchronous editor handoff. The refusal asks the
  writer to open Manage again. Corrections narrow unchanged prefixes and suffixes through
  `narrowEdit`, retaining complete transformed wording units. Explicit empty fills carry section
  IDs into reconciliation, which owns separators and collocated boundaries. When a choice
  corrects existing words and fills empty copies together, pure correction reconciliation
  precedes pure filling, and the returned editor changes address the original projection.
  Metadata follows each phase's actual words rather than a merged replacement span.
  Stored empty occurrences map by their exact identity and section-owned boundary before
  equality grouping or coalescing. A preceding section's end stays at that end; a section
  start follows its own insertion slot. No section-only lookup repairs passages afterward. Comparison gutters
  retain separate controls for collocated empty sections rather than keying them by offset. Each filled copy
  receives fresh untimed lyric records; source annotations and voices stay on the source. Genius keeps its existing comparison and edit path.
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
- Discovery reuses lexical facts and pair scores by complete body text, plus the boolean answer
  for unchanged same-kind groups. Cache limits never skip candidate pairs or retain diagnostic
  ranges. A pair with no common lexical word can be rejected before alignment; a shared word
  still requires the ordinary ambiguity-aware aligner. Caller token ceilings apply on cache hits.
- Stored correspondence is editing intent, never a fresh diff after typing. Membership changes
  use `extendPassages`: retain established connections, split at their boundaries, add compatible
  recipients, and preserve old local wording. Equal text does not silently reconnect exclusions.
- `passageTargets` owns automatic destinations for the mirror, header scope, and performer edits.
  A replacement reaches a peer only when its **entire** range maps contiguously and exactly there,
  including every intervening boundary. It may cross different passage subsets if that peer
  participates throughout. Never split arbitrary replacement text or widen it over a variation.
- An insertion first belongs to a unique stored empty passage, then an interior passage, then the
  adjacent word's passage (word before the caret first, otherwise word after it). At a remaining
  non-word boundary, prefer the passage starting there, then the one ending there. This lets a
  letter appended to `badekar` remain linked despite a local comma. The scope label reports this
  insertion policy; Backspace and Delete can have different destinations at the same caret.
- A deleted shared passage retains its paired empty positions. Coalescing must not absorb that
  insertion owner into its adjacent nonempty passages, including across membership subsets.
  Explicit local insertion points take precedence and also prevent coalescing across them; a
  selection spanning one stays local. Identical collapsed connections have one stored owner.
  Mapping splits only touched relationships; peers left unchanged remain connected to each other.
- Mirroring is a `transactionFilter` with `sequential: true`: all destinations are planned from
  one pre-edit snapshot and applied atomically with link changes. Reject overlapping destination
  edits. Multiple edits in one linked source can mirror; edits spanning sections or headers do
  not acquire a guessed source. Undo/redo replay the complete transaction without remirroring.
- IME preedit does not update peers or rederive scope. On commit, `narrowEdit` derives the minimal
  **net** correction from the saved precomposition document; that operation mirrors through the
  same passage planner. The committed correction and exact passage state form one undo event,
  even after a long character-selection pause. Cancelled composition restores its saved intent.
- A terminal bare line break stays local to leave room for a new section. If subsequent lyrics
  prove the same section grew, only the extension mirrors; a new header does not. A medial
  blank line retains the linked tail so filling the gap mirrors once, without duplicating that
  tail. Section-only mode and independently worded endings keep their extensions local.
- Every edit must report its honest range. `narrowEdit` in `performers/transform.ts` prevents a
  performer wrapper from claiming to replace a whole line. An ad-lib present in one copy stays
  there; assignment on shared words uses the same exact destinations and updates linked legends
  through the established performer transaction. `expandLinkedPerformerEdit` carries a peer only
  whole: its legend matched the source's before the edit, every body edit lands in it, and the new
  legend gives its unshared words the singer they had (or, if unnamed, one who sings the rest of
  the source). Any other peer is left exactly as it was, and `linkedPerformerAnnotation` keeps the
  ordinary mirror from carrying the body half there alone. An edit that leaves the source header
  unchanged (an unknown voice) never rewrites a peer's legend. Pin: `linked-legend.svelte.test.ts`.
- `Edit this section only` (`Mod-Shift-L`) remains a section-scoped toggle. It detaches only that
  occurrence's touched range; the other copies stay connected. Moving the caret does not disable
  the mode. Turning it off resumes untouched shared passages and preserves its local exclusions.
  With audio attached, `Escape` controls playback and leaves the mode active; without audio,
  it can turn the mode off. The mode control and `Mod-Shift-L` remain explicit ways to exit.
  The chord answers with a selection as well as a caret: `create-editor.ts` drops search's own
  `Mod-Shift-l` (select every match), which used to take it whenever text was selected.
  The persistent panel renders a switch; the header retains its danger rail, wash, and explicit
  `Editing this section only` label. `makeDifferent` likewise records a source-only exclusion.
- Only the active linked section shows ordinary caret/selection scope beside its header:
  `Also edits …` or `Only this section`. If directional deletion differs from insertion, use
  `Typing also edits …` / `Typing only in this section` and disclose Backspace/Delete scopes in
  the accessible name. A mixed selection reports the actual complete-operation
  recipients; if none, its accessible description explains the independent wording. Section-only mode takes precedence.
- The scope label is out of flow beside the fixed-size marker and bounded by the available line
  width. Long labels ellipsize visually but remain complete in the accessible name. Button
  hints state only their action, without repeating the adjacent scope. Scope changes briefly highlight without changing text geometry, respect reduced motion,
  and do not restart the highlight for an unchanged label. Selection-driven scope changes are
  announced; typing does not announce every character. Provisional IME retains settled scope.
- The persistent Linking panel follows explicit navigation, never caret movement or hover. Its
  overview lists existing groups first and distinguishes `Set up link`, `Add sections`, and
  `Combine groups`. Existing members are summarized in discovery actions rather than repeated
  as unlinked sections. Explain once: matching passages stay in sync and variations stay local;
  internal diff counts are not an outstanding-work status.
- `Link matching lyrics again` appears only when compatible exact connections can be added.
  It previews only the affected lyrics and named sections, explaining that future edits will
  update those copies even where the user previously edited them separately. `Link these lyrics
  again` clears only covered exclusions and changes no wording. Do not list already-connected
  lyrics or draw an empty recovery surface. There is no arbitrary manual pairing of ambiguous
  repeated occurrences. Wording alternatives remain the explicit comparison flow.
- Comparisons preserve readable lyric context, real line breaks, named destinations, and clickable
  lyric gutters. `Review differences` is optional. Individual wording choices and choosing one
  whole version are exclusive; switching clears pending choices. A populated copy's absent phrase
  can win, but a wholly empty copy cannot erase populated peers. Empty-copy filling is separately
  disclosed. No nested comparison scrollbar or mandatory review to preserve variations.
- The picker offers same-semantic chorus/pre-/post-chorus sets plus sufficiently similar differently
  named sections, and always retains existing peers. `section.unlinked-repeat` remains a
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
  The link icon opens that section in Linking on click,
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
  Local lyric ranges are dotted `Decoration.mark`s, never content widgets.
