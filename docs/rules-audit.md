# Rules and sources audit, 18 December 2026: what is still open

The audit asked one question of every rule, guidance entry, language pack, and source record:
does it still say what its source says today? It read all 40 cited Genius annotations with their
edit histories, every annotation on the three guide pages, both cited forum threads, the regional
guide pages, Musixmatch, Apple, the dictionary sources, and the tooling, and it ran the linter on
invented probe lyrics.

Its findings were fixed in rule set `2026.12.18.0`, and the code, the tests, and `docs/rules.md`
now carry them. This file keeps what was not changed: one decision that belongs to the maintainer,
the findings left alone on purpose, and what the audit did not read.

To repeat the mechanical part, run `bun run sources:freshness`. It lists every registered
annotation edited since its `lastVerifiedAt`. `docs/guidelines.md` describes the Genius API it
reads.

## 1. Open decision: `Both` and `All` in a legend

`performer.collective-identifier` warns whenever a legend names `Both`, `All`, or a translation of
either, and its fix writes the names out. It was left unchanged. Two sources that both rank
`staff` on LyricLint's ladder now disagree about one shape.

| Date | Where | Who | What it says |
| --- | --- | --- | --- |
| 2020-09-28 | `G-SECTIONS`, annotation 9250687 on How to Add Songs | streetlights (staff) | Unison vocals are a group of written-out names |
| 2022-10-17 | `G-HEADER-COLLECTIVE`, forum thread 459032, post 6846356 | Gary (staff) | Names are always written out, never combined under `Both` or `All`. The Song Sections & Headers Guide "is a community guide that hasn't been approved by staff" |
| 2023-06-20 | Annotation [15057652](https://genius.com/15057652) on that community guide | Pessoa (editor) | Marks `[Chorus: Both]` incorrect, phased out on 2020-09-28 |
| 2024-05-15 | Same annotation | timoo (editor) | Removes the phase-out note |
| 2024-08-26 | Same annotation | snow (staff) | `Both` can be used when each artist also has a part of their own in the section |
| 2024-10-17 | Same annotation | Gary (staff) | Where two vocalists perform solo and in unison in one part, `Both` "may be used as the third artist identifier". `All` likewise for more than two. `With` is never used in headers |
| 2024-02-01 to 2025-09-25 | `G-SECTIONS` | Gary (staff), nine edits | Never adds `Both` or `All`. Unison is still the written-out group |

The community guide's annotation marks these shapes, shown with invented names:

| Shape | Annotation 15057652 | LyricLint |
| --- | --- | --- |
| `[Chorus: Avery, <i>Blair</i>, <b>Avery & Blair</b>]` | Correct | No finding |
| `[Chorus: Avery, <i>Blair</i>, <b>Both</b>]` | Correct | Warning, offers `Avery & Blair` |
| `[Chorus: Avery, <i>Blair</i>, <b>Casey</b>, <i><b>All</b></i>]` | Correct | Warning, offers the names |
| `[Chorus: Both]`, `[Chorus: Avery, <i>Both</i>]` | Incorrect | Warning |
| `[Chorus: Avery, <i>with Blair</i>]` | Incorrect | No finding |

What is certain: the written-out group is correct under every source, and a collective that
stands alone is wrong under every source. What is not settled is the third and fourth rows. The
staff-approved page has never adopted them, and the staff member who wrote the 2022 ruling also
wrote the 2024 permission into a guide he had called unapproved. An earlier draft of this report
said staff reversed the ruling. That was too strong.

No newer forum post was found. Genius has no forum search, so the check was the Genius Help
group's thread list back to the start of 2025.

If the rule is narrowed, the change is: register annotation 15057652, stay quiet (or drop to a
suggestion) where the legend also gives every member a slot of their own, keep the Warning for
the shapes every source rejects, and reword `guidance.section-headers.unison-grouping`, whose
note says a group is always its members written out. `with` inside a legend slot is a separate
candidate check from the same annotation.

## 2. Left alone on purpose

| Finding | Why it was not changed |
| --- | --- |
| `contraction.apostrophe` misses `ballin` and `em`, two of the six examples in `G-CONTRACTIONS` | `em` is a Portuguese and Latin word and would flag real lyrics. `ballin` belongs to Harper's elision handling. The catalog note already says an elision outside the tables is the transcriber's |
| `numbers.spell-out` suggests `nine` in `Her flight lands at 9` | Whether a bare digit is a time cannot be read from the text |
| Times: `six o'clock`, `five thirty`, `8 AM` are struck in `G-NUMBERS` and pass | A new rule, and `guidance.numbers.times` already states the convention. Candidate to graduate |
| Double exclamation marks (`G-QE-MARKS`), plural apostrophes (`G-PLURALS`), a censor mask of other than four asterisks (`G-CENSORED`) | Candidate rules. Each is a stated convention with a catalog entry and no check |
| `sound-effect.asterisks` still passes a braced word outside its list | `{roses}` is a reviewed `ambiguous` policy case, and a diagnostic cannot lower its own severity. The list gained the cited annotation's own words. A second rule at suggestion tier is the documented way to cover the rest |
| German `[Sample]`, `[Scratches]`, and slash forms such as `[Intro/Sample]` draw a manual-review card | They come from the Genius Deutschland header guide (annotations 11362441, 11362322), which is not registered. Registering it is a pack review |
| Portuguese `Estrofe` is accepted | `G-LANG-PT` lists it. The Genius Brasil header guide (annotation 40923683, editor, 2026-08-03) retires it for `Verso`. Two Genius pages disagree |
| Danish `Mellemspil` maps to Interlude | `G-LANG-DA` lists it so. The Genius Danmark structure guide calls it an instrumental break |
| `collectiveWords` has no Portuguese list, so `Ambos` and `Todos` pass in Portuguese | Tied to the decision in section 1. Genius Brasil annotation 41887558 allows both as extra identifiers |
| `[Silence]` draws a manual-review card | Unbadged page text added to the Sections guide in November 2026: community tier, and one month old |
| Musical character headers such as `[ELPHABA, spoken]` draw manual-review cards | The musicals guide is unregistered, and the cards are the manual-review tier doing its job |
| Norwegian slang contractions (`Ha'kke`, `Kan'ke`, `E'kke`), Genius Norge annotation 30564303 | A new lookup table from an unregistered regional guide |
| Japanese spacing and punctuation width, Genius Japan annotations 31333464, 31333501, 41333161 | New rules from an unregistered regional guide |
| `[2:04 ?]`, struck in the Transcription Techniques guide (annotation 37825298) | A new check from an unregistered guide |
| Six Genius sources still carry a `contentHash` nobody can recompute | Nothing in the repository says how they were computed. The version history replaced them as the change detector. `G-AS-SPOKEN` lost its hash when the annotation changed |
| Musixmatch `contentHash` values and `docs/platform-guidelines-sources.json` | They identify the 2026-09-16 retrievals, which is what that manifest records. `MXM-FR-I` and `MXM-BULK` were re-read and their `lastVerifiedAt` moved |
| Harper stays at 2.7.0 | 3.2.0 adds `Gonna`, `Gotta`, `Wanna`, and `WillGonna`, on by default. They cannot be disabled ahead of the upgrade, because `harper.test.ts` pins every disabled name against the shipped engine. The note above `disabledHarperLints` carries the list |

## 3. The Nordic guide pages lag the guillemet convention

`quotes.typewriter` offers `«` and `»` in Norwegian, Danish, Swedish, Icelandic, and Faroese. The
maintainer confirmed on 2026-12-18 that this is the current Nordic convention and that the Genius
guidance has not been changed yet. The rule stands, and the catalog entry now says the pages are
behind.

| Language | Guide page today |
| --- | --- |
| Norwegian | [Genius Norge, how to add songs](https://genius.com/Genius-norge-hvordan-man-legger-til-sanger-pa-genius-annotated), annotation [30572136](https://genius.com/30572136) (editor, 2024-01-11): guillemets are the Norwegian standard, but Genius uses typewriter quotation marks |
| Danish | [Genius Danmark, add songs](https://genius.com/Genius-danmark-tilfj-sange-pa-genius-annotated), annotation [17780557](https://genius.com/17780557) (accepted by an editor, 2019): typewriter apostrophes and quotation marks |
| Swedish | The one quotation annotation is still pending and names no glyph |

In a sample of 61 Norwegian-tagged songs, 24 quote something in a lyric line: 22 contain straight
double quotes and 5 contain guillemets. The rule will fire on most existing Norwegian pages that
quote anything until they are brought over. When a Nordic guide page is updated, register it and
raise `guidance.punctuation.nordic-guillemets` above the `lyriclint` tier.

German is the opposite case and is fixed: its guide asks for `„…“`, none of 30 sampled German
pages carries a straight double quote, and the rule now has a German branch citing `G-DE-QUOTES`.

## 4. Spelling pairs a cited page backs only by inference

Seventeen of the eighteen dictionary and academy pages still load and carry their claim, and
`L-FR-LEXICAL` now points at the page's new address. No cited authority contradicts a correct form
LyricLint proposes. These wrong forms are not literally on the page cited for them:

- Norwegian `interresant`: the Språkrådet page lists search pairs without marking which is wrong.
- Spanish `a el` and `de el`: the RAE PDF states the proper-name exception, not the base rule.
- French `comme sa`, `sa va`, and the six double-consonant errors: the pages give correct forms
  only.
- Arabic `هاذه` is absent, and two wrong forms differ from the page's by a hamza.
- Japanese `こんにちわ` and `こんばんわ` are absent as wrong forms.
- Korean `됬` is absent; the cited Q&A discusses `돼` and `되`.

## 5. Staff announcements that touch transcription

- 2026-11-05, Reece (staff), [thread 524418](https://genius.com/discussions/524418-Regarding-the-geniusbot-lyrics-edits):
  Genius runs a lyric formatter on every submitted transcription and again before display. The one
  example given is capitalizing a lowercase first letter. The rule list is not published, so some
  of what LyricLint flags is normalized by the site on save, and which rules is unknown.
- 2026-09-09, JSON_ML (staff), [thread 522582](https://genius.com/discussions/522582-Coming-Soon-Artist-Distributor-Lyrics-Scribe-Claim-Improvements):
  distributor-supplied lyrics will arrive as proposed edits from a bot, and starting a
  transcription will lock the page to that person for 20 minutes. Process, not text conventions.
- In [thread 518733](https://genius.com/discussions/518733-Humming) (May 2026) moderators disagree
  on whether a hummed or laughed passage takes asterisks or a bracketed header. LyricLint's reading
  of `G-SFX` stands.

## 6. Not read

The Spanish, French, Italian, Swedish, and Arabic translations of How to Add Songs, and the
Spanish, Japanese, and Arabic header guides, were located and not read beyond the passages named
above. The forum sweep is complete for the Genius Help group only. The Italian, Portuguese, and
Swedish Musixmatch Insights articles exist and are unregistered; those languages are outside
`coverage.ts`.
