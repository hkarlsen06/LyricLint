/**
 * The rules-assistant knowledge corpus, derived rather than written.
 *
 * `services/rules-assistant/generated/rules-context.json` is this module's
 * output, committed so the Worker builds from a reviewed artifact and the
 * parity tests can catch it going stale. Everything in it comes from data the
 * frontend already ships or derives: `currentRuleSet`, the `RuleReference`
 * derivations, the catalog's own lookup tables, the reviewed source registry,
 * the reviewed language packs, and the policy sections of `docs/rules.md`.
 * Nothing unreviewed enters: sources are filtered to
 * `reviewStatus === 'reviewed'`, and the 64-language inventory of unreviewed
 * Genius annotations is deliberately absent.
 *
 * **A rule enters as one worked example, which is not the rule.**
 * `ruleReferences()` derives a page by running the rule against its reviewed
 * `invalid` case, so `spelling.standardized` arrived here as the single pair
 * `Imma` → `I'ma` and the assistant, asked what the standardized spellings are,
 * could only answer with that pair. Two things carry the rest. `lookups` is the
 * catalog's tables in full, from `lookup-tables.ts`, derived from the same
 * constants the rules check against so an added spelling cannot go missing
 * here. `detects` and `fixBehavior` are the rule's row in the catalog table of
 * `docs/rules.md`, for the rules that are several checks under one id:
 * `punctuation.dropped-word-dash` reached the assistant as a comma after an em
 * dash, `quotes.typewriter` as one curly quote with nothing on its German and
 * Nordic branches, and `section.verse-numbering` as an unnumbered verse.
 * A pointer to a guideline is deliberately still all a source carries. The
 * registry stores no Genius prose, and transcribing some would make this the one
 * hand-written thing in an artifact whose whole design is that it is generated.
 *
 * Server-side only, like `reference.ts` beside it: deriving the references in
 * a browser throws by design.
 */
import type { SourceReference } from '#lib/core/types.js';
import { guidanceEntries } from '#lib/guidance/entries.js';
import { guidanceTopicTitles } from '#lib/guidance/guidance.js';
import { reviewedLanguagePacks } from '#lib/languages/registry.js';
import { hasReviewedLanguageRules } from '#lib/profiles/languages.js';
import type {
	AssistantCorpus,
	AssistantCorpusGuidanceEntry,
	AssistantCorpusSource
} from './assistant-corpus-types.js';
import { policyCases } from './catalog/policy-cases.js';
import { currentRuleSet } from './data/rule-set.js';
import { sharedTranscriptionRules } from './registry.js';
import { sourceRegistry } from './data/sources.js';
import { harperRuleIds } from './harper.js';
import { ruleLookupTables } from './lookup-tables.js';
import { ruleReferences } from './reference.js';
import type { ProfileId } from '#lib/profiles/types.js';
import { profileGuidelines, languagePolicyGaps } from '#lib/profiles/coverage.js';
import { profileSources } from '#lib/profiles/sources.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import { profileGuidelineTopic, profileGuidelineTitle } from '#lib/profiles/reference-topics.js';

export type { AssistantCorpus } from './assistant-corpus-types.js';

/** 2 added `lookups`; 3 added `guidance` and source `authority`; 4 made
 * guidance examples labeled correct/incorrect pairs; 5 added the `lyriclint`
 * advisory tier to guidance authorities; 6 added the reviewed unflagged cases;
 * 7 added each rule's `detects` and `fixBehavior` and the catalog's notes. */
export const CORPUS_FORMAT_VERSION = 7;

const HARPER_BEHAVIOR =
	'Alongside the active lyric-format rules, LyricLint runs Harper, a local English proofreader, ' +
	'in the browser. Its findings arrive as spelling.harper, grammar.harper, and style.harper, ' +
	'always suggestions, always citing Harper itself (T-HARPER) rather than a platform guideline, ' +
	'and a native reviewed rule always wins where the two overlap.';

const HARPER_LIMITATIONS = [
	'English only; it does not run for the other reviewed languages.',
	'Its suggestions are general proofreading, not reviewed platform policy, and have no reference pages.',
	'Prose-assuming readability measures are filtered out, because lyrics use deliberate fragments, dialect, repetition, and nonstandard spelling.',
	"It is seeded with the active profile’s reviewed preferred spellings and the 'scribe’s performer names; Genius-specific spellings are not imported for Musixmatch."
];

/** Sections of docs/rules.md that bear on rule interpretation and enter whole.
 * The catalog section enters differently: its table row by row on the rules,
 * and the prose under the table as one more note. */
const POLICY_SECTION_HEADINGS = ['Policy', 'Reviewed guidance without a text-only diagnostic'];
const CATALOG_SECTION_HEADING = 'MVP rule catalog';

/** A `## ` section of docs/rules.md, without its heading line. */
function rulesDocSection(rulesMd: string, heading: string): string | undefined {
	for (const section of rulesMd.split(/^## /m)) {
		const newline = section.indexOf('\n');
		if (newline !== -1 && section.slice(0, newline).trim() === heading) {
			return section.slice(newline + 1).trim();
		}
	}
	return undefined;
}

export interface RuleCatalogRow {
	detects: string;
	fixBehavior: string;
}

export interface RuleCatalog {
	rows: Map<string, RuleCatalogRow>;
	/** The prose under the table: what the table's own columns leave out. */
	notes: string;
}

/**
 * The catalog table of docs/rules.md by rule id, and the prose that follows it.
 *
 * The table is the one place a rule's whole scope is written down in words:
 * every branch it flags and every repair it offers. A row that is not five
 * cells is refused rather than read, because a pipe typed into a cell would
 * shift a neighbour's text into `detects` without failing anything.
 */
export function ruleCatalogFromRulesDoc(rulesMd: string): RuleCatalog {
	const section = rulesDocSection(rulesMd, CATALOG_SECTION_HEADING);
	if (section === undefined) throw new Error('docs/rules.md is missing its rule catalog section');
	const rows = new Map<string, RuleCatalogRow>();
	const prose: string[] = [];
	for (const line of section.split('\n')) {
		if (!line.startsWith('|')) {
			prose.push(line);
			continue;
		}
		const cells = line
			.replace(/^\|/u, '')
			.replace(/\|\s*$/u, '')
			.split('|')
			.map((cell) => cell.trim());
		const id = /^`([^`]+)`$/u.exec(cells[0] ?? '')?.[1];
		// The header row and its rule of dashes name no rule.
		if (id === undefined) continue;
		const [, , detects, fixBehavior] = cells;
		if (cells.length !== 5 || !detects || !fixBehavior) {
			throw new Error(`docs/rules.md: the catalog row for ${id} is not five filled cells`);
		}
		if (rows.has(id)) throw new Error(`docs/rules.md: ${id} has two catalog rows`);
		rows.set(id, { detects, fixBehavior });
	}
	return { rows, notes: prose.join('\n').trim() };
}

export function policyNotesFromRulesDoc(rulesMd: string): string[] {
	const notes = POLICY_SECTION_HEADINGS.map((heading) => {
		const body = rulesDocSection(rulesMd, heading);
		if (body === undefined) {
			throw new Error('docs/rules.md is missing a policy section the corpus expects');
		}
		return `${heading}\n${body}`;
	});
	const catalogNotes = ruleCatalogFromRulesDoc(rulesMd).notes;
	if (!catalogNotes) throw new Error('docs/rules.md has no notes under its rule catalog');
	return [...notes, `Rule catalog notes\n${catalogNotes}`];
}

function corpusSource(source: SourceReference): AssistantCorpusSource {
	const result: AssistantCorpusSource = {
		id: source.id,
		pageTitle: source.pageTitle,
		sectionTitle: source.sectionTitle,
		url: source.url,
		lastVerifiedAt: source.lastVerifiedAt,
		authority: source.authority
	};
	if (source.platform) {
		result.platform = source.platform;
		result.platformStanding = source.platformStanding;
	}
	return result;
}

/** Everything but the stamp and the hash, deterministic for a given source tree. */
export function buildAssistantCorpusContent(
	rulesMd: string,
	profile: ProfileId = 'genius'
): Omit<AssistantCorpus, 'generatedAt' | 'contentHash'> {
	const policyCaseById = new Map(policyCases.map((policy) => [policy.id, policy]));
	const catalog = ruleCatalogFromRulesDoc(rulesMd).rows;
	// `corpusContentHash` hashes `JSON.stringify`, which writes keys in insertion
	// order, so where an optional key sits is part of the artifact, and an
	// absent one has to be absent rather than `undefined`. That is why the
	// pieces either side of the optional keys are named: appending one would
	// move it.
	const sharedIds = new Set(sharedTranscriptionRules.map((rule) => rule.id));
	const references = [
		...ruleReferences(profile),
		...(profile === 'musixmatch'
			? ruleReferences().filter((reference) => sharedIds.has(reference.id))
			: [])
	];
	const rules = references.map((reference) => {
		const identity = {
			id: reference.id,
			slug: reference.slug,
			title: reference.title,
			group: reference.group,
			groupTitle: reference.groupTitle,
			severity: reference.severity
		};
		// Every Genius rule has a catalog row, and a shared check keeps its row in
		// the Musixmatch corpus. A Musixmatch platform check has none: its scope
		// is its own guidance clause.
		const row =
			profile === 'genius' || sharedIds.has(reference.id) ? catalog.get(reference.id) : undefined;
		if (profile === 'genius' && !row) {
			throw new Error(`docs/rules.md has no catalog row for ${reference.id}`);
		}
		const worked = {
			message: reference.message,
			explanation: reference.explanation,
			fix: reference.fix?.kind ?? ('none' as const)
		};
		const head = row ? { ...identity, ...row, ...worked } : { ...identity, ...worked };
		const example = {
			language: reference.language,
			flaggedExample: reference.invalid,
			acceptedExample: reference.valid,
			ambiguousExample: policyCaseById.get(reference.id)?.ambiguous,
			sourceIds: reference.sources.map((source) => source.id)
		};
		return reference.fix
			? { ...head, fixLabel: reference.fix.label, ...example }
			: { ...head, ...example };
	});
	if (profile === 'musixmatch') {
		return {
			formatVersion: CORPUS_FORMAT_VERSION,
			profile,
			ruleSetVersion: profilePolicyVersions.musixmatch,
			rules,
			lookups: [],
			guidance: profileGuidelines.map((entry) => ({
				id: entry.id,
				topic: profileGuidelineTopic(entry),
				topicTitle: entry.topic,
				title: profileGuidelineTitle(entry),
				statement: entry.statement,
				authority: entry.handling === 'advisory' ? 'community' : 'external',
				sourceIds: [...entry.sourceIds],
				relatedRuleIds: [...entry.ruleIds],
				note: entry.limit,
				languages: [...entry.languages],
				handling: entry.handling
			})),
			sources: [
				...profileSources,
				...[
					...new Set(['T-HARPER', ...sharedTranscriptionRules.flatMap((rule) => rule.sourceIds)])
				].map((id) => {
					const source = sourceRegistry.get(id);
					if (!source) throw new Error(`Missing shared transcription source ${id}`);
					return source;
				})
			]
				.map(corpusSource)
				.sort((a, b) => a.id.localeCompare(b.id, 'en')),
			languages: reviewedLanguagePacks
				.filter((pack) => hasReviewedLanguageRules(pack.tag, 'musixmatch'))
				.map((pack) => ({
					tag: pack.tag,
					displayName: pack.displayName,
					policy:
						pack.tag === 'ar' || pack.tag === 'ko'
							? languagePolicyGaps[pack.tag]
							: 'Use only the language-scoped Musixmatch claims in this corpus; preserve native script and sung dialect.',
					headerTerms: []
				})),
			harper: {
				ruleIds: [...harperRuleIds],
				behavior: HARPER_BEHAVIOR,
				limitations: HARPER_LIMITATIONS
			},
			policyNotes: [
				'Use only this Musixmatch corpus. Official Musixmatch source standing is independent of Genius staff/editorial authority; community supplements remain advisory.',
				`Shared transcription checks (${sharedTranscriptionRules.map((rule) => rule.id).join(', ')}) retain their original sources and are general text or grammar suggestions, not additional Musixmatch platform rules. Do not treat their Genius-derived provenance as Musixmatch authority.`,
				'Every clause records its language scope, handling and remaining limits. A syntactic check is not full verification. Unresolved source conflicts, audio evidence, numeric meaning and unknown words never justify a guessed edit.',
				'Switching is a deterministic, lossless local representation operation. The assistant never runs conversion and must not reinterpret switching as permission to edit lyrics.',
				'No complete Arabic or Korean language-specific policy has been established by the inspected sources. Do not claim that generic checks or an English fallback fill this gap.',
				"Main-page finite slang forms: ballin', 'cause (because), cuz (cousin), 'em, gon' or gonna, I'ma, outta, 'til, yo (greeting), yo' (possessive). Meaning is a precondition; there is no unconditional replacement of every matching spelling."
			]
		};
	}

	const sources = [...sourceRegistry.values()]
		.filter((source) => source.reviewStatus === 'reviewed')
		.map(corpusSource)
		.sort((a, b) => a.id.localeCompare(b.id, 'en'));

	// Same key-order rule as `rules` above: `example` sits mid-object, so it is
	// spread in place; `relatedRuleIds` and `note` already close the shape, so
	// assigning them in that order leaves the artifact byte-identical.
	const guidance = guidanceEntries.map((entry) => {
		const head = {
			id: entry.id,
			topic: entry.topic,
			topicTitle: guidanceTopicTitles[entry.topic],
			title: entry.title,
			statement: entry.statement
		};
		const attribution = { authority: entry.authority, sourceIds: [...entry.sourceIds] };
		const record: AssistantCorpusGuidanceEntry = entry.example
			? { ...head, example: { ...entry.example }, ...attribution }
			: { ...head, ...attribution };
		if (entry.relatedRuleIds) record.relatedRuleIds = [...entry.relatedRuleIds];
		if (entry.note) record.note = entry.note;
		return record;
	});

	const languages = reviewedLanguagePacks.map((pack) => ({
		tag: pack.tag,
		displayName: pack.displayName,
		policy: pack.policy,
		headerTerms: pack.headers.map((header) => ({
			semanticPart: header.semanticPart,
			terms: [...header.terms]
		}))
	}));

	return {
		formatVersion: CORPUS_FORMAT_VERSION,
		ruleSetVersion: currentRuleSet.version,
		rules,
		lookups: ruleLookupTables(),
		guidance,
		sources,
		languages,
		harper: {
			ruleIds: [...harperRuleIds],
			behavior: HARPER_BEHAVIOR,
			limitations: HARPER_LIMITATIONS
		},
		policyNotes: policyNotesFromRulesDoc(rulesMd)
	};
}

export async function corpusContentHash(
	content: Omit<AssistantCorpus, 'generatedAt' | 'contentHash'>
): Promise<string> {
	const bytes = new TextEncoder().encode(JSON.stringify(content));
	const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function buildAssistantCorpus(
	rulesMd: string,
	generatedAt: string,
	profile: ProfileId = 'genius'
): Promise<AssistantCorpus> {
	const content = buildAssistantCorpusContent(rulesMd, profile);
	const contentHash = await corpusContentHash(content);
	// Key order matters only for human diffs; hashing covers `content` alone, so
	// regenerating never dirties the artifact unless the reviewed data moved.
	const head = content.profile
		? { formatVersion: content.formatVersion, profile: content.profile }
		: { formatVersion: content.formatVersion };
	return {
		...head,
		ruleSetVersion: content.ruleSetVersion,
		generatedAt,
		contentHash,
		rules: content.rules,
		lookups: content.lookups,
		guidance: content.guidance,
		sources: content.sources,
		languages: content.languages,
		harper: content.harper,
		policyNotes: content.policyNotes
	};
}
