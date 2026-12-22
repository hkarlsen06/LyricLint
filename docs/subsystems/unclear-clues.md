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
  (`src/lib/clues/lexicon.txt`), fetched the first time a card opens. No lyric leaves the browser.
- A clue is evidence the reader can see and change. The rhyme is the word another line ends on, the
  length is that line's syllable count, the sounds are what was typed. Each is a control, and
  `Any` takes it out.
- The rhyme scheme comes from the song's own lines (`findPartners`): pairs the same distance apart
  vote, pairs at the same place in their stanza loudest. When they vote against every candidate the
  card starts on `Any` instead of claiming a rhyme (`likely`).
- Ad-libs in parentheses neither rhyme nor count, unless the gap is inside them. Words after the gap
  mean there is no rhyme to follow. A line that reads the same around the gap offers its words.
- English only (`cluesAvailable`), because the word list is. No way in draws for another language.
- Ways in: `Clues` at the end of the caret's line (not on touch, where it would wrap and move the
  lyrics), `Ctrl-Alt-W`, and `Clues` on a row of Song's
  `Unclear lyrics`. None draws or answers during a sync run. The card closes when the lyrics change.
- Every word on offer is on screen at once. On a phone the card takes the top of the visual viewport
  instead of the space beside the gap, and scrolls only when a keyboard leaves it too little.
- `lexicon.txt` is generated. Change `scripts/build-clue-lexicon.mjs` and run it. Slurs are withheld
  by hash (`scripts/clue-lexicon-withheld.txt`). Keep `lexicon-notices.md` with the file.
- Pinned in `gap-clues.test.ts` and `unclear-clues.svelte.test.ts`.
