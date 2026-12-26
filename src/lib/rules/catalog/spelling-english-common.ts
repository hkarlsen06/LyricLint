import type { RuleDefinition } from '#lib/core/types.js';
import { isEnglishLanguage } from '#lib/languages/registry.js';
import { type CatalogLookup, commonSpellingCheck, preserveCase } from './utils.js';

export const replacements: CatalogLookup<string> = {
	definately: 'definitely',
	tommorrow: 'tomorrow',
	seperate: 'separate',
	acheive: 'achieve',
	becouse: 'because',
	freind: 'friend',
	untill: 'until',
	recieve: 'receive'
};

const commonEnglishError =
	/(?<![\p{L}\p{N}_])(?:definately|tommorrow|seperate|acheive|becouse|freind|untill|recieve)(?![\p{L}\p{N}_])/giu;

export const spellingEnglishCommonRule: RuleDefinition = {
	id: 'spelling.english-common',
	version: 1,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['L-EN-COMMON', 'L-EN-MORE', 'L-EN-TOP50'],
	check: commonSpellingCheck({
		applies: isEnglishLanguage,
		pattern: commonEnglishError,
		replace: (found) => preserveCase(found, replacements[found.toLocaleLowerCase('en')] ?? found),
		message: (found) => `“${found}” is a common English spelling error.`,
		explanation: (replacement) => `The standard spelling is “${replacement}.”`
	})
};
