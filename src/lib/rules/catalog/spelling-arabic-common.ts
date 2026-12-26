import type { RuleDefinition } from '#lib/core/types.js';
import { type CatalogLookup, commonSpellingCheck } from './utils.js';

export const replacements: CatalogLookup<string> = {
	لاكن: 'لكن',
	هاذا: 'هذا',
	هاذه: 'هذه',
	'انشاء الله': 'إن شاء الله',
	احلا: 'أحلى'
};

const commonFormPattern = /(?<![\p{L}\p{N}_])(?:انشاء الله|لاكن|هاذا|هاذه|احلا)(?![\p{L}\p{N}_])/gu;

export const spellingArabicCommonRule: RuleDefinition = {
	id: 'spelling.arabic-common',
	version: 1,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['L-AR-COMMON'],
	check: commonSpellingCheck({
		applies: (language) => /^ar(?:-|$)/iu.test(language),
		pattern: commonFormPattern,
		replace: (found) => replacements[found] ?? found,
		message: (found, replacement) =>
			`The standard Arabic spelling of “${found}” is “${replacement}”.`,
		explanation: () =>
			'Keep the original if it is a dialect spelling or the artist writes it this way on purpose.'
	})
};
