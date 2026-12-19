import { describe, expect, it } from 'vitest';
import {
	importDocument,
	renderProfile,
	resolveDecision,
	type ConversionDocument,
	type EngineResult
} from './index.js';
import { discoverLink, linkStanzas, linkableSectionAt, untaggedRepeats } from './link-discovery.js';
import type { SectionType } from './section-types.js';

function value<T>(result: EngineResult<T>): T {
	if (!result.ok) throw new Error(result.refusal.message);
	return result.value;
}

const CHORUS = 'Hold on tight\nCarry me home';
const VARIED = 'Hold on tight\nCarry me home again';
const VERSE = 'Radio is playing\nHands are warm';
/** Verse, chorus, the same verse, a chorus sung a little differently, a bridge, the chorus. */
const SONG = [VERSE, CHORUS, VERSE, VARIED, 'Nothing left to say', CHORUS].join('\n\n');

function musixmatch(text = SONG): ConversionDocument {
	return value(importDocument({ text, profile: 'musixmatch', language: 'en' }));
}
function plain(document: ConversionDocument) {
	return value(renderProfile(document, 'musixmatch'));
}
/** Tags the `nth` stanza that opens with `line`, as the Song outline does. */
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
function choruses(): ConversionDocument {
	let document = musixmatch();
	for (const nth of [0, 1, 2]) document = tag(document, 'Hold on tight', nth);
	return document;
}
const stanzasOf = (document: ConversionDocument) => linkStanzas(document, plain(document));

describe('tagged stanzas as linking reads them', () => {
	it('names each by its tag and its place among that tag', () => {
		const document = tag(choruses(), 'Nothing left', 0, 'Bridge');
		const stanzas = stanzasOf(document);
		expect(stanzas.map((stanza) => stanza.name)).toEqual([
			'Chorus 1',
			'Chorus 2',
			'Bridge',
			'Chorus 3'
		]);
		expect(stanzas.map((stanza) => stanza.kind)).toEqual(['chorus', 'chorus', 'bridge', 'chorus']);
		expect(stanzas.map((stanza) => stanza.line)).toEqual([4, 10, 13, 15]);
		expect(stanzas.map((stanza) => stanza.id)).toEqual([0, 1, 2, 3]);
	});

	it('reads a stanza to the blank line that ends it, never the untagged one below', () => {
		const [first, second] = stanzasOf(choruses());
		expect(first!.text).toBe(CHORUS);
		expect(first!.body).toBe(CHORUS);
		expect(second!.body).toBe(VARIED);
	});

	it('spells a pre-chorus as its tag reads', () => {
		const document = tag(musixmatch(), 'Radio is playing', 0, 'PreChorus');
		expect(stanzasOf(document).map((stanza) => [stanza.name, stanza.kind])).toEqual([
			['Pre-Chorus', 'prechorus']
		]);
	});
});

describe('discovering a link from stanza identity', () => {
	it('includes every chorus that is a copy, whatever stands between them', () => {
		const stanzas = stanzasOf(tag(choruses(), 'Nothing left', 0, 'Bridge'));
		const discovery = discoverLink(stanzas, { id: 0 })!;
		expect(discovery.home).toEqual([]);
		expect(discovery.found.map((entry) => [entry.stanza.name, entry.ticked])).toEqual([
			['Chorus 1', true],
			['Chorus 2', true],
			['Chorus 3', true]
		]);
	});

	it('lists a chorus with other words and leaves it out', () => {
		const text = [CHORUS, 'Somewhere far away\nNobody is waiting', CHORUS].join('\n\n');
		let document = musixmatch(text);
		document = tag(document, 'Hold on tight', 0);
		document = tag(document, 'Somewhere far', 0);
		document = tag(document, 'Hold on tight', 1);
		const found = discoverLink(stanzasOf(document), { id: 0 })!.found;
		expect(found.map((entry) => [entry.stanza.name, entry.ticked, entry.alike])).toEqual([
			['Chorus 1', true, true],
			['Chorus 2', false, false],
			['Chorus 3', true, true]
		]);
	});

	it('finds two verses with the same words, and no verse that only shares a tag', () => {
		let document = musixmatch();
		for (const nth of [0, 1]) document = tag(document, 'Radio is playing', nth, 'Verse');
		document = tag(document, 'Nothing left', 0, 'Verse');
		const found = discoverLink(stanzasOf(document), { id: 0 })!.found;
		expect(found.map((entry) => entry.stanza.name)).toEqual(['Verse 1', 'Verse 2']);
		expect(found.every((entry) => entry.ticked)).toBe(true);
	});

	it('lets the only stanza of its kind reach for its copy when it is asked for', () => {
		const text = ['Ooh, hold on\nOoh, hold on', VERSE, 'Ooh, hold on\nOoh, hold on'].join('\n\n');
		let document = musixmatch(text);
		document = tag(document, 'Ooh, hold on', 0, 'Intro');
		document = tag(document, 'Ooh, hold on', 2, 'Outro');
		const stanzas = stanzasOf(document);
		expect(stanzas.map((stanza) => stanza.name)).toEqual(['Intro', 'Outro']);
		const ticked = (reach: boolean) =>
			discoverLink(stanzas, { id: 0, reach })!
				.found.filter((entry) => entry.ticked)
				.map((entry) => entry.stanza.name);
		expect(ticked(true)).toEqual(['Intro', 'Outro']);
		expect(ticked(false)).toEqual(['Intro']);
	});

	it('brings a link whole and names the opened stanza’s own link as home', () => {
		const document = choruses();
		const [first, second] = document.sections.map((section) => section.id);
		const linked = value(
			resolveDecision(document, plain(document), {
				kind: 'linkSections',
				sectionIds: [first!, second!]
			})
		).document;
		const stanzas = stanzasOf(linked);
		expect(stanzas.map((stanza) => stanza.group)).toEqual([0, 0, undefined]);
		expect(discoverLink(stanzas, { id: 0 })!.home).toEqual([0, 1]);
		const joining = discoverLink(stanzas, { id: 2 })!;
		expect(joining.home).toEqual([]);
		expect(joining.found.every((entry) => entry.ticked)).toBe(true);
	});

	it('answers nothing for a section that is not drawn', () => {
		expect(discoverLink(stanzasOf(choruses()), { id: 9 })).toBeUndefined();
	});

	it('resolves a caret to the linkable tagged stanza it is in, and to nothing in an untagged one', () => {
		const document = tag(choruses(), 'Nothing left', 0, 'Bridge');
		const projection = plain(document);
		const at = (line: string, nth = 0) => {
			let offset = -1;
			for (let index = 0; index <= nth; index++) offset = projection.text.indexOf(line, offset + 1);
			return { from: offset, to: offset };
		};
		const [first, second] = document.sections.map((section) => section.id);
		expect(linkableSectionAt(document, projection, at('Carry me home'))).toBe(first);
		expect(linkableSectionAt(document, projection, at('Hold on tight', 1))).toBe(second);
		// The verse under the first chorus has no tag, and the bridge has no copy.
		expect(linkableSectionAt(document, projection, at('Radio is playing', 1))).toBeUndefined();
		expect(linkableSectionAt(document, projection, at('Nothing left'))).toBeUndefined();
	});
});

describe('repeats a link cannot reach yet', () => {
	it('finds an untagged stanza beside the tagged one it repeats', () => {
		const document = tag(musixmatch(), 'Hold on tight', 0);
		const found = untaggedRepeats(document, plain(document));
		expect(
			found.repeats.map((repeat) => [repeat.line, repeat.twin.name, repeat.identical])
		).toEqual([
			[10, 'Chorus', false],
			[15, 'Chorus', true]
		]);
		expect(
			found.repeats.map((repeat) => plain(document).text.slice(repeat.at, repeat.at + 13))
		).toEqual(['Hold on tight', 'Hold on tight']);
	});

	it('names untagged stanzas that repeat each other and nothing tagged', () => {
		const document = tag(musixmatch(), 'Hold on tight', 0);
		expect(untaggedRepeats(document, plain(document)).clusters).toEqual([[1, 7]]);
	});

	it('finds nothing once every repeat has its tag', () => {
		let document = choruses();
		for (const nth of [0, 1]) document = tag(document, 'Radio is playing', nth, 'Verse');
		expect(untaggedRepeats(document, plain(document))).toEqual({ repeats: [], clusters: [] });
	});

	it('finds repeats in a draft with no tag at all', () => {
		const document = musixmatch();
		const found = untaggedRepeats(document, plain(document));
		expect(found.repeats).toEqual([]);
		expect(found.clusters).toEqual([
			[1, 7],
			[4, 10, 15]
		]);
	});
});
