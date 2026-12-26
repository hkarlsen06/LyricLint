import type {
	ImportSuggestion,
	PerformerId,
	PerformerRecord,
	TextRange,
	VoiceGroupKey
} from '#lib/core/types.js';

/**
 * Build a matching-only key while retaining accents and every meaningful
 * punctuation/HTML-significant character.
 */
export function normalizePerformerKey(value: string): string {
	return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('und');
}

/** Rename one identity while retaining the explicit previous spelling as an alias. */
export function renamedPerformer(
	record: PerformerRecord,
	previousName: string,
	displayName: string
): PerformerRecord {
	return {
		...record,
		displayName,
		normalizedKey: normalizePerformerKey(displayName),
		aliases: [...record.aliases, previousName].filter(
			(alias, index, aliases) =>
				alias.length > 0 && alias !== displayName && aliases.indexOf(alias) === index
		)
	};
}

/** Produce an order-independent identity from a non-empty performer-ID set. */
export function makeVoiceGroupKey(performerIds: readonly PerformerId[]): VoiceGroupKey {
	const sortedIds = [...new Set(performerIds)].sort();
	return `voice-group:${JSON.stringify(sortedIds)}`;
}

/**
 * Resolve byte-exact display names before falling back to explicit aliases.
 * Case-folding belongs to suggestions, not identity resolution.
 */
export function findExactPerformer(
	displayNameOrAlias: string,
	roster: readonly PerformerRecord[]
): PerformerRecord | undefined {
	return (
		roster.find((record) => record.displayName === displayNameOrAlias) ??
		roster.find((record) => record.aliases.some((alias) => alias === displayNameOrAlias))
	);
}

function differsOnlyByCase(left: string, right: string): boolean {
	return left !== right && left.toLocaleLowerCase('und') === right.toLocaleLowerCase('und');
}

/**
 * Return non-destructive candidates for user approval. This function never
 * changes the roster and never chooses one suggestion over another.
 */
export function suggestPerformerMatches(
	importedName: string,
	roster: readonly PerformerRecord[],
	importedRange: TextRange = { from: 0, to: 0 }
): ImportSuggestion[] {
	const importedKey = normalizePerformerKey(importedName);
	const suggestions = new Map<PerformerId, ImportSuggestion>();

	for (const performer of roster) {
		let reason: ImportSuggestion['reason'] | undefined;

		if (differsOnlyByCase(importedName, performer.displayName)) {
			reason = 'case';
		} else if (
			performer.aliases.some(
				(alias) =>
					alias !== importedName &&
					(normalizePerformerKey(alias) === importedKey || differsOnlyByCase(importedName, alias))
			)
		) {
			reason = 'alias';
		} else if (
			importedName !== performer.displayName &&
			(importedKey === performer.normalizedKey ||
				importedKey === normalizePerformerKey(performer.displayName))
		) {
			reason = 'normalized-key';
		}

		if (reason) {
			suggestions.set(performer.id, {
				importedName,
				importedRange,
				performerId: performer.id,
				reason
			});
		}
	}

	return [...suggestions.values()];
}
