# The transcription guide: conventions and linter checks in one reference

Touches: `src/lib/reference/`, `src/lib/rules/reference.ts`, `src/lib/rules/names.ts`,
`src/lib/rules/reference-search.ts`, `src/lib/rules/reference-guide.ts`,
`src/lib/ui/site/SectionSplit.svelte`, `src/lib/ui/site/GuideWelcome.svelte`,
`src/lib/ui/site/GuideArticle.svelte`, `src/lib/ui/site/GuidanceConvention.svelte`,
`src/lib/ui/site/ReferenceIndex.svelte`, `src/lib/ui/site/GuideQuestions.svelte`,
`src/lib/ui/site/GuideJumpList.svelte`,
`src/lib/ui/site/StandardizedSpellings.svelte`, `src/lib/ui/site/GlossaryTerm.svelte`,
`src/lib/ui/site/CodeProse.svelte`, `src/lib/guidance/glossary.ts`, `src/lib/guidance/essentials.ts`,
`src/lib/ui/site/reference-search.svelte.ts`, `src/lib/ui/site/reference-url.ts`,
`src/lib/ui/site/ReferenceSearchSync.svelte`,
`src/lib/ui/site/rule-search.svelte.ts`, `src/lib/ui/site/guidance-search.svelte.ts`,
`src/lib/guidance/guidance-search.ts`,
`src/routes/(site)/rules/`, `src/routes/(site)/guidelines/`, `static/_redirects`, `vite.config.ts`
Musixmatch additions: `src/lib/profiles/reference.server.ts`, `src/lib/profiles/reader.server.ts`,
`src/lib/profiles/policy-cases.ts`, `src/lib/ui/site/MusixmatchClause.svelte`,
`src/lib/ui/site/MusixmatchCheck.svelte`.

## The rules

- The profile navigation keeps Genius and Musixmatch guide corpora distinct while reusing the
  same finder and reader-facing topics. Its Genius and Musixmatch links sit above search in the
  sidebar. `/guidelines/musixmatch/` is the Musixmatch directory;
  its topic routes publish all researched clauses with language scope, provenance, partial-check
  limits and unresolved-source status. Each topic entry names its handling with a pill, states
  language names, folds citations, flags source conflicts inline, and discloses each related
  check with its flagged and accepted examples; the landing lists question entrances and topics
  with clause counts. `/guidelines/?profile=musixmatch` enters that directory.
  The Musixmatch directory is a directory page like `/guidelines/`: `SectionSplit` gives it the
  Musixmatch headline and lede and keeps the finder on phones. Musixmatch topics and `mxm-*`
  check pages are article routes whose return link leads to the Musixmatch directory. The
  Musixmatch sidebar draws no Genius entrances (Essentials, common questions, standardized
  spellings, the complete guide), and its topic rows describe themselves by their reader
  question rather than Genius examples.
  Check pages keep the common `/guidelines/checks/` path and derive their text from actual rule
  output and tested invented cases. `mxm.*` IDs make profile ownership explicit.
  A Musixmatch statement identical to its heading (with an optional final period) appears only
  as the heading; distinct explanations, source scope, examples and checking limits remain visible.
  Search follows the Genius rules: ranked Musixmatch clauses and checks appear in the finder,
  and typing never replaces the reader's article. Musixmatch topic snapshots restore open checks
  and the window position on Back.
- A source-review finding is not an assertion that its example lyric is wrong. Check pages label
  manual examples as requiring review and do not invent an accepted lyric for a missing-policy
  finding. The assistant opens with the selected guide's independent, versioned corpus; stored
  answers retain their original profile. `profiles/reference.test.ts`,
  `ReferenceIndex.svelte.test.ts` and `e2e/profile-guide.spec.ts` pin reachability, profile
  navigation, retained search selection, source conflicts and phone geometry.
- `/guidelines/` is the directory and search entrance. Topic routes show one complete topic,
  independent of the query. `/guidelines/essentials/` presents a curated set of practical starting points;
  `/guidelines/all/` explicitly opens the whole reference. Check details live at
  `/guidelines/checks/[rule]/`; legacy `/rules/` routes redirect. No rule engine or statistical
  language corpus is imported by the finder. The server derives its corpus.
  Genius topic routes use a universal load (`[topic]/+page.ts`) that only validates the slug.
  A server load there would make each topic click download the layout's corpus again, because
  static hosting returns it in the same data response. Check pages and Musixmatch routes keep
  server loads: they derive content from the rule engine and the Musixmatch corpus, which stay out
  of the client bundle.
  `e2e/guide-navigation.spec.ts` pins topic clicks that request no data.
- `SectionSplit` keeps one mounted finder and a normal document-scrolling reader. Desktop
  has a sticky, independently scrollable sidebar. Its search control keeps the same desktop
  position between the directory and articles. The directory headline keeps the pre-redesign
  welcome column's display cut (fluid, bold, tightly tracked) over a muted `.site-lede`.
  Common questions are compact destination tiles on the raised surface, each showing a muted
  subject icon, a question and its exact canonical example without nested sample boxes or
  attribution rows. The whole tile opens its sourced answer. Two columns become one when the available space
  is narrow; phones show the same tiles beside search. `GuideQuestions.svelte.test.ts` pins this. Phones use
  ordinary routes: the directory shows the finder and article routes show their reader, with an All topics or Back to results
  link carrying search state. No horizontal strip, reading spy, floating navigation, or sticky
  article titles remain. Root has a main landmark containing its heading and search; article
  routes own their main landmark. Skip links include search at the root. Inputs stay at least
  16px. `e2e/guide-navigation.spec.ts` pins keyboard access, return navigation and snapshots.
- The directory remains in catalog order while searching and reading. Practical questions lead
  to their complete answer. Ad-libs and sound effects name the content actually covered;
  backing-vocal searches lead to the reviewed voice-formatting entry. Essentials and the
  complete guide stay available. Opening a result preserves the desktop sidebar's scroll and
  open related checks. Current rows reserve their edge and padding before selection, so their
  geometry does not change. Current state has a visible edge and `aria-current`.
- Search is ranked. Exact titles and identifiers outweigh body text; specific multiword intent
  aliases outrank incidental words, and typo matches rank last. Question stopwords do not block
  natural queries. Rows show a title, topic and matching passage. Related matching checks group
  under a matching guideline in All scope, with native disclosures and direct check links.
  No results leaves the directory available. Typing only changes the finder and highlights,
  never the article's entries, order or reading position. Escape clears the query in place.
  Search and its JavaScript-only controls remain disabled until mounting connects their handlers
  and URL state, so hydration cannot overwrite a query typed before startup.
  `e2e/mobile-guide.spec.ts` delays the entry scripts and covers this boundary in WebKit.
  `ReferenceIndex.svelte.test.ts`, `reference/search.test.ts` and `e2e/guide-search.spec.ts` pin this.
- Query, scope, topic, browse mode and diagnostic filters belong to the URL. Typing replaces
  the current history entry; opening a result creates ordinary navigation. Reference links,
  including Essentials and the complete guide, carry state while preserving fragments.
  Direct links, reload and Back restore useful context. Prerendering does not read query
  parameters; `ReferenceSearchSync` restores browser state. `reference-url.test.ts` pins parsing.
- `GuidanceConvention` renders canonical statements, correct and incorrect example pairs, compact
  source attribution and visibly labelled qualifications. Essentials uses the same presenter and includes
  the canonical companion entries for readability limits, echo effects and brand punctuation.
  No summary may erase an applicable exception. `essentials.test.ts` and
  `GuidanceConvention.svelte.test.ts` pin canonical content and visible notes.
- Topic contents disclose below their trigger. Short topics and the complete guide start expanded.
  Same-page contents use the shared `GuideJumpList`: neutral, full-row targets with a downward
  cue beneath an explicit Jump to a section or Jump to a topic label. Topic pages, the complete
  guide and Essentials use the same treatment. Links retain native fragments and query state;
  source citations retain their distinct link styling. `e2e/guide-help.spec.ts` pins keyboard jumps.
  Topics have an h1, conventions h2 and check headings h3. The complete guide adds topic h2s,
  convention h3s and check h4s. Fragment headings, including Essentials companions, clear the
  site header. Examples retain their exact text and language. `GuideArticle.svelte.test.ts`
  and `e2e/guide-reading.spec.ts` pin bounded content, hierarchy, sources and geometry.
- Guide disclosures share `.site-disclosure` in `site.css`: full reading rows for contents and
  explanations, compact controls beside source facts and search results. Labels stay fixed;
  a turning chevron indicates the open state. Native details keep keyboard behavior and snapshots.
  Show and Topic filters are the shared `Select` (`src/lib/ui/primitives/select/`), superseding the native select pickers.
- Guidelines explain sourced conventions; checks explain exact linter triggers and fixes.
  Each convention's "What LyricLint checks" group is inset behind a quiet leading rule, including
  the standardized spellings. The inset narrows on phones and includes expanded check content.
  Linked checks disclose their own sources, accepted/flagged examples and explanation.
  Source links stay available without nested source disclosures. A check does not claim to
  verify every part of a convention. `topic-checks.server.ts` derives check wording from the
  same references as detail pages, keeps cross-topic links and unmatched checks discoverable,
  and invents no conventions. `topic-checks.test.ts` pins source and coverage derivation.
- Unfamiliar terms in guide prose have dotted-underlined definition buttons. `CodeProse` opts
  into the curated glossary and explains each term once per passage; quoted forms, lyric examples,
  navigation and source links remain literal. Definitions describe vocabulary, never add policy.
  The nonmodal definition keeps the passage still, stays within the viewport, and supports keyboard
  activation, Escape, its close control and `dismissOnOutside`. Explicit dismissal returns focus;
  outside presses and tabbing away keep the reader's new focus. `GlossaryTerm.svelte.test.ts` pins this.
- The homepage previews six reviewed standardized spellings with their canonical
  source in a closed disclosure and a state-preserving link to the complete list. The preview is a
  compact Use / Instead of table: one hairline under its column names, the preferred form in the
  body color and the replaced forms muted. Topic navigation is one hairline-separated run of
  medium-weight labels, each paired with short typographic examples from the guide, replacing
  question subtitles and repeated chevrons. `topics.test.ts` verifies each
  preview against its source. Topic names remain link names; previews are accessible descriptions.
  Selected and focused states remain visible. Desktop shows the spelling preview beside the finder;
  phones show it before the topic directory. `StandardizedSpellings.svelte.test.ts` pins the preview
  content and responsive placement.
- Topic snapshots preserve their contents disclosure and open checks by stable identity, then
  restore window position after disclosure heights settle. Root snapshots retain finder disclosures and scroll positions.
  Delayed restoration must not act after a different navigation. Browser Back remains native.
- `title` on `RulePolicyCase` names the failure, not the convention. `variant` collapses language
  families in the written check guide only; rules remain independently searchable and linked.
  `reference.test.ts` pins names and the guide's no-restating rule.
- Matches use shared `SearchHighlight`. Significant tokens omit question stopwords, offset-aware
  folds preserve text and lyric whitespace, and marks use the selection token for contrast.
  `RuleSearchHighlight.svelte.test.ts` and the exact-example e2e assertions pin this.
- Guidance and check links derive from `relatedRuleIds` / `guidanceForRule`. Diagnostic Read the
  guide actions use the lightweight native rule manifest and open real check pages in another
  tab to preserve the draft. Harper has no invented guide pages; its explanation stays on the
  directory. Existing source tiers and reviewed claims remain authoritative.
- Ask a question appears beside Filters only when the assistant is configured and context is
  available. Filters disclose below the search controls. They do not replace search or route
  navigation. Canonical metadata and the sitemap include the directory, topics, Essentials,
  the complete guide and check pages, never legacy `/rules/` routes. Known legacy convention
  fragments at the root or another topic replace-navigate to their canonical topic, retaining search.

The guidance catalog's content pipeline stays in `docs/guidelines.md` and is followed exactly.
