import {
	importDocument,
	renderProfile,
	resolveDecision,
	type ConversionDocument
} from '#lib/conversion/index.js';
import { resolveLinkDecision } from '#lib/conversion/links.js';
import type { SectionType } from '#lib/conversion/section-types.js';
import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';

/**
 * A Musixmatch draft as Song and Linking leave it: each stanza `typeFor` names
 * tagged with that type, and the choruses linked.
 */
export function linkedDraft(text: string, typeFor: (stanza: string) => SectionType | undefined) {
	const imported = importDocument({ text, profile: 'musixmatch', language: 'en' });
	if (!imported.ok) throw new Error(imported.refusal.message);
	let document: ConversionDocument = imported.value;
	const projected = () => {
		const projection = renderProfile(document, 'musixmatch');
		if (!projection.ok) throw new Error(projection.refusal.message);
		return projection.value;
	};
	let at = 0;
	for (const stanza of text.split('\n\n')) {
		const type = typeFor(stanza);
		if (type) {
			const next = resolveDecision(document, projected(), { kind: 'insertSection', at, type });
			if (!next.ok) throw new Error(next.refusal.message);
			document = next.value.document;
		}
		at += stanza.length + 2;
	}
	const choruses = document.sections
		.filter((section) => section.type === 'Chorus')
		.map((section) => section.id);
	const linked = resolveLinkDecision(document, projected(), {
		kind: 'linkSections',
		sectionIds: choruses
	});
	if (!linked.ok) throw new Error(linked.refusal.message);
	return {
		envelope: createConversionEnvelope(linked.value.document, 'musixmatch', profilePolicyVersions),
		choruses
	};
}
