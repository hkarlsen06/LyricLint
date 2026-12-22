import type { RuleDefinition } from '#lib/core/types.js';
import { resolveLanguageTag } from '#lib/languages/registry.js';
import { type CatalogLookup, diagnostic, matchesOutsideMarkup, replacementFix } from './utils.js';

export const contractions: CatalogLookup<string> = {
	'a el': 'al',
	'de el': 'del'
};

const contractionPattern = /(?<![\p{L}\p{N}_])(?:a el|de el)(?![\p{L}\p{N}_])/gu;

export const grammarSpanishContractionsRule: RuleDefinition = {
	id: 'grammar.spanish-contractions',
	version: 1,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['L-ES-CONTRACTIONS'],
	check(document, context) {
		if (resolveLanguageTag(context.language) !== 'es') {
			return [];
		}

		return document.sections.flatMap((section) =>
			section.lines.flatMap((line) =>
				matchesOutsideMarkup(line, contractionPattern).map((match) => {
					const replacement = contractions[match.text]!;

					return diagnostic(
						this,
						match,
						`Write “${match.text}” as “${replacement}” in Spanish.`,
						'Spanish joins “a el” into “al” and “de el” into “del.” A capitalized “El” can be part of a name, so it stays as it is.',
						[replacementFix(context, 'preview', `Replace with ${replacement}`, match, replacement)]
					);
				})
			)
		);
	}
};
