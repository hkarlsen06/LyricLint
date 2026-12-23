// Rules: docs/subsystems/unclear-clues.md. Read it before changing this file, and update it with any behavior change.
import { scanAnnotations } from '#lib/core/annotations.js';
import { isLyricLine, type LineDocumentContext } from '#lib/core/parser.js';
import type { TextRange } from '#lib/core/types.js';
import {
	heardFit,
	rhymeStrength,
	syllableCount,
	type Lexicon,
	type RhymeStrength
} from './sounds.js';

/** A sung word where it stands in the lyrics. */
export interface SungWord extends TextRange {
	text: string;
	syllables: number;
}

/** A line whose last word the gap probably rhymes with. */
export interface RhymePartner {
	/** 1-based. */
	line: number;
	words: readonly SungWord[];
	/** The word the rhyme is on: the last of `words`. */
	end: SungWord;
	/** The line holds a gap of its own, so its length says nothing. */
	broken: boolean;
	/** The song's other lines do not speak against this pair, so it is worth assuming. */
	likely: boolean;
}

/** What the song says about one `[?]`. */
export interface GapReading {
	/** 1-based. */
	line: number;
	before: readonly SungWord[];
	after: readonly SungWord[];
	/** The most likely rhyme first. Empty when words follow the gap. */
	partners: readonly RhymePartner[];
	/** A line elsewhere that says the same thing around other words. */
	echo?: { line: number; words: string };
	/** The gap opens its line, so what fills it takes a capital. */
	opens: boolean;
}

export interface ClueAnswer {
	word: string;
	rhyme: RhymeStrength;
	syllables: number;
}

interface SongLine extends TextRange {
	number: number;
	words: SungWord[];
	gaps: TextRange[];
	/** Which stanza it is in, and which of that stanza's lines it is. */
	stanza: number;
	place: number;
}

const word = /['’]?[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’][\p{L}]+)*['’]?/gu;
const gapMark = /\[\?\](?!\(\d+\))/gu;
/** Rhymes reach this many lines, up or down. */
const reach = 4;

const blank = (text: string): string => ' '.repeat(text.length);

/**
 * The line's sung words with everything else blanked out in place, so offsets
 * hold. An ad-lib in parentheses is another voice: it neither carries the rhyme
 * nor counts towards the line's length, except when the gap itself is in it.
 */
function sungText(line: string, gap: number | undefined): string {
	const plain = line.replace(/<\/?[ib]>/giu, blank).replace(/\]\(\d+\)/gu, blank);
	return plain.replace(/\([^()]*\)/gu, (aside, at: number) =>
		gap !== undefined && gap > at && gap < at + aside.length ? aside : blank(aside)
	);
}

function readSong(
	text: string,
	gap: TextRange,
	profile: LineDocumentContext['profile'],
	lexicon: Lexicon
): SongLine[] {
	const lines: SongLine[] = [];
	const annotations = scanAnnotations(text);
	let from = 0;
	let stanza = 0;
	let place = 0;
	for (const [index, raw] of text.split('\n').entries()) {
		const to = from + raw.length;
		if (isLyricLine(raw, { profile, annotations, lineFrom: from })) {
			const holds = gap.from >= from && gap.to <= to;
			const sung = sungText(raw, holds ? gap.from - from : undefined);
			const at = (match: RegExpExecArray): TextRange => ({
				from: from + match.index,
				to: from + match.index + match[0].length
			});
			const words = [...sung.replace(gapMark, blank).matchAll(word)].map((match) => ({
				...at(match),
				text: match[0],
				syllables: syllableCount(lexicon.say(match[0]))
			}));
			const gaps = [...sung.matchAll(gapMark)].map(at);
			if (words.length > 0 || gaps.length > 0) {
				lines.push({ from, to, number: index + 1, words, gaps, stanza, place });
				place += 1;
			}
		} else if (place > 0) {
			stanza += 1;
			place = 0;
		}
		from = to + 1;
	}
	return lines;
}

/** The word a line rhymes on, unless a gap stands where it would be. */
function endWord(line: SongLine): SungWord | undefined {
	const last = line.words.at(-1);
	return last && !line.gaps.some((gap) => gap.from > last.from) ? last : undefined;
}

/**
 * Which lines the gap's line rhymes with, most likely first.
 *
 * The song answers this itself. Every other pair of lines the same distance
 * apart votes for or against that distance, and a pair at the same place in its
 * stanza votes loudest. A line that already has its rhyme is a poor guess,
 * unless the stanza keeps to one sound all the way down.
 */
function findPartners(song: SongLine[], target: SongLine, lexicon: Lexicon): RhymePartner[] {
	const said = new Map<SongLine, string>();
	for (const line of song) {
		const end = endWord(line);
		if (end) said.set(line, lexicon.say(end.text));
	}
	const rhymes = (one: SongLine, other: SongLine): number => {
		const [left, right] = [said.get(one), said.get(other)];
		if (left === undefined || right === undefined) return 0;
		return [0, 0, 0.7, 1][rhymeStrength(left, right)]!;
	};

	const stanza = song.filter((line) => line.stanza === target.stanza);
	const scored: { line: SongLine; score: number }[] = [];
	for (const line of stanza) {
		const distance = Math.abs(line.place - target.place);
		if (line === target || distance > reach || !said.has(line)) continue;
		const first = Math.min(line.place, target.place);

		let votes = 0;
		let weight = 0;
		for (const [index, one] of song.entries()) {
			const other = song[index + distance];
			if (!other || other.stanza !== one.stanza || one === target || other === target) continue;
			if (!said.has(one) || !said.has(other)) continue;
			const loud = one.place % 4 === first % 4 ? 1 : 0.25;
			votes += loud * (rhymes(one, other) || -0.6);
			weight += loud;
		}
		const taken = stanza.filter(
			(other) =>
				other !== line &&
				other !== target &&
				Math.abs(other.place - line.place) <= reach &&
				rhymes(line, other) > 0
		).length;
		scored.push({
			line,
			score:
				[0, 1, 0.9, 0.3, 0.2][distance]! +
				(line.place < target.place ? 0.1 : 0) +
				(1.5 * votes) / Math.max(weight, 2) +
				(taken === 0 ? 0 : taken === 1 ? -0.8 : 0.4)
		});
	}

	const partners: RhymePartner[] = [];
	for (const { line, score } of scored.sort((left, right) => right.score - left.score)) {
		const end = endWord(line)!;
		const same = (partner: RhymePartner) =>
			partner.end.text.toLocaleLowerCase() === end.text.toLocaleLowerCase();
		if (partners.some(same)) continue;
		partners.push({
			line: line.number,
			words: line.words,
			end,
			broken: line.gaps.length > 0,
			likely: score >= 0.5
		});
	}
	return partners.slice(0, 3);
}

/** A line that reads the same on both sides of the gap, with words where the gap is. */
function findEcho(
	song: SongLine[],
	target: SongLine,
	before: readonly SungWord[],
	after: readonly SungWord[]
): GapReading['echo'] {
	// Two shared words are a coincidence; three are the same line again.
	if (before.length + after.length < 3 || target.gaps.length > 1) return undefined;
	const spoken = (list: readonly SungWord[]) =>
		list.map((entry) => entry.text.toLocaleLowerCase().replaceAll('’', "'")).join(' ');
	for (const line of song) {
		if (line === target || line.gaps.length > 0) continue;
		const filling = line.words.length - before.length - after.length;
		if (filling < 1 || filling > 3) continue;
		if (spoken(line.words.slice(0, before.length)) !== spoken(before)) continue;
		if (spoken(line.words.slice(before.length + filling)) !== spoken(after)) continue;
		const words = line.words.slice(before.length, before.length + filling);
		return { line: line.number, words: words.map((entry) => entry.text).join(' ') };
	}
	return undefined;
}

/** Everything the lyrics themselves say about the `[?]` at `gap`. */
export function readGap(
	text: string,
	gap: TextRange,
	profile: LineDocumentContext['profile'],
	lexicon: Lexicon
): GapReading | undefined {
	const song = readSong(text, gap, profile, lexicon);
	const target = song.find((line) => line.from <= gap.from && gap.to <= line.to);
	if (!target) return undefined;
	const before = target.words.filter((entry) => entry.to <= gap.from);
	const after = target.words.filter((entry) => entry.from >= gap.to);
	const closes = after.length === 0 && !target.gaps.some((other) => other.from > gap.from);
	return {
		line: target.number,
		before,
		after,
		partners: closes ? findPartners(song, target, lexicon) : [],
		echo: findEcho(song, target, before, after),
		opens: before.length === 0 && !target.gaps.some((other) => other.from < gap.from)
	};
}

export function countSyllables(words: readonly SungWord[]): number {
	return words.reduce((total, entry) => total + entry.syllables, 0);
}

/**
 * How many syllables are missing, if the line runs as long as its partner.
 * Lines that rhyme are usually sung to the same tune. A line already as long as
 * its partner says nothing, and neither does one with a gap of its own.
 */
export function missingSyllables(
	reading: GapReading,
	partner: RhymePartner | undefined
): number | undefined {
	if (!partner || partner.broken) return undefined;
	const missing =
		countSyllables(partner.words) - countSyllables(reading.before) - countSyllables(reading.after);
	return missing > 0 ? missing : undefined;
}

export interface ClueQuestion {
	/** The word to rhyme with. */
	rhyme?: string;
	/** Exactly this many syllables, where 4 is four or more. */
	syllables?: number;
	/** The sounds somebody caught. */
	heard: string;
	/** The word before the gap, for what `a` and `an` give away. */
	previous?: string;
}

/** Every word that fits, best first. Nothing to go on is no answer, not every word. */
export function solveGap(lexicon: Lexicon, question: ClueQuestion): ClueAnswer[] {
	const heard = question.heard.trim();
	if (question.rhyme === undefined && heard === '') return [];
	const target = question.rhyme === undefined ? undefined : lexicon.say(question.rhyme);
	const previous = question.previous?.toLocaleLowerCase();
	const found: (ClueAnswer & { score: number })[] = [];
	const weak: typeof found = [];
	for (const entry of lexicon.words) {
		if (entry.frank && heard === '') continue;
		if (question.syllables !== undefined && Math.min(entry.syllables, 4) !== question.syllables)
			continue;
		if (entry.word.toLocaleLowerCase() === question.rhyme?.toLocaleLowerCase()) continue;
		const opensOnVowel = /^[aquoWIeRAiEOYUx]/u.test(entry.said);
		if ((previous === 'a' && opensOnVowel) || (previous === 'an' && !opensOnVowel)) continue;
		const rhyme = target === undefined ? 0 : rhymeStrength(target, entry.said);
		if (target !== undefined && rhyme === 0) continue;
		const fit = heardFit(entry, heard);
		if (fit === 0) continue;
		(target !== undefined && rhyme === 1 ? weak : found).push({
			word: entry.word,
			rhyme,
			syllables: entry.syllables,
			score: rhyme * 3 + fit * 1.5 - entry.rarity
		});
	}
	// `window` rhymes with almost nothing in full. Its last syllable is then
	// worth offering, and only then: every `-ing` would drown a real rhyme.
	const answers = found.length < 6 ? [...found, ...weak] : found;
	return answers
		.sort(
			(left, right) =>
				right.score - left.score ||
				left.word.length - right.word.length ||
				(left.word < right.word ? -1 : 1)
		)
		.map(({ word: answer, rhyme, syllables }) => ({ word: answer, rhyme, syllables }));
}
