import { describe, expect, it } from 'vitest';
import { pasteDocument, sliceDocument } from './clipboard.js';
import {
	importDocument,
	renderProfile,
	resolveDecision,
	reconcileEdit,
	validateModel,
	type ConversionDocument,
	type EngineResult,
	type LinkRecord
} from './index.js';
import {
	conversionLinkRanges,
	conversionSectionRanges,
	retainLinksInsideSections
} from './link-ranges.js';
import { conversionLinkDifferences, resolveLinkDecision } from './links.js';

function value<T>(result: EngineResult<T>): T {
	if (!result.ok) throw new Error(result.refusal.message);
	return result.value;
}

const CHORUS = 'Hold on tight\nCarry me home';
const VERSE = 'Radio is playing\nHands are warm';
/** Six stanzas: an opening verse, then a chorus and the same untagged verse, twice, then a chorus. */
const SONG = ['Streetlights hum\nCounting cracks', CHORUS, VERSE, CHORUS, VERSE, CHORUS].join(
	'\n\n'
);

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
	type: 'Chorus' | 'Verse' = 'Chorus'
): ConversionDocument {
	const projection = plain(document);
	let at = -1;
	for (let index = 0; index <= nth; index++) at = projection.text.indexOf(line, at + 1);
	return value(resolveDecision(document, projection, { kind: 'insertSection', at, type })).document;
}
function taggedChoruses(): ConversionDocument {
	let document = musixmatch();
	for (const nth of [0, 1, 2]) document = tag(document, 'Hold on tight', nth);
	return document;
}
function lyricsOf(document: ConversionDocument, range: { from: number; to: number }): string {
	return document.content.slice(range.from, range.to);
}
/** A link as an older build stored it: each section ran on to the next tag. */
function wideLink(document: ConversionDocument): ConversionDocument {
	const owned = conversionSectionRanges(document);
	const [first, second] = document.sections.map((section) => section.id);
	const shared = `${CHORUS}\n\n${VERSE}`;
	const link: LinkRecord = {
		id: `link:${document.nextId}`,
		sectionIds: [first!, second!],
		holes: [],
		passages: [
			{
				members: [first!, second!].map((sectionId) => ({
					sectionId,
					from: owned.get(sectionId)!.from,
					to: owned.get(sectionId)!.from + shared.length
				}))
			}
		],
		detached: []
	};
	const legacy = { ...document, nextId: document.nextId + 1, links: [link] };
	expect(validateModel(legacy).ok).toBe(true);
	return legacy;
}

describe('what a link reaches in a tagged Musixmatch section', () => {
	it('ends a tagged section at its stanza when an untagged stanza follows', () => {
		const document = taggedChoruses();
		const reach = conversionLinkRanges(document, plain(document));
		const owned = conversionSectionRanges(document);
		const [first, second, third] = document.sections.map((section) => section.id);
		expect(lyricsOf(document, reach.get(first!)!)).toBe(CHORUS);
		expect(lyricsOf(document, reach.get(second!)!)).toBe(CHORUS);
		// Ownership is unchanged: voices and the export still read to the next tag.
		expect(lyricsOf(document, owned.get(first!)!)).toBe(`${CHORUS}\n\n${VERSE}\n\n`);
		// Nothing untagged follows the last chorus, so it keeps everything it owns.
		expect(reach.get(third!)).toEqual(owned.get(third!));
	});

	it('keeps the owned range where every stanza is tagged, where a section is empty, and in the Genius view', () => {
		const headed = value(
			importDocument({
				text: '[Chorus]\nWe stay here\n\n[Bridge]\n\n[Chorus]\nWe stay here',
				profile: 'genius',
				language: 'en'
			})
		);
		expect(conversionLinkRanges(headed, plain(headed))).toEqual(conversionSectionRanges(headed));
		const partly = taggedChoruses();
		expect(conversionLinkRanges(partly, value(renderProfile(partly, 'genius')))).toEqual(
			conversionSectionRanges(partly)
		);
	});

	it('links, compares and mirrors the tagged stanzas only', () => {
		const document = taggedChoruses();
		const ids = document.sections.map((section) => section.id);
		const linked = value(
			resolveLinkDecision(document, plain(document), { kind: 'linkSections', sectionIds: ids })
		).document;
		expect(linked.content).toBe(document.content);
		const reach = conversionLinkRanges(linked, plain(linked));
		// The two untagged verses read alike and are still not connected.
		for (const passage of linked.links[0]!.passages ?? [])
			for (const member of passage.members)
				expect(member.to).toBeLessThanOrEqual(reach.get(member.sectionId)!.to);
		expect(conversionLinkDifferences(linked, plain(linked), ids)).toEqual([]);

		const projection = plain(linked);
		const inVerse = projection.text.indexOf('Radio') + 'Radio'.length;
		const local = value(
			reconcileEdit(linked, projection, { changes: [{ from: inVerse, to: inVerse, insert: 's' }] })
		);
		expect(local.projection.text).toBe(
			`${projection.text.slice(0, inVerse)}s${projection.text.slice(inVerse)}`
		);
		const inChorus = projection.text.indexOf('Hold') + 'Hold'.length;
		const mirrored = value(
			reconcileEdit(linked, projection, {
				changes: [{ from: inChorus, to: inChorus, insert: 's' }]
			})
		);
		expect(mirrored.projection.text.match(/Holds on tight/gu)).toHaveLength(3);
	});
});

describe('a link saved while a section ran on to the next tag', () => {
	it('loads unchanged and reaches the tagged stanza only', () => {
		let document = musixmatch();
		for (const nth of [0, 1]) document = tag(document, 'Hold on tight', nth);
		const legacy = wideLink(document);
		const stored = structuredClone(legacy);
		const projection = plain(legacy);
		// Rendering rewrites neither the lyrics nor the stored link.
		expect(projection.text).toBe(SONG);
		expect(legacy).toEqual(stored);

		const reach = conversionLinkRanges(legacy, projection);
		for (const id of legacy.links[0]!.sectionIds)
			expect(lyricsOf(legacy, reach.get(id)!)).toBe(CHORUS);

		const inVerse = projection.text.indexOf('Radio') + 'Radio'.length;
		const local = value(
			reconcileEdit(legacy, projection, { changes: [{ from: inVerse, to: inVerse, insert: 's' }] })
		);
		expect(local.projection.text.match(/Radios is playing/gu)).toHaveLength(1);
		const inChorus = projection.text.indexOf('Carry') + 'Carry'.length;
		const mirrored = value(
			reconcileEdit(legacy, projection, {
				changes: [{ from: inChorus, to: inChorus, insert: 's' }]
			})
		);
		expect(mirrored.projection.text.match(/Carrys me home/gu)).toHaveLength(2);
	});

	it('refuses a detail paste inside the tagged stanza as it does on a stanza-wide record', () => {
		let document = musixmatch();
		for (const nth of [0, 1]) document = tag(document, 'Hold on tight', nth);
		const stanzaWide = value(
			resolveLinkDecision(document, plain(document), {
				kind: 'linkSections',
				sectionIds: document.sections.map((section) => section.id)
			})
		).document;
		const source = musixmatch('s');
		const fragment = value(sliceDocument(source, plain(source), { from: 0, to: 1 }));
		for (const linked of [stanzaWide, wideLink(document)]) {
			const projection = plain(linked);
			const inChorus = projection.text.indexOf('Carry') + 'Carry'.length;
			// Typed there, the letter goes to both copies. Pasted details would go to one.
			expect(
				value(
					reconcileEdit(linked, projection, {
						changes: [{ from: inChorus, to: inChorus, insert: 's' }]
					})
				).projection.text.match(/Carrys me home/gu)
			).toHaveLength(2);
			const refused = pasteDocument(
				linked,
				projection,
				{ from: inChorus, to: inChorus },
				fragment,
				'musixmatch'
			);
			expect(
				refused,
				linked === stanzaWide ? 'a stanza-wide record' : 'a wide record'
			).toMatchObject({
				ok: false,
				refusal: {
					message:
						'Linked lyrics need their ordinary mirrored paste before copied details can be attached.'
				}
			});
			// The verse under the chorus is in no link, so the paste is its own.
			const inVerse = projection.text.indexOf('Radio') + 'Radio'.length;
			const pasted = value(
				pasteDocument(linked, projection, { from: inVerse, to: inVerse }, fragment, 'musixmatch')
			);
			expect(pasted.projection.text.match(/Radios is playing/gu)).toHaveLength(1);
			expect(pasted.projection.text.match(/Radio is playing/gu)).toHaveLength(1);
		}
	});

	it('lets the stanza that follows be tagged, and takes it out of the stored link', () => {
		let document = musixmatch();
		for (const nth of [0, 1]) document = tag(document, 'Hold on tight', nth);
		const legacy = wideLink(document);
		const tagged = tag(legacy, 'Radio is playing', 0, 'Verse');
		expect(tagged.content).toBe(legacy.content);
		expect(validateModel(tagged).ok).toBe(true);
		const owned = conversionSectionRanges(tagged);
		const passages = tagged.links[0]!.passages!;
		expect(passages).toHaveLength(1);
		for (const member of passages[0]!.members) {
			expect(member.to).toBeLessThanOrEqual(owned.get(member.sectionId)!.to);
			expect(lyricsOf(tagged, member)).toBe(`${CHORUS}\n\n`);
		}
	});
});

describe('retainLinksInsideSections', () => {
	it('keeps a cut passage connected among the members that still own it', () => {
		const document = value(
			importDocument({
				text: '[Chorus]\nOne\nTwo\n\n[Chorus]\nOne\nTwo\n\n[Chorus]\nOne\nTwo',
				profile: 'genius',
				language: 'en'
			})
		);
		const ids = document.sections.map((section) => section.id);
		const linked = value(
			resolveLinkDecision(document, plain(document), { kind: 'linkSections', sectionIds: ids })
		).document;
		// A boundary on the second line of the first chorus takes `Two` out of it.
		const at = linked.content.indexOf('Two');
		const cut: ConversionDocument = {
			...linked,
			sections: [
				linked.sections[0]!,
				{ ...linked.sections[0]!, id: `section:${linked.nextId}`, at, order: 99 },
				...linked.sections.slice(1)
			],
			nextId: linked.nextId + 1
		};
		retainLinksInsideSections(cut);
		const shared = (text: string) =>
			cut.links[0]!.passages!.filter((passage) => lyricsOf(cut, passage.members[0]!) === text).map(
				(passage) => passage.members.map((member) => member.sectionId)
			);
		expect(shared('One\n')).toEqual([ids]);
		expect(shared('Two')).toEqual([[ids[1], ids[2]]]);
		expect(validateModel(cut).ok).toBe(true);
	});
});
