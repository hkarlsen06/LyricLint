import { describe, expect, it } from 'vitest';
import type { SourceAuthority, SourceReference } from '#lib/core/types.js';
import { assertReviewedSources, getSource, sourceRegistry } from './sources.js';

const reviewedIds = [
	'T-LANGUAGE-DETECT',
	'T-HARPER',
	'L-EN-COMMON',
	'L-EN-MORE',
	'L-EN-TOP50',
	'L-NO-COMMON',
	'L-NO-ACCENT',
	'L-DE-COMMON',
	'L-ES-CONTRACTIONS',
	'L-ES-COMMON',
	'L-FR-COMMON',
	'L-FR-LEXICAL',
	'L-FR-DOUBLES',
	'L-AR-COMMON',
	'L-JA-COMMON',
	'L-KO-COMMON',
	'L-KO-WAENJI',
	'L-KO-ORAENMAN',
	'L-KO-SEOLLEM',
	'L-KO-IRIRI',
	'G-ADD-SONGS',
	'G-SPELLING',
	'G-SECTIONS',
	'G-HEADER-COLLECTIVE',
	'G-SECTION-NUMBERING',
	'G-SECTION-HOOK',
	'G-LANG-HEADERS',
	'G-LANG-PURPOSE',
	'G-LANG-EN',
	'G-LANG-NO',
	'G-NO-CHORUS',
	'G-LANG-AR',
	'G-LANG-DE',
	'G-LANG-ES',
	'G-LANG-FR',
	'G-LANG-JA',
	'G-LANG-KO',
	'G-LANG-PT',
	'G-LANG-IT',
	'G-LANG-SV',
	'G-LANG-DA',
	'G-NUMBERS',
	'APPLE-LINE-PUNCTUATION',
	'G-QE-MARKS',
	'G-DASHES',
	'G-CAPS',
	'G-UNKNOWN',
	'G-CONTRACTIONS',
	'G-TYPEWRITER',
	'G-DE-QUOTES',
	'G-ADLIBS',
	'G-REPEATS',
	'G-LINES',
	'G-SFX',
	'G-CENSORED',
	'G-QUOTES',
	'G-SYMBOLS',
	'G-AS-SPOKEN',
	'G-NON-ENGLISH',
	'G-INSTRUMENTAL',
	'G-ROMANIZED',
	'G-TRANSLATIONS',
	'G-STREAMING',
	'G-REVERSED',
	'G-YODELING',
	'G-PLURALS'
] as const;

const latestHashes = new Map([
	['G-QUOTES', 'sha256:af782896da241613e8c43f818e1e29cbd10c737dd3a25085ecdff4f9b85ec49b'],
	['G-SYMBOLS', 'sha256:264d9996c30fe27b2d8d51591a3fdf4a26c16569a1ab5849cd48c30449e9f601'],
	['G-NON-ENGLISH', 'sha256:23f3b830f5078af165503b09bc9e7775a3b4e5623260b3ac1648c2c25d6ae8f1'],
	['G-INSTRUMENTAL', 'sha256:27f047b0a1ab7f56e8cbf9ef46ea08c1441e843f66f41e569afefb2874e55350'],
	['G-ROMANIZED', 'sha256:fc82a5078321719e14a6efda974655d32f6d14027547baa53e2d6d9b7979373a'],
	['G-TRANSLATIONS', 'sha256:df8d1a410fbcbf88f912a5d030553840a6145383649e4d194c2bb8dc453fa4eb']
]);

// Reviewed in the sweep of 2026-07-27. Only the annotations were re-fetched
// with a content hash; `L-NO-ACCENT` arrived with the rule that cites it.
// `G-AS-SPOKEN` was in that sweep too, and lost its hash when the annotation
// was edited on 2026-10-28: a hash of text that is no longer there verifies
// nothing.
const reviewedToday = new Set<string>([...latestHashes.keys(), 'G-AS-SPOKEN', 'L-NO-ACCENT']);

// Linked from `G-ADD-SONGS` and never registered until the guidance catalog's
// sourcing pass reached the end of that index, so these four were retrieved
// and mined on the same day.
const sourcedFromIndex = new Set<string>(['G-STREAMING', 'G-REVERSED', 'G-YODELING', 'G-PLURALS']);

// Language-pack annotations captured from operator screenshots with their
// rosters collapsed. The rosters were read through the API on 2026-12-18.
const capturedLanguagePacks = new Set<string>(['G-LANG-PT', 'G-LANG-IT', 'G-LANG-SV', 'G-LANG-DA']);

function retrievedOn(id: string): string {
	// Registered with the German branch of `quotes.typewriter`.
	if (id === 'G-DE-QUOTES') return '2026-12-18';
	if (capturedLanguagePacks.has(id)) return '2026-11-11';
	if (id === 'G-NO-CHORUS') return '2026-09-21';
	if (sourcedFromIndex.has(id)) {
		return '2026-08-12';
	}
	// The staff forum answer arrived with `performer.collective-identifier`.
	if (id === 'G-HEADER-COLLECTIVE') {
		return '2026-08-10';
	}
	if (reviewedToday.has(id)) {
		return '2026-07-27';
	}
	if (id === 'T-HARPER') {
		return '2026-07-26';
	}
	return id === 'APPLE-LINE-PUNCTUATION' || id.startsWith('L-') ? '2026-07-25' : '2026-07-24';
}

// The guidance catalog's sourcing passes re-read sources without re-fetching
// them, so their verification outruns their retrieval: `G-QE-MARKS` on
// 2026-08-10, `G-SECTIONS` on 2026-08-11 (and on 2026-08-08, when its
// examples corrected `performer.parenthetical-boundary`), and the rest of the
// mined clusters on 2026-08-12, with `G-LANG-HEADERS` confirmed to be only the
// inventory, one annotation per language, seeding no entries of its own.
const guidanceSourcingPass = new Set<string>([
	'G-SECTION-NUMBERING',
	'G-SECTION-HOOK',
	'G-HEADER-COLLECTIVE',
	'G-LANG-HEADERS',
	'G-SPELLING',
	'G-AS-SPOKEN',
	'G-CONTRACTIONS',
	'G-CAPS',
	'G-ADLIBS',
	'G-SFX',
	'G-QUOTES',
	'G-TYPEWRITER',
	'G-DASHES',
	'G-SYMBOLS',
	'G-INSTRUMENTAL',
	'G-LINES',
	'G-REPEATS',
	'G-CENSORED',
	'G-UNKNOWN',
	'G-NUMBERS',
	'G-NON-ENGLISH',
	'G-ROMANIZED',
	'G-TRANSLATIONS',
	'G-LANG-PURPOSE',
	'G-ADD-SONGS',
	...sourcedFromIndex
]);

// The rule↔guideline linking pass of 2026-08-17: the maintainer supplied the
// full text of these pages again, seeding the bracketed-headers,
// header-lyrics-language, immediate-repeat, and unknown-marker entries and
// the two G-ADD-SONGS-context advisories. G-SECTIONS was in this pass too,
// and was re-read again on 2026-09-28 to settle legend group separators.
const linkingPass = new Set<string>(['G-UNKNOWN', 'G-ADD-SONGS']);

// The audit of 2026-12-18 re-read these against the live site: the two
// annotations edited since their last verification, the four language packs
// whose rosters had never been read, the Norwegian thread, Harper's shipped
// version, and the two dictionary pages whose addresses had moved.
const auditPass = new Set<string>([
	'G-CAPS',
	'G-AS-SPOKEN',
	'G-NO-CHORUS',
	'T-HARPER',
	'L-EN-MORE',
	'L-FR-LEXICAL',
	...capturedLanguagePacks
]);

function verifiedOn(id: string): string {
	if (auditPass.has(id)) {
		return '2026-12-18';
	}
	if (id === 'G-SECTIONS') {
		return '2026-09-28';
	}
	if (linkingPass.has(id)) {
		return '2026-08-17';
	}
	if (id === 'G-QE-MARKS') {
		return '2026-08-10';
	}
	if (guidanceSourcingPass.has(id)) {
		return '2026-08-12';
	}
	return retrievedOn(id);
}

// An annotation with Genius staff among its contributors ranks staff, and the
// roster is the approval signal, per the ruling docs/guidelines.md records.
// Every annotation's banner and roster were checked by the maintainer on
// 2026-08-10, in-session; no annotation carried the unreviewed banner.
// G-LANG-PURPOSE joined on 2026-08-12, promoted from editorial when the
// guidance sourcing pass re-checked its roster.
const staffAnnotations = new Set([
	'G-SPELLING',
	'G-SECTIONS',
	'G-QE-MARKS',
	'G-QUOTES',
	'G-SYMBOLS',
	'G-AS-SPOKEN',
	'G-NON-ENGLISH',
	'G-INSTRUMENTAL',
	'G-ROMANIZED',
	'G-TRANSLATIONS',
	'G-NUMBERS',
	'G-DASHES',
	'G-CAPS',
	'G-UNKNOWN',
	'G-CONTRACTIONS',
	'G-TYPEWRITER',
	'G-ADLIBS',
	'G-REPEATS',
	'G-LINES',
	'G-SFX',
	'G-CENSORED',
	'G-LANG-EN',
	'G-LANG-ES',
	'G-LANG-PURPOSE',
	'G-STREAMING',
	'G-REVERSED',
	'G-PLURALS'
]);

// Reviewed (no unreviewed banner) with editors and moderators only in the
// roster, no staff. G-LANG-HEADERS is deliberately absent from both sets: it
// is a page, its track is confirmed unbadged, so its own text stays community.
const editorialAnnotations = new Set([
	'G-SECTION-NUMBERING',
	'G-SECTION-HOOK',
	'G-LANG-NO',
	'G-LANG-AR',
	'G-LANG-DE',
	'G-LANG-FR',
	'G-LANG-JA',
	'G-LANG-KO',
	'G-YODELING',
	// Promoted on 2026-12-18, when the API returned each roster: accepted by
	// an editor, no staff among the authors.
	'G-LANG-PT',
	'G-LANG-IT',
	'G-LANG-SV',
	'G-LANG-DA',
	'G-DE-QUOTES'
]);

function authorityOf(id: string): SourceAuthority {
	// The venue never decides a tier, the author's rank does, so the staff
	// forum reply (G-HEADER-COLLECTIVE) ranks exactly as staff guide content.
	if (id === 'G-ADD-SONGS' || id === 'G-HEADER-COLLECTIVE' || staffAnnotations.has(id)) {
		return 'staff';
	}
	if (editorialAnnotations.has(id)) {
		return 'editorial';
	}
	return id.startsWith('G-') ? 'community' : 'external';
}

describe('source registry', () => {
	it('contains every reviewed source with exact review dates', () => {
		expect(() => assertReviewedSources(reviewedIds)).not.toThrow();
		for (const id of reviewedIds) {
			const expected: Partial<SourceReference> = {
				id,
				retrievedAt: retrievedOn(id),
				lastVerifiedAt: verifiedOn(id),
				reviewStatus: 'reviewed',
				authority: authorityOf(id)
			};
			const contentHash = latestHashes.get(id);
			if (contentHash !== undefined) expected.contentHash = contentHash;
			expect(getSource(id)).toMatchObject(expected);
		}
	});

	it('contains only the 66 specified source records', () => {
		expect(sourceRegistry.size).toBe(66);
		expect([...sourceRegistry.keys()].sort()).toEqual([...reviewedIds].sort());
	});
});
