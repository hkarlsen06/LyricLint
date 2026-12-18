/**
 * The producer-owned, dependency-free contract for the generated rules corpus.
 * The corpus generator copies this module beside the JSON artifact so the
 * independently deployed Worker never imports the application source tree.
 */

export type AssistantCorpusSourceAuthority = 'staff' | 'editorial' | 'external' | 'community';

export type AssistantCorpusGuidanceAuthority = AssistantCorpusSourceAuthority | 'lyriclint';

export interface AssistantCorpusSource {
	platform?: 'genius' | 'musixmatch';
	platformStanding?: 'official' | 'community';
	id: string;
	pageTitle: string;
	sectionTitle: string;
	url: string;
	lastVerifiedAt: string;
	authority: AssistantCorpusSourceAuthority;
}

export interface AssistantCorpusGuidanceEntry {
	languages?: string[];
	handling?: string;
	id: string;
	topic: string;
	topicTitle: string;
	title: string;
	statement: string;
	example?: { correct?: string; incorrect?: string };
	authority: AssistantCorpusGuidanceAuthority;
	sourceIds: string[];
	relatedRuleIds?: string[];
	note?: string;
}

export interface AssistantCorpusRule {
	id: string;
	slug: string;
	title: string;
	group: string;
	groupTitle: string;
	severity: 'error' | 'warning' | 'suggestion' | 'manual-review';
	/**
	 * Everything the rule flags, from its row in the rule catalog. The message,
	 * explanation, fix label and examples below describe one worked case, which
	 * for a rule with several branches is not the rule. Absent in pre-v7 corpora
	 * and on a Musixmatch platform check, which has no catalog row.
	 */
	detects?: string;
	/** Every repair the rule offers and when each is safe, from the same row. */
	fixBehavior?: string;
	message: string;
	explanation: string;
	fix: 'safe' | 'preview' | 'none';
	fixLabel?: string;
	language: string;
	flaggedExample: string;
	acceptedExample: string;
	/** A reviewed case this rule deliberately leaves unflagged. Absent in pre-v6 corpora. */
	ambiguousExample?: string;
	sourceIds: string[];
}

export interface AssistantCorpusLookupEntry {
	preferred: string[];
	instead: string[];
	curatedMisspellings?: string[];
	/** A one-character typo of the preferred form is also detected for review. */
	fuzzy?: boolean;
	appliesWhen?: string;
	note?: string;
	fix?: 'safe' | 'preview';
}

export interface AssistantCorpusLookup {
	ruleId: string;
	description: string;
	entries: AssistantCorpusLookupEntry[];
}

export interface AssistantCorpusLanguage {
	tag: string;
	displayName: string;
	policy: string;
	headerTerms: Array<{ semanticPart: string; terms: string[] }>;
}

export interface AssistantCorpus {
	/** Absent on legacy artifacts, which always describe Genius. */
	profile?: 'genius' | 'musixmatch';
	formatVersion: number;
	ruleSetVersion: string;
	generatedAt: string;
	contentHash: string;
	rules: AssistantCorpusRule[];
	lookups: AssistantCorpusLookup[];
	guidance: AssistantCorpusGuidanceEntry[];
	sources: AssistantCorpusSource[];
	languages: AssistantCorpusLanguage[];
	harper: { ruleIds: string[]; behavior: string; limitations: string[] };
	policyNotes: string[];
}
