# UX friction audit, December 18, 2026

Eight auditors each walked one area of the real workbench in a production preview of `60109e18`:
section linking past the first link, Review and diagnostics, the editor and shell, performers,
audio and timing, drafts and export, phone and touch, and the assistant and reference pages. The
first link was walked separately and became a design brief, which a second model (Gemini, called
Neon below) critiqued over two rounds.

Each task was done the way a new user would find it and the way an expert would, and counted in
presses, keys and screens scrolled. Desktop walks ran in headless Chromium at 1440x900, with
passes at 1100 and 900 wide and one in dark mode. The phone walk ran in WebKit at 390x664, plus
360x740, tablet sizes and landscape. The result is 115 numbered findings. 30 carry a High rating
(two of them High for Musixmatch work only) and 38 are rated S to fix. Twelve defects were
reported from two areas, so the number of distinct problems is closer to 100.

The findings describe the workbench at that commit. The ones fixed alongside this document are
listed under Fixed with this audit, and their rows are gone from the tables. Everything else is
open.

Two rounds of fixes have landed. The second, on December 19, took the twelve items What to fix
first listed at the time. Independent reviewers then read its changes, and what they found was
fixed in the same round, which ends at `70fe432e`. 71 findings remain in the area tables, six of
them rated High (one of those for Musixmatch work only). Six of the 71 are what is left of a
finding fixed in part, and each of those rows says what is left.

Four things matter most across the product.

1. **Text changes where the user is not looking, and nothing says so.** Typing over a shared line
   left the third chorus reading `Take  (Oh-oh)` (LINKEDGE-1, since fixed). The first `Replace`
   changed a line two screens above the view (SHELL-4, since fixed). One character typed in the
   original discarded an edited export (DRAFTS-1, since fixed). A timing mistake could not be
   undone, and `Ctrl+Z` after one removed a text edit somewhere else (MEDIA-1, since fixed).
2. **Decisions are made away from their evidence.** Linking was the worst case: three choruses
   were 2.7 screens of a 363px panel while the editor beside it showed none of it. Review was the
   most frequent case: the open card never showed the lyric it decides (REVIEW-1, since fixed).
   The linking review has since been rebuilt as one merged lyric in a dialog over the editor,
   described under Section linking.
3. **Undo and feedback stop at the editor's edge.** `Ctrl+Z` did nothing after a Review fix, a
   batch fix or `Replace all` (REVIEW-2, SHELL-3). Refusals and result messages are written, and
   then drawn only in a visually hidden region (SHELL-10). The undo keys, the shortcut refusals
   and the report after a fix are since fixed. The result of `Replace all` and a deleted draft
   still reach the hidden region only (SHELL-3, DRAFTS-12).
4. **Defaults pick the uncommon answer.** `chorus` then Enter wrote `[Pre-Chorus]` (SHELL-2, since
   fixed). A pre-pressed singer turned an ad-lib into a joint voice (PERFORMERS-2, since fixed).
   Linking prechecked the Intro and Outro from one entry and nothing from another (LINKEDGE-7,
   since fixed).

Finding ids, severities (High, Medium, Low) and efforts (S, M, L) are the auditors' own. The area
reports are `.audit/ux-audit/findings-<area>.md` (gitignored scratch), and the screenshots named
below are in `~/agent-shots/LyricLint/2026-12-18-ux-audit/`. Qualifiers such as "mocked service",
"read in code" and "inferred" are kept where a report did not see the thing happen.

## Fixed with this audit

| Finding                                                 | What changed                                                                                                                                              |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LINKEDGE-6, 7, 9, 11, 12, PHONE-1, PHONE-2              | The link review is one merged lyric in a dialog over the editor, the same from every entry and on a phone (see Section linking)                           |
| LINKEDGE-13 and LINKEDGE-14, in part                    | Linking three choruses and fixing the typo is 8 keys, not 97; one row per link with `Add …`; `Unlink all`. Their open parts are in the linking table       |
| PHONE-8 | After a review that changed lyrics, Linking shows the sentence, a jump to each changed line and `Undo`. In Write, while the caret is in a linked section, a 44px bar under the strip holds the section's name and a count that cannot clip (`Editing 3 choruses`). A tap opens the full label, `Edit linked sections together`, `Edit this section only` and `Manage linking`. Both formats draw the bar |
| LINKEDGE-1                                              | A typing run keeps the copies its first key reached, past a copy's own ad-lib too, and a line break typed at a line end lands at each copy's own line end |
| MEDIA-2 | The sync-mode rail draws. The line the next tap will write carries a pointer in its line-number cell, and the strip lists the run's keys: `Space` tap, `Backspace` take back, `Esc` pause, `Ctrl+Alt+S` stop. The list is not drawn on touch |
| PHONE-10, the field size                                | The performer picker's name field meets the 16px and 44px touch floors. It still takes focus on open                                                      |
| REVIEW-12                                               | The count badge's menu opens inside the sheet and closes on Escape                                                                                        |
| DRAFTS-4                                                | The text import form no longer promises a format switch                                                                                                   |
| REFERENCE-11                                            | `You are offline` appears only when the browser is offline; any other failed request says the assistant could not be reached                              |
| REVIEW-2, and SHELL-3 in part | `Ctrl+Z` and redo answer from anywhere outside a text field or an open dialog. Every fix leaves a receipt where it was pressed: what was applied (`Applied “Use [Verse 1]”.`), each changed line as a jump, and `Undo`. It sits at Review's foot for a fix pressed in Review and at the foot of the lyrics for a popover fix, has no timer, and past four lines folds the rest behind `and N more`. `Replace all` still reports to the hidden region only (SHELL-3) |
| SHELL-4 | A changed query or replacement scrolls the current match into view, and `Replace` on a match that is off screen reveals it; the next press replaces |
| REVIEW-4 | A resting pointer opens only its popover. Review keeps its open row and its scroll position |
| SHELL-10, and the chord in PERFORMERS-6 | A shortcut that refuses shows its reason as a toast as well as announcing it |
| SHELL-9 and DRAFTS-6 | With a mouse or trackpad the lyrics take focus after a page load, `Paste lyrics`, the sample, New, Open, a duplicate, a text import and a hand-off. After `Replace all` focus goes to the Find field, and Enter in the title returns to the lyrics. `F6` or `Ctrl+Alt+E` returns to the lyrics from anywhere, `Ctrl+Alt+N` starts a draft, one however long it is held, and `Ctrl+Alt+O` opens the saved list. Reopening the draft that is already open keeps a live selection. On touch nothing takes focus, so no keyboard is raised |
| SHELL-2, and PHONE-7 in part | A search in the header picker puts the header that was typed first: `chorus` writes `[Chorus]`, and `prechorus` writes `[Pre-Chorus]` where it wrote `[prechorus]`. Every letter returns Enter to that first row, and a row that slides under a resting pointer no longer takes it. A stanza worded exactly like a headed section opens on that header, marked `suggested`. The list keeps its height while it is searched, so the field no longer drops as letters are typed, and its rows are 44px on touch. The unfiltered list keeps the fixed song order |
| DRAFTS-1 | An edited export is kept when the draft changes. Opening Export brings the draft's later changes into the edited copy line by line and says so: `Updated 2 lines from your Genius draft.`, each line a jump, and `Undo`. A line edited on both sides keeps the export's wording and is asked about in the review rail (`Use the draft's wording`, `Ignore`) at each opening until answered, one line at a time, and among identical lines each question stays with its own line. A line either side added is kept. A draft that now holds another song leaves the edited export as it was, with a notice and `Start over`. No copy is kept while the output still reads as generated, and an edit typed just before leaving Export is recorded. `Start over` makes a fresh export, and the toolbar's Export button carries a dot described as `Edited copy kept` |
| LINKEDGE-2 | While the active section's header is not wholly in view, a bar pinned over the top edge of the lyrics names the section and carries the same scope label. A key that reaches differently is drawn as a keycap with its own reach (`Delete` `also edits Outro`). In the section holding the caret a solid underline marks words every copy shares, a dashed one words some share and a dotted one this copy's own. Both formats: in a Musixmatch draft the section's rule states the scope in place of `Linked`, and the bar appears while that rule is out of view. In a Genius draft the empty line below a linked section's last lyric states the scope before a key is typed there (`Typing also edits Chorus 2 and Chorus 3`, with `Backspace` and `Delete` drawn as `only this section`) |
| LINKEDGE-3 | A linked edit leaves a receipt at the end of the edited line: `Also changed Chorus 2 and Chorus 3`, a `Line N` jump per section, `Keep only here` (`Ctrl+Alt+H`) and `Undo`. It draws once per typing run, takes no focus and stays until the next edit elsewhere or until the links change under it, and undoing that change brings it back. It never names the section being typed in, and `Keep only here` leaves the other copies' headers as they were. A second run that reaches the same copies is announced again. Lines changed in other sections carry a dot and a semibold number in the gutter until the lyrics are copied or exported. The marks follow undo and redo and stay with their own line. Both formats |
| LINKEDGE-4 | In Musixmatch a tagged section's link reaches its own stanza only. An untagged verse below a chorus is never compared, mirrored, filled or overwritten. A link saved with the wider reach loads unchanged, and its passages past the stanza do nothing |
| LINKEDGE-5 | A Musixmatch draft finds its repeats. `Repeats without a tag` lists them (`Line 11 is similar to Chorus`) with `Tag as Chorus` in one press, tagged repeats are one set under `Available to link` with `Link` or `Review and link`, and Review suggests the link too. Sections are named `Chorus 1`, `Chorus 2`. The section rule shows `Link repeats`, and once linked a link button, the `Edit this section only` toggle and the word `Linked`. The review is the Genius dialog, tick boxes included. While the caret is in a linked section its rule states the scope in place of `Linked` (`Also edits Chorus 1 and Chorus 3`), and the pinned bar, the phone's bar, the three underlines, the receipt with `Keep only here` and the gutter marks are the ones a Genius draft draws. Where a Musixmatch link still behaves differently is under Left by the second round |
| MEDIA-1 | Every tap, stamp, nudge, cleared time, linked fill and `Delete line timings` is one undo step, and undoing one takes back no text. Undoing a text edit returns every time to the line it was on, after a merge, a split, a whole-song paste and a linked edit alike. In a draft started from a format card the open ± pair stays for the next press after a nudge |
| MEDIA-3 | In a run `Esc` only plays and pauses. Leaving is `Stop syncing`, timing the last line, or `Ctrl+Alt+S`. `Reconnect audio` no longer shows `Esc`, which the browser cannot honor there. Detaching the audio ends the run with no question, keeps the times and says `Sync stopped: the audio was detached.` `F8` is still named on the shortcuts page only |
| MEDIA-4 | A run stopped before its last line that replaced or cleared an earlier time leaves `N lines retimed` with `Keep new timing` and `Restore previous` in the sync control's place until one is pressed. While it stands `Ctrl+Alt+S` starts no run: it says `Choose Keep new timing or Restore previous before syncing again.` and moves focus to the question. `Restore previous` still covers a retimed line that was deleted and brought back by undo |
| MEDIA-5 | A run refuses anything typed into the lyric: nothing is written, the run continues, and `Stop syncing to type.` shows as a toast and is announced, once per burst of keys. That covers every key that would change the lyric, the copy-line keys (`Shift+Alt+Arrow`) included |
| MEDIA-6 | A linked fill says what it wrote in the strip, not in a toast: `Chorus 2: 3 lines timed from Chorus 1` with `Time by hand`. A copied time carries `~` until the tape has played half a second of its line or the time is rewritten, in a draft started from a format card too |
| SHELL-5 | A search that begins or ends on a letter or digit matches whole words (`1 of 10`), and `Include 8 inside other words` counts the rest in. `ma'am`, `y'all` and `o'clock` are whole words (`c'mon` still splits), and a match never cuts an emoji (`👍` does not find `👍🏽`). A search typed in lower case writes each replacement in its match's capitals: `Hold` to `Wait`, each word of `New York` to `Los Angeles`, and `HOLD` to `WAIT` only where the rest of its line is in capitals (`NOW HOLD ME`). `I said STOP right now` takes `halt`, and a line that is only `STOP` takes `Halt`. Enter in an empty `Replace with` changes nothing, and `Replace` and `Replace all` agree on a name in a header. `Replace all` is still one undo step |
| SHELL-1 and DRAFTS-2 | The toolbar never scrolls sideways. Copy and Export keep the trailing edge and the title truncates. Between 56rem and 78rem a draft whose Export draws folds Undo, Redo, the language and Compare into `Document`. Under 62rem the output buttons drop their glyphs, and under 56rem a mouse-driven window uses two rows |
| PERFORMERS-1 | Typing an existing performer's name over a name in a header changes that header only and says so: `Kito is already a performer, so only this header changed.` A new name renames everywhere and leaves a receipt beside the header until the next edit elsewhere: `Renamed Jun to June in 2 other headers.`, `Undo` and `Only this header`. Taking a rename back gives each header its own spelling back. A character composed through an input method is a step of the rename, and a typed joint of roster performers reassigns that header only (`Kito & J` is still a rename in progress). A performer named in one header is renamed the same way: the roster follows the name with no receipt, and no spelling typed on the way is left behind as a performer |
| PERFORMERS-2 | One press on a performer replaces whoever was lit. A joint voice is the `Together` switch, or a press with Shift, Ctrl or Command |
| PERFORMERS-3 | Over a linked section the picker's last row names every section the answer changes (`Also changes Chorus 2 and Outro`) and holds `Only this section`, which then says which sections stay as they are |
| PERFORMERS-4 | `Ctrl+Alt+P` with a bare caret, or `Assign voices` on a phone with nothing selected, asks `Who sings Verse 3?` and writes the header. The first of two questions offers `Whole section`. A card that asks about a whole section opens above or below that section's lines |
| PERFORMERS-12 | A cut or copied ad-lib keeps its singer, so pasting it restores the name in the header in the same undo step. The singer rides in the clipboard itself, so it crosses drafts and a reload. A cut or copy with nothing selected takes the caret's line when that line has voices |
| REVIEW-1 | The open card draws the flagged lyric line with its diff |
| REVIEW-10 | A row with several places lists each place with its diff and a tick, and `Apply to all N` beside the leading fix writes exactly the ticked lines in one step. Lines a section link ties share one tick, and the row says so (`Linked lines change together: 2 and 10; 3 and 11.`). A linked copy the row does not list is written too, and the row counts and names it (`Line 9 is not listed here…`). The list and its ticks are in the card only, not the popover or the phone, whose batches write linked copies as well |
| PHONE-5 | Each row of the phone's Review list shows the flagged line, and a link row names its section (`Chorus, 3 copies`). The source name moved into the open finding |
| REVIEW-3 and PHONE-6 | Hovering or focusing `Fix N issues automatically` draws the whole batch in the lyrics and frames the rows it settles, and its note counts what it settles (`in 8 of 45 decisions`). After the press the receipt gives the count and the lines with `Undo`, and an emptied strip reads `Nothing left to fix automatically.` A phone gets the receipt and no preview |
| REVIEW-6 | A card fix for a line that is off screen scrolls to it first and writes on the next press. Every press asks again whether the line is in view, and a press that only scrolled keeps focus on its button. `Ctrl+V` of a whole song, and its undo or redo, scrolls the lyrics to the leading finding and leaves the caret where it was. That scroll is withdrawn once every check has answered with nothing to show |

The pattern sections below still cite these ids where they were instances of a pattern.

The rows from DRAFTS-1 down, and what the PHONE-8, MEDIA-2, REVIEW-2 and SHELL-9 rows gained,
landed in the second round. Each was walked by its builder in a production preview. Five
independent reviewers then read the round's changes, and the fixes for what they found are in
these rows too. The whole unit suite (349 files, 5042 tests) and the whole end-to-end
suite (221 passed, 1 skipped) pass on `70fe432e`. Its screenshots and recordings
are in `~/agent-shots/LyricLint/2026-12-19-fix-first/`. What that round saw and left, what the
review found, and where the round chose differently from this audit, is under Left by the second
round.

## Patterns that recur across areas

Eight failures account for most of the 115 findings. A finding can sit under more than one.

| Pattern                                                    | The decision that covers it                                                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A change lands out of view and nothing reports it          | One visible receipt for any action that changes text beyond the place acted on; refusals go through `report`  |
| The evidence is not where the decision is                  | Draw the lyric and its diff inside the surface that holds the button                                          |
| Undo does not reach the actions most worth undoing         | Bind undo at the window outside text fields; put timing writes on the editor's history                        |
| Defaults depend on the route, or pick the uncommon answer  | A surface computes its starting state from the document, the same from every entry                            |
| The keyboard loop breaks at its busiest moments            | Focus returns to the lyrics after any action that removes its own control; a key keeps one meaning            |
| One concept has several names                              | One wording pass against a glossary, and one owner for section names                                          |
| Narrow widths and floating surfaces cover what is needed   | Copy and Export are the last controls to leave; a floating surface opens clear of the text it is about        |
| A Musixmatch draft shows less than a Genius draft          | The Musixmatch draft shows the same evidence, or says in place that it does not                               |

### A change lands out of view and nothing on screen reports it

A key or a press changes text that is not on screen, and the screen shows no trace. Typing `s`
in a linked chorus changed lines 17, 33 and 43 with no mark and no message (LINKEDGE-3).
`Fix 8 issues automatically` rewrote lines 5, 8, 11, 15 and 43 with only a screen-reader
announcement (REVIEW-3). An assignment in Chorus 1 rewrote the Outro's header while the note named
only Chorus 2 (PERFORMERS-3). One tap timed four lines and reported it in a 2 second toast
(MEDIA-6). All four are since fixed.

In ten findings the right sentence already exists and is drawn only in the visually hidden live
region. Four examples:

- `Select lyric text before assigning performers.`
- `Performer assignment blocked: too many groups.`
- `Fixed 2 issues automatically. 5 decisions left.`
- `Deleted Paper Maps.`

The first and the third are since drawn on screen: a bare caret now asks who sings the section,
or refuses in a toast where there is no header to write, and the batch fix leaves a receipt.

Instances, changes out of view: LINKEDGE-1, LINKEDGE-3, LINKEDGE-4, LINKEDGE-8, LINKEDGE-11,
LINKEDGE-14, REVIEW-3, REVIEW-6, SHELL-4, SHELL-5, SHELL-13, PERFORMERS-1, PERFORMERS-3,
PERFORMERS-7, PERFORMERS-12, PERFORMERS-14, MEDIA-4, MEDIA-5, MEDIA-6, DRAFTS-1, DRAFTS-8,
PHONE-6, PHONE-8. Still open: LINKEDGE-8, LINKEDGE-14, SHELL-13, PERFORMERS-7, PERFORMERS-14 and
DRAFTS-8. The rest are fixed.

Instances, spoken only: SHELL-10, SHELL-12, PERFORMERS-1, PERFORMERS-6, REVIEW-3, MEDIA-5,
DRAFTS-8, DRAFTS-12, PHONE-6, and the key legend in LINKEDGE-2. Still open: SHELL-12, DRAFTS-8,
DRAFTS-12, and in PERFORMERS-6 the fifth voice group and `Already plain text`. The rest are
fixed.

One fix, in three parts:

- Route every refusal and result message that goes only to `announce` today through the shared
  `report` path (toast plus announcement) that the start tray's refusals already use. SHELL-10
  rates it S, and `AGENTS.md` already requires it ("Refusals must be visible and announced").
- Give any action that changes text beyond the place acted on a receipt: what changed, where (each
  section or line a jump), and Undo, drawn where the key or press happened and kept until the next
  edit. Four sources propose it separately: LINKEDGE-3, REVIEW-3, PHONE-6
  (`Fixed 2 on line 53. Undo`) and Neon's second round (`Updated line 34` with `Undo`, cleared on
  the next edit, never on a timer). LINKEDGE-3's wording adds the opposite action:
  `Also changed Chorus 2, Chorus 3 · Keep only here`.
- Never apply a change to a line that is out of view without revealing it first (SHELL-4,
  REVIEW-6).

The second and third parts are built. A linked edit, a Review fix, the batch fix, a header rename
and an export update each leave a receipt with Undo, and `Replace` and a card fix reveal their
line before they write. The first part is open for the spoken-only findings listed above and for
`Replace all` (SHELL-3).

### The evidence is not where the decision is

The button is in one place and the words it acts on are in another. In the linking review all the
evidence is in the 363px panel and the 940px editor contributes line numbers to jump to
(LINKEDGE-9). In Review the words are 650 to 900px to the left of the card that decides them
(REVIEW-1). The performer picker's second question sits on top of the lines it asks about
(PERFORMERS-4). A line's time is 547px from the line (MEDIA-9). The first three are since fixed.

Instances: LINKEDGE-2, LINKEDGE-9, LINKEDGE-12, REVIEW-1, REVIEW-7, REVIEW-10, PERFORMERS-3,
PERFORMERS-4, PERFORMERS-9, MEDIA-9, DRAFTS-7, DRAFTS-13, SHELL-8, PHONE-1, PHONE-5, PHONE-8,
PHONE-12, REFERENCE-5, REFERENCE-8. Still open: REVIEW-7, PERFORMERS-9, MEDIA-9, DRAFTS-7,
DRAFTS-13, SHELL-8, PHONE-12, REFERENCE-5 and REFERENCE-8. The rest are fixed.

One fix: draw the lyric, with its diff, inside the surface that holds the button. Two surfaces
already do. The phone's open finding puts the lyric excerpt and its inline diff directly above the
card, and the Review and phone auditors both point to it. The merged-lyric dialog does the same
for linking. Bringing the phone's excerpt to the desktop card covers REVIEW-1 and is the base
REVIEW-10 and PHONE-5 build on. All three are built. The others are placements of the same kind:
the scope inside the picker (PERFORMERS-3, built too), the time beside the words (MEDIA-9), each
tag beside its stanza (DRAFTS-13), the difference list docked beside the editor (DRAFTS-7), the
addressed sections on the assistant's link card (REFERENCE-8).

### Undo does not reach the actions most worth undoing

`Ctrl+Z` is bound in the editor alone. After a fix pressed in a card or a popover, after
`Fix all 2`, the bulk fix and `Replace all`, focus is somewhere else and the key does nothing
(REVIEW-2, SHELL-3). Timing changes are outside the history, so `Ctrl+Z` after a run removes a
text edit made earlier, possibly off screen (MEDIA-1). The toolbar Undo skips a title rename, a
performer add and an ignore, and never names the step it will take (SHELL-6). The first two are
since fixed.

Instances: REVIEW-2, SHELL-3, SHELL-6, MEDIA-1, MEDIA-4, DRAFTS-1, DRAFTS-12, REFERENCE-15. Two
smaller cases appear in the flow tables: a reload drops the undo history, and reading the shortcut
list in the same tab leaves Undo disabled on return (SHELL-11). Still open: SHELL-6, DRAFTS-12,
REFERENCE-15 and the two smaller cases. The rest are fixed. What is left of SHELL-3 is a report,
not an undo.

One fix, in three parts. Bind undo and redo at the window when focus is not in a text field, the
way `Ctrl+F` and `Ctrl+.` already are (S, covers REVIEW-2 and SHELL-3). Put timing writes on the
editor's history, one step per tap, nudge or clear (M, covers MEDIA-1 and gives MEDIA-4 a way
back). Name the step on the Undo control (M, SHELL-6). The first two parts are built and the
third is open.

What already works here must not move: one undo reverts a link, an unlink, an applied wording, a
whole `Replace all`, and a performer assignment with its mirrored copies.

### Defaults depend on the route, or pick the uncommon answer

The same surface opens in a different state depending on how the user arrived. Linking opens with
five sections checked from the Linking tab and one from the Review finding (LINKEDGE-7, PHONE-2),
and unchecking a member unlinks it under one heading and leaves it linked under another
(LINKEDGE-6). After a fix, "next" follows severity order until a row is hand-picked and line order
afterwards (REVIEW-5). The toolbar paste leads to the first card with its line in view; `Ctrl+V`
did not (REVIEW-6, since fixed). The linking cases are fixed by the dialog.

Elsewhere the default is the rarer answer. The header picker highlighted `Pre-Chorus` for the
query `chorus` and always opened on `Intro` (SHELL-2 and PHONE-7, since fixed). The performer
picker pre-pressed the current singer, so choosing the ad-lib's singer wrote a joint voice
(PERFORMERS-2, since fixed). The audio picker focuses YouTube, the opt-in source, and puts the
local file last (MEDIA-12).

Instances, by route: LINKEDGE-6, LINKEDGE-7, PHONE-2, PHONE-11, REVIEW-5, REVIEW-6, PERFORMERS-11,
PERFORMERS-15, SHELL-8. Still open: PHONE-11, REVIEW-5, PERFORMERS-11, PERFORMERS-15 and SHELL-8.

Instances, uncommon answer: SHELL-2, PHONE-7, PERFORMERS-2, PERFORMERS-10, MEDIA-4, MEDIA-12,
REVIEW-13, DRAFTS-4. Still open: PERFORMERS-10, MEDIA-12, REVIEW-13 and the focused field in
PHONE-7.

No single change covers these. One rule does: a surface computes its starting state from the
document, the same from every entry, and the highlighted row, the pressed chip and the primary
button are the answers most often right. The Musixmatch tag card already passes (one key per type,
a default taken from an identical stanza), and SHELL-2 names it as the pattern for the Genius
picker. The linking redesign applies the rule to membership.

### The keyboard loop breaks at its busiest moments

`PRODUCT.md` promises a keyboard-friendly workspace. Focus is outside the lyrics after paste,
sample, `Replace all`, a title rename, New, Open, import and every reload, and the lyrics are then
6 to 14 Tabs away (SHELL-9, DRAFTS-6, since fixed). A picker opened by the pointer loses the
keyboard at its second question (PERFORMERS-11).

Some keys change meaning with focus or mode. `Alt+Shift+↓` steps decisions in the panel and
duplicates a lyric line in the editor (REVIEW-8). `Esc` played and paused at rest and ended a sync
run (MEDIA-3, since fixed). `Ctrl+Shift+L` pressed to leave the local mode turns it on for another
section (LINKEDGE-10).

Some keys are missing or undisclosed: none opens linking for the caret's section (LINKEDGE-13),
nudges a time (MEDIA-7) or changes speed (MEDIA-13). The drafts menu had none either (DRAFTS-6)
and now opens on `Ctrl+Alt+O`. About forty shortcuts exist and the workbench names a handful
(SHELL-11, PERFORMERS-10).

Instances: SHELL-9, SHELL-11, DRAFTS-6, DRAFTS-11, PERFORMERS-10, PERFORMERS-11, REVIEW-8,
MEDIA-2, MEDIA-3, MEDIA-7, MEDIA-13, LINKEDGE-10, LINKEDGE-13. Fixed: SHELL-9, DRAFTS-6, MEDIA-2
and MEDIA-3. The rest are open.

One fix, in three parts. Any action that removes its own control hands focus to the lyrics, and
one key returns to the lyrics from anywhere (S, SHELL-9 and DRAFTS-6; desktop only, so a phone
keyboard is never raised). A shortcuts sheet inside the workbench, rendered from
`src/lib/docs/shortcuts.ts` (M, SHELL-11). One meaning per key across focus and mode (REVIEW-8,
MEDIA-3, LINKEDGE-10). The first part is built, with `F6` or `Ctrl+Alt+E` as the key, and so is
`Esc` in the third. The second part is open.

### One concept has several names

| Concept                   | Names seen                                                                                                    | Findings                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| The thing being edited    | `'scribe`, `transcription`, `draft`, `Document`                                                               | DRAFTS-9, REFERENCE-13             |
| An item in Review         | decisions, issues, diagnostics, findings                                                                      | REVIEW-14, REFERENCE-13            |
| Giving a line a time      | sync, time, anchor, tap                                                                                       | MEDIA-14                           |
| The local editing mode    | `Edit this section only` and four other wordings                                                              | LINKEDGE-10                        |
| Who sings                 | performer, voice, slot                                                                                        | PERFORMERS-15                      |
| `Export`                  | an editable copy in the other format, a `.txt` download, the project file                                     | DRAFTS-9, PHONE-13                 |
| A section's name          | `Chorus 2` in Linking, `Chorus · section 4` in Musixmatch, `4. Verse` in Performers, `Chorus` in a fill toast | LINKEDGE-5, PERFORMERS-13, MEDIA-6 |
| Managing a link           | `Edit linked sections`, `Manage linking`, `Manage Chorus 2`, `Sections to link` over an existing group        | LINKEDGE-6, LINKEDGE-7             |
| The other side of Compare | `Baseline`, `the page`                                                                                        | DRAFTS-7                           |

Also in this pattern: PERFORMERS-9 (a joint voice joined with a comma in one place and `&` in
another) and REFERENCE-10 (clause, source scope and clause ids shown to readers).

Two names in the section-name row are since fixed: a Musixmatch draft names its sections
`Chorus 1`, `Chorus 2` as Linking does (LINKEDGE-5), and so does the notice a linked fill leaves
(MEDIA-6). `4. Verse` in Performers is open (PERFORMERS-13).

One fix: a single wording pass against a glossary, with one noun per object and one owner for
section names so Linking, Performers, the fill toast and Musixmatch print the same name. Each
instance is rated S. The cost is the docs and tests that pin the current strings (DRAFTS-9), and
`docs/subsystems/docs.md` already rules "'scribe, never draft" (REFERENCE-13).

### Narrow widths and floating surfaces cover or push out what is needed

Under 78rem the toolbar scrolled sideways with a hidden scrollbar and Copy left the window
(SHELL-1, DRAFTS-2, since fixed). The action tray covers lyric text and grows over a selection
(SHELL-7). The YouTube video floats over timestamps and, at 1100, over lyric lines (MEDIA-10). The
header picker opens on top of the lines it is about (SHELL-8), as the performer picker's second
step did (PERFORMERS-4, since fixed). On a phone with the keyboard open, fixed chrome leaves five
lines of lyrics (PHONE-3).

Instances: SHELL-1, SHELL-7, SHELL-8, DRAFTS-2, MEDIA-10, MEDIA-15, REVIEW-11, REVIEW-12,
PERFORMERS-4, PERFORMERS-9, PHONE-3, PHONE-4, PHONE-12, PHONE-14, REFERENCE-12. Fixed: SHELL-1,
DRAFTS-2, REVIEW-12 and PERFORMERS-4. The rest are open.

Two rules cover them. Copy and Export are the last controls to leave the toolbar: SHELL-1 and
DRAFTS-2 both propose pinning the output group and letting the title truncate. A floating surface
opens clear of the text it is about or takes reserved space (SHELL-7, SHELL-8, MEDIA-10,
PERFORMERS-4), and a position row stays pinned while its list scrolls (REVIEW-11, PHONE-4). The
first rule is built. The second holds for the performer picker's section questions; the pinned
scope bar is laid over the lyrics on purpose (see Left by the second round).

### A Musixmatch draft shows less than a Genius draft

After linking, a Musixmatch draft had no link control, no scope label and no local-word underline
in the editor, and linking had no discovery (LINKEDGE-5). A tagged section silently ran on to the
next tag (LINKEDGE-4). Both are since fixed: a linked Musixmatch section states which copies the
next key reaches, draws the underlines and leaves the receipt, as a Genius section does. Voices
assigned in a Musixmatch draft are left out of `Copy Musixmatch` and nothing says so
(PERFORMERS-14). `Read the guide` from a Musixmatch 'scribe opens a page marked Genius
(REFERENCE-3), and the Musixmatch guide's entries have no examples (REFERENCE-10).

Instances: LINKEDGE-4, LINKEDGE-5, LINKEDGE-12 (the Musixmatch case was read in code),
PERFORMERS-14, DRAFTS-7, REFERENCE-3, REFERENCE-10. Related, for a Genius draft headed to
Musixmatch: Export sits behind a switch (DRAFTS-5, PHONE-13) that a format card can turn off
(SHELL-13). Fixed: LINKEDGE-4, LINKEDGE-5 and LINKEDGE-12. The rest are open.

This list is a floor. The Review and phone auditors did not walk a Musixmatch draft. In one place
Musixmatch leads: its tag card is the pattern SHELL-2 asks the Genius picker to copy.

One decision covers it: whatever a Genius draft shows about links, sections and platform, the
Musixmatch draft shows too (LINKEDGE-5), or says in place that it does not (PERFORMERS-14). For
links it now does. Where a Musixmatch link still behaves differently from a Genius one is under
Left by the second round.

### One defect reported from two areas

| Defect                                                     | Reported as              |
| ---------------------------------------------------------- | ------------------------ |
| Toolbar pushes Copy and Export off the window under 78rem (fixed) | SHELL-1, DRAFTS-2 |
| `chorus` then Enter wrote `[Pre-Chorus]` (fixed)           | SHELL-2, PHONE-7         |
| `Ctrl+Z` dead after a panel fix, a batch or `Replace all` (fixed) | SHELL-3, REVIEW-2 |
| Focus falls to the page after draft and paste actions (fixed) | SHELL-9, DRAFTS-6 |
| `Ctrl+Alt+P` with a bare caret refuses invisibly (fixed) | SHELL-10, PERFORMERS-6 |
| Linking entries preselect differently (fixed) | LINKEDGE-7, PHONE-2 |
| The linking review is screens long (fixed) | LINKEDGE-9, PHONE-1 |
| Linked scope sits on a header that is off screen (fixed) | LINKEDGE-2, PHONE-8 |
| The bulk fix reports nothing visible (fixed) | REVIEW-3, PHONE-6 |
| The guide's workbench link lands on the second-tab notice  | REFERENCE-4, PHONE-9     |
| Export is absent from a default Genius draft               | DRAFTS-5, PHONE-13       |
| The edited object has several names                        | DRAFTS-9, REFERENCE-13   |

## What to fix first

The twelve items this list held on December 18 are fixed and are under Fixed with this audit.
Four items had left the list before them: the half-edited linked copy (LINKEDGE-1), the linking
review, the hover that moved the Review panel (REVIEW-4), and the header picker that wrote
`[Pre-Chorus]` for `chorus` (SHELL-2).

What follows was next in line. It is ranked as before: by how often a transcriber pays the cost
times how bad it is when they do, with silent changes to lyrics first whatever their frequency.
Severity and effort are the auditors', copied from the area tables. The order across areas is
this document's judgment. Item 1 is the silent one.

| #   | Problem | Direction | Findings | Effort |
| --- | ------- | --------- | -------- | ------ |
| 1 | A typo fixed by hand leaves words that read the same silently unlinked, and the way back is three presses inside Manage | Offer the reconnection where and when a local edit makes the words match again, and count unlinked matches in the overview | LINKEDGE-8 (Medium) | M |
| 2 | On a phone, a finding's `All findings` button and its pager were scrolled above the pane's top edge in 5 of 7 opens | Pin the back and pager row to the top of the decision pane and let only the card scroll under it | PHONE-4 (High) | S to M |
| 3 | With the phone keyboard open, 147px of fixed chrome leaves 5 lyric lines, and 1 in landscape | Collapse the title and Copy rows while the editor has focus, put Copy on the title row, and draw the time column only in sync mode or once a line has a time | PHONE-3 (High) | M |
| 4 | Guide search needs every typed word to match: 12 of 46 Genius phrasings returned nothing, and `how do I write numbers` returns the exception | Rank by how many words match and drop words that match nothing, and add the everyday aliases | REFERENCE-1 (High) | M |
| 5 | Whether the assistant can read the 'scribe is shown and changed only in a new chat's empty state, and after one Deny a later draft question was refused without asking (mocked service) | An always-visible status line above the composer with its control, `Ask again` on the receipt, and `Remembered for this 'scribe` under Allow and Deny | REFERENCE-2 (High) | S to M |
| 6 | `Edit this section only` is drawn on one header line and has five names, and `Ctrl+Shift+L` from another linked section turns the mode on there instead of ending it | Show the mode at the editor's edge while it is on, make the key end it from anywhere first, and use one name | LINKEDGE-10 (Medium) | S |

LINKEDGE-10 is rated S and can land alone.

Two other findings rated High stay open and are outside the list. `Read the guide` from a
Musixmatch 'scribe opens a page marked Genius (REFERENCE-3, High for Musixmatch work only). And
`Replace all` still reports its result to a hidden region only, which is what is left of SHELL-3.

## Section linking

The owner's words: "I find it really hard to link sections with the current UI because it's so
hard to see conflicts." This section covers the first link, which the design brief walked, the
options weighed for it, what was built, and the LINKEDGE findings that remain.

### What the old flow cost

Measured at `60109e18` on the sample song at 1440x900: three choruses with one typo (`to` for
`too`), two ad-libs and one rewritten last line, plus an Intro and Outro that share two lines with
the chorus. The Linking panel was 363px wide beside a 940px editor.

- The detail screen's contrast button was `Link 5 sections`, and it linked without showing one
  difference. `Review differences` was the quiet button. Each row said `≠ Differs` and nothing
  about what or how much (`linking-03-detail-chorus.png`).
- `Review differences` on the three choruses was 2.7 screens of the panel, in five difference
  cards (`linking-09-three-choruses-choices-tall.png`).
- The one rewritten line was split across two cards (`don't` or `I won't`, then `me` or `you`), so
  a hybrid line was one inconsistent press away.
- The approach picker (`What would you like to do?`) sat below every card, the choices unlocked
  only after it, and the apply button sat above them.
- By keyboard, linking three choruses was 26 keys, and linking them and fixing the typo was 97.
- With all five candidates left checked, `Difference 3` became three whole lines per chorus, all
  highlighted, with the typo inside it (`linking-07-per-difference-tall.png`).
- At scale: six choruses with four differences were 2.4 screens. A 16-line chorus with three
  one-word differences was 2.0 screens while the editor showed those 16 lines with none of the
  three places marked.
- On a phone the comparison was 5.8 screens of a 446px pane, 14.7 in landscape. The task was 9
  taps and about nine screens of scrolling: five down to the approach buttons, 1.6 back up to the
  typo, two down to apply.
- The three entries disagreed: the Review finding opened with the peer unchecked and the primary
  button disabled, the Linking tab prechecked Intro, Outro and a verse that only contains the
  hook, and unchecking a member unlinked it under one heading and kept it linked under another.

### Root cause

The comparison was organized by difference, drawn as word-level fragments in the narrow panel, and
computed across every checked section at once. That discarded the lyric's line order, so the
reader rebuilt which chorus says what for each card. It split one line into two decisions. It
collapsed when a short Intro was checked. And it stayed hidden unless the quiet button was
pressed.

Neon's diagnosis agreed and re-ranked the brief: "the interface destroys the song's structure and
forces visual diffing through fragmented, regrouped cards that collapse whenever a shorter section
is included." It put the over-eager candidates first, because the all-checked default was the
first screen a user saw.

The LINKEDGE walk adds that the two halves of the feature split their evidence in opposite ways.
While reviewing, the evidence was in the panel and the editor contributed line numbers. While
editing, the only evidence was one line of 12px text beside a header, and the panel said nothing
about the caret. The redesign answers the first half. The second half (LINKEDGE-2, LINKEDGE-3) is
since fixed in both formats: the scope stays at the editor's edge when the header or the section
rule scrolls away, and a linked edit leaves a receipt.

### Options explored

Three concepts were drawn as static mocks over the real workbench before anything was built, and
a fourth was argued without a mock.

| Option                                             | Verdict     | Why                                                                                                                                                                                                                         | Mock                                                           |
| -------------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| One column per section in a dialog                 | Rejected    | Lines already wrap at 400px columns with three choruses, six choruses are unreadable, shared lines repeat in every column, and a phone would need a different component                                                     | `mock-a2-columns-chosen.png`, `mock-a3-columns-six-long.png`   |
| One merged lyric in a dialog over the editor       | Chosen      | Lines every copy shares are drawn once; a differing line is a stack of its distinct wordings with the sections that sing each. Identical copies collapse into one row, and the same component is a full-screen phone sheet  | `mock-b1-merged-open.png` to `mock-b4-merged-six-long.png`     |
| A step bar in the editor, one difference at a time | Rejected    | It hides the overview. An expert scans four visible differences faster than stepping through them; Neon's phrase for a stepper is that it "replaces a scanning problem with a keyhole problem"                              | `mock-c1-stepbar.png`                                          |
| Link first, raise differences as Review findings   | Rejected    | It turns intended variations into warnings to dismiss, which `PRODUCT.md` rules out; it adds every variation to the Review count; and it never shows the copies compared at one glance                                      | not mocked                                                     |


The owner's first idea was a pop-up over the editor that shows the conflicts by default. Both
dialogs are that idea, and the columns are its most literal form. Neon reached the merged lyric on
its own in round one, before seeing the mocks. It also weighed folding the other sections away
inside the editor so the choruses stack, and rejected it because three 16-line choruses do not fit
on one screen.

The mock letters (a columns, b merged lyric, c step bar) are not Neon's round-one letters (A
merged lyric, B columns, C findings, D fold, E a stepper in the panel).

### Decisions settled with Neon

Round two governs where the rounds differ. Neon withdrew three of its round-one proposals after
seeing the mocks: radio rows with a `Keep separate` state, count suffixes such as `(2)`, and a
`Match all to` select. Every decision below is built unless it says otherwise.

- **A native modal dialog**, 832px wide on desktop and a full-screen sheet on a phone. Replacing
  the editor sheet in place was rejected because Escape there toggles playback and the dock would
  stay live beside an uncommitted change. The transport keys (`F7`, `F8`, `F9`) stay live while
  the dialog is open. A play control per wording row was left for later, because a collapsed row
  maps to two timestamps. Not built.
- **A toggle per wording.** `Use` at rest, `Using` with a check when chosen, pressed again to
  release, in a fixed-width slot. The lyric row itself is not a button.
- **Never "everywhere".** With a short Intro checked the same row reads `Not in Intro & Outro`,
  and the two contradict.
- **Names up to three sections, then counts.** `Chorus 1 & 3`, then `5 choruses` or `5 sections`.
- **No intent labels, no pre-selected wording, no majority emphasis.** The majority is often the
  wrong side: a mishearing written once, pasted twice, then fixed in one copy by ear. Lines stay
  in song order.
- **One unit per lyric line.** A rewritten line is one difference.
- **Same-kind sections checked, similar ones offered unchecked** on their own `Also similar:`
  row. A same-kind section with unrelated lyrics is listed unchecked and says `Different lyrics`.
- **No offer to add a missing line.** That is an edit for the editor.
- **No "match all to one section".** One press per differing line does the same and shows each
  change.
- **The same dialog manages an existing link.** Title `Linked choruses`, members checked,
  unchecking one queues its unlink, `Unlink all` at the end of the membership row, `Done` when
  nothing changed, and a primary button named for the commit (`Change 1 line`, `Add Intro`,
  `Unlink Chorus 3`, `Apply changes`).
- **`Review and link`**, because the toolbar already has `Compare`. Identical sections get `Link`
  and link at once with no dialog. A linked group keeps `Manage`. The panel keeps only the
  overview, with one fact per group (`3 choruses, 4 lines differ`).
- **Confirmation in place, not only a toast.** Neon put `Updated line 34` on the linked group.
  Built at the top of the Linking tab instead, where it is in view whichever group changed: the
  outcome sentence (`Linked 3 choruses. Changed 1 line.`), a jump to each changed line and
  `Undo`, kept until the next edit. A toast with `Undo` says the same. A link that changed no
  lyrics is announced and draws nothing.
- **Second in Neon's order:** the `All N lines` and `M differences` filter (built, offered from
  eight lines up), `Ctrl+Enter` to commit and arrow keys between wordings (built), in-editor cues
  for linked editing (built in the second round, see Fixed with this audit) and audio ergonomics
  inside the dialog (not built).

The riskiest assumption, in Neon's words, is "that transcribers can resolve conflicts while a
modal dialog covers the editor and isolates them from audio playback". `behind` against `beneath`
in the sample's pre-chorus cannot be settled by reading. The agreed answer is to leave such a line
unchosen and settle it after linking. Playback can be started and stopped with the transport keys
while the dialog is open, but no control in the dialog plays a given line.

### What was built

One native modal dialog over the editor, opened from the Linking tab, a header's link button and
a finding's `Manage linking`, with the same content from each. It shows the checked copies as one
lyric: a line every copy shares is drawn once, and a differing line stacks its distinct wordings
with who sings each and the differing words marked. `Use` on a wording previews the change in the
other wordings as deletions and insertions, and nothing is written until the one button at the
bottom, which names the whole press. A Musixmatch 'scribe gets the same dialog. At first it opened
from `Manage` with membership fixed. Since the second round it has its tick boxes and opens from
the panel, the section rule and the Review finding. The contract is
`docs/subsystems/section-links.md`.

| The sample task: link three choruses and fix the typo | Before                                          | After                                                        |
| ------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------ |
| Keys                                                   | 97                                              | 8 (`Enter`, `Shift+Tab` twice, `↑` three times, `Enter`, `Ctrl+Enter`) |
| Pointer presses                                        | not counted                                     | 3 (`Review and link`, `Use`, `Change 1 line and link`)        |
| Height at 1440x900                                     | 2.7 screens of a 363px panel                    | The whole review in a 832x502 dialog, no scrolling            |
| Phone, 390x664                                         | 2575px in a 446px pane, about 9 screens scrolled | One 1149px sheet (1.7 screens) with the title and action pinned |
| What starts checked                                    | Five sections, one or none, by entry            | The three choruses from every entry                           |
| After the change                                       | A toast                                         | A sentence, a jump per changed line and `Undo`, until the next edit |

Checked on a production preview of the final build:

- The walk above by keyboard and by pointer, in light and dark, at 1440x900, at 390x664 in WebKit
  and at 360x740. No console errors, no horizontal overflow, and `Use` keeps its box (84px wide)
  when it becomes `Using`.
- One `Undo`, from the Linking tab or the toast, returned the lyrics to the pasted text byte for
  byte and removed the link.
- `F8`, `F9` and `F7` played, skipped and rewound a local file with the dialog open. Escape closed
  the dialog and left playback alone.
- Focus returned to the opener after Escape, `Close`, `Cancel` and a press outside, and went to
  the view's own control on a phone when the opener was gone.
- The Musixmatch `Manage` review: no tick boxes, one line changed, a toast with `Undo`, and one
  undo restored the text. (The tick boxes came with the second round.)
- `e2e/linking.spec.ts` (6 tests) and `e2e/mobile-workbench.spec.ts` (16 tests, WebKit) pass
  against that build.

An independent reviewer then read the three linking commits and ran the real engine in Node:
about 5,000 random reviews (documents, existing links, ticks, choices and fills) with no lost
lyric, no broken link record and no undo that failed to restore, and about 9,000 typing runs. It
found five defects, all fixed:

- The receipt's `Undo` checked the lyrics alone, so after a later step that left them reading the
  same (a link made or removed, a letter typed and deleted) it took that step back and left the
  review's rewrite standing. The receipt now holds the editor's undo depth and retires while any
  later step stands.
- Another link ticked on its own offered `Link 3 choruses` and ended in an error. That press is
  disabled, with `These 3 choruses are already linked.` beside it.
- Three ways a typing run could leave a copy with part of an edit: typed in the copy that holds
  an ad-lib of its own (the others got `Take me h`), typed over a line only one copy held (the
  rest of the run landed in another copy), and retyped after an undo (it reached fewer copies).
  A fourth, found by the typing fuzzer while fixing those: text typed on an emptied trailing line
  sent the copy's later lines to the other copies.

A second model (Sol) was meant to review the same range. Its run never started on this machine,
so that review did not happen.

Not checked: a real screen reader, a real phone and its keyboard, a real input method (one
composed character is covered by a test), songs past six sections or 16 lines, and whether a
transcriber unfamiliar with the old flow reads the stacked wordings as intended. No one but its
builder has used it.

### Findings that remain

| ID          | Severity                      | Problem                                                                                                                                                                                                                  | Direction                                                                                                                                                         | Effort | Evidence                                                                                 |
| ----------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| LINKEDGE-8  | Medium                        | A typo fixed by hand leaves words that read the same silently unlinked (`Only this section`); the way back is three presses inside Manage                                                                                | Offer the reconnection where and when a local edit makes the words match again, and count unlinked matches in the overview                                        | M      | `linkedge-15-living-after-typo-fixed-by-hand.png`, `linkedge-95-undo-reconnect-preview.png` |
| LINKEDGE-10 | Medium                        | `Edit this section only` is drawn on one header line and has five names, and `Ctrl+Shift+L` from another linked section turns the mode on there instead of ending it                                                     | Show the mode at the editor's edge while it is on, make the key end it from anywhere first, and use one name                                                      | S      | `linkedge-28-local-caret-elsewhere.png`, `linkedge-29-local-shortcut-other-section.png`  |
| LINKEDGE-13 | Low (was Medium)              | No key opens the link review for the section the caret is in; the keyboard route is the Linking tab or tabbing to the header's link button                                                                               | Bind a key that opens the review on the caret's section                                                                                                           | S      | `.audit/ux-audit/findings-linkedge.md`                                                   |
| LINKEDGE-14 | Low                           | A paste that replaces a linked section's header drops that member with no notice                                                                                                                                         | A visible notice when a paste removes a member, with Undo                                                                                                         | S      | `linkedge-112-groups-overview-after-paste.png`                                           |

LINKEDGE-13 and LINKEDGE-14 are what is left of two findings the redesign mostly closed. Their
severities here are this document's, not the auditor's.

What stays open after the redesign:

- The editing half: LINKEDGE-8 and LINKEDGE-10. LINKEDGE-2 and LINKEDGE-3 are fixed in both
  formats. Neon's sticky strip is the pinned bar, and the one faint dotted underline LINKEDGE-2
  found is now three: solid for words every copy shares, dashed for words some share, dotted for
  this copy's own.
- Cases beside LINKEDGE-1 that its fixes left alone. A run now reaches a copy whole from either
  side of an ad-lib typed under `Edit this section only`. It still divides in two variants: when
  the ad-lib was typed and then deleted, the copy reads the same as the others but takes the first
  key only (`T`), and when the caret leaves the line and comes back in the middle of the rewrite,
  the second run stays out of that copy, which the scope label says. A line break typed at the end
  of a copy's own ad-lib line stays local, which its scope label says. Deleting a copy's own line
  and typing on the blank line appends the text to the other copies' matching line, as the label
  says it will. In Musixmatch a continuing key still stops at an ad-lib's edge; that was read from
  the code, not walked. The scope label there is read from the planner that writes the edit, so it
  names only the copies the key reaches.
- After a review that changed a line is undone and redone, the stored link holds one extra empty
  position. The lyrics are identical; the reviewer's fuzzer found it and it is not fixed.
- Musixmatch: LINKEDGE-5 is fixed, and a linked Musixmatch section states its scope and leaves a
  receipt. Four ways it still behaves differently from a Genius section are under Left by the
  second round.
- The same consequence reached from another area: the assistant's link card (REFERENCE-8). The
  performer picker's scope (PERFORMERS-3), the linked fill (MEDIA-6) and the phone scope notice
  (PHONE-8) are fixed.
- Smaller things the second round saw in linked editing and left alone are under Left by the
  second round.
- A second link of the same kind (two choruses that differ from the first pair) is offered as its
  own set and the first link as one unchecked box. That was read from the model, not walked.

## Review and diagnostics

Walked with a 58-line song (45 decisions in 57 places) and a 149-line one (68 decisions). Cleaning
the first to zero took 54 presses on the new-user path.

| ID        | Severity      | Problem                                                                                                                                                                                                | Direction                                                                                                                                              | Effort | Evidence                                                              |
| --------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | --------------------------------------------------------------------- |
| REVIEW-5  | Medium        | After a fix, "next" follows severity order until a row is hand-picked, then line order: `Fix all 2` on row 5 led to row 19 and scrolled 1216px                                                         | Offer the order as a visible choice (`By severity` or `By line`) and lead in the order drawn                                                           | M      | `review-14-fixall-row.png`, `review-16-fixall-after.png`              |
| REVIEW-7  | Medium        | Rows read identically (nine titled `This lyric line starts with a lowercase letter.`; 19 of 68 rows share a title), and a collapsed row hides whether it is one press, a choice or typing              | Group for display by rule and message, and spend the collapsed row's second line on the flagged words and the fix label                                | M      | `review-51-long-scrolled.png`                                         |
| REVIEW-8  | Medium        | `F2` does nothing a second time until `Escape`; the taught `Alt+Shift+↓` duplicates the current lyric line when focus is in the lyrics (58 lines became 59)                                            | One pair of next and previous keys that works from the lyrics, the popover and the panel                                                               | S to M | `review-37-f2-stuck.png`, `review-logs/keys.log` (C)                  |
| REVIEW-9  | Medium        | `Ignore` on a `4 places` row ignored one place while its toast named the rule; no rule can be switched off, so a 16-place row is 16 presses in every draft                                             | Label the scope (`Ignore this place`, `Ignore all 4`) and offer a rule-wide switch that is restorable from the footer                                  | M      | `review-19-ignore-after-1.png`                                        |
| REVIEW-11 | Medium        | In a 5688px list nothing of the header stays in view; with Suggestions off the tab badge fell from 44 to 17, and the words saying 27 are hidden sit after the last row                                 | Pin one compact line (position, chips as counts, a jump to the open row) and show the badge as `17 of 44`                                              | S      | `review-51-long-scrolled.png`, `review-44-filter-suggestions-off.png` |
| REVIEW-13 | Low to Medium | `[Chorus x2]` made three rows that disagree, one a warning whose only action is `Ignore`; `Choose header` on `(Intro)` left `(Intro)` standing as a lyric line                                         | One row per header line owned by the most specific rule; give the placeholder row a route; let the picker replace a parenthesized part name            | M      | `review-59-chorus-x2-placeholder.png`, `review-58-header-picked.png`  |
| REVIEW-14 | Low           | Toasts use rule-family names (`Ignored “Section headers: header missing”.`), and one count is `decisions`, `issues` and `diagnostics` by surface                                                       | Have the toast repeat the card's sentence or the flagged words, and use `decisions` and `places` wherever a count shows                                | S      | none cited                                                            |

Confidence is High except REVIEW-13 (the auditor did not read why each rule fires) and REVIEW-14,
both Medium.

REVIEW-1, REVIEW-2, REVIEW-3, REVIEW-6 and REVIEW-10 are fixed, with REVIEW-4 and REVIEW-12 before
them. Of what is left, REVIEW-5 was seen again in the second round: after a fix on a hand-picked
row of the long song the list still scrolls about 2100px to the next finding.

## Editor and shell

Walked at 1440, 1100 and 900 wide: structuring a raw paste, typing a song, find and replace,
discovery without docs, the dock, Preferences, undo, and keyboard-only use.

| ID       | Severity | Problem                                                                                                                                                                                              | Direction                                                                                                                                                 | Effort                           | Evidence                                                                                       |
| -------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------- |
| SHELL-3 | High | What is left: after `Replace all` the bar's status reads `No matches`, and `Replaced 10 matches.` goes to the hidden region only, with no Undo beside it. In the Find field `Ctrl+Z` is the field's own undo. `Ctrl+Z` outside text fields and the receipt after a card fix or the bulk fix are fixed | Say `Replaced 7` after `Replace all`, with Undo | S | `shell-search2-01-after-replace-all-keyboard.png` |
| SHELL-6  | Medium   | Toolbar Undo skipped a performer add and a title rename and emptied the document instead; the control never names the step                                                                           | Name the step on the control (`Undo typing`); put title, roster and ignore on the stack, or keep each action's own Undo until the next action             | M for the label, L for one stack | `shell-undo2-02-undo-across-tools.png`                                                         |
| SHELL-7  | Medium   | The action tray covers lyric text, and a selection grows it from 166 to 341px over the words selected; at 1100 it hides everything past about character 34 of the row                                | Move `Selection language` beside the selection so the tray keeps one width, and give the sheet a top inset equal to the tray                              | S to M                           | `shell-widths-1440-02-selection-under-tray.png`, `shell-widths-1100-02-selection-under-tray.png` |
| SHELL-8  | Medium   | `[+]` inserts at the stanza's start, above the caret's line, or above the line just typed, under one title (`Section header`), on a card that covers up to 13 lines of the stanza                    | Title the card with its target, make the end of a section's last line start the next section, and anchor the card beside the stanza                       | M                                | `shell-structure-05-picker-inside-headed-section.png`, `shell-typing-03-header-at-line-end.png` |
| SHELL-11 | Medium   | About forty shortcuts exist and the workbench names a handful; the list is at `/docs/shortcuts/`, four presses away in the same tab, and coming back leaves Undo disabled                            | A shortcuts sheet inside the workbench rendered from `shortcuts.ts`; Undo and Redo tooltips with their keys; answer `Ctrl+H` and `Ctrl+S`                 | M                                | `shell-prefs-06-shortcuts-page.png`, `shell-search-04-goto-line-panel.png`                     |
| SHELL-12 | Medium   | A collapsed dock hides its count from sighted users, reopens on `F2` with the same finding also drawn as a popover, and is forgotten on reload                                                       | Collapsed stays collapsed: `F2` answers with the popover alone, the toggle carries a visible count, and the choice persists                               | M                                | `shell-dock-09-collapsed.png`, `shell-dock-10-collapsed-f2.png`                                |
| SHELL-13 | Low      | Pressing the already-chosen Genius card on a new draft switches `Musixmatch tools` off everywhere                                                                                                    | A format card sets the switch only while no value has ever been stored                                                                                    | S                                | `shell-prefs-04-after-genius-card.png`                                                         |
| SHELL-14 | Low      | The picker writes `[Verse]` then `[Verse 2]`, and Review then raises `This verse should be numbered 1`                                                                                               | When the picker writes `Verse 2`, number the earlier bare `Verse` in the same undo step and say so                                                        | S                                | `shell-structure-05-picker-inside-headed-section.png`                                          |

Confidence is High except the roster part of SHELL-6 (Medium, seen in a draft started by typing).
In SHELL-11 the browser's own handling of `Ctrl+H` and `Ctrl+S` is inferred from the page not
preventing them.

Four of the fourteen were High: the toolbar under 78rem (SHELL-1), the picker's ranking (SHELL-2),
a window-level undo (SHELL-3) and revealing a match before replacing it (SHELL-4). All four are
fixed, apart from the report after `Replace all` that SHELL-3's row keeps. SHELL-5, SHELL-9 and
SHELL-10 are fixed too. The fastest structuring path found was the Review-led loop (`Ctrl+.`,
Enter, letters, Enter), which nothing teaches.

## Performers

Walked with an untagged 35-line duet, the same song pasted with Genius legends, an 83-line song
with a four-voice chorus, a linked copy and a Musixmatch draft. Attributing the duet by pointer
took 36 presses, 10 of them overhead: 4 to clear the selection Apply leaves behind and 6 to
unpress a pre-pressed singer.

| ID            | Severity | Problem                                                                                                                                                                                             | Direction                                                                                                                                                                 | Effort                                                | Evidence                                                                             |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| PERFORMERS-5  | Medium   | After Apply the passage stays selected, so the next drag inside it selected nothing, twice in a row; a coarser synthetic drag moved a character                                                     | Collapse the selection to the end of the passage once an assignment has applied                                                                                           | S                                                     | `performers-21-selection-kept-after-apply.png`                                       |
| PERFORMERS-6 | Medium | Refusals are spoken only: a fifth voice group (Apply closes as if it worked) and `Already plain text`; the picker has no route to clear a section's singer. The chord with a bare caret now asks who sings the section (fixed) | Keep a blocked card open and say why; make "nobody" a real answer (`Clear section singer`) | S to M | `performers-156-fifth-voice-refusal.png`, `performers-51-unassign-section-dead-end.png` |
| PERFORMERS-7  | Medium   | Removing a performer used in four headers asks the same bare confirm as an unused one, then draws the two-singer Chorus in the remaining singer's solo color                                        | Drop the confirm for an unused performer; state the consequence in the armed row; never draw a joint voice with an unresolved member as the remaining member              | S for the copy and the unused case, M for the drawing | `performers-84-remove-armed.png`, `performers-85-removed-in-use.png`                 |
| PERFORMERS-8  | Medium   | Renaming Jun to the existing name Kito made two identical roster rows and `[Chorus: Mara L. & Kito, <i>Kito</i>]`                                                                                   | When Save matches another performer, answer in the row: `Kito already exists. Merge Jun into Kito`, or keep editing                                                       | S                                                     | `performers-64-rename-to-existing.png`                                               |
| PERFORMERS-9  | Medium   | At rest a single-voice line's singer is a 4px color bar; a joint voice takes a color on no roster row, a rename recolors, and the hover label joins a joint voice with a comma                      | A short name tag at the first visible line of each gutter run; keep a color through a rename; list joint voices in the roster; write joint labels with `&`                | M                                                     | `performers-154-long-gutter-hover.png`, `performers-22-all-attributed.png`           |
| PERFORMERS-10 | Medium   | `Ctrl+Alt+P` and the starting point are disclosed only inside a collapsed `How to assign voices` in the Performers tab                                                                              | Draw `Assign voices` in the tray while the selection is assignable, with the chord in its tooltip; open the help while the roster is empty                                | S to M                                                | `performers-02-performers-panel-empty.png`                                           |
| PERFORMERS-11 | Medium   | A picker opened by the pointer loses the keyboard at the second question: Escape, Enter and typing did nothing                                                                                      | Once a key is pressed inside the card, the card owns focus for the rest of the flow, including the remount                                                                | S                                                     | `performers-161-step-two-focus-lost.png`                                             |
| PERFORMERS-13 | Low      | `Performers by section` numbers sections by position, so `4. Verse` means `[Verse 2]`; its entries are not links                                                                                    | Show the header's own name and make each entry jump to its section                                                                                                        | S                                                     | `performers-156-fifth-voice-refusal.png`                                             |
| PERFORMERS-14 | Low      | In a Musixmatch draft nothing says the voices stay out of `Copy Musixmatch`; they surface only in `Export to Genius`                                                                                | State the destination in the panel and build the by-section list from the retained voices                                                                                 | S                                                     | `performers-134-mxm-adlib-assigned.png`, `performers-135-mxm-export-genius.png`      |
| PERFORMERS-15 | Low      | One pair of questions has five wordings and two orders, and the same thing is a performer, a voice and a slot                                                                                       | One noun and one pair of questions, asked in the same order from both routes, each naming its section                                                                     | S to M                                                | `performers-186-review-route-step-one.png`, `performers-187-review-route-step-two.png` |

Confidence is High except PERFORMERS-14 and PERFORMERS-15 (Medium) and the moved character in
PERFORMERS-5 (Low, synthetic drag only).

PERFORMERS-1, PERFORMERS-2, PERFORMERS-3, PERFORMERS-4 and PERFORMERS-12 are fixed. That covers
the two commonest cases, an ad-lib by the other singer and a section sung by one person, and the
silent one, a retyped name that renamed other headers. The duet was not counted again afterwards.
PERFORMERS-5 is rated S and removes 4 of the 36 presses it took.

## Audio and sync

Walked with a 25 second silent fixture and two public YouTube links. This build offers YouTube by
link and a local file only.

| ID       | Severity | Problem                                                                                                                                                                                                 | Direction                                                                                                                                                         | Effort                                               | Evidence                                                                         |
| -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| MEDIA-7  | Medium   | Correcting a late stamp is pointer-only on 13px targets, the nudge never plays the result, and the column shows whole seconds                                                                           | Make a nudge replay from just before the new time, and add caret-line nudge keys in the `Ctrl+Alt` family                                                         | M                                                    | `media-20-gutter-adjusting.png`                                                  |
| MEDIA-8  | Medium   | Nothing flags a time that is out of order, a line left untimed (no "of 30"), or timings made against a file that was then replaced                                                                      | Show the remainder on the sync control (`Sync lyrics · 23 left`), land on the first gap, mark a reversed cell, and say so once when audio is replaced             | S to M                                               | `media-24-gutter-out-of-order.png`, `media-32-replaced-audio.png`                |
| MEDIA-9  | Medium   | A line's time sits 547px from the line at 1440 and 1019px with the editor expanded                                                                                                                      | Set the column at the end of the text measure instead of the sheet edge                                                                                           | M                                                    | `media-39-w1440-expanded.png`                                                    |
| MEDIA-10 | Medium   | The floating YouTube video covers 5 time cells at 1440 and the right half of four lyric lines at 1100, and cannot be moved                                                                              | Give the video reserved space (the top of the dock column or a docked row), or at least a corner switch                                                           | M                                                    | `media-49-youtube-video-covers.png`, `media-50-youtube-video-1100.png`           |
| MEDIA-11 | Medium   | After a reload the time column has zero width until `Reconnect audio`, and speed is back at 1x                                                                                                          | Draw the time column read-only whenever the draft has timings, and remember speed per draft                                                                       | S to M                                               | `media-34-reload-no-handle.png`, `media-36-reload-pending-handle.png`            |
| MEDIA-12 | Medium   | The only audio entry is one unlabeled 28px tray icon; the Song panel offers no audio; the picker focuses YouTube and puts the local file last                                                           | An `Add audio` row at the top of Song; lead Song with the song block once audio exists; order the picker file first                                               | S                                                    | `media-04-note-button-hover.png`, `media-05-picker-open.png`                     |
| MEDIA-13 | Low      | Speed and loop have no key, and a speed choice leaves focus on the select                                                                                                                               | Add slower and faster keys, return focus to the editor after a speed choice, and offer a one-key replay loop                                                      | S                                                    | `media-10-loop-started.png`                                                      |
| MEDIA-14 | Low      | One idea has four words: sync, time, anchor, tap                                                                                                                                                        | Use "time" for a line (`Time this line`, `Remove time`) and keep "sync" only for the run                                                                          | S                                                    | none cited                                                                       |
| MEDIA-15 | Low      | On a phone `Stop syncing` (202x44) sits beside `Tap` (157x44), no control takes the last stamp back, and the time column takes 91 of 390px                                                              | Let `Tap` take the full row, move `Stop syncing` up beside the speed control, and add `Undo last`                                                                 | S                                                    | `media-57-phone-sync-3-taps.png`                                                 |

Confidence is High except MEDIA-9, MEDIA-14 and MEDIA-15 (Medium, MEDIA-15 on one pass) and the
severity of MEDIA-12 (Medium).

MEDIA-1 to MEDIA-6 are fixed. A timing mistake can be taken back with undo, and `Esc` no longer
throws the user out of a run. MEDIA-7 and MEDIA-8 now head the table: a late stamp is corrected
by pointer only, and nothing flags a line left untimed.

## Drafts and export

Walked first run, five drafts, switching, search, delete, copy, export, compare, reload, a second
tab, import and backup.

| ID        | Severity | Problem                                                                                                                                                                                               | Direction                                                                                                                                                         | Effort                        | Evidence                                                                              |
| --------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------- |
| DRAFTS-3  | Medium   | The first keystroke fixes the format for good; the cards do not return on Backspace or Undo, and remaking the draft is 6 presses that drop the title and 10 section tags                              | Keep the format fixed and add `Duplicate as Musixmatch` (or `as Genius`); say `fixed once you start writing` in the tray                                          | M                             | `drafts-05-firstrun-cleared-after-char.png`, `drafts-74-misc-remade-as-musixmatch.png` |
| DRAFTS-5  | Medium   | The start tray promises Export, and a default Genius draft has none: the route is Preferences and a switch, 5 presses to the clipboard the first time                                                 | One `Export` control on every populated toolbar that opens all outputs; `Musixmatch tools` governs only the tag and the Musixmatch panels                         | M                             | `drafts-04-firstrun-one-char.png`, `drafts-20-export-preferences-tools-switch.png`    |
| DRAFTS-7  | Medium   | `Compare` does not say with what, needs a pasted Genius page, shows a merged diff with no legend, and closes on every difference visited                                                              | Name it `Compare with Genius page`, dock the difference list beside the editor with next and previous keys, and add one legend line                               | M                             | `drafts-30-compare-first-open.png`, `drafts-36-compare-diff.png`                      |
| DRAFTS-8  | Medium   | `Import backup…` shows nothing but a reload and doubles every draft already present; the twins are identical rows                                                                                     | Match incoming drafts first (`3 already here, 0 new`, default `Skip the ones already here`), show a visible count, and mark imported rows                         | M                             | `drafts-75-misc-backup-import-feedback.png`, `drafts-76-misc-menu-long.png`           |
| DRAFTS-9  | Medium   | One object is a `'scribe`, a `transcription`, a `draft` and a `Document`; `Export` means an editable copy, a `.txt` download and a project file                                                       | One noun; Copy is always the clipboard, Download is always a file, Export is only the other-format copy                                                           | S for wording, M with DRAFTS-5 | none cited                                                                            |
| DRAFTS-10 | Medium   | No visible text on a populated draft says the work is saved, and the declined-storage warning sits inside a collapsed `Local data` row                                                                | A foot line in the Open menu with the save state and, when storage is unprotected, `Set up a backup file`                                                         | S to M                        | `drafts-44-preferences-local-data.png`                                                |
| DRAFTS-11 | Low      | The drafts list cannot be driven from its search field (Enter opens nothing, arrows stay in the field), and a row that matched on lyrics shows no matched line                                        | Focus the search field on open, let Enter open the first match and arrows walk the rows, and show the matched line                                                | S                             | `drafts-11-session-menu-search.png`                                                   |
| DRAFTS-12 | Low      | Deleting a draft is confirmed, never undoable, and `Deleted Paper Maps.` goes to the live region only                                                                                                 | One press answered by a visible `Deleted Paper Maps. Undo`, with the confirm dropped                                                                              | M to L                        | `drafts-14-session-delete-armed.png`, `drafts-15-session-after-delete.png`            |
| DRAFTS-13 | Low      | The export's ten section tags are numbered chips in the rail, away from the unlabeled stanzas they belong to                                                                                          | Draw each tag in the output pane's margin beside its stanza, outside the copied text                                                                              | M                             | `drafts-22-export-dialog.png`                                                         |
| DRAFTS-14 | Low      | A second tab is a notice with no control and no link                                                                                                                                                  | Let the waiting tab show a chosen draft read-only with Copy                                                                                                       | L                             | `drafts-41-second-tab.png`                                                            |

Confidence is High except DRAFTS-10 (Medium: the declined-storage line was seen in headless
Chromium, and a long-used profile may be granted protection), DRAFTS-12, DRAFTS-13, DRAFTS-14 and
the docked form in DRAFTS-7 (all Medium).

DRAFTS-1, DRAFTS-2 and DRAFTS-6 are fixed, with DRAFTS-4 before them. An edited export now
survives a change to the draft, and Copy and Export stay on screen at every width. What is left
begins at first run: the first keystroke fixes the format for good (DRAFTS-3), and the start tray
promises an Export that a default Genius draft does not have (DRAFTS-5).

## Phone and touch

Walked in WebKit as an iPhone 13 (390x664), with "keyboard open" simulated by shrinking the
viewport to 390x398. The emulator draws no keyboard.

| ID       | Severity | Problem                                                                                                                                                                                                       | Direction                                                                                                                                                              | Effort                                | Evidence                                                                          |
| -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------- |
| PHONE-3  | High     | With the keyboard open, 147px of fixed chrome leaves 5 lyric lines, 4 visual rows with audio attached, and 1 line in landscape (the keyboard height is an estimate)                                           | Collapse the title and Copy rows while the editor has focus, put Copy on the title row, and draw the time column only in sync mode or once a line has a time           | M                                     | `phone-keyboard-01-write-keyboard-open.png`, `phone-media-03-keyboard-open.png`   |
| PHONE-4  | High     | In 5 of 7 opens, a finding's `All findings` button and its pager were scrolled above the pane's top edge                                                                                                      | Pin the back and pager row to the top of the decision pane and let only the card scroll under it                                                                       | S to M                                | `phone-review-09-underline-tap-fresh.png`, `phone-review-15-after-last-fix.png`   |
| PHONE-7 | Medium | The header picker's field takes focus on open, which raises the keyboard, and Chorus is seventh in a list that shows four rows (the `[Pre-Chorus]` trap and the 32px rows are fixed, and a repeated stanza opens on its header) | Do not focus the field on touch, and consider ordering the unfiltered list by what is likely next | S for the focus, M with the ordering | `phone-keyboard-03-section-picker-typed-chorus.png` |
| PHONE-9  | Medium   | `Read the guide` opens a new tab whose `App` link lands on "open in another tab"; no other phone view links to the guidelines                                                                                 | Open the guide in a sheet over Review, or navigate in the same tab and restore the finding on return; add `Guidelines` to `Document`                                   | M                                     | `phone-guide-02-app-link-second-tab.png`                                          |
| PHONE-10 | Medium   | The performer picker's name field takes focus on open, which raises the keyboard over the roster (its 13px size, which would zoom the page on iOS, is fixed)                                                                    | Leave the field unfocused until tapped when the roster already has names, and give the step buttons the touch floor                                          | S                                     | `phone-performers-03-picker-empty.png`                                            |
| PHONE-11 | Medium   | After a visit to Review, the next underline tap only places the caret, because Review left a one-character selection behind (seen three times in headless WebKit)                                             | Collapse the selection when Review hands back to Write                                                                                                                 | S                                     | none cited                                                                        |
| PHONE-12 | Medium   | A touch tablet gets the phone's one-view layout at 820x1180 and 28 to 34px tray targets at 1180x820                                                                                                           | Between about 46rem and 68rem on touch, rest in the stacked layout an open finding already uses, and apply the touch floor to the tray                                 | M to L                                | `sheet-phone-tablet.png`                                                          |
| PHONE-13 | Low      | Export is absent from the phone toolbar unless `Musixmatch tools` is on, and the file exports live under Tools, Song                                                                                          | List every way out in the `Document` menu                                                                                                                              | S to M                                | none cited                                                                        |
| PHONE-14 | Low      | First-run collisions: `Choose a format` sits on the ghost `[Chorus]` line, the menu stays open after `New 'scribe`, and the first character pushes the typed line down 44px                                   | Drop the ghost lines when the tray rises with the keyboard, close the menu after `New 'scribe`, and reserve the Copy row from the start                                | S                                     | `phone-firstrun-03-focused-short-viewport.png`, `phone-drafts-02-new-draft.png`   |

Confidence is High except PHONE-11 and PHONE-13 (Medium).

PHONE-4 is paid after every fix in the core review loop and is rated S to M. PHONE-3 decides how
many lines a phone transcriber sees while typing. PHONE-1 and PHONE-2, the phone's linking review,
are closed by the dialog described under Section linking. PHONE-5, PHONE-6 and PHONE-8 are fixed
in the second round. PHONE-3 is partly done: without Musixmatch tools, Copy is on the title row.

## Assistant and reference

The answering service refused the preview's origin, so the one real question failed. Consent,
proposal, link and reference card states were driven by a local mock of `/v1/answers` and are
marked "mocked service".

| ID           | Severity                                 | Problem                                                                                                                                                                                                              | Direction                                                                                                                                              | Effort                  | Evidence                                                                        |
| ------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- | ------------------------------------------------------------------------------- |
| REFERENCE-1  | High                                     | Guide search needs every typed word to match: 12 of 46 Genius phrasings returned nothing (`how do I format ad-libs`, `swear`), and `how do I write numbers` returns the exception `Write times in digits`            | Rank by how many words match and drop words that match nothing, and add the everyday aliases                                                           | M                       | `reference-53-search-adlibs.png`, `reference-52-search-hook.png`                |
| REFERENCE-2  | High                                     | Whether the assistant can read the 'scribe is shown and changed only in a new chat's empty state; after one Deny a later draft question was refused without asking (mocked service)                                  | An always-visible status line above the composer with its control, `Ask again` on the receipt, and `Remembered for this 'scribe` under Allow and Deny  | S to M                  | `reference-19-assistant-final.png`, `reference-34-assistant-denied-second.png`  |
| REFERENCE-3  | High for Musixmatch work, Medium overall | `Read the guide` from a Musixmatch 'scribe opens a page marked Genius; Genius pages name the platform only in a sidebar pill that scrolls away and is absent on a phone                                              | Print the platform in the article, say so on checks shared by both formats, and carry the 'scribe's format in the link                                 | M                       | `reference-101-mxm-draft-guide-landing.png`, `reference-94-phone-check-page.png` |
| REFERENCE-4  | Medium                                   | The guide's `Check a transcription in the workbench` link lands on the second-tab notice for the reader `Read the guide` sent there                                                                                  | When the workbench is open elsewhere, the link says `Back to your open 'scribe`, and the notice gains `Go back`                                        | M                       | `reference-48-second-workbench-tab.png`                                         |
| REFERENCE-5  | Medium                                   | Help for a finding opens a tab whose first paragraph repeats the card; the Correct and Incorrect pair is one more press                                                                                              | Let the card disclose `Example and convention` below its explanation, loaded lazily                                                                    | M                       | `reference-41-guide-check-landing.png`                                          |
| REFERENCE-6  | Medium                                   | Switching between Genius and Musixmatch drops the topic and the query                                                                                                                                                | The switch keeps the topic and the query, and falls back to the directory only where no counterpart exists                                             | S                       | `reference-62-switched-to-mxm.png`                                              |
| REFERENCE-7  | Medium                                   | The product docs cannot be reached from the workbench; the wordmark is its only internal link                                                                                                                        | One quiet `How this works` link per dock panel to its docs page                                                                                        | S                       | none cited (anchor dump in `.probe-reference-landing.mjs`)                      |
| REFERENCE-8  | Medium                                   | An assistant link proposal reads `Link [Chorus] and [Chorus] (2nd)` in a song with three choruses and marks nothing in the editor (mocked service)                                                                   | Reveal the addressed sections on hover or focus, and list them the Linking panel's way                                                                 | S to M                  | `reference-18-assistant-link-card.png`                                          |
| REFERENCE-9  | Medium                                   | While a permission or a proposal waits, Enter does nothing and the hint does not change; four cards need four presses (mocked service)                                                                               | Say `Answer the request above first` and scroll it into view, and add `Reject the rest`                                                                | S                       | `reference-13-assistant-blocked-composer.png`                                   |
| REFERENCE-10 | Medium for Musixmatch readers            | The Musixmatch guide opens with `111 researched clauses · 4 unresolved source scopes`, and its entries carry clause ids and no examples                                                                              | Lead each entry with the rule and one example, and fold handling, scope and clause id into one disclosure                                              | L (content), S (layout) | `reference-63-mxm-topic-numbers.png`                                            |
| REFERENCE-12 | Low to Medium                            | The list of all 60 checks lives in the roughly 300px sidebar, three presses in and 14.8 sidebar screens long; `/rules/` lands on the directory                                                                       | Give `All checks` a row in Browse by topic that opens the list in the main pane, and redirect `/rules/` there                                          | M                       | `reference-67-checks-list.png`                                                  |
| REFERENCE-13 | Low to Medium                            | The landing says `draft`, the workbench says `'scribe`, and the default title says `Untitled transcription`                                                                                                          | One noun on the landing and in the workbench, glossed once where a public reader first meets it                                                        | S                       | `reference-83-workbench-empty-first-visit.png`                                  |
| REFERENCE-14 | Low                                      | A zero-result search offers `Ask a question` and opens an empty composer                                                                                                                                             | Open the dialog with the query in the composer, not sent                                                                                               | S                       | `reference-104-zero-results-ask-dialog.png`                                     |
| REFERENCE-15 | Low                                      | Edit cards draw the change letter by letter (`mile to o slow`), and `Applied.` stays after `Ctrl+Z` (mocked service)                                                                                                 | Draw the card's diff by word, and mark a card `Applied, then undone`                                                                                   | S                       | `reference-15-assistant-proposal-hover-preview.png`                             |

Confidence is High except REFERENCE-5, REFERENCE-8, REFERENCE-9 and REFERENCE-15 (Medium, the
last three on the mocked service). In REFERENCE-2 the silent reuse of an Allow was read in code;
only the Deny mirror was seen.

REFERENCE-1 hands a newcomer the exception as if it were the rule and returned nothing for 12 of
the 46 phrasings tried. REFERENCE-2 concerns the product's stated promise of
explicit, revocable permission: the state cannot be seen or changed from inside a conversation.
Six of the remaining fourteen are rated S.

## Left by the second round

The second round fixed the twelve items and stayed inside them. Independent reviewers then read
its changes, and what they found was fixed in the same round. This section says what that review
covered, lists what the builders and the reviewers saw on the way and did not fix, and lists
where a fix chose differently from this audit's direction or added something the audit did not
name. Nothing under Seen and not fixed is in the area tables unless a finding id is given.

### The independent review

Five reviewers each read one part of the round's changes: the export merge, the Review fixes,
timing, find and replace with performers, and linked editing. They read the code and ran it at
state level. None of them opened a browser. A second model (Sol) was meant to review the same
changes. Its runs were started four times, never left `starting` and were cancelled, so that
review did not happen.

| Part                            | Findings | Fixed |
| ------------------------------- | -------- | ----- |
| Export merge                    | 6        | 5     |
| Review fixes                    | 5        | 5     |
| Timing                          | 7        | 7     |
| Find and replace, performers    | 12       | 12    |
| Linked editing                  | 8        | 8     |

37 of the 38 findings are fixed, each reproduced by a failing test before its fix. What the fixes
changed is in the rows under Fixed with this audit. Fixing them turned up three more defects, and
all three are fixed. Two are in a draft started from a format card: a nudge closed the open ±
pair, and `Edit this section only` turned itself off at the next key, so a later key elsewhere in
the section reached every copy. The third was seen by typing in a production preview: a name
typed over a performer in the only header that names them left the old name and every spelling
typed on the way in the roster (`Kito`, `J`, `Ju` and `Jun` beside `Juno`). The build before the
round does the same for the second and the third.

Two things are open on purpose:

- An edited export that is merged again beside an unanswered question among repeated lines can
  come out differently on a later opening. It is rare, the result is shown with `Undo`, and a fix
  would have to store the questions.
- In a Genius draft started from a format card, `Keep only here` does not store the kept word as
  the section's own. A key typed directly before it reaches the copies again, and the scope label
  says so before the key.

### Seen and not fixed

Section linking:

- `Ctrl+Shift+K` deletes the line only in the section where it is pressed. Selecting the same
  line and pressing Backspace deletes it from every section that shares it.
- A selection that takes in the line break before a line stays local when it is typed over.
- In Musixmatch the section rule's tag shows the stored type (`PreChorus`) where the panel says
  `Pre-Chorus`.
- In Musixmatch a blank line typed inside a linked chorus splits the section in two.
- No key opens the link review, in either format (LINKEDGE-13).
- The linked-edit receipt's `Undo` takes back a timing step when one was made after the edit.
- A gutter mark carried through undo steps that the history joined into one can sit a line off.

A linked Musixmatch section still behaves differently from a Genius one in four ways:

- Words kept with `Keep only here`, or typed under `Edit this section only`, are not stored as
  the stanza's own. A key typed where they end against shared words reaches the copies again, and
  the rule says so before the key.
- An edit spread over several linked sections, such as `Replace all`, changes the copies and
  leaves no receipt.
- Where a copy holds a rewritten spelling, a key inside a solid underline can reach fewer copies
  than the underline shows. The scope label is right.
- A line break typed at the end of a chorus that sits above an untagged stanza stays in that
  chorus, with the line typed after it. A Genius chorus sends its new last line to the copies.

Review:

- After a fix on a hand-picked row of the long song, the list scrolls about 2100px to the next
  finding (REVIEW-5). The build before the round does the same.
- An open row that falls to one place keeps the height it held for several, as a tall blank.
- On a phone a fix button's tooltip shows after a tap.
- `Apply to all N` and its ticks are in the card only, and the batch preview needs a hover or
  keyboard focus, so a phone has neither.
- A single fix in a linked section previews its own line only, and the press changes the linked
  copies too.
- `Fix N issues automatically` leaves a linked copy as it was when that copy's own finding is
  hidden, and the copy is then unlinked with no notice.
- The find bar's `Replace` reveals a match that is off screen at every press and keeps no memory
  of having revealed it.
- Short lyrics that contain `dont` are detected as Romanian.

Editor and shell:

- After the sample loads, the caret rests on the finding first computed as leading, and Review
  then leads with a different card.
- Selecting all of the sample song and typing one letter leaves `3` and a line break behind. The
  build before the round does the same.
- The wordmark draws as `[~]` on an empty draft at 1440 wide.
- The docs page on 'scribes still describes row buttons that the `Actions` disclosure replaced.
- Replacing `i` with `we` writes a capital in the middle of a line (`and We know`).
- `c'mon` still splits at its apostrophe in a whole-word search.
- The `retains caret selections` test in `conversion-history.svelte.test.ts` threw one unhandled
  error under machine load and passed alone.
- An unused `eslint-disable` comment at `MockEditorPane.svelte:18` raises a lint warning.
- An editor effect whose value is `undefined` is dropped when a filter adds to its transaction.
  It was seen while the timing findings were fixed and left as it is.

Performers:

- The desktop action tray has no `Assign voices` button, so on desktop the section question is
  reached by `Ctrl+Alt+P` alone (PERFORMERS-10).
- A legend picker opened from a Review finding closes on any selection report that carries no
  anchor, whatever caused the report.
- On a phone the first question's card stacks three actions and can overlap the bottom tab bar
  slightly.
- A name typed wholly through an input method changes its own header only.
- Renaming through a header that spells an alias drops the old display name.
- An existing performer's name typed into a header that is already closed (`[Chorus]`, then
  `: Mara`) leaves its first letter in the roster as a performer nobody uses.
- A name backspaced to nothing and left that way leaves the performer called by its last letter.
  Selecting the name and deleting it keeps the name.

Audio and sync:

- After a linked fill that finishes the run, the playing-line wash rests on the line above the
  caret. The build before the round does the same.
- The `N lines retimed` count follows later hand edits to those lines.
- A `N lines retimed` question that stands when the audio is detached waits out of sight until
  audio is attached again.
- The `~` marks on copied times last for the session and are not saved.
- `Time by hand` has no key.
- At 1440 wide the key list moves above the controls when `Skip timed lines` appears.

### Choices beyond or against the audit

Each of these is built and can be changed.

- **The edited export merges by itself.** DRAFTS-1 asked for a copy marked as stale and a choice
  between `Update from original` and `Keep my edits`. Built: opening Export brings the draft's
  later changes in line by line, names the lines and offers `Undo`. Only a line edited on both
  sides asks, and it keeps the export's wording until answered. A draft that now holds another
  song is neither merged nor started over: the edited export stays as it was, with a notice and
  `Start over`.
- **A fix leaves a strip, not a toast.** REVIEW-2 asked for the toast with Undo that an ignore
  gets. Built: a receipt with no timer at Review's foot or the foot of the lyrics, kept until the
  next edit.
- **Six new keys.** `Ctrl+Alt+S` stops a sync run, `Ctrl+Alt+H` is `Keep only here`, `Ctrl+Alt+N`
  starts a draft, `Ctrl+Alt+O` opens the saved list, and `F6` or `Ctrl+Alt+E` returns to the
  lyrics. The audit asked for each in kind. The chords are the builders' choice, and none was
  tried on a Mac.
- **A sync run refuses typing.** MEDIA-5 offered swallowing the key or ending the run. Built: the
  key is refused, the run continues, and `Stop syncing to type.` says why. Every key that would
  change the lyric is refused, the copy-line keys included.
- **Detaching the audio ends a sync run without the retime question.** MEDIA-4 asks about a run
  that stopped early after replacing a time. A run ended by detaching its audio keeps the new
  times and says `Sync stopped: the audio was detached.`
- **`Ctrl+Alt+S` waits for the retime question.** While `N lines retimed` stands the chord starts
  no run. It says which two answers are open and moves focus to them.
- **`Esc` is gone from `Reconnect audio`.** MEDIA-3 asked for it, because the browser cannot
  honor the key there. `Load audio` keeps `Esc`.
- **A selection collapses to its caret on arrival.** With a mouse or trackpad, a range saved
  with a draft becomes a caret at its end when the draft loads or reloads, and so does the range
  Review puts over the leading finding after a paste. The first key then cannot write over text
  nobody just selected. A reload used to bring the selection back.
- **Shared words are underlined in the active linked section.** LINKEDGE-2 asked for shared and
  local stretches to be marked. Built, in both formats: three underline styles, the solid and
  dashed ones drawn only in the section holding the caret, so most words of a linked chorus are
  underlined while it is edited.
- **A linked Musixmatch section states its scope on its rule.** LINKEDGE-5 asked for what a
  Genius draft draws, and there the label sits beside the header. A Musixmatch section has no
  header line, so the label takes the place of the word `Linked` on the rule above the section
  holding the caret, and every other linked rule keeps `Linked`. On a phone the bar states the
  scope and the rule keeps `Linked`.
- **The pinned scope bar lies over the lyrics.** It covers part of one lyric line at the top
  edge, or the bottom edge when the caret's line would be under it, and moves nothing. That is
  against this audit's rule that a floating surface opens clear of the text it is about or takes
  reserved space. Zero layout shift was chosen over it.
- **`Connected lyrics` is gone.** The keep list named it. The Musixmatch panel is now the Genius
  one, so its `Section options` disclosure went too, and tagged repeats are one set with `Link`
  or `Review and link` and no tick boxes in the panel.
- **A Musixmatch link ends at its stanza.** LINKEDGE-4 offered that, or drawing the section's
  extent and refusing to link across untagged stanzas. Built: the first. A link saved before the
  change loads as it was, and its passages past the stanza no longer mirror. A paste into the
  stanza on such a link reaches the copies typing reaches. A line break typed at the end of a
  stanza stays in it.
- **Lines a section link ties share one tick in Review.** A row lists each place with a tick.
  Where a link ties two listed lines they are one tick, and the row names the pairs. A linked
  copy the row does not list is written with the rest, and the row counts it and names its line.
- **An all-capitals match is a shout only in a shouted line.** A replacement follows its match's
  capitals word by word. `HOLD` becomes `WAIT` where the rest of the line is in capitals too, and
  `STOP` in `I said STOP right now` becomes `halt`.
- **A rename in the only header that names a performer says nothing.** The receipt reports what
  a rename did to other headers, and here there are none. The old spelling stays on the record
  as an alias, as it does after any rename.
- **The first lyric line ends where the action tray begins.** Nothing on line 1 is drawn under
  the floating tray. A receipt on that line can therefore wrap, and the lines below it move
  while it shows.

## What works and should be kept

A redesign that breaks one of these is a regression.

Lyrics and undo:

- Linking, unlinking, adding and combining never changed a lyric character in any run; text was
  compared before and after each.
- One undo reverts a link, an unlink, an applied wording, a reconnection, a mirrored typing run, a
  whole `Replace all`, and a performer assignment with its header, markup and mirrored copies.
- Undo and redo of an edit that is off screen scroll to it and place the caret there.
- Copy confirms in its own button (`Lyrics copied`, about 2 seconds, nothing moves) and the
  clipboard is the exact document.
- A reload loses no text and says so in a visible toast; the caret returns to its line.
- Pasted tagged lyrics fill the roster from the headers with exact spelling, and the pasted text
  is byte-identical.

Linking:

- The scope label named exactly the copies the next key reached each time it was read, subsets
  included. Its planner and label share one owner; a redesign should move the label, not rebuild
  it. (PERFORMERS-3 saw it under-report an assignment; see the disagreements below.)
- The dotted underline on local wording updates live. It was the only evidence in the lyric text.
  The section holding the caret now also underlines shared words, solid or dashed.
- The same typo in two of six choruses collapses into one version, and one choice fixes both.
- Panel section names (`Chorus 1`, `Refreng 2`) drop performers and stay short with long and
  Norwegian headers.
- Two unrelated `[Bridge]` sections are not offered, and the Review finding stays quiet for
  unrelated repeats.
- `Line N` buttons move the editor to the section.
- Unlinking is reversible with one undo. It was one press inside Manage; in the dialog it is a
  tick box and the button that names it (`Unlink Chorus 3`), or `Unlink all`.
- Musixmatch `Connected lyrics` was the only place in either format that listed what is shared
  and with whom. The second round removed it with the old Musixmatch panel. The review dialog
  lists it now, and so do the underlines and the scope label, in both formats.

Review:

- The open row holds still: the card stayed at y=223 across 54 presses, and the place stepper
  kept the diff at the same editor height from place to place.
- Fix buttons are named for the change (`Replace with don't`, `Use [Verse 1]`), with the diff in
  the document and alternates previewed on hover or focus.
- A language mismatch ranks first with a one-press `Set language to Norwegian`; 42 decisions
  became 4.
- The ignored footer shows the flagged text, section and line; `Show` reveals without restoring,
  and `Restore` returns the row to its old slot.
- Filter chips draw only the severities present, and an off chip is dashed and struck.
- `Ctrl+.` twice from the lyrics is a fast fix loop whose tooltip names the key.
- Native findings for 149 lines arrive in 0.3s and never block typing.
- The phone's open finding puts the lyric and its inline diff directly above the decision.

Editor and shell:

- The find bar's basics: `Ctrl+F` from anywhere, seeded from the selection, counts, Enter and
  Shift+Enter, the replacement drawn as an inline diff, Escape back to the lyrics with the match
  selected.
- Escape closes the find bar, the header picker or a popover first, and toggles playback only when
  nothing is open.
- The Review-led structuring loop (`Ctrl+.`, Enter, letters, Enter) needs no arrowing, and each
  header is one undo step.
- On a blank line the section command inserts the header and leaves the caret under it.
- The dock: tabs carry words, half-typed input survives tab switches, Review keeps its scroll, the
  tab survives reload through the URL, and typing, hovering or pressing underlined text never
  moves it.
- The Musixmatch tag card: one key per type, the stanza's first line quoted, a default taken from
  an identical stanza.
- Tooltips appear on keyboard focus as well as hover.

Performers:

- The picker creates performers in place, so a whole song can be tagged without opening the
  Performers tab.
- The action names the next step before the press (`Next`, `Skip`, `Apply`), and two identical
  answers collapse to a plain `[Verse 2: Kito]`.
- A picker opened by the pointer takes no focus, and it opens right under the selection.
- Lead and ad-lib carry different tints that match their names in the header, and italic or bold
  mirrors the markup.
- The roster rename states its reach (`in 6 headers`) and offers Undo.
- `+ Unknown` marks an unnamed voice in one press without writing a guess into the header.

Audio and sync:

- The strip is in flow under the editor: 40px, covering nothing, no overflow at 1100.
- `Esc` plays and pauses from inside the lyric with `Space` left to type, and resume backs up 2s.
- One press starts a run: it plays from the top, skips headers and blank lines, and resumes at
  the first gap on re-entry.
- A tap against a paused tape is refused with a visible message.
- `Backspace` in a run clears the last time and rewinds to the line before it.
- A time is its own play control, and `Ctrl+Alt+Enter` and `Ctrl+Alt+M` are shown on the caret
  line.
- A video that refuses embedding says why and what to do next.

Drafts and export:

- The export dialog puts the output beside the destination format's own checks and keeps edits
  across close and reload.
- Genius headers pasted into a Musixmatch draft become sections with a visible `Undo` toast, and
  `Export to Genius` writes them back.
- A new draft never blocks typing on the format choice, and `+` remembers the last deliberate
  format.
- Menu rows carry a format chip, `Genius + Musixmatch` when an edited export exists, and a lyric
  preview when titles collide.
- A second tab takes the workbench over by itself in about half a second with the latest text.

Phone:

- Switching views keeps the editor scroll, the Review scroll and the Linking pane's scroll and
  pending choices.
- No horizontal overflow at 360, 390, 820 or 844px in any view walked.
- The nav hides for the keyboard, the transport stays above it with 44px targets, and Play does
  not take focus from the editor.
- Typed-into fields are 17px everywhere except the one in PHONE-10.

Assistant and reference:

- Edit proposals preview in the editor on hover or focus without changing the text, and Approve is
  one undoable edit (mocked service).
- The permission request appears in the transcript when it is needed and collapses to a receipt.
- A refused send never loses the typed question, and a failed question keeps `Retry`.
- `Read the guide` lands on the exact check in a new tab, and the working tab keeps its scroll and
  state.
- Opening a search result lands on the entry with its example in view and keeps the query.
- The directory's common-question tiles reach a sourced answer with an example in one press.
- Genius entries: one sentence, a Correct and Incorrect pair, the source, then what the linter
  checks.
- `/docs/section-links/` matches the Linking flow label for label (rewritten for the dialog).

## What was not verified

- A real screen reader. Every report read live-region text only.
- IME composition.
- A real on-screen keyboard: its height, the page zoom in PHONE-10, and whether popovers track the
  visual viewport. The 398px keyboard-open viewport is an estimate.
- Touch selection by long-press and drag handles. Selections were set programmatically.
- PHONE-11 on a real iPhone, and `Paste lyrics` on first run on a phone (headless WebKit cannot
  grant clipboard read).
- A physical mouse drag that starts inside a kept selection (PERFORMERS-5).
- Apple Music and Spotify: not configured in the preview, so their rows were read in source.
  In-dialog YouTube search needs an API key this build lacks.
- A real disk file handle in Chrome. The permission prompt was simulated.
- Anything that depends on hearing: tap accuracy, pitch at slow speeds, whether a linked fill's
  intervals fit a real repeat. The fixture is 25 seconds of silence.
- The assistant's real answers, streaming, the human check, quota and rate limits. The card states
  came from a local mock, so the content and call mix a real model sends is unknown.
- That an Allow is reused without asking on later questions (read in code).
- Musixmatch coverage: Review's Musixmatch findings and conversion tasks, Musixmatch drafts and
  sync mode on a phone, the Musixmatch question tiles, and rich-model edge cases in performers.
- Rich (converted) Genius drafts, where referenced renames and removals are documented to refuse
  and roster changes are documented to join the editor history.
- What the browser does with keys the page leaves alone (`Ctrl+H`, `Ctrl+S`, `Ctrl+G`). Headless
  Chromium has no browser chrome.
- Mac key labels and Option-key variants, and `Ctrl+Shift+Z` on Windows.
- The linked automatic backup file (the native save picker cannot be answered headlessly).
- Crash and conflict surfaces that need broken storage, and export expiry from a roster, anchor,
  link or language change. Only a text edit was tried.
- Scale beyond six sections and 16 lines, and the alignment ceilings (2,000 words, 32,768 units).
- Legacy drafts with the older link format, and whether Escape ends the local mode with no audio
  attached.
- Why the Outro took the chorus's singers in PERFORMERS-3: intended mirror behavior or a side
  effect.
- The two leftover dotted spaces around a word fixed through the panel
  (`linkedge-92-undo-after-apply-wording.png`): seen once, cause not traced.
- Review list movement while typing (measured by count only), and the citation tooltip, which did
  not appear under a synthetic hover.
- `Follow the playing line` on a song long enough to scroll, the cover band and song facts, and
  phone landscape with the software keyboard.
- The `Merge into Kito` press and its Undo, and how long roster toasts stay (three were still
  stacked 6.5 seconds after three adds).
- `Clear this transcription` under undo. The probe did not complete its two-step confirmation.
- The docs pages for performers and sync (read, not walked), and `Read the guide` pressed inside
  the phone workbench (the check page was loaded directly).
- Dark mode beyond one pass per area, and tooltip timing under a real pointer.

The second round was checked the same way, in headless Chromium and WebKit on Linux. A real
screen reader, a real phone with its keyboard, and a real input method stay unverified for
everything it added. It adds these:

- The new chords on a Mac (`Ctrl+Option` with S, H, N, O and E), `F6` under a real browser's
  chrome, and AltGr layouts, where `Ctrl+Alt` with a letter can type a character.
- Desktop Firefox and Safari, for the toolbar fold, the find bar and the focus on arrival.
- The linked-edit receipt after an input method commits. It was reasoned from the code and not
  seen.
- The phone scope bar against a real keyboard's height, and Musixmatch linking on a phone in dark
  mode.
- `Reconnect audio` with a real Chrome file handle, Apple Music's `Load audio` with `Esc`, and a
  sync run on any streaming source. The timing walks used the silent 25 second file.
- A real paste on a phone for an ad-lib's singer (the paste was dispatched as an event), and the
  performer changes on a phone in dark mode.
- The landing page's performers loop. Its script was updated and its assets were not rendered
  again.
- That a format switch leaves the lyrics where they are and does not scroll to the leading
  finding, in the real app.
- The Review screenshots against the landed build. They were taken on the builder's build before
  it was rebased onto the other packages.
- What an edited export does when the roster, a link or the language changes. The merge was
  walked with text edits only.

The independent review and its fixes add these:

- The round's changes in a browser, as the reviewers saw them. They read the code and ran it at
  state level, and none of them opened the workbench.
- Real phone hardware, screen-reader speech, a real input method and the Mac chords, for the
  review's fixes as for the rest of the round.
- The focus ring on the retime question after a held `Ctrl+Alt+S`. A test asserted where focus
  went, and the ring was not looked at.
- `Keep only here` in a Genius draft started from a format card. Its two problems were reproduced
  at state level. `Edit this section only` staying on through a key was then confirmed in a
  production preview. The kept word that is not stored as the section's own was not.

### Where the reports disagree

- **A refused `Ctrl+Shift+L`.** The LINKEDGE keep list says it "answers with a visible message".
  SHELL-10 says the reason goes to a visually hidden region and nothing is drawn. Read at HEAD,
  the refusal calls `announce` in `src/lib/editor/keymap.ts`, which sets the live-region text and
  adds no toast. That matches SHELL-10. Since SHELL-10 was fixed the refusal is a toast as well.
- **The scope label's accuracy.** LINKEDGE found it truthful every time for typing. PERFORMERS-3
  saw `Also edits Chorus 2` while the Outro's header changed too. Both can hold if the label
  describes typing at the caret and not a header rewrite; nobody checked. The picker now names
  every section an assignment changes (`Also changes Chorus 2 and Outro`), so the press is no
  longer under-reported whichever reading is right.
- **A mark on local wording.** The design brief, and Neon's proposal built on it, say nothing in
  the lyric text marks local wording. LINKEDGE-2 saw a faint dotted underline, and the style
  exists in code. The active section now draws three underlines, described under Fixed with this
  audit.
- **The phone toolbar.** The drafts auditor, on one pass, lists it under keep ("Reads well").
  PHONE-3 measures 147px of chrome above the editor and proposes collapsing two of its rows while
  typing.
- **The delete confirm.** The drafts report lists the in-place confirm under keep, and DRAFTS-12
  proposes dropping it for a visible Undo.
- **`Read the guide` in a new tab.** The Review and reference keep lists count it as working
  because the workbench keeps its state. REFERENCE-5 and PHONE-9 count leaving the workbench as
  the cost. REFERENCE-5 calls the new tab defensible on desktop; the dead end is on the phone.
- **The action tray.** SHELL-7 moves selection tools out of the tray so it keeps one width.
  PERFORMERS-10 adds `Assign voices` to the tray while a selection is assignable.
- **The header picker's list order.** SHELL-2 keeps the fixed order and changes only the
  highlighted row. PHONE-7 reorders the unfiltered list by what is likely next and accepts the
  loss of position memory. Built: the unfiltered list keeps the fixed order and opens on a
  repeated stanza's header, and a search ranks its matches.
- **The toolbar fold.** SHELL-1 offers folding Compare, Export and language into `Document` as an
  alternative. DRAFTS-2 keeps Export pinned and folds Undo, Redo, language and Compare. DRAFTS-2
  also puts the threshold at 1240px, and 78rem is 1248px at the default font size. Built:
  DRAFTS-2's fold, between 56rem and 78rem, on a draft whose Export draws.
- **Phone linking length.** The pane is 5.8 screens tall in both reports. "Nine screens" is the
  scrolling the task takes, down, back up and down again.
- **The 2.7 screens.** That figure comes from the design brief's walk of three choruses. The
  LINKEDGE report's own measurements are 2.4 screens (six choruses), 2.0 (a 16-line chorus) and
  2.35 (a hook inside a verse).
- **LINKEDGE-4's overwrite.** The report's title says linking "can overwrite verse lines". The
  walk saw the verse lines in the comparison and did not apply a full-version choice.
