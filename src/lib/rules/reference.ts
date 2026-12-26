import { groupTitle } from './names.js';
export { ruleName } from './names.js';
import { parseDocument } from '#lib/core/parser.js';
import { guidanceForRule } from '#lib/guidance/entries.js';
import type { RuleGuidelineLink } from '#lib/guidance/guidance.js';
import { loadStatisticalLanguageDetector } from '#lib/languages/detect.js';
import type {
	DiagnosticFix,
	PerformerRecord,
	RuleContext,
	RuleDefinition,
	Severity,
	SourceReference
} from '#lib/core/types.js';
import { policyCases, type RulePolicyCase } from './catalog/policy-cases.js';
import { lookupSearchTerms, ruleLookupTable } from './lookup-tables.js';
import { ruleSlug } from './reference-search.js';
import { currentRuleSet } from './data/rule-set.js';
import { sourceRegistry } from './data/sources.js';
import { sortDiagnostics } from './results.js';
import { enabledRules } from './registry.js';
import { musixmatchRules } from './musixmatch.js';
import { musixmatchPolicyCases } from '#lib/profiles/policy-cases.js';
import { getProfileSource, profileSourceRegistry } from '#lib/profiles/sources.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import type { ProfileId } from '#lib/profiles/types.js';
import { profileGuidelines } from '#lib/profiles/coverage.js';
import { profileGuidelineTopic, profileGuidelineTitle } from '#lib/profiles/reference-topics.js';
import { referenceTopics } from '#lib/reference/topics.js';

// Reference pages are prerendered from real rule output. Browsers load the
// statistical profiles on demand; the static builder needs them before it
// derives the language-mismatch example synchronously.
if (!('window' in globalThis)) {
	await loadStatisticalLanguageDetector();
}

/**
 * The public rule reference, derived rather than written.
 *
 * Rules carry no prose of their own: their `message` and `explanation` exist
 * only on the diagnostics `check()` emits. Hand-writing 47 page descriptions
 * would create a second copy of that text with no test tying it to the rule,
 * and it would drift within a release. So each page's content comes from
 * actually running the rule against its reviewed `invalid` policy example: the
 * lead diagnostic's message is the page title, its explanation is the body,
 * and its fix label is the fix the page names. What the reference publishes is
 * therefore exactly what the workbench shows, by construction.
 */

/** Everything a reference page states about one rule, all diagnostic-derived. */
export interface RuleReference {
	profile?: ProfileId;
	id: string;
	/**
	 * What the rule is called, taken from the reviewed case's own `title`, and the
	 * one field here that is written rather than run. See `RulePolicyCase.title` for
	 * why this one is the exception.
	 */
	title: string;
	/** URL path segment: the rule ID with dots flattened to hyphens. */
	slug: string;
	/** The ID prefix before the first dot, which is what the index groups by. */
	group: string;
	groupTitle: string;
	/** BCP 47 language tag for the reviewed policy example. */
	language: string;
	severity: Severity;
	message: string;
	explanation: string;
	/** The lead fix of the example diagnostic, when the rule offers one. */
	fix?: { label: string; kind: DiagnosticFix['kind'] };
	/** The reviewed example pair the diagnostic above was produced from. */
	invalid: string;
	valid: string;
	/** Resolved provenance for the diagnostic's `sourceIds`, in citation order. */
	sources: SourceReference[];
	/** The explanation cut to meta-description length for the page's head. */
	seoDescription: string;
	/**
	 * Every form in this rule's lookup table, for search, and only
	 * the forms. The table itself is loaded by the rule's own page, because this
	 * entry travels in the section layout's data and is therefore copied into all
	 * 59 prerendered payloads: the whole table is 17.8% of that payload for
	 * content six of every seven pages never draw, and the terms are 2.5%.
	 * Absent on a rule that is a judgment rather than a table.
	 */
	lookupTerms?: string;
	/**
	 * The guideline entries whose convention this rule checks, resolved to their
	 * topic pages' own anchors. Derived from the guidance catalog's
	 * `relatedRuleIds`, the same mapping the entries' meta lines draw the other
	 * way, so the two directions cannot drift apart. Absent while no entry
	 * names the rule, which is the page drawing nothing.
	 */
	guidelines?: RuleGuidelineLink[];
}

export { ruleSlug };

// Rule IDs already contain hyphens (`sound-effect.asterisks`), so the flatten
// is not invertible by string transform. The map is; a collision between two
// IDs would silently drop an entry here, which reference.test.ts turns into a
// failure by asserting every ID round-trips.
const idBySlug = new Map(
	[...enabledRules, ...musixmatchRules].map((rule) => [ruleSlug(rule.id), rule.id])
);

export function ruleFromSlug(slug: string): string | undefined {
	return idBySlug.get(slug);
}

// Mirrors how catalog-policy.test.ts builds its roster, so the reference runs
// each rule under the same conditions its policy example is verified under.
function performerRecordsFor(names: readonly string[]): PerformerRecord[] {
	return names.map((displayName, order) => ({
		id: `p-${order}`,
		displayName,
		normalizedKey: displayName.toLocaleLowerCase('en'),
		aliases: [],
		colorId: `c-${order}`,
		order
	}));
}

/**
 * Search descriptions get cut mid-sentence by engines at around 155–160
 * characters; cutting at a word boundary ourselves keeps the visible text ours
 * rather than an engine's truncation of it.
 */
function seoDescription(explanation: string): string {
	const supplement = ' See examples, the available fix, and the reviewed Genius source.';
	if (explanation.length < 90 && explanation.length + supplement.length <= 155) {
		return `${explanation}${supplement}`;
	}
	if (explanation.length <= 155) {
		return explanation;
	}
	const cut = explanation.slice(0, 154);
	return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

function deriveReference(rule: RuleDefinition, policy: RulePolicyCase): RuleReference {
	const profile = rule.id.startsWith('mxm.') ? 'musixmatch' : 'genius';
	const context: RuleContext = {
		profile,
		language: policy.language ?? 'en',
		performers: performerRecordsFor(policy.performers ?? ['A']),
		sources: profile === 'musixmatch' ? profileSourceRegistry : sourceRegistry,
		// Genius checks are versioned by their rule set. The Musixmatch registry
		// has no rule set of its own, so its checks carry the profile's policy.
		ruleSetVersion:
			profile === 'musixmatch' ? profilePolicyVersions.musixmatch : currentRuleSet.version,
		// The reference never dispatches the fixes it reads labels from, so any
		// revision works; zero states that these edits are not for applying.
		revision: 0
	};
	// `sortDiagnostics` rather than "first emitted": the page leads with the
	// same finding the panel would, not with whatever iteration order the
	// rule's implementation happens to have.
	const [lead] = sortDiagnostics(rule.check(parseDocument(policy.invalid), context));
	if (!lead) {
		throw new Error(`Rule ${rule.id} produced no diagnostic for its invalid policy example`);
	}
	const sources = lead.sourceIds.map((sourceId) => {
		const source = getProfileSource(sourceId);
		if (!source) {
			// Provenance is the entire reason these pages exist, so a citation that
			// cannot be resolved is a page that must not build.
			throw new Error(`Rule ${rule.id} cites unknown source ${sourceId}`);
		}
		return source;
	});
	const prefix = rule.id.slice(0, rule.id.indexOf('.'));
	const fix = lead.fixes?.[0];
	const lookup = ruleLookupTable(rule.id);
	const guidelines: RuleGuidelineLink[] =
		profile === 'musixmatch'
			? profileGuidelines
					.filter((entry) => entry.ruleIds.includes(rule.id))
					.map((entry) => {
						const topic = profileGuidelineTopic(entry);
						return {
							topic,
							topicTitle: referenceTopics.find((candidate) => candidate.id === topic)!.title,
							anchor: entry.id.toLowerCase(),
							title: profileGuidelineTitle(entry)
						};
					})
			: guidanceForRule(rule.id);
	const reference: RuleReference = {
		id: rule.id,
		title: policy.title,
		slug: ruleSlug(rule.id),
		group: prefix,
		groupTitle: groupTitle(prefix),
		language: policy.language ?? 'en',
		severity: lead.severity,
		message: lead.message,
		explanation: lead.explanation,
		invalid: policy.invalid,
		valid: policy.valid,
		sources,
		seoDescription: seoDescription(lead.explanation)
	};
	if (profile === 'musixmatch') reference.profile = profile;
	if (fix) reference.fix = { label: fix.label, kind: fix.kind };
	if (lookup) reference.lookupTerms = lookupSearchTerms(lookup);
	if (guidelines.length > 0) reference.guidelines = guidelines;
	return reference;
}

let cache: RuleReference[] | undefined;
let musixmatchCache: RuleReference[] | undefined;

/** Every enabled rule's reference entry, in registry order. */
export function ruleReferences(profile: ProfileId = 'genius'): RuleReference[] {
	if (profile === 'musixmatch') {
		if (!musixmatchCache) {
			const caseById = new Map(musixmatchPolicyCases.map((policy) => [policy.id, policy]));
			musixmatchCache = musixmatchRules.map((rule) => {
				const policy = caseById.get(rule.id);
				if (!policy) throw new Error(`Musixmatch rule ${rule.id} has no policy example`);
				return deriveReference(rule, policy);
			});
		}
		return musixmatchCache;
	}
	if (!cache) {
		const caseById = new Map(policyCases.map((policy) => [policy.id, policy]));
		cache = enabledRules.map((rule) => {
			const policy = caseById.get(rule.id);
			if (!policy) {
				// A rule without a policy case has no reviewed example to derive a
				// page from, and no page means no reference entry, so the rule
				// cannot ship until the case (and with it the test coverage) exists.
				throw new Error(`Rule ${rule.id} has no policy case to derive its reference page from`);
			}
			return deriveReference(rule, policy);
		});
	}
	return cache;
}

export function ruleReferenceFromSlug(slug: string): RuleReference | undefined {
	const id = ruleFromSlug(slug);
	return id
		? ruleReferences(id.startsWith('mxm.') ? 'musixmatch' : 'genius').find(
				(reference) => reference.id === id
			)
		: undefined;
}
