import type { RuleDefinition } from '#lib/core/types.js';
import { unaccountedStyledSlots, unknownVoiceName } from '#lib/performers/legend-cleanup.js';
import { diagnostic } from './utils.js';

/**
 * Exported for `unknownVoiceAcceptanceKey` in `diagnostics/ignore.ts`: the
 * acceptance the picker writes at mint time must carry the exact message the
 * rule will report, or the stored key never matches the finding it answers.
 */
export const unknownVoiceMessage = 'The section header does not name this italic or bold voice.';

export const performerInlineMismatchRule: RuleDefinition = {
	id: 'performer.inline-mismatch',
	version: 3,
	defaultSeverity: 'suggestion',
	fixability: 'none',
	sourceIds: ['G-SECTIONS'],
	check(document) {
		return document.sections.flatMap((section) => {
			// A section with no legend at all is `performer.header-required`'s
			// finding, one header-anchored claim instead of one per voice, and a
			// transcriber working formatting-first with nobody named yet is not
			// nagged per styled span. Once a legend exists, a styled slot it does
			// not name is an unknown voice: one finding per slot, anchored on the
			// slot's first span, because the claim is about the voice rather than
			// about every passage it sings.
			if ((section.header?.legendGroups.length ?? 0) === 0) {
				return [];
			}
			return unaccountedStyledSlots(section).map(({ slot, firstSpan }) => {
				const finding = diagnostic(
					this,
					firstSpan,
					unknownVoiceMessage,
					'The formatting shows that a separate voice sings here, but the header does not say who. Keep the formatting, because it helps readers and the next transcriber. When you know who it is, choose the performers for this section to add the missing name to the header. The lyrics stay the same.'
				);
				// The claim is about the voice, so its ignore keys on the voice:
				// answering `The performer is unknown` has to survive every later
				// edit to the words that voice sings.
				finding.identityText = unknownVoiceName(slot);
				return finding;
			});
		});
	}
};
