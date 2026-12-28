# Genius guideline source and rule catalog

## Policy

LyricLint does not claim that a rule is authoritative merely because it appears on a Genius page.

A production lint rule requires:

- An exact policy-source URL. Any behavior described as a Genius rule requires an exact Genius
  URL or annotation ID.
- A locally stored source title and rule paraphrase.
- A last-verified date.
- Human review of the interpretation.
- Tests covering valid, invalid, and ambiguous examples.

Community annotations can change. Rule data is versioned, reviewed, and bundled with the application. Live scraping is not part of the editing path.

The content-language mismatch check is a product-safety diagnostic rather than
a Genius policy claim. It uses a bundled statistical detector, runs locally,
and links to the detector implementation as tooling provenance.

The line-ending comma/period check is cross-platform guidance, not a direct Genius policy
claim. Apple Music for Artists explicitly disallows both marks at the end of a lyric line.
Genius's current verified guide does not state that blanket ban; its punctuation annotation
instead requires question marks for questions and reserves exclamation marks for excitement.
LyricLint records both sources, presents removal as a consideration, and keeps it preview-only.

The blank-line-before-header check is a LyricLint readability suggestion, not a direct Genius
policy claim. The reviewed Genius source establishes that headers sit above distinct song parts
but does not explicitly require an empty line before each header. The check on a run of more than
one blank line between parts is the same suggestion read from the other side, and is a preference
for the same reason: the reviewed source is silent on how many empty lines a separator holds.

The texting-shorthand check is a LyricLint reading of two reviewed Genius sources rather than a
distinct annotation of its own. No verified Genius page names `idk` or `ur`. What the sources do
establish is that lyrics use standardized spellings and reflect what is actually sung, and
written-only shorthand is neither: the letters are a way of writing words the vocal performs in
full. The rule therefore stays a suggestion with preview-only fixes, and it is deliberately silent
on initialisms that are themselves said aloud, where expanding one would assert something about
the delivery that no source supports.

## Source registry

### Reviewed sources

| ID | Source | Scope | Status |
| --- | --- | --- | --- |
| `T-LANGUAGE-DETECT` | [LanguageDetect](https://github.com/FGRibreau/node-language-detect) | Local statistical language recognition | Version 2.0.0 reviewed 2026-07-24 |
| `T-HARPER` | [Harper](https://github.com/Automattic/harper) | Local English grammar and spelling suggestions | Version 2.4.0 reviewed 2026-07-26; re-reviewed 2026-12-18 at the shipped 2.7.0 (only the lints in `harper-lints.ts` run). Apache-2.0; production ships its wasm modified, without the thesaurus (`src/lib/build/harper-wasm.ts`) |
| `L-EN-COMMON` | [Merriam-Webster: Commonly Misspelled Words](https://www.merriam-webster.com/grammar/commonly-misspelled-words) | Frequent English misspellings including `definately` and `tommorrow` | Reviewed 2026-07-25 |
| `L-EN-MORE` | [Merriam-Webster: More Commonly Misspelled Words](https://www.merriam-webster.com/grammar/more-commonly-misspelled-words) | Frequent English misspellings including `seperate` and `acheive` | Reviewed 2026-07-25; re-read 2026-12-18 at its canonical address |
| `L-EN-TOP50` | [Cambridge: Top 50 spelling mistakes in English](https://dictionary.cambridge.org/grammar/british-grammar/spelling-top-50-spelling-mistakes-in-english) | High-frequency mistakes including `definately`, `freind`, `untill`, and `recieve` | Reviewed 2026-07-25 |
| `L-NO-COMMON` | [Språkrådet: Ord som mange lurer på](https://sprakradet.no/arkiv/ord-som-mange-lurer-pa/) | Frequently searched Bokmål spellings | Reviewed 2026-07-25 |
| `L-NO-ACCENT` | [Språkrådet: Aksentteikn](https://sprakradet.no/godt-og-korrekt-sprak/rettskriving-og-grammatikk/tegn/aksentteikn/) | Grave accent separates the adverb `òg` from the conjunction `og`; the acute is the wrong mark | Reviewed 2026-07-27 |
| `L-DE-COMMON` | [Duden: Häufige Fehler und Falschschreibweisen](https://www.duden.de/haeufige_fehler) | Common German misspellings | Reviewed 2026-07-25 |
| `L-ES-CONTRACTIONS` | [RAE: Ortografía](https://www.rae.es/diccionario-estudiante/docs/ortografia.pdf) | Spanish `al`/`del` contractions and proper-name exceptions | Reviewed 2026-07-25 |
| `L-ES-COMMON` | [RAE: La tecnología al servicio de la palabra](https://www.rae.es/sites/default/files/la_tecnologia_al_servicio_de_la_palabra.pdf) | Frequent word-division errors such as `sinembargo` and `porfavor` | Reviewed 2026-07-25 |
| `L-FR-COMMON` | [Dictionnaire de l’Académie française: ça](https://www.dictionnaire-academie.fr/article/A9C0002) | Demonstrative `ça` in common phrases | Reviewed 2026-07-25 |
| `L-FR-LEXICAL` | [Projet Voltaire: Questions d’orthographe lexicales](https://www.projet-voltaire.fr/regles-orthographe/c/lexical/page/2/) | Frequent lexical errors including `acceuil` and `parmis` | Reviewed 2026-07-25; the site moved its category pages, re-read at the new address 2026-12-18 |
| `L-FR-DOUBLES` | [OQLF: Les erreurs fréquentes liées aux consonnes doubles](https://vitrinelinguistique.oqlf.gouv.qc.ca/24465/lorthographe/problemes-lies-aux-consonnes/les-erreurs-frequentes-liees-aux-consonnes-doubles) | Frequent single- and double-consonant spelling errors | Reviewed 2026-07-25 |
| `L-AR-COMMON` | [مجمع الملك سلمان: لغة الطفل العربي (٢)](https://library.ksaa.gov.sa/links/epubs/arabic_child_2.pdf) | Common phonetic Arabic spellings and their standard written forms | Reviewed 2026-07-25 |
| `L-JA-COMMON` | [文化庁: 現代仮名遣い 本文 第2](https://www.bunka.go.jp/kokugo_nihongo/sisaku/joho/joho/kijun/naikaku/gendaikana/honbun_dai2.html) | Conventional greetings and `ずつ` spelling | Reviewed 2026-07-25 |
| `L-KO-COMMON` | [국립국어원: 온라인가나다 맞춤법 문답](https://www.korean.go.kr/front/onlineQna/onlineQnaView.do?mn_id=216&pageIndex=1&qna_seq=317387) | Standard Korean spellings `됐` and `며칠` | Reviewed 2026-07-25 |
| `L-KO-WAENJI` | [국립국어원: ‘웬지’와 ‘왠지’](https://www.korean.go.kr/front/mcfaq/mcfaqView.do?mcfaq_seq=6103&mn_id=62&pageIndex=207) | Standard spelling `왠지` | Reviewed 2026-07-25 |
| `L-KO-ORAENMAN` | [국립국어원: ‘오랜만’과 ‘오랫만’](https://www.korean.go.kr/nkview/news/11/11_3.htm) | Standard spelling `오랜만` | Reviewed 2026-07-25 |
| `L-KO-SEOLLEM` | [국립국어원: 궁금증을 풀어 드립니다](https://www.korean.go.kr/nkview/nknews/200111/40_9.html) | Misused `설레이다` forms in popular songs | Reviewed 2026-07-25 |
| `L-KO-IRIRI` | [국립국어원: ‘일일이’와 ‘일일히’](https://www.korean.go.kr/front/mcfaq/mcfaqView.do?mcfaq_seq=6078&mn_id=62&pageIndex=207) | Standard spelling `일일이` | Reviewed 2026-07-25 |
| `G-ADD-SONGS` | [How to Add Songs to Genius](https://genius.com/Genius-how-to-add-songs-to-genius-annotated) | Index of lyric accuracy and formatting guidance | Reviewed 2026-07-24; reverified 2026-07-25; re-read 2026-08-12 (guidance catalog sourcing: seeds the never-copy sourcing entry; page-cataloging policy left out of scope); full text supplied and re-read 2026-08-17 (rule↔guideline linking: context for the standard-orthography and clean-text advisories) |
| `G-SPELLING` | [Use standardized spellings, annotation 9298624](https://genius.com/9298624) | Preferred spellings and contextual exceptions | Staff contributors confirmed 2026-08-10 (staff tier); reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing) |
| `G-SECTIONS` | [Use song part headers, annotation 9250687](https://genius.com/9250687) | Headers, performer names, four formatting slots, joint performers | Reviewed 2026-07-24; re-read 2026-08-08 and 2026-08-11 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier); full text supplied and re-read 2026-08-17 (rule↔guideline linking: seeds the bracketed-headers, header-lyrics-language, and immediate-repeat entries); full text supplied and re-read 2026-09-28 (legend separators: commas alone once a unison group appears) |
| `G-HEADER-COLLECTIVE` | [Two “Correct” Methods for Identifying Artists in Section Headers, discussion 459032](https://genius.com/discussions/459032-Two-correct-methods-for-identifying-artists-in-section-headers) | Staff answer: artist names are written out, never combined under `Both` or `All` | Staff reply in community discussion, reviewed 2026-08-10; re-read 2026-08-12 (guidance catalog sourcing: the reply also restates the too-many-vocalists recourse) (staff tier) |
| `G-SECTION-NUMBERING` | [Verse numbering, annotation 16107272](https://genius.com/16107272) | Only verses are enumerated; distinct verses ascend | Reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing); editor-reviewed with no staff contributors, confirmed 2026-08-10 (editorial tier) |
| `G-SECTION-HOOK` | [Deprecated Hook header, annotation 34151858](https://genius.com/34151858) | Replace Hook with Chorus or Refrain | Reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing: the deprecation is English-scoped); editor-reviewed with no staff contributors, confirmed 2026-08-10 (editorial tier) |
| `G-LANG-HEADERS` | [Song Headers in Different Languages](https://genius.com/Genius-song-headers-in-different-languages-annotated) | Language-specific header annotations | Page and inventory reviewed 2026-07-24; track unbadged, confirmed 2026-08-10 (community tier); re-read 2026-08-12: inventory only, seeds no guidance entries; individual languages require separate review |
| `G-LANG-PURPOSE` | [Multilingual guide purpose, annotation 12709276](https://genius.com/12709276) | Purpose and use of localized header guidance | Reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing); roster re-checked and promoted editorial → staff (staff tier) |
| `G-LANG-EN` | [English headers, annotation 12744609](https://genius.com/12744609) | Standard English header vocabulary | Reviewed 2026-07-24; staff contributors confirmed 2026-08-10 (staff tier) |
| `G-LANG-NO` | [Norwegian headers, annotation 13453292](https://genius.com/13453292) | Norwegian header vocabulary | Reviewed 2026-07-24; editor-reviewed with no staff contributors, confirmed 2026-08-10 (editorial tier) |
| `G-NO-CHORUS` | [Genius Norway, discussion 358632](https://genius.com/discussions/358632-Genius-norway) | Norwegian uses `Chorus` with Pre/Post-Chorus, otherwise `Refreng`; Pre/Post-Chorus stay untranslated | Supplied conversation with mektigemartin reviewed 2026-09-21 (community tier, level 1). Thread read 2026-12-18: posts 6199261 (angelicamanke, contributor, 2019-07-10) and 6199628 (mektigemartin, contributor, 2019-07-11) carry the untranslated Pre/Post-Chorus half; the `Chorus`/`Refreng` condition rests on the supplied conversation alone |
| `G-LANG-AR` | [Arabic headers, annotation 12745769](https://genius.com/12745769) | Localized Arabic header vocabulary | Reviewed 2026-07-24; editor-reviewed with no staff contributors, confirmed 2026-08-10 (editorial tier) |
| `G-LANG-DE` | [German headers, annotation 12745292](https://genius.com/12745292) | Genre-dependent German alternatives | Reviewed 2026-07-24; editor-reviewed with no staff contributors, confirmed 2026-08-10 (editorial tier) |
| `G-LANG-ES` | [Spanish headers, annotation 12744618](https://genius.com/12744618) | Localized Spanish header vocabulary | Reviewed 2026-07-24; staff contributors confirmed 2026-08-10 (staff tier) |
| `G-LANG-FR` | [French headers, annotation 12745216](https://genius.com/12745216) | Localized French header vocabulary | Reviewed 2026-07-24; editor-reviewed with no staff contributors, confirmed 2026-08-10 (editorial tier) |
| `G-LANG-JA` | [Japanese header policy, annotation 13322994](https://genius.com/13322994) | English headers are required on Japanese song pages | Reviewed 2026-07-24; editor-reviewed with no staff contributors, confirmed 2026-08-10 (editorial tier) |
| `G-LANG-KO` | [Korean headers, annotation 20378931](https://genius.com/20378931) | English for original songs; Hangul permitted for translations | Reviewed 2026-07-24; editor-reviewed with no staff contributors, confirmed 2026-08-10 (editorial tier) |
| `G-LANG-PT` | [Portuguese headers, annotation 12745694](https://genius.com/12745694) | Localized Portuguese header vocabulary, with the Brazilian `Saída` for Outro | Captured 2026-11-11 from operator screenshots; roster read 2026-12-18: accepted by an editor, eight authors, no staff (editorial tier) |
| `G-LANG-IT` | [Italian headers, annotation 12745215](https://genius.com/12745215) | Localized Italian header vocabulary; `Ritornello` for both Chorus and Refrain | Captured 2026-11-11 from an operator screenshot cropped above the list; state and roster read 2026-12-18: accepted by an editor, five authors, no staff (editorial tier) |
| `G-LANG-SV` | [Swedish headers, annotation 12745194](https://genius.com/12745194) | Localized Swedish header vocabulary | Captured 2026-11-11 from operator screenshots; roster read 2026-12-18: accepted by an editor, who is its one author (editorial tier) |
| `G-LANG-DA` | [Danish headers, annotation 12816647](https://genius.com/12816647) | Localized Danish header vocabulary; `Bro` is the Pre-Chorus | Captured 2026-11-11 from operator screenshots; roster read 2026-12-18: accepted by an editor, two authors, both editors (editorial tier) |
| `G-NUMBERS` | [Number spelling, annotation 15591905](https://genius.com/15591905) | Spell out numbers with documented exceptions | Reviewed 2026-07-24; staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-08-12 (guidance catalog sourcing) |
| `APPLE-LINE-PUNCTUATION` | [Apple Music lyric submission guidelines](https://artists.apple.com/support/1111-lyrics-guidelines) | No periods or commas at the end of lyric lines | Reviewed 2026-07-25 |
| `G-QE-MARKS` | [Question and exclamation marks, annotation 15593987](https://genius.com/15593987) | Punctuation for questions and exclamations | Reviewed 2026-07-24; reverified 2026-08-10; staff contributors confirmed (staff tier) |
| `G-DASHES` | [Hyphens and em dashes, annotation 15594027](https://genius.com/15594027) | Dropped words and em dash punctuation | Reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier) |
| `G-CAPS` | [Conventional capitalization, annotation 15545679](https://genius.com/15545679) | Capitalize lyric-line starts with contextual exceptions | Reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-12-18 after the 2026-11-30 edit (`CamelCase` reworded as `camelCase or PascalCase`, no convention changed) |
| `G-UNKNOWN` | [Unknown lyric marker, annotation 9303373](https://genius.com/9303373) | Use `[?]` for an incomprehensible lyric | Reviewed 2026-07-24; staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-08-12 (guidance catalog sourcing); full text supplied and re-read 2026-08-17 (rule↔guideline linking: seeds the unknown-marker entry now that the catalog states fully-checked conventions too) |
| `G-CONTRACTIONS` | [Contraction apostrophes, annotation 9290803](https://genius.com/9290803) | Apostrophes in contractions | Reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier) |
| `G-TYPEWRITER` | [Typewriter quotes, annotation 11293005](https://genius.com/11293005) | Straight apostrophes and quotation marks | Reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier) |
| `G-DE-QUOTES` | [Genius Deutschland, how to add songs, annotation 11317073](https://genius.com/11317073) | German transcriptions quote with `„` and `“` and keep the straight apostrophe | Read 2026-12-18 with its roster: accepted, editors and one moderator, no staff (editorial tier); annotation 15700056 on the same page repeats it, and 30 sampled German pages carry no straight double quote |
| `G-ADLIBS` | [Ad-libs, annotation 9257397](https://genius.com/9257397) | Parentheses and initial capitalization for ad-libs | Reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier) |
| `G-REPEATS` | [Repeated sections, annotation 9290098](https://genius.com/9290098) | Type repeated lyrics instead of placeholders | Reviewed 2026-07-24; staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-08-12 (guidance catalog sourcing) |
| `G-LINES` | [Individual lyric lines, annotation 9257393](https://genius.com/9257393) | Split prose-like lyric transcription into lines | Reviewed 2026-07-24; staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-08-12 (guidance catalog sourcing) |
| `G-SFX` | [Sound effects, annotation 14949930](https://genius.com/14949930) | Surround sound effects with asterisks, not braces | Reviewed 2026-07-24; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier) |
| `G-CENSORED` | [Censored words, annotation 15237597](https://genius.com/15237597) | Use four asterisks for a censored word | Reviewed 2026-07-24; staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-08-12 (guidance catalog sourcing) |
| `G-QUOTES` | [Quotation marks, annotation 15594059](https://genius.com/15594059) | Song titles, explicit quotations, and words referred to as words | Reviewed 2026-07-27; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier) |
| `G-SYMBOLS` | [Symbols and special characters, annotation 30242624](https://genius.com/30242624) | Omit trademark and decorative symbols; spell out ampersands and degrees outside brand names | Reviewed 2026-07-27; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier) |
| `G-AS-SPOKEN` | [Transcribe as spoken, annotation 12332255](https://genius.com/12332255) | Preserve distinct pronunciation when readable; use omission apostrophes selectively | Reviewed 2026-07-27; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-12-18 after the 2026-10-28 edit (the rejected softened `of` is now written `o`, no convention changed) |
| `G-NON-ENGLISH` | [Non-English song header, annotation 11893156](https://genius.com/11893156) | Optional bracketed title header for non-English songs | Reviewed 2026-07-27; staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-08-12 (guidance catalog sourcing) |
| `G-INSTRUMENTAL` | [Instrumental songs, annotation 16427849](https://genius.com/16427849) | Use `[Instrumental]` as the lyric text on an instrumental track page | Reviewed 2026-07-27; re-read 2026-08-12 (guidance catalog sourcing); staff contributors confirmed 2026-08-10 (staff tier) |
| `G-ROMANIZED` | [Romanized lyrics, annotation 14835335](https://genius.com/14835335) | Host romanized lyrics on a separate page | Reviewed 2026-07-27; staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-08-12 (guidance catalog sourcing) |
| `G-TRANSLATIONS` | [Translations, annotation 14949891](https://genius.com/14949891) | Host lyric translations on a separate page | Reviewed 2026-07-27; staff contributors confirmed 2026-08-10 (staff tier); re-read 2026-08-12 (guidance catalog sourcing) |
| `G-STREAMING` | [Streaming version, annotation 14949792](https://genius.com/14949792) | The lyric page follows the streaming release; substantial video or album variants get their own page | Retrieved and reviewed 2026-08-12 (guidance catalog sourcing); staff tier |
| `G-REVERSED` | [Reversed lyrics, annotation 14913125](https://genius.com/14913125) | Transcribe reversed vocals as they sound, capitalized normally | Retrieved and reviewed 2026-08-12 (guidance catalog sourcing); staff tier |
| `G-YODELING` | [Yodeling and scatting, annotation 16912129](https://genius.com/16912129) | Dash yodel and scat syllables, comma between sections, bracketed fallback | Retrieved and reviewed 2026-08-12 (guidance catalog sourcing); editor-reviewed with no staff contributors (editorial tier) |
| `G-PLURALS` | [Pluralizing letters, annotation 33314316](https://genius.com/33314316) | Apostrophe-s pluralizes a single letter; longer abbreviations take a bare s | Retrieved and reviewed 2026-08-12 (guidance catalog sourcing); staff tier |

Every annotation's box reads "Genius Annotation" regardless of state, so a source's standing is
carried by its `authority` tier, decided by the unreviewed banner and by whether Genius staff
appear in the annotation's contributor roster; a page's own text carries staff standing only
under the track's verified badge (see the Guidance catalog section and `docs/guidelines.md`).
The performer-formatting annotation's roster includes Genius staff (confirmed 2026-08-10), so it
ranks `staff` alongside most of the How to Add Songs annotations.

Quotation context, whether text matches the recording, and whether a draft belongs on a translation
or romanization page cannot be inferred from the lyric string. These reviewed sources therefore
constrain existing diagnostics and page-level behavior rather than producing permanent checklist
warnings. The optional non-English title header is accepted as a first header instead of being
misreported as an unknown song part. Pronunciation-sensitive spelling alternatives are preview-only.

## MVP rule catalog

| Rule ID | Default severity | Detection | Fixability | Source |
| --- | --- | --- | --- | --- |
| `syntax.unbalanced-brackets` | Error | A section header whose opening bracket never closes, or a closed header with an uneven count of `[` and `]` | Safely insert the missing `]` when the header never closes; an uneven count inside a closed header is explained only | `G-SECTIONS` plus parser contract |
| `syntax.unbalanced-parentheses` | Warning | A parenthesis in a lyric line that never closes, or closes without opening | No fix; where the vocal ends is a judgment call | `G-ADLIBS` plus product safety |
| `syntax.unsupported-voice-markup` | Error | Performer differentiation uses tags other than supported `<i>` and `<b>` combinations | Preview only: the supported equivalent first where one exists (`<em>` as `<i>`, `<strong>` as `<b>`, `<b><i>` reordered as `<i><b>`), then removal | `G-SECTIONS` |
| `language.selection-mismatch` | Warning | Sufficient lyric text clearly matches a different language than the selected one | Explain only; local statistical estimate | `T-LANGUAGE-DETECT` |
| `section.header-missing` | Warning | A blank-line section contains lyrics but no section header | Opens the section-header picker for a reviewed localized name or a custom one. When a blank line separates the lines from the part above, the card also previews removing that blank line, which is the repair when they continue that part | `G-SECTIONS` |
| `section.header-empty` | Warning | A closed section header contains no song-part name, such as `[]` or `[: Ari]` | Opens the section-header picker; never a text fix. The chosen name is written between the existing brackets and the rest of the line, legend included, is left alone | `G-SECTIONS`, reviewed language source |
| `section.header-prose` | Warning | A whole line is a reviewed song-part name written as prose, such as `Verse 1:` or `CHORUS`, or a bare reviewed name leading a headerless section with lyrics beneath it | Safely replace the line with the bracketed header, using the reviewed spelling | `G-SECTIONS`, reviewed language source |
| `section.header-spacing` | Suggestion | A section header immediately follows preceding content without a blank line | Safely insert one matching line ending | `G-SECTIONS` as context; LyricLint readability preference |
| `section.extra-blank-lines` | Suggestion | More than one blank line separates two song parts | Safely delete the extra lines, keeping the first blank line exactly as it was written | `G-SECTIONS` as context; LyricLint readability preference |
| `section.header-language` | Warning | A recognized header conflicts with the selected lyric-language catalog or its reviewed capitalization. An English header whose part the selected catalog has no term for is accepted (`[Skit]` in German) | Safely normalize capitalization; preview a localized replacement | `G-SECTIONS`, reviewed language source |
| `section.localized-header-preference` | Suggestion | A header has a culturally preferred equivalent; Norwegian Chorus/Refreng depends on Pre/Post-Chorus sections | Safely replace the part name, including Norwegian pre/post translations | `G-LANG-PURPOSE`, reviewed language source, `G-NO-CHORUS` |
| `section.header-unrecognized` | Manual review | A bracketed header is absent from every reviewed header catalog and is not an optional first non-English title header or a documented built form: a Part with its Roman numeral (`Part II`, `Teil IV`), an instrument solo (`Guitar Solo`, German `Gitarrensolo`), the `Yodeling` and `Scatting` stand-ins, or French `Couplet unique` | Explain only; preserve the custom text | `G-SECTIONS`, reviewed language sources, `G-NON-ENGLISH` |
| `section.deprecated-hook` | Warning | A section uses the deprecated `[Hook]` name | Preview the selected language pack's canonical replacements for Chorus/Refrain structures, deduplicated when both use one name | `G-SECTION-HOOK`, reviewed language source |
| `section.immediate-repeat-spacing` | Warning | An exact song part is immediately repeated behind a blank separator or duplicate header | Safely retain both lyric copies under one header with no blank separator | `G-SECTIONS`, `G-REPEATS` |
| `section.unlinked-repeat` | Suggestion | A chorus, pre-chorus, or post-chorus appears two or more times without being linked, and at least two copies share enough of their words, or only one copy has words so far | Opens the link picker; never a text fix. Copies sung differently are offered too: linking ties only the words they share and keeps the differences | `G-SECTIONS`, `G-REPEATS` as context; LyricLint consistency preference |
| `section.verse-numbering` | Suggestion | A non-verse is numbered, a Part carries an Arabic number, a lone verse is numbered, a song with two or more distinct verses leaves a verse header unnumbered, or explicit verse numbers conflict | Preview number removal, addition, or correction; a Part's number becomes its Roman numeral, and a lone French verse becomes `Couplet unique`. Missing enumeration is one finding for the song whose fix numbers every verse in a single edit | `G-SECTION-NUMBERING` |
| `performer.header-required` | Suggestion | A multi-vocalist section has inline differentiation but its header does not yet name the voices | Remove performer formatting after a preview, never in a bulk fix; offered for sections that no longer need differentiation; the formatting-first stance is to keep it until the voices are known | `G-SECTIONS` |
| `performer.style-order` | Warning | Header voice groups do not use plain, italic, bold, bold-italic slot order | Preview the legend reorder, or the legend and body restyle, that shifts every group into slot order | `G-SECTIONS` |
| `performer.inline-mismatch` | Suggestion | A styled slot the section legend does not yet name, with one finding per slot, anchored on its first span; a section with no legend at all is `performer.header-required`'s finding | Opens the performer picker to name the voice in the section legend; never a text fix | `G-SECTIONS` |
| `performer.parenthetical-boundary` | Warning | A performer wrapper contains exactly one complete parenthetical, with both parentheses inside its formatting | Safely move the performer formatting inside the parentheses; parentheticals inside longer styled passages, including across lines, stay untouched | `G-SECTIONS` |
| `performer.redundant-markup` | Suggestion | Adjacent same-performer wrappers use more formatting markers than necessary | Safely merge the adjacent wrappers | `G-SECTIONS` |
| `performer.unused-legend-slot` | Suggestion | A clean section header declares a performer style absent from its lyrics | Safely remove the unused legend slot | `G-SECTIONS` |
| `performer.too-many-groups` | Warning | More than four distinct style groups occur, exceeding the documented four-slot format | Explain the source's context and options only | `G-SECTIONS` |
| `performer.line-label-forbidden` | Warning | A lyric line opens with a bracketed label that names a roster performer or one of their aliases, a single letter, or `All`, `Both`, `Together`, `Solo` or `Duet`, as in `[Ari] Hello there` | Preview removing the label and the space after it; the attribution then belongs in the section header's legend | `G-SECTIONS` |
| `performer.collective-identifier` | Warning | A section legend names a collective identifier such as `Both` or `All` instead of the artists | Preview writing the performer names out in the identifier's own style slot | `G-HEADER-COLLECTIVE`, `G-SECTIONS` |
| `spelling.standardized` | Suggestion | A reviewed non-preferred spelling occurs in a context where the preferred spelling is sufficiently certain. Left alone: `cause` as a noun or verb, a plural of a preferred form (`choppers`), and a form that is the selected language's own word, such as German, Spanish and Swedish `ey`, Portuguese `ei` and `clichê`, or Swedish `imma` | Safe for context-free entries, and for `cause` where it can only mean “because”; meaning- and pronunciation-sensitive entries use preview | `G-SPELLING`, `G-AS-SPOKEN` |
| `spelling.language-variant` | Manual review | With British English (`en-GB`) selected, the American `'til`; with American English (`en-US`) selected, a temporal `till` after `stay`, `wait`, `work`, `dance`, `sing`, `hold` or `keep`. Plain `en` selects neither variant, so nothing is flagged | No automatic fix; `till` has unrelated meanings | `G-SPELLING` |
| `spelling.texting-shorthand` | Suggestion | Written-only shorthand such as `idk`, `tbh`, `rn`, or `ur` stands where the sung words would stand. An initial inside a dotted form (`U.S.`) and `BC` after a year are left alone | Preview each expansion the shorthand can have, and for an initialism the capitalized acronym (`TBH`) as the last choice; never safe, because an artist may spell the letters out | `G-SPELLING`, `G-AS-SPOKEN`, `G-CAPS` |
| `quotes.typewriter` | Warning | Curly quotes, guillemets, low quotes, or a spacing acute accent beside a word occur in lyric text; in a Nordic language (`no`, `nb`, `nn`, `da`, `sv`, `is`, `fo`) any double quote that is not `«` or `»`, the straight `"` included; in German any double quote that is not `„` opening or `“` closing | Safe replacements for quote marks with known direction. A spacing acute accent previews a straight apostrophe. In Nordic languages and German, the rule uses open pairs and adjacent characters on the same line to preview the language's pair for straight or ambiguous double quotes; a German closing mark with nothing open on its line ends a quotation from a line above and is left alone. Lines with unsupported markup are excluded. | `G-TYPEWRITER`, `G-DE-QUOTES` (German) |
| `contraction.apostrophe` | Warning | In English lyrics, one of twenty contractions written with no apostrophe, such as `dont`, `cant`, `im`, `youre` or `thats`; the rule's lookup table lists all twenty. Spellings that are also words (`ill`, `well`, `were`, `its`) are outside the list, and a token that already opens with an apostrophe (`'im` for `him`) is left alone | Preview the apostrophe form, keeping the token's capitalization; `im` always becomes `I'm` | `G-CONTRACTIONS` |
| `grammar.english-pronoun-i` | Suggestion | The standalone first-person `i`, including common contractions, is lowercase. The tail of a stretched syllable (`Hi-i-i`) is not the pronoun | Preview capitalization because lowercase styling can be intentional | `G-CAPS` |
| `spelling.english-common` | Suggestion | A frequent misspelling such as `definately`, `tommorrow`, or `freind` occurs | Preview the standard English spelling | Reviewed Merriam-Webster and Cambridge sources |
| `spelling.norwegian-common` | Suggestion | A frequent spelling such as `desverre`, `nyskjerrig`, or `etterhvert` occurs, or the adverb `òg` is written with an acute accent | Preview the standard Bokmål spelling | `L-NO-COMMON`, `L-NO-ACCENT` |
| `spelling.german-common` | Suggestion | A frequent spelling such as `garnicht`, `bischen`, or `rythmus` occurs | Preview the standard German spelling | `L-DE-COMMON` |
| `grammar.spanish-contractions` | Suggestion | Lowercase `a el` or `de el` appears where Spanish contracts it | Preview `al` or `del`; capitalized proper names remain untouched | `L-ES-CONTRACTIONS` |
| `spelling.spanish-common` | Suggestion | A frequent word-division error such as `sinembargo`, `alomejor`, or `porfavor` occurs | Preview the standard separated form | `L-ES-COMMON` |
| `spelling.french-common` | Suggestion | A frequent spelling such as `acceuil`, `parmis`, `mourrir`, or phrase-gated `sa va` occurs | Preview the standard French spelling | `L-FR-COMMON`, `L-FR-LEXICAL`, `L-FR-DOUBLES` |
| `spelling.arabic-common` | Suggestion | A reviewed phonetic spelling such as `لاكن`, `هاذا`, or `انشاء الله` occurs | Preview only because dialect spelling can be intentional in lyrics | `L-AR-COMMON` |
| `spelling.japanese-common` | Suggestion | A greeting uses phonetic `わ`, or `づつ` occurs instead of `ずつ`, outside `たけづつ` and the `つつみ` compounds the cited page spells that way | Preview only because phonetic lyric styling can be intentional | `L-JA-COMMON` |
| `spelling.korean-common` | Suggestion | A frequent spelling such as `됬`, `웬지`, `오랫만`, or `설레임` occurs | Preview the standard Korean spelling | Reviewed National Institute of Korean Language sources |
| `symbols.special-characters` | Suggestion | A trademark sign (`™`, `®`) or a decorative star (`★`, `☆`) in any language. In English lyrics, also an `&` with a space on both sides and a `°`. A compact brand name keeps its symbol: `H&M`, `su:m37°` | Preview removing the trademark sign or star, replacing `&` with `and`, or replacing `°` with `degrees` | `G-SYMBOLS` |
| `text.invisible-characters` | Warning | A non-breaking, narrow non-breaking, figure, or zero-width space, a byte-order mark, or trailing whitespace occurs | Safely replace space-like characters with a normal space and remove the rest | `G-ADD-SONGS` plus product-safety hygiene |
| `text.multiple-spaces` | Suggestion | Two or more ordinary spaces occur between words on a lyric line | Safely collapse the run to one space | `G-ADD-SONGS` as context; LyricLint text-hygiene preference |
| `unknown.marker` | Warning | A parenthesized run of question marks (`(?)`, `(??)`) or a bracketed run of two or more (`[??]`, `[???]`) stands where `[?]` belongs | Safely replace the marker with `[?]` outside annotations and only when the replacement preserves performer tags | `G-UNKNOWN` |
| `unknown.improvised-marker` | Suggestion | A bare run of question marks stands as its own token where words would go, as in `I heard ??? tonight`, or a single `?` occupies the whole line | Preview replacement, because the same characters can be deliberate punctuation | `G-UNKNOWN` |
| `repeat.placeholder` | Warning | Text such as `[Chorus x2]` or `repeat chorus` substitutes for repeated lyrics | Explain only | `G-REPEATS` |
| `sound-effect.asterisks` | Warning | A recognized sound word (`laughs`, `sighs`, `screams`, `applause`, `gunshot`, `beep`, `money counter`, `door`, `phone`, `whistle`, `snap`, `music`) is wrapped in braces or square brackets on a lyric line, or stands alone as a closed section header without a legend, as in `{beep}` or `[Gunshots]`. Genius annotation brackets and unrecognized words in braces are left alone | Preview rewrapping the sound in asterisks, as in `*beep*` | `G-SFX` |
| `censored.mask` | Warning | A censored word keeps some of its letters beside an asterisk mask, such as `f***` or `sh*t`. A mask of asterisks alone is never flagged, whatever its length, and neither is a star-wrapped sound effect of one word or several, such as `*beep*` or `*cash register*` | Preview replacing the whole word with `****` | `G-CENSORED` |
| `adlib.parentheses` | Suggestion | A parenthesized ad-lib starts lowercase, or a trailing ad-lib carries a capital its position does not allow | Contextual fix previews; `, Ayy` at a line's end is wrong in either reading (lowercase if the lead's own line, parenthesized if a backing vocal), so the card offers both, while lowercase `, ayy` is valid exactly as written and is never flagged | `G-ADLIBS` |
| `adlib.separator` | Suggestion | Two or more recognized ad-libs run together with only whitespace between, as in `(Yeah yeah yeah)` or `(Uh huh)` | Preview a comma-separated or hyphen-joined run; ad-libs that double as ordinary words need a third before they count | `G-ADLIBS` |
| `capitalization.line-start` | Suggestion | In English and Norwegian lyrics, a line of two or more words starts with a lowercase letter. Left alone: a one-word line, a first word with a capital inside it (`iPhone`), an `e.e.` name, and the English pronoun `i`, which belongs to `grammar.english-pronoun-i` | Preview capitalizing the first letter, because stylization and a continued line can be right | `G-CAPS` |
| `capitalization.title-case` | Suggestion | Several lyric lines appear to capitalize nearly every word. A capital right after punctuation is not evidence, so a list of names is left alone, and a repeated word counts once | Explain only because names and intentional styling need review | `G-CAPS` |
| `punctuation.line-ending` | Warning | A lyric line ends in a comma or period, including before a closing quote or parenthesis. The period of an abbreviation stays: dotted initials (`U.S.`, `a.m.`, `Ph.D.`) and `Jr.`, `Sr.`, `Dr.`, `Mr.`, `Mrs.`, `Ms.`, `St.`, `Ave.`, `Blvd.`, `etc.`, `osv.`, `usw.` | Preview removal; ellipses are excluded | `APPLE-LINE-PUNCTUATION`, `G-QE-MARKS` |
| `punctuation.question` | Suggestion | A line opens with a strong English question construction (`What is`, `Where did`, `How can`, `Do you`, `Is it`) and the lead vocal lacks a question mark or exclamation mark. A mark inside a closing quote or Genius link counts. A comma, colon, semicolon or dash indicates a continuation. Left alone: a line that already holds a question mark, a question that takes its mark on the next line, a condition (`Were it not for you`, `Should you leave, I follow`), an instruction (`Do it again`), and a clause that is the subject (`What is mine is yours`) | Preview the question mark before trailing backing vocals, replacing a sentence period if present | `G-QE-MARKS` |
| `punctuation.doubled-exclamation` | Suggestion | Two or more exclamation marks in a row after a word, or after the quotation mark or parenthesis closing it. The fix also shortens the `¡¡` that opened it. A run standing on its own is left alone, because it can be a name | Preview a single mark, because a title or name can carry its own | `G-QE-MARKS` |
| `punctuation.dropped-word-dash` | Warning | A dropped word uses a double hyphen, a line ends on an en dash or hyphen that closes a cut-off word, an em dash is followed by a comma, or an em dash opens a contraction where the apostrophe belongs | Preview an em dash for the double hyphen or the line-ending dash, removal of the comma after an em dash, or an apostrophe in place of the em dash that opens a contraction (`'cause`, `'til`, `'em`, `'bout`) | `G-DASHES` |
| `punctuation.parenthesis-spacing` | Warning | A matched parenthesis sits flush against a letter or digit; stray marks belong to `syntax.unbalanced-parentheses` | Safe insertion of the missing space | `G-ADLIBS` plus product safety |
| `line.prose-density` | Suggestion | A very long prose-like line may contain several lyric lines | Explain only; no fixed character limit | `G-LINES` |
| `numbers.spell-out` | Suggestion | In English lyrics, a standalone digit from 0 to 10 stands where the word is sung. Left alone: money, times, percentages, dates, annotation IDs and compound numbers (`$5`, `5:30`, `5 a.m.`, `5%`, `5.5`, `2-5`, `1,000`, `#1`), the hour before `o'clock`, a height such as `5'9"`, a caliber (`9 mm`), the number of a name capitalized in the middle of a line (`Air Max 1`) unless a counted noun follows it, and the number in a song-part label written as a plain line (`Verse 1:`). A number above 10 is never flagged | Preview the spelled-out word, because delivery or a name can make the digit right | `G-NUMBERS` |
| `numbers.decade-apostrophe` | Suggestion | A decade-shaped number puts its apostrophe after the digits, as in `90's` | Preview the decade form and, where the token is genuinely two readings, the plain plural beside it | `G-NUMBERS`, `G-SPELLING` |

`syntax.unbalanced-brackets` is partly a product-safety rule. The source establishes the bracketed header form, while the parser establishes syntactic validity. Its explanation must not imply that Genius explicitly documents every malformed bracket case.

`syntax.unbalanced-parentheses` and `punctuation.parenthesis-spacing` are derivations in the same sense: the ad-lib guidance establishes parenthesized background vocals, and these two read the malformed cases off that convention rather than off an explicit Genius catalog. They split on matchedness so one character gets one finding: a stray mark is the balance rule's and is never offered a spacing fix, since it is likely a typo for its other half.

`numbers.decade-apostrophe` is a derivation as well: no verified page names decades, but the number-spelling and standardized-spelling sources establish that numeric and spelled forms follow standard English conventions, and the apostrophe-before-the-decade form is that convention. Both of its fixes are `preview`, because an apostrophe after the digits is occasionally a real possessive. The rule matches straight apostrophes only (a curly one is `quotes.typewriter`'s finding first), and every decade-shaped token carrying an apostrophe, right or wrong, is masked out of Harper's projection in `projectLyricsForHarper`: Harper tokenizes `'90s` as a number followed by a one-letter word and spell-checks the `s`, so the catalog owns those tokens outright.

`text.invisible-characters` is likewise a hygiene rule rather than a quotation of Genius guidance, and its character set is a closed list in `src/lib/core/invisible-characters.ts`. Two families are excluded on purpose and must stay excluded: the joiners `U+200C` and `U+200D`, which hold emoji sequences and Persian and Indic words together, and the bidi controls `U+200E`, `U+200F`, `U+202A`–`U+202E`, and `U+2066`–`U+2069`, which are load-bearing in the right-to-left documents this product preserves exactly. Adding a character to that list means deciding it is never intentional in any language LyricLint accepts.

`section.header-prose` normally requires more than a recognized part name alone on a line, because a lyric can be the single word `Chorus`. One of three marks has to be present: a trailing colon, a number, or capitals in a cased script. A bare reviewed name is decisive only when it leads a headerless blank-line section and has lyric lines beneath it; inside an existing headed section or alone without a body, it remains ambiguous. The rule converts to the bracketed form only; choosing a localized term afterwards remains `section.localized-header-preference`'s decision.

The language-specific grammar catalog is intentionally narrower than the language picker. The
first release covers only the languages with a reviewed language pack and favors mechanical,
source-backed forms over broad grammatical guesses.
Context-sensitive pairs such as Norwegian `og`/`å`, German `das`/`dass`, and general Japanese
particle choice remain out of scope until a parser can keep false positives acceptably low.

## Standardized spelling data

The spelling source is not a global search-and-replace table. Contextual exceptions must be modeled explicitly.

| Preferred | Non-preferred or alternate | Context |
| --- | --- | --- |
| `I'ma` | `I'mma`, `Ima`, `Imma` | General |
| `'cause` | `cause`, `cos`, `cuz` | `cuz` is allowed for cousin; `cause` for the noun and the verb |
| `okay` | `ok`, `O.K.` | General |
| `'til` | `til` | American English; British English uses `till` |
| `tryna` | `trynna` | General |
| `ayy` | `aye`, `ay` | General |
| `ho` | `hoe` | `hoe` remains valid for the tool |
| `though` | `tho` | General |
| `ya` | `yah` | `ya` means you/your; `yah` means yeah/yes |
| `y'all` | `ya’ll` | Typewriter apostrophe |
| `skrrt` | `skrt` | General |
| `Perc'`, `Perky` | `Perk`, `Percy` | Only when referring to Percocet |
| `bougie` | `boujee`, `boujie` | General |
| `shawty`, `shorty` | None | Follow pronunciation |
| `lil'` | `lil`, `li'l` | General |
| `woah` | `whoa` | General |
| `dog` | `dawg` | General |
| `chopper` | `choppa` | General |
| `oughta` | `oughtta` | General |
| `naive` | `naïve` | Genius preference |
| `cliché` | `cliche` | Genius preference |
| `alright`, `all right` | None | Both accepted |
| `a.k.a.`, `a.k.a.s` | `AKA`, `AKAs`, `A.K.A`, `A.K.A.s` | Use `A.K.A.` at line start |
| `GOAT`, `GOATs` | Dotted variants | General |
| `VIP`, `VIPs` | Dotted variants | General |
| `ASAP` | `A.S.A.P.` | Use `A$AP` for A$AP names |
| `cream` | `CREAM`, `C.R.E.A.M.` | Money; use `C.R.E.A.M.` for the Wu-Tang Clan song |
| `HAM` | `H.A.M.` | General |

Context-free replacements still require word boundaries, case handling, and tests around punctuation and literal HTML.

The linter also recognizes a curated set of unambiguous common misspellings of these reviewed
targets. These are stored separately from the source's explicit alternates so provenance stays
clear. Examples include `ey` → `ayy`, `yall` → `y'all`, `whoah` → `woah`, `bougy` → `bougie`,
`naieve` → `naive`, and missing punctuation in unambiguous initialisms such as `V.I.P` → `VIP`.
For selected longer, context-free entries, the linter also previews a correction when a token is
one insertion, deletion, substitution, or adjacent transposition away from the preferred form.
This fuzzy matching is deliberately opt-in rather than global: short forms, contextual entries,
and preferred words with common one-edit neighbours remain exact-match only. Nearby real words and
intentional lyric forms such as `hey`, `skirt`, `outta`, `boogie`, `Dogg`, and `shortie` remain
untouched.

## Language header data

The multilingual source currently contains more than sixty annotated languages. Each language annotation is its own review unit.

Initial reviewed subset:

| Semantic part | English | Norwegian |
| --- | --- | --- |
| Intro | Intro | Intro |
| Verse | Verse | Vers |
| Chorus | Chorus | Chorus with Pre/Post-Chorus; otherwise Refreng |
| Refrain | Refrain | Refreng |
| Pre-Chorus | Pre-Chorus | Pre-Chorus |
| Post-Chorus | Post-Chorus | Post-Chorus |
| Bridge | Bridge | Bro |
| Interlude | Interlude | Mellomspill |
| Instrumental | Instrumental | Instrumental |
| Outro | Outro | Outro |

The Norwegian chorus-family convention is community guidance (level 1), confirmed by the
supplied conversation with mektigemartin and linked to the Genius Norway forum thread
(`G-NO-CHORUS`). Keep `Pre-Chorus` and `Post-Chorus` in English. Their presence anywhere
in the document, including the recognized Norwegian variants awaiting correction, calls for
`Chorus`; without either, prefer `Refreng`. The linter corrects `prerefreng`, `pre-refreng`,
`førrefreng`, and `før-refreng` to `Pre-Chorus`, and `postrefreng`, `post-refreng`,
`etter-refreng`, and `etterrefreng` to `Post-Chorus`. In Norwegian, the language rule
localizes `Refrain` to `Refreng`, which follows the same conditional preference.
English-language documents keep `Refrain` distinct from `Chorus`.

LyricLint's curated Norwegian header aliases also map `Omkved` to `Refreng` (or
`Chorus` with Pre/Post-Chorus), `Avslutning` to `Outro`, `Åpning` to `Intro`,
`Bridge` to `Bro`, and `Interlude` to `Mellomspill`. These catches use the reviewed
replacement vocabulary without claiming that Genius explicitly lists every alias.

Do not assume every language translates every header. Some Genius language annotations explicitly prefer English headers or vary by genre. Preserve custom headers, send unrecognized names to manual review, and explain recommendations rather than blocking export.

The general performer source uses the phrase "too many vocalists" without a universal number. It explicitly mentions more than four only for multiple vocal samples. LyricLint warns when a fifth group exceeds the four available style slots, but its copy must not misquote that as a universal five-performer Genius ban.

## Reviewed guidance without a text-only diagnostic

- Quotation marks depend on whether a phrase names a song, quotes speech, or refers to a word.
- Pronunciation depends on the recording; the linter can only keep affected spelling fixes out of bulk fixing.
- `[Instrumental]` is already a recognized section name, but only song-page metadata can establish that the whole track is instrumental.
- Translation and romanization separation is page-level metadata, not a property of the canonical lyric string.

## Guidance catalog

`src/lib/guidance/` holds reviewed transcription conventions, the catalog behind the
`/guidelines/` pages and the assistant corpus's guidance section. The
contributor checklist for turning supplied guideline material into entries is
`docs/guidelines.md`. An
entry is one checkable claim in LyricLint's own words, never quoted Genius prose, under the same
source discipline as a rule: exact URLs or annotation IDs, verified dates, and human review of the
interpretation. The catalog is the conventions and the rules are the checks: an entry states its
convention whether or not the linter checks it, `relatedRuleIds` names the rules that check it in
whole or in part, and that one field is the two-way rule↔guideline mapping: the entry's meta line
draws it as "Checked by", and each named rule's page links back through `guidanceForRule`. Entries
may also claim the `lyriclint` advisory tier for conventions that are LyricLint's own preference
rather than anything a Genius source states; their cited sources are context, and their notes say
whose claim it is.

Every source declares an `authority` tier, and an entry claims the highest tier among the sources
that state it: `staff` > `editorial` > `external` > `community`. A topic landmark (the substantial
lookup a topic page draws beside its prose entries, the standardized-spellings table being the one
there is) claims its standing the same way, and its page draws the same tier-and-citation meta line
an entry's does. External
authorities (dictionaries, language academies, other platforms' lyric rules, tooling) rank below
Genius-accepted policy because they are authoritative about language, not about Genius. Promotion
is evidence, not an edit: raising an entry's tier means adding the confirming higher-tier source to
its `sourceIds`, which `guidance.test.ts` enforces structurally. Annotations whose acceptance is
not recorded in the table above sit at the conservative `community` tier until verified, because
low is the safe direction to be wrong in.

## Rule review checklist

Before enabling a rule:

1. Fetch or open the exact source.
2. Record the annotation ID and canonical URL.
3. Store a short paraphrase rather than a large copied passage.
4. Record retrieval date and content hash.
5. Identify exceptions and required context.
6. Decide whether the rule is mechanical, contextual, consistency-only, or manual review.
7. Add at least one valid, invalid, and ambiguous fixture.
8. Review every proposed automatic fix for text loss.
9. Confirm the diagnostic renders an accessible source link.
10. Increment the rule or rule-set version.
