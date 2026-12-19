// Rules: docs/subsystems/section-links.md.
import type {
	ChangeSet,
	EditorState,
	Range,
	StateEffect,
	Text,
	Transaction
} from '@codemirror/state';
import { Decoration, type EditorView } from '@codemirror/view';
import type { TextEdit, TextRange } from '#lib/core/types.js';
import type { SectionLinkKey, SectionLinkScope } from './section-link-marker.js';

/**
 * Where the next key lands, for every surface that states it: the label beside
 * the section's name, the strip pinned over the lyrics, the phone's scope
 * control and the marks in the text.
 *
 * `anchor` is the position whose line names the section on screen. The surfaces
 * ask only whether that name is in view. A Genius header is that line. A
 * Musixmatch stanza has no header line, so it supplies its first line and says
 * its name is the rule drawn above it (`above`).
 */
export interface LinkedScope {
	header: number;
	anchor: number;
	/** The name is drawn in a block above the anchor's line, and not on it. */
	above?: true;
	/** The retained section, in a draft where nothing in the lyrics identifies it. */
	sectionId?: string;
	/** This section as every linking surface names it: `Chorus 2`. */
	name: string;
	scope: SectionLinkScope;
	/** Every section in the link, this one included, in document order. */
	members: readonly number[];
	/** The same sections as a sentence counts them: three `Refreng` are three choruses. */
	named: readonly { name: string; kind?: string }[];
	/** The other sections typing or replacing the selection reaches. */
	peers: readonly number[];
	/** `Edit this section only` is on for this section. */
	local: boolean;
}

/** A section an edit reaches: what tells it from the others, and what it is called. */
export interface ScopePeer {
	key: number | string;
	name: string;
}

/**
 * The words a scope is stated in, whatever the draft's format.
 *
 * `typing` is who typing at the caret, or replacing the selection, reaches.
 * `keys` is who Backspace and Delete reach from a caret. A key that lands where
 * typing does is not mentioned. One owner, so a Genius header and a Musixmatch
 * rule can never word the same reach differently.
 */
export function describeLinkedScope(
	typing: readonly ScopePeer[],
	keys?: { backward: readonly ScopePeer[]; forward: readonly ScopePeer[] }
): SectionLinkScope {
	const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
	const named = (peers: readonly ScopePeer[]) => list.format(peers.map((peer) => peer.name));
	const describe = (peers: readonly ScopePeer[]) =>
		peers.length ? `Also edits ${named(peers)}` : 'Only this section';
	let label = describe(typing);
	const detail: string[] = [];
	const drawn: SectionLinkKey[] = [];
	if (keys) {
		const signature = (peers: readonly ScopePeer[]) => peers.map((peer) => peer.key).join(',');
		const same = (other: readonly ScopePeer[]) => signature(other) === signature(typing);
		if (!same(keys.backward) || !same(keys.forward)) {
			label = typing.length ? `Typing also edits ${named(typing)}` : 'Typing only in this section';
			detail.push(`Backspace: ${describe(keys.backward)}. Delete: ${describe(keys.forward)}.`);
			// Drawn beside the label, so which key does what is read, not recalled.
			const reach = (other: readonly ScopePeer[]) =>
				describe(other).replace(/^./u, (first) => first.toLowerCase());
			if (!same(keys.backward)) drawn.push({ key: 'Backspace', reach: reach(keys.backward) });
			if (!same(keys.forward)) drawn.push({ key: 'Delete', reach: reach(keys.forward) });
		}
	} else if (!typing.length) {
		detail.push('The selection includes wording that is independent in the other sections.');
	}
	const scope: SectionLinkScope = { label };
	if (detail.length) scope.detail = detail.join(' ');
	if (drawn.length) scope.keys = drawn;
	return scope;
}

/** Words of one section that some of the other copies in its link share. */
export interface SharedStretch extends TextRange {
	/** The copies that share them. */
	others: readonly (number | string)[];
}

const divergent = Decoration.mark({ class: 'll-link-divergent' });
const sharedAll = Decoration.mark({ class: 'll-link-shared' });
const sharedSome = Decoration.mark({ class: 'll-link-shared ll-link-shared--some' });
const sharedSplit = Decoration.mark({
	class: 'll-link-shared ll-link-shared--some ll-link-shared--split'
});

/**
 * The underlines of one linked section: dotted under the words no other copy
 * shares, and, where `active`, solid under what all `copies` other sections
 * share and dashed under what only some do. `shared` is in document order.
 */
export function sharedStretchMarks(
	body: TextRange,
	shared: readonly SharedStretch[],
	copies: number,
	active: boolean
): Range<Decoration>[] {
	const marks: Range<Decoration>[] = [];
	let at = body.from;
	let before: { to: number; reach: string } | undefined;
	for (const member of shared) {
		if (at < member.from && at < body.to)
			marks.push(divergent.range(at, Math.min(member.from, body.to)));
		if (active && member.from < member.to) {
			const reach = member.others.join(',');
			const every = member.others.length === copies;
			// Two stretches that reach different copies and meet: the second
			// starts with a tick, since one dashed line would read as one stretch.
			const split =
				!every && before?.to === member.from && before.reach !== reach && before.reach !== '';
			marks.push(
				(every ? sharedAll : split ? sharedSplit : sharedSome).range(member.from, member.to)
			);
			before = { to: member.to, reach: every ? '' : reach };
		}
		at = Math.max(at, member.to);
	}
	if (at < body.to) marks.push(divergent.range(at, body.to));
	return marks;
}

/** What one section owns: its lyrics, and in a Genius draft the header line above them. */
export interface OwnedSpan extends TextRange {
	/** Text added at `to` belongs to the section that starts there. */
	open?: true;
}

/** Whether a change to `from`..`to` is one the section owning `span` made in itself. */
export function ownsChange(span: OwnedSpan, from: number, to: number): boolean {
	return span.from <= from && to <= span.to && !(span.open && from === span.to);
}

export interface KeepOnlyHereRequest {
	/** The state `Keep only here` is asked in. */
	state: EditorState;
	/** The typing section, in the coordinates of `before`. */
	key: number;
	/** The typing section's own net change against `before`, as edits and as a change set. */
	edits: readonly TextEdit[];
	changes: ChangeSet;
	/** The lyrics before the run's first key. */
	before: Text;
	/** The document `Keep only here` leaves. */
	after: Text;
}

/**
 * One typing run, as the draft's links have to remember it to take it back:
 * the link state from before its first key and whatever each edit since added
 * to that. The source that started the run is the only reader of what it holds.
 */
export interface LinkedRun {
	/** The run with one more of its transactions. The same run where that adds nothing. */
	after(transaction: Transaction): LinkedRun;
	/**
	 * The link state the run's own edits would have left under
	 * `Edit this section only`, as effects for the transaction that takes the
	 * run back out of the other sections. Nothing when the run is no longer its
	 * to take back.
	 */
	keep(request: KeepOnlyHereRequest): readonly StateEffect<unknown>[] | undefined;
}

/** One state's sections, as the receipt names them. */
export interface LinkedSections {
	/** What every linking surface calls the section at `key`. */
	name(key: number): string | undefined;
	/** The section whose lyrics hold `position`. */
	at(position: number): { key: number; name: string } | undefined;
}

/**
 * What the receipt, the gutter marks and `Keep only here` ask of a draft's
 * links. A Genius draft answers from its headers and passages, a Musixmatch
 * draft from its tagged stanzas and the conversion model, and `linked-edit.ts`
 * draws both with one implementation.
 *
 * A section is addressed by a position that identifies it in one document: the
 * start of a Genius header, or a position in a Musixmatch section's lyrics.
 */
export interface LinkedSource {
	/** What the section at `key` owns: a change inside it is the section's own. */
	span(state: EditorState, key: number): OwnedSpan | undefined;
	sections(state: EditorState): LinkedSections;
	/** A run that starts from this state's links. Nothing where no run can start. */
	begin(state: EditorState): LinkedRun | undefined;
	/**
	 * The transaction changed the links without being an edit to the lyrics, so
	 * a receipt read before it describes links that are gone.
	 */
	ends?(transaction: Transaction): boolean;
	/** Switch `Edit this section only` for the scope's section, and say what happened. */
	toggleLocal(view: EditorView, scope: LinkedScope): { ok: boolean; message: string };
}
