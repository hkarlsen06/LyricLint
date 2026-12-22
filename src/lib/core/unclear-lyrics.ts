import type { LineAnchor, UnclearMark } from './types.js';

/** What Genius writes where nobody could make the words out. */
export const unclearMarker = '[?]';

/**
 * How far before the remembered moment playback starts, in seconds.
 *
 * The marker is written after the words went past: the line is heard, the audio
 * stops, and the line is typed up to the gap. Six seconds clears a sung line
 * and its run-in. A gap on a timed line needs none, because the line's own
 * time is where the line starts.
 */
export const unclearRunInSeconds = 6;

/** One `[?]` in the lyrics, with the line it stands on. */
export interface UnclearLyric {
	from: number;
	to: number;
	/** 1-based. */
	line: number;
	/** The whole line the marker is on, without the space around it. */
	text: string;
	/** Where the marker starts in `text`. */
	column: number;
	/** Where playing this gap starts, where the line's time or the marker's moment says. */
	start?: number;
}

// `[?](123)` is an annotation on a question mark, not a missing word.
const markers = /\[\?\](?!\(\d+\))/gu;

/** Every `[?]` in document order. */
export function findUnclearLyrics(text: string): UnclearLyric[] {
	const found: UnclearLyric[] = [];
	let line = 1;
	let lineFrom = 0;
	for (const match of text.matchAll(markers)) {
		const from = match.index;
		for (let next = text.indexOf('\n', lineFrom); next !== -1 && next < from;) {
			line += 1;
			lineFrom = next + 1;
			next = text.indexOf('\n', lineFrom);
		}
		const lineTo = text.indexOf('\n', from);
		const written = text.slice(lineFrom, lineTo === -1 ? undefined : lineTo);
		found.push({
			from,
			to: from + unclearMarker.length,
			line,
			text: written.trim(),
			column: from - lineFrom - (written.length - written.trimStart().length)
		});
	}
	return found;
}

/** Where to start playing a gap: its line's own time, else a run-in before the marker's moment. */
export function unclearStart(
	lineTime: number | undefined,
	heardAt: number | undefined
): number | undefined {
	if (lineTime !== undefined) return lineTime;
	return heardAt === undefined ? undefined : Math.max(0, heardAt - unclearRunInSeconds);
}

/** Every `[?]`, each with the place in the song its line time or its marker remembers. */
export function placeUnclearLyrics(
	text: string,
	marks: readonly UnclearMark[],
	anchors: readonly LineAnchor[]
): UnclearLyric[] {
	const heard = new Map(marks.map((mark) => [mark.from, mark.time]));
	const timed = new Map(anchors.map((anchor) => [anchor.line, anchor.time]));
	return findUnclearLyrics(text).map((lyric) => {
		const start = unclearStart(timed.get(lyric.line), heard.get(lyric.from));
		return start === undefined ? lyric : { ...lyric, start };
	});
}

/** The words with their styling tags off, for reading outside the lyrics. */
export function plainUnclearLine(text: string): string {
	return text.replace(/<\/?[ib]>/giu, '');
}

/** The gaps as a message to send to somebody who might hear them. */
export function formatUnclearLyrics(
	title: string,
	lyrics: readonly UnclearLyric[],
	formatTime: (seconds: number) => string
): string {
	const lines = lyrics.map((lyric) => {
		const time = lyric.start === undefined ? '' : ` (from ${formatTime(lyric.start)})`;
		return `Line ${lyric.line}${time}: ${plainUnclearLine(lyric.text)}`;
	});
	return [`Unclear lyrics in ${title}`, ...lines].join('\n');
}
