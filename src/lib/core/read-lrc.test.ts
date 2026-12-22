import { describe, expect, test } from 'vitest';
import { describeLrc, looksLikeLrc, readLrc } from './read-lrc.js';
import { formatTimedLyrics } from './timed-lyrics.js';

const file = (...lines: string[]) => lines.join('\n');
const timed = (source: string) => {
	const { text, anchors } = readLrc(source);
	const lines = text.split('\n');
	return anchors.map(({ line, time }) => [time, lines[line - 1]]);
};

describe('readLrc', () => {
	test('keeps the words and times of a plain file, and exports it back unchanged', () => {
		const source = file('[00:12.34]Paper lanterns', '[01:05.50]Over the harbour', '');
		const read = readLrc(source);
		expect(read.text).toBe('Paper lanterns\nOver the harbour');
		expect(read.anchors).toEqual([
			{ line: 1, time: 12.34 },
			{ line: 2, time: 65.5 }
		]);
		expect(formatTimedLyrics(read.text, read.anchors, 'lrc')).toBe(source);
		expect(describeLrc(read, { titleUsed: true })).toEqual(['Both lines keep their times.']);
	});

	test.each([
		['[00:05]', 5],
		['[0:05.5]', 5.5],
		['[00:05.250]', 5.25],
		['[00:05:25]', 5.25],
		['[00:05,25]', 5.25],
		['[ 00:05.25 ] ', 5.25],
		['[75:00.00]', 4500],
		['[01:02:03.50]', 3723.5]
	])('reads the time %s', (stamp, seconds) => {
		expect(timed(`${stamp}Salt wind`)).toEqual([[seconds, 'Salt wind']]);
	});

	test('writes a line with several times out at each one, in time order', () => {
		const read = readLrc(
			file(
				'[00:10.00][01:10.00][02:10.00]Hold the light',
				'[00:20.00]First verse',
				'[01:20.00]Second verse'
			)
		);
		expect(read.text.split('\n')).toEqual([
			'Hold the light',
			'First verse',
			'Hold the light',
			'Second verse',
			'Hold the light'
		]);
		expect(read.anchors.map(({ time }) => time)).toEqual([10, 20, 70, 80, 130]);
		expect(describeLrc(read, { titleUsed: true })[0]).toBe(
			'All 5 lines keep their times. 2 repeated lines are written out in full.'
		);
	});

	test('takes a positive offset as earlier and a negative one as later, never before the start', () => {
		expect(timed('[offset:+500]\n[00:10.00]One\n[00:00.20]Zero')).toEqual([
			[0, 'Zero'],
			[9.5, 'One']
		]);
		const late = readLrc('[00:10.00]One\n[offset:-250]');
		expect(late.anchors).toEqual([{ line: 1, time: 10.25 }]);
		expect(describeLrc(late, { titleUsed: true })[0]).toContain('Times are 0.25 s later');
	});

	test('uses the title and names the other tags it leaves out', () => {
		const read = readLrc(
			file(
				'[ti:Harbour [Live]]',
				'[ar:Mira Sol][al:Tides]',
				'[by:someone]',
				'[length:03:20]',
				'[00:01.00]One'
			)
		);
		expect(read.title).toBe('Harbour [Live]');
		expect(read.text).toBe('One');
		expect(describeLrc(read, { titleUsed: true })[1]).toBe(
			'Left out: artist, album, other file details.'
		);
		expect(describeLrc(read, { titleUsed: false })[1]).toContain('title');
	});

	test('takes word times out without joining or splitting words', () => {
		const read = readLrc(
			file(
				'[00:12.00] <00:12.00> Paper <00:12.50> lan<00:12.80>terns',
				'<00:15.00>Over <00:15.40>water',
				'[00:18.00]Slow [00:18.50]rain[00:19.00]',
				'[bg:<00:20.00>(slow <00:20.30>rain)]',
				'[00:21.00]v2: Answer me'
			)
		);
		expect(read.text.split('\n')).toEqual([
			'Paper lanterns',
			'Over water',
			'Slow rain',
			'(slow rain)',
			'Answer me'
		]);
		expect(read.anchors.map(({ time }) => time)).toEqual([12, 15, 18, 20, 21]);
		expect(describeLrc(read, { titleUsed: true })[1]).toBe(
			'Left out: word-by-word times, singer labels.'
		);
	});

	test('turns blank timed lines into one stanza break and says their times are gone', () => {
		const read = readLrc(
			file(
				'[00:01.00]One',
				'[00:02.00]Two',
				'[00:03.00]',
				'[00:04.00] ',
				'[00:05.00]Three',
				'[00:09.00]'
			)
		);
		expect(read.text).toBe('One\nTwo\n\nThree');
		expect(read.anchors.at(-1)).toEqual({ line: 4, time: 5 });
		expect(describeLrc(read, { titleUsed: true })[1]).toBe('Left out: times on 3 blank lines.');
	});

	test('does not double space a file that clears the screen after every line', () => {
		const read = readLrc(
			file(
				...['One', 'Two', 'Three', 'Four'].flatMap((line, index) => [
					`[00:0${index * 2}.00]${line}`,
					`[00:0${index * 2 + 1}.00]`,
					...(index === 1 ? [''] : [])
				])
			)
		);
		expect(read.text).toBe('One\nTwo\n\nThree\nFour');
	});

	test('keeps untimed lines and headers in their place in a half timed file', () => {
		const source = file(
			'[Verse 1]',
			'[00:01.00]One',
			'Two',
			'',
			'[00:08.00][Chorus]',
			'Three',
			'[00:09.00]Four',
			'Five'
		);
		const read = readLrc(source);
		expect(read.text).toBe('[Verse 1]\nOne\nTwo\n\n[Chorus]\nThree\nFour\nFive');
		expect(read.anchors).toEqual([
			{ line: 2, time: 1 },
			{ line: 7, time: 9 }
		]);
		expect(describeLrc(read, { titleUsed: true })).toEqual([
			'2 of 5 lines have a time.',
			'Left out: times on 1 section header.'
		]);
	});

	test('sorts lines the file lists out of order and keeps both lines that share a time', () => {
		const read = readLrc(file('[00:05.00]Two', '[00:01.00]One', '[00:05.00]To'));
		expect(read.text).toBe('One\nTwo\nTo');
		expect(describeLrc(read, { titleUsed: true })[0]).toContain('Lines are now in time order.');
	});

	test('reads every line ending and drops a byte order mark', () => {
		for (const ending of ['\r\n', '\r', '\r\r\n', '\n'])
			expect(readLrc(`\uFEFF[00:01.00]One${ending}[00:02.00]Two${ending}`).text).toBe('One\nTwo');
	});

	test('keeps a line whose time is broken as written and says so', () => {
		const read = readLrc('[00:01.00]One\n[00:72.00]Two');
		expect(read.text).toBe('One\n[00:72.00]Two');
		expect(describeLrc(read, { titleUsed: true }).at(-1)).toBe(
			'1 line opens with a time that could not be read and is kept as written.'
		);
	});

	test('adds no blank line under the last one when a repeat is sung after it', () => {
		expect(readLrc('[00:01.00][00:09.00]One\n[00:05.00]Two\n').text).toBe('One\nTwo\nOne');
	});

	test('says where the times are while no song is attached', () => {
		const read = readLrc('[00:01.00]One');
		expect(describeLrc(read, { titleUsed: true, audio: false })[0]).toMatch(/Add the song/u);
		expect(describeLrc(readLrc('One'), { titleUsed: true, audio: false })[0]).not.toMatch(
			/Add the song/u
		);
	});

	test('says when a file has no times, and reads an empty one as nothing', () => {
		expect(describeLrc(readLrc('One\nTwo'), { titleUsed: true })[0]).toMatch(/^No line times/u);
		expect(readLrc('[ti:Only tags]\n\n').text).toBe('');
	});

	test('times an unclear line like any other', () => {
		expect(timed('[00:01.00][?]')).toEqual([[1, '[?]']]);
	});

	test('takes no offset that cannot be a correction to a song', () => {
		for (const offset of ['9'.repeat(26), `-${'9'.repeat(400)}`]) {
			const read = readLrc(`[offset:${offset}]\n[00:01.00]One`);
			expect(read.anchors).toEqual([{ line: 1, time: 1 }]);
			expect(read.report.offset).toBe(0);
			expect(describeLrc(read, { titleUsed: true }).join(' ')).toContain('other file details');
		}
	});

	test('refuses a file whose repeated lines would fill the memory', () => {
		const source = '[00:01.00]'.repeat(2_000) + 'la '.repeat(1_000);
		expect(() => readLrc(source)).toThrow('This lyrics file is too large to import.');
	});
});

describe('looksLikeLrc', () => {
	test('knows a file from lyrics that mention a time', () => {
		expect(looksLikeLrc('[ti:A]\n[00:01.00]One\nTwo')).toBe(true);
		expect(looksLikeLrc('[Verse 1]\nOne\nTwo\nThree\nFour\n[1:23] what is this\nFive')).toBe(false);
		expect(looksLikeLrc('[Verse 1: Mira]\nOne at 12:30')).toBe(false);
		expect(looksLikeLrc('[00:12.00]')).toBe(false);
	});

	// `[1:23]` is how a person writes a time down; a file writes `[01:23.00]`.
	test('leaves a note with a time in it, however short the passage around it', () => {
		expect(looksLikeLrc('[1:23] what is this')).toBe(false);
		expect(looksLikeLrc('[01:23] what is this')).toBe(false);
		expect(looksLikeLrc('[Verse 1]\nOne\n[1:23] what is this\nTwo')).toBe(false);
		expect(looksLikeLrc('[0:15] One\nTwo\nThree\n[0:45] Four\nFive\nSix')).toBe(false);
		expect(looksLikeLrc('[01:23.40]One')).toBe(true);
		expect(looksLikeLrc('[00:12]One\n[00:16]Two\nThree')).toBe(true);
	});
});
