import type { RuleDefinition } from '#lib/core/types.js';
import { type CatalogLookup, diagnostic, matchesOutsideMarkup, replacementFix } from './utils.js';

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
	check(document, context) {
		if (!/^ja(?:-|$)/iu.test(context.language)) {
			return [];
		}

		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) =>
				matchesOutsideMarkup(line, commonFormPattern).map((match) => {
					const replacement = replacements[match.text] ?? match.text;
					return diagnostic(
						this,
						match,
						`Review “${match.text}” as the standard Japanese spelling “${replacement}”.`,
						'This is the conventional spelling, but phonetic spelling and intentional lyric stylization can preserve the original form.',
						[replacementFix(context, 'preview', `Replace with ${replacement}`, match, replacement)]
					);
				})
			)
		);
	}
};
