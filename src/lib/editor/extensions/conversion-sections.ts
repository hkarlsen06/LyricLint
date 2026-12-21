// Rules: docs/subsystems/section-links.md (the link controls on a section's rule).
import { discoverLink, linkStanzas } from '#lib/conversion/link-discovery.js';
import { canRenderSection, canRetainSectionHeader } from '#lib/conversion/section-placement.js';
import { PHONE_LAYOUT_QUERY } from '#lib/interaction/phone-layout.js';
import { releaseControlHint, showControlHint } from '#lib/ui/state/control-tooltip.svelte.js';
import { StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import LinkIcon from 'phosphor-svelte/lib/LinkIcon';
import LinkBreakIcon from 'phosphor-svelte/lib/LinkBreakIcon';
import PenIcon from 'phosphor-svelte/lib/PenIcon';
import PencilLineIcon from 'phosphor-svelte/lib/PencilLineIcon';
import { mount, unmount } from 'svelte';
import type { SectionLinkOrigin } from '../contracts.js';
import type { ConversionState } from './conversion-effects.js';
import { conversionForState } from './conversion-state.js';
import {
	editorCallbacksField,
	isCompositionChange,
	parsedDocumentForState
} from './editor-state.js';
import { pressed } from './widget-press.js';
import { conversionSectionLocal, toggleConversionSectionLocal } from './conversion-scope.js';
import { renderLinkScope, type SectionLinkScope } from './section-link-marker.js';
import { sectionLinkScope } from './section-links.js';

interface BoundarySection {
	id: string;
	label: string;
	/** `Chorus 2`: what the link controls call the section. */
	name: string;
	empty: boolean;
	local: boolean;
	/** In a link, or unlinked with a copy it could be linked to. */
	link?: 'linked' | 'available';
	/** Where the next key lands, on the rule of the linked section holding the caret. */
	scope?: SectionLinkScope;
}

function sameScope(left: SectionLinkScope | undefined, right: SectionLinkScope | undefined) {
	return (
		left?.label === right?.label &&
		left?.detail === right?.detail &&
		(left?.keys?.length ?? 0) === (right?.keys?.length ?? 0) &&
		(left?.keys ?? []).every(
			(key, index) =>
				key.key === right?.keys?.[index]?.key && key.reach === right.keys[index]?.reach
		)
	);
}

interface RowState {
	section: BoundarySection;
	tag: HTMLButtonElement;
	controls: HTMLElement;
	/** The controls drawn in `controls`, with what it takes to take them down. */
	drawn?: { link: BoundarySection['link']; release: () => void };
}

interface BlockState {
	rows: RowState[];
	/** The widget the block was last drawn from. */
	widget: SectionBoundaryWidget;
	/** Stops following the layout the rule is drawn for. */
	release: () => void;
}

const blocks = new WeakMap<HTMLElement, BlockState>();

/**
 * The height each rule was last drawn at, by the sections it stands for.
 * CodeMirror gives a block it is not drawing one line's height. A rule's words
 * change with the caret while the rule is out of view, and a rule that had
 * been drawn taller would then shrink to a line and move every lyric under it,
 * so a rule that was drawn keeps the height it had. A rule nobody has drawn
 * keeps the line's height, and a change of format forgets every height: the
 * passage a switch scrolls back to is found through those estimates
 * (`conversion-scroll.ts`).
 */
const ruleHeightsField = StateField.define<Map<string, number>>({
	create: () => new Map(),
	update: (heights, transaction) =>
		conversionForState(transaction.startState)?.envelope.profile ===
		conversionForState(transaction.state)?.envelope.profile
			? heights
			: new Map()
});

let phone: MediaQueryList | undefined;
/** The layout whose bar over the lyrics states a linked section's scope. */
function phoneLayout(): MediaQueryList {
	return (phone ??= window.matchMedia(PHONE_LAYOUT_QUERY));
}

function hinted(control: HTMLElement, label: () => string): () => void {
	const show = () =>
		showControlHint(control, {
			label: label(),
			// The first lyric is right under the rule.
			side: 'above'
		});
	const release = () => releaseControlHint(control);
	control.addEventListener('pointerenter', show);
	control.addEventListener('pointerleave', release);
	// Focus handed back by a closing dialog asked for no name.
	control.addEventListener('focus', () => {
		if (control.matches(':focus-visible')) show();
	});
	control.addEventListener('blur', release);
	control.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') release();
	});
	return release;
}

/**
 * Section controls are decorations. They never become lyrics or clipboard text.
 *
 * A rule carries its section's tag and, where the section is linked or has a
 * copy it could be linked to, the link controls a Genius header carries. A
 * linked rule is told from an unlinked one by a glyph and the word `Linked`,
 * and a section that is being edited alone by a second glyph, a heavier rule
 * and a sentence, so neither state rests on colour. The rule of the linked
 * section holding the caret states where the next key lands in place of
 * `Linked`, in the words a Genius header states it in. On a phone the bar over
 * the lyrics states that uncut, and the rule keeps the word.
 */
class SectionBoundaryWidget extends WidgetType {
	constructor(
		readonly sections: readonly BoundarySection[],
		private readonly heights: Map<string, number>
	) {
		super();
	}

	private get key(): string {
		return this.sections.map((section) => section.id).join(' ');
	}

	override get estimatedHeight(): number {
		return this.heights.get(this.key) ?? -1;
	}

	private remember(view: EditorView, block: HTMLElement): void {
		view.requestMeasure({
			key: block,
			read: () => block.getBoundingClientRect().height,
			write: (height) => {
				if (!block.isConnected || height <= 0) return;
				if (this.heights.size > 512) this.heights.clear();
				this.heights.set(this.key, height);
			}
		});
	}
	eq(other: SectionBoundaryWidget): boolean {
		return (
			this.sections.length === other.sections.length &&
			this.sections.every(
				(section, index) =>
					section.id === other.sections[index]?.id &&
					section.label === other.sections[index]?.label &&
					section.name === other.sections[index]?.name &&
					section.empty === other.sections[index]?.empty &&
					section.local === other.sections[index]?.local &&
					section.link === other.sections[index]?.link &&
					sameScope(section.scope, other.sections[index]?.scope)
			)
		);
	}

	private openLinking(view: EditorView, state: RowState, control: HTMLElement): void {
		releaseControlHint(control);
		const at = view.posAtDOM(state.tag);
		const origin: SectionLinkOrigin = {
			takesFocus: true,
			returnFocus: () => {
				if (!control.isConnected) return false;
				control.focus();
				return true;
			}
		};
		view.state
			.field(editorCallbacksField, false)
			?.onSectionLinkRequest?.(
				{ range: { from: at, to: at }, prefer: 'above', sectionId: state.section.id },
				origin
			);
	}

	private drawControls(view: EditorView, state: RowState): void {
		const { controls } = state;
		state.drawn?.release();
		controls.replaceChildren();
		state.drawn = undefined;
		const link = state.section.link;
		if (!link) return;
		if (link === 'available') {
			const open = document.createElement('button');
			open.type = 'button';
			open.className = 'button button--quiet ll-conversion-link__setup';
			open.dataset.sectionLink = state.section.id;
			open.textContent = 'Link repeats';
			open.addEventListener('mousedown', (event) => event.preventDefault());
			const run = () => this.openLinking(view, state, open);
			open.addEventListener('click', run);
			pressed(open, run);
			controls.append(open);
			state.drawn = { link, release: () => {} };
			return;
		}
		const open = document.createElement('button');
		open.type = 'button';
		open.className = 'icon-button button--quiet ll-conversion-link__open';
		open.dataset.sectionLink = state.section.id;
		const mode = document.createElement('button');
		mode.type = 'button';
		mode.className = 'icon-button button--quiet ll-conversion-link__mode';
		mode.setAttribute('aria-label', 'Edit this section only');
		const icons = [
			mount(LinkIcon, {
				target: open,
				props: { weight: 'bold', 'aria-hidden': true, class: 'll-shared-icon' }
			}),
			mount(LinkBreakIcon, {
				target: open,
				props: { weight: 'bold', 'aria-hidden': true, class: 'll-local-icon' }
			}),
			mount(PenIcon, {
				target: mode,
				props: { weight: 'bold', 'aria-hidden': true, class: 'll-shared-icon' }
			}),
			mount(PencilLineIcon, {
				target: mode,
				props: { weight: 'bold', 'aria-hidden': true, class: 'll-local-icon' }
			})
		];
		const status = document.createElement('span');
		status.className = 'll-conversion-link__status';
		status.setAttribute('aria-hidden', 'true');
		const releaseOpen = hinted(open, () => 'Manage linking');
		const releaseMode = hinted(mode, () =>
			state.section.local ? 'Resume linked editing' : 'Edit this section only'
		);
		for (const control of [open, mode])
			control.addEventListener('mousedown', (event) => event.preventDefault());
		const manage = () => this.openLinking(view, state, open);
		open.addEventListener('click', manage);
		pressed(open, manage);
		const toggle = () => {
			releaseControlHint(mode);
			toggleConversionSectionLocal(view, state.section.id);
		};
		mode.addEventListener('click', toggle);
		pressed(mode, toggle);
		controls.append(open, mode, status);
		state.drawn = {
			link,
			release: () => {
				releaseOpen();
				releaseMode();
				for (const icon of icons) void unmount(icon);
			}
		};
	}

	/** Brings one row's words and states up to its section, redrawing controls only when their kind changes. */
	render(view: EditorView, row: HTMLElement, state: RowState): void {
		const { section, tag, controls } = state;
		tag.textContent = `${section.label}${section.empty ? ' · Empty section' : ''}`;
		tag.setAttribute(
			'aria-label',
			`Edit ${section.label}${section.empty ? ', empty section' : ''} details${section.local ? ', editing only here' : ''}`
		);
		if (state.drawn?.link !== section.link) this.drawControls(view, state);
		if (section.link) row.dataset.link = section.link;
		else delete row.dataset.link;
		if (section.local) row.dataset.localEditing = 'true';
		else delete row.dataset.localEditing;
		if (section.link === 'available') {
			controls
				.querySelector('.ll-conversion-link__setup')!
				.setAttribute('aria-label', `Link repeats of ${section.name}`);
		}
		if (section.link !== 'linked') return;
		const scope = section.local ? undefined : section.scope;
		const says = section.local
			? 'editing this section only'
			: scope
				? scope.label.replace(/^./u, (first) => first.toLowerCase())
				: 'linked';
		controls
			.querySelector('.ll-conversion-link__open')!
			.setAttribute(
				'aria-label',
				[`Manage linking for ${section.name}, ${says}`, scope?.detail].filter(Boolean).join('. ')
			);
		controls
			.querySelector('.ll-conversion-link__mode')!
			.setAttribute('aria-pressed', String(section.local));
		const status = controls.querySelector<HTMLElement>('.ll-conversion-link__status')!;
		// The phone's bar states the scope whole. A rule cut to its width would
		// say less than the word does.
		const stated = phoneLayout().matches ? undefined : scope;
		const label = section.local ? 'Editing this section only' : (stated?.label ?? 'Linked');
		const changed = status.dataset.label !== undefined && status.dataset.label !== label;
		status.dataset.label = label;
		renderLinkScope(status, label, stated);
		// A reach that changes under a resting caret is easy to miss: the words
		// are marked as they change, and never for the first drawing.
		if (changed && (stated || section.local))
			status.dataset.change = status.dataset.change === 'a' ? 'b' : 'a';
		else if (!stated && !section.local) delete status.dataset.change;
	}

	toDOM(view: EditorView): HTMLElement {
		const block = document.createElement('div');
		block.className = 'll-conversion-sections';
		block.contentEditable = 'false';
		const states: RowState[] = [];
		for (const section of this.sections) {
			const row = document.createElement('div');
			row.className = 'll-conversion-section-row';
			const tag = document.createElement('button');
			tag.type = 'button';
			tag.className = 'button button--quiet ll-conversion-section';
			tag.dataset.sectionId = section.id;
			tag.setAttribute('aria-haspopup', 'false');
			const controls = document.createElement('span');
			controls.className = 'll-conversion-link';
			const state: RowState = { section, tag, controls };
			const open = () =>
				view.state.field(editorCallbacksField, false)?.onSectionDetailRequest?.(state.section.id);
			tag.addEventListener('mousedown', (event) => event.preventDefault());
			tag.addEventListener('click', (event) => {
				event.preventDefault();
				event.stopPropagation();
				open();
			});
			pressed(tag, open);
			row.append(tag, controls);
			block.append(row);
			states.push(state);
			this.render(view, row, state);
		}
		const layout = phoneLayout();
		const relayout = () => {
			for (const state of blocks.get(block)?.rows ?? [])
				blocks.get(block)!.widget.render(view, state.tag.parentElement!, state);
		};
		layout.addEventListener('change', relayout);
		blocks.set(block, {
			rows: states,
			widget: this,
			release: () => layout.removeEventListener('change', relayout)
		});
		this.remember(view, block);
		return block;
	}

	/**
	 * Patches the rule in place while it stands for the same sections, so a
	 * control that was just pressed (the mode toggle above all) keeps the focus.
	 */
	updateDOM(block: HTMLElement, view: EditorView): boolean {
		const drawn = blocks.get(block);
		const states = drawn?.rows;
		if (
			!drawn ||
			!states ||
			states.length !== this.sections.length ||
			states.some((state, index) => state.section.id !== this.sections[index]!.id)
		)
			return false;
		drawn.widget = this;
		states.forEach((state, index) => {
			state.section = this.sections[index]!;
			this.render(view, state.tag.parentElement!, state);
		});
		this.remember(view, block);
		return true;
	}

	destroy(block: HTMLElement): void {
		const drawn = blocks.get(block);
		for (const state of drawn?.rows ?? []) state.drawn?.release();
		drawn?.release();
		blocks.delete(block);
	}

	ignoreEvent(): boolean {
		return true;
	}
}

interface LinkControl {
	name: string;
	link: BoundarySection['link'];
}

const controlsOf = new WeakMap<ConversionState, ReadonlyMap<string, LinkControl>>();

/**
 * Which link control each drawn section's rule carries. Read once per
 * conversion state: the caret moving redraws a rule's scope and must not
 * repeat the search for copies.
 */
function linkControls(conversion: ConversionState): ReadonlyMap<string, LinkControl> {
	const known = controlsOf.get(conversion);
	if (known) return known;
	const linking = linkStanzas(conversion.envelope.model, conversion.projection);
	const controls = new Map<string, LinkControl>(
		linking.map((stanza) => [
			stanza.sectionId,
			{
				name: stanza.name,
				// The control is drawn only where its review has something to offer:
				// the same discovery the review and the Linking panel read.
				link:
					stanza.group !== undefined
						? 'linked'
						: (discoverLink(linking, { id: stanza.id })?.found.length ?? 0) > 1
							? 'available'
							: undefined
			}
		])
	);
	controlsOf.set(conversion, controls);
	return controls;
}

/** The scope a rule states: nothing where the caret is in no linked section. */
function statedScope(state: EditorState): SectionLinkScope | undefined {
	return conversionForState(state)?.envelope.profile === 'musixmatch'
		? sectionLinkScope(state)?.scope
		: undefined;
}

function boundaries(state: EditorState): DecorationSet {
	const conversion = conversionForState(state);
	if (conversion?.recovery || !state.field(editorCallbacksField, false)?.onSectionDetailRequest)
		return Decoration.none;
	if (!conversion || conversion.envelope.profile === 'genius') {
		const currentProjection =
			conversion?.projection.text === state.doc.toString() ? conversion.projection : undefined;
		const retainedStarts =
			currentProjection &&
			new Set(
				currentProjection.sections.flatMap((section) =>
					section.headerFrom === undefined ? [] : [state.doc.lineAt(section.headerFrom).from]
				)
			);
		return Decoration.set(
			parsedDocumentForState(state).sections.flatMap((section) => {
				const header = section.header;
				if (!header?.closed) return [];
				const lineStart = state.doc.lineAt(header.from).from;
				const retained = retainedStarts
					? retainedStarts.has(lineStart)
					: canRetainSectionHeader(header);
				return [
					Decoration.line({
						class: retained ? 'll-conversion-heading' : 'll-conversion-literal-heading'
					}).range(lineStart)
				];
			}),
			true
		);
	}
	// The link controls need somewhere to send their request.
	const linking = state.field(editorCallbacksField, false)?.onSectionLinkRequest
		? linkControls(conversion)
		: undefined;
	const scope = linking ? sectionLinkScope(state) : undefined;
	const groups = new Map<number, BoundarySection[]>();
	for (const section of conversion.projection.sections) {
		const record = conversion.envelope.model.sections.find((entry) => entry.id === section.id);
		if (record && !canRenderSection(conversion.envelope.model, record)) continue;
		const label = section.type ?? section.name ?? 'Section';
		const control = linking?.get(section.id);
		const group = groups.get(section.at) ?? [];
		const drawn: BoundarySection = {
			id: section.id,
			label,
			name: control?.name ?? label,
			empty: record?.explicitEmpty ?? false,
			local: conversionSectionLocal(state) === section.id,
			link: control?.link
		};
		if (drawn.link === 'linked' && scope?.sectionId === section.id) drawn.scope = scope.scope;
		group.push(drawn);
		groups.set(section.at, group);
	}
	const heights = state.field(ruleHeightsField);
	return Decoration.set(
		[...groups].map(([at, sections]) =>
			Decoration.widget({
				widget: new SectionBoundaryWidget(sections, heights),
				block: true,
				side: -1
			}).range(Math.min(at, state.doc.length))
		),
		true
	);
}

const sectionBoundaryField = StateField.define<DecorationSet>({
	create: boundaries,
	update(value, transaction) {
		if (isCompositionChange(transaction)) return value.map(transaction.changes);
		const previous = conversionForState(transaction.startState);
		const next = conversionForState(transaction.state);
		return previous !== next ||
			conversionSectionLocal(transaction.startState) !==
				conversionSectionLocal(transaction.state) ||
			transaction.docChanged ||
			transaction.startState.field(editorCallbacksField, false) !==
				transaction.state.field(editorCallbacksField, false) ||
			// The caret moved to where its next key lands somewhere else.
			(transaction.selection !== undefined &&
				(sectionLinkScope(transaction.startState)?.sectionId !==
					sectionLinkScope(transaction.state)?.sectionId ||
					!sameScope(statedScope(transaction.startState), statedScope(transaction.state))))
			? boundaries(transaction.state)
			: value;
	},
	provide: (field) => EditorView.decorations.from(field)
});

export const conversionSectionBoundaries: Extension = [
	ruleHeightsField,
	sectionBoundaryField,
	EditorView.baseTheme({
		'.ll-conversion-literal-heading .ll-syntax-dim': { fontFamily: 'inherit' },
		'.cm-line.ll-conversion-heading': {
			fontFamily: 'var(--font-mono)',
			fontSize: 'var(--font-size-editor)',
			lineHeight: 'var(--line-height-editor)',
			wordBreak: 'break-all'
		},
		'.ll-conversion-sections': {
			userSelect: 'none'
		},
		// A section break reads as structure: its name, then a hairline rule
		// running to the measure. The rule sits under the label and the link
		// controls, whose own surface hides the stretch of it they stand on.
		// Where the measure is too narrow for all of it, the sentence after the
		// controls gives way first, then the name wraps; the controls keep their
		// size, so a change of mode never changes the row's height.
		'.ll-conversion-section-row': {
			display: 'grid',
			gridTemplateColumns: 'minmax(0, auto) minmax(0, auto) minmax(0, 1fr)',
			alignItems: 'center'
		},
		'.ll-conversion-section-row::after': {
			content: '""',
			gridArea: '1 / 1 / 2 / -1',
			alignSelf: 'center',
			height: 'var(--border-width)',
			marginInlineEnd: 'max(var(--space-1), calc(100% - var(--measure-editor)))',
			background: 'var(--color-border)',
			pointerEvents: 'none'
		},
		'.ll-conversion-section': {
			gridArea: '1 / 1',
			alignSelf: 'center',
			justifySelf: 'start',
			marginBlock: 'var(--space-1)',
			// The label's text starts on the lyric column, and the quiet tier's
			// hover fill reaches back into the gutter instead.
			marginInlineStart: 'calc(var(--space-1) - var(--control-padding-inline))',
			// No percentage ceiling: the column is as wide as the name less this
			// negative margin, and a ceiling measured on it would wrap every name.
			minWidth: '0',
			position: 'relative',
			zIndex: '1',
			paddingInlineEnd: 'var(--space-2)',
			background: 'var(--color-surface)',
			color: 'var(--color-text-muted)',
			whiteSpace: 'normal',
			textAlign: 'start',
			overflowWrap: 'anywhere',
			fontFamily: 'var(--font-ui)',
			fontSize: 'var(--font-size-xs)',
			fontWeight: 'var(--font-weight-semibold)',
			letterSpacing: '0.01em'
		},
		'.ll-conversion-section:hover': {
			background: 'var(--color-fill-subtle)',
			color: 'var(--color-text)'
		},
		// The link controls follow the tag on the same rule. Each is a control of
		// the shared silhouette, so the row is as tall with them as without and
		// a coarse pointer gets the shared touch floor.
		'.ll-conversion-link': {
			gridArea: '1 / 2',
			position: 'relative',
			zIndex: '1',
			display: 'inline-flex',
			alignItems: 'center',
			minWidth: '0',
			color: 'var(--color-text-muted)',
			fontFamily: 'var(--font-ui)',
			fontSize: 'var(--font-size-xs)'
		},
		'.ll-conversion-link:not(:empty)': {
			paddingInlineEnd: 'var(--space-2)',
			background: 'var(--color-surface)'
		},
		'.ll-conversion-link__setup': {
			color: 'var(--color-text-muted)',
			fontSize: 'var(--font-size-xs)',
			fontWeight: 'var(--font-weight-regular)',
			textDecoration: 'underline',
			textUnderlineOffset: 'var(--space-0-5)',
			whiteSpace: 'nowrap'
		},
		'.ll-conversion-link__open, .ll-conversion-link__mode': {
			color: 'var(--color-text-muted)',
			fontSize: 'var(--font-size-md)'
		},
		'.ll-conversion-link__setup:hover, .ll-conversion-link__open:hover, .ll-conversion-link__mode:hover':
			{ color: 'var(--color-text)' },
		'.ll-conversion-link svg': {
			inlineSize: 'var(--space-4)',
			blockSize: 'var(--space-4)'
		},
		'.ll-conversion-section-row:not([data-local-editing]) .ll-local-icon, .ll-conversion-section-row[data-local-editing] .ll-shared-icon':
			{ display: 'none' },
		'.ll-conversion-link > button': { flex: 'none' },
		'.ll-conversion-link__status': {
			minWidth: '0',
			paddingInlineStart: 'var(--space-1)',
			overflow: 'hidden',
			textOverflow: 'ellipsis',
			whiteSpace: 'nowrap',
			pointerEvents: 'none'
		},
		// The words are marked as the reach changes, as a Genius header's are.
		'.ll-conversion-link__status[data-change=a]': {
			animation: 'll-link-scope-a var(--duration-medium) var(--ease-out-quart)'
		},
		'.ll-conversion-link__status[data-change=b]': {
			animation: 'll-link-scope-b var(--duration-medium) var(--ease-out-quart)'
		},
		'@media (prefers-reduced-motion: reduce)': {
			'.ll-conversion-link__status[data-change]': { animation: 'none' }
		},
		// Editing one section alone: the glyphs change, the sentence says so and
		// the rule itself is drawn heavier, in the colour the Genius header's
		// rail has.
		'.ll-conversion-section-row[data-local-editing]::after': {
			height: 'var(--space-0-5)',
			background: 'var(--color-danger)'
		},
		'.ll-conversion-section-row[data-local-editing] .ll-conversion-link__mode': {
			color: 'var(--color-text)'
		},
		'.ll-conversion-section-row[data-local-editing] .ll-conversion-link__status': {
			color: 'var(--color-danger)',
			fontWeight: 'var(--font-weight-semibold)'
		}
	})
];
