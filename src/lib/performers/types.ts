import type {
	AtomicDocumentEdit,
	ImportSuggestion as CoreImportSuggestion,
	PerformerColorId,
	PerformerId,
	PerformerRecord,
	SerializedSelection,
	StyleSlot,
	TextRange,
	VoiceGroup,
	VoiceGroupKey
} from '#lib/core/types.js';

export type {
	AtomicDocumentEdit,
	PerformerColorId,
	PerformerId,
	PerformerRecord,
	SerializedSelection,
	StyleSlot,
	TextRange,
	VoiceGroup,
	VoiceGroupKey
};

export type ImportSuggestion = CoreImportSuggestion;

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
 * never given a roster identity. Extraction used to mint `Unresolved voice N`
 * records for it, which is the rejected design `docs/subsystems/performers.md`
 * records.
 */
export interface ImportExtraction {
	rosterAdditions: PerformerRecord[];
	suggestions: ImportSuggestion[];
	voiceGroups: ImportedVoiceGroup[];
}

export type AssignmentBlockReason =
	| 'empty-selection'
	| 'whitespace-selection'
	| 'cross-section'
	| 'invalid-range'
	| 'grapheme-boundary'
	| 'too-many-groups';

interface AppliedAssignmentResult {
	status: 'applied';
	edit: AtomicDocumentEdit;
	styleSlot: StyleSlot;
}

interface BlockedAssignmentResult {
	status: 'blocked';
	reason: AssignmentBlockReason;
	blocked?: AssignmentBlockReason;
}

export type AssignmentResult = AppliedAssignmentResult | BlockedAssignmentResult;

export type DocumentTransformResult =
	| { status: 'applied'; edit: AtomicDocumentEdit }
	| { status: 'blocked'; reason: Exclude<AssignmentBlockReason, 'too-many-groups'> };
