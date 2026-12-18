# Rules and sources audit, 18 December 2026

This audit asks one question of every rule, guidance entry, language pack, and source record:
does it still say what its source says today? It changed nothing but this report. Every rule
change it recommends still needs the human review of interpretation that `docs/rules.md` requires.

Baseline: `b497d8bc` on `main`, rule set `2026.11.11.0`, 60 Genius rules, 56 guidance entries,
12 reviewed language packs, 66 registered Genius and external sources, 22 Musixmatch sources. The
linter probes ran two commits earlier, at `60109e18`; the rule, guidance, language, and source
files differ between the two only in comments.

## Verdict

**Genius has changed almost nothing in the cited sources since they were last verified.** Of the
40 cited annotations, two were edited after their recorded verification date, both cosmetically.
The three guide pages carry one new header and three new languages between them.

**The rules are less current than the sources.** One rule enforces a staff ruling that staff
themselves reversed in 2024, before LyricLint's first review. A further set of rules disagrees
with sentences that were already in their own cited annotations at review time. Those were
confirmed by running the linter, not by reading the code.

**Genius's regional guides are a source LyricLint has never read.** The Norwegian, Danish, German,
Brazilian, and Japanese communities keep their own guide pages. None is registered. One
contradicts a shipped rule: the German guide asks for `„…“` where LyricLint's fix writes straight
quotes. The Norwegian and Danish guides still ask for straight quotes where LyricLint offers
guillemets. There the rule is right and the pages are behind: the maintainer confirmed on
2026-12-18 that guillemets are the current Nordic convention and that the written guidance has not
been changed yet.

| Priority | Finding | Kind |
| --- | --- | --- |
| 1 | `performer.collective-identifier` warns on `Both` and `All` forms that a staff-edited annotation has marked correct since October 2024 | Superseded source |
| 2 | `quotes.typewriter` replaces German `„…“` with straight quotes as a safe fix; the German guide has required `„…“` since 2017 | Rule against an uncited source |
| 3 | `numbers.spell-out` asks for `six o'clock`; the cited annotation strikes that form and keeps the digit | Rule against its source |
| 4 | `section.header-unrecognized` flags headers that cited sources and LyricLint's own catalog prescribe: `[Part I]`, `[Guitar Solo]`, `[Scatting]`, `[Yodeling]`, French `[Couplet unique]`, Portuguese `[Conclusão]`, Italian `[Pausa]` | Rule against its source |
| 5 | `sound-effect.asterisks` passes `{beep}`, the cited annotation's own example word | Coverage hole |
| 6 | `G-PERF-PARENS` is a screenshot of a chat message, registered as a Genius editorial reference | Provenance |
| 7 | Four language sources can be promoted from `community` to `editorial`; `G-NO-CHORUS` can now be read and does not state the conditional rule it is cited for | Registry |
| 8 | Harper ships 2.7.0, was reviewed at 2.4.0, and 3.2.0 would flag `gonna`, `gotta`, and `wanna` | Tooling |

## Method

Earlier reviews assumed genius.com could not be fetched from an agent session
(`docs/guidelines.md` and the `lyriclint-guidance-entries` skill both say so). That is no longer
true. From this machine a plain HTTP client with a browser user agent reaches both the pages and
the site's own JSON API, with no token:

| Endpoint | What it returns |
| --- | --- |
| `genius.com/api/annotations/<id>?text_format=plain,html` | Body, review state, `accepted_by`, and every author with a role (`staff`, `moderator`, `editor`, `contributor`) |
| `genius.com/api/annotations/<id>/versions` | Every saved version with its timestamp and author |
| `genius.com/api/referents?song_id=<id>&per_page=50&page=<n>` | Every annotation on a guide page |
| `genius.com/api/songs/<id>` | `lyrics_updated_at`, `lyrics_verified`, `verified_lyrics_by` |
| `genius.com/api/discussions/<id>/forum_posts` | Forum posts with author roles |

The HTML body matters: the plain format drops the strike-through that marks a non-preferred
form, so the spelling and time tables are only readable from `html`.

Evidence gathered on 2026-12-18:

- All 40 registered annotations, with full version history, plus all 63 inventoried language
  annotations.
- Every annotation on the three guide pages: 46 on How to Add Songs (song `2483508`), 66 on Song
  Headers in Different Languages (`3239754`), 41 on Song Sections & Headers Guide (`3859923`).
- Both cited forum threads (`459032`, `358632`), every post.
- Wayback Machine captures of the three pages from July through December 2026, diffed against
  the live text.
- The linter itself, run on invented probe lyrics through `parseDocument` and `runRules`.
- Musixmatch, Apple, the dictionary sources, and the tooling, each fetched live.
- Uncited Genius material: the regional guide pages named in section 5, the forum's Genius Help
  group back to the start of 2025, and the newest pages of ten other forum groups.

The recorded `contentHash` values on seven Genius sources could not be reproduced from the plain
body, the HTML body, or any saved version. Nothing in the repository says how they were computed,
so they do not work as a change detector. The version history does.

## 1. A rule built on a superseded ruling

### `performer.collective-identifier`: staff now allow `Both` and `All`

The rule warns whenever a legend names `Both`, `All`, or a translation of either, and its fix
writes the names out. Its sources are `G-HEADER-COLLECTIVE`, a staff forum reply of 2022-10-17,
and `G-SECTIONS`.

The history of annotation [15057652](https://genius.com/15057652) on the Song Sections & Headers
Guide shows the position moving after that reply:

| Date | Author (role) | Change |
| --- | --- | --- |
| 2022-10-17 | Gary (staff), forum thread 459032 | Names are always written out, never combined under `Both` or `All` |
| until 2024-05-15 | (annotation text) | `[Chorus: Both]` marked incorrect, with a note that `Both` was phased out on 2020-09-28 |
| 2024-05-15 | timoo (editor) | Removes the phase-out note |
| 2024-08-26 | snow (staff) | Adds that `Both` can be used when the two artists each have their own part in the section and are each listed in the header |
| 2024-10-17 | Gary (staff) | Rewrites it: where two vocalists perform solo and in unison in one part, `Both` "may be used as the third artist identifier"; where more than two do, `All` "may be used as an artist identifier"; `With` is never used in headers |

The annotation's current examples mark these shapes, shown here with invented names:

| Shape | Annotation says | LyricLint today |
| --- | --- | --- |
| `[Chorus: Avery, <i>Blair</i>, <b>Both</b>]` | Correct | Warning, offers `Avery & Blair` |
| `[Chorus: Avery, <i>Blair</i>, <b>Casey</b>, <i><b>All</b></i>]` | Correct | Warning, offers `Avery & Blair & Casey` |
| `[Chorus: Both]` | Incorrect | Warning |
| `[Chorus: Avery, <i>Both</i>]` | Incorrect | Warning |
| `[Chorus: Avery, <i>with Blair</i>]` | Incorrect | No finding |
| `[Chorus: Avery, <i>Blair</i>, <b>Avery & Blair</b>]` | Correct | No finding |

Two things keep this from being a simple reversal:

- `G-SECTIONS`, the annotation on the staff-verified page, was last edited by Gary on 2025-09-25
  and still shows only the written-out group. It neither permits nor forbids `Both`.
- Annotation 15057652 sits on a page whose own text is unbadged. By LyricLint's ladder that does
  not matter: staff in an annotation's roster is the staff signal, and this roster holds Gary and
  snow.

So the written-out form is always right, `Both` and `All` are permitted in the two shapes above,
and the remaining shapes are wrong. The rule is right about the last group and wrong, at Warning
severity, about the permitted shapes. The author of the 2022 reply wrote the permission himself.

Recommended, pending review:

1. Register annotation 15057652 as a staff-tier source.
2. Narrow the rule to the shapes marked incorrect: a collective that stands alone, or that
   covers a voice with no slot of its own. Where the legend lists every member, either stay quiet
   or drop to a suggestion that the written-out form is equally valid.
3. Consider flagging `with` inside a legend slot, which the same annotation forbids.
4. Correct `guidance.section-headers.unison-grouping`, whose note says a group is always its
   members written out, and the `performer.collective-identifier` row in `docs/rules.md`.

## 2. Rules that disagree with their own cited source

Each item below was in the cited annotation before LyricLint's first review on 2026-07-24. These
are not drift. They are sentences the earlier reviews did not carry into the rule.

### `numbers.spell-out` rewrites times the source keeps as digits

`G-NUMBERS` has listed times among its digit exemptions since 2019, and since 2024-02-28 (Gary,
staff) its table keeps the digit before `o'clock` and strikes the spelled form.

| Probe line | LyricLint today | Source |
| --- | --- | --- |
| `Oh, it's 6 o'clock in the morning` | Suggests `six` | Digit is correct; `six o'clock` is struck |
| `Her flight lands at 9` | Suggests `nine` | An on-the-hour time is a whole number |
| `Royce da 5'9"` | Suggests `five` and `nine` | Proper nouns keep their digits |
| `Meet me at six o'clock`, `at five thirty`, `8:00 a.m.`, `8 AM`, `8 am` | No finding | All five forms are struck |

The first row is mechanical: `o'clock` belongs in `documentedNumericContext` beside `a.m.` and
`p.m.`. The second cannot be known from text, but a digit after `at` is a weak candidate for the
spell-out suggestion. The third needs the feet-and-inches shape exempted. The last row is the
other half of the same table and has no rule at all; `guidance.numbers.times` states it and names
no checking rule, so it is a candidate to graduate.

### `section.header-unrecognized` flags prescribed headers

The rule matches a header name against pack terms exactly. Several prescribed forms are a pack
term plus something:

| Header | Who prescribes it | LyricLint today |
| --- | --- | --- |
| `[Part I]`, `[Part II: Name]` | Sections guide annotation 16309499 (Roman numerals, optional name after a colon); LyricLint's own `guidance.section-headers.segue-parts` | Custom header, manual review |
| `[Guitar Solo]`, `[Drum Solo]` | `G-LANG-EN`: `Solo`, with the specific instrument before it (since 2024-12-08) | Custom header |
| `[Scatting]`, `[Yodeling]` | `G-YODELING`; LyricLint's own `guidance.ad-libs.yodel-scat-sections` | Custom header |
| `[Couplet unique]` (French) | `G-LANG-FR`: the form for a song with one verse (since 2019-12-07) | Custom header |
| `[Conclusão]` (Portuguese) | `G-LANG-PT` lists it (since 2022-05-16); `pt.ts` does not | Custom header |
| `[Pausa]` (Italian) | `G-LANG-IT` lists it for Break (since 2020-02-01); `it.ts` does not | Custom header |
| `[Songtext zu „Titel“]` (German) | `G-LANG-DE` shows the title header with German quotation marks | Custom header; straight quotes are accepted |
| `[Silence]` | Sections guide page text, added between 2026-11-07 and 2026-11-28 | Custom header |

The French case reaches a second rule. For a lone numbered verse `section.verse-numbering` offers
to remove the number, leaving `[Couplet]`, where the French annotation asks for
`[Couplet unique]`.

`[Silence]` is the only genuinely new item, and it is community-tier page text. The Portuguese and
Italian gaps come from the 2026-11-11 screenshot capture, which was cropped.

### `sound-effect.asterisks` only knows eleven words

`G-SFX` says braces are never used for sound effects, and its example is a beep. The rule matches
braces only around a closed list (`laughs`, `gunshots`, `door`, `phone`, and so on), so `{beep}`
produces no finding. Braces have no other meaning in a Genius lyric, so any `{...}` on a lyric
line is a fair candidate for the same preview.

### `syntax.unsupported-voice-markup` rejects a nesting the community guide teaches

`G-SECTIONS` (staff) writes bold italic as `<i><b>...</b></i>`. Sections guide annotation 15056015
(moderator-authored) writes it as `<b><i>...</i></b>`. LyricLint accepts the first and raises an
error on the second, with `Remove markup` as the fix. Following the staff form is the right call.
The severity and the fix are the problem: both nestings render identically, and removing the tags
discards the voice assignment that swapping them would keep.

### Smaller mismatches

- **`contraction.apostrophe`**: of the six examples in `G-CONTRACTIONS`, `dont`, `yall`, and
  `cause` are caught. `ballin`, `em`, and (outside `en-US`) `til` are not. The catalog note already
  says elisions outside the tables are the transcriber's; the gap is that three of the source's
  own examples sit outside the tables.
- **`spelling.texting-shorthand`**: the rule flags capitalized `TBH` and offers `To be honest`.
  `G-CAPS` uses that exact token as its example of a correctly capitalized acronym, and
  `guidance.capitalization.conventional-only` repeats it. The explanation does tell the user to
  check the delivery, but for lowercase `tbh` the Genius-backed alternative, `TBH`, is never
  offered.
- **`punctuation.dropped-word-dash`**: `docs/rules.md` describes it as catching an incorrect dash
  form. It catches a double hyphen and a comma after an em dash. An en dash or a spaced hyphen
  closing a cut-off word passes, and so does an em dash opening a contraction, which `G-DASHES`
  has forbidden since 2024-11-12.

## 3. Stated conventions with no check

| Convention | Source | State |
| --- | --- | --- |
| Never more than one exclamation mark | `G-QE-MARKS` | `Turn it up!!` passes. The catalog entry already calls this a candidate rule. A brand name's own mark followed by a second (`Guess Who??`) passes too. |
| Time formats | `G-NUMBERS` | See section 2. |
| `With` is not used in headers | Annotation 15057652 | Not registered, not checked. |
| A single letter pluralizes with an apostrophe, anything longer without | `G-PLURALS` | Catalog entry exists and names no rule. `Ls` and `VVS's` pass. |
| A censor mask is exactly four asterisks | `G-CENSORED` | Only letters mixed into a mask are flagged. A run of three or five asterisks between words passes, by the documented choice in the catalog note. |

## 4. Source registry

### Edited since last verification

| Source | Last verified | Edited | What changed |
| --- | --- | --- | --- |
| `G-AS-SPOKEN` (12332255) | 2026-08-12 | 2026-10-28, gehhNuri (editor) | The rejected spelling of a softened `of` lost its apostrophe: `o'` became `o` |
| `G-CAPS` (15545679) | 2026-08-12 | 2026-11-30, superinfra (contributor) | "CamelCase" became "camelCase or PascalCase" |
| `G-ADD-SONGS` (page text) | 2026-08-17 | `lyrics_updated_at` 2026-12-07 | Bold-tag placement only. The text equals the 2026-07-24 and 2026-08-19 captures |

Neither annotation edit changes a convention. `guidance.spelling.readability-limit` still quotes
`o'`, and `guidance.capitalization.brand-stylization` still says CamelCase. The recorded
`contentHash` on `G-AS-SPOKEN` is stale by definition.

Every other registered annotation's newest version predates its `lastVerifiedAt`. The newest are
`G-TYPEWRITER` (2025-12-11), `G-NUMBERS` (2025-11-23), `G-REVERSED` (2025-11-02), `G-SFX`
(2025-10-07), and `G-SECTIONS` (2025-09-25).

The standardized-spellings table matches the live annotation row for row: 28 rows, the same
preferred and struck forms, the same six notes. Its last edit was 2025-06-19.

### Authority tiers

The API returns each contributor's role, so every tier can be checked without a screenshot. All
existing `staff` and `editorial` claims hold. Four sources kept at `community` because a roster
was unread can now be promoted with evidence. This is the roster check the comment at the top of
`inventory.ts` says they are waiting for:

| Source | Accepted by | Authors | Tier by the ladder |
| --- | --- | --- | --- |
| `G-LANG-PT` (12745694) | Qatarsi (editor) | 8: editors, moderators, contributors; no staff | `editorial` |
| `G-LANG-IT` (12745215) | Qatarsi (editor) | 5: editors, contributors; no staff | `editorial` |
| `G-LANG-SV` (12745194) | itischris (editor) | 1 editor | `editorial` |
| `G-LANG-DA` (12816647) | getpingui (editor) | 2 editors | `editorial` |

The comment above `G-QE-MARKS` in `sources.ts` still says staff presence is unrecorded. The roster
holds snow (staff), which is what the declared `staff` tier and `docs/rules.md` already say.

### `G-PERF-PARENS` is not what the registry says it is

The registry calls it a Genius editorial reference image. The image at that URL is a screenshot of
a chat message: a user questions LyricLint's old popover ("Include the parentheses in this
performer formatting") and pastes the `G-SECTIONS` passage that shows the tags inside the
parentheses. It is hosted on Genius's image CDN, but it is one community member's message, and
nothing in it shows an editor's standing.

The convention is sound. Its real backing is `G-SECTIONS` itself (staff), whose worked example
keeps the parentheses outside the tags. Sections guide annotation
[15049036](https://genius.com/15049036) (moderator and editor authored) states it outright for
background vocals: italicized, inside the parentheses.
`guidance.section-headers.parenthetical-formatting` cites only `G-PERF-PARENS` and claims
`editorial`. Citing `G-SECTIONS` would back it properly and raise it to `staff`. The screenshot
also shows a private conversation and should not be a public citation link.

### `G-NO-CHORUS` can now be read

The record says the thread could not be fetched and that no post or role was verified. Thread
[358632](https://genius.com/discussions/358632-Genius-norway) has three posts, all from 2019:

- 2019-07-10, angelicamanke (contributor), post 6199261: observes that `Pre-Chorus` is used in
  Norwegian where the `Før-Refreng` and `Etter-Refreng` forms are not, and asks whether Norwegian
  songs should use `Pre-Chorus`, `Chorus`, and `Post-Chorus`.
- 2019-07-11, mektigemartin (contributor), post 6199628: says his view is already in the linked
  guide, which is the `G-LANG-NO` annotation.

So the thread supports keeping `Pre-Chorus` and `Post-Chorus` in English. It does not state the
conditional that `Chorus` is used only beside them and `Refreng` otherwise. That rests on the
supplied conversation alone. `G-LANG-NO` lists `Chorus / Refreng` with no condition; its history
shows `Chorus` arriving on 2020-02-01 and the pair on 2022-04-05 (ektelene, moderator). The
`community` tier is right. The record should name the two posts and say which half they carry.

### Language inventory

Song Headers in Different Languages now holds 66 language annotations. The inventory holds 63.

| Language | Annotation | Created |
| --- | --- | --- |
| Dzongkha | 41035298 | 2026-08-11 |
| Yakut | 41922601 | 2026-10-15 |
| Bashkir | 42327842 | 2026-11-12 |

The page's label for Uzbek changed its native spelling after 2026-09-13. The English-preferred and
contextual policies recorded for Dutch, Thai, Indonesian, Czech, Slovak, Finnish, and Japanese
still match the live annotations.

Ten of the twelve reviewed packs match their annotations term for term. Portuguese and Italian are
each one term short (section 2). No pack annotation has been edited since its review.

### External language sources

Seventeen of the eighteen dictionary and academy pages still load and still carry their claim.

- **`L-FR-LEXICAL` is dead.** The registered Projet Voltaire URL returns 404. The same articles
  are at `https://www.projet-voltaire.fr/regles-orthographe/c/lexical/page/2/`.
- **`L-EN-MORE`** resolves to a shorter canonical URL; the registered suffix is only an anchor.
- **Pairs a cited page does not literally contain.** The repository's policy is that each pair is
  source-backed. These are backed only by inference, or not found:
  - Norwegian `interresant`. The Språkrådet page lists search pairs without marking which form is
    wrong, and the accent page never names the acute as the wrong mark.
  - Spanish `a el` and `de el`: the RAE PDF states the proper-name exception, not the base rule.
  - French `comme sa`, `sa va`, and the six double-consonant errors: the pages give correct
    forms only.
  - Arabic `هاذه` is absent, and two wrong forms differ from the page's by a hamza.
  - Japanese `こんにちわ`, `こんばんわ`, and `づつ` are absent as wrong forms. The `づつ` pattern has no
    word boundary, and the page lists `たけづつ` as valid.
  - Korean `됬` is absent; the cited Q&A discusses `돼` and `되`.

No cited authority contradicts a correct form LyricLint proposes.

### Tooling

- **Harper.** `package.json` ships 2.7.0, the reviewed citation is 2.4.0, and npm's latest is
  3.2.0 (2026-11-13). All 33 rule names LyricLint disables still exist in 3.2.0, so nothing
  re-enables silently. The hazard is new rules: 3.2.0 adds `Gonna`, `Gotta`, and `Wanna`, on by
  default, in a kind `ruleIdFor` maps to `grammar.harper` and no filter removes. Run on one test
  line, 3.2.0 reports each of the three words as very informal and the shipped 2.7.0 reports
  none. An upgrade needs those disabled first.
- **languagedetect.** 2.0.0 is still the latest release (2019).

### Musixmatch and Apple

Every registered URL loads. The main Musixmatch guidelines page is unchanged against its
2026-09-16 capture, and the Apple line-ending rule that `punctuation.line-ending` cites is
unchanged.

- **`MXM-FR-I` changed on 2026-10-05.** A section on Québécois songs was added: the base French
  rules still apply, with a table of dialect spellings. Nothing existing was altered and nothing
  in `musixmatch.ts` or `coverage.ts` is contradicted, but the recorded stamp (2025-05-23) is old.
- **`MXM-BULK` changed on 2026-11-06.** Bulk delivery of synced lyrics is now described as coming,
  not available, which contradicts the `MX-W05` row in `docs/platform-guidelines-comparison.md`.
  The CSV language field moved from a country code to a language code.
- Italian, Portuguese, and Swedish Insights articles exist and are unregistered. They are not new,
  and those languages are outside `coverage.ts`.

## 5. Genius guidance LyricLint does not cite

The registry cites three English guide pages. Genius's regional communities keep their own, and
the forum carries staff announcements. Every guide page in this section is `community` or
`editorial` tier by the ladder: accepted annotations written by editors, moderators, or
contributors, with no staff in any roster and no verified badge on any page. The sweep found no
staff post since mid-2025 that changes a header, performer, spelling, number, punctuation, ad-lib,
censoring, or sound-effect convention.

### `quotes.typewriter` removes the marks the German guide requires

In a German transcription `Er sagt: „Bleib hier“` raises a Warning on each mark, with a safe fix
to `"`. The German guide says the opposite. [Genius Deutschland, how to add
songs](https://genius.com/Genius-deutschland-wie-man-songs-auf-genius-hinzufugt-annotated),
annotation [11317073](https://genius.com/11317073) (editors and a moderator, the sentence in place
since 2017): the German section uses `„…“`, and English keeps straight quotes. Annotation
[15700056](https://genius.com/15700056) repeats it. `G-LANG-DE`, already registered, writes its
title header with the same marks.

The rule already has a language branch for the Nordic languages. German needs one of its own. At
the least the rule should stop flagging `„` and `“` there. Whether a straight double quote in a
German lyric should be previewed as the German pair is the decision the Nordic branch already
made.

### The Nordic guide pages lag the guillemet convention

`quotes.typewriter` offers `«` and `»` for every other double quote in Norwegian, Danish, Swedish,
Icelandic, and Faroese. The maintainer confirmed on 2026-12-18 that this is the current Nordic
convention and that the Genius guidance has not been changed yet. The rule stands. What is out of
date is the written page a Nordic transcriber can open:

| Language | Guide page today |
| --- | --- |
| Norwegian | [Genius Norge, how to add songs](https://genius.com/Genius-norge-hvordan-man-legger-til-sanger-pa-genius-annotated), annotation [30572136](https://genius.com/30572136) (EchoPC, editor, 2024-01-11): guillemets are the Norwegian standard, but they are awkward to type and look odd, so Genius uses typewriter quotation marks |
| Danish | [Genius Danmark, add songs](https://genius.com/Genius-danmark-tilfj-sange-pa-genius-annotated), annotation [17780557](https://genius.com/17780557) (contributor, accepted by an editor, 2019): typewriter apostrophes and quotation marks |
| Swedish | The Swedish guide's one quotation annotation is still pending and names no glyph |

Live pages mostly still follow the old wording. In a sample of 61 Norwegian-tagged songs, the top
search results for eight Norwegian artists, 24 quote something in a lyric line: 22 contain
straight double quotes, 5 contain guillemets (three of those mix both), and 3 contain curly marks.
So the rule will fire on most existing Norwegian pages that quote anything. That is expected
while pages are brought over.

Two consequences for LyricLint:

- `guidance.punctuation.nordic-guillemets` is correctly at the `lyriclint` tier with
  `G-TYPEWRITER` as its only source, and its note says no Genius page backs it. It could also say
  that annotation 30572136 still states the old convention, so a transcriber who checks the guide
  is not left with two answers.
- When the Norwegian or Danish page is updated, register it and raise the entry's tier. The
  version history makes the date of that edit checkable.

### Header vocabulary

| Pack | Regional guide | LyricLint today |
| --- | --- | --- |
| `de.ts` | [Abschnittsüberschriften](https://genius.com/Genius-deutschland-abschnittsuberschriften-annotated) defines `[Skit]` (11362557), `[Sample]` (11362441), `[Scratches]` (11362322), `[Instrumental]` or `[Solo]` (11361382), and `[Teil IV]` with Roman numerals (35139076) | `[Skit]` and `[Solo]` raise `section.header-language` Warnings as conflicting with the German pack. `[Sample]` and `[Teil I]` are custom headers |
| `pt.ts` | [Genius Brasil header guide](https://genius.com/Genius-brasil-cabecalhos-secoes-e-partes-de-uma-musica-annotated), annotation 40923683 (editor, 2026-08-03): `Estrofe` should not be used; replace it with `Verso`. `[Gancho]` and `[Hook]` are on the same retired list | `[Estrofe 1]` is accepted as a Verse term, as `G-LANG-PT` lists it. The two Genius pages disagree with each other |
| `da.ts` | [Genius Danmark structure guide](https://genius.com/Genius-danmark-sangstruktur-og-overskrifter-annotated): `Mellemstykke` is the Interlude and `Mellemspil` is an Instrumental Break; `Skitse` is the skit | Both terms map to Interlude, as `G-LANG-DA` lists them. `[Skitse]` is a custom header |
| `no.ts` | Genius Norge annotation [30572617](https://genius.com/30572617) (editor, last edited 2024-08-08): Refrain is `Refreng/Hook`, Chorus is `Chorus/Refreng`, and `Pre-Chorus` and `Post-Chorus` stay English | `[Hook]` raises the deprecated-hook Warning. The rest matches |

Two of these help. The Norwegian annotation is a second Genius source for the untranslated
`Pre-Chorus` and `Post-Chorus`, which `G-NO-CHORUS` carries on a supplied conversation alone. The
Danish guide confirms two things LyricLint already does: Danish has retired `[Hook]`, and `Bro` is
the pre-chorus, with `Før-omkvæd` ruled out.

The Brazilian guide also carries the `Both` rewrite from section 1: annotation 41887558 (editor,
2026-10-12) allows `Ambos` as the third identifier and `Todos` for more. `collectiveWords` has a
Spanish list and no Portuguese one, so `Ambos` warns in Spanish and passes in Portuguese.

### Conventions with no rule

| Convention | Source | LyricLint today |
| --- | --- | --- |
| Norwegian slang contractions: `Ha'kke`, `Kan'ke`, `E'kke`, `Er'u`, `Him'len`, `Helvete`, each with struck forms | Genius Norge annotation [30564303](https://genius.com/30564303) (editor, last edited 2024-11-17) | The Norwegian table comes from Språkrådet only. `hakke`, `kanke`, `ekke`, `eru`, and `helvette` pass |
| Japanese: half-width spaces, never full-width; punctuation takes the width of the script before it; a space between Latin and Japanese text | [Japanese Songs Formatting Guide](https://genius.com/Genius-japan-japanese-songs-formatting-guide-annotated), annotations 31333464, 31333501, and 41333161 (moderator; the last added 2026-09-02) | None is checked. All four probe lines pass |
| `[?]` stays intact: `[?][2:04]` and `[a guess][?]` are right, `[2:04 ?]` is struck | [Transcription Techniques](https://genius.com/Community-guides-transcription-techniques-for-accurate-lyrics-annotated), annotation 37825298 (moderator, 2025-12-04) | The accepted forms are read correctly. The struck forms pass unnoticed |
| The lyric field accepts `<strong>`, `<b>`, `<em>`, `<i>`, and `<br>` | [Formatting & Markdown Guide](https://genius.com/Genius-formatting-and-markdown-guide-annotated), annotation 37644508 (moderator, 2025-11-18) | `<em>` and `<strong>` raise an Error whose fix is `Remove markup`. As with the nesting case in section 2, converting the tag would keep the voice assignment that removing it discards |
| Only the pronoun `I` is capitalized in a stutter: `Hi-i-i-i-i`, `I-I-I'm` | Moderators, [thread 517763](https://genius.com/discussions/517763-Stutter-capitilization) (2026-05-03) | `grammar.english-pronoun-i` raises its capitalize suggestion inside `Hi-i-i-i-i` |
| Musicals use character headers such as `[ELPHABA, spoken]` and no song-part headers | [Musicals guide](https://genius.com/Genius-how-to-annotate-and-transcribe-musicals-on-genius-annotated) | Every such header draws a manual-review card. The catalog has one sentence on musicals |

One question is unsettled. In [thread 518733](https://genius.com/discussions/518733-Humming)
(May 2026) moderators disagree on whether a hummed or laughed passage takes asterisks or a
bracketed header, and one notes there is no working process for changing the main guides.
LyricLint's reading of `G-SFX` stands.

### Staff announcements

- **2026-11-05, Reece (staff), [thread 524418](https://genius.com/discussions/524418-Regarding-the-geniusbot-lyrics-edits).**
  Genius runs a lyric formatter on every submitted transcription and again before display. The one
  example given is capitalizing a lowercase first letter. The rule list is not published. Some of
  what LyricLint flags is therefore normalized by the site on save, and which rules is unknown.
- **2026-09-09, JSON_ML (staff), [thread 522582](https://genius.com/discussions/522582-Coming-Soon-Artist-Distributor-Lyrics-Scribe-Claim-Improvements).**
  Distributor-supplied lyrics will arrive as proposed edits from a bot and be accepted after seven
  days unless someone edits the page, and starting a transcription will soft-lock the page to that
  person for 20 minutes. This changes process, not text conventions.

### Not read

The Spanish, French, Italian, Swedish, and Arabic translations of How to Add Songs, and the
Spanish, Japanese, and Arabic header guides, were located and not read beyond the passages named
above. The forum sweep is complete for the Genius Help group only. Searches outside Genius found
no report of a guideline change, and the search tool indexes Reddit poorly.

## 6. Checked and current

| Area | Checked against | Result |
| --- | --- | --- |
| 38 of 40 cited annotations | Version history | No edit since last verification |
| Standardized-spellings table | Live HTML, strike markup | 28 rows, identical |
| All `staff` and `editorial` tiers | API rosters | Hold |
| How to Add Songs page text | July, August, December captures | Unchanged; all 25 transcription annotations registered |
| 10 of 12 language packs | Live annotations | Identical |
| Hook deprecation, English only | `G-SECTION-HOOK`, sections guide text | Unchanged |
| `docs/rules.md` rule table | `src/lib/rules/catalog` | 60 ids in both, no orphans |
| Musixmatch main page, Apple | Live pages and captures | Unchanged |

The 21 unregistered annotations on How to Add Songs cover page creation, shell and duplicate
pages, unreleased music, proposed edits, and transcription IQ. None states a text convention, so
leaving them out stands.

## 7. Recommended order

1. Decide the `Both` and `All` question (section 1). It is the only finding where LyricLint warns
   against something a staff-tier source marks correct.
2. Give German its own quotation branch in `quotes.typewriter` (section 5). The Nordic branch
   stands. When the Norwegian or Danish guide page is updated to guillemets, register it and raise
   `guidance.punctuation.nordic-guillemets` above the `lyriclint` tier.
3. Exempt `o'clock` and feet-and-inches digits in `numbers.spell-out`.
4. Teach header recognition the prescribed compound forms, add `Conclusão` and `Pausa` to their
   packs, and stop warning on German `[Skit]` and `[Solo]`.
5. Replace the `G-PERF-PARENS` citation with `G-SECTIONS`.
6. Record this audit's evidence in the registry: the four tier promotions, the two `G-NO-CHORUS`
   posts, the three new inventory languages, the moved Projet Voltaire URL, and the two changed
   Musixmatch stamps.
7. Register the regional guides as sources, then reconcile the packs with them: `Estrofe`,
   `Mellemspil`, and the Norwegian contraction table.
8. Widen `sound-effect.asterisks` to any braces, then weigh the candidate rules in sections 3
   and 5.
9. Disable the three new Harper rules before any upgrade past 2.7.0.
10. Correct the sentence in `docs/guidelines.md` and the `lyriclint-guidance-entries` skill that
    says genius.com cannot be fetched. Supplied material can stay the rule for writing an entry;
    verifying a roster or an edit date no longer needs a screenshot.

One structural change would make the next audit a script. A check that reads
`/api/annotations/<id>/versions` for each registered annotation and reports any whose newest
version postdates `lastVerifiedAt` would have found both edits in section 4 in under a minute, and
it replaces the content hashes that cannot be recomputed.
