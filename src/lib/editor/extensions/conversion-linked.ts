// Rules: docs/subsystems/section-links.md.
import { findClusterBreak } from '@codemirror/state';
import type { EditorState, Extension, Range } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import { linkStanzas, type LinkStanza } from '#lib/conversion/link-discovery.js';
import { projectOffset } from '#lib/conversion/projection.js';
import { linkedReachReader, type LinkedReach } from '#lib/conversion/reconcile.js';
import type { TextRange } from '#lib/core/types.js';
import {
	conversionEditStepEffect,
	setConversionStateEffect,
	type ConversionEditStep,
	type ConversionState
} from './conversion-effects.js';
import {
	CONVERSION_SECTION_ONLY_OFF,
	CONVERSION_SECTION_ONLY_ON,
	CONVERSION_SECTION_ONLY_REFUSED,
	conversionScopeField,
	conversionSectionLocal,
	toggleConversionSectionLocal
} from './conversion-scope.js';
import {
	conversionEditsKeptLocal,
	conversionForState,
	conversionStateField,
	projectedSectionAt
} from './conversion-state.js';
import {
	describeLinkedScope,
	sharedStretchMarks,
	type LinkedRun,
	type LinkedScope,
	type LinkedSource,
	type OwnedSpan,
	type ScopePeer,
	type SharedStretch
} from './linked-scope.js';
import { sectionLinkCompositionField, sectionLinkScope } from './section-links.js';

/**
 * A Musixmatch draft's links, as the scope, the receipt and the marks read them.
 *
 * A Genius draft keeps its links in the editor, beside the headers that name
 * its sections. Here the conversion model holds them and a section is a tagged
 * stanza with nothing in the lyrics to mark it, so every answer is read from
 * one conversion state: who a key reaches from the mirror's own planner
 * (`linkedReachReader`), which words are shared from the link's stored
 * passages, and what a section is called from the same reading the rules and
 * the Linking panel use.
 */

/** One linked section the editor draws a rule for. */
interface LinkedStanza {
	stanza: LinkStanza;
	/** Where its lyrics start: the position the receipt and the bar address it by. */
	at: number;
	/** The other sections of its link, in document order. */
	copies: readonly LinkStanza[];
	/** Its words that other copies hold too, in document order. */
	shared: readonly SharedStretch[];
}

interface Reading {
	linked: ReadonlyMap<string, LinkedStanza>;
	/** Every drawn section's name, linked or not. */
	names: ReadonlyMap<string, string>;
	starts: ReadonlyMap<string, number>;
	reach(range: TextRange): LinkedReach | undefined;
}

const UNNAMED = 'a linked section';
const readings = new WeakMap<ConversionState, Reading>();

function read(conversion: ConversionState): Reading {
	const known = readings.get(conversion);
	if (known) return known;
	const { model } = conversion.envelope;
	const { projection } = conversion;
	const stanzas = linkStanzas(model, projection);
	const starts = new Map(projection.sections.map((section) => [section.id, section.at]));
	const linked = new Map<string, LinkedStanza>();
	for (const stanza of stanzas) {
		if (stanza.group === undefined) continue;
		const copies = stanzas.filter((other) => other.group === stanza.group && other !== stanza);
		const drawn = new Set(copies.map((copy) => copy.sectionId));
		const shared = (model.links[stanza.group]?.passages ?? [])
			.flatMap((passage) => {
				const own = passage.members.find(
					(member) => member.sectionId === stanza.sectionId && member.from < member.to
				);
				if (!own) return [];
				// A link reaches the stanza and nothing an older record stored past it.
				const from = Math.max(stanza.from, projectOffset(projection, own.from, 1));
				const to = Math.min(stanza.to, projectOffset(projection, own.to, -1));
				const others = passage.members
					.filter(
						(member) => member !== own && member.from < member.to && drawn.has(member.sectionId)
					)
					.map((member) => member.sectionId);
				return from < to ? [{ from, to, others }] : [];
			})
			.sort((left, right) => left.from - right.from);
		linked.set(stanza.sectionId, {
			stanza,
			at: starts.get(stanza.sectionId) ?? stanza.from,
			copies,
			shared
		});
	}
	const reading: Reading = {
		linked,
		names: new Map(stanzas.map((stanza) => [stanza.sectionId, stanza.name])),
		starts,
		reach: linkedReachReader(model, projection)
	};
	readings.set(conversion, reading);
	return reading;
}

/** The conversion state a Musixmatch editor's lyrics are settled in, when linking can read it. */
function linkable(state: EditorState): ConversionState | undefined {
	const conversion = conversionForState(state);
	return conversion &&
		!conversion.recovery &&
		conversion.envelope.profile === 'musixmatch' &&
		conversion.projection.text.length === state.doc.length
		? conversion
		: undefined;
}

/**
 * Where the next key lands in a Musixmatch draft: `sectionLinkScope`'s answer
 * for a state whose lyrics are settled. Every reach is the mirror's plan for
 * that exact operation, so the words can name no section the key will not
 * change, and Backspace and Delete are named apart from typing only where the
 * mirror sends them somewhere else.
 */
export function conversionLinkScope(state: EditorState): LinkedScope | undefined {
	const conversion = linkable(state);
	if (!conversion?.envelope.model.links.length) return undefined;
	const reading = read(conversion);
	const range = state.selection.main;
	const typing = reading.reach({ from: range.from, to: range.to });
	const own = typing && reading.linked.get(typing.sectionId);
	if (!own) return undefined;
	const sectionId = own.stanza.sectionId;
	const members = [own.stanza, ...own.copies].sort((left, right) => left.id - right.id);
	const scope = {
		header: own.at,
		anchor: Math.min(own.at, state.doc.length),
		above: true as const,
		sectionId,
		name: own.stanza.name,
		members: members.map((member) => reading.starts.get(member.sectionId) ?? member.from),
		named: members.map((member) => ({ name: member.name, kind: member.kind }))
	};
	if (conversionSectionLocal(state) === sectionId)
		return { ...scope, peers: [], local: true, scope: { label: 'Editing this section only' } };
	// A key that leaves this section (Backspace on its first character) reaches
	// none of its copies.
	const reached = (found: LinkedReach | undefined): ScopePeer[] =>
		found?.sectionId === sectionId
			? found.recipients.map((id) => ({ key: id, name: reading.names.get(id) ?? UNNAMED }))
			: [];
	const peers = reached(typing);
	let keys: Parameters<typeof describeLinkedScope>[1];
	if (range.empty) {
		const text = conversion.projection.text;
		keys = {
			backward: reached(
				reading.reach({ from: findClusterBreak(text, range.from, false), to: range.from })
			),
			forward: reached(
				reading.reach({ from: range.from, to: findClusterBreak(text, range.from, true) })
			)
		};
	}
	return {
		...scope,
		scope: describeLinkedScope(peers, keys),
		peers: peers.map((peer) => reading.starts.get(String(peer.key)) ?? 0),
		local: false
	};
}

/**
 * A state's lyrics against the projection they were last reconciled into.
 * Provisional IME text is written into the lyrics before the model takes it,
 * so positions pass through the composition on the way in and out.
 */
function settled(state: EditorState) {
	const conversion = conversionForState(state);
	if (!conversion || conversion.envelope.profile !== 'musixmatch') return undefined;
	const composition = state.field(sectionLinkCompositionField, false);
	return {
		conversion,
		back: (position: number) =>
			composition ? composition.changes.invertedDesc.mapPos(position, -1) : position,
		forward: (position: number, side: -1 | 1) =>
			composition ? composition.changes.mapPos(position, side) : position
	};
}

/**
 * A run in a Musixmatch draft: the conversion state before its first key and
 * each edit the reconciler has settled since. `Keep only here` replays them
 * with the section edited alone, so the model is that typing's own.
 */
function conversionRun(base: ConversionState, steps: readonly ConversionEditStep[]): LinkedRun {
	const run: LinkedRun = {
		after(transaction) {
			const step = transaction.effects.find((effect) => effect.is(conversionEditStepEffect));
			return step ? conversionRun(base, [...steps, step.value]) : run;
		},
		keep({ state, key, after }) {
			const section = projectedSectionAt(base.projection, key);
			if (!section || !linkable(state)) return undefined;
			return conversionEditsKeptLocal(state, base, section.id, steps, after.toString());
		}
	};
	return run;
}

/**
 * The receipt's reading of a Musixmatch draft (`linked-edit.ts`).
 *
 * A section is addressed by a position in its lyrics. It owns them up to the
 * next section, and text added exactly where the next one starts is that
 * section's, which is how the mirror assigns an edit.
 */
export const conversionLinkedSource: LinkedSource = {
	span(state, key) {
		const frame = settled(state);
		const section = frame && projectedSectionAt(frame.conversion.projection, frame.back(key));
		if (!frame || !section) return undefined;
		const span: OwnedSpan = {
			from: frame.forward(section.at, -1),
			to: frame.forward(section.end, section.last ? 1 : -1)
		};
		if (!section.last) span.open = true;
		return span;
	},
	sections(state) {
		const frame = settled(state);
		const at = (position: number) => {
			const section =
				frame && projectedSectionAt(frame.conversion.projection, frame.back(position));
			return frame && section
				? {
						key: frame.forward(section.at, -1),
						name: read(frame.conversion).names.get(section.id) ?? UNNAMED
					}
				: undefined;
		};
		return { at, name: (key) => at(key)?.name };
	},
	begin(state) {
		const base = linkable(state);
		return base && conversionRun(base, []);
	},
	// The reconciler changes the model in the same transaction as the step it settled.
	ends: (transaction) =>
		transaction.effects.some((effect) => effect.is(setConversionStateEffect)) &&
		!transaction.effects.some((effect) => effect.is(conversionEditStepEffect)),
	toggleLocal(view, scope) {
		if (!scope.sectionId || !toggleConversionSectionLocal(view, scope.sectionId))
			return { ok: false, message: CONVERSION_SECTION_ONLY_REFUSED };
		return {
			ok: true,
			message: conversionSectionLocal(view.state)
				? CONVERSION_SECTION_ONLY_ON
				: CONVERSION_SECTION_ONLY_OFF
		};
	}
};

const drawn = new WeakMap<EditorState, DecorationSet>();

function stretchMarks(state: EditorState): DecorationSet {
	const known = drawn.get(state);
	if (known) return known;
	const conversion = linkable(state);
	const reading = conversion?.envelope.model.links.length ? read(conversion) : undefined;
	const marks: Range<Decoration>[] = [];
	if (reading?.linked.size) {
		const scope = sectionLinkScope(state);
		for (const { stanza, copies, shared } of reading.linked.values()) {
			// Shared stretches are drawn where the next key is about to land and
			// nowhere else: one section at a time, and none while it edits alone.
			const active = scope?.sectionId === stanza.sectionId && !scope.local;
			marks.push(...sharedStretchMarks(stanza, shared, copies.length, active));
		}
	}
	const set = marks.length ? Decoration.set(marks, true) : Decoration.none;
	drawn.set(state, set);
	return set;
}

/**
 * The underlines of a Musixmatch draft's linked sections, drawn by the rules a
 * Genius draft's are: dotted under words no other copy holds, and in the
 * section holding the caret solid under what every copy holds and dashed under
 * what only some do.
 */
export function conversionLinkMarks(): Extension {
	return EditorView.decorations.compute(
		['selection', conversionStateField, conversionScopeField, sectionLinkCompositionField],
		(state) => {
			// Provisional IME text moves the marks; the model it will settle into
			// is the one from before it.
			const composition = state.field(sectionLinkCompositionField, false);
			return composition
				? stretchMarks(composition.base).map(composition.changes)
				: stretchMarks(state);
		}
	);
}
