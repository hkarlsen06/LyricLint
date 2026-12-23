import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { findUnclearLyrics } from '#lib/core/unclear-lyrics.js';
import { missingSyllables, readGap, solveGap } from './gap-clues.js';
import { heardFit, parseLexicon, rhymeStrength, syllableCount } from './sounds.js';

const lexicon = parseLexicon(readFileSync(new URL('./lexicon.txt', import.meta.url), 'utf8'));

function read(text: string, index = 0) {
	return readGap(text, findUnclearLyrics(text)[index]!, 'genius', lexicon)!;
}
const rhymeWords = (text: string, index = 0) =>
	read(text, index).partners.map((partner) => partner.end.text);
const words = (question: Parameters<typeof solveGap>[1]) =>
	solveGap(lexicon, question).map((answer) => answer.word);

describe('how words are said', () => {
	test.each([
		['street', 'feet', 3],
		['fire', 'desire', 3],
		['cot', 'caught', 3],
		['time', 'mine', 2],
		['night', 'ride', 2],
		['light', 'nights', 2],
		['window', 'tomorrow', 1],
		['sorrow', 'tomorrow', 3],
		['store', 'far', 0],
		['street', 'moon', 0]
	])('%s and %s rhyme at strength %i', (left, right, strength) => {
		expect(rhymeStrength(lexicon.say(left), lexicon.say(right))).toBe(strength);
	});

	test('words no list holds are still said', () => {
		expect(rhymeStrength(lexicon.say("runnin'"), lexicon.say('gunning'))).toBe(2);
		expect(rhymeStrength(lexicon.say('moonstreet'), lexicon.say('feet'))).toBe(3);
		expect(syllableCount(lexicon.say('zorbalina'))).toBe(4);
	});

	test('caught sounds keep their order and forgive a blur', () => {
		const street = lexicon.words.find((entry) => entry.word === 'street')!;
		expect(heardFit(street, 'str')).toBeGreaterThan(heardFit(street, 'tr'));
		expect(heardFit(street, 'sd')).toBeGreaterThan(0);
		expect(heardFit(street, 'ts')).toBe(0);
		expect(heardFit(street, 'm')).toBe(0);
	});
});

describe('what the song says about a gap', () => {
	test('couplets point at the line above', () => {
		expect(
			rhymeWords(
				[
					'[Verse 1]',
					'Paper boats along the bay',
					'Took the quiet out today',
					'Lanterns swinging on the wire',
					'Every window lit with [?]'
				].join('\n')
			)[0]
		).toBe('wire');
	});

	test('alternating lines point two up, learned from the other verse', () => {
		const song = [
			'[Verse 1]',
			'I left my shadow by the door',
			'The radio was playing low',
			'You never call me anymore',
			'I watched the empty platform glow',
			'',
			'[Verse 2]',
			'The kettle sang above the street',
			'A postcard faded on the wall',
			'I heard the rain with both my [?]',
			'And waited for the night to fall'
		].join('\n');
		expect(rhymeWords(song)[0]).toBe('street');
		const reading = read(song);
		expect(missingSyllables(reading, reading.partners[0])).toBe(1);
	});

	test('a song whose neighbouring lines never rhyme assumes no rhyme', () => {
		const verse = ['Hold the paper moon', 'Every light went out', 'Kettle by the door', 'Rain'];
		const reading = read([...verse, '', 'Down along the coast', 'Took the final [?]'].join('\n'));
		expect(reading.partners[0]).toMatchObject({ line: 6, likely: false });
		expect(read('Down along the coast\nTook the final [?]').partners[0]!.likely).toBe(true);
	});

	test('an ad-lib neither rhymes nor counts', () => {
		const reading = read(
			['Down the hill we go (Oh, oh)', 'Counting all the [?] (Yeah)'].join('\n')
		);
		expect(reading.partners[0]!.end.text).toBe('go');
		expect(missingSyllables(reading, reading.partners[0])).toBe(1);
	});

	test('words after the gap leave no rhyme to follow', () => {
		expect(rhymeWords('Red balloon\nCounting every [?] at noon')).toEqual([]);
	});

	test('the same line elsewhere gives its words', () => {
		const reading = read(
			['[Chorus]', 'Hold the paper moon for me', '', '[Outro]', 'Hold the [?] for me'].join('\n')
		);
		expect(reading.echo).toEqual({ line: 2, words: 'paper moon' });
	});

	test('the gap is read in the line it stands on, tags and all', () => {
		const reading = read('Slow down\n<i>Leave the [town](12) a [?]</i>');
		expect(reading.before.map((entry) => entry.text)).toEqual(['Leave', 'the', 'town', 'a']);
		expect(reading.line).toBe(2);
	});
});

describe('words that fit', () => {
	test('rhyme and length bring the common words first', () => {
		expect(words({ rhyme: 'street', syllables: 1, heard: '' }).slice(0, 8)).toEqual(
			expect.arrayContaining(['eat', 'feet', 'heat', 'meet'])
		);
		expect(words({ rhyme: 'street', syllables: 2, heard: '' })).toContain('repeat');
		expect(words({ rhyme: 'street', heard: '' })).not.toContain('street');
	});

	test('a caught sound narrows the list to the word', () => {
		expect(words({ rhyme: 'street', syllables: 1, heard: 'f' })[0]).toBe('feet');
	});

	test('what stands before the gap rules words out', () => {
		expect(words({ rhyme: 'street', heard: '', previous: 'an' })).not.toContain('feet');
		expect(words({ rhyme: 'street', heard: '', previous: 'a' })).not.toContain('eat');
	});

	test('no clue gives no words', () => {
		expect(words({ heard: '' })).toEqual([]);
		expect(words({ heard: 'thunder' })[0]).toBe('thunder');
	});

	test('a frank word waits for its sound to be typed', () => {
		expect(words({ rhyme: 'duck', heard: '' })).not.toContain('fuck');
		expect(words({ rhyme: 'duck', heard: 'f' })).toContain('fuck');
	});

	test('the file opens with the notices its sources ask for', () => {
		const [head] = readFileSync(new URL('./lexicon.txt', import.meta.url), 'utf8').split('\n\n');
		const notices = readFileSync(new URL('./lexicon-notices.md', import.meta.url), 'utf8');
		expect(head!.replace(/^# ?/gmu, '')).toBe(notices.trimEnd());
		expect(lexicon.words[0]!.word).not.toContain('#');
	});

	test('no withheld word is in the file', () => {
		const withheld = new Set(
			readFileSync('scripts/clue-lexicon-withheld.txt', 'utf8').trim().split('\n')
		);
		const digest = (word: string) =>
			createHash('sha256').update(word.toLowerCase()).digest('hex').slice(0, 12);
		expect(lexicon.words.filter((entry) => withheld.has(digest(entry.word)))).toEqual([]);
	});
});
