import type { RuleDefinition } from '#lib/core/types.js';
import { type CatalogLookup, commonSpellingCheck } from './utils.js';

export const replacements: CatalogLookup<string> = {
	こんにちわ: 'こんにちは',
	こんばんわ: 'こんばんは',
	づつ: 'ずつ'
};

// `づつ` is only wrong as the distributive suffix. The cited kana notice keeps
// it where a voiced `つつ` joins a compound: `たけづつ` (竹筒) and `こづつみ` (小包).
const commonFormPattern = /こんにちわ|こんばんわ|(?<!たけ|竹)づつ(?!み)/gu;

export const spellingJapaneseCommonRule: RuleDefinition = {
	id: 'spelling.japanese-common',
	version: 2,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['L-JA-COMMON'],
	check: commonSpellingCheck({
		applies: (language) => /^ja(?:-|$)/iu.test(language),
		pattern: commonFormPattern,
		replace: (found) => replacements[found] ?? found,
		message: (found, replacement) =>
			`The standard Japanese spelling of “${found}” is “${replacement}”.`,
		explanation: () =>
			'Keep the original if it is a phonetic spelling or the artist writes it this way on purpose.'
	})
};
