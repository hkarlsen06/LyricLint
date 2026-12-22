import type { Diagnostic, RuleDefinition } from '#lib/core/types.js';
import { diagnostic, matchesOutsideMarkup } from './utils.js';

/** Header instructions remain actionable when their syntax is hidden by another format. */
export function hasRepeatHeaderInstruction(header: string): boolean {
	return /(?:\b(?:x\s*\d+|\d+\s*x)\b|×\s*\d+\b|\b\d+\s*×|\brepeat(?:ed)?\b)/iu.test(header);
}

export const repeatPlaceholderRule: RuleDefinition = {
	id: 'repeat.placeholder',
	version: 2,
	defaultSeverity: 'warning',
	fixability: 'none',
	sourceIds: ['G-REPEATS'],
	check(document) {
		const diagnostics: Diagnostic[] = [];
		for (const section of document.sections) {
			const header = section.header;
			if (header && hasRepeatHeaderInstruction(header.rawNamePart)) {
				const rawNameRange = {
					from: header.nameRange.from,
					to: header.nameRange.from + header.rawNamePart.length
				};
				diagnostics.push(
					diagnostic(
						this,
						rawNameRange,
						'Write out the repeated lyrics instead of a count.',
						'A repeated section should have its lyrics written out. LyricLint cannot tell which earlier section is meant, so copy in the right lyrics yourself.'
					)
				);
			}
			for (const line of section.lines) {
				for (const match of matchesOutsideMarkup(
					line,
					/^\s*(?:[[(]\s*)?(?:repeat\s+(?:verse|chorus|refrain|hook|bridge)|(?:verse|chorus|refrain|hook|bridge)(?:\s*:\s*repeat)?\s*(?:\(\s*)?(?:(?:x|×)\s*\d+|\d+\s*(?:x|×))(?:\s*\))?)(?:\s*[\])])?\s*$/giu
				)) {
					diagnostics.push(
						diagnostic(
							this,
							match,
							'Write the repeated lyrics instead of this placeholder.',
							'Repeated words are written out in full. LyricLint cannot tell which earlier section is meant, so copy in the right lyrics yourself.'
						)
					);
				}
			}
		}
		return diagnostics;
	}
};
