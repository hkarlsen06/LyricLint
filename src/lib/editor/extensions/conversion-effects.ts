import { Annotation, StateEffect } from '@codemirror/state';
import type { TextEdit } from '#lib/core/types.js';
import type { ConversionEnvelope } from '#lib/persistence/conversion.js';
import type { Projection } from '#lib/conversion/model.js';

export interface ConversionState {
	envelope: ConversionEnvelope;
	projection: Projection;
	recovery?: import('#lib/persistence/conversion.js').ConversionRecovery;
}

/** Projection replacements bypass lyric-edit inference and linked mirroring. */
export const profileProjection = Annotation.define<boolean>();
export const setConversionStateEffect = StateEffect.define<ConversionState | undefined>();

/**
 * One committed edit made inside a linked Musixmatch section, as the reconciler
 * took it: the section, and its changes counted from where that section starts.
 *
 * `Keep only here` replays a run's steps with `Edit this section only` on. The
 * offsets are the section's own because the other copies' halves of a mirrored
 * edit move everything else, and never the lyrics between a section's start
 * and a change made in it.
 */
export interface ConversionEditStep {
	sectionId: string;
	edits: readonly TextEdit[];
}
export const conversionEditStepEffect = StateEffect.define<ConversionEditStep>();
