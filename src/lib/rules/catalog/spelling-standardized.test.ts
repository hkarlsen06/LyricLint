import { describe, expect, it } from 'vitest';
import { spellingStandardizedRule as rule } from './spelling-standardized.js';
import {
	applyRuleFixes,
	checkRule,
	fixInserts,
	markedText,
	testRevision
} from '../rule-test-utils.js';

describe('spelling.standardized', () => {
	it('reports every reviewed alternate on a line in offset order', () => {
		const text = '[Verse]\nImma tho whoa dawg';
		const found = checkRule(rule, text);

		expect(markedText(text, found)).toEqual(['Imma', 'tho', 'whoa', 'dawg']);
		expect(fixInserts(found)).toEqual(["I'ma", 'though', 'woah', 'dog']);
		expect(found.map((finding) => finding.fixes?.[0]?.kind)).toEqual([
			'safe',
			'safe',
			'safe',
			'preview'
		]);
		expect(found.every((finding) => finding.fixes?.[0]?.edit.baseRevision === testRevision)).toBe(
			true
		);
		expect(applyRuleFixes(rule, text)).toBe("[Verse]\nI'ma though woah dog");
	});

	it('reports curated common misspellings of reviewed spellings', () => {
		const text =
			'[Verse]\n(Ayyy, ey eyy eyyy ei eii eiii okey yall whoah bougy choper naieve clichè asap';
		const found = checkRule(rule, text);

		expect(markedText(text, found)).toEqual([
			'Ayyy',
			'ey',
			'eyy',
			'eyyy',
			'ei',
			'eii',
			'eiii',
			'okey',
			'yall',
			'whoah',
			'bougy',
			'choper',
			'naieve',
			'clichè',
			'asap'
		]);
		expect(fixInserts(found)).toEqual([
			'Ayy',
			'ayy',
			'ayy',
			'ayy',
			'ayy',
			'ayy',
			'ayy',
			'okay',
			"y'all",
			'woah',
			'bougie',
			'chopper',
			'naive',
			'cliché',
			'ASAP'
		]);
		expect(applyRuleFixes(rule, text)).toBe(
			"[Verse]\n(Ayy, ayy ayy ayy ayy ayy ayy okay y'all woah bougie chopper naive cliché ASAP"
		);
	});

	it('previews unlisted one-edit misspellings of opted-in Genius spellings', () => {
		const text = '[Verse]\ntryan skrtr bougei choppre naiv clcihé';
		const found = checkRule(rule, text);

		expect(markedText(text, found)).toEqual([
			'tryan',
			'skrtr',
			'bougei',
			'choppre',
			'naiv',
			'clcihé'
		]);
		expect(fixInserts(found)).toEqual(['tryna', 'skrrt', 'bougie', 'chopper', 'naive', 'cliché']);
		expect(found.every((finding) => finding.fixes?.[0]?.kind === 'preview')).toBe(true);
		expect(found.every((finding) => finding.explanation.includes('one character away'))).toBe(true);
	});

	it('does not fuzzy-match short, contextual, accepted, or ambiguous forms', () => {
		expect(
			checkRule(rule, '[Verse]\ncat dig hag goad till shawtie perkie woah alright thought')
		).toEqual([]);
	});

	it('carries the casing of the matched alternate into the replacement', () => {
		expect(fixInserts(checkRule(rule, '[Verse]\nIMMA GO'))).toEqual(["I'MA"]);
		expect(fixInserts(checkRule(rule, '[Verse]\nTho, whoa'))).toEqual(['Though', 'woah']);
		// The preferred form starts with an apostrophe, so the capital lands on
		// the first letter rather than the first character.
		expect(fixInserts(checkRule(rule, '[Verse]\nCause I said'))).toEqual(["'Cause"]);
	});

	it('resolves line-position-dependent spellings from the whole line', () => {
		expect(fixInserts(checkRule(rule, '[Verse]\nok\nWell, ok then'))).toEqual(['Okay', 'okay']);
	});

	it('only matches complete words', () => {
		expect(checkRule(rule, '[Verse]\nImmature')).toEqual([]);
		expect(checkRule(rule, "[Verse]\nlil' homie")).toEqual([]);
		expect(checkRule(rule, "[Verse]\n'cause I said")).toEqual([]);

		// A leading elision apostrophe is rewritten with the word, so the fix
		// lands on `lil'` instead of appending an apostrophe beside it.
		const leadingApostrophe = "[Verse]\n'lil homie";
		expect(markedText(leadingApostrophe, checkRule(rule, leadingApostrophe))).toEqual(["'lil"]);
		expect(applyRuleFixes(rule, leadingApostrophe)).toBe("[Verse]\nlil' homie");
		expect(checkRule(rule, "[Verse]\n'lil' homie")).toEqual([]);

		const alreadyPreferred = '[Verse]\nayy and ay and aye';
		expect(markedText(alreadyPreferred, checkRule(rule, alreadyPreferred))).toEqual(['ay', 'aye']);
	});

	it('reads inside supported markup but skips lines carrying unsupported markup', () => {
		const supported = '[Verse]\n<i>Imma go</i>';
		expect(markedText(supported, checkRule(rule, supported))).toEqual(['Imma']);
		expect(checkRule(rule, '[Verse]\n<u>Imma go</u>')).toEqual([]);
	});

	it('never rewrites a section header', () => {
		expect(checkRule(rule, '[Imma]\nGo now')).toEqual([]);
	});

	it('keeps UTF-16 ranges exact after an astral character', () => {
		const text = '[Verse]\n🌙 Imma go';
		const found = checkRule(rule, text);

		expect(found[0]?.from).toBe(11);
		expect(markedText(text, found)).toEqual(['Imma']);
	});

	it('offers a preview fix when a gated spelling has enough context', () => {
		expect(checkRule(rule, '[Verse]\nMy cuz came')).toEqual([]);

		const [gated] = checkRule(rule, '[Verse]\nCuz I said so');
		expect(gated?.message).toBe("If “Cuz” means “because,” use “'Cause”.");
		expect(gated?.explanation).toBe(
			'“Cuz” can also mean “cousin,” so check the lyric before replacing it.'
		);
		expect(gated?.fixes).toMatchObject([
			{
				kind: 'preview',
				label: "Replace with 'Cause",
				edit: { edits: [{ insert: "'Cause" }] }
			}
		]);
	});

	it('asks before it changes a cause that could be the noun', () => {
		expect(checkRule(rule, "[Verse]\nA righteous cause I'd die for")).toEqual([]);

		const [asked] = checkRule(rule, '[Verse]\nWe found a burning cause we could follow');
		expect(asked?.message).toBe("If “cause” means “because,” use “'cause”.");
		expect(asked?.explanation).toBe(
			'“Cause” can also be a reason, or mean “make happen,” so check the lyric before replacing it.'
		);
		expect(asked?.fixes).toMatchObject([{ kind: 'preview' }]);
		expect(checkRule(rule, '[Verse]\nI ride, cause I know')[0]?.fixes).toMatchObject([
			{ kind: 'safe' }
		]);
	});

	it('keeps the named-song exception and requires money context for CREAM', () => {
		expect(checkRule(rule, '[Verse]\nWu-Tang CREAM song')).toEqual([]);

		const [gated] = checkRule(rule, '[Verse]\nCREAM gets the money');
		expect(gated?.message).toContain('“cream”');
		expect(gated?.fixes).toBeUndefined();
	});

	it('keeps the one-edit guesses to English drafts', () => {
		const norwegian = "[Vers 1]\nSå i kveld så ska' vi tryne";
		expect(checkRule(rule, norwegian, { language: 'no' })).toEqual([]);

		const english = '[Verse]\nvi tryne';
		expect(markedText(english, checkRule(rule, english))).toEqual(['tryne']);
		expect(fixInserts(checkRule(rule, '[Vers 1]\nvi trynna', { language: 'no' }))).toEqual([
			'tryna'
		]);
	});

	// The exact patterns are cross-language on purpose, because somebody who
	// typed `trynna` typed the English form wherever they typed it, but a handful of
	// them are ordinary words somewhere else, and every one of those carried a
	// *safe* fix. `Fix N automatically` therefore rewrote correct Norwegian,
	// German and French lyrics mechanically, with no card asking anything.
	it('holds the ambiguous reviewed spellings to English drafts', () => {
		expect(checkRule(rule, '[Vers 1]\nÆ e ei jente', { language: 'no' })).toEqual([]);
		expect(checkRule(rule, '[Strophe 1]\nDas Ei ist gut', { language: 'de' })).toEqual([]);
		expect(checkRule(rule, '[Vers 1]\nDet går ok, cause det må', { language: 'no' })).toEqual([]);
		expect(checkRule(rule, '[Couplet 1]\nElle est naïve', { language: 'fr' })).toEqual([]);

		// The unambiguous members of the same entries are nobody's word, so they
		// still match everywhere, exactly as `trynna` does.
		expect(fixInserts(checkRule(rule, '[Vers 1]\nayee og ayyy', { language: 'no' }))).toEqual([
			'ayy',
			'ayy'
		]);
	});

	it('distinguishes Norwegian interjections from the article ei', () => {
		const text = '[Vers 1]\nEy, baby mama\nEi jente\nEi, baby mama';

		expect(fixInserts(checkRule(rule, text, { language: 'no' }))).toEqual(['Ayy', 'Ayy']);
	});

	it('still catches those spellings in an English draft', () => {
		expect(fixInserts(checkRule(rule, '[Verse]\nEy, ei come here'))).toEqual(['Ayy', 'ayy']);
		expect(fixInserts(checkRule(rule, '[Verse]\nIt goes ok, cause I am naïve'))).toEqual([
			'okay',
			"'cause",
			'naive'
		]);
	});

	// The Italian elision, excluded by shape rather than by the language gate: a
	// token carrying its own apostrophe is not the word `cos` standing for
	// `because`, whichever pack is selected.
	it('never reads an elided token as the shortened “because”', () => {
		expect(checkRule(rule, '[Verse]\nNon so cos’è')).toEqual([]);
		expect(checkRule(rule, "[Verse]\nNon so cos'è")).toEqual([]);
	});

	it('gates the American “til” spelling on the selected language', () => {
		expect(checkRule(rule, '[Verse]\nStay til dawn')).toEqual([]);
		expect(checkRule(rule, '[Verse]\nStay til dawn', { language: 'en-US' })).toHaveLength(1);
	});

	it('keeps the A$AP performer name when a member follows', () => {
		expect(fixInserts(checkRule(rule, '[Verse]\nA.S.A.P. Rocky came'))).toEqual(['A$AP']);
		expect(fixInserts(checkRule(rule, '[Verse]\nGet here A.S.A.P.'))).toEqual(['ASAP']);
	});

	it('stays silent on forms whose alternates are all accepted', () => {
		expect(checkRule(rule, '[Verse]\nshawty shorty alright')).toEqual([]);
	});

	it('keeps pronunciation-sensitive spellings out of automatic fixes', () => {
		const findings = checkRule(rule, '[Verse]\ndawg with a choppa');

		expect(findings.map((finding) => finding.message)).toEqual([
			'Check whether the singer says “dawg”.',
			'Check whether the singer says “choppa”.'
		]);
		expect(findings.every((finding) => finding.fixes?.[0]?.kind === 'preview')).toBe(true);
		expect(findings.every((finding) => finding.sourceIds.includes('G-AS-SPOKEN'))).toBe(true);
	});

	it('does not confuse similar real words or intentional pronunciation variants for typos', () => {
		expect(checkRule(rule, '[Verse]\nhey skirt outta boogie Dogg shortie till garden hoe')).toEqual(
			[]
		);
	});
});
