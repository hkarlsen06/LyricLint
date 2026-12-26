import type {
	AssignmentBlockReason,
	AtomicDocumentEdit,
	ImportSuggestion,
	PerformerRecord,
	VoiceGroup,
	VoiceGroupKey
} from '#lib/core/types.js';

/** A header group resolved without changing the parser's lossless syntax model. */
export interface ImportedVoiceGroup extends VoiceGroup {
	groupKey: VoiceGroupKey;
	sectionFrom: number;
}

/**
 * Non-destructive performer information derived from canonical source markup.
 *
 * A styled slot with no header entry contributes nothing here: that state is
 * an unknown voice, derived where it is needed (`unaccountedStyledSlots`) and
 * never given a roster identity (see docs/subsystems/performers.md).
 */
export interface ImportExtraction {
	rosterAdditions: PerformerRecord[];
	suggestions: ImportSuggestion[];
	voiceGroups: ImportedVoiceGroup[];
}

export type DocumentTransformResult =
	| { status: 'applied'; edit: AtomicDocumentEdit }
	| { status: 'blocked'; reason: Exclude<AssignmentBlockReason, 'too-many-groups'> };
