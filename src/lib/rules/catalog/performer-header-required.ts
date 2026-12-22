import type { RuleDefinition, Section, TextEdit } from '#lib/core/types.js';
import { diagnostic } from './utils.js';

function removePerformerFormatting(section: Section): TextEdit[] {
	const edits: TextEdit[] = [];

	for (const line of section.lines) {
		for (const span of line.styleSpans) {
			if ('unsupported' in span) {
				continue;
			}
			if (span.from < span.contentFrom) {
				edits.push({ from: span.from, to: span.contentFrom, insert: '' });
			}
			if (span.contentTo < span.to) {
				edits.push({ from: span.contentTo, to: span.to, insert: '' });
			}
		}
	}

	return edits.sort((left, right) => left.from - right.from || left.to - right.to);
}

export const performerHeaderRequiredRule: RuleDefinition = {
	id: 'performer.header-required',
	version: 3,
	defaultSeverity: 'suggestion',
	fixability: 'safe',
	sourceIds: ['G-SECTIONS'],
	check(document, context) {
		if (context.performers.length < 2) {
			return [];
		}
		return document.sections.flatMap((section) => {
			const edits = removePerformerFormatting(section);
			if (edits.length === 0 || (section.header?.legendGroups.length ?? 0) > 0) {
				return [];
			}
			const range = section.header?.nameRange ?? { from: section.from, to: section.from };
			return [
				diagnostic(
					this,
					range,
					'The section header does not say who sings the italic or bold lyrics.',
					'Italic and bold show that another voice sings here. Keep them even if you do not know who it is, because they help the next transcriber. When you know, add the names to the section header. Remove the formatting only if the section does not need to tell voices apart.',
					[
						{
							kind: 'safe',
							label: 'Remove performer formatting',
							edit: {
								baseRevision: context.revision ?? 0,
								edits
							}
						}
					]
				)
			];
		});
	}
};
