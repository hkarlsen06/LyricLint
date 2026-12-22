import type { RuleDefinition } from '#lib/core/types.js';
import { diagnostic } from './utils.js';

export const performerTooManyGroupsRule: RuleDefinition = {
	id: 'performer.too-many-groups',
	version: 1,
	defaultSeverity: 'warning',
	fixability: 'none',
	sourceIds: ['G-SECTIONS'],
	check(document) {
		return document.sections.flatMap((section) => {
			const groups = section.header?.legendGroups ?? [];
			if (groups.length <= 4) {
				return [];
			}
			const range = section.header?.legendRange ?? section.header ?? section;
			return [
				diagnostic(
					this,
					range,
					'This header has more voices than the four text styles can show.',
					'Plain, italic, bold, and bold italic can tell four voices apart. Combine some of the voices, split the section, or leave the names and formatting out. Genius suggests leaving names out when there are too many to show clearly, but sets no fixed limit.'
				)
			];
		});
	}
};
