# Clues for a `[?]`: what the song says about a word nobody can make out

Touches: `src/lib/clues/`, `src/lib/editor/extensions/unclear-clues.ts`,
`src/lib/editor/overlays/UnclearClues.svelte`, `src/lib/ui/tools/UnclearLyrics.svelte`,
`scripts/build-clue-lexicon.mjs`

## The rules

- The card never answers. It opens with no word chosen, a word is tried in the lyrics as a drawn
  preview, and only `Use word` or Enter writes it, as one undo step through `dispatchAtomic`. A person
  still has to hear the word. Nothing here may write, rank by what a song "probably means", or fill
  more than the one gap it was opened on.
- Everything runs on this device. The word list is a hashed asset of this site
  (`src/lib/clues/lexicon.txt`), fetched the first time a card opens. The service worker leaves it out
  of the install, caches it on that first fetch and carries it to the next version, so it then works
  offline (`service-worker.md`). No lyric leaves the browser.
- A clue is evidence the reader can see and change. The rhyme is the word another line ends on, the
  length is that line's syllable count, the sounds are what was typed. Each is a control, and
  `Any` takes it out.
- The rhyme scheme comes from the song's own lines (`findPartners`): pairs the same distance apart
  vote, pairs at the same place in their stanza loudest. When they vote against every candidate the
  card starts on `Any` instead of claiming a rhyme (`likely`).
- Ad-libs in parentheses neither rhyme nor count, unless the gap is inside them. Words after the gap
  mean there is no rhyme to follow. A line that reads the same around the gap offers its words.
- English only (`isEnglishLanguage`), because the word list is. No way in draws for another language,
  and `Ctrl-Alt-W` there says why.
- Ways in: `Clues` at the end of the caret's line (not on touch, where it would wrap and move the
  lyrics), `Ctrl-Alt-W`, and `Clues` on a row of Song's
  `Unclear lyrics`. None draws or answers during a sync run. The card closes when the lyrics change.
- Every word on offer is on screen at once. On a phone the card takes the top of the visual viewport
  instead of the space beside the gap, and scrolls only when a keyboard leaves it too little.
- `lexicon.txt` is generated. Change `scripts/build-clue-lexicon.mjs` and run it. Slurs, insults for a
  group of people and sexual violence are withheld by hash (`scripts/clue-lexicon-withheld.txt`).
  Swearing, sex, clinical words and descriptions of people that read badly unasked (`scripts/clue-lexicon-frank.txt`) are the file's last block and
  come up only for a typed sound, never for a rhyme alone.
- Both sources ask for their notices with every copy, so `lexicon-notices.md` opens the file.
- An open card holds the focus, whatever opened it: the field, or on touch the card itself, so no
  keyboard comes up unasked. A letter typed anywhere in the card goes to the field. Nothing may send
  the focus to the lyrics while the card opens, because the `[?]` is selected there and typing would
  replace it. Song therefore asks the shell for the passage with the `clues` intent, and the shell
  opens the card last, in place of focusing the lyrics (`Workspace.svelte`).
- The live region says how many words fit and which one is being tried.
- A word list that sends nothing for ten seconds is given up on (`load-lexicon.ts`). The card says so
  and offers `Try again`; reopening the card tries again too.
- Pinned in `gap-clues.test.ts`, `unclear-clues.svelte.test.ts` and `e2e/unclear-clues.spec.ts`.
