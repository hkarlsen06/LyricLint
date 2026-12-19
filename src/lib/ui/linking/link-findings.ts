// Rules: docs/subsystems/section-links.md.
import { renderProfile } from '#lib/conversion/index.js';
import { linkStanzas } from '#lib/conversion/link-discovery.js';
import type { RetainedFinding } from '#lib/conversion/review.js';
import type { EditorSnapshot } from '#lib/core/types.js';
import { linkSuggestions } from './stanza-links.js';

/**
 * The repeats Review suggests linking, as its retained findings, for a
 * Musixmatch draft that is not in recovery. A tag is not text, so no rule can
 * raise these; the list is built beside the other retained findings.
 */
export function linkRepeatFindings(snapshot: EditorSnapshot): RetainedFinding[] {
	const conversion = snapshot.conversion;
	if (
		!conversion ||
		conversion.profile !== 'musixmatch' ||
		snapshot.conversionRecovery ||
		snapshot.originalRecovery
	)
		return [];
	const projection = renderProfile(conversion.model, 'musixmatch');
	if (!projection.ok) return [];
	return linkSuggestions(linkStanzas(conversion.model, projection.value)).map((suggestion) => ({
		kind: 'link-repeats',
		id: suggestion.key,
		sectionId: suggestion.sectionId,
		...(suggestion.add && { add: suggestion.add }),
		message: suggestion.message
	}));
}
