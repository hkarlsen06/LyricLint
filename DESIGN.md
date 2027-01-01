# LyricLint Design System

## Design Direction

LyricLint is a precise editorial instrument for long transcription sessions. The interface uses a restrained, cool-neutral palette (near-achromatic surfaces at hue 285) so source text remains primary, with color reserved for actions, diagnostics, and performer identity, and one violet accent that marks what is current. It should feel calm, approachable, and comfortable for long writing sessions. The workbench is a chrome frame holding one raised document sheet. It gives the document room, names every tool in a compact dock, and uses space instead of structural hairlines; a hairline appears only as a divider between groups of commands or as the edge of an edge-to-edge pane. Findings read as a list; the active finding alone becomes a raised surface for a decision, with an accent rail down its leading edge. The finish is measured against current professional tools (Geist, Linear, Raycast, Zed): crisp radii that track control height, ringed elevation, choices drawn as segmented controls, and headings that tighten as they grow. A new draft is a designed start: the format decision is asked in the document it decides. Marks inside the document (counts, section breaks, the caret's line) are drawn to sit with the type rather than over it.

The dark theme is tuned for a transcriber working at a desktop in a dim room. The light theme supports daylight editing without turning the canvas into stark white.

## Token Source

The canonical implementation is `src/lib/ui/styles/tokens.css`. Components consume semantic custom properties instead of literal colors, dimensions, radii, or timings.

### Color

- Surfaces come in two families with different jobs, and the split is load-bearing.
  - **Elevation** is `--color-canvas` (recessed) and `--color-surface` (raised), plus `--color-overlay`. Two levels, deliberately. The light theme runs out of headroom just short of white, so anything above `--color-surface` earns its place with a shadow rather than more lightness.
  - **Fill** is `--color-fill-subtle` → `--color-fill` → `--color-fill-strong`, stepping from the surface _toward the text color_: darker in light, lighter in dark. Because the direction is perceptual rather than a lightness value, hover, selection, and emphasis read the same way in both themes. `--color-chrome` aliases the first step for flat bands like the toolbar.
  - A card or panel never takes a fill step deeper than `--color-fill-subtle`, so no card can cross its own canvas. Dropping a row to `--color-canvas` to mark it as recessed is the elevation family, not the fill ramp, and is allowed; that is what the recessed level is for.
  - The dark anchors are charcoal, not near-black. A canvas down at the bottom of the range compresses every level above it into the darkest fifth, which is how a tab strip and the list beneath it ended up reading as one unbroken black field. Surfaces also carry very little chroma, so a violet cast never competes with the diagnostics colored on top of them.
  - **Both schemes spend comparable tonal range, and the light one is the wider of the two on purpose.** Its whole ladder used to fit inside 6.3 points of lightness where dark spent 8.5, and the step carrying the most area on screen (a chrome band against the document beside it) was 2.8 points of that. The model was never wrong; the steps simply did not arrive, so every boundary in the window fell to its hairline and the workbench read as one white sheet ruled into boxes. The paper stayed put and the levels under it moved down, because there is no room above it. Light gets the wider steps because the eye adapts to the brightest thing in view, so a near-white grey separates less than the same delta does among the charcoals, and this is the scheme meant for a lit room.
  - **Light-mode shadows are not a garnish on the lightness step, they are the only cue above `--color-surface`**, which is why they used to be the weakest thing in the system, at 8%–18% against dark's 35%–55%, and are not any more. `--shadow-raised` is what a full-width row lifted out of a run of touching rows takes; it casts at both its top and bottom edges, because such a row is clipped left and right by its own column and a shadow below it alone reads as the row _beneath_ being lower.
  - **The active diagnostic rises in both schemes.** Resting findings are transparent on chrome, so opening one adds `--color-surface` and `--shadow-raised` without moving it. This replaces dark selection’s recessed well: with the resting cards removed, elevation now consistently identifies the decision being worked on. The rule index (`.rules__index`) remains recessed because its container clips an outer shadow.
- Every performer identity has a solid (`--performer-*`, the roster swatch, picker dot, and editor gutter segment) and a tint (`--performer-*-tint`, used for legend names and every voice on mixed lyric lines) on the same hue. Adjacent physical lines led by the same performer merge into one fully rounded gutter run; hovering any part of the run reveals its performer label. Hues stay fixed across themes; only lightness and chroma move.
- A segmented control's track is `--color-track` with `--shadow-track`: the recessed level with a hairline, set below the canvas in dark so the well still reads against the chrome.
- Text and borders use `--color-text`, `--color-text-muted`, `--color-border`, and `--color-border-strong`.
- Controls use the `--color-control-*` family.
- Accent is reserved for primary action, selection, and current state. It is violet (hue 292), chosen by elimination: the severities hold coral, amber, green and blue, and an accent sharing the suggestion blue made every current state read as one more suggestion. Violet sits opposite the wordmark's amber, so the brand and the interface read as one pair. The window spends it where it answers "what is current": the open tool, the open finding, the chosen format, the caret's line number, and text selection. Focus stays neutral.
- Error, warning, suggestion, success, and manual-review colors each have foreground and soft-surface roles.
- Every color is expressed in OKLCH. Pure black and pure white are intentionally absent.

### Typography

- UI: `--font-ui` is IBM Plex Sans, shipped as a self-hosted variable face.
- Inline keyboard shortcuts inherit their surrounding font and size, keeping key names on the prose line. A smaller monospace face makes them appear lowered; fix the shared typography rather than applying positional offsets. Shortcut tooltips may use their own metadata size on their separate line.
- Source and markup: `--font-mono` is IBM Plex Mono, shipped as self-hosted static weights, since no variable cut of Plex Mono exists.
- Lyric words: `--font-lyrics` is Karla, shipped as a self-hosted variable face (normal and italic), with `Programme` leading the stack unshipped (tokens.css says why). The words are prose somebody reads for an hour; the markup inside a line stays `--font-mono` through the same decoration that dims it (`markup-dim.ts`), so "this is source" is carried by tone and type together, and an annotation link dims only its wrapper (`[` and `](id)`), because the fragment between them is sung words, not source. Karla runs small in its em, so every surface consuming `--font-lyrics` also applies `--font-lyrics-size-adjust`, which normalizes whatever face the stack resolves to Plex's x-height ratio, a deliberate no-op on every Plex face.
- Fixed product scale: `--font-size-2xs` through `--font-size-xl`
- Headings tighten as they grow: panel and dialog headings take `--tracking-heading` (-0.012em). Body and UI text keep the face's own spacing.
- Line-height roles: tight headings, compact UI, body copy, and editor text
- Weight roles: regular (400), medium (500), semibold (600) and bold (700), four distinct faces; IBM Plex tops out at 700. Medium and semibold are Plex's own masters, not the 550 and 650 they used to be: at those values every control label sat near semibold and every heading near bold, which flattened the hierarchy the roles exist to draw. Controls take medium, headings and the chosen item take semibold.

All faces are self-hosted from `static/fonts` and declared in `src/lib/ui/styles/fonts.css`. The mono faces carry explicit `font-weight` _ranges_ rather than single values: the ranges keep each token on its own face whatever value it takes (under default CSS matching the earlier 550 and 650 resolved to the 600 and 700 faces, silently collapsing medium, semibold, and bold into one another in the editor).

Body text is `--font-size-md`; the document is `--font-size-editor` (`lg`), a step above the UI ramp because it is the thing being read and written for an hour at a time; compact metadata is `--font-size-xs` or `--font-size-sm`.

In dark the document also reads in its own tone: `--color-text-reading` steps down from `--color-text`'s 97% to 90%, because a document of near-white glyphs on a near-black surface halates over a long read. Labels and titles keep the full tone; the two are identical in light.

Line length is a token, not a per-component decision: `--measure-prose` (66ch) caps explanatory copy, `--measure-reference` (76ch) caps the rule reference's pages, and `--measure-editor` (96ch) caps both the CodeMirror surface and the mock editor so the two wrap at the same column. A measure cap belongs to the text, never to a box that also carries structure: a `max-width` on an element drawing a divider shortens the divider with it, so cap such an element with end padding instead and let its border box span the surface.

**The editor's measure is a runaway-line cap, not a reading measure**, which is why it is half again as wide as prose and does not follow the same reasoning. A wrap costs more in the editor than anywhere else in the product: the line number, the timestamp cell, the performer bar and the anchor all address a lyric line by sitting against one visual row, so a wrapped line draws one lyric line as two rows with a single number and a single timestamp cell beside the pair, and the gutters the anchoring design rests on start disagreeing with the document. At a prose-width 76ch that was happening to ordinary lines (a lead vocal with a parenthesized ad-lib after it runs to about 80 characters routinely), and because the cap is carried by end padding, the active-line wash went on running to the edge of a pane a third wider than the text, so the editor appeared to wrap with visible room to spare. The number is set where a line stops being a lyric and starts being a transcription error.

The rule reference's pages are `--measure-reference` rather than the editor's measure for the same reason read from the other side: they are pages of copy that happen to quote short reviewed examples, so following a lyric-line cap upwards would widen the prose around the samples without ever changing where a sample wraps.

### Spacing and Shape

- Spacing follows the `--space-*` scale from 0.125rem to 3rem. Padding and margins consume tokens; related edges derive from the same owner instead of independent optical offsets.
- Inline diffs share `--inline-diff-padding` and `--inline-diff-gap` across the editor and comparison surfaces. These are type-relative spacing roles, while panel and control insets use the fixed spacing scale.
- Radius tracks control height. Standard controls use `--radius-control`, which the workbench sets to `--radius-sm` (8px, about a quarter of a 32px control); panels and the document sheet use `--radius-panel` (`--radius-md`, 12px); floating overlays use `--radius-overlay` (`--radius-lg`, 16px), so an overlay's 16px inset holds 8px controls with concentric corners. A segmented track and the tray around its buttons add their inset to the control radius for the same reason.
- Pills are reserved for compact categorical chips and badges, not ordinary action buttons.
- Diagnostic severity is a distinct colored glyph on the meta line, without a chip background or border. Keep its word in the accessible tree and tooltip; the rule reference also shows the word visibly. `SeverityTag` owns both presentations.
- A diagnostic states its facts on one line under the message: severity, line number, citation. Provenance is the link on that line, not a footer of block citations; the section cited and the verified date are the link's tooltip. One citation sits inline, two or more fold behind a `Sources` disclosure so the line stays one line. The line number is a small tabular tag; the citation is present but quiet (muted, unbolded, no underline, a greyscale favicon) until the pointer or focus reaches it, because the message and the decision lead a finding.
- Every tool panel sets its text on `--panel-inset` from its content edge, so Review, Song, Preferences and the rest share one column.
- Text above a rounded box stands `--box-inset` inside the box's edge, which is the box's radius divided by pi (`tokens.css`). Flush with the true edge, the text looks as if it hangs outside the corner. Look at the whole screen to decide which of the two moves:
  - Where a heading or prose shares the label's line, the text stays on that line and the box goes out into the gutter on both sides (`.box-outset`, or `.box-outset--start` for a row of buttons that ends short). The tool panels with fields, the dialogs, the assistant and the site's reading pages do this.
  - Where the label is the only text on its line, the label goes in (`.box-label`). The section picker and the drafts menu's import form do this.
  - A label inside an outset field takes `.box-label` too, which puts it back on the shared line. `Select` does this for its own label.
  - One screen uses one distance, set by its largest radius, so stacked boxes keep one edge. Filled buttons stacked with the fields follow them.
  - Leave alone centred text, a box that runs edge to edge, a box with an icon or another control ahead of it, text that already has a larger inset, and a row whose fill reaches back past its text.
  - A scroll port clips, so give it the room inside its own padding before a box stands out of it.
- Circular icon targets use `--radius-round`.

All ordinary buttons share the same control radius, height, padding, focus ring, disabled treatment, and state transition. A control may change emphasis through color or border, not through an unrelated silhouette.

### Interaction

**Zero layout shifts is the standard for interaction.** Selecting a version, toggling a setting,
entering a pending state, or cancelling it must not move existing controls or the passage being
read. Keep action slots and their geometry stable across labels; replace a secondary action in its
existing slot instead of inserting another control. Announce transient status without adding prose
above the current decision. Reserve preview space from the actual possible content at the current
width, including wrapping and multiline text; do not clip content or guess a fixed height.

Progressive disclosure may intentionally add the requested content **below** its trigger, keeping
the trigger and preceding content anchored. Navigation, viewport changes, and explicit changes to
which items are displayed are intentional structural changes; ordinary selection is not. Animation
only moves a shift more slowly and is not a substitute for stable geometry. Verify the positions
of controls and neighboring content before and after real interactions on desktop and touch widths.

- Standard control heights are small, medium, and large.
- Focus uses `--focus-ring-width`, `--focus-ring-offset`, and `--color-focus`.
  The ring is neutral gray in both themes, with theme-specific lightness.
  The offset is the negative ring width, keeping the outline inside the control
  so scroll ports cannot clip it. Focus styling does not change control geometry.
  Text entry is the exception: browsers match `:focus-visible` on every click into a field,
  so a text field or the editor draws no ring. The caret marks it, and a field's resting
  edge firms to `--color-border-input` (on the wrapper when the wrapper draws the field).
- State transitions use 120 to 240 milliseconds and `--ease-out-quart`. The cap is what it costs to answer an action: the result has to be settled before the user looks for it, and an overshoot past the target reads as the control missing and correcting. Nothing that reports state may reach past this.
- On load and each ’scribe opening or creation, viewport lyric lines and diagnostic rows
  reveal in top-to-bottom order,
  fading from transparent to opaque over `--duration-workspace-entrance` (400ms), with
  `--duration-workspace-stagger` (60ms) between starts compressed to a maximum
  `--duration-workspace-stagger-limit` (720ms). Only opacity changes, using
  `--ease-in-out-cubic`; positions remain fixed. This user-requested entrance may use temporary opacity;
  interaction immediately reveals everything. Its prepaint mask expires after two seconds,
  readiness never waits for completion, and ordinary edits never replay it. New empty
  ’scribes reveal their placeholder lines.
  See [Motion usage](docs/motion.md) for its bounded lifetime.
- Navigation between pages starts a shared wordmark splash while the destination loads.
  It completes the spring and radial explosion before uncovering a ready destination.
  Navigation and editor readiness proceed independently; new input dismisses it immediately,
  and reduced motion skips the minimum. It does not replay on direct loads, query or fragment changes,
  draft changes, or browsing between topics and checks within the mounted guide or between docs pages.
- The brand lockup is the one exception, and it is one because it reports nothing: `--duration-brand` and `--ease-spring-out` exist for it alone. Its easing overshoots on purpose.
- Travel between rests (a whole surface pulled from one place to another, like the reference sections' column push) uses `--ease-in-out-cubic`. `--ease-out-quart` launches at full speed, which is right for a state answer and reads as thrown when the thing moving is a column rather than a control.
- Surfaces that arrive never fade or travel. A menu lifts: it is at its resting place and full strength from the first frame while its shadow deepens from a control's edge to its own over `--duration-slow` (`.surface-lift`). A modal dialog arrives whole while its backdrop dims over `--duration-medium`; its own large blurred shadow does not animate, because WebKit re-rasterizes it every frame. Controls ease fill and color (the dock's tools and the format cards their edge too); the open finding's rail grows from its middle. Leaving is instant. [Motion usage](docs/motion.md) lists each.
- Reduced-motion preferences suppress transitions and animations.
- Disabled controls recede through `--color-text-disabled`, `--color-control-disabled`, and `--color-border-disabled`, never through opacity.
- Every transient surface (picker, popover, menu) is dismissed three ways, and all three are required: `Escape`, its own closing control, and a pointer press outside it. The outside press is read on `pointerdown` and never moves focus: the press has already named where the user is going. Modal dialogs get the same behavior from their backdrop. The closing control covers an exit the user cannot see; a surface that closes itself on the pointer path (the hovered diagnostic popover, which ends when the pointer leaves) drops it rather than parking a second quiet button beside a consequential one.
- Opacity is never a state carrier anywhere in the system. It stacks, it drags contrast below AA, and it fades the border and focus ring along with the label. State that must be seen is carried by an opaque color plus a non-color cue (a strikethrough, a border style, an icon).

### Elevation and Layers

- Raised in-flow elements use `--shadow-raised`.
- The document sheet uses `--shadow-sheet`: a one-pixel ring for its edge, with the tone step from the chrome carrying the lift. It is one unblurred layer on purpose. The editor repaints on every keystroke and caret blink, and WebKit re-rasterizes any blurred or stacked shadow layer under it: a contact shadow and soft fall here more than doubled the export flow's time in the WebKit suite. Nothing that sits under the live editor takes a blurred shadow.
- Menus and anchored popovers use `--shadow-popover` or `--shadow-overlay`. Both follow the Geist material recipe: a one-pixel ambient ring carries the edge, a tight contact layer seats the surface, and a wide layer with a negative spread throws depth below it rather than a halo around it.
- The contrast tier wears `--shadow-contrast`: light along the top edge of the dark key in light, a shade along the foot of the near-white key in dark, and a contact shadow under both.
- In dark, every outward shadow token also carries a 1px inset light along its top edge, the light the shadow implies, falling on the edge that faces it. Dark surfaces separate by tone alone and the tones are deliberately close, so without it a raised surface reads as a matte rectangle rather than a lit object. It rides the shadow tokens so no surface can pick up one cue without the other.
- Named layer tokens keep toolbars, panels, menus, pickers, diagnostics, and toasts predictable.

## Component Rules

- There are exactly three button tiers, keyed to the _action_ and never to the surface it happens to sit on:
  - `.button--quiet` is a borderless text button, for reversible and secondary actions.
  - `.button` is the filled default, for ordinary actions: borderless, with `--shadow-control` carrying the edge. Icon-only actions use `.icon-button`.
  - `.button--contrast` is theme-inverting, for the one destination action per surface.
  - The tiers live in `src/lib/ui/styles/controls.css`.
- A set of mutually exclusive choices is a segmented control (`.segmented` in `controls.css`): ordinary buttons on one shallow track, the chosen one in the default tier (raised and ringed) and the rest quiet. Its state is the raise and `aria-pressed`, never color. Every segment keeps the same width whether chosen or not. The phone's Write, Review and Tools views use it; a fixed format is a tag in the same track without a raised face. The new-draft format choice is a decision with consequences rather than a view, so it is two described cards in the document sheet instead: resting cards recessed, the chosen one raised with an accent ring and a filled check.
- A command strip groups its controls by what they act on and parts the groups with an `aria-hidden` hairline divider, never with a change of tier.
- Dialogs are a title bar (heading, one muted sentence, an icon close), a body, and, where they act, an action band on chrome: the way back at the leading end, the outputs at the trailing end with the contrast action last. A body that is a document runs edge to edge between hairlines in the editor's paper and face, with no resize grip.
- Disclosures draw their own chevron (`.disclosure`), pointing at the content while closed and turning down when it is open; the browser's triangle belongs to no icon set in the product.
- `.button--danger` is a color modifier on the contrast tier and `.danger-text` on the quiet tier; neither is a fourth tier. There is no `.button--primary`: an accent-filled button duplicated the contrast tier's role, which is how one command ended up rendered two different ways on screen at once.
- One command gets one emphasis. If the same action appears on two surfaces, the surface that owns it takes the contrast tier and the other steps down to the default.
- There is no pill-shaped button variant; compact categorical elements are chips and badges, not buttons.
- Inputs, selects, and textareas share control surface, border, height, radius, focus, hover, disabled, and error vocabulary.
- A choice from a list is the shared `Select` (`src/lib/ui/primitives/select/`), never a native `<select>`: the trigger is a field on the control surface, and its list is a floating surface on the overlay tokens with the chosen row checked. It keeps the combobox role and its label, portals into an open dialog, and closes on Escape before the surface around it does.
- Diagnostic cards use severity colors only for labels and state emphasis. The source explanation remains neutral.
- Every decision about a diagnostic (the fix, ignore, the guided actions, a popover's close) shares one control geometry and one type size, in one row, in one order. Emphasis is carried by the button tier alone.
- A proposed edit is shown in the document as a diff, with outgoing text struck through in `--color-danger` and incoming text washed in `--color-suggestion`, rather than behind a preview step. The surface that shows it offers one control for the fix, labelled with the fix itself (`Replace with Don't`), never with a verb prefixed to a label that is already a command. Review's open card repeats the diff on the flagged line, in the lyrics' face, so the decision is read where it is made. Both draw from `--fix-preview-remove`, `--fix-preview-insert` and `--fix-preview-stroke`; neither names its own color.
- A diagnostic looks the same wherever it is shown. The linter panel's card and the editor's popover render the same severity marker, action row, and provenance from the same components, stacked in the same order: message, meta line, reasoning; each adds only its own chrome. The panel's place stepper, on a row with several places, and its lyric lines are the panel's own chrome between the meta line and the reasoning; the popover sits beside the real line and draws neither.
- Performer identity must include text or markup cues in addition to color.

## Accessibility

The shell targets WCAG 2.2 AA. Focus is always visible, color is never the only carrier of state, touch targets grow at narrow breakpoints, and motion respects user preference. Exact lyric markup is never replaced by decorative rendering. The temporary startup reveal leaves text in the accessible tree; focus or input immediately restores full visibility.
