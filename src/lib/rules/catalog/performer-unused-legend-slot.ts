import { cleanupLegendSlots } from '#lib/performers/legend-cleanup.js';
import type { Diagnostic, RuleDefinition } from '#lib/core/types.js';
import { diagnostic } from './utils.js';

export const performerUnusedLegendSlotRule: RuleDefinition = {
	id: 'performer.unused-legend-slot',
	version: 1,
	defaultSeverity: 'suggestion',
	fixability: 'safe',
	sourceIds: ['G-SECTIONS'],
	check(document, context) {
		const diagnostics: Diagnostic[] = [];
		for (const section of document.sections) {
			const edit = cleanupLegendSlots({ ...document, sections: [section] })[0];
			if (!edit || !section.header) {
				continue;
			}
			diagnostics.push(
				diagnostic(
					this,
					{ from: edit.from, to: edit.to },
					'No lyrics in this section belong to this name in the header.',
					'A section header should only name voices that sing in the section. No lyrics here have the same formatting as this name, so remove it from the header, or format the lines this voice sings.',
					[
						{
							kind: 'safe',
							label: 'Remove from the header',
							edit: {
								baseRevision: context.revision ?? 0,
								edits: [edit]
							}
						}
					]
				)
			);
		}
		return diagnostics;
	}
};
