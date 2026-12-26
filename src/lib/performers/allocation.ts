import type {
	Section,
	StyleSlot,
	StyleSlotAllocation,
	VoiceGroup,
	VoiceGroupKey
} from '#lib/core/types.js';
import { makeVoiceGroupKey } from './identity.js';

const STYLE_SLOTS: readonly StyleSlot[] = [1, 2, 3, 4];

function identityOf(group: VoiceGroup): VoiceGroupKey {
	return group.performerIds.length > 0 ? makeVoiceGroupKey(group.performerIds) : group.id;
}

/**
 * Recover an established slot or allocate the first unused one. Existing
 * section-local assignments are never recounted or reformatted.
 */
export function allocateStyleSlot(section: Section, groupKey: VoiceGroupKey): StyleSlotAllocation {
	const existing = section.voiceGroups.find((group) => identityOf(group) === groupKey);
	if (existing) {
		return { status: 'existing', styleSlot: existing.styleSlot };
	}

	const used = new Set(section.voiceGroups.map((group) => group.styleSlot));
	const available = STYLE_SLOTS.find((slot) => !used.has(slot));
	return available ? { status: 'available', styleSlot: available } : { status: 'unavailable' };
}
