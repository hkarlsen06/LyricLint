import type { ParsedDocument, PerformerRecord } from '#lib/core/types.js';
import { randomId } from '#lib/core/random-id.js';
import {
	findExactPerformer,
	makeVoiceGroupKey,
	normalizePerformerKey,
	suggestPerformerMatches
} from './identity.js';
import { allocatePerformerColor } from './color.js';
import type { ImportExtraction, ImportedVoiceGroup } from './types.js';

import { decodeLegendText } from '#lib/core/legend.js';
import { exactMembers, logicalHeaderGroups } from './legend-groups.js';
export { decodeLegendText } from '#lib/core/legend.js';

function createRosterAddition(
	displayName: string,
	roster: readonly PerformerRecord[]
): PerformerRecord {
	return {
		id: randomId(),
		displayName,
		normalizedKey: normalizePerformerKey(displayName),
		aliases: [],
		colorId: allocatePerformerColor(displayName, roster),
		order: Math.max(-1, ...roster.map((record) => record.order)) + 1
	};
}

/**
 * Correlate lossless header candidates with the roster.
 *
 * Ambiguous ampersands are resolved as joint groups only when every member is
 * already an exact roster identity. Otherwise the complete header text remains
 * one performer name, preventing blind splits such as "Echo & The Glass".
 */
export function extractPerformers(
	document: ParsedDocument,
	knownRoster: readonly PerformerRecord[]
): ImportExtraction {
	const rosterAdditions: PerformerRecord[] = [];
	const suggestions: ImportExtraction['suggestions'] = [];
	const voiceGroups: ImportedVoiceGroup[] = [];
	const availableRoster: PerformerRecord[] = [...knownRoster];
	const candidates = document.sections.flatMap((section) =>
		logicalHeaderGroups(document, section, knownRoster)
			.filter((group) => decodeLegendText(group.rawNameText).trim().length > 0)
			.map((group) => ({ section, group }))
	);

	/*
	 * Resolve/add unambiguous names first. This makes later "A & B" candidates
	 * safely splittable when A and B also occur as independent header entries.
	 */
	for (const { group } of candidates) {
		const name = decodeLegendText(group.rawNameText);
		if (findExactPerformer(name, availableRoster) || /\s+&\s+/u.test(name)) {
			continue;
		}

		suggestions.push(...suggestPerformerMatches(name, knownRoster, group.nameRange));
		const addition = createRosterAddition(name, availableRoster);
		availableRoster.push(addition);
		rosterAdditions.push(addition);
	}

	for (const { section, group } of candidates) {
		const name = decodeLegendText(group.rawNameText);
		let members = exactMembers(group.rawNameText, availableRoster);

		if (!members) {
			suggestions.push(...suggestPerformerMatches(name, knownRoster, group.nameRange));
			const addition = createRosterAddition(name, availableRoster);
			availableRoster.push(addition);
			rosterAdditions.push(addition);
			members = [addition];
		}

		const performerIds = members.map((member) => member.id);
		const groupKey = makeVoiceGroupKey(performerIds);
		voiceGroups.push({
			id: groupKey,
			groupKey,
			sectionFrom: section.from,
			performerIds,
			styleSlot: group.styleSlot,
			rawNameText: group.rawNameText,
			sourceRange: { from: group.from, to: group.to }
		});
	}

	return {
		rosterAdditions,
		suggestions,
		voiceGroups
	};
}

/**
 * Matches the placeholder records (`Unresolved voice 2`-`4`) that older drafts
 * still store; `importFromSnapshot` retires them. A renamed one no longer
 * matches, and one a header names stays referenced and kept.
 */
export function isRetiredUnresolvedVoiceName(displayName: string): boolean {
	return /^Unresolved voice [2-4]$/u.test(displayName);
}

/** Discover identities only after the source header and its legend markup are complete. */
export function extractCompletePerformers(
	document: ParsedDocument,
	knownRoster: readonly PerformerRecord[]
): ImportExtraction {
	return extractPerformers(
		{
			...document,
			sections: document.sections.filter(
				(section) =>
					section.header?.closed &&
					section.header.legendGroups.every((group) => group.markupSupported)
			)
		},
		knownRoster
	);
}
