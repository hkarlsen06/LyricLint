import { describe, expect, it } from 'vitest';
import { lookupSpellingCandidates, standardizedSpellings } from './spelling.js';

function replacements(text: string, language = 'en-US'): string[] {
	return lookupSpellingCandidates(text, { language }).map((candidate) => candidate.replacement);
}

describe('standardized spelling data', () => {
	it('keeps cached lookups independent of language, context, offsets, case and caller mutation', () => {
		const text = 'tryne';
		const first = lookupSpellingCandidates(text, { language: 'en' });
		expect(first[0]).toMatchObject({ from: 0, to: 5, replacement: 'tryna', fuzzy: true });
		first[0].replacement = 'corrupted';
		first.length = 0;
		expect(replacements(text, 'no')).toEqual([]);
		expect(replacements(text, 'en')).toEqual(['tryna']);
		expect(replacements('TRYNE', 'en')).toEqual(['TRYNA']);
		expect(lookupSpellingCandidates('😀 tryne', { language: 'en' })[0]).toMatchObject({
			from: 3,
			to: 8,
			replacement: 'tryna'
		});
		expect(replacements('ei jente', 'no')).toEqual([]);
		expect(replacements('ei, jente', 'no')).toEqual(['ayy']);
		expect(replacements('ei jente', 'no')).toEqual([]);
	});

	it('preserves spelling decisions after cache eviction and on lines too long to cache', () => {
		const text = 'Shawdy tryne';
		const expected = lookupSpellingCandidates(text, { language: 'en' });
		for (let index = 0; index < 2_100; index += 1) {
			const word = `zz${String.fromCharCode(97 + (index % 26))}${String.fromCharCode(97 + (Math.floor(index / 26) % 26))}${String.fromCharCode(97 + Math.floor(index / 676))}zz`;
			lookupSpellingCandidates(word, { language: 'en' });
		}
		expect(lookupSpellingCandidates(text, { language: 'en' })).toEqual(expected);
		const prefix = 'z'.repeat(2_100) + ' ';
		expect(lookupSpellingCandidates(prefix + text, { language: 'en' })).toEqual(
			expected.map((candidate) => ({
				...candidate,
				from: candidate.from + prefix.length,
				to: candidate.to + prefix.length
			}))
		);
	});

	it('encodes every reviewed row, including accepted variants', () => {
		expect(standardizedSpellings).toHaveLength(29);
		expect(
			standardizedSpellings.find((entry) => entry.preferred.includes('shawty'))?.alternates
		).toEqual([]);
		expect(
			standardizedSpellings.find((entry) => entry.preferred.includes('alright'))?.alternates
		).toEqual([]);
		expect(
			standardizedSpellings.find((entry) => entry.preferred.includes('ayy'))?.commonMisspellings
		).toContain('ey');
	});

	it('respects word boundaries, case, punctuation, and literal HTML tokens', () => {
		expect(replacements('Imma, IMMA; Immaculate <Imma>')).toEqual(["I'ma", "I'MA"]);
		expect(replacements('O.K. skrt whoa')).toEqual(['Okay', 'skrrt', 'woah']);
		expect(replacements("'cause 'til lil' okay cream")).toEqual([]);
	});

	it('reads an edge apostrophe as part of the lil form rather than stacking a second one', () => {
		expect(replacements('my lil homie')).toEqual(["lil'"]);
		expect(
			lookupSpellingCandidates("my 'lil homie", { language: 'en-US' }).map((candidate) => [
				candidate.found,
				candidate.replacement
			])
		).toEqual([["'lil", "lil'"]]);
		expect(
			lookupSpellingCandidates('my ’lil homie', { language: 'en-US' }).map((candidate) => [
				candidate.found,
				candidate.replacement
			])
		).toEqual([['’lil', "lil'"]]);
		expect(replacements("my 'lil' homie")).toEqual([]);
	});

	it('models cousin, tool, regional, and meaning exceptions', () => {
		expect(replacements('My cuz fixed the garden hoe')).toEqual([]);
		expect(replacements('Cuz I know that hoe')).toEqual(["'Cause", 'ho']);
		expect(replacements('Cuz I told my cuz')).toEqual(["'Cause"]);
		expect(replacements('I sharpened my hoe')).toEqual([]);
		expect(replacements('Stay til sunrise', 'en-US')).toEqual(["'til"]);
		expect(replacements('Stay til sunrise', 'en-GB')).toEqual([]);
	});

	it('preserves names and song-title contexts while recognizing money context', () => {
		expect(replacements('A$AP arrived ASAP')).toEqual([]);
		expect(replacements('A.S.A.P. Rocky')).toEqual(['A$AP']);
		expect(replacements('Wu-Tang made the song C.R.E.A.M.')).toEqual([]);
		expect(replacements('I stack money, C.R.E.A.M.')).toEqual(['cream']);
	});

	it('keeps the capital of a capitalized Cream near money', () => {
		expect(replacements('Cream, get the money')).toEqual([]);
		expect(replacements('Creem, get the money')).toEqual(['Cream']);
	});

	it('maps curated common misspellings to the reviewed spelling', () => {
		expect(
			replacements("im'a coz okey tryina ey eyy ayee thoe yall ya'll bougy whoah choper")
		).toEqual([
			"I'ma",
			"'cause",
			'okay',
			'tryna',
			'ayy',
			'ayy',
			'ayy',
			'though',
			"y'all",
			"y'all",
			'bougie',
			'woah',
			'chopper'
		]);
		expect(replacements('naieve niaive neive clichè clichê clichee')).toEqual([
			'naive',
			'naive',
			'naive',
			'cliché',
			'cliché',
			'cliché'
		]);
	});

	it('normalizes unambiguous acronym punctuation and casing', () => {
		expect(replacements('G.O.A.T G.O.A.Ts vip vips V.I.P V.I.Ps asap A.S.A.P H.A.M')).toEqual([
			'GOAT',
			'GOATs',
			'VIP',
			'VIPs',
			'VIP',
			'VIPs',
			'ASAP',
			'ASAP',
			'HAM'
		]);
	});

	it('keeps the one-edit guesses to English drafts', () => {
		// Norwegian “tryne” (to faceplant) is one edit from “tryna” and a typo
		// of nothing, so the fuzzy pass stands down outside English.
		expect(replacements("Så i kveld så ska' vi tryne", 'no')).toEqual([]);
		expect(replacements('vi tryne', 'en')).toEqual(['tryna']);
		// Exact reviewed alternates are not guesses and still match everywhere.
		expect(replacements('trynna tryina', 'no')).toEqual(['tryna', 'tryna']);
	});

	// The exception to that last line, and the reason it is an exception: a few
	// reviewed forms are ordinary words in a supported pack, and every one of
	// them carried a *safe* fix, so a bulk fix rewrote correct lyrics outright.
	// `ei` is the Norwegian article, `Ei` a German egg, `cause` a French noun,
	// `ok`/`okey` are written as themselves nearly everywhere, and `naïve` is
	// the correct French spelling of the word this entry drops the diaeresis
	// from.
	it('holds forms that are ordinary words only in the languages where they collide', () => {
		expect(replacements('Æ e ei jente', 'no')).toEqual([]);
		expect(replacements('Das Ei ist gut', 'de')).toEqual([]);
		expect(replacements('Det går ok, cause det må', 'no')).toEqual([]);
		expect(replacements('Elle est naïve', 'fr')).toEqual([]);

		expect(replacements('ei ey ok naïve, cause I', 'en')).toEqual([
			'ayy',
			'ayy',
			'okay',
			'naive',
			"'cause"
		]);
		// The gate is per match and language in the `ayy` family, because only some
		// forms are words in particular packs. A following comma distinguishes the
		// interjection `Ei,` from the otherwise protected Norwegian article.
		expect(replacements('ey eyy eii ayee ayyy Ei, ei jente', 'no')).toEqual([
			'ayy',
			'ayy',
			'ayy',
			'ayy',
			'ayy',
			'Ayy'
		]);
		expect(replacements('ay', 'es')).toEqual([]);
		expect(replacements('niaive', 'no')).toEqual([]);
	});

	it('reads an elided token as its own word rather than as shortened “because”', () => {
		expect(replacements('Non so cos’è')).toEqual([]);
		expect(replacements("Non so cos'è")).toEqual([]);
	});

	it('does not report reviewed spellings or nearby real words', () => {
		expect(
			replacements("ayy okay y'all bougie woah chopper naive cliché a.k.a. GOAT VIP ASAP HAM")
		).toEqual([]);
		expect(replacements('hey skirt outta boogie Dogg shortie till garden hoe')).toEqual([]);
	});

	// The fix is applied in bulk, so it must never reach the noun or the verb.
	it('shortens “because” and leaves the noun and the verb cause alone', () => {
		for (const text of [
			"You're the cause of it",
			"Don't cause a scene",
			'For a good cause we ride',
			'They cause it every time',
			'It might cause you pain',
			'Cause and effect',
			'Cause trouble everywhere'
		]) {
			expect(replacements(text, 'en'), text).toEqual([]);
		}
		for (const text of [
			'Up all night cause we never sleep',
			"I call you cause you're home",
			'I stay, cause you know',
			'Turn around (cause I know)'
		]) {
			expect(replacements(text, 'en'), text).toEqual(["'cause"]);
		}
	});

	it('leaves a described cause alone and asks where the word could be either', () => {
		for (const text of [
			"A righteous cause I'd die for",
			'Marching for a righteous cause we believe in',
			'This truly hopeless cause I carry',
			'My <i>sacred</i> cause I never left'
		]) {
			expect(replacements(text, 'en'), text).toEqual([]);
		}
		const safety = (text: string) =>
			lookupSpellingCandidates(text, { language: 'en' }).map(({ safe }) => safe);
		for (const text of [
			'Righteous cause I would die for',
			'We found a burning cause we could follow',
			'All the trouble they cause I forgive',
			'All the trouble you cause I forgive',
			'I miss my baby cause she knows'
		]) {
			expect(safety(text), text).toEqual([false]);
		}
		for (const text of [
			'Cause I know',
			'I wait for him cause I know',
			'Leave me here cause we never sleep',
			'I stay home, cause we never sleep',
			'Up all night cause we never sleep'
		]) {
			expect(safety(text), text).toEqual([true]);
		}
	});

	it('asks before it touches a cause that opens a phrase as the verb, or follows an adverb', () => {
		const safety = (text: string) =>
			lookupSpellingCandidates(text, { language: 'en' }).map(({ safe }) => safe);
		for (const text of [
			'Never meant to break you, cause you tears',
			'I would never leave you, cause you sorrow',
			'Cause you all this heartache',
			'Cause you a world of trouble',
			'Cause everybody pain',
			'Cause there to be light',
			'Give me cause I can believe in',
			'Is there cause I should worry',
			'All the pain they always cause I feel',
			'All the damage we forever cause he mends'
		]) {
			expect(safety(text), text).toEqual([false]);
		}
		for (const text of [
			'Cause you know me',
			'Cause you make me smile',
			"Cause everybody's gone",
			'Cause everybody knows',
			"Cause there ain't no light",
			"Cause baby I'm yours",
			'Cause it hurts'
		]) {
			expect(safety(text), text).toEqual([true]);
		}
	});

	it('leaves other languages their own words', () => {
		expect(replacements('Ey, ich bin hier', 'de')).toEqual([]);
		expect(replacements('Ei, ei, was für ein Tag', 'de')).toEqual([]);
		expect(replacements('Ey, dime', 'es')).toEqual([]);
		expect(replacements('Ey, imma på rutan', 'sv')).toEqual([]);
		expect(replacements('Ei, que clichê', 'pt')).toEqual([]);
		expect(replacements('On va choper le train', 'fr')).toEqual([]);
		// The English form is still caught where it can only be English.
		expect(replacements('Imma go', 'ko')).toEqual(["I'ma"]);
	});

	it('does not take a plural, a name or another word for a typo', () => {
		expect(replacements('choppers clichés native Trina Irma Kay whopper', 'en')).toEqual([]);
		expect(replacements('Aye aye, captain', 'en')).toEqual([]);
		expect(replacements('Lay-ee-ay-hee', 'en')).toEqual([]);
		expect(replacements('aye, turn it up', 'en')).toEqual(['ayy']);
	});
});
