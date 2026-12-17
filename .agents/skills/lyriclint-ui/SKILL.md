---
name: lyriclint-ui
description: UI rules for LyricLint. Load before any UI change, including components, styles, copy, confirmations, feedback and touch targets.
---

# LyricLint UI

`DESIGN.md` is authoritative for tokens, button tiers, pills, opacity, eyebrows and layout shift. Read the part that bears on the change. These rules apply to every UI change.

- No eyebrow labels above headings. A heading names its own section.
- Keep controls and reading positions stable through interaction. Progressive disclosure grows below its trigger. Verify geometry at desktop and phone widths with long text.
- Confirm in the existing surface (see below). Borders mark a real grouping, an independent action region, or a floating surface.
- Preserve visible focus, accessible names and announcements, reduced-motion preferences, and WCAG 2.2 AA.
- Consume semantic design tokens, including in the editor, without literal fallbacks. Ordinary buttons share one silhouette and the three emphasis tiers. Pills are for categories.
- State needs a non-color cue, and opacity never carries state. Every state has a second cue (shape, fill versus none, `aria-pressed`); disabled uses the disabled tokens.
- Put explanations beside the decision. Avoid a second command for the same job in one workflow, such as a second `Copy lyrics` beneath the toolbar. Contextual and responsive entry points may share an action and implementation.
- Feedback answers the action. Routine background saves need no visible success readout. Deliberate actions such as copying may confirm in place without moving neighbors. Refusals are visible and announced; use the shared feedback state when the action has no local error surface.
- Never offer an answer that cannot be carried out. A control, rate or source that will refuse when pressed does not draw (`availableRates`, `spotifyAvailable`, `appleMusicConfigured`).
- Nothing a finger types into is smaller than 16px. New fields inherit from the body or name `--font-size-editor` (`docs/subsystems/responsive.md`).
- Every transient surface dismisses on Escape, its own control, and an outside press, through `dismissOnOutside` (`docs/subsystems/shell.md`).

## No cards inside cards

Never nest a card, panel, or bordered or filled box in another. A follow-up step happens in place: swap the control's label, reveal a sibling control in the same row, or change the surface's own state. Destructive confirms too: a warning reads as prose in its section, not as a tinted danger box.

A two-step confirm:

- The trigger keeps its slot and changes its label (`Preview` becomes `Confirm`).
- The confirming control is the high-contrast CTA (`.button--contrast`).
- `Cancel` sits immediately to its right, quiet emphasis.
- Competing actions on the same surface (for example `Ignore this session`) are hidden while the confirm is pending, so one decision is on screen.
- A visually hidden `aria-live` region announces the pending state.

Canonical implementations: `src/lib/ui/tools/PreferencesPanel.svelte` and `src/lib/ui/layout/DraftMenu.svelte`.

## A card has to earn its border

A card separates something from something. Before drawing one, name the job: it groups items that repeat (a diagnostic among diagnostics), it marks a region the user acts on independently of its neighbors, or it lifts a surface above the page (a popover, a menu). Otherwise drop the border and let the content sit on the page background.

A card with nothing beside it separates its contents from nothing. Full-page messages (boot and error states) are prose on the canvas: constrain the measure with `max-width`, center it, and stop. Canonical implementation: `.error-page` in `src/lib/ui/styles/overlays.css`.

## Severity is a glyph

The severity on a diagnostic is a colored glyph (`.severity`, no fill, no border, no radius) leading the meta line ahead of the line number: `⚠ Line 47 · Use song part headers`. No chip, no word, no line of its own. Repetition that never varies stops being read, and a chip reads as one of the pressable severity filters above it. Three things hold it up, and removing any one puts severity back on color alone:

- The four glyphs separate at 12px in greyscale. `SeverityIcon.svelte` owns them, and `SeverityIcon.svelte.test.ts` asserts no two severities draw the same outline: `✕`, `!`, `i`, `✓`.
- The word stays in the accessible tree, `sr-only` inside the tag, and in its `title` for the pointer.
- The filter chip wears the same mark (`LinterPanel.svelte`).

`SeverityTag.svelte` takes `labelled`, and the rule reference keeps the word (`/guidelines/checks/[rule]`).

## Scoped styles

A component's styles live in its own `<style>` block. The global files under `src/lib/ui/styles/` hold only the foundations (`tokens.css`, `fonts.css`, `base.css`), vocabulary several templates draw (`.button*`, `.icon-button`, `.filter-chip`, `.list-row*`, `.panel-content`, `.site-prose`), classes that TypeScript applies or CodeMirror renders, and the shared touch floors in `responsive-shared.css` and `responsive.css`. A new rule for one component's markup goes in that component, with its phone overrides in an `@media` block. Svelte flags a scoped selector that matches nothing as a `css_unused_selector` warning in `bun run check` (it does not fail the run).

- Scoping adds one class of specificity, so a scoped rule beats a global rule it used to lose to on source order. Where a global floor must still win (the `:root .button` touch height), restate it in the component or lower the local rule with `:where()`.
- Scoping reaches only this template's elements. Parts rendered by a child component, a bits-ui part, `{@html}` or CodeMirror need `:global(...)`, anchored on an element the template owns.

Component tests load `global.css`, `workbench.css` and `site.css` through `vitest-setup-client.ts`, so a computed-style assertion sees the real tokens. Add no literal fallbacks to make a test pass.
