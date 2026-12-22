// Rules: docs/subsystems/line-anchors.md, "Timed import".
import { isSectionHeaderLine } from './parser.js';
import type { LineAnchor } from './types.js';

/** What a file held beyond words and line times, counted so it can be said. */
export interface LrcReport {
	/** Lyric lines that came with a time, out of all the lyric lines. */
	timed: number;
	lyricLines: number;
	/** Lines written out again because one line carried several times. */
	repeats: number;
	/** The file's own correction in milliseconds, already taken into the times. */
	offset: number;
	/** The file did not list its lines in the order they are sung. */
	reordered: boolean;
	wordTimes: boolean;
	singerLabels: boolean;
	blankTimes: number;
	headerTimes: number;
	/** What the file's own tags named, in the reader's words. */
	details: string[];
	/** Lines that open with something like a time that is not one. */
	unread: number;
}

export interface LrcReading {
	text: string;
	anchors: LineAnchor[];
	title?: string;
	report: LrcReport;
}

const tagNames = 'ti|ar|al|au|lr|by|re|ve|tool|length|offset|la|id|hash|sign|qq|total|encoding|#';
const tagLine = new RegExp(String.raw`^\[(${tagNames})\s*:(.*)\]$`, 'iu');
const tagBreak = new RegExp(String.raw`(?<=\])\s*(?=\[(?:${tagNames})\s*:)`, 'iu');
const tagLabels = new Map([
	['ar', 'artist'],
	['al', 'album'],
	['au', 'songwriter'],
	['lr', 'songwriter'],
	['la', 'language']
]);

/**
 * `mm:ss`, with tenths, hundredths or thousandths after a point, a comma or the
 * older colon. Three parts and a point is a clock with hours; three parts
 * joined by colons are minutes, seconds and hundredths.
 */
function stampSeconds(value: string): number | undefined {
	const clock = /^(\d{1,2}):([0-5]?\d):([0-5]?\d)[.,](\d{1,3})$/u.exec(value.trim());
	if (clock)
		return (
			Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) + Number(`0.${clock[4]}`)
		);
	const short = /^(\d{1,3}):([0-5]?\d)(?:[.:,](\d{1,3}))?$/u.exec(value.trim());
	if (!short) return undefined;
	return Number(short[1]) * 60 + Number(short[2]) + Number(`0.${short[3] ?? '0'}`);
}

function takeStamps(line: string) {
	const times: number[] = [];
	let rest = line;
	for (;;) {
		const tag = /^\s*\[([^[\]]*)\]/u.exec(rest);
		const time = tag ? stampSeconds(tag[1]!) : undefined;
		if (!tag || time === undefined) return { times, rest: rest.trim() };
		times.push(time);
		rest = rest.slice(tag[0].length);
	}
}

/** Take the times inside a line out of it, keeping the first when it opens the line. */
function takeWordTimes(line: string) {
	let first: number | undefined;
	let found = false;
	const text = line.replace(/[<[]\s*(\d{1,3}:[\d:.,]{1,9})\s*[>\]]/gu, (whole, value, at) => {
		const time = stampSeconds(String(value));
		if (time === undefined) return whole;
		if (!found && at === 0) first = time;
		found = true;
		return '';
	});
	return {
		text: found ? text.replace(/\s+/gu, ' ').trim() : text,
		found,
		first
	};
}

interface Row {
	text: string;
	time?: number;
}
interface Entry {
	times: number[];
	text: string;
	before: Row[];
	after: Row[];
}

/** The longest correction a file can ask for, in milliseconds: more is not one. */
const longestOffset = 3_600_000;
/** What a 'scribe holds. A small file can repeat its way past any amount of memory. */
const longestText = 1_000_000;

/** One row per line break, whatever wrote the file. `\r\r\n` is one break too. */
function physicalLines(source: string): string[] {
	return (
		source
			.replace(/^\uFEFF/u, '')
			.replaceAll('\0', '')
			.replace(/(?<!\r)\r+\n|\r|\u2028|\u2029/gu, '\n')
			// The file's own last line break is not a blank line under its last line.
			.trimEnd()
			.split('\n')
			.map((line) => line.trim())
	);
}

/**
 * Whether pasted text is an LRC file rather than lyrics that mention a time.
 * A quarter of its lines have to open with one, so a note such as `[1:23]`
 * among a song's lines stays the note it is. Whole seconds are how a person
 * writes a time down, so without a fraction anywhere it takes two such lines
 * and more than half of them: a short passage around one note is still lyrics.
 */
export function looksLikeLrc(source: string): boolean {
	if (!/\[\s*\d{1,3}:\d/u.test(source)) return false;
	let timed = 0;
	let lyric = 0;
	let precise = false;
	for (const line of physicalLines(source)) {
		if (!line || tagLine.test(line)) continue;
		const { times, rest } = takeStamps(line);
		if (!rest) continue;
		lyric += 1;
		if (times.length === 0) continue;
		timed += 1;
		precise ||= /^\s*\[[^\]]*\d[.,]\d|^\s*\[\s*\d+:\d+:\d/u.test(line);
	}
	return precise ? timed * 4 >= lyric : timed > 1 && timed * 2 > lyric;
}

/**
 * Blank rows part stanzas, so a run of them is one break. A file that writes
 * one after nearly every line is clearing the screen or double spacing, and
 * there only a longer run means a stanza.
 */
function settleBlanks(rows: readonly Row[]): Row[] {
	const words = rows.filter((row) => row.text).length;
	const followed = rows.filter((row, index) => row.text && rows[index + 1]?.text === '').length;
	const needed = words >= 4 && followed > words * 0.6 ? 2 : 1;
	const settled: Row[] = [];
	let blanks = 0;
	for (const row of rows) {
		if (!row.text) {
			blanks += 1;
			continue;
		}
		if (blanks >= needed && settled.length > 0) settled.push({ text: '' });
		blanks = 0;
		settled.push(row);
	}
	return settled;
}

/**
 * Read an LRC file as lyrics and line times.
 *
 * Every word the file sings is kept. A line with several times is written out
 * at each of them, in time order, because a 'scribe holds one time per line.
 * Untimed lines keep their place: a section header stays above the timed line
 * after it, anything else stays below the timed line before it.
 *
 * Throws the sentence to show when the lines written out are more than a
 * 'scribe holds.
 */
export function readLrc(source: string): LrcReading {
	const entries: Entry[] = [];
	const details = new Set<string>();
	const report: LrcReport = {
		timed: 0,
		lyricLines: 0,
		repeats: 0,
		offset: 0,
		reordered: false,
		wordTimes: false,
		singerLabels: false,
		blankTimes: 0,
		headerTimes: 0,
		details: [],
		unread: 0
	};
	let title: string | undefined;
	let waiting: Row[] = [];

	function readTags(line: string): boolean {
		const tags = line.split(tagBreak).map((part) => tagLine.exec(part.trim()));
		if (tags.some((tag) => !tag)) return false;
		for (const tag of tags) {
			const name = tag![1]!.toLowerCase();
			const value = tag![2]!.trim();
			if (!value) continue;
			if (name === 'ti') title = value;
			else if (
				name === 'offset' &&
				/^[+-]?\d+(?:\.\d+)?$/u.test(value) &&
				Math.abs(Number(value)) <= longestOffset
			)
				report.offset = Number(value);
			else details.add(tagLabels.get(name) ?? 'other file details');
		}
		return true;
	}

	for (const line of physicalLines(source)) {
		if (line && readTags(line)) continue;
		const stamps = takeStamps(line);
		// Background vocals are wrapped as a tag by some players' exports.
		const inner = /^\[bg:(.*)\]$/iu.exec(stamps.rest)?.[1]?.trim() ?? stamps.rest;
		const words = takeWordTimes(inner);
		if (words.found) report.wordTimes = true;
		const times =
			stamps.times.length > 0 ? stamps.times : words.first === undefined ? [] : [words.first];
		let text = words.text;
		if (times.length > 0 && /^v\d+:/iu.test(text)) {
			text = text.replace(/^v\d+:\s*/iu, '');
			report.singerLabels = true;
		}
		if (/^\[\s*[-+]?\d+\s*:[^\]]*\]/u.test(text)) report.unread += 1;
		if (times.length > 0) {
			entries.push({ times, text, before: waiting, after: [] });
			waiting = [];
			continue;
		}
		const previous = entries.at(-1);
		if (!previous || waiting.length > 0 || isSectionHeaderLine(text)) waiting.push({ text });
		else previous.after.push({ text });
	}

	const written = entries.reduce(
		(sum, { times, text }) => sum + times.length * (text.length + 1),
		0
	);
	if (written > longestText) throw new Error('This lyrics file is too large to import.');

	const seconds = (time: number) => Math.max(0, Math.round(time * 1000 - report.offset) / 1000);
	const sung = entries.flatMap((entry) => {
		const [first, ...again] = entry.times.toSorted((a, b) => a - b);
		if (entry.text) report.repeats += again.length;
		return [
			{ at: first!, rows: [...entry.before, { text: entry.text, time: first! }, ...entry.after] },
			...again.map((time) => ({ at: time, rows: [{ text: entry.text, time }] }))
		];
	});
	report.reordered =
		report.repeats === 0 &&
		sung.some((block, index) => index > 0 && block.at < sung[index - 1]!.at);
	const rows: Row[] = [
		...sung.toSorted((a, b) => a.at - b.at).flatMap((block) => block.rows),
		...waiting
	];
	report.blankTimes = rows.filter((row) => !row.text && row.time !== undefined).length;

	const settled = settleBlanks(rows);
	const anchors: LineAnchor[] = [];
	for (const [index, row] of settled.entries()) {
		if (!row.text) continue;
		if (isSectionHeaderLine(row.text)) {
			if (row.time !== undefined) report.headerTimes += 1;
			continue;
		}
		report.lyricLines += 1;
		if (row.time === undefined) continue;
		report.timed += 1;
		anchors.push({ line: index + 1, time: seconds(row.time) });
	}
	report.details = [...details];
	return {
		text: settled.map((row) => row.text).join('\n'),
		anchors,
		...(title !== undefined && { title }),
		report
	};
}

function count(number: number, one: string, many = `${one}s`): string {
	return `${number} ${number === 1 ? one : many}`;
}

/**
 * Say what an LRC file became: first what was kept, then what was not. Every
 * route in says it in these words. Without a song the workbench draws no times,
 * so `audio: false` adds where they went.
 */
export function describeLrc(
	{ report, title }: LrcReading,
	options: { titleUsed: boolean; encoding?: string; audio?: boolean }
): string[] {
	const kept: string[] = [];
	if (report.timed === 0) kept.push('No line times were found, so only the lyrics are kept.');
	else if (report.timed === report.lyricLines) {
		const lines = ['The line keeps its time.', 'Both lines keep their times.'];
		kept.push(lines[report.timed - 1] ?? `All ${report.timed} lines keep their times.`);
	} else
		kept.push(
			`${report.timed} of ${report.lyricLines} lines ${report.timed === 1 ? 'has' : 'have'} a time.`
		);
	if (report.repeats > 0)
		kept.push(
			`${count(report.repeats, 'repeated line')} ${report.repeats === 1 ? 'is' : 'are'} written out in full.`
		);
	if (report.reordered) kept.push('Lines are now in time order.');
	if (report.offset !== 0 && report.timed > 0)
		kept.push(
			`Times are ${Math.abs(report.offset) / 1000} s ${report.offset > 0 ? 'earlier' : 'later'}, from the file's own offset.`
		);
	if (options.audio === false && report.timed > 0)
		kept.push('Add the song to see the times beside the lines.');

	const left: string[] = [];
	if (report.wordTimes) left.push('word-by-word times');
	if (report.blankTimes > 0) left.push(`times on ${count(report.blankTimes, 'blank line')}`);
	if (report.headerTimes > 0) left.push(`times on ${count(report.headerTimes, 'section header')}`);
	if (report.singerLabels) left.push('singer labels');
	if (title !== undefined && !options.titleUsed) left.push('title');
	left.push(
		...report.details.toSorted(
			(a, b) => Number(a.startsWith('other')) - Number(b.startsWith('other'))
		)
	);

	const said = [kept.join(' ')];
	if (left.length > 0) said.push(`Left out: ${left.join(', ')}.`);
	if (report.unread > 0)
		said.push(
			`${count(report.unread, 'line')} ${report.unread === 1 ? 'opens' : 'open'} with a time that could not be read and ${report.unread === 1 ? 'is' : 'are'} kept as written.`
		);
	if (options.encoding)
		said.push(
			`The letters were read as ${options.encoding}. If they look wrong, save the file as UTF-8 and open it again.`
		);
	return said;
}
