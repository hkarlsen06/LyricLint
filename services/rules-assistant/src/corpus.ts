/**
 * The generated knowledge corpus. `generated/rules-context.json` is produced by
 * `bun run assistant:corpus` at the repository root from the frontend's own
 * reviewed data (currentRuleSet, RuleReference derivations, the source
 * registry, the reviewed language packs, and docs/rules.md), never edited by
 * hand. Parity tests in the main app fail when it goes stale.
 */
import type { AssistantCorpus } from '../generated/rules-context';
import { compatibleCorpora } from '../generated/release-corpora';
import { corpus, musixmatchCorpus } from './corpus-data';

export { corpus };

interface CorpusContext {
	readonly corpus: AssistantCorpus;
	readonly ruleIds: ReadonlySet<string>;
	readonly sourceIds: ReadonlySet<string>;
}

export interface SupportedCorpus {
	profile?: 'genius' | 'musixmatch';
	ruleSetVersion: string;
	corpusHash: string;
}

/** Only release-approved corpora can be selected. A request never supplies content. */
export function createCorpusCatalog(corpora: readonly AssistantCorpus[]) {
	const key = (profile: string, version: string, hash: string) =>
		JSON.stringify([profile, version, hash]);
	const contexts = new Map<string, CorpusContext>();
	for (const corpus of corpora) {
		contexts.set(key(corpus.profile ?? 'genius', corpus.ruleSetVersion, corpus.contentHash), {
			corpus,
			ruleIds: new Set(corpus.rules.map((rule) => rule.id)),
			sourceIds: new Set(corpus.sources.map((source) => source.id))
		});
	}
	return {
		supportedCorpora: [...contexts.values()].map(({ corpus }): SupportedCorpus => {
			const result: SupportedCorpus = {
				ruleSetVersion: corpus.ruleSetVersion,
				corpusHash: corpus.contentHash
			};
			if (corpus.profile) result.profile = corpus.profile;
			return result;
		}),
		resolve(
			version: string,
			hash?: string,
			profile: 'genius' | 'musixmatch' = 'genius'
		): CorpusContext | undefined {
			return hash === undefined ? undefined : contexts.get(key(profile, version, hash));
		}
	};
}

export type CorpusCatalog = ReturnType<typeof createCorpusCatalog>;

export const corpusCatalog = createCorpusCatalog([corpus, musixmatchCorpus, ...compatibleCorpora]);
