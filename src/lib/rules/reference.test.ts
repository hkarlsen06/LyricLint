import { describe, expect, it } from 'vitest';
import { policyCases } from './catalog/policy-cases.js';
import { musixmatchPolicyCases } from '#lib/profiles/policy-cases.js';
import { harperRuleIds } from './harper-ids.js';
import { ruleLookupTables } from './lookup-tables.js';
import { ruleFromSlug, ruleReferenceFromSlug, ruleReferences } from './reference.js';
import { ruleName } from './names.js';
import { ruleSlug } from './reference-search.js';
import { enabledRules } from './registry.js';

describe('rule reference derivation', () => {
	it('derives a page for every enabled rule from its policy case', () => {
		// `ruleReferences` throws for a rule with no policy case or whose invalid
		// example produces no diagnostic, so a new rule cannot ship without a
		// reference page, and this assertion is what turns that contract into CI.
		const references = ruleReferences();
		expect(references.map((reference) => reference.id)).toEqual(
			enabledRules.map((rule) => rule.id)
		);
		for (const reference of references) {
			expect(reference.message.length, reference.id).toBeGreaterThan(0);
			expect(reference.explanation.length, reference.id).toBeGreaterThan(0);
			expect(reference.groupTitle.length, reference.id).toBeGreaterThan(0);
			expect(reference.language.length, reference.id).toBeGreaterThan(0);
			expect(reference.sources.length, reference.id).toBeGreaterThan(0);
		}
	});

	it('names every rule with a written title that is not its message', () => {
		// The one string in the reference that is written rather than run, so it is
		// the one that needs pinning. A title is what the index is scanned by: it
		// has to exist, it has to be distinct from every other, it has to say
		// something the message does not, and it has to be short enough to stay one
		// line in a column beside the rule the reader is reading.
		const references = ruleReferences();
		const titles = references.map((reference) => reference.title);
		expect(new Set(titles).size).toBe(references.length);
		for (const reference of references) {
			expect(reference.title.trim(), reference.id).toBe(reference.title);
			expect(reference.title.length, reference.id).toBeGreaterThan(0);
			expect(reference.title.length, reference.id).toBeLessThanOrEqual(44);
			// A title that is the message is the drift this field exists to end:
			// fifty-two occurrence-specific messages is what the index used to be.
			expect(reference.title, reference.id).not.toBe(reference.message);
			// It names what the rule catches, so it is a noun phrase rather than a
			// sentence about one occurrence.
			expect(reference.title, reference.id).not.toMatch(/\.$/u);
		}
	});

	it('calls a check the same in the workbench as in the guide', () => {
		// `names.ts` holds its own copy, because the workbench does not load the policy cases.
		for (const { id, title } of [...policyCases, ...musixmatchPolicyCases]) {
			expect(ruleName(id), id).toBe(title);
		}
		for (const id of harperRuleIds) expect(ruleName(id), id).not.toContain('harper');
	});

	it('gives every rule a unique slug that round-trips to its ID', () => {
		const slugs = enabledRules.map((rule) => ruleSlug(rule.id));
		expect(new Set(slugs).size).toBe(enabledRules.length);
		for (const rule of enabledRules) {
			expect(ruleFromSlug(ruleSlug(rule.id))).toBe(rule.id);
			expect(ruleReferenceFromSlug(ruleSlug(rule.id))?.id).toBe(rule.id);
		}
		// Dots are what the slug exists to remove: a dot in a static-adapter path
		// segment writes a file whose "extension" is half the rule ID.
		for (const slug of slugs) {
			expect(slug).not.toContain('.');
		}
	});

	it('carries a table-shaped rule’s search terms and nothing heavier', () => {
		const references = ruleReferences();
		const tabled = new Set(ruleLookupTables().map((table) => table.ruleId));
		for (const reference of references) {
			expect(
				reference.lookupTerms !== undefined,
				`${reference.id} disagrees with lookup-tables about having a table`
			).toBe(tabled.has(reference.id));
		}
		const spellings = references.find((entry) => entry.id === 'spelling.standardized')!;
		// Every form, so the index's search can find any of them.
		expect(spellings.lookupTerms).toContain('tryna');
		expect(spellings.lookupTerms).toContain("y'all");
		// And the prose the page is mostly made of, which for these eight rules is
		// the table's own description and the conditions written down its rows,
		// deduped, because a gate is repeated on row after row and a haystack has
		// no use for the copies.
		expect(spellings.lookupTerms).toContain('remains valid when it means cousin');
		const unflagged = 'LyricLint reports neither form';
		expect(spellings.lookupTerms).toContain(unflagged);
		expect(
			spellings.lookupTerms!.split(unflagged),
			'a condition two rows share is carried once, not twice'
		).toHaveLength(2);

		// And no more than that. The reference travels in the section layout's
		// data, so it is copied into all 60 prerendered payloads; what the search
		// needs is 5.8% of that payload against the full table's 16.2%, for content
		// six of every seven pages never draw. The page loads its own through
		// `+page.server.ts`, which is why the structure never rides along, only
		// the text.
		const payload = JSON.stringify(references).length;
		const terms = references.reduce(
			(sum, reference) => sum + (reference.lookupTerms?.length ?? 0),
			0
		);
		const full = JSON.stringify(ruleLookupTables()).length;
		expect(terms / payload).toBeLessThan(0.07);
		expect(terms / full).toBeLessThan(0.5);
		expect(full / payload).toBeGreaterThan(0.1);
		expect(JSON.stringify(references)).not.toContain('appliesWhen');
	});

	it('keeps meta descriptions within what result pages display', () => {
		for (const reference of ruleReferences()) {
			expect(reference.seoDescription.length, reference.id).toBeLessThanOrEqual(155);
			expect(reference.seoDescription.length, reference.id).toBeGreaterThanOrEqual(90);
		}
	});
});
