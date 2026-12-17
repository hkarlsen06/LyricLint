# LyricLint

A browser-based editor and linter for [Genius](https://genius.com/) lyric
transcriptions. Paste a transcription, see every formatting problem with the
Genius guideline that backs it, and copy clean markup back out.

[**Open LyricLint**](https://lyriclint.com/workbench/) ·
[Browse the rules](https://lyriclint.com/rules/) ·
[Rule catalog](docs/rules.md)

![The LyricLint workbench: a transcription in the editor with a diagnostic open in the linter panel, its cited Genius guideline, and its fix previewed in the document as a diff.](static/workbench.png)

Transcribing for Genius means getting a pile of conventions right by hand:
bracketed section headers, performer markup in literal HTML, ad-libs in
parentheses, curly apostrophes, unknown lyrics as `[?]`. LyricLint knows the
conventions so you can spend your attention on the song.

## What it does

### Every finding cites the guideline behind it

Diagnostics are grouped by severity and sorted so the ones worth fixing lead.
Each one carries the Genius guideline it comes from, as a link, so a finding
you disagree with is one you can go and check rather than one you have to take
on faith. Rules that are judgment calls say so, and offer no automatic fix.

Selecting a finding previews its fix **in the document, as a diff**: the text it
would drop stays put, struck through, with the replacement beside it. Nothing is
hidden and nothing is applied until you press the fix. Where a change repeats,
one press fixes every occurrence of it, and the panel can apply every safe fix
at once.

### Credit a voice by selecting it, not by writing the HTML

Performer markup is the part that costs the most and goes wrong the most: it is
literal HTML, it has to be balanced, the style slots have to be used in a
consistent order, and the section header's legend has to agree with every span
underneath it.

LyricLint does it as a selection. Select the words, choose the voice, and the
wrapper, the slot, and the header legend are written together as one edit you
can undo in one press. Two performers singing the same passage is one more
press, not a different workflow.

![Selecting part of a lyric line opens the performer picker. Choosing one voice for the phrase and then both voices for the rest of the section writes the section header's legend and wraps the phrase in italics markup, with each performer's colour running down the gutter.](static/workbench-performers.gif)

Every performer keeps a colour so you can see who sings each passage at a
glance, and **the colour is display only.** It never reaches the markup you copy
out, which stays exactly what Genius expects.

### Grammar and spelling, on your device

[Harper](https://writewithharper.com/) runs beside the Genius rules as a local
proofreader with no network and no account. Its findings arrive as ordinary
diagnostics, and where a reviewed rule already covers a token, the reviewed one
wins, so the panel never argues with itself.

![Hovering a wavy underline under “I has” opens a popover explaining that the verb must agree in number with the pronoun, citing Harper and advising that the suggestion be reviewed in context. Pressing “Replace with have” corrects the line and the underline goes.](static/workbench-harper.gif)

### Transcribe against the audio

Attach a local audio file, a YouTube video, or an Apple Music song, and the
transport sits under the document, where it is operated by keyboard rather than
looked at:

- `F7` / `F8` / `F9` for back, play/pause, forward, with `Ctrl`+`Alt`+`J`/`K`/`L`
  as a fallback on keyboards without media keys.
- A resume backs up two seconds, because the words either side of a pause are
  the hardest to place.
- Playback below 1× preserves pitch, because those are the speeds a transcriber
  actually reaches for.

**Sync mode** times the lines: press play and tap `Space` at the start of each
line while the caret walks down the document ahead of you. Once lines are timed,
back and forward step between them instead of nudging by seconds, and pressing a
timestamp jumps the audio there.

### Headers in the language you are transcribing

Section headers are checked against reviewed vocabulary for English, Norwegian,
Arabic, German, Spanish, French, Japanese, Korean, Danish, Italian, Portuguese, and Swedish, so `[Refreng]` and
`[코러스]` are both recognised as a chorus.

**A repeated chorus can be linked** so a fix lands in every copy at once, while
the words the copies genuinely differ on stay different, named explicitly
rather than quietly overwritten.

### Local first

- Transcriptions are stored in your browser, and linting never sends them to a
  server. There is no account or draft-sync backend.
- The workbench keeps working offline once it has loaded, and installs as an
  app.
- Two things contact a third party, each only when you ask: attaching audio
  from YouTube, Spotify, or Apple Music loads that provider's player per
  session; and the optional **rules assistant** sends the question you type to
  LyricLint's answering service, which forwards it to Anthropic through Cloudflare
  AI Gateway. If the assistant asks to read the open 'scribe, it is sent only
  after your explicit per-'scribe choice; the same consent gates edit proposals.
  Conversations are stored in your browser only; see
  [/privacy/](https://lyriclint.com/privacy/).
- `Delete all local data` in Preferences means it: drafts and assistant
  chats alike.

## Development

[Bun](https://bun.sh/) is required.

```sh
bun install
bun run dev
```

Run the complete local equivalent of CI (including a Chromium-only Playwright
install) with:

```sh
bun run test
```

The individual commands are `bun run check`, `bun run lint`,
`bun run test:unit -- --run`, `bun run assistant:test`, and
`bun run test:e2e`. Regenerate the assistant corpus after changing lint rules
with `bun run assistant:corpus`.

Create a production build with:

```sh
bun run build
```

### Product shots

The screenshots and the loop above are generated by driving the real workbench in
a real browser, so they cannot drift from the product as a severity colour or a
card's shape moves. Generate everything with:

```sh
bun run render:all
```

This generates the social preview, all three product stills, both detail WebM/GIF loops,
and the hero desktop/mobile videos, including responsive images and the dimensions manifest.
It builds the app, starts a private HTTP preview server on an available loopback port,
and closes it on completion, failure, or Ctrl+C. Captures run sequentially against that
fixed build. Requires Chromium installed for Playwright, Node, ffmpeg, and ffprobe.
Generated files land in `static/`; run your normal build again before deploying them.

Individual captures are also available against a running dev/preview server
(default `http://127.0.0.1:5173`, overridden with `ORIGIN`):

```sh
bun run render:workbench             # the hero shot
bun run render:workbench --performers # performer poster (PNG source → WebP)
bun run render:workbench --harper     # grammar poster (PNG source → WebP)
bun run render:motion                # the performer loop (webm + gif)
bun run render:motion --harper       # the grammar loop (webm + gif)
bun run render:motion --hero         # the hero loop (desktop + mobile webm)
```

The transcription in every one of them is invented line by line: a product shot
of a lyric linter is the one screenshot that must not contain a real
transcription, because it ships in the bundle and on every social card.

## Documentation

- [`docs/rules.md`](docs/rules.md) is the rule catalog and the sources behind it
- [`docs/architecture.md`](docs/architecture.md) explains how the pieces fit together
- [`docs/performer-tagging.md`](docs/performer-tagging.md) documents the markup model
- [`docs/roadmap.md`](docs/roadmap.md) covers what is planned
- [`AGENTS.md`](AGENTS.md) points coding agents at the skills for working in this repository

## Security

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
