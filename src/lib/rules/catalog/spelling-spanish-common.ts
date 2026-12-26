import type { RuleDefinition } from '#lib/core/types.js';
import { resolveLanguageTag } from '#lib/languages/registry.js';
import { type CatalogLookup, commonSpellingCheck, preserveCase } from './utils.js';

export const replacements: CatalogLookup<string> = {
	sinembargo: 'sin embargo',
	agusto: 'a gusto',
	através: 'a través',
	enmedio: 'en medio',
	alomejor: 'a lo mejor',
	deacuerdo: 'de acuerdo',
	apesar: 'a pesar',
	porfavor: 'por favor'
};

const commonSpanishError =
	/(?<![\p{L}\p{N}_])(?:sinembargo|agusto|através|enmedio|alomejor|deacuerdo|apesar|porfavor)(?![\p{L}\p{N}_])/giu;

export const spellingSpanishCommonRule: RuleDefinition = {
	id: 'spelling.spanish-common',
	version: 1,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['L-ES-COMMON'],
	check: commonSpellingCheck({
		applies: (language) => resolveLanguageTag(language) === 'es',
		pattern: commonSpanishError,
		replace: (found) => preserveCase(found, replacements[found.toLocaleLowerCase('es')] ?? found),
		message: (found) => `“${found}” should be more than one word in Spanish.`,
		explanation: (replacement) => `The standard spelling is “${replacement}.”`
	})
};
