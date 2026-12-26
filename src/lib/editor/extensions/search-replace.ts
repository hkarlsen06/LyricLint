import { EditorSelection, Prec, StateEffect, StateField } from '@codemirror/state';
import type { EditorState, Extension } from '@codemirror/state';
import {
	Decoration,
	EditorView,
	ViewPlugin,
	getPanel,
	runScopeHandlers,
	showPanel
} from '@codemirror/view';
import type { Command, DecorationSet, KeyBinding, Panel, ViewUpdate } from '@codemirror/view';
import { PHONE_LAYOUT_QUERY } from '#lib/interaction/phone-layout.js';
import { isCaseSensitive, replacementFor, scanFind } from './find-matches.js';
import type { FindScan, MatchRange } from './find-matches.js';
import { FixPreviewWidget } from './fix-preview.js';

interface FindState {
	open: boolean;
	search: string;
	replace: string;
	/** The matches inside other words were asked for, for this search. */
	inside: boolean;
	scan: FindScan;
}

type FindChange = Partial<Pick<FindState, 'open' | 'search' | 'replace' | 'inside'>>;

const NO_SCAN: FindScan = { matches: [], inside: 0 };

const setFind = StateEffect.define<FindChange>();

/**
 * The find bar's whole state, and the one list of matches everything reads.
 *
 * The bar is this editor's own rather than CodeMirror's search extension,
 * because that extension matches by its own rules in three places (its wash,
 * its step commands and its replace commands), and a search for a word has to
 * mean the same ranges in all of them: the count, the wash, the diff and both
 * replace commands are derived from `scan.matches` and nothing else.
 *
 * Asking for the matches inside other words is an answer about one search, so
 * a new search text or a closed bar goes back to whole words.
 */
const findField = StateField.define<FindState>({
	create: () => ({ open: false, search: '', replace: '', inside: false, scan: NO_SCAN }),
	update(value, transaction) {
		let next = value;
		for (const effect of transaction.effects) {
			if (!effect.is(setFind)) continue;
			const merged = { ...next, ...effect.value };
			if (effect.value.inside === undefined && (!merged.open || merged.search !== next.search)) {
				merged.inside = false;
			}
			next = merged;
		}
		const rescan =
			next.open !== value.open ||
			next.search !== value.search ||
			next.inside !== value.inside ||
			(next.open && transaction.docChanged);
		if (!rescan) return next;
		return {
			...next,
			scan: next.open ? scanFind(transaction.newDoc, next.search, next.inside) : NO_SCAN
		};
	}
});

/** Whether find and replace is on screen. */
export function findOpen(state: EditorState): boolean {
	return state.field(findField, false)?.open ?? false;
}

type Current = { count: number; index: number; match?: MatchRange };

/**
 * Which match the user is on, the one fact a find bar owes its reader beside
 * the count.
 *
 * The current match is the selection where the selection *is* a match, and the
 * next match at or after the caret otherwise, wrapping to the first. That is the
 * range `Replace` acts on and the range the diff is drawn over, so both are read
 * from here rather than each deciding for itself.
 */
function currentMatch(state: EditorState): Current {
	const { matches } = state.field(findField).scan;
	if (matches.length === 0) return { count: 0, index: 0 };
	const { from, to } = state.selection.main;
	let index = matches.findIndex((match) => match.from === from && match.to === to);
	if (index < 0) index = matches.findIndex((match) => match.from >= from);
	if (index < 0) index = 0;
	return { count: matches.length, index: index + 1, match: matches[index] };
}

/**
 * What `Replace` writes over one match: the typed replacement in that match's
 * capitals, read with the rest of the line the match stands in.
 */
function replacementAt(state: EditorState, match: MatchRange): string {
	const { search, replace } = state.field(findField);
	const { doc } = state;
	return replacementFor(doc.sliceString(match.from, match.to), search, replace, {
		before: doc.sliceString(doc.lineAt(match.from).from, match.from),
		after: doc.sliceString(match.to, doc.lineAt(match.to).to)
	});
}

/**
 * The current match previews its replacement as a diff, exactly as a diagnostic
 * fix does: the text that would go stays put, struck through, and what would
 * take its place sits beside it, in the capitals it will be written with. The
 * shared preview widget leaves the document and plain-text clipboard output
 * unchanged. Replacement commands stay in the search panel rather than
 * repeating a button beside each match.
 *
 * It has its own field rather than borrowing `fixPreviewField`, because that slot
 * is handed back and forth between the diagnostic card and the popover and a
 * third owner would clear whichever of them is open.
 *
 * The removal carries no wash of its own: the match already has a highlight
 * saying where it is, and a second fill over the first is two marks for one fact.
 */
function preview(state: EditorState): DecorationSet {
	const { replace } = state.field(findField);
	const { match } = currentMatch(state);
	if (!match || !replace) return Decoration.none;

	return Decoration.set(
		[
			Decoration.mark({
				class: 'll-find-preview-remove',
				attributes: {
					'aria-label': `Suggested removal: ${state.sliceDoc(match.from, match.to)}`
				}
			}).range(match.from, match.to),
			Decoration.widget({
				widget: new FixPreviewWidget(replacementAt(state, match)),
				side: 1
			}).range(match.to)
		],
		true
	);
}

function findChanged(update: ViewUpdate): boolean {
	return update.startState.field(findField) !== update.state.field(findField);
}

const replacePreview = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = preview(view.state);
		}

		update(update: ViewUpdate): void {
			if (update.docChanged || update.selectionSet || findChanged(update)) {
				this.decorations = preview(update.state);
			}
		}
	},
	{ decorations: (plugin) => plugin.decorations }
);

const matchMark = Decoration.mark({ class: 'cm-searchMatch' });
const selectedMatchMark = Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' });

/** The wash over every match the bar will act on, and over nothing else. */
function highlight(state: EditorState): DecorationSet {
	const { matches } = state.field(findField).scan;
	if (matches.length === 0) return Decoration.none;
	const { from, to } = state.selection.main;
	return Decoration.set(
		matches.map((match) =>
			(match.from === from && match.to === to ? selectedMatchMark : matchMark).range(
				match.from,
				match.to
			)
		)
	);
}

const matchHighlighter = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = highlight(view.state);
		}

		update(update: ViewUpdate): void {
			if (update.selectionSet || findChanged(update)) {
				this.decorations = highlight(update.state);
			}
		}
	},
	{ decorations: (plugin) => plugin.decorations }
);

function announceMatch(state: EditorState, match: MatchRange) {
	const line = state.doc.lineAt(match.from);
	const text = state.sliceDoc(
		Math.max(line.from, match.from - 30),
		Math.min(line.to, match.to + 30)
	);
	return EditorView.announce.of(`Current match. ${text} on line ${line.number}.`);
}

/** A stepping key leaves the typed search selected, ready to be typed over. */
function selectFindField(view: EditorView): void {
	const panel = findPanel(view);
	if (panel && panel.find === view.root.activeElement) panel.find.select();
}

function step(view: EditorView, match: MatchRange | undefined): boolean {
	if (!match) return false;
	const selection = EditorSelection.single(match.from, match.to);
	view.dispatch({
		selection,
		effects: [announceMatch(view.state, match), EditorView.scrollIntoView(selection.main)],
		userEvent: 'select.search'
	});
	selectFindField(view);
	return true;
}

/** Whether the bar has a search to step through; a stepping key opens it otherwise. */
function searching(view: EditorView): boolean {
	const { open, search } = view.state.field(findField);
	if (open && search) return true;
	openFind(view);
	return false;
}

/** Select the next match after the selection, wrapping past the end. */
export const findNext: Command = (view) => {
	if (!searching(view)) return true;
	const { matches } = view.state.field(findField).scan;
	const { to } = view.state.selection.main;
	return step(view, matches.find((match) => match.from >= to) ?? matches[0]);
};

/** Select the previous match before the selection, wrapping past the start. */
export const findPrevious: Command = (view) => {
	if (!searching(view)) return true;
	const { matches } = view.state.field(findField).scan;
	const { from } = view.state.selection.main;
	return step(view, matches.findLast((match) => match.to <= from) ?? matches.at(-1));
};

/**
 * A selection worth searching for: some text, on one line, short enough to be
 * a phrase. A selection the current search already matches is not a new
 * search. It is where the bar itself left the caret, so reopening there keeps
 * the search and its replacement as typed.
 */
function selectedSearch(state: EditorState): string | undefined {
	const { from, to, empty } = state.selection.main;
	if (empty || to > from + 100) return undefined;
	const text = state.sliceDoc(from, to);
	if (text.includes('\n')) return undefined;
	const { search } = state.field(findField);
	const same = isCaseSensitive(search)
		? text === search
		: text.toLowerCase() === search.toLowerCase();
	return same ? undefined : text;
}

/** Open the bar, or return to its Find field, searching for the selected text. */
export const openFind: Command = (view) => {
	const search = selectedSearch(view.state);
	// A new search starts without the last one's replacement.
	const seeded: FindChange = search === undefined ? {} : { search, replace: '' };
	const panel = findPanel(view);
	if (!view.state.field(findField).open || !panel) {
		view.dispatch({ effects: setFind.of({ open: true, ...seeded }) });
		return true;
	}
	if (panel.find !== view.root.activeElement) {
		if (search !== undefined) view.dispatch({ effects: setFind.of(seeded) });
		panel.find.focus();
		panel.find.select();
	}
	return true;
};

/** Close the bar, handing the keyboard back to the lyrics when the bar held it. */
export const closeFind: Command = (view) => {
	if (!view.state.field(findField).open) return false;
	const panel = findPanel(view);
	if (panel?.dom.contains(view.root.activeElement)) view.focus();
	view.dispatch({ effects: setFind.of({ open: false }) });
	return true;
};

/**
 * Replace one match and move to the one after it, as one undoable edit. The
 * next match is read before the change and mapped through it, so a replacement
 * that happens to contain the search text is not offered back.
 */
function replaceMatch(view: EditorView, index: number): void {
	const { state } = view;
	const { matches } = state.field(findField).scan;
	const match = matches[index];
	if (!match || state.readOnly) return;
	const insert = replacementAt(state, match);
	const changes = state.changes({ from: match.from, to: match.to, insert });
	const next = matches.length > 1 ? matches[(index + 1) % matches.length] : undefined;
	const line = state.doc.lineAt(match.from).number;
	const effects: StateEffect<unknown>[] = [
		EditorView.announce.of(`Replaced match on line ${line}.`)
	];
	const selection = next
		? EditorSelection.single(next.from, next.to).map(changes)
		: EditorSelection.single(match.from + insert.length);
	if (next) {
		effects.push(announceMatch(state, next), EditorView.scrollIntoView(selection.main));
	}
	view.dispatch({ changes, selection, effects, userEvent: 'input.replace' });
}

/** Replace every counted match in one transaction, so one undo restores them all. */
function replaceEvery(view: EditorView): void {
	const { state } = view;
	const { matches } = state.field(findField).scan;
	if (matches.length === 0 || state.readOnly) return;
	view.dispatch({
		changes: matches.map((match) => ({
			from: match.from,
			to: match.to,
			insert: replacementAt(state, match)
		})),
		effects: EditorView.announce.of(`Replaced ${matches.length} matches.`),
		userEvent: 'input.replace.all'
	});
}

/**
 * The find keys, in the editor and in the bar's own fields. `Mod-f` also
 * answers from the whole window (`create-editor.ts`).
 */
export const findKeymap: readonly KeyBinding[] = [
	{ key: 'Mod-f', run: openFind, scope: 'editor search-panel' },
	{
		key: 'F3',
		run: findNext,
		shift: findPrevious,
		scope: 'editor search-panel',
		preventDefault: true
	},
	{
		key: 'Mod-g',
		run: findNext,
		shift: findPrevious,
		scope: 'editor search-panel',
		preventDefault: true
	},
	{ key: 'Escape', run: closeFind, scope: 'editor search-panel' }
];

function field(label: string): HTMLInputElement {
	const input = document.createElement('input');
	input.className = 'll-find__field';
	input.type = 'text';
	input.placeholder = label;
	input.setAttribute('aria-label', label);
	// The panel is outside any form, and the browser must not autofill a search.
	input.setAttribute('form', '');
	input.autocomplete = 'off';
	return input;
}

function command(className: string, label: string, run: () => void): HTMLButtonElement {
	const button = document.createElement('button');
	button.type = 'button';
	button.className = className;
	button.textContent = label;
	button.addEventListener('click', run);
	return button;
}

/**
 * The find bar groups match navigation separately from replacement.
 *
 * Nothing here draws while it has nothing to do: no step controls under one
 * match, no `Replace all 1` beside the press that already does that, no count
 * before there is a query. What is left in the common case, which is finding
 * without replacing, is a field and a number.
 *
 * There are no `regexp`, `by word` or `match case` boxes, and each of the three
 * questions is still answered. A regular expression over song lyrics is a
 * control for nobody. Case is read off the search: typed in lower case it
 * matches either case and each replacement takes its match's capitals, and a
 * capital in it means the user meant one. Words are read off the search too: a
 * search that starts or ends on a letter is a search for a word, so the same
 * letters inside a longer word are left out of the count, the wash and both
 * replace commands. What was left out is never silent. The count is followed
 * by a command that states it (`Include 8 inside other words`), and pressing
 * it counts them in; the same command then leaves them out again.
 */
class FindPanel implements Panel {
	readonly dom = document.createElement('div');
	readonly top = true;
	readonly find = field('Find');

	private readonly replace = field('Replace with');
	private readonly status = document.createElement('span');
	private readonly inside: HTMLButtonElement;
	private readonly include = document.createElement('span');
	private readonly leaveOut = document.createElement('span');
	private readonly previous: HTMLButtonElement;
	private readonly next: HTMLButtonElement;
	private readonly one: HTMLButtonElement;
	private readonly every: HTMLButtonElement;

	constructor(private readonly view: EditorView) {
		const state = view.state.field(findField);
		this.find.value = state.search;
		this.replace.value = state.replace;

		const commit = () => this.commit();
		this.find.addEventListener('input', commit);
		this.replace.addEventListener('input', commit);

		this.inside = command('ll-find__inside', '', () => {
			view.dispatch({ effects: setFind.of({ inside: !view.state.field(findField).inside }) });
			this.revealCurrent();
		});
		// Both labels share one cell, so the press that swaps them moves nothing
		// after it in the row.
		this.inside.append(this.include, this.leaveOut);
		this.previous = command('ll-find__step', '↑', () => findPrevious(view));
		this.previous.setAttribute('aria-label', 'Previous match');
		this.previous.title = 'Previous match';
		this.next = command('ll-find__step', '↓', () => findNext(view));
		this.next.setAttribute('aria-label', 'Next match');
		this.next.title = 'Next match';
		// The tiers are the diagnostic card's, because this is the same row: the
		// change that is previewed is the surface's one contrast action, the batch
		// beside it is bordered, and the way out is quiet.
		this.one = command('ll-find__button ll-find__button--go', 'Replace', () =>
			this.keepFocus(this.one, () => this.replaceCurrent())
		);
		this.every = command('ll-find__button', 'Replace all', () =>
			this.keepFocus(this.every, () => replaceEvery(view))
		);

		this.status.className = 'll-find__status';
		this.status.setAttribute('aria-live', 'polite');

		const finding = document.createElement('div');
		finding.className = 'll-find__group';
		finding.append(this.find, this.status, this.inside, this.previous, this.next);

		const replacing = document.createElement('div');
		replacing.className = 'll-find__group';
		replacing.append(this.replace, this.one, this.every);

		this.dom.className = 'll-find';
		this.dom.addEventListener('keydown', (event) => this.keydown(event));
		// The tray's magnifier closes the bar and shows whether it is open.
		// Escape closes the bar and returns focus to the editor.
		this.dom.append(finding, ...(view.state.readOnly ? [] : [replacing]));
		this.render(view.state);
	}

	private commit(): void {
		const state = this.view.state.field(findField);
		const change: FindChange = {};
		if (this.find.value !== state.search) change.search = this.find.value;
		if (this.replace.value !== state.replace) change.replace = this.replace.value;
		if (change.search === undefined && change.replace === undefined) return;
		this.view.dispatch({ effects: setFind.of(change) });
		this.revealCurrent();
	}

	/**
	 * The count and the diff describe the current match, which is wherever the
	 * caret left it, so whatever changes what they describe (a new search, a new
	 * replacement, the matches inside other words counted in or out) brings that
	 * match into view.
	 */
	private revealCurrent(): void {
		const { match } = currentMatch(this.view.state);
		if (match && !this.inView(match)) this.reveal(match);
	}

	/**
	 * A command is hidden once nothing is left for it to act on, and a hidden
	 * control drops the focus it held onto the page, where `Escape` no longer
	 * closes the bar and no key leads anywhere. The Find field takes it. A phone
	 * is left as it was: focusing a field there raises the keyboard.
	 */
	private keepFocus(button: HTMLButtonElement, run: () => void): void {
		const held = this.view.root.activeElement === button;
		run();
		if (!held || !button.hidden || window.matchMedia(PHONE_LAYOUT_QUERY).matches) return;
		this.find.focus();
		this.find.select();
	}

	/** Whether the whole match is drawn inside the part of the lyrics on screen. */
	private inView(match: MatchRange): boolean {
		// `coordsAtPos` answers null for a position CodeMirror has not rendered.
		const start = this.view.coordsAtPos(match.from, 1);
		const end = this.view.coordsAtPos(match.to, -1);
		if (!start || !end) return false;
		const port = this.view.scrollDOM.getBoundingClientRect();
		const top = Math.max(port.top, 0);
		const bottom = Math.min(port.bottom, window.innerHeight);
		// One pixel of grace for fractional line boxes.
		return start.top >= top - 1 && end.bottom <= bottom + 1;
	}

	/** Scrolls only: the caret and the selection stay where the user left them. */
	private reveal(match: MatchRange): void {
		this.view.dispatch({
			effects: EditorView.scrollIntoView(EditorSelection.range(match.from, match.to), {
				y: 'center'
			})
		});
	}

	/**
	 * The diff is drawn on the current match, so `Replace` acts on that one.
	 *
	 * A match that is not on screen is shown first: the press that changes a line
	 * is always made with that line and its diff in view. An empty replacement
	 * draws no diff and no command, so Enter in the empty field does nothing:
	 * deleting a word is not something this bar offers.
	 */
	private replaceCurrent(): void {
		if (!this.view.state.field(findField).replace) return;
		const { match, index } = currentMatch(this.view.state);
		if (!match) return;
		if (!this.inView(match)) {
			this.reveal(match);
			return;
		}
		replaceMatch(this.view, index - 1);
	}

	private keydown(event: KeyboardEvent): void {
		// Safari sends the Enter that accepts a candidate after compositionend, as 229.
		if (event.isComposing || event.keyCode === 229) return;
		if (runScopeHandlers(this.view, event, 'search-panel')) {
			event.preventDefault();
		} else if (event.key === 'Enter' && event.target === this.find) {
			event.preventDefault();
			(event.shiftKey ? findPrevious : findNext)(this.view);
		} else if (event.key === 'Enter' && event.target === this.replace) {
			event.preventDefault();
			this.replaceCurrent();
		}
	}

	private render(state: EditorState): void {
		const { search, replace, inside, scan } = state.field(findField);
		const { count, index } = currentMatch(state);

		this.status.textContent = search ? (count ? `${index} of ${count}` : 'No matches') : '';
		// Drawn only while a whole-word search has left something out, or has been
		// told to count it in; pressed, it is the way back.
		this.inside.hidden = scan.inside === 0;
		this.include.textContent = `Include ${scan.inside} inside other words`;
		this.leaveOut.textContent = `Leave out ${scan.inside} inside other words`;
		this.include.setAttribute('aria-hidden', String(inside));
		this.leaveOut.setAttribute('aria-hidden', String(!inside));
		this.previous.hidden = this.next.hidden = count < 2;
		// The two commands arrive with the diff that explains them, and not before:
		// beside an empty replacement they are a pair of loud buttons offering to
		// delete seventeen things, with nothing on screen showing what would go.
		const replacing = count > 0 && replace.length > 0;
		this.one.hidden = !replacing;
		this.every.hidden = !replacing || count < 2;
		this.every.textContent = `Replace all ${count}`;
	}

	update(update: ViewUpdate): void {
		// A search set from outside the fields (the selection, on `Mod-f`) is shown
		// in them; what the user is typing is already there.
		const state = update.state.field(findField);
		if (this.find.value !== state.search) this.find.value = state.search;
		if (this.replace.value !== state.replace) this.replace.value = state.replace;
		this.render(update.state);
	}

	mount(): void {
		this.find.select();
	}

	get pos(): number {
		return 80;
	}
}

function createFindPanel(view: EditorView): Panel {
	return new FindPanel(view);
}

function findPanel(view: EditorView): FindPanel | null {
	const panel = getPanel(view, createFindPanel);
	return panel instanceof FindPanel ? panel : null;
}

const searchReplaceTheme = EditorView.theme({
	// See `--layer-editor-panel`: CodeMirror's default puts every panel above this
	// application's whole layer scale, the tray that toggles this one included.
	'.cm-panels': {
		zIndex: 'var(--layer-editor-panel)'
	},
	'.ll-find': {
		display: 'flex',
		flexWrap: 'wrap',
		alignItems: 'center',
		gap: 'var(--space-2) var(--space-3)',
		padding: 'var(--space-2)',
		paddingInlineEnd: 'var(--find-padding-inline-end, var(--space-2))',
		paddingBlockStart: 'var(--find-padding-block-start, var(--space-2))',
		borderBottom: 'var(--border-width) solid var(--color-border)',
		background: 'var(--color-chrome)',
		color: 'var(--color-text)',
		fontFamily: 'var(--font-ui)',
		fontSize: 'var(--font-size-sm)'
	},
	// A flex container outranks the UA rule that honours the attribute, and every
	// control in this row is hidden through it while it has nothing to act on.
	'.ll-find [hidden]': {
		display: 'none'
	},
	'.ll-find__group': {
		display: 'flex',
		flexWrap: 'wrap',
		maxWidth: '100%',
		alignItems: 'center',
		gap: 'var(--space-1-5)'
	},
	'.ll-find__field': {
		width: 'min(12rem, 40vw)',
		maxWidth: '100%',
		height: 'var(--control-height-md)',
		margin: '0',
		padding: 'var(--control-padding-block) var(--control-padding-inline)',
		border: 'var(--border-width) solid var(--color-control-border)',
		borderRadius: 'var(--radius-control)',
		outline: 'none',
		background: 'var(--color-control)',
		color: 'var(--color-text)',
		font: 'inherit'
	},
	'.ll-find__field:focus-visible': {
		borderColor: 'var(--color-focus)',
		boxShadow: '0 0 0 var(--focus-ring-width) var(--color-focus-soft)'
	},
	// A readout, not a control: the count is read, never pressed.
	'.ll-find__status': {
		minWidth: '4.5ch',
		color: 'var(--color-text-muted)',
		fontSize: 'var(--font-size-xs)',
		fontVariantNumeric: 'tabular-nums'
	},
	// The quiet tier: a reversible, secondary command beside the count it explains.
	'.ll-find__inside': {
		display: 'inline-grid',
		minHeight: 'var(--control-height-md)',
		margin: '0',
		padding: 'var(--control-padding-block) var(--control-padding-inline)',
		alignItems: 'center',
		border: 'var(--border-width) solid transparent',
		borderRadius: 'var(--radius-control)',
		background: 'transparent',
		color: 'var(--color-text)',
		font: 'inherit',
		fontWeight: 'var(--font-weight-semibold)',
		whiteSpace: 'nowrap',
		cursor: 'pointer'
	},
	'.ll-find__inside:hover': {
		background: 'var(--color-control-hover)'
	},
	'.ll-find__inside > span': {
		gridArea: '1 / 1'
	},
	".ll-find__inside > [aria-hidden='true']": {
		visibility: 'hidden'
	},
	'.ll-find__button': {
		minHeight: 'var(--control-height-md)',
		margin: '0',
		padding: 'var(--control-padding-block) var(--control-padding-inline)',
		border: 'var(--border-width) solid var(--color-control-border)',
		borderRadius: 'var(--radius-control)',
		background: 'var(--color-control)',
		color: 'var(--color-text)',
		font: 'inherit',
		fontWeight: 'var(--font-weight-semibold)',
		cursor: 'pointer'
	},
	'.ll-find__button:hover': {
		borderColor: 'var(--color-border-strong)',
		background: 'var(--color-control-hover)'
	},
	'.ll-find__button--go': {
		borderColor: 'var(--color-text)',
		background: 'var(--color-text)',
		color: 'var(--color-canvas)'
	},
	'.ll-find__button--go:hover': {
		borderColor: 'color-mix(in oklch, var(--color-text) 85%, var(--color-canvas))',
		background: 'color-mix(in oklch, var(--color-text) 85%, var(--color-canvas))'
	},
	'.ll-find__step': {
		display: 'inline-grid',
		width: 'var(--control-height-md)',
		height: 'var(--control-height-md)',
		margin: '0',
		padding: '0',
		placeItems: 'center',
		border: '0',
		borderRadius: 'var(--radius-control)',
		background: 'transparent',
		color: 'var(--color-text-muted)',
		font: 'inherit',
		lineHeight: '1',
		cursor: 'pointer'
	},
	'.ll-find__step:hover': {
		background: 'var(--color-control-hover)',
		color: 'var(--color-text)'
	},
	'.ll-find :is(button, input):focus-visible': {
		outline: 'var(--focus-ring-width) solid var(--color-focus)',
		outlineOffset: 'var(--focus-ring-offset)'
	},
	/*
	 * A match is not a finding. The old wash was `--color-warning-soft`, which is
	 * the warning severity's own color: a yellow band over lyric text in a linter
	 * means the linter said something about it. Matches take the accent instead,
	 * and the one the reader is on is marked the way this editor marks everything
	 * else: an underline, not a second fill.
	 */
	'.cm-content .cm-searchMatch': {
		borderRadius: 'var(--radius-xs)',
		backgroundColor: 'var(--color-accent-soft)'
	},
	'.cm-content .cm-searchMatch-selected': {
		boxShadow: 'inset 0 -2px 0 var(--color-accent)'
	},
	'.ll-find-preview-remove': {
		color: 'var(--color-text-muted)',
		textDecoration: 'line-through',
		textDecorationColor: 'var(--color-danger)',
		textDecorationThickness: '2px'
	},
	'@media (pointer: coarse)': {
		'.ll-find input, .ll-find button': {
			minHeight: 'var(--control-height-touch)',
			minWidth: 'var(--control-height-touch)'
		},
		'.ll-find__field': { fontSize: 'var(--font-size-editor)' }
	}
});

export const searchReplace: Extension = [
	findField,
	showPanel.from(findField, (value) => (value.open ? createFindPanel : null)),
	// Under the lyric decorations, where CodeMirror's own search wash sat.
	Prec.low(matchHighlighter),
	replacePreview,
	searchReplaceTheme
];
