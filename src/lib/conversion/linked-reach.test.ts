import { describe, expect, it } from 'vitest';
import {
	importDocument,
	linkedReachReader,
	reconcileEdit,
	renderProfile,
	resolveDecision,
	type ConversionDocument,
	type EngineResult,
	type Projection
} from './index.js';
import { resolveLinkDecision } from './links.js';

function value<T>(result: EngineResult<T>): T {
	if (!result.ok) throw new Error(result.refusal.message);
	return result.value;
}

const CHORUS = 'Hold on tight\nCarry me home';
const VARIED = 'Hold on tight\nCarry me home again';
const VERSE = 'Radio is playing\nHands are warm';
/** Chorus, an untagged verse, a chorus sung a little differently, the verse, the chorus. */
const SONG = [CHORUS, VERSE, VARIED, VERSE, CHORUS].join('\n\n');

function plain(document: ConversionDocument): Projection {
	return value(renderProfile(document, 'musixmatch'));
}

/**
 * A Musixmatch draft with every stanza that opens `Hold on tight` tagged Chorus
 * and linked. With `verses`, every other stanza is tagged Verse and left out of
 * the link, so no chorus has an untagged stanza under it.
 */
function linkedChoruses(text = SONG, verses = false) {
	let document = value(importDocument({ text, profile: 'musixmatch', language: 'en' }));
	let at = 0;
	for (const stanza of text.split('\n\n')) {
		const chorus = stanza.startsWith('Hold on tight');
		if (chorus || verses)
			document = value(
				resolveDecision(document, plain(document), {
					kind: 'insertSection',
					at,
					type: chorus ? 'Chorus' : 'Verse'
				})
			).document;
		at += stanza.length + 2;
	}
	const ids = document.sections
		.filter((section) => section.type === 'Chorus')
		.map((section) => section.id);
	document = value(
		resolveLinkDecision(document, plain(document), { kind: 'linkSections', sectionIds: ids })
	).document;
	return { document, projection: plain(document), ids };
}

/** Each section's lyrics, by the section's id. */
function lyrics(projection: Projection): Map<string, string> {
	return new Map(
		projection.sections.map((section, index) => [
			section.id,
			projection.text.slice(
				section.at,
				projection.sections[index + 1]?.at ?? projection.text.length
			)
		])
	);
}

/** The sections whose lyrics an edit changed, other than the one it was made in. */
function reached(
	document: ConversionDocument,
	projection: Projection,
	change: { from: number; to: number; insert: string },
	sectionId: string
): string[] {
	const after = value(reconcileEdit(document, projection, { changes: [change] })).projection;
	const before = lyrics(projection);
	return [...lyrics(after)]
		.filter(([id, text]) => id !== sectionId && before.get(id) !== text)
		.map(([id]) => id);
}

describe('the reach the editor reads from the Musixmatch mirror', () => {
	it('names the copies a key in shared words reaches, and none for words one copy sings alone', () => {
		const { document, projection, ids } = linkedChoruses();
		const reach = linkedReachReader(document, projection);
		const [first, second, third] = ids as [string, string, string];
		const caret = (word: string, nth = 0) => {
			let at = -1;
			for (let index = 0; index <= nth; index++) at = projection.text.indexOf(word, at + 1);
			return { from: at + 2, to: at + 2 };
		};
		expect(reach(caret('Hold'))).toEqual({ sectionId: first, recipients: [second, third] });
		expect(reach(caret('Hold', 1))).toEqual({ sectionId: second, recipients: [first, third] });
		expect(reach(caret('again'))).toEqual({ sectionId: second, recipients: [] });
		// A selection that takes in the copy's own word is that copy's alone.
		const from = projection.text.indexOf('home again');
		expect(reach({ from, to: from + 'home again'.length })).toEqual({
			sectionId: second,
			recipients: []
		});
	});

	it('has no answer outside a linked stanza', () => {
		const { document, projection } = linkedChoruses();
		const reach = linkedReachReader(document, projection);
		const verse = projection.text.indexOf('Radio') + 2;
		// The verse is owned by the chorus above it and is in no link.
		expect(reach({ from: verse, to: verse })).toBeUndefined();
		// A selection that runs from one section into the next is in neither.
		const start = projection.text.indexOf('Carry');
		const end = projection.text.indexOf('Hold', start) + 4;
		expect(reach({ from: start, to: end })).toBeUndefined();
		const unlinked = { ...document, links: [] };
		expect(linkedReachReader(unlinked, plain(unlinked))({ from: 2, to: 2 })).toBeUndefined();
		const genius = value(renderProfile(document, 'genius'));
		const inGenius = genius.text.indexOf('Hold') + 2;
		expect(linkedReachReader(document, genius)({ from: inGenius, to: inGenius })).toBeUndefined();
	});

	it.each([
		['identical choruses', [CHORUS, VERSE, CHORUS, VERSE, CHORUS].join('\n\n')],
		['a chorus sung differently', SONG],
		[
			'two copies that share a word the third does not',
			[CHORUS, VERSE, CHORUS, VERSE, 'Hold on tight\nCarry you home'].join('\n\n')
		]
	])('answers for every key exactly what the mirror then does: %s', (_name, text) => {
		const { document, projection } = linkedChoruses(text);
		const reach = linkedReachReader(document, projection);
		let asked = 0;
		for (let at = 0; at <= projection.text.length; at++) {
			const typed = reach({ from: at, to: at });
			if (typed) {
				asked++;
				expect(
					reached(document, projection, { from: at, to: at, insert: 'x' }, typed.sectionId),
					`typing at ${at}`
				).toEqual(typed.recipients);
			}
			if (at === projection.text.length) continue;
			const deleted = reach({ from: at, to: at + 1 });
			if (deleted) {
				asked++;
				expect(
					reached(document, projection, { from: at, to: at + 1, insert: '' }, deleted.sectionId),
					`deleting at ${at}`
				).toEqual(deleted.recipients);
			}
		}
		expect(asked).toBeGreaterThan(40);
	});

	const IDENTICAL = [CHORUS, VERSE, CHORUS, VERSE, CHORUS].join('\n\n');

	it.each([
		['an untagged verse under the first two choruses', IDENTICAL, false],
		['a chorus sung differently', SONG, false],
		['every stanza tagged', IDENTICAL, true]
	])(
		'sends a break at a chorus’s end, the line typed under it and its removal to the same copies: %s',
		(_name, text, verses) => {
			const { document, projection, ids } = linkedChoruses(text, verses);
			const other = (sectionId: string) => ids.filter((id) => id !== sectionId);
			/** The copies whose lyrics differ between two projections. */
			const changed = (before: Projection, after: Projection, sectionId: string) => {
				const was = lyrics(before);
				return other(sectionId).filter((id) => was.get(id) !== lyrics(after).get(id));
			};
			for (const sectionId of ids) {
				const section = projection.sections.find((entry) => entry.id === sectionId)!;
				const words = lyrics(projection).get(sectionId)!;
				// The end of the tagged stanza's last line, whatever stands under it.
				const offset = words.split('\n\n')[0]!.trimEnd().length;
				const end = section.at + offset;
				const entered = value(
					reconcileEdit(document, projection, { changes: [{ from: end, to: end, insert: '\n' }] })
				);
				const broke = changed(projection, entered.projection, sectionId);
				// The caret is on the new line, wherever the copies above it moved this section to.
				const below =
					entered.projection.sections.find((entry) => entry.id === sectionId)!.at + offset + 1;
				expect(entered.projection.text.slice(below - 1, below), sectionId).toBe('\n');

				// The scope read on the new line names the copies the break went to.
				expect(
					linkedReachReader(entered.document, entered.projection)({ from: below, to: below }),
					`the scope under ${sectionId}`
				).toEqual({ sectionId, recipients: broke });

				const typed = value(
					reconcileEdit(entered.document, entered.projection, {
						changes: [{ from: below, to: below, insert: 'New' }]
					})
				);
				expect(
					changed(entered.projection, typed.projection, sectionId),
					`typing under ${sectionId}`
				).toEqual(broke);

				// Backspace on the new line leaves every section as it was before Enter.
				const removed = value(
					reconcileEdit(entered.document, entered.projection, {
						changes: [{ from: below - 1, to: below, insert: '' }]
					})
				);
				expect(removed.projection.text, `Backspace under ${sectionId}`).toBe(projection.text);
			}
		}
	);

	it('writes no line break under a copy whose next stanza is untagged', () => {
		const { document, projection, ids } = linkedChoruses(IDENTICAL);
		const [first, , third] = ids as [string, string, string];
		const endOf = (sectionId: string) => {
			const section = projection.sections.find((entry) => entry.id === sectionId)!;
			return section.at + lyrics(projection).get(sectionId)!.split('\n\n')[0]!.trimEnd().length;
		};
		// From the first chorus, and from the last, which has nothing under it.
		for (const sectionId of [first, third]) {
			const at = endOf(sectionId);
			const entered = value(
				reconcileEdit(document, projection, { changes: [{ from: at, to: at, insert: '\n' }] })
			).projection.text;
			expect(entered).toBe(`${projection.text.slice(0, at)}\n${projection.text.slice(at)}`);
		}
		// A line added with its words is the stanza growing, and every copy grows.
		const at = endOf(first);
		const grown = value(
			reconcileEdit(document, projection, { changes: [{ from: at, to: at, insert: '\nNew line' }] })
		).projection.text;
		expect(grown.match(/Carry me home\nNew line/gu)).toHaveLength(3);
	});

	it('stops naming a copy for words typed with one section edited alone', () => {
		const { document, projection, ids } = linkedChoruses(
			[CHORUS, VERSE, CHORUS, VERSE, CHORUS].join('\n\n')
		);
		const [first, second, third] = ids as [string, string, string];
		const end = projection.text.indexOf('Carry me home') + 'Carry me home'.length;
		const local = value(
			reconcileEdit(document, projection, {
				changes: [{ from: end, to: end, insert: ' (Yeah)' }],
				onlySectionId: first
			})
		);
		expect(local.projection.text.match(/\(Yeah\)/gu)).toHaveLength(1);
		const reach = linkedReachReader(local.document, local.projection);
		const inside = local.projection.text.indexOf('(Yeah)') + 2;
		expect(reach({ from: inside, to: inside })).toEqual({ sectionId: first, recipients: [] });
		const shared = local.projection.text.indexOf('Carry') + 2;
		expect(reach({ from: shared, to: shared })).toEqual({
			sectionId: first,
			recipients: [second, third]
		});
	});
});
