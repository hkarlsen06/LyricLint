import type { RuleDefinition } from '#lib/core/types.js';
import { type CatalogLookup, commonSpellingCheck, preserveCase } from './utils.js';

export const replacements: CatalogLookup<string> = {
	garnicht: 'gar nicht',
	nähmlich: 'nämlich',
	bischen: 'bisschen',
	immernoch: 'immer noch',
	wiedermal: 'wieder mal',
	seperat: 'separat',
	rythmus: 'rhythmus',
	entgültig: 'endgültig',
	wiedersprechen: 'widersprechen'
};

const commonGermanError =
	/(?<![\p{L}\p{N}_])(?:garnicht|nähmlich|bischen|immernoch|wiedermal|seperat|rythmus|entgültig|wiedersprechen)(?![\p{L}\p{N}_])/giu;

export const spellingGermanCommonRule: RuleDefinition = {
	id: 'spelling.german-common',
	version: 1,
	defaultSeverity: 'suggestion',
	fixability: 'preview',
	sourceIds: ['L-DE-COMMON'],
	check: commonSpellingCheck({
		applies: (language) => /^de(?:-|$)/iu.test(language),
		pattern: commonGermanError,
		replace: (found) => preserveCase(found, replacements[found.toLocaleLowerCase('de')] ?? found),
		message: (found) => `“${found}” is a common German spelling error.`,
		explanation: (replacement) => `The standard spelling is “${replacement}.”`
	})
};
