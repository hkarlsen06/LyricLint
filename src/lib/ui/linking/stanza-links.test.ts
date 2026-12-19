import { describe, expect, it } from 'vitest';
import {
	importDocument,
	renderProfile,
	resolveDecision,
	type ConversionDocument,
	type EngineResult
} from '#lib/conversion/index.js';
import { linkStanzas } from '#lib/conversion/link-discovery.js';
import type { SectionType } from '#lib/conversion/section-types.js';
import { reviewState } from './review.js';
import { linkSuggestions, stanzaOverview, stanzaReviewModel } from './stanza-links.js';

function value<T>(result: EngineResult<T>): T {
	if (!result.ok) throw new Error(result.refusal.message);
	return result.value;
}

const CHORUS = 'Hold on tight\nCarry me home';
const VARIED = 'Hold on tight\nCarry me home again';
const VERSE = 'Radio is playing\nHands are warm';

function musixmatch(text: string): ConversionDocument {
	return value(importDocument({ text, profile: 'musixmatch', language: 'en' }));
}
function plain(document: ConversionDocument) {
	return value(renderProfile(document, 'musixmatch'));
}
function tag(
	document: ConversionDocument,
	line: string,
	nth = 0,
	type: SectionType = 'Chorus'
): ConversionDocument {
	const projection = plain(document);
	let at = -1;
	for (let index = 0; index <= nth; index++) at = projection.text.indexOf(line, at + 1);
	return value(resolveDecision(document, projection, { kind: 'insertSection', at, type })).document;
}
/** A verse between three choruses, each chorus tagged and the verse left alone. */
function song(second = CHORUS): ConversionDocument {
	let document = musixmatch([CHORUS, VERSE, second, VERSE, CHORUS].join('\n\n'));
	for (const nth of [0, 1, 2]) document = tag(document, 'Hold on tight', nth);
	return document;
}
const stanzasOf = (document: ConversionDocument) => linkStanzas(document, plain(document));
const ids = (document: ConversionDocument) => document.sections.map((section) => section.id);
function review(
	document: ConversionDocument,
	plan: { headers: number[]; unify?: unknown[]; fills?: unknown[]; unlink?: number[] }
): ConversionDocument {
	return value(
		resolveDecision(document, plain(document), {
			kind: 'reviewLinks',
			sectionIds: ids(document),
			plan: plan as never
		})
	).document;
}

describe('the Linking overview of a Musixmatch draft', () => {
	it('offers identical choruses once, by name, with one press that links them', () => {
		const document = song();
		const overview = stanzaOverview(stanzasOf(document));
		expect(overview.linked).toEqual([]);
		expect(overview.available).toHaveLength(1);
		const row = overview.available[0]!;
		expect(row.names).toBe('Chorus 1, 2 & 3');
		expect(row.members.map((member) => [member.name, member.line])).toEqual([
			['Chorus 1', 1],
			['Chorus 2', 7],
			['Chorus 3', 13]
		]);
		expect(row.fact).toBe('3 choruses, identical');
		expect(row.quick?.outcome).toBe('Linked 3 choruses. No lyrics changed.');

		const linked = review(document, row.quick!.plan);
		expect(linked.links).toHaveLength(1);
		expect(linked.links[0]!.sectionIds).toEqual(ids(document));
		expect(linked.content).toBe(document.content);
	});

	it('counts the differing lines and leaves the link to the review', () => {
		const row = stanzaOverview(stanzasOf(song(VARIED))).available[0]!;
		expect(row.fact).toBe('3 choruses, 1 line differs');
		expect(row.quick).toBeUndefined();
	});

	it('never offers an untagged stanza, however often it repeats', () => {
		const overview = stanzaOverview(stanzasOf(song()));
		const named = overview.available.flatMap((row) => row.members.map((member) => member.name));
		expect(named).toEqual(['Chorus 1', 'Chorus 2', 'Chorus 3']);
	});

	it('lists a link with the copy that could join it', () => {
		const document = song();
		const linked = review(document, { headers: [0, 1] });
		const overview = stanzaOverview(stanzasOf(linked));
		expect(overview.available).toEqual([]);
		expect(overview.linked).toHaveLength(1);
		const row = overview.linked[0]!;
		expect(row.names).toBe('Chorus 1 & 2');
		expect(row.fact).toBe('2 choruses, all match');
		expect(row.addable).toEqual({ ids: [2], names: 'Chorus 3' });
	});

	it('says nothing for a draft with no tags', () => {
		const document = musixmatch([CHORUS, VERSE, CHORUS].join('\n\n'));
		expect(stanzaOverview(stanzasOf(document))).toEqual({ linked: [], available: [] });
	});
});

describe('the link review of a Musixmatch draft', () => {
	it('opens with the copies ticked and nothing locked', () => {
		const model = stanzaReviewModel(stanzasOf(song(VARIED)), { id: 1 })!;
		expect(model.locked).toBe(false);
		expect(model.home).toEqual([]);
		expect(model.units.map((unit) => unit.label)).toEqual(['Chorus 1', 'Chorus 2', 'Chorus 3']);
		expect(model.initial).toEqual(['0', '1', '2']);
		const state = reviewState(model, model.initial);
		expect(state.title).toBe('Link 3 choruses');
		expect(state.differing).toBe(1);
		expect(state.action).toBe('Link 3 choruses');
	});

	it('changes the chosen line in every copy and links them in one answer', () => {
		const document = song(VARIED);
		const model = stanzaReviewModel(stanzasOf(document), { id: 0 })!;
		const row = reviewState(model, model.initial).rows.find((entry) => entry.differs)!;
		const state = reviewState(model, model.initial, { [row.key]: 'Carry me home' });
		expect(state.action).toBe('Change 1 line and link');
		const linked = review(document, state.plan);
		expect(plain(linked).text).toBe([CHORUS, VERSE, CHORUS, VERSE, CHORUS].join('\n\n'));
		expect(linked.links[0]!.sectionIds).toEqual(ids(document));
	});

	it('manages a link: unticking a member unlinks it, and the last two leave together', () => {
		const document = review(song(), { headers: [0, 1, 2] });
		const model = stanzaReviewModel(stanzasOf(document), { id: 0 })!;
		expect(model.home).toEqual([0, 1, 2]);
		const one = reviewState(model, ['0', '1']);
		expect(one.action).toBe('Unlink Chorus 3');
		expect(review(document, one.plan).links[0]!.sectionIds).toEqual(ids(document).slice(0, 2));
		const all = reviewState(model, ['0']);
		expect(all.action).toBe('Unlink all');
		expect(review(document, all.plan).links).toEqual([]);
	});

	it('adds an unlinked copy to the link it is opened beside', () => {
		const document = review(song(), { headers: [0, 1] });
		const model = stanzaReviewModel(stanzasOf(document), { id: 0, add: [2] })!;
		const state = reviewState(model, model.initial);
		expect(state.action).toBe('Add Chorus 3');
		expect(review(document, state.plan).links[0]!.sectionIds).toEqual(ids(document));
	});
});

describe('the repeats Review suggests linking', () => {
	it('points at unlinked choruses and opens their review', () => {
		const document = song(VARIED);
		const found = linkSuggestions(stanzasOf(document));
		expect(found).toHaveLength(1);
		expect(found[0]!.sectionId).toBe(ids(document)[0]);
		expect(found[0]!.message).toBe(
			'Chorus 1, 2 & 3 are not linked (3 choruses, 1 line differs). Link these repeats so one correction reaches them all.'
		);
	});

	it('points at a copy left out of a link', () => {
		const document = review(song(), { headers: [0, 1] });
		const found = linkSuggestions(stanzasOf(document));
		expect(found).toHaveLength(1);
		expect(found[0]!.add).toEqual([ids(document)[2]]);
		expect(found[0]!.message).toBe(
			'Chorus 3 repeats Chorus 1 & 2 and is not in their link. Add it so one correction reaches every copy.'
		);
	});

	it('goes quiet once every copy is in the link', () => {
		expect(linkSuggestions(stanzasOf(review(song(), { headers: [0, 1, 2] })))).toEqual([]);
	});

	it('leaves repeated verses to Linking, as a Genius draft does', () => {
		let document = musixmatch([VERSE, CHORUS, VERSE].join('\n\n'));
		for (const nth of [0, 1]) document = tag(document, 'Radio is playing', nth, 'Verse');
		const stanzas = stanzasOf(document);
		expect(stanzaOverview(stanzas).available.map((row) => row.names)).toEqual(['Verse 1 & 2']);
		expect(linkSuggestions(stanzas)).toEqual([]);
	});
});
