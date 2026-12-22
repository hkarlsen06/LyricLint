---
name: lyriclint-subsystems
description: Routes code changes under `src/` to the `docs/subsystems/` contract for the area. Load before changing shell, diagnostics, rules, drafts, performers, media, anchors, section links, editor, site, reference pages, product docs, responsive, service worker, the rules assistant, or CI.
---

# LyricLint subsystems

Find the row for your work and read the doc's `Touches:` header and `## The rules` before editing. The rules are the current contract. A spelling or formatting edit needs only the rules that bear on it. When behavior changes, update the rules in the same commit and mark any superseded text.

When delegating, paste the relevant rules into the subagent's prompt.

`src/lib/subsystem-docs.test.ts` requires every `docs/subsystems/*.md` to appear in a table row below and every path named here to exist. A new subsystem doc gets a row.

| Working on                                                                                                                                                                          | Read first                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Toolbar, tab strip, panels, the editor actions tray, tooltips and shortcut disclosure, the empty document, transient-surface dismissal, the assistant transcript, the dev tab title | `docs/subsystems/shell.md`           |
| Diagnostic cards and popovers, fix previews, batch fixes, the panel's reading order, the Harper merge                                                                               | `docs/subsystems/diagnostics.md`     |
| Adding or changing a lint rule, `settlesOn`, shared cross-rule predicates, policy cases, Harper tuning                                                                              | `docs/subsystems/rules-catalog.md`   |
| The drafts menu and switcher, autosave, recovery, any `DraftRecord` field                                                                                                           | `docs/subsystems/drafts.md`          |
| The performer roster, renames, the performer picker, header legends (parse, serialize, cleanup), `performers/transform.ts`                                                          | `docs/subsystems/performers.md`      |
| The transport and its keys, `MediaStrip`/`MediaPicker`, attachment persistence, cover art, draft naming from a song                                                                 | `docs/subsystems/media.md`           |
| The YouTube source                                                                                                                                                                  | `docs/subsystems/media-youtube.md`   |
| The Spotify source and its auth                                                                                                                                                     | `docs/subsystems/media-spotify.md`   |
| The Apple Music source and its token                                                                                                                                                | `docs/subsystems/media-apple.md`     |
| Line anchors, the timestamp gutter, sync mode, the linked fill, `[?]` moments and the Unclear lyrics list                                                                           | `docs/subsystems/line-anchors.md`    |
| The clues card for a `[?]`: rhyme, syllables and sounds, the word list                                                                                                              | `docs/subsystems/unclear-clues.md`   |
| Section links, the mirror, the Linking panel, `Edit this section only` (formerly `Type only here`)                                                                                  | `docs/subsystems/section-links.md`   |
| Clipboard copy/paste metadata, the audio drop, editor↔shell hooks (`createCallbackProxy`)                                                                                           | `docs/subsystems/editor.md`          |
| The landing page, generated shots and loops, the site palette and header, the wordmark, the favicon                                                                                 | `docs/subsystems/site.md`            |
| `/rules/`, `/guidelines/`, their search, `SectionSplit`                                                                                                                             | `docs/subsystems/reference.md`       |
| The product docs at `/docs/`: the catalog, content pages, figures, `render-docs.mjs`                                                                                                | `docs/subsystems/docs.md`            |
| Phone/touch behavior, `responsive.css`, mobile task views                                                                                                                           | `docs/subsystems/responsive.md`      |
| The service worker, offline behavior, deploy freshness                                                                                                                              | `docs/subsystems/service-worker.md`  |
| The rules assistant: `services/rules-assistant/`, `src/lib/assistant/`, provider and model, secrets, its deploy                                                                     | `services/rules-assistant/README.md` |
| CI, required checks, the production deploy, `.github/workflows/ci.yml`, `scripts/deploy-production.mjs`                                                                             | `docs/ci.md`                         |
