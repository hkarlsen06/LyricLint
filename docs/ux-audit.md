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

Four things matter most across the product.

1. **Text changes where the user is not looking, and nothing says so.** Typing over a shared line
   left the third chorus reading `Take  (Oh-oh)` (LINKEDGE-1, since fixed). The first `Replace`
   changed a line two screens above the view (SHELL-4). One character typed in the original
   discarded an edited export (DRAFTS-1). A timing mistake cannot be undone, and `Ctrl+Z` after
   one removes a text edit somewhere else (MEDIA-1).
2. **Decisions are made away from their evidence.** Linking is the worst case: three choruses are
   2.7 screens of a 363px panel while the editor beside it shows none of it. Review is the most
   frequent case: the open card never shows the lyric it decides (REVIEW-1). The linking review
   has since been rebuilt as one merged lyric in a dialog over the editor, described under
   Section linking.
3. **Undo and feedback stop at the editor's edge.** `Ctrl+Z` does nothing after a Review fix, a
   batch fix or `Replace all` (REVIEW-2, SHELL-3). Refusals and result messages are written, and
   then drawn only in a visually hidden region (SHELL-10). Both fixes are rated S.
4. **Defaults pick the uncommon answer.** `chorus` then Enter writes `[Pre-Chorus]` (SHELL-2). A
   pre-pressed singer turns an ad-lib into a joint voice (PERFORMERS-2). Linking prechecks the
   Intro and Outro from one entry and nothing from another (LINKEDGE-7).

Finding ids, severities (High, Medium, Low) and efforts (S, M, L) are the auditors' own. The area
reports are `.audit/ux-audit/findings-<area>.md` (gitignored scratch), and the screenshots named
below are in `~/agent-shots/LyricLint/2026-12-18-ux-audit/`. Qualifiers such as "mocked service",
"read in code" and "inferred" are kept where a report did not see the thing happen.

## Fixed with this audit

| Finding                                                 | What changed                                                                                                                                              |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LINKEDGE-6, 7, 9, 11, 12, PHONE-1, PHONE-2              | The link review is one merged lyric in a dialog over the editor, the same from every entry and on a phone (see Section linking)                           |
| LINKEDGE-13 and LINKEDGE-14, in part                    | Linking three choruses and fixing the typo is 7 keys, not 97; one row per link with `Add …`; `Unlink all`. Their open parts are in the linking table       |
| PHONE-8, in part                                        | After a review that changed lyrics, Linking shows the sentence, a jump to each changed line and `Undo`. The clipped scope notice in Write is open         |
| LINKEDGE-1                                              | A typing run keeps the copies its first key reached, past a copy's own ad-lib too, and a line break typed at a line end lands at each copy's own line end |
| MEDIA-2, the rail                                       | The sync-mode rail draws. The next-line marker and the key legend are open                                                                                |
| PHONE-10, the field size                                | The performer picker's name field meets the 16px and 44px touch floors. It still takes focus on open                                                      |
| REVIEW-12                                               | The count badge's menu opens inside the sheet and closes on Escape                                                                                        |
| DRAFTS-4                                                | The text import form no longer promises a format switch                                                                                                   |
| REFERENCE-11                                            | `You are offline` appears only when the browser is offline; any other failed request says the assistant could not be reached                              |

The pattern sections below still cite these ids where they were instances of a pattern.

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
(MEDIA-6).

In ten findings the right sentence already exists and is drawn only in the visually hidden live
region. Four examples:

- `Select lyric text before assigning performers.`
- `Performer assignment blocked: too many groups.`
- `Fixed 2 issues automatically. 5 decisions left.`
- `Deleted Paper Maps.`

Instances, changes out of view: LINKEDGE-1, LINKEDGE-3, LINKEDGE-4, LINKEDGE-8, LINKEDGE-11,
LINKEDGE-14, REVIEW-3, REVIEW-6, SHELL-4, SHELL-5, SHELL-13, PERFORMERS-1, PERFORMERS-3,
PERFORMERS-7, PERFORMERS-12, PERFORMERS-14, MEDIA-4, MEDIA-5, MEDIA-6, DRAFTS-1, DRAFTS-8,
PHONE-6, PHONE-8.

Instances, spoken only: SHELL-10, SHELL-12, PERFORMERS-1, PERFORMERS-6, REVIEW-3, MEDIA-5,
DRAFTS-8, DRAFTS-12, PHONE-6, and the key legend in LINKEDGE-2.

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

### The evidence is not where the decision is

The button is in one place and the words it acts on are in another. In the linking review all the
evidence is in the 363px panel and the 940px editor contributes line numbers to jump to
(LINKEDGE-9). In Review the words are 650 to 900px to the left of the card that decides them
(REVIEW-1). The performer picker's second question sits on top of the lines it asks about
(PERFORMERS-4). A line's time is 547px from the line (MEDIA-9).

Instances: LINKEDGE-2, LINKEDGE-9, LINKEDGE-12, REVIEW-1, REVIEW-7, REVIEW-10, PERFORMERS-3,
PERFORMERS-4, PERFORMERS-9, MEDIA-9, DRAFTS-7, DRAFTS-13, SHELL-8, PHONE-1, PHONE-5, PHONE-8,
PHONE-12, REFERENCE-5, REFERENCE-8.

One fix: draw the lyric, with its diff, inside the surface that holds the button. Two surfaces
already do. The phone's open finding puts the lyric excerpt and its inline diff directly above the
card, and the Review and phone auditors both point to it. The merged-lyric dialog does the same
for linking.
Bringing the phone's excerpt to the desktop card covers REVIEW-1 and is the base REVIEW-10 and
PHONE-5 build on. The others are placements of the same kind: the scope inside the picker
(PERFORMERS-3), the time beside the words (MEDIA-9), each tag beside its stanza (DRAFTS-13), the
difference list docked beside the editor (DRAFTS-7), the addressed sections on the assistant's
link card (REFERENCE-8).

### Undo does not reach the actions most worth undoing

`Ctrl+Z` is bound in the editor alone. After a fix pressed in a card or a popover, after
`Fix all 2`, the bulk fix and `Replace all`, focus is somewhere else and the key does nothing
(REVIEW-2, SHELL-3). Timing changes are outside the history, so `Ctrl+Z` after a run removes a
text edit made earlier, possibly off screen (MEDIA-1). The toolbar Undo skips a title rename, a
performer add and an ignore, and never names the step it will take (SHELL-6).

Instances: REVIEW-2, SHELL-3, SHELL-6, MEDIA-1, MEDIA-4, DRAFTS-1, DRAFTS-12, REFERENCE-15. Two
smaller cases appear in the flow tables: a reload drops the undo history, and reading the shortcut
list in the same tab leaves Undo disabled on return (SHELL-11).

One fix, in three parts. Bind undo and redo at the window when focus is not in a text field, the
way `Ctrl+F` and `Ctrl+.` already are (S, covers REVIEW-2 and SHELL-3). Put timing writes on the
editor's history, one step per tap, nudge or clear (M, covers MEDIA-1 and gives MEDIA-4 a way
back). Name the step on the Undo control (M, SHELL-6).

What already works here must not move: one undo reverts a link, an unlink, an applied wording, a
whole `Replace all`, and a performer assignment with its mirrored copies.

### Defaults depend on the route, or pick the uncommon answer

The same surface opens in a different state depending on how the user arrived. Linking opens with
five sections checked from the Linking tab and one from the Review finding (LINKEDGE-7, PHONE-2),
and unchecking a member unlinks it under one heading and leaves it linked under another
(LINKEDGE-6). After a fix, "next" follows severity order until a row is hand-picked and line order
afterwards (REVIEW-5). The toolbar paste leads to the first card with its line in view; `Ctrl+V`
does not (REVIEW-6).

Elsewhere the default is the rarer answer. The header picker highlights `Pre-Chorus` for the query
`chorus` and always opens on `Intro` (SHELL-2, PHONE-7). The performer picker pre-presses the
current singer, so choosing the ad-lib's singer writes a joint voice (PERFORMERS-2). The audio
picker focuses YouTube, the opt-in source, and puts the local file last (MEDIA-12).

Instances, by route: LINKEDGE-6, LINKEDGE-7, PHONE-2, PHONE-11, REVIEW-5, REVIEW-6, PERFORMERS-11,
PERFORMERS-15, SHELL-8.

Instances, uncommon answer: SHELL-2, PHONE-7, PERFORMERS-2, PERFORMERS-10, MEDIA-4, MEDIA-12,
REVIEW-13, DRAFTS-4.

No single change covers these. One rule does: a surface computes its starting state from the
document, the same from every entry, and the highlighted row, the pressed chip and the primary
button are the answers most often right. The Musixmatch tag card already passes (one key per type,
a default taken from an identical stanza), and SHELL-2 names it as the pattern for the Genius
picker. The linking redesign applies the rule to membership.

### The keyboard loop breaks at its busiest moments

`PRODUCT.md` promises a keyboard-friendly workspace. Focus is outside the lyrics after paste,
sample, `Replace all`, a title rename, New, Open, import and every reload, and the lyrics are then
6 to 14 Tabs away (SHELL-9, DRAFTS-6). A picker opened by the pointer loses the keyboard at its
second question (PERFORMERS-11).

Some keys change meaning with focus or mode. `Alt+Shift+↓` steps decisions in the panel and
duplicates a lyric line in the editor (REVIEW-8). `Esc` plays and pauses at rest and ends a sync
run (MEDIA-3). `Ctrl+Shift+L` pressed to leave the local mode turns it on for another section
(LINKEDGE-10).

Some keys are missing or undisclosed: none opens linking for the caret's section (LINKEDGE-13),
nudges a time (MEDIA-7), changes speed (MEDIA-13) or opens the drafts menu (DRAFTS-6). About forty
shortcuts exist and the workbench names a handful (SHELL-11, PERFORMERS-10).

Instances: SHELL-9, SHELL-11, DRAFTS-6, DRAFTS-11, PERFORMERS-10, PERFORMERS-11, REVIEW-8,
MEDIA-2, MEDIA-3, MEDIA-7, MEDIA-13, LINKEDGE-10, LINKEDGE-13.

One fix, in three parts. Any action that removes its own control hands focus to the lyrics, and
one key returns to the lyrics from anywhere (S, SHELL-9 and DRAFTS-6; desktop only, so a phone
keyboard is never raised). A shortcuts sheet inside the workbench, rendered from
`src/lib/docs/shortcuts.ts` (M, SHELL-11). One meaning per key across focus and mode (REVIEW-8,
MEDIA-3, LINKEDGE-10).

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

One fix: a single wording pass against a glossary, with one noun per object and one owner for
section names so Linking, Performers, the fill toast and Musixmatch print the same name. Each
instance is rated S. The cost is the docs and tests that pin the current strings (DRAFTS-9), and
`docs/subsystems/docs.md` already rules "'scribe, never draft" (REFERENCE-13).

### Narrow widths and floating surfaces cover or push out what is needed

Under 78rem the toolbar scrolls sideways with a hidden scrollbar and Copy leaves the window
(SHELL-1, DRAFTS-2). The action tray covers lyric text and grows over a selection (SHELL-7). The
YouTube video floats over timestamps and, at 1100, over lyric lines (MEDIA-10). The header picker
and the performer picker's second step open on top of the lines they are about (SHELL-8,
PERFORMERS-4). On a phone with the keyboard open, fixed chrome leaves five lines of lyrics
(PHONE-3).

Instances: SHELL-1, SHELL-7, SHELL-8, DRAFTS-2, MEDIA-10, MEDIA-15, REVIEW-11, REVIEW-12,
PERFORMERS-4, PERFORMERS-9, PHONE-3, PHONE-4, PHONE-12, PHONE-14, REFERENCE-12.

Two rules cover them. Copy and Export are the last controls to leave the toolbar: SHELL-1 and
DRAFTS-2 both propose pinning the output group and letting the title truncate. A floating surface
opens clear of the text it is about or takes reserved space (SHELL-7, SHELL-8, MEDIA-10,
PERFORMERS-4), and a position row stays pinned while its list scrolls (REVIEW-11, PHONE-4).

### A Musixmatch draft shows less than a Genius draft

After linking, a Musixmatch draft has no link control, no scope label and no local-word underline
in the editor, and linking has no discovery (LINKEDGE-5). A tagged section silently runs on to the
next tag (LINKEDGE-4). Voices assigned in a Musixmatch draft are left out of `Copy Musixmatch` and
nothing says so (PERFORMERS-14). `Read the guide` from a Musixmatch 'scribe opens a page marked
Genius (REFERENCE-3), and the Musixmatch guide's entries have no examples (REFERENCE-10).

Instances: LINKEDGE-4, LINKEDGE-5, LINKEDGE-12 (the Musixmatch case was read in code),
PERFORMERS-14, DRAFTS-7, REFERENCE-3, REFERENCE-10. Related, for a Genius draft headed to
Musixmatch: Export sits behind a switch (DRAFTS-5, PHONE-13) that a format card can turn off
(SHELL-13).

This list is a floor. The Review and phone auditors did not walk a Musixmatch draft. In one place
Musixmatch leads: its tag card is the pattern SHELL-2 asks the Genius picker to copy.

One decision covers it: whatever a Genius draft shows about links, sections and platform, the
Musixmatch draft shows too (LINKEDGE-5), or says in place that it does not (PERFORMERS-14).

### One defect reported from two areas

| Defect                                                     | Reported as              |
| ---------------------------------------------------------- | ------------------------ |
| Toolbar pushes Copy and Export off the window under 78rem  | SHELL-1, DRAFTS-2        |
| `chorus` then Enter writes `[Pre-Chorus]`                  | SHELL-2, PHONE-7         |
| `Ctrl+Z` dead after a panel fix, a batch or `Replace all`  | SHELL-3, REVIEW-2        |
| Focus falls to the page after draft and paste actions      | SHELL-9, DRAFTS-6        |
| `Ctrl+Alt+P` with a bare caret refuses invisibly           | SHELL-10, PERFORMERS-6   |
| Linking entries preselect differently                      | LINKEDGE-7, PHONE-2      |
| The linking review is screens long                         | LINKEDGE-9, PHONE-1      |
| Linked scope sits on a header that is off screen           | LINKEDGE-2, PHONE-8      |
| The bulk fix reports nothing visible                       | REVIEW-3, PHONE-6        |
| The guide's workbench link lands on the second-tab notice  | REFERENCE-4, PHONE-9     |
| Export is absent from a default Genius draft               | DRAFTS-5, PHONE-13       |
| The edited object has several names                        | DRAFTS-9, REFERENCE-13   |

## What to fix first

Ranked by how often a transcriber pays the cost times how bad it is when they do, with silent
damage to lyrics and lost work first whatever their frequency. Severity and effort are the
auditors'; the order across areas is this document's judgment, and where two items were close the
one the owner named went first. Items 1 to 7 are the damage and lost-work block. Two items
from the original list, the half-edited linked copy (LINKEDGE-1) and the linking review, are
fixed and no longer in it.

| #   | Problem                                                                                                                                                                                 | Direction                                                                                                                                             | Findings                                                                      | Effort                               |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| 1   | `chorus` then Enter in the header picker writes `[Pre-Chorus]`, several times per Genius song                                                                                           | Put exact and prefix matches first and open on the likely header                                                                                      | SHELL-2, PHONE-7                                                              | S                                    |
| 2   | An edit, an assignment or a timing tap in a linked section changes other sections; the notice is on a header that is off screen or in a 2 second toast                                  | State the scope where the caret or the picker is, and leave a receipt naming the sections reached with the opposite one key away                      | LINKEDGE-2, LINKEDGE-3, PERFORMERS-3, MEDIA-6, PHONE-8                        | M each                               |
| 3   | Timing changes are outside undo, `Ctrl+Z` after one removes a text edit elsewhere, and `Retime lyrics` overwrites finished times from the first tap                                     | Put timing writes on the editor's history; let a retime replace old times only when accepted; a printable key in a run does not write                 | MEDIA-1, MEDIA-4, MEDIA-5                                                     | M, M, S                              |
| 4   | One character typed in the original discards every edit made in the export                                                                                                              | Keep the edited export, mark it as based on an older original, and offer `Update from original` or `Keep my edits`                                    | DRAFTS-1                                                                      | M to L                               |
| 5   | A performer edit writes an attribution nobody chose: a name retyped in one header renames it in every header, a pre-pressed singer makes a joint voice, cut and paste drops the singer  | A typed existing name reassigns this section only; a press replaces the pre-selection; hold the legend name while its passage is in flight            | PERFORMERS-1, PERFORMERS-2, PERFORMERS-12                                     | M each                               |
| 6   | The first `Replace` changes a line that was never on screen; `Replace all` rewrites inside other words and drops capitals                                                               | Reveal a match before replacing it; match whole words and say what was left out; carry capitals                                                       | SHELL-4, SHELL-5                                                              | S, M                                 |
| 7   | In Musixmatch a tagged section runs on to the next tag, so linking compares verse lines and a full-version choice would carry them; the editor shows no sign of a link                  | End a tagged section at its stanza or draw its extent; give the section rule the Genius header's link control and scope readout                       | LINKEDGE-4, LINKEDGE-5                                                        | M, M to L                            |
| 8   | The open Review card never shows the lyric it decides, on every decision                                                                                                                | Draw the flagged line and its diff inside the card, as the phone's open finding does, and list every place of a multi-place row                       | REVIEW-1, REVIEW-10, PHONE-5                                                  | M                                    |
| 9   | After a Review fix, a batch fix or `Replace all`, `Ctrl+Z` does nothing, and the batch has no preview and no visible report                                                             | Bind undo at the window outside text fields; give every fix a visible line with the count, the lines touched and Undo                                 | REVIEW-2, REVIEW-3, REVIEW-6, SHELL-3, PHONE-6                                | S for undo, M for the batch          |
| 10  | Under 78rem the toolbar pushes Copy and Export off the window with no cue                                                                                                               | Pin the output group to the trailing edge and let the title truncate                                                                                  | SHELL-1, DRAFTS-2                                                             | M                                    |
| 11  | Resting the pointer on an underline takes the Review panel away from the row being read                                                                                                 | A hover owns only its popover; the panel moves on a press                                                                                             | REVIEW-4                                                                      | S                                    |
| 12  | Focus falls to the page after paste, New, Open, rename, `Replace all` and reload, and a refused shortcut shows nothing                                                                  | Hand focus to the lyrics after any action that removes its own control; route refusals through `report`                                               | SHELL-9, SHELL-10, DRAFTS-6, PERFORMERS-6                                     | S, S, S to M, S to M                 |
| 13  | Sync mode shows no mark on the line the next tap will write, and `Esc`, taught as pause, ends the run                                                                                    | Mark the line the next tap will write, and keep `Esc` as play and pause inside a run                                             | MEDIA-2, MEDIA-3                                                              | M, S to M            |
| 14  | Giving a whole section to one singer, the commonest case, needs an exact drag or two questions                                                                                          | Add a section-level route and offer `Whole section` at the first question                                                                             | PERFORMERS-4                                                                  | M                                    |

Six of these have a part rated S that can land alone: item 1, MEDIA-5 in item 3, SHELL-4 in
item 6, the window-level undo in item 9, item 11, and SHELL-9 and SHELL-10 in item 12.

Next in line, and outside the list only because desktop is the primary surface or the audience is
narrower: PHONE-3 and PHONE-4 (every phone session), REFERENCE-1 and REFERENCE-2 (guide search and
the assistant's permission state), LINKEDGE-8 and LINKEDGE-10 (the rest of linked editing).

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
editing, the only evidence is one line of 12px text beside a header, and the panel says nothing
about the caret. The redesign answers the first half. The second half is open (LINKEDGE-2,
LINKEDGE-3).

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
  for linked editing and audio ergonomics inside the dialog (not built).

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
bottom, which names the whole press. A Musixmatch 'scribe gets the same dialog from `Manage`, with
membership fixed. The contract is `docs/subsystems/section-links.md`.

| The sample task: link three choruses and fix the typo | Before                                          | After                                                        |
| ------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------ |
| Keys                                                   | 97                                              | 7 (`Enter`, `Shift+Tab` twice, `↑` twice, `Enter`, `Ctrl+Enter`) |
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
  undo restored the text.
- `e2e/linking.spec.ts` (6 tests) and `e2e/mobile-workbench.spec.ts` (16 tests, WebKit) pass
  against that build.

Not checked: a real screen reader, a real phone and its keyboard, IME composition, songs past six
sections or 16 lines, and whether a transcriber unfamiliar with the old flow reads the stacked
wordings as intended. No one but its builder has used it.

### Findings that remain

| ID          | Severity                      | Problem                                                                                                                                                                                                                  | Direction                                                                                                                                                         | Effort | Evidence                                                                                 |
| ----------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| LINKEDGE-2  | High                          | The only statement of where an edit will go is a label beside the section header: off screen at 32 of 50 caret stops moving up through 16-line choruses, and after any jump                                              | Pin the linked section's header while the caret is inside it, and mark shared and local stretches in the text                                                     | M      | `linkedge-53-scale-long-caret-deep.png`                                                  |
| LINKEDGE-3  | High                          | After a linked edit nothing shows what changed elsewhere: ` (Yeah)` typed as a local ad-lib landed in all three choruses with no mark or message                                                                         | A receipt at the caret naming the copies reached, with the opposite in one key, and a gutter mark on touched lines until the next save point                      | M      | `linkedge-17-living-after-adlib-typed.png`                                               |
| LINKEDGE-4  | High                          | Musixmatch: a tagged section runs on to the next tag, so the review compared the untagged verse after a chorus, and `Use one section's full version` would carry those lines (the overwrite itself was not performed)    | End a tagged section at its stanza, or draw its extent and refuse linking while untagged stanzas sit inside it                                                    | M      | `linkedge-82-mxm-linking-lyrics-disclosed.png`, `linkedge-88-mxm-manage-review.png`      |
| LINKEDGE-5  | High (for Musixmatch writers) | A Musixmatch draft has no discovery and no prechecked set, and after linking the editor shows no link control, scope label or local-word underline; typing `s` in one stanza changed three                               | Give the Musixmatch section rule the Genius header's link control and scope readout, run the same discovery, and name sections by kind and ordinal                | M to L | `linkedge-118-mxm-all-tagged-linking.png`, `linkedge-85-mxm-caret-in-linked-stanza.png`  |
| LINKEDGE-8  | Medium                        | A typo fixed by hand leaves words that read the same silently unlinked (`Only this section`); the way back is three presses inside Manage                                                                                | Offer the reconnection where and when a local edit makes the words match again, and count unlinked matches in the overview                                        | M      | `linkedge-15-living-after-typo-fixed-by-hand.png`, `linkedge-95-undo-reconnect-preview.png` |
| LINKEDGE-10 | Medium                        | `Edit this section only` is drawn on one header line and has five names, and `Ctrl+Shift+L` from another linked section turns the mode on there instead of ending it                                                     | Show the mode at the editor's edge while it is on, make the key end it from anywhere first, and use one name                                                      | S      | `linkedge-28-local-caret-elsewhere.png`, `linkedge-29-local-shortcut-other-section.png`  |
| LINKEDGE-13 | Low (was Medium)              | No key opens the link review for the section the caret is in; the keyboard route is the Linking tab or tabbing to the header's link button                                                                               | Bind a key that opens the review on the caret's section                                                                                                           | S      | `.audit/ux-audit/findings-linkedge.md`                                                   |
| LINKEDGE-14 | Low                           | A paste that replaces a linked section's header drops that member with no notice                                                                                                                                         | A visible notice when a paste removes a member, with Undo                                                                                                         | S      | `linkedge-112-groups-overview-after-paste.png`                                           |

LINKEDGE-13 and LINKEDGE-14 are what is left of two findings the redesign mostly closed. Their
severities here are this document's, not the auditor's.

What stays open after the redesign:

- The editing half: LINKEDGE-2, LINKEDGE-3, LINKEDGE-8 and LINKEDGE-10. Neon proposes a sticky
  strip for LINKEDGE-2 when the header scrolls out. The dotted underline on local wording already
  exists (`.ll-link-divergent` in `src/lib/editor/extensions/section-link-marker.ts`), and
  LINKEDGE-2 found it too faint to tell a word shared with two of three copies from one shared
  with all.
- Cases beside LINKEDGE-1 that its fixes left alone. Where an ad-lib was typed under
  `Edit this section only`, a line typed over from another copy now reaches that copy whole
  (`Take me back (Oh-oh)`). The run still divides in two variants: when the ad-lib was typed and
  then deleted, the copy reads the same as the others but takes the first key only (`T`), and
  when the caret leaves the line and comes back in the middle of the rewrite, the second run
  stays out of that copy, which the scope label says. A line break typed at the end of a copy's
  own ad-lib line stays local, which its scope label says. In Musixmatch a continuing key still
  stops at that edge; that was read from the code, not walked.
- Musixmatch: LINKEDGE-4 and LINKEDGE-5. The Musixmatch `Manage` review is the new dialog, but its
  list still has no discovery, and the editor still shows no link control or scope.
- The same consequence reached from other areas: the performer picker's scope (PERFORMERS-3), the
  linked fill (MEDIA-6), the assistant's link card (REFERENCE-8) and the phone scope notice
  (PHONE-8).
- A second link of the same kind (two choruses that differ from the first pair) is offered as its
  own set and the first link as one unchecked box. That was read from the model, not walked.

## Review and diagnostics

Walked with a 58-line song (45 decisions in 57 places) and a 149-line one (68 decisions). Cleaning
the first to zero took 54 presses on the new-user path.

| ID        | Severity      | Problem                                                                                                                                                                                                | Direction                                                                                                                                              | Effort | Evidence                                                              |
| --------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | --------------------------------------------------------------------- |
| REVIEW-1  | High          | The open card never shows the lyric it decides; the words are 650 to 900px to the left, on each of the 54 presses                                                                                      | Draw the flagged line with its strike and wash diff inside the open card, as the phone's open finding does                                             | M      | `review-06-clean-step-1.png`                                          |
| REVIEW-2  | High          | After a fix pressed in a card or a popover, `Fix all 2` or the bulk fix, `Ctrl+Z` does nothing and no Undo is offered; the toolbar Undo is the only way back                                           | Route `Ctrl+Z` to the editor history while focus is in Review or on the page body, and give fixes the toast with Undo that ignores get                 | S to M | `review-logs/keys.log` (D2, D4), `review-logs/batch.log`              |
| REVIEW-3  | High          | `Fix N issues automatically` rewrote lines 5, 8, 11, 15 and 43 with no preview and no visible report; it promised `37 decisions left` and the list showed 40                                           | Mark the rows it will settle and draw their diffs on hover or focus; afterwards keep a visible line with the count, the lines touched and Undo         | M      | `review-11-bulk-hover.png`, `review-12-bulk-after.png`                |
| REVIEW-4  | High          | Resting the pointer 0.45s on an underline opened a different row in the panel, scrolled it 243px, and left it there                                                                                    | A hover owns only its popover; the panel changes its open row on a press                                                                               | S      | `review-36-hover-retargets-panel.png`                                 |
| REVIEW-5  | Medium        | After a fix, "next" follows severity order until a row is hand-picked, then line order: `Fix all 2` on row 5 led to row 19 and scrolled 1216px                                                         | Offer the order as a visible choice (`By severity` or `By line`) and lead in the order drawn                                                           | M      | `review-14-fixall-row.png`, `review-16-fixall-after.png`              |
| REVIEW-6  | Medium        | After `Ctrl+V` or Undo the open card points at a line that is off screen; `Remove the period` changed line 2 with its diff 571px above the viewport                                                    | Treat a whole-document paste as the toolbar paste is treated, and reveal a place that is out of view before the first press can land                   | S      | `review-43-ctrlv-first-row-diff-offscreen.png`                        |
| REVIEW-7  | Medium        | Rows read identically (nine titled `This lyric line starts with a lowercase letter.`; 19 of 68 rows share a title), and a collapsed row hides whether it is one press, a choice or typing              | Group for display by rule and message, and spend the collapsed row's second line on the flagged words and the fix label                                | M      | `review-51-long-scrolled.png`                                         |
| REVIEW-8  | Medium        | `F2` does nothing a second time until `Escape`; the taught `Alt+Shift+↓` duplicates the current lyric line when focus is in the lyrics (58 lines became 59)                                            | One pair of next and previous keys that works from the lyrics, the popover and the panel                                                               | S to M | `review-37-f2-stuck.png`, `review-logs/keys.log` (C)                  |
| REVIEW-9  | Medium        | `Ignore` on a `4 places` row ignored one place while its toast named the rule; no rule can be switched off, so a 16-place row is 16 presses in every draft                                             | Label the scope (`Ignore this place`, `Ignore all 4`) and offer a rule-wide switch that is restorable from the footer                                  | M      | `review-19-ignore-after-1.png`                                        |
| REVIEW-10 | Medium        | One word wrong five times is five presses of `Replace with don't`; where `Fix all 2` exists, its hover previews one place                                                                              | List every place with its diff in the open row and offer `Apply to all N` with a per-line opt-out                                                      | M      | `review-08-clean-step-12.png`, `review-15-fixall-hover.png`           |
| REVIEW-11 | Medium        | In a 5688px list nothing of the header stays in view; with Suggestions off the tab badge fell from 44 to 17, and the words saying 27 are hidden sit after the last row                                 | Pin one compact line (position, chips as counts, a jump to the open row) and show the badge as `17 of 44`                                              | S      | `review-51-long-scrolled.png`, `review-44-filter-suggestions-off.png` |
| REVIEW-13 | Low to Medium | `[Chorus x2]` made three rows that disagree, one a warning whose only action is `Ignore`; `Choose header` on `(Intro)` left `(Intro)` standing as a lyric line                                         | One row per header line owned by the most specific rule; give the placeholder row a route; let the picker replace a parenthesized part name            | M      | `review-59-chorus-x2-placeholder.png`, `review-58-header-picked.png`  |
| REVIEW-14 | Low           | Toasts use rule-family names (`Ignored “Section headers: header missing”.`), and one count is `decisions`, `issues` and `diagnostics` by surface                                                       | Have the toast repeat the card's sentence or the flagged words, and use `decisions` and `places` wherever a count shows                                | S      | none cited                                                            |

Confidence is High except REVIEW-10, REVIEW-13 (the auditor did not read why each rule fires) and
REVIEW-14, all Medium.

REVIEW-1 is paid on every decision and its model already ships on the phone. REVIEW-2 and REVIEW-4
are the cheap pair: a window-level undo and a hover that no longer moves the panel. REVIEW-3 needs
the receipt described under the first pattern.

## Editor and shell

Walked at 1440, 1100 and 900 wide: structuring a raw paste, typing a song, find and replace,
discovery without docs, the dock, Preferences, undo, and keyboard-only use.

| ID       | Severity | Problem                                                                                                                                                                                              | Direction                                                                                                                                                 | Effort                           | Evidence                                                                                       |
| -------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------- |
| SHELL-1  | High     | Under 78rem the toolbar scrolls sideways with a hidden scrollbar: at 1100 `Copy Musixmatch` starts at x=1053, and with a 52-character title both outputs start past x=1094                           | Pin the output group to the trailing edge and let the title truncate, or fold Compare, Export and language into the `Document` menu the phone has         | M                                | `shell-toolbar-02-musixmatch-long-title-1100.png`, `shell-logs/toolbar.log`                    |
| SHELL-2  | High     | Typing `chorus` and Enter in the header picker writes `[Pre-Chorus]`; the picker always opens on `Intro`, even for a stanza identical to an earlier `[Chorus]`                                       | With a query, put exact then prefix matches first; open on the likely answer; give the common parts the tag card's single keys                            | S                                | `shell-structure2-01-chorus-trap.png`                                                          |
| SHELL-3  | High     | `Ctrl+Z` does nothing after the bulk fix, a card fix or `Replace all` by keyboard, because focus is outside the lyrics; none shows a toast with Undo                                                 | Bind undo and redo at the window when focus is not in a text field; return focus to Find after `Replace all`, with the status saying `Replaced 7`         | S                                | `shell-undo-02-after-bulk.png`, `shell-search2-01-after-replace-all-keyboard.png`              |
| SHELL-4  | High     | The first `Replace` changed line 2 of a 99-line document from a caret on the last line; its preview drew two screens above the view                                                                  | Reveal the current match when the query or replacement changes, and never replace a match that is not visible                                             | S                                | `shell-search3-01-current-match-offscreen.png`                                                 |
| SHELL-5  | Medium   | `Replace all 18` for `me` gave `Carry you hoyou`; `hold` to `wait` lower-cased every line start; only the count hints at either                                                                      | Match whole words when the query is a whole word and state the remainder; carry each match's capital to its replacement                                   | M                                | `shell-search-06-substring-damage.png`                                                         |
| SHELL-6  | Medium   | Toolbar Undo skipped a performer add and a title rename and emptied the document instead; the control never names the step                                                                           | Name the step on the control (`Undo typing`); put title, roster and ignore on the stack, or keep each action's own Undo until the next action             | M for the label, L for one stack | `shell-undo2-02-undo-across-tools.png`                                                         |
| SHELL-7  | Medium   | The action tray covers lyric text, and a selection grows it from 166 to 341px over the words selected; at 1100 it hides everything past about character 34 of the row                                | Move `Selection language` beside the selection so the tray keeps one width, and give the sheet a top inset equal to the tray                              | S to M                           | `shell-widths-1440-02-selection-under-tray.png`, `shell-widths-1100-02-selection-under-tray.png` |
| SHELL-8  | Medium   | `[+]` inserts at the stanza's start, above the caret's line, or above the line just typed, under one title (`Section header`), on a card that covers up to 13 lines of the stanza                    | Title the card with its target, make the end of a section's last line start the next section, and anchor the card beside the stanza                       | M                                | `shell-structure-05-picker-inside-headed-section.png`, `shell-typing-03-header-at-line-end.png` |
| SHELL-9  | Medium   | Focus falls to the page body after paste, sample, `Replace all`, a title rename and every reload; the lyrics are then 13 to 14 Tabs away and no key returns to them                                  | Any action that removes its own control hands focus to the lyrics, and one key returns to the lyrics from anywhere                                        | S                                | `shell-misc-01-tabbed-into-editor.png`, `shell-logs/misc.log`                                  |
| SHELL-10 | Medium   | A shortcut that refuses (`Ctrl+Alt+P` with no selection, `Ctrl+Shift+L` outside a linked section, `Ctrl+.` with nothing fixable) writes its reason to a visually hidden region and draws nothing     | Route keyboard refusals through the shared `report` path (toast and announcement)                                                                         | S                                | `shell-refusals-01-refusal-ctrl-alt-p.png`, `shell-logs/refusals.log`                          |
| SHELL-11 | Medium   | About forty shortcuts exist and the workbench names a handful; the list is at `/docs/shortcuts/`, four presses away in the same tab, and coming back leaves Undo disabled                            | A shortcuts sheet inside the workbench rendered from `shortcuts.ts`; Undo and Redo tooltips with their keys; answer `Ctrl+H` and `Ctrl+S`                 | M                                | `shell-prefs-06-shortcuts-page.png`, `shell-search-04-goto-line-panel.png`                     |
| SHELL-12 | Medium   | A collapsed dock hides its count from sighted users, reopens on `F2` with the same finding also drawn as a popover, and is forgotten on reload                                                       | Collapsed stays collapsed: `F2` answers with the popover alone, the toggle carries a visible count, and the choice persists                               | M                                | `shell-dock-09-collapsed.png`, `shell-dock-10-collapsed-f2.png`                                |
| SHELL-13 | Low      | Pressing the already-chosen Genius card on a new draft switches `Musixmatch tools` off everywhere                                                                                                    | A format card sets the switch only while no value has ever been stored                                                                                    | S                                | `shell-prefs-04-after-genius-card.png`                                                         |
| SHELL-14 | Low      | The picker writes `[Verse]` then `[Verse 2]`, and Review then raises `This verse should be numbered 1`                                                                                               | When the picker writes `Verse 2`, number the earlier bare `Verse` in the same undo step and say so                                                        | S                                | `shell-structure-05-picker-inside-headed-section.png`                                          |

Confidence is High except the roster part of SHELL-6 (Medium, seen in a draft started by typing).
In SHELL-11 the browser's own handling of `Ctrl+H` and `Ctrl+S` is inferred from the page not
preventing them.

Four of the fourteen are High and three of those are rated S: the picker's ranking (SHELL-2), a
window-level undo (SHELL-3) and revealing a match before replacing it (SHELL-4). The fastest
structuring path found was the Review-led loop (`Ctrl+.`, Enter, letters, Enter), which nothing
teaches.

## Performers

Walked with an untagged 35-line duet, the same song pasted with Genius legends, an 83-line song
with a four-voice chorus, a linked copy and a Musixmatch draft. Attributing the duet by pointer
took 36 presses, 10 of them overhead: 4 to clear the selection Apply leaves behind and 6 to
unpress a pre-pressed singer.

| ID            | Severity | Problem                                                                                                                                                                                             | Direction                                                                                                                                                                 | Effort                                                | Evidence                                                                             |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| PERFORMERS-1  | High     | Typing `Kito` over `Jun` in one header renamed Jun in the Chorus header too and added a second roster row named Kito; the only feedback was a screen-reader line                                    | When the typed name is another roster performer, reassign this section only; for a real rename show the roster rename's notice with `Undo` and `Only this header`         | M                                                     | `performers-71-header-typed-over-name.png`                                           |
| PERFORMERS-2  | High     | The picker opens with the current singer pre-pressed, so pressing only the ad-lib's singer wrote a joint voice (`<i>Mara Lune & Kito</i>`)                                                          | A press replaces the pre-selection; a joint voice is a deliberate gesture (a modifier press or a `Together` toggle)                                                       | M                                                     | `performers-43-adlib-picker-prepressed.png`, `performers-45-adlib-naive-result.png`  |
| PERFORMERS-3  | High     | An assignment in a linked chorus changed Chorus 2 and the Outro; the picker carried no scope line, and the header note named only Chorus 2                                                          | In the picker, list every section whose header or lyrics will change, with `Only this section` as a switch there                                                          | M                                                     | `performers-111-linked-picker-open-notes.png`, `performers-112-linked-spread-top.png` |
| PERFORMERS-4  | High     | Giving a whole section to one singer needs an exact multi-line drag or two questions, and at the second question the card covers the lines it asks about                                            | Add a section-level route (a header press, or the chord with a bare caret); offer `Whole section` at step one; open the card clear of the remaining lines                 | M                                                     | `performers-161-step-two-focus-lost.png`, `performers-07-picker-step-two.png`        |
| PERFORMERS-5  | Medium   | After Apply the passage stays selected, so the next drag inside it selected nothing, twice in a row; a coarser synthetic drag moved a character                                                     | Collapse the selection to the end of the passage once an assignment has applied                                                                                           | S                                                     | `performers-21-selection-kept-after-apply.png`                                       |
| PERFORMERS-6  | Medium   | Refusals are spoken only: the chord with a bare caret, a fifth voice group (Apply closes as if it worked), and `Already plain text`; the picker has no route to clear a section's singer            | On a bare caret select the line and open the picker; keep a blocked card open and say why; make "nobody" a real answer (`Clear section singer`)                           | S to M                                                | `performers-156-fifth-voice-refusal.png`, `performers-51-unassign-section-dead-end.png` |
| PERFORMERS-7  | Medium   | Removing a performer used in four headers asks the same bare confirm as an unused one, then draws the two-singer Chorus in the remaining singer's solo color                                        | Drop the confirm for an unused performer; state the consequence in the armed row; never draw a joint voice with an unresolved member as the remaining member              | S for the copy and the unused case, M for the drawing | `performers-84-remove-armed.png`, `performers-85-removed-in-use.png`                 |
| PERFORMERS-8  | Medium   | Renaming Jun to the existing name Kito made two identical roster rows and `[Chorus: Mara L. & Kito, <i>Kito</i>]`                                                                                   | When Save matches another performer, answer in the row: `Kito already exists. Merge Jun into Kito`, or keep editing                                                       | S                                                     | `performers-64-rename-to-existing.png`                                               |
| PERFORMERS-9  | Medium   | At rest a single-voice line's singer is a 4px color bar; a joint voice takes a color on no roster row, a rename recolors, and the hover label joins a joint voice with a comma                      | A short name tag at the first visible line of each gutter run; keep a color through a rename; list joint voices in the roster; write joint labels with `&`                | M                                                     | `performers-154-long-gutter-hover.png`, `performers-22-all-attributed.png`           |
| PERFORMERS-10 | Medium   | `Ctrl+Alt+P` and the starting point are disclosed only inside a collapsed `How to assign voices` in the Performers tab                                                                              | Draw `Assign voices` in the tray while the selection is assignable, with the chord in its tooltip; open the help while the roster is empty                                | S to M                                                | `performers-02-performers-panel-empty.png`                                           |
| PERFORMERS-11 | Medium   | A picker opened by the pointer loses the keyboard at the second question: Escape, Enter and typing did nothing                                                                                      | Once a key is pressed inside the card, the card owns focus for the rest of the flow, including the remount                                                                | S                                                     | `performers-161-step-two-focus-lost.png`                                             |
| PERFORMERS-12 | Medium   | Cutting an ad-lib removed its singer from the header in the same edit; pasting it back restored the italics and not the name, and Review raised a finding                                           | Hold the legend name while its passage is in flight, or restore it when the same styled text is pasted back into that section                                             | M                                                     | `performers-188-adlib-moved.png`                                                     |
| PERFORMERS-13 | Low      | `Performers by section` numbers sections by position, so `4. Verse` means `[Verse 2]`; its entries are not links                                                                                    | Show the header's own name and make each entry jump to its section                                                                                                        | S                                                     | `performers-156-fifth-voice-refusal.png`                                             |
| PERFORMERS-14 | Low      | In a Musixmatch draft nothing says the voices stay out of `Copy Musixmatch`; they surface only in `Export to Genius`                                                                                | State the destination in the panel and build the by-section list from the retained voices                                                                                 | S                                                     | `performers-134-mxm-adlib-assigned.png`, `performers-135-mxm-export-genius.png`      |
| PERFORMERS-15 | Low      | One pair of questions has five wordings and two orders, and the same thing is a performer, a voice and a slot                                                                                       | One noun and one pair of questions, asked in the same order from both routes, each naming its section                                                                     | S to M                                                | `performers-186-review-route-step-one.png`, `performers-187-review-route-step-two.png` |

Confidence is High except PERFORMERS-14 and PERFORMERS-15 (Medium), the reason the Outro changed
in PERFORMERS-3 (Medium) and the moved character in PERFORMERS-5 (Low, synthetic drag only).

PERFORMERS-2 and PERFORMERS-4 are the two commonest cases, an ad-lib by the other singer and a
section sung by one person, and both are the slow ones today. PERFORMERS-1 is the silent one: the
natural fix for a wrong attribution changes attributions elsewhere. PERFORMERS-5 is rated S and
removes 4 of the 36 presses.

## Audio and sync

Walked with a 25 second silent fixture and two public YouTube links. This build offers YouTube by
link and a local file only.

| ID       | Severity | Problem                                                                                                                                                                                                 | Direction                                                                                                                                                         | Effort                                               | Evidence                                                                         |
| -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| MEDIA-1  | High     | Timing changes are outside undo: after six taps `Ctrl+Z` kept all six times, jumped to line 49 and removed a word typed there; `Delete line timings` cannot be undone either                            | Put timing writes in the editor's history, one step per tap, nudge or clear, with a linked fill and a delete-all as single steps                                  | M                                                    | `media-17-undo-after-run.png`                                                    |
| MEDIA-2  | High     | Sync mode still reads much like normal editing: no mark shows the line the next tap will write, and the only legend is `Esc stops` (the accent rail, which never drew, is fixed)                                | Mark the next line in its gutter cell, and replace `Esc stops` with the run's whole key legend                                                  | M | `media-12-sync-entered.png`, `media-66-edge-resting.png`, `media-67-edge-syncing.png` |
| MEDIA-3  | High     | `Esc` plays and pauses at rest, ends the run from the editor, and only pauses from a dock tab; the `Pause` tooltip still says `Esc` during a run, and `F8` is shown nowhere                             | Keep `Esc` as play and pause inside a run and make leaving the run its own press; drop `Esc` from the reconnect hint where the browser cannot honor it            | S to M                                               | `media-15-sync-after-escape.png`, `media-21-sync-pause-tooltip.png`              |
| MEDIA-4  | Medium   | `Retime lyrics` starts playback from 0:00 and overwrote two finished times in two taps, with no confirm, no notice and no undo                                                                          | Replace old times only when a retime completes or is accepted (`Keep new timing`, `Restore previous`)                                                             | M                                                    | `media-60-retime-entered.png`                                                    |
| MEDIA-5  | Medium   | A stray `x` during a run typed into the lyric (`xCarry me home`), ended the run and paused, with a screen-reader announcement only                                                                      | A printable key during a run does not write: swallow it with a visible notice, or end the run without inserting it and say so                                     | S                                                    | `media-16-sync-typed-letter.png`                                                 |
| MEDIA-6  | Medium   | One tap in a linked chorus timed all four lines and jumped the tape about 3s; a 2 second toast was the only notice, and it called both sections `Chorus`                                                | Mark filled cells as derived until played or accepted; keep the notice with `Time by hand` in the strip until the next section; name sections as Linking does     | M                                                    | `media-29-linked-fill-toast.png`                                                 |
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
severity of MEDIA-12 (Medium). The reconnect case in MEDIA-3 was seen in headless Chromium only.

MEDIA-1 makes every other timing finding more expensive, because a timing mistake cannot be taken
back. MEDIA-3 is the reflex trap: the key taught for pause throws the user out of a run.

## Drafts and export

Walked first run, five drafts, switching, search, delete, copy, export, compare, reload, a second
tab, import and backup.

| ID        | Severity | Problem                                                                                                                                                                                               | Direction                                                                                                                                                         | Effort                        | Evidence                                                                              |
| --------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------- |
| DRAFTS-1  | High     | One `!` typed in the original replaced an edited Musixmatch export with a fresh one: no warning before, no notice after, and Undo does not restore it                                                 | Keep the edited export and mark it as based on an older original; on reopening offer `Update from original` and `Keep my edits`                                   | M to L                        | `drafts-24-export-dialog-edited.png`, `drafts-29-export-dialog-after-original-change.png` |
| DRAFTS-2  | High     | The defect in SHELL-1: at 1100 `Copy Musixmatch` runs from x=1053 to x=1219, and with a 75-character title Copy's right edge is at x=1484                                                             | Keep Export and Copy fixed at the trailing edge, truncate the title, and fold Undo, Redo, language and Compare into `Document`                                    | M                             | `drafts-79-w1100-musixmatch-copy-clipped.png`, `drafts-61-w1100-long-title.png`       |
| DRAFTS-3  | Medium   | The first keystroke fixes the format for good; the cards do not return on Backspace or Undo, and remaking the draft is 6 presses that drop the title and 10 section tags                              | Keep the format fixed and add `Duplicate as Musixmatch` (or `as Genius`); say `fixed once you start writing` in the tray                                          | M                             | `drafts-05-firstrun-cleared-after-char.png`, `drafts-74-misc-remade-as-musixmatch.png` |
| DRAFTS-5  | Medium   | The start tray promises Export, and a default Genius draft has none: the route is Preferences and a switch, 5 presses to the clipboard the first time                                                 | One `Export` control on every populated toolbar that opens all outputs; `Musixmatch tools` governs only the tag and the Musixmatch panels                         | M                             | `drafts-04-firstrun-one-char.png`, `drafts-20-export-preferences-tools-switch.png`    |
| DRAFTS-6  | Medium   | After New, Open, rename, import and reload, focus is never in the editor; switching drafts by keyboard is about 29 keys, and no shortcut opens the menu                                               | Finish each action with focus in the editor at the restored caret (desktop only), and give Open and New a key each                                                | S to M                        | none cited                                                                            |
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

DRAFTS-1 loses deliberate work with no warning and no way back, and the export dialog's own header
(`Make lyric changes in your main Genius draft`) sends the user into it. DRAFTS-2 hides the
product's exit action under 78rem with a Musixmatch draft, with `Musixmatch tools` on, or with a
long title.

## Phone and touch

Walked in WebKit as an iPhone 13 (390x664), with "keyboard open" simulated by shrinking the
viewport to 390x398. The emulator draws no keyboard.

| ID       | Severity | Problem                                                                                                                                                                                                       | Direction                                                                                                                                                              | Effort                                | Evidence                                                                          |
| -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------- |
| PHONE-3  | High     | With the keyboard open, 147px of fixed chrome leaves 5 lyric lines, 4 visual rows with audio attached, and 1 line in landscape (the keyboard height is an estimate)                                           | Collapse the title and Copy rows while the editor has focus, put Copy on the title row, and draw the time column only in sync mode or once a line has a time           | M                                     | `phone-keyboard-01-write-keyboard-open.png`, `phone-media-03-keyboard-open.png`   |
| PHONE-4  | High     | In 5 of 7 opens, a finding's `All findings` button and its pager were scrolled above the pane's top edge                                                                                                      | Pin the back and pager row to the top of the decision pane and let only the card scroll under it                                                                       | S to M                                | `phone-review-09-underline-tap-fresh.png`, `phone-review-15-after-last-fix.png`   |
| PHONE-5  | Medium   | The Review list names lines by number on a screen that shows no lyrics; two link rows differ only by `Line 11` and `Line 15`                                                                                  | Put the flagged lyric on each row in place of the source name, and name the section on link rows                                                                       | M                                     | `phone-review-02-review-list.png`, `phone-linking-18-review-link-rows.png`        |
| PHONE-6  | Medium   | `Fix 2 issues automatically` changed the hidden editor and reported to a live region only                                                                                                                     | Answer in place with the shared feedback row: `Fixed 2 on line 53. Undo`                                                                                               | S                                     | `phone-review-16-batch-feedback.png`                                              |
| PHONE-7  | Medium   | The defect in SHELL-2 (`chorus` then Return writes `[Pre-Chorus]`), and the picker's rows are 32px with Chorus seventh in a 208px list                                                                        | Rank exact and prefix matches first, order the list by what is likely next, use 44px rows, and do not focus the field on touch                                         | S for the ranking, M with the ordering | `phone-keyboard-03-section-picker-typed-chorus.png`                               |
| PHONE-8  | Medium   | In Write the scope notice clips to `Also edits Chorus 2 and C…` on a header that leaves the five-line window (what a link review changed is now stated in Linking with `Undo`)                                                     | Show the scope in the fixed strip above the editor (`Editing 3 choruses`)                                         | M                                     | `phone-linking-27-write-after-link.png`, `phone-linking-28-typed-in-linked-chorus.png` |
| PHONE-9  | Medium   | `Read the guide` opens a new tab whose `App` link lands on "open in another tab"; no other phone view links to the guidelines                                                                                 | Open the guide in a sheet over Review, or navigate in the same tab and restore the finding on return; add `Guidelines` to `Document`                                   | M                                     | `phone-guide-02-app-link-second-tab.png`                                          |
| PHONE-10 | Medium   | The performer picker's name field takes focus on open, which raises the keyboard over the roster (its 13px size, which would zoom the page on iOS, is fixed)                                                                    | Leave the field unfocused until tapped when the roster already has names, and give the step buttons the touch floor                                          | S                                     | `phone-performers-03-picker-empty.png`                                            |
| PHONE-11 | Medium   | After a visit to Review, the next underline tap only places the caret, because Review left a one-character selection behind (seen three times in headless WebKit)                                             | Collapse the selection when Review hands back to Write                                                                                                                 | S                                     | none cited                                                                        |
| PHONE-12 | Medium   | A touch tablet gets the phone's one-view layout at 820x1180 and 28 to 34px tray targets at 1180x820                                                                                                           | Between about 46rem and 68rem on touch, rest in the stacked layout an open finding already uses, and apply the touch floor to the tray                                 | M to L                                | `sheet-phone-tablet.png`                                                          |
| PHONE-13 | Low      | Export is absent from the phone toolbar unless `Musixmatch tools` is on, and the file exports live under Tools, Song                                                                                          | List every way out in the `Document` menu                                                                                                                              | S to M                                | none cited                                                                        |
| PHONE-14 | Low      | First-run collisions: `Choose a format` sits on the ghost `[Chorus]` line, the menu stays open after `New 'scribe`, and the first character pushes the typed line down 44px                                   | Drop the ghost lines when the tray rises with the keyboard, close the menu after `New 'scribe`, and reserve the Copy row from the start                                | S                                     | `phone-firstrun-03-focused-short-viewport.png`, `phone-drafts-02-new-draft.png`   |

Confidence is High except PHONE-11 and PHONE-13 (Medium). The mis-tap risk in PHONE-8 is inferred
from two adjacent 24px targets.

PHONE-4 is paid after every fix in the core review loop and is rated S to M. PHONE-3 decides how
many lines a phone transcriber sees while typing. PHONE-1 and PHONE-2, the phone's linking review,
are closed by the dialog described under Section linking.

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
- The dotted underline on local wording updates live and is the only evidence in the lyric text.
- The same typo in two of six choruses collapses into one version, and one choice fixes both.
- Panel section names (`Chorus 1`, `Refreng 2`) drop performers and stay short with long and
  Norwegian headers.
- Two unrelated `[Bridge]` sections are not offered, and the Review finding stays quiet for
  unrelated repeats.
- `Line N` buttons move the editor to the section.
- Unlinking is reversible with one undo. It was one press inside Manage; in the dialog it is a
  tick box and the button that names it (`Unlink Chorus 3`), or `Unlink all`.
- Musixmatch `Connected lyrics` is the only place in either format that lists what is shared and
  with whom.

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

### Where the reports disagree

- **A refused `Ctrl+Shift+L`.** The LINKEDGE keep list says it "answers with a visible message".
  SHELL-10 says the reason goes to a visually hidden region and nothing is drawn. Read at HEAD,
  the refusal calls `announce` in `src/lib/editor/keymap.ts`, which sets the live-region text and
  adds no toast. That matches SHELL-10.
- **The scope label's accuracy.** LINKEDGE found it truthful every time for typing. PERFORMERS-3
  saw `Also edits Chorus 2` while the Outro's header changed too. Both can hold if the label
  describes typing at the caret and not a header rewrite; nobody checked.
- **A mark on local wording.** The design brief, and Neon's proposal built on it, say nothing in
  the lyric text marks local wording. LINKEDGE-2 saw a faint dotted underline, and the style
  exists in code.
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
  loss of position memory.
- **The toolbar fold.** SHELL-1 offers folding Compare, Export and language into `Document` as an
  alternative. DRAFTS-2 keeps Export pinned and folds Undo, Redo, language and Compare. DRAFTS-2
  also puts the threshold at 1240px, and 78rem is 1248px at the default font size.
- **Phone linking length.** The pane is 5.8 screens tall in both reports. "Nine screens" is the
  scrolling the task takes, down, back up and down again.
- **The 2.7 screens.** That figure comes from the design brief's walk of three choruses. The
  LINKEDGE report's own measurements are 2.4 screens (six choruses), 2.0 (a 16-line chorus) and
  2.35 (a hook inside a verse).
- **LINKEDGE-4's overwrite.** The report's title says linking "can overwrite verse lines". The
  walk saw the verse lines in the comparison and did not apply a full-version choice.
