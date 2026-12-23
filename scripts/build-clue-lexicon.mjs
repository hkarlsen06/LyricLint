/**
 * Writes `src/lib/clues/lexicon.txt`: the common English words with how each is
 * said, for the clues card. Run it by hand (`node scripts/build-clue-lexicon.mjs`);
 * the output is committed, and nothing fetches it at build time.
 *
 * Pronunciations are the CMU Pronouncing Dictionary's and the word choice is
 * SCOWL's, both read from pinned npm packages. Both licences ask for their
 * notices with every copy, so `src/lib/clues/lexicon-notices.md` opens the file.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const packages = {
	pronunciations: {
		url: 'https://registry.npmjs.org/cmu-pronouncing-dictionary/-/cmu-pronouncing-dictionary-3.0.0.tgz',
		integrity:
			'sha512-6y5X4OxsYFnHERo6WSVPnLrk53G07MOQ8aUb2z555JgwynpbZsHR0a//WdN6DUcmE1j2auTF2TtL4PpoKze8QQ=='
	},
	words: {
		url: 'https://registry.npmjs.org/wordlist-english/-/wordlist-english-1.2.1.tgz',
		integrity:
			'sha512-vaiQQiu95UeON0WZFtiTrWfZmIiUd2rhrhMCBeEzwq3oTVzHCX8naGCqv/smSspE9kH2sN+E8lZyV0JZjqSzGw=='
	}
};

/** One character per ARPAbet sound. A stressed vowel is followed by 1 or 2. */
const sounds = {
	AA: 'a', AE: 'q', AH: 'u', AO: 'o', AW: 'W', AY: 'I', EH: 'e', ER: 'R', EY: 'A', IH: 'i',
	IY: 'E', OW: 'O', OY: 'Y', UH: 'U', UW: 'x', B: 'b', CH: 'c', D: 'd', DH: 'D', F: 'f', G: 'g',
	HH: 'h', JH: 'j', K: 'k', L: 'l', M: 'm', N: 'n', NG: 'N', P: 'p', R: 'r', S: 's', SH: 'S',
	T: 't', TH: 'T', V: 'v', W: 'w', Y: 'y', Z: 'z', ZH: 'Z'
}; // prettier-ignore

/** SCOWL's size classes, most common first. Each becomes one block of the file. */
const tiers = [10, 20, 35, 40];

/** What lyrics say and neither list has, or has only as a rare word. */
const sung = {
	"ain't": 'A1nt', "aren't": 'a1rnt', "'bout": 'bW1t', "can't": 'kq1nt', "'cause": 'ku1z',
	"c'mon": 'kuma1n', "couldn't": 'kU1dunt', "didn't": 'di1dunt', "doesn't": 'du1zunt',
	"don't": 'dO1nt', "'em": 'um', finna: 'fi1nu', "gon'": 'go1n', gonna: 'go1nu', gotcha: 'ga1cu',
	gotta: 'ga1tu', "hadn't": 'hq1dunt', "hasn't": 'hq1zunt', "haven't": 'hq1vunt', "he's": 'hE1z',
	hella: 'he1lu', "here's": 'hi1rz', homie: 'hO1mE', "I'd": 'I1d', "I'll": 'I1l', "I'm": 'I1m',
	"I'ma": 'I1mu', "isn't": 'i1zunt', "it's": 'i1ts', "I've": 'I1v', kinda: 'kI1ndu',
	"let's": 'le1ts', "lil'": 'li1l', nah: 'na1', ooh: 'x1', oughta: 'o1tu', outta: 'W1tu',
	"'round": 'rW1nd', "she's": 'SE1z', "shouldn't": 'SU1dunt', sorta: 'so1rtu', "that's": 'Dq1ts',
	"there's": 'De1rz', "they'd": 'DA1d', "they'll": 'DA1l', "they're": 'De1r', "'til": 'ti1l',
	tryna: 'trI1nu', wanna: 'wa1nu', "wasn't": 'wa1zunt', "we'd": 'wE1d', "we'll": 'wE1l',
	"we're": 'wi1r', "we've": 'wE1v', "weren't": 'wR1unt', "what's": 'wu1ts', "who's": 'hx1z',
	"won't": 'wO1nt', "wouldn't": 'wU1dunt', ya: 'yu1', "y'all": 'yo1l', yeah: 'yq1',
	"you'd": 'yx1d', "you'll": 'yx1l', "you're": 'yU1r', "you've": 'yx1v'
}; // prettier-ignore

const readList = (name) =>
	new Set(
		readFileSync(new URL(name, import.meta.url), 'utf8')
			.trim()
			.split('\n')
	);

/**
 * Slurs, insults for a group of people, and sexual violence, as SHA-256
 * prefixes: a card must not propose one, and this file need not spell them.
 */
const withheld = readList('./clue-lexicon-withheld.txt');

/**
 * Swearing, sex and the clinic. Lyrics are full of the first two, so the words
 * are here, in the last block. The card offers one only for a sound somebody
 * typed, never for a rhyme alone.
 */
const frank = readList('./clue-lexicon-frank.txt');

/** What SCOWL counts as a word and no singer does: plurals of letters, and scraps. */
const scraps = new Set(['en', 'er', 'es', 'fer', 'ifs', 'ins', 'ohs', 're', 'sic']);

const work = mkdtempSync(join(tmpdir(), 'clue-lexicon-'));
try {
	const roots = {};
	for (const [name, { url, integrity }] of Object.entries(packages)) {
		const archive = Buffer.from(await (await fetch(url)).arrayBuffer());
		const actual = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
		if (actual !== integrity) throw new Error(`${url} is not the pinned package.`);
		const directory = join(work, name);
		mkdirSync(directory);
		writeFileSync(join(work, `${name}.tgz`), archive);
		execFileSync('tar', ['xzf', join(work, `${name}.tgz`), '-C', directory]);
		roots[name] = join(directory, 'package');
	}
	const { dictionary } = await import(pathToFileURL(join(roots.pronunciations, 'index.js')).href);

	const encode = (arpabet) =>
		arpabet
			.split(' ')
			.map((sound) => {
				const stress = /[12]$/u.exec(sound)?.[0] ?? '';
				const code = sounds[sound.replace(/\d$/u, '')];
				if (!code) throw new Error(`Unknown sound ${sound}`);
				return code + stress;
			})
			.join('');

	const taken = new Set(Object.keys(sung));
	const frankBlock = [];
	const blocks = tiers.map((tier) => {
		const words = ['english', 'american'].flatMap((list) =>
			JSON.parse(readFileSync(join(roots.words, `${list}-words-${tier}.json`), 'utf8'))
		);
		return [...new Set(words)]
			.filter((word) => {
				if (taken.has(word) || !dictionary[word] || scraps.has(word)) return false;
				if (word.length === 1 && !'ai'.includes(word)) return false;
				if (!/[aeiouy]/u.test(word)) return false;
				if (withheld.has(createHash('sha256').update(word).digest('hex').slice(0, 12)))
					return false;
				taken.add(word);
				if (!frank.has(word)) return true;
				frankBlock.push(`${word} ${encode(dictionary[word])}`);
				return false;
			})
			.sort()
			.map((word) => `${word === 'i' ? 'I' : word} ${encode(dictionary[word])}`);
	});
	blocks[0].unshift(...Object.entries(sung).map(([word, said]) => `${word} ${said}`));

	blocks.push(frankBlock.sort());

	const notices = readFileSync(
		new URL('../src/lib/clues/lexicon-notices.md', import.meta.url),
		'utf8'
	);
	const header = notices
		.trimEnd()
		.replace(/^(?=.)/gmu, '# ')
		.replace(/^$/gmu, '#');
	const text = [header, ...blocks.map((block) => block.join('\n'))].join('\n\n');
	writeFileSync(new URL('../src/lib/clues/lexicon.txt', import.meta.url), `${text}\n`);
	console.log(blocks.map((block) => block.length).join(' + '), 'words,', text.length, 'bytes');
} finally {
	rmSync(work, { recursive: true, force: true });
}
