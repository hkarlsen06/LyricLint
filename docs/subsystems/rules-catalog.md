# The rules catalog: tiers, shared predicates, Harper, and how a rule ships

Touches: `src/lib/build/harper-wasm.ts`, `src/lib/rules/catalog/`, `src/lib/rules/engine.ts`, `src/lib/rules/results.ts`, `src/lib/rules/harper.ts`, `src/lib/rules/registry.ts`,
`src/lib/rules/musixmatch.ts`, `src/lib/profiles/`,
`src/lib/rules/lookup-tables.ts`, `src/lib/rules/data/spelling.ts`, `src/lib/rules/data/rule-set.ts`, `src/lib/ui/state/wiring.ts`,
`src/lib/rules/catalog/policy-cases.ts`, `src/lib/languages/registry.ts`, `src/lib/languages/detect.ts`, `src/lib/languages/statistical-detector.ts`, `services/rules-assistant/`

## The rules

- Repeat-header detection is shared with retained-detail Review. Multiplication signs in
  `Chorus ×2` and `Chorus 2×` are punctuation, so their recognition does not require a word
  boundary beside the sign. The source version and copy count remain explicit user decisions.

- `RuleContext.profile` selects the platform-policy registry; omitted means Genius for existing
  callers. Musixmatch policy findings have `mxm.*` identifiers and their own sources. Shared
  transcription checks run beside those policies with their original IDs and citations.
  `getRule` resolves both registries, while `enabledRules` and the existing Genius manifest
  keep their original scope.
  A profile switch does not apply diagnostic fixes. Musixmatch fixes are explicit previews,
  bound to the current revision; semantic/audio uncertainties and contradictory sources never
  produce automatic rewrites. `musixmatch.test.ts` pins repeated profile selection without
  mutating the parsed input and checks every researched clause against the coverage inventory.
- Explicit `RuleContext.languageRanges` scope both Genius and Musixmatch checks inside multilingual lyrics.
  A finding belongs to the language at its start; findings or fixes crossing a language boundary
  require review and carry no replacement. Ranges are validated before evaluation by `rules/language-ownership.ts`, shared with Harper.
  Raw locale ownership protects boundaries; bounded policy passes retain Genius en-US/en-GB
  distinctions and existing Nordic quote policies rather than running once per arbitrary locale.
  Projection scopes include only visible source segments. Hidden retained language ownership
  remains in the model without becoming an empty checking range. A transformed wording with
  mixed source languages is undetermined for checking, rather than borrowing one language for
  its indivisible visible unit. The checking boundary keeps its strict range validation.
  Quote-policy languages retain their own tag without acquiring another language's spelling rules.
  Language-independent checks run
  once. Language-dependent findings belong to their starting owner, with cross-owner edits
  withheld. Whole-document language mismatch detection treats explicit multilingual text as
  inconclusive; section checks still see the complete document for structural context.
  Harper receives `projectionPolicyContext` ranges, masks non-English passages and split tokens,
  and separates their grammar context with projection-only paragraph boundaries. Removing a
  foreign phrase must not create a new English clause from its neighbors. English spelling on
  either side and grammar in unaffected passages remain checked.
  It rejects findings or edits spanning different owners. The installed Harper API returns
  UTF-16 spans (its internal Rust span is scalar-based); projection mapping indexes the public
  UTF-16 span, including after emoji. English grammar checking is available in both lyric
  formats. Its dictionary follows the active profile; Genius-specific spellings are not
  imported for Musixmatch. Dictionary replacement and linting share one serialized engine
  turn, so an overlapping old-profile request cannot contaminate the new profile's dictionary.
  Literal Musixmatch brackets and tags are not masked as Genius
  syntax. Its decade tokens also remain in the grammar input; a spelling guess at a letter
  fragment attached to digits cannot replace the complete alphanumeric token. This boundary
  refusal does not classify or convert numbers. Unreviewed languages
  supply no lexical-standardization evidence; the Cuz meaning gate specifically requires English.
  `profiles/decisions.ts` separately evaluates user-confirmed ordinary quantities and instrumental
  intervals: exact integer values, pronunciation/role facts, current recording identity and
  interval placement are required. Unsupported numeric morphology and contradictory Japanese
  spacing remain explicit refusals; no number or recording fact is inferred on switching.
- `RuleContext.confirmedFacts` contains only currently eligible model decisions mapped into the
  exact active projection by `profiles/confirmed-facts.ts`. The live checker and panel planners
  share `projectionPolicyContext`; mismatched/recovery snapshots supply no facts. A matching
  quantity or generated instrumental marker settles only its semantic review question. Repeated
  numbers, unconfirmed literal markers and unrelated spelling/layout findings remain checked.
  Changed ownership, quantity text, language or recording context requires confirmation again;
  diagnostic ignores never supply facts. `confirmed-facts.test.ts` and the real-editor
  `WorkspaceRules.svelte.test.ts` cover scoping, invalidation and text-identical undo.
- English quantity diagnostics and quantity commits share lexical phrase boundaries in
  `profiles/quantity-ranges.ts`. Recognized tens, hundreds and thousands stay together across
  spaces or hyphens, within a lyric line and the selection's language ownership. A component
  or word fragment cannot be confirmed as the whole quantity. This recognizes a range only;
  value, role, pronunciation and exact wording still require supplied facts. Markup is not
  absorbed into a phrase. Unknown forms are never parsed into a value; existing explicitly
  supplied custom wording and the manual-edit route remain available.
  Recognition splits at every explicit raw language boundary, including tags from the same
  policy family. It keeps the original physical word edges so a language assignment inside
  a word cannot manufacture a quantity. The diagnostic and commit guard share these scopes.
- Protected recovery snapshots keep exact visible text without running native or grammar
  checking. Metadata-driven checking effects leave that state alone rather than republishing
  it while waiting for a normal checking result.
- General transcription checks run in both profiles through `sharedTranscriptionRules`:
  whitespace hygiene, balanced and spaced parentheses, English contractions, first-person I
  and common English spelling. They retain their existing IDs, sources, language boundaries
  and fix tiers. They are separate from the Musixmatch policy registry and do not acquire
  official platform provenance. Profile-specific punctuation, number, header and slang rules
  remain separate. `shared-checking.test.ts` and real Harper sample checks pin the distinction.
- Musixmatch sources retain `platformStanding` independently of Genius's author-role ladder.
  Official platform sources are official for that platform; a linked community supplement does
  not acquire that standing. `profiles/coverage.ts` records every researched clause, its language
  scope, checks and remaining limits. No rule claims that passing text checks certifies listening,
  authorship, native submission, translation quality or unresolved Arabic/Korean policy evidence.
- Musixmatch check registration adds the definition in `musixmatch.ts`, its clause mapping in
  `profiles/coverage.ts`, an invented trigger/accepted/ambiguous case in
  `profiles/policy-cases.ts`, focused behavior tests, and a new pinned profile policy version when
  reviewed policy or representation semantics change. A corrective diagnostic-range change
  increments the rule version without silently changing the stored policy identity: existing
  conversion envelopes reject unavailable pinned versions. A new identity keeps the previous one
  in the readable list (`profiles/versions.ts`), or every saved rich draft becomes a text
  recovery on the next load. Publishing a Genius rule set never changes the Genius identity. `profiles/reference.test.ts` derives and verifies each public check page;
  the sitemap includes both registries. The four-registration Genius process below remains for
  the existing Genius catalog.

- Every rule declares `settlesOn` (`character` | `caret` | `line` | `document`; default
  `line`): the axis is how far right a change can still reach, not time. A diagnostic may
  override its rule's tier. One gate, in `filterForEditorState`, never a second deferral
  mechanism. `typing-churn.test.ts` types a verse a character at a time and asserts the
  doomed-episode list is empty; a rule at the wrong tier fails there.
- The `document` tier settles on a 1500ms pause and trusts `EditorSnapshot.atomic` (the
  editor's own annotation) over any guess; `isTypingChange` judges only undispatched changes,
  by changed span. A selection defers nothing; mirrored-line deferral clamps to the peer's
  own line range.
- `profiles/censorship.ts` owns whole masked-word candidates shared by both format checks and
  explicit censor decisions. Candidates spanning multiple star runs remain one decision; a partial
  range cannot leave a residual mask behind.
  It also owns audible-prefix content validation shared by decisions and saved details.
  Refusals distinguish excessive length, spaces or line breaks, and stars or markup.
- `repeat.placeholder` owns `hasRepeatHeaderInstruction`, shared by visible Genius findings and retained Musixmatch metadata. A section type cannot settle a repeat instruction. Instrumental bounds beyond a finite recording name its actual duration separately from malformed boundaries; all listening, precision and interior-placement guards remain.
- Where two rules can fire on one line, one owns the predicate and the other imports it:
  `isProseHeaderLine` (header-prose ← header-missing, numbers.spell-out),
  `isImmediateRepeat`, `recognizedUnknownMarker`, `headerNameIsEmpty`, and
  `unaccountedStyledSlots` (owned by `performers/legend-cleanup.ts`; consumed by
  `performer.inline-mismatch` and the picker's unknown-voice offers). A rule re-deriving
  another rule's question presents as the panel arguing with itself. Cross-rule interactions
  are pinned in `catalog-policy.test.ts`.
- `section.unlinked-repeat` is filtered against live link state, but only retires when one stored
  group covers its primary and every related occurrence. A partial group keeps the guided action
  on a newly pasted copy; two separate groups are still separate corrections.
- The two unnamed-voice findings split by legend presence and are both `suggestion`:
  `performer.header-required` owns the section with styled text and **no** legend (one
  header-anchored finding, roster-gated), `performer.inline-mismatch` owns the section
  **with** a legend missing a styled slot (one finding per unaccounted slot, anchored on the
  slot's first span). Formatting-first transcription is a workflow, not a defect. See *A
  styled voice nobody can name yet is work remaining, not a mistake* below.
- A finding whose claim outlives the words it flags declares `identityText`, and per-occurrence
  ignores key on that in place of the flagged text. `performer.inline-mismatch` flags a styled
  span but claims a voice, so its identity is the voice's name (`unknownVoiceName`); keyed on
  the lyrics, the acceptance died on the first edit inside the tags.
  `docs/subsystems/diagnostics.md` carries the keying and the picker-side acceptance.
- An `ambiguous` policy case is a reviewed decision, not a hole: the answer to a gap beside
  one is a second rule at the right tier (`suggestion` + `preview`), never a wider regex.
  The assistant corpus carries that case as `ambiguousExample`, alongside the flagged and
  accepted examples. Keep diagnostic explanations and guidance notes within the same boundary:
  `performer.parenthetical-boundary` checks a wrapper containing one parenthetical, never a
  parenthetical inside a longer styled passage, including one spanning lines.
- Genius annotation wrappers and IDs belong to the link. Use `annotationAt` on the parsed
  spans, including multi-line fragments. The number and parenthesis checks skip the ID,
  and sound-effect checks skip the link brackets and any header with a legend. The sung
  words remain checkable. A marker or prose-header fix cannot put nested brackets inside
  the fragment. An unknown marker spanning performer tags is never rewritten as plain text.
- A correct `[?]` draws no Genius finding. The `unknown.*` rules only correct other spellings of
  the marker; `unknown.unresolved`, which asked the reader to listen again, was retired on
  2026-12-21 as noise.
- Adding a rule is four registrations and two counts: `registry.ts`,
  `currentRuleSet.ruleIds` in `data/rule-set.ts` (never `previousRuleSet`), a full
  `RulePolicyCase`, the row in `docs/rules.md`, the total in `engine.test.ts`, **and** the
  sitemap total in `e2e/lyriclint.spec.ts`. The full `bun run test` and `bun run test:e2e`
  include that assertion; if neither has covered this change, run the focused
  `bunx playwright test -g "sitemap"` check. Then `bun run assistant:corpus` and bump
  `currentRuleSet.version`. A table-shaped rule also registers in `ruleLookupTables()`.
- Adding a reviewed language pack takes these edits, grouped by what fails when one is missed.
  The header rules, `registry.test.ts`, the corpus builder, and the `/docs/sections/` table read
  the pack list and need none.
  - **`bun run test:unit`** (all in the `server` project): the pack file in `src/lib/languages/`;
    its import and entry in `reviewedLanguagePacks` (`languages/registry.ts`), appended, since
    pack order is behavior (`section.header-language` names the first other pack that claims a
    term); its `G-LANG-*` annotation in `data/sources.ts`; in `data/sources.test.ts` its id in
    `reviewedIds`, the registry total, a `retrievedOn` case (and `verifiedOn` when that differs)
    unless it was reviewed on 2026-07-24, and its tier set unless it is community; the id in
    `currentRuleSet.sourceIds` (`data/rule-set.ts`, which stays literal because it records what a
    version shipped and the site layout imports it); the tag's `policy` in `inventory.ts`, equal
    to the pack's; its source row in `docs/rules.md`; a `languageNotes` entry in
    `src/lib/docs/content/sections.svelte` unless the policy is `localized`, because the table's
    generic row lists Verse, Chorus, and Bridge terms; and `bun run assistant:corpus`.
  - **`bun run assistant:test`**: a `category: "language"` case for the tag in
    `services/rules-assistant/eval/eval-set.json`.
  - **Nothing**: bumping `currentRuleSet.version` and `publishedAt`, which a pack needs because it
    changes findings. The Worker keys each corpus by version and hash, so an unbumped release
    still deploys.
- A term two packs claim for different parts reads as the selected pack's part, and as the first
  claiming pack's part under every other language: `Bro` is a Pre-Chorus in Danish, a Bridge in
  Norwegian, and the Norwegian Bridge everywhere else. `section-header-language.test.ts` pins it.
- `RulePolicyCase.title` names the failure, not the convention, and is the one written string
  in the reference; `variant` collapses per-language families in the index only.
  `reference.test.ts` pins title constraints.
- The way to quiet Harper is a reviewed rule claiming the token (`mergeHarperDiagnostics`
  drops covered findings), never teaching `dictionaryWords` a word the catalog thinks is
  wrong. `harper.test.ts` drives the real rule, and the real WASM above 200 characters
  (the readability-dedup ordering must not regress behind a mock).
- A `message`, an `explanation` and a fix label are written for somebody using LyricLint for the
  first time: what is wrong, then what to do. No words for how the check works (`preview`,
  `mechanical`, `reviewed`, `pack`, `slot`, `legend`, `markup`), and italic or bold by name.
  `harper.ts` words Harper's findings itself (`messageFor`) wherever Harper offers a replacement.
- Harper runs only the lints in `lyricHarperLints` (`harper-lints.ts`); the rest are off,
  including any an upgrade adds. A lint is listed when it finds a mistake a typist makes and
  a listener cannot hear: a slip of the keys or a sound-alike. Lints about the singer's
  words, grammar or dialect, or about style, stay off. `I has` is the one disagreement kept.
- An unknown word is reported only when `isTypingSlip` says a known word is one slip away.
  Slang and names are never listed: a capital inside a phrase marks a name, and a respelling
  that changes the sound is not a slip. Judge a change here on songs it was not tuned on.
- The provider also drops marked g-drops (`runnin'`), words cut off by a dash (`f-`), pieces
  of a hyphenated or apostrophe-led word, repeats other than function words, and any finding
  that crosses a line break. Unmarked g-drops get a synthesized elision-mark fix only when
  Harper's own suggestions endorse the `-ing` form (`elisionMarkFixes`).
- The shipped Harper wasm: a production build replaces Harper's 4 MB thesaurus with zeros
  (`src/lib/build/harper-wasm.ts`), which halves the download. Only `BoringWords` reads it, and that
  rule crashes the engine on the shipped file, so it must stay off. Only `harper.ts` may import
  the package or configure its lints (`harper-wasm.test.ts`). The dev server and the tests run the
  published file, which gives the same findings.
- A Harper upgrade fails the build until the new file is reviewed. Check in Harper's source at the new
  tag that `boring_words.rs` is still the only user of `thesaurus_helper.rs`, and that the wasm's one zstd
  frame unpacks to `harper-thesaurus/thesaurus.txt`. Then update the version, sizes and hashes in
  `harper-wasm.ts`, and compare findings between the published and built files. Two published
  engines can disagree too: Harper's chunk cache uses a random hash seed. Compare them as a control.
- Workspace calls the provider's optional `prepare` when it schedules a lint, so the engine loads during
  the 250 ms debounce. It loads only where that lint would, and reports nothing: the lint awaits the same
  attempt and owns its failure or cancellation. `harper-owner.svelte.test.ts` pins this.
- Pending Harper engine imports belong to the provider's lifetime. Disposal cancels
  construction, and `beforeunload` cancels that initialization attempt before WebKit
  stops allowing the old document to create workers or fetch WASM. `pagehide` is too
  late for this boundary. Cancellation creates no worker and does not turn grammar
  off: Workspace owns the navigation attempt before its outer provider-module import,
  passes that lifetime through engine initialization, and never records a canceled answer
  as clean coverage. Pointer or keyboard input in the surviving page resumes checking
  unchanged text; timers and import completions alone never resume a departing page.
  A canceled initialization has its own error type, distinct from live engine failure.
  A ready cached engine survives a canceled navigation. The factory awaits main-thread binary setup before constructing WorkerLinter,
  whose Serializer otherwise starts setup without an owner for its rejection. Existing
  live-document engine failures still reach the workbench's unavailable feedback.
- Shorthand expansion (`spelling.texting-shorthand`) is gated on one question (does anybody
  sing the letters?), never a `safe` fix, never mirrors the token's case beyond a leading
  capital, and leaves neighbouring sets to the rules that own them.

- Spelling memoization retains only line-local candidates keyed by the complete text and language,
  rather than complete diagnostics. Ranges, revisions and performer state are never cached
  at the diagnostic level. Cache size and retained text lengths are bounded, and returned
  candidates cannot mutate stored results. `data/spelling.test.ts` pins context, language, casing,
  UTF-16 offsets, caller mutation, eviction and oversized lines.
- Language recognition reuses complete-line preprocessing and scores for unchanged normalized
  lyric text only. It still analyzes the full current lyrics synchronously, applies current
  selected-language thresholds, and constructs fresh document ranges. Cache bounds are retention
  limits, never sampling or detection limits. Native benchmarks initialize the statistical detector.
- Danish and Norwegian profiles score within a few points of each other, so a narrow lead between
  them goes to the rival when the text carries at least two of the rival's spellings and more of
  them than of the leader's (`closeRivals` in `detect.ts`). The Danish list leaves out `mig`,
  `dig`, and `aldrig`, which Norwegian lyrics in older or dialect spelling use too. Only that pair
  is modeled; Swedish separates on its own. `detect.test.ts` pins a Danish lyric worded close to
  Norwegian, the same lyric in Norwegian, a Norwegian one that spells `mig` and `dig`, and a
  Swedish one.

- Norwegian `section.localized-header-preference` checks the whole document: use `Chorus`
  with `Pre-Chorus` or `Post-Chorus` sections, and `Refreng` without them. The eight
  reviewed Norwegian affix variants count toward that choice before being fixed to the
  untranslated names. `hasChorusAffixes` and `localizedHeaderPreference` own the shared
  decision for the language and custom-header checks, avoiding duplicate findings.
  Chorus-family findings cite the community source; the `Bridge` to `Bro` preference
  retains its vocabulary sources. This rule settles on the document.
  LyricLint also recognizes `Omkved` under the conditional chorus preference,
  `Avslutning` as `Outro`, `Åpning` as `Intro`, and `Interlude` as `Mellomspill`.
  These curated aliases share the preference predicate, so the language and custom-header
  rules do not produce duplicate findings. Other reviewed languages retain their catalog's
  accepted alternatives and previewed cross-language corrections.

- Native text checks use the original line directly when it contains no markup. Markup masking
  replaces tags with equal-length spaces without retaining a text-keyed result cache. Match and
  fix offsets remain UTF-16 offsets, and unsupported markup still suppresses the same checks.
- `correct-lyrics.test.ts` runs both registries over invented lyrics that follow the guidelines,
  in every reviewed language, and expects no finding. When a correct line is flagged, add its
  pattern there as a made-up line and narrow the rule.
- A `safe` spelling fix is applied in bulk, so its match has to be certain in the selected
  language. Before adding a form to `data/spelling.ts`, check that it is not a word in any reviewed
  pack's language: German, Spanish and Swedish `ey`, Portuguese `ei` and `clichê`, and Swedish
  `imma` were all rewritten once. `cause` needs a subject after it, because it is also a noun and
  a verb. Its fix is safe only where it opens a phrase or follows a word that rules both out
  (`rulesOutNounAndVerb`). A phrase that opens with the verb (`cause you tears`) asks too. After any other word it asks with a preview, and a described noun
  (`a righteous cause`) draws nothing. The fuzzy pass skips plurals of a preferred form, and `fuzzyExceptions` holds the real
  words and names one edit away (`native`, `Trina`).
- `endsWithAbbreviation` and `capitalizedFollowers` are shared by the Genius and Musixmatch
  checks, and `isInsideStarWrappedPhrase` by both censor checks and the censor decision: the words
  at the ends of `*cash register*` each carry one star and are not masks.
- Musixmatch review questions stay off the forms its main page prints as correct: direct speech
  written `She said, "Do it"`, exact times, phone numbers, and capitals that open a line or repeat
  a name. Quantities and closing ellipses still ask, because their meaning cannot be read.
- Question punctuation belongs to the lead vocal, before trailing parenthesized backing
  vocals. A closing quotation mark, performer tag or Genius link can follow the punctuation.
  A preview can replace a final period while preserving ellipses and dotted initials.
  Line-ending checks recognize guillemets and closers separated by performer tags.
- The Nordic quote rule tracks open double quotes on each lyric line, including guillemets
  already in the text. Straight double quotes preview a guillemet based on the open pairs
  and adjacent characters. A curly opener that appears to close an existing guillemet also
  requires a preview. Applying a low-opener fix on its own can produce this mixed pair.
- German has its own quote branch, because `“` closes a German quotation and opens every other
  one. `„` and `“` pass, every other double quote previews or safely becomes the German pair, and
  a closing mark with nothing open on its line is left alone: it ends a quotation that began on a
  line above. Its findings cite `G-DE-QUOTES`; the single marks still cite `G-TYPEWRITER`.
- A header the guides build from a term and something else is not a pack term: a Part with its
  Roman numeral, an instrument before `Solo`, the `Yodeling` and `Scatting` stand-ins, and French
  `Couplet unique`. `section-header-forms.ts` owns those forms, and the header rules ask it. A
  pack lists what the section picker offers and the language rule translates, so adding one of
  these to a pack would offer `Couplet unique 2`.
- An English header whose part the selected pack has no term for is not a language conflict.
  The localized catalogs translate the English one, and German keeps `[Skit]` and `[Solo]`. A
  third language's header with no counterpart still warns, with no replacement to offer.
- Statistical language scoring uses the dependency's complete profiles and sample parser with
  flat numeric model ranks. Its ordered scores match `languagedetect`, including Unicode
  candidate narrowing and valid rank-zero profiles. The model table initializes lazily.
