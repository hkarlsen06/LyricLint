import { StateEffect, StateField } from '@codemirror/state';
import type { EditorState, Extension, Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import { severityRank, type Diagnostic, type Severity, type TextRange } from '#lib/core/types.js';
import { dismissOnOutside, modalOwnsEscape } from '#lib/interaction/dismiss.js';
import { diagnosticTriggerAttribute } from '../contracts.js';
import type { RevisionedDiagnostics } from '../contracts.js';
import {
	carriesSettledDisplay,
	clearStaleDisplayEffect,
	editorCallbacksField,
	editorComposingField,
	editorRevisionField,
	isCompositionChange
} from './editor-state.js';
import { HoverIntent } from './hover-intent.js';
import { pressed } from './widget-press.js';

/**
 * The words the panel and the rule reference print, for the one place in the
 * editor a severity is read aloud rather than drawn.
 *
 * Spelled out here rather than imported: `SeverityTag.svelte` derives them
 * inside a component, so there is nothing to import, and this list is what a
 * screen reader hears, which `manual-review` is not.
 */
const severityWord = {
	error: 'Error',
	warning: 'Warning',
	suggestion: 'Suggestion',
	'manual-review': 'Manual review'
} satisfies Record<Severity, string>;

interface DiagnosticCluster {
	from: number;
	to: number;
	line: number;
	severity: Severity;
	diagnostics: Diagnostic[];
}

export const setDiagnosticsEffect = StateEffect.define<RevisionedDiagnostics>();

/** Serialized primary `from:to` of the diagnostic an underline belongs to. */
const diagnosticRangeAttribute = 'data-ll-diagnostic-range';
/** Serialized `from:to` of the particular primary or related range being drawn. */
const diagnosticAnchorAttribute = 'data-ll-diagnostic-anchor';

export function sortDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
	return [...diagnostics].sort(
		(left, right) =>
			severityRank[left.severity] - severityRank[right.severity] ||
			left.from - right.from ||
			left.to - right.to ||
			left.ruleId.localeCompare(right.ruleId)
	);
}

/**
 * Collapse only intersecting badges on the same physical line.
 */
function isValidRange(range: TextRange, documentLength: number): boolean {
	return (
		Number.isSafeInteger(range.from) &&
		Number.isSafeInteger(range.to) &&
		range.from >= 0 &&
		range.from <= range.to &&
		range.to <= documentLength
	);
}

function diagnosticLabel(cluster: DiagnosticCluster): string {
	if (cluster.diagnostics.length === 1) {
		return `${severityWord[cluster.severity]}: ${cluster.diagnostics[0]?.message ?? 'Diagnostic'}`;
	}
	return `${cluster.diagnostics.length} diagnostics on this line, highest severity ${severityWord[cluster.severity].toLocaleLowerCase()}`;
}

/**
 * Hold an opened cluster menu inside the sheet.
 *
 * The menu hangs from its badge, and a badge sits wherever its line ends: a
 * few characters in for most lyric lines, at the far edge for a long one. So
 * the menu opens from the badge's leading edge and is then held between the
 * text's own two edges, which is also what keeps it clear of the line numbers:
 * the gutter is outside the content it is clamped to.
 *
 * Read and written in the press that opens it. The menu is a child of its
 * line, so it scrolls and rewraps with the badge and needs no second look.
 */
function placeClusterMenu(view: EditorView, container: HTMLElement, menu: HTMLElement): void {
	const sheet = view.contentDOM;
	const padding = getComputedStyle(sheet);
	const bounds = sheet.getBoundingClientRect();
	const start = bounds.left + Number.parseFloat(padding.paddingLeft);
	const end = bounds.right - Number.parseFloat(padding.paddingRight);
	menu.style.maxWidth = `${Math.max(0, end - start)}px`;
	const anchor = container.getBoundingClientRect();
	const width = menu.getBoundingClientRect().width;
	const left = Math.max(start, Math.min(anchor.left, end - width));
	menu.style.left = `${left - anchor.left}px`;
}

function diagnosticClusterKey(cluster: DiagnosticCluster): string {
	return cluster.diagnostics
		.map(
			(diagnostic) =>
				`${diagnostic.ruleId}:${diagnostic.severity}:${diagnostic.from}:${diagnostic.to}:${diagnostic.message}`
		)
		.join('|');
}

class DiagnosticBadge extends WidgetType {
	/** The badge's own pending reveal, for the diagnostic it leads with. */
	private readonly hover = new HoverIntent<Diagnostic>((diagnostic) => {
		if (this.view && this.isCurrent(this.view)) (this.rest ?? this.activate)?.(diagnostic);
	});

	private view?: EditorView;

	/** Takes down the open cluster menu's dismissal listeners, while one is open. */
	private stopDismissal?: () => void;

	constructor(
		readonly cluster: DiagnosticCluster,
		/** The document revision these findings, and their fixes, were read from. */
		readonly revision: number,
		readonly activate: ((diagnostic: Diagnostic) => void) | undefined,
		/**
		 * The aimed press's own way in: the card that holds focus and therefore
		 * carries a `Close` and stands down the pointer-leave watcher. Bare focus
		 * keeps the preview above, so arriving here with Tab neither takes the
		 * caret nor puts the keyboard somewhere it has to guess its way out of.
		 */
		readonly activateIntent: ((diagnostic: Diagnostic) => void) | undefined,
		readonly review: ((diagnostic: Diagnostic) => boolean) | undefined,
		/** The pointer came to rest on the badge: a reveal that is not a press. */
		readonly rest?: (diagnostic: Diagnostic) => void
	) {
		super();
	}

	/**
	 * Close the cluster menu the ways every transient surface closes: a press
	 * anywhere else, and Escape. The badge is its own control and the third way.
	 *
	 * The press is the shared `dismissOnOutside`, attached by hand because a
	 * widget is not a component: it listens on the document (most of what is
	 * "anywhere else" is outside the editor), exempts the badge and its items,
	 * and moves no focus, since the press has already said where the user is
	 * going.
	 *
	 * Escape is read on the window in the capture phase, and only while a menu
	 * is open. A mouse press on the badge leaves focus in the lyrics, so the key
	 * arrives from the text and the editor's own Escape bindings would answer it
	 * first; it is also the key that plays and pauses the tape at rest. The menu
	 * is the surface on top, so it takes the key and nothing under it does. From
	 * inside the menu focus goes back to the badge, because the item it stood on
	 * is about to be hidden. A modal above the editor keeps its own Escape.
	 */
	private watchDismissal(container: HTMLElement, badge: HTMLElement, close: () => void): void {
		if (this.stopDismissal) return;
		const stopOutside = dismissOnOutside(close)(container);
		const escape = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape' || modalOwnsEscape(event.target)) return;
			// A menu whose line was redrawn out from under it has nothing left to
			// close, and must not keep a key that belongs to the transport.
			if (!container.isConnected) {
				close();
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			if (container.contains(document.activeElement)) badge.focus();
			close();
		};
		window.addEventListener('keydown', escape, true);
		this.stopDismissal = () => {
			if (typeof stopOutside === 'function') stopOutside();
			window.removeEventListener('keydown', escape, true);
		};
	}

	private stopWatchingDismissal(): void {
		const stop = this.stopDismissal;
		this.stopDismissal = undefined;
		stop?.();
	}

	/**
	 * A badge of an older revision is never kept, even where its findings read
	 * the same: its handlers hold fixes the editor would refuse, and an open
	 * menu closes when the lyrics change.
	 */
	eq(other: DiagnosticBadge): boolean {
		return (
			other.revision === this.revision &&
			diagnosticClusterKey(other.cluster) === diagnosticClusterKey(this.cluster)
		);
	}

	/** An edit carries the badge along until the refresh, and its offsets are old by then. */
	private isCurrent(view: EditorView): boolean {
		return view.state.field(editorRevisionField) === this.revision;
	}

	toDOM(view: EditorView): HTMLElement {
		this.view = view;
		const container = document.createElement('span');
		container.className = 'll-diagnostic-badge-container';
		// The whole container, not the badge alone: once the menu is open the
		// keyboard stands on an item rather than on the badge, and either is focus
		// the card must not be taken away from.
		container.setAttribute(diagnosticTriggerAttribute, '');
		const badge = document.createElement('button');
		badge.type = 'button';
		badge.className = `ll-diagnostic-badge ll-diagnostic-badge-${this.cluster.severity}`;
		const count = document.createElement('span');
		count.className = 'll-diagnostic-badge-count';
		count.textContent = String(this.cluster.diagnostics.length);
		badge.append(count);
		badge.setAttribute('aria-label', diagnosticLabel(this.cluster));
		badge.title = diagnosticLabel(this.cluster);
		badge.addEventListener('mousedown', (event) => event.preventDefault());
		const lead = () => (this.isCurrent(view) ? this.cluster.diagnostics[0] : undefined);
		// Reaching the badge with the keyboard or the mouse button is a decision
		// already made, so those reveal at once; only pointing serves the wait.
		const activate = () => {
			const diagnostic = lead();
			if (diagnostic) {
				this.hover.cancel();
				this.activate?.(diagnostic);
			}
		};
		badge.addEventListener('mouseenter', () => {
			const diagnostic = lead();
			if (diagnostic) {
				this.hover.arm(diagnostic);
			}
		});
		badge.addEventListener('mouseleave', () => this.hover.cancel());
		badge.addEventListener('focus', activate);
		container.append(badge);

		if (this.cluster.diagnostics.length === 1) {
			badge.addEventListener('click', () => {
				const diagnostic = lead();
				if (diagnostic && this.review?.(diagnostic)) return;
				activate();
			});
			// Enter and Space are the press, and what a press asks for is the card
			// that can be read and answered. The previewing one bare focus opened
			// offers no `Close` and would go on a mouse movement nobody made.
			pressed(badge, () => {
				const diagnostic = lead();
				if (diagnostic) {
					this.hover.cancel();
					this.activateIntent?.(diagnostic);
				}
			});
			return container;
		}

		const menu = document.createElement('span');
		menu.className = 'll-diagnostic-cluster-menu';
		menu.hidden = true;
		// A group of buttons rather than a `menu` of `menuitem`s: those semantics
		// announce arrow-key navigation, and there is none here: the items are
		// ordinary buttons reached with Tab. A disclosure is what this is, so
		// `aria-expanded` on the badge is the whole of what it needs.
		menu.setAttribute('role', 'group');
		menu.setAttribute('aria-label', 'Overlapping diagnostics');
		badge.setAttribute('aria-expanded', 'false');
		const closeMenu = (): void => {
			this.stopWatchingDismissal();
			if (menu.hidden) return;
			menu.hidden = true;
			badge.setAttribute('aria-expanded', 'false');
		};
		const toggleMenu = (): void => {
			// A press beat the wait: the menu is the answer now, and a card landing
			// on top of it a moment later would be answering a question already put.
			this.hover.cancel();
			if (!menu.hidden) {
				closeMenu();
				return;
			}
			const diagnostic = lead();
			if (!diagnostic || this.review?.(diagnostic)) return;
			menu.hidden = false;
			badge.setAttribute('aria-expanded', 'true');
			placeClusterMenu(view, container, menu);
			this.watchDismissal(container, badge, closeMenu);
		};
		badge.addEventListener('click', toggleMenu);
		// The disclosure the badge already was, now reachable: Enter and Space
		// never got here, because the document under this widget is
		// `contenteditable` and CodeMirror answers both of them first.
		pressed(badge, toggleMenu);
		for (const diagnostic of this.cluster.diagnostics) {
			const item = document.createElement('button');
			item.type = 'button';
			item.className = `ll-diagnostic-cluster-item ll-diagnostic-badge-${diagnostic.severity}`;
			item.textContent = `${severityWord[diagnostic.severity]}: ${diagnostic.message}`;
			item.addEventListener('mousedown', (event) => event.preventDefault());
			item.addEventListener('click', () => {
				this.hover.cancel();
				if (this.isCurrent(view)) this.activate?.(diagnostic);
				closeMenu();
			});
			// The badge's own split, one level down: a mouse press leaves the caret
			// where it is and previews, a key press asks for the card it can answer.
			pressed(item, () => {
				this.hover.cancel();
				if (this.isCurrent(view)) this.activateIntent?.(diagnostic);
				closeMenu();
			});
			menu.append(item);
		}
		container.append(menu);
		return container;
	}

	// The badge is rebuilt whenever its line's diagnostics change; a wait armed
	// against the old one must not fire against the new, and a watcher left on the
	// document would outlive the menu it was closing.
	destroy(): void {
		this.hover.cancel();
		this.stopWatchingDismissal();
	}

	ignoreEvent(): boolean {
		return false;
	}
}

class BlankLineDiagnosticWidget extends WidgetType {
	constructor(
		readonly diagnostic: Diagnostic,
		readonly range: TextRange
	) {
		super();
	}

	eq(other: BlankLineDiagnosticWidget): boolean {
		return (
			other.diagnostic === this.diagnostic &&
			other.range.from === this.range.from &&
			other.range.to === this.range.to
		);
	}

	toDOM(): HTMLElement {
		const marker = document.createElement('span');
		marker.className =
			`ll-diagnostic-range ll-diagnostic-blank-line ` +
			`ll-diagnostic-blank-line-${this.diagnostic.severity}`;
		marker.textContent = '↵';
		marker.setAttribute(
			'aria-label',
			`${severityWord[this.diagnostic.severity]}: ${this.diagnostic.message}`
		);
		marker.setAttribute(diagnosticRangeAttribute, `${this.diagnostic.from}:${this.diagnostic.to}`);
		marker.setAttribute(diagnosticAnchorAttribute, `${this.range.from}:${this.range.to}`);
		return marker;
	}

	ignoreEvent(): boolean {
		return false;
	}
}

interface LintDecorationState {
	revision?: number;
	diagnostics: Diagnostic[];
	active?: Diagnostic;
	decorations: DecorationSet;
}

function activeRelatedDiagnostic(
	state: EditorState,
	diagnostics: readonly Diagnostic[]
): Diagnostic | undefined {
	const selection = state.selection.main;
	return diagnostics.find(
		(diagnostic) =>
			diagnostic.relatedRanges?.length &&
			selection.from === diagnostic.from &&
			selection.to === diagnostic.to
	);
}

function buildDecorations(
	state: EditorState,
	diagnostics: readonly Diagnostic[],
	active?: Diagnostic
): DecorationSet {
	const callbacks = state.field(editorCallbacksField);
	const ranges: Range<Decoration>[] = [];

	for (const diagnostic of diagnostics) {
		for (const range of [diagnostic, ...(diagnostic.relatedRanges ?? [])]) {
			if (range.from >= range.to || !isValidRange(range, state.doc.length)) {
				continue;
			}
			const text = state.doc.sliceString(range.from, range.to);
			if (text.trim().length === 0 && /[\r\n]/u.test(text)) {
				ranges.push(
					Decoration.widget({
						widget: new BlankLineDiagnosticWidget(diagnostic, range),
						side: 1
					}).range(range.from)
				);
				continue;
			}
			ranges.push(
				Decoration.mark({
					class:
						`ll-diagnostic-range ll-diagnostic-${diagnostic.severity}` +
						(diagnostic === active ? ' ll-diagnostic-range--active' : ''),
					attributes: {
						'aria-label': `${severityWord[diagnostic.severity]}: ${diagnostic.message}`,
						// No native `title`: the popover is this underline's tooltip, and
						// a browser tooltip would sit on top of it saying the same thing.
						//
						// Keep the diagnostic identity and the occurrence it draws separate.
						// Related ranges share the first, while the popover must hang from the
						// particular second one under the pointer.
						[diagnosticRangeAttribute]: `${diagnostic.from}:${diagnostic.to}`,
						[diagnosticAnchorAttribute]: `${range.from}:${range.to}`
					}
				}).range(range.from, range.to)
			);
		}
	}

	// Per the approved design, only lines carrying two or more diagnostics get a
	// circled count badge at the end of the line; a single diagnostic keeps just
	// its severity underline.
	const byLine = new Map<number, Diagnostic[]>();
	for (const diagnostic of diagnostics) {
		const line = state.doc.lineAt(diagnostic.from).number;
		const existing = byLine.get(line);
		if (existing) {
			existing.push(diagnostic);
		} else {
			byLine.set(line, [diagnostic]);
		}
	}
	for (const [lineNumber, lineDiagnostics] of byLine) {
		if (lineDiagnostics.length < 2) {
			continue;
		}
		const line = state.doc.line(lineNumber);
		const sorted = sortDiagnostics(lineDiagnostics);
		const cluster: DiagnosticCluster = {
			from: Math.min(...sorted.map((item) => item.from)),
			to: Math.max(...sorted.map((item) => item.to)),
			line: lineNumber,
			severity: sorted[0]?.severity ?? 'suggestion',
			diagnostics: sorted
		};
		ranges.push(
			Decoration.widget({
				widget: new DiagnosticBadge(
					cluster,
					state.field(editorRevisionField),
					callbacks?.onDiagnosticActivate,
					callbacks?.onDiagnosticActivateIntent &&
						((diagnostic) => callbacks.onDiagnosticActivateIntent?.(diagnostic, 'navigate')),
					callbacks?.onDiagnosticReviewRequest,
					callbacks?.onDiagnosticHover
				),
				side: 1
			}).range(line.to)
		);
	}

	return Decoration.set(ranges, true);
}

export const lintDecorationField = StateField.define<LintDecorationState>({
	create: () => ({ diagnostics: [], decorations: Decoration.none }),
	update(value, transaction) {
		if (transaction.docChanged) {
			const decorations = carriesSettledDisplay(transaction)
				? value.decorations.map(transaction.changes)
				: Decoration.none;
			value = isCompositionChange(transaction)
				? { ...value, decorations }
				: { diagnostics: [], decorations };
		}

		for (const effect of transaction.effects) {
			if (effect.is(clearStaleDisplayEffect)) {
				value = { diagnostics: [], decorations: Decoration.none };
				continue;
			}
			if (!effect.is(setDiagnosticsEffect)) {
				continue;
			}

			const currentRevision = transaction.state.field(editorRevisionField);
			if (effect.value.revision !== currentRevision) {
				// Findings for an older text are no answer to this one, so underlines
				// still carried from that text have nothing left to wait for.
				if (value.revision !== currentRevision)
					value = { diagnostics: [], decorations: Decoration.none };
				continue;
			}

			const diagnostics = sortDiagnostics(
				effect.value.items.filter((diagnostic) =>
					isValidRange(diagnostic, transaction.state.doc.length)
				)
			);
			const active = activeRelatedDiagnostic(transaction.state, diagnostics);
			value = {
				revision: currentRevision,
				diagnostics,
				active,
				decorations: buildDecorations(transaction.state, diagnostics, active)
			};
		}

		if (
			transaction.selection &&
			value.diagnostics.length > 0 &&
			!transaction.state.field(editorComposingField, false)
		) {
			const active = activeRelatedDiagnostic(transaction.state, value.diagnostics);
			if (active !== value.active) {
				value = {
					...value,
					active,
					decorations: buildDecorations(transaction.state, value.diagnostics, active)
				};
			}
		}

		return value;
	},
	provide: (field) => EditorView.decorations.from(field, (value) => value.decorations)
});

export function diagnosticsForState(state: EditorState): Diagnostic[] {
	const value = state.field(lintDecorationField, false);
	if (!value || value.revision !== state.field(editorRevisionField)) {
		return [];
	}
	return value.diagnostics;
}

interface DiagnosticHit {
	diagnostic: Diagnostic;
	range: TextRange;
}

/** Resolve the underline's own occurrence back to the diagnostic that drew it. */
function diagnosticForUnderline(
	underline: Element,
	diagnostics: readonly Diagnostic[]
): DiagnosticHit | undefined {
	const serializedRange = (attribute: string): TextRange | undefined => {
		const [from, to] = (underline.getAttribute(attribute) ?? '').split(':').map(Number);
		return Number.isSafeInteger(from) && Number.isSafeInteger(to) ? { from, to } : undefined;
	};
	const identity = serializedRange(diagnosticRangeAttribute);
	if (!identity) {
		return undefined;
	}
	const diagnostic = diagnostics.find(
		(candidate) => candidate.from === identity.from && candidate.to === identity.to
	);
	return diagnostic
		? { diagnostic, range: serializedRange(diagnosticAnchorAttribute) ?? identity }
		: undefined;
}

/**
 * Both range ends count as hits. A one-character underline is the common case,
 * and its right half maps to the range's end offset, which strict containment
 * would reject. The pointer would then sit on the underline with no card.
 */
function diagnosticAtPosition(
	diagnostics: readonly Diagnostic[],
	position: number
): DiagnosticHit | undefined {
	for (const inclusiveEnd of [false, true]) {
		for (const diagnostic of diagnostics) {
			for (const range of [diagnostic, ...(diagnostic.relatedRanges ?? [])]) {
				if (range.from <= position && (inclusiveEnd ? position <= range.to : position < range.to)) {
					return { diagnostic, range: { from: range.from, to: range.to } };
				}
			}
		}
	}
	return undefined;
}

function diagnosticAtPointer(event: MouseEvent, view: EditorView): DiagnosticHit | undefined {
	const target = event.target instanceof Element ? event.target : undefined;
	const diagnostics = diagnosticsForState(view.state);
	const underline = target?.closest('.ll-diagnostic-range');
	if (underline) {
		// Coordinates are the fallback only: resolving the underline's own range is
		// both exact and cheap enough to run on every pointer move.
		const fromRange = diagnosticForUnderline(underline, diagnostics);
		if (fromRange) {
			return fromRange;
		}
		const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
		return position === null ? undefined : diagnosticAtPosition(diagnostics, position);
	}
	// The replacement text a preview inserts belongs to the diagnostic that
	// proposed it: it sits beside the words it replaces, and a card that opened
	// over the struck-through half but not the new one made the more interesting
	// half of the diff a dead zone. The widget has no text of its own to read
	// coordinates against, so its place in the document is what resolves it.
	const inserted = target?.closest('.ll-fix-preview-insert');
	if (inserted) {
		return diagnosticAtPosition(diagnostics, view.posAtDOM(inserted));
	}
	const blankLinePreview = target?.closest('.ll-fix-preview-blank-line');
	if (!blankLinePreview) {
		return undefined;
	}
	const marker = blankLinePreview.closest('.cm-line')?.querySelector('.ll-diagnostic-blank-line');
	return marker
		? diagnosticForUnderline(marker, diagnostics)
		: diagnosticAtPosition(diagnostics, view.posAtDOM(blankLinePreview));
}

/**
 * Show the underlined diagnostic while the pointer rests on it.
 *
 * On desktop, pointing reveals a diagnostic and clicking places the caret.
 * A shell with a dedicated mobile Review surface can consume a deliberate
 * click through onDiagnosticReviewRequest; selection drags remain editing. The
 * popover takes it from here: it stays up while the pointer travels toward it
 * and closes once the pointer leaves both it and the underline.
 */
export function diagnosticRangeHoverHandler(): Extension {
	return ViewPlugin.fromClass(
		class {
			readonly hover: HoverIntent<Diagnostic>;
			range?: TextRange;
			/** The revision the pending finding was read from. */
			revision?: number;

			constructor(view: EditorView) {
				// Resolved when the wait elapses rather than now: a re-lint between
				// arming and firing must not reveal through a retired callback set.
				this.hover = new HoverIntent<Diagnostic>((diagnostic) => {
					// An edit during the wait moved the words this finding was about.
					if (view.state.field(editorRevisionField) !== this.revision) return;
					const callbacks = view.state.field(editorCallbacksField);
					(callbacks?.onDiagnosticHover ?? callbacks?.onDiagnosticActivate)?.(
						diagnostic,
						this.range
					);
				});
			}

			destroy(): void {
				this.hover.cancel();
			}
		},
		{
			eventHandlers: {
				click(event: MouseEvent, view: EditorView) {
					if (view.composing || view.state.field(editorComposingField, false)) return false;
					// A drag or native text selection keeps ownership of the text.
					if (!view.state.selection.main.empty) return false;
					const hit = diagnosticAtPointer(event, view);
					return hit
						? (view.state
								.field(editorCallbacksField)
								?.onDiagnosticReviewRequest?.(hit.diagnostic, hit.range) ?? false)
						: false;
				},
				mousemove(event: MouseEvent, view: EditorView) {
					// A held button means the pointer is dragging out a selection, not
					// pointing at anything; cards popping up along the way would land
					// under the very text being swept over. Composition owns the surface
					// outright.
					const busy =
						event.buttons !== 0 || view.composing || view.state.field(editorComposingField, false);
					const hit = busy ? undefined : diagnosticAtPointer(event, view);
					if (hit) {
						this.range = hit.range;
						this.revision = view.state.field(editorRevisionField);
						// The diagnostic is the stable hover identity; the exact occurrence is
						// kept beside it so repeated pointer moves do not restart the wait.
						this.hover.arm(hit.diagnostic);
					} else {
						this.range = undefined;
						this.hover.cancel();
					}
					// Never handled: pointer moves belong to selection dragging.
					return false;
				},
				// Leaving the text and pressing into it are both answers to the
				// question the wait was asking. Neither may be followed by a card.
				mouseleave() {
					this.range = undefined;
					this.hover.cancel();
					return false;
				},
				mousedown() {
					this.range = undefined;
					this.hover.cancel();
					return false;
				}
			}
		}
	);
}

export const lintDecorationTheme = EditorView.baseTheme({
	'.ll-diagnostic-range': {
		position: 'relative',
		zIndex: '2',
		// Underlined text is still text: the caret cursor is the promise that a
		// click puts the caret here rather than opening something.
		cursor: 'text',
		textDecorationLine: 'underline',
		textDecorationStyle: 'wavy',
		textDecorationThickness: '1.5px',
		textUnderlineOffset: '3px'
	},
	'.ll-diagnostic-range--active': {
		backgroundColor: 'var(--color-text-selection)'
	},
	'.ll-diagnostic-blank-line': {
		display: 'inline-block',
		paddingInline: 'var(--inline-diff-padding)',
		color: 'var(--color-text-muted)'
	},
	'.cm-line:has(.ll-fix-preview-blank-line) .ll-diagnostic-blank-line': {
		borderRadius: 'var(--radius-xs)',
		background: 'color-mix(in oklch, var(--color-danger) 16%, transparent)',
		textDecoration: 'none',
		boxShadow: 'inset 0 -2px 0 var(--color-danger)'
	},
	'.cm-line:has(.ll-diagnostic-blank-line) .ll-fix-preview-blank-line': {
		display: 'none'
	},
	'.ll-diagnostic-blank-line-error': {
		textDecorationColor: 'var(--color-danger)'
	},
	'.ll-diagnostic-blank-line-warning': {
		textDecorationColor: 'var(--color-warning)'
	},
	'.ll-diagnostic-blank-line-suggestion': {
		textDecorationColor: 'var(--color-suggestion)'
	},
	'.ll-diagnostic-blank-line-manual-review': {
		textDecorationColor: 'var(--color-manual)'
	},
	'.ll-diagnostic-error': {
		textDecorationColor: 'var(--color-danger)'
	},
	'.ll-diagnostic-warning': {
		textDecorationColor: 'var(--color-warning)'
	},
	'.ll-diagnostic-suggestion': {
		textDecorationColor: 'var(--color-suggestion)'
	},
	'.ll-diagnostic-manual-review': {
		textDecorationColor: 'var(--color-manual)'
	},
	// Position marker: a small caret sits under the offending character so the
	// exact spot (e.g. a trailing comma) is unambiguous.
	'.ll-diagnostic-warning::after': {
		content: '"˄"',
		position: 'absolute',
		bottom: '-0.72em',
		left: '0',
		color: 'var(--color-warning)',
		fontFamily: 'var(--font-ui)',
		fontSize: '0.62em',
		fontWeight: 'var(--font-weight-bold)',
		lineHeight: '1',
		pointerEvents: 'none'
	},
	'.ll-diagnostic-badge-container': {
		position: 'relative',
		display: 'inline-block'
	},
	// A cluster count is a small tinted tag in the severity color, the way the
	// Review chips draw a kind: tint, a hairline of the same hue and a tabular
	// count. A filled disc read as a sticker on the line; this reads as a note
	// the line carries, and still separates by hue and position at a glance.
	'.ll-diagnostic-badge': {
		boxSizing: 'border-box',
		minWidth: '1.25rem',
		height: '1.125rem',
		marginInlineStart: 'var(--space-1-5)',
		padding: '0 var(--space-1)',
		border: 'none',
		borderRadius: 'var(--radius-xs)',
		background: 'color-mix(in oklch, currentColor 16%, transparent)',
		boxShadow: 'inset 0 0 0 var(--border-width) color-mix(in oklch, currentColor 38%, transparent)',
		fontFamily: 'var(--font-ui)',
		fontSize: 'var(--font-size-2xs)',
		fontWeight: 'var(--font-weight-semibold)',
		fontVariantNumeric: 'tabular-nums',
		lineHeight: '1.125rem',
		textAlign: 'center',
		verticalAlign: '0.12rem',
		cursor: 'pointer'
	},
	'.ll-diagnostic-badge:hover': {
		background: 'color-mix(in oklch, currentColor 26%, transparent)'
	},
	'.ll-diagnostic-badge > .ll-diagnostic-badge-count': {
		color: 'inherit'
	},
	// `--ll-focus` was never defined anywhere, so this ring had been rendering in
	// its literal fallback, an off-palette orange at a width the focus tokens
	// did not control.
	'.ll-diagnostic-badge:focus-visible': {
		outline: 'var(--focus-ring-width) solid var(--color-focus)',
		outlineOffset: 'var(--focus-ring-offset)'
	},
	'.ll-diagnostic-cluster-menu': {
		position: 'absolute',
		zIndex: 'var(--layer-menu)',
		top: 'calc(100% + var(--space-1))',
		// The resting value only: `placeClusterMenu` sets the offset as it opens.
		left: '0',
		boxSizing: 'border-box',
		width: 'min(22rem, calc(100vw - 1rem))',
		padding: 'var(--space-1)',
		border: 'var(--border-width) solid var(--color-border)',
		borderRadius: 'var(--radius-panel)',
		background: 'var(--color-overlay)',
		color: 'var(--color-text)',
		boxShadow: 'var(--shadow-overlay)'
	},
	'.ll-diagnostic-cluster-menu[hidden]': {
		display: 'none'
	},
	'.ll-diagnostic-cluster-item': {
		display: 'block',
		width: '100%',
		padding: 'var(--space-1-5) var(--space-2)',
		border: '0',
		borderRadius: 'var(--radius-control)',
		background: 'transparent',
		color: 'inherit',
		fontFamily: 'var(--font-ui)',
		fontSize: 'var(--font-size-xs)',
		fontWeight: 'var(--font-weight-medium)',
		lineHeight: 'var(--line-height-ui)',
		textAlign: 'start',
		cursor: 'pointer'
	},
	'.ll-diagnostic-cluster-item:hover': {
		background: 'var(--color-control-hover)'
	},
	'.ll-diagnostic-badge-error': {
		color: 'var(--color-danger)'
	},
	'.ll-diagnostic-badge-warning': {
		color: 'var(--color-warning)'
	},
	'.ll-diagnostic-badge-suggestion': {
		color: 'var(--color-suggestion)'
	},
	'.ll-diagnostic-badge-manual-review': {
		color: 'var(--color-manual)'
	}
});
