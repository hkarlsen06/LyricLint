import { Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { replacementFor, scanFind } from './find-matches.js';

function found(text: string, search: string, includeInside = false) {
	const doc = Text.of(text.split('\n'));
	const scan = scanFind(doc, search, includeInside);
	return {
		words: scan.matches.map((match) => doc.sliceString(match.from, match.to)),
		at: scan.matches.map((match) => match.from),
		inside: scan.inside
	};
}

describe('scanFind', () => {
	it('finds a word and leaves out the same letters inside longer words', () => {
		const text = 'Carry me home\nThe morning comes too soon\nplaying something old for me';
		expect(found(text, 'me')).toEqual({ words: ['me', 'me'], at: [6, 67], inside: 3 });
	});

	it('includes the matches inside other words when asked, still counting them', () => {
		const text = 'Carry me home\nThe morning comes too soon';
		const scan = found(text, 'me', true);
		expect(scan.words).toHaveLength(3);
		expect(scan.inside).toBe(2);
	});

	it('matches either case for a lower-case search and one case for a search with a capital', () => {
		expect(found('Hold on\nhold on\nHOLD ON', 'hold').words).toEqual(['Hold', 'hold', 'HOLD']);
		expect(found('Hold on\nhold on\nHOLD ON', 'Hold').words).toEqual(['Hold']);
	});

	it('treats accented and non-Latin letters as letters', () => {
		// `é`, `ø` and `я` are neighbours that make the match part of a longer word.
		expect(found('café caf', 'caf')).toMatchObject({ at: [5], inside: 1 });
		expect(found('søt sø', 'sø')).toMatchObject({ at: [4], inside: 1 });
		expect(found('моя любовь, любовью', 'любовь')).toMatchObject({ at: [4], inside: 1 });
		expect(found('ψυχή μου, ψυχής', 'ψυχή')).toMatchObject({ at: [0], inside: 1 });
		expect(found('사랑 그리고 사랑을', '사랑')).toMatchObject({ at: [0], inside: 1 });
	});

	it('finds a word in a script that writes no spaces wherever it stands', () => {
		expect(found('愛してる、愛の歌', '愛')).toMatchObject({ at: [0, 5], inside: 0 });
		expect(found('รักเธอ รักนะ', 'รัก')).toMatchObject({ at: [0, 7], inside: 0 });
		// A Latin word set directly against kana is still a whole word.
		expect(found('Loveの歌', 'love')).toMatchObject({ at: [0], inside: 0 });
	});

	it('keeps a word joined by an apostrophe whole', () => {
		expect(found("don't go, Don", 'don')).toMatchObject({ at: [10], inside: 1 });
		expect(found("I can't, I can", 'can')).toMatchObject({ at: [11], inside: 1 });
		expect(found("don't t", 't')).toMatchObject({ at: [6], inside: 1 });
		expect(found('don’t go, don', 'don')).toMatchObject({ at: [10], inside: 1 });
		expect(found("aujourd'hui, hui", 'hui')).toMatchObject({ at: [13], inside: 1 });
		// A short first half is no clitic unless it is one a language elides.
		expect(found("yes ma'am, I am", 'am')).toMatchObject({ at: [13], inside: 1 });
		expect(found("yes ma'am, ma", 'ma')).toMatchObject({ at: [11], inside: 1 });
		expect(found("y'all, all", 'all')).toMatchObject({ at: [7], inside: 1 });
		expect(found("five o'clock, clock", 'clock')).toMatchObject({ at: [14], inside: 1 });
		expect(found("I'ma go, I", 'i')).toMatchObject({ at: [9], inside: 1 });
	});

	it('still finds a word beside a clitic, an elision or a quote mark', () => {
		expect(found("the girl's girl", 'girl')).toMatchObject({ at: [4, 11], inside: 0 });
		expect(found("you'll see you", 'you')).toMatchObject({ at: [0, 11], inside: 0 });
		expect(found("l'amour, mon amour", 'amour')).toMatchObject({ at: [2, 13], inside: 0 });
		expect(found("qu'il vient, il", 'il')).toMatchObject({ at: [3, 13], inside: 0 });
		expect(found("un'altra, altra", 'altra')).toMatchObject({ at: [3, 10], inside: 0 });
		expect(found("I'm here, I", 'i')).toMatchObject({ at: [0, 10], inside: 0 });
		expect(found("get 'em, em", 'em')).toMatchObject({ at: [5, 9], inside: 0 });
		// The `'n'` of a joined phrase stands between two words.
		expect(found("rock'n'roll, rock, roll", 'rock')).toMatchObject({ at: [0, 13], inside: 0 });
		expect(found("rock'n'roll, rock, roll", 'roll')).toMatchObject({ at: [7, 19], inside: 0 });
		expect(found("'cause runnin' 'hold on'", 'cause')).toMatchObject({ at: [1], inside: 0 });
		expect(found("'cause runnin' 'hold on'", 'runnin')).toMatchObject({ at: [7], inside: 0 });
		expect(found("'cause runnin' 'hold on'", 'hold on')).toMatchObject({ at: [16], inside: 0 });
	});

	it('tests only the edges of the search that are letters or digits', () => {
		// The search names its own edge, so nothing is left out.
		expect(found("don't won't", "'t")).toMatchObject({ at: [3, 9], inside: 0 });
		expect(found('me, come, some', 'me,')).toMatchObject({ at: [0], inside: 1 });
		expect(found('24 hours, 2 days', '2')).toMatchObject({ at: [10], inside: 1 });
	});

	it('matches whole phrases at both ends', () => {
		expect(found('uphold on, hold on, hold once', 'hold on')).toMatchObject({
			at: [11],
			inside: 2
		});
	});

	it('never cuts a character in two', () => {
		// A base letter under a combining accent, and half of a ligature.
		expect(found('cafe\u0301 e', 'e', true)).toMatchObject({ at: [6] });
		expect(found('ﬁre f', 'f', true)).toMatchObject({ at: [4] });
		// Composed and decomposed spellings of one letter find each other.
		expect(found('cafe\u0301', 'café').words).toEqual(['cafe\u0301']);
	});

	it('never cuts an emoji in two', () => {
		const thumb = '\u{1f44d}';
		const toned = `${thumb}\u{1f3fd}`;
		const man = '\u{1f468}';
		const family = `${man}\u200d\u{1f469}\u200d\u{1f467}`;
		const norway = '\u{1f1f3}\u{1f1f4}';
		const sweden = '\u{1f1f8}\u{1f1ea}';
		// A skin tone, a joined family and a flag are each one character.
		expect(found(`${toned} ${thumb}`, thumb)).toMatchObject({ at: [5], inside: 0 });
		expect(found(`${family} ${man}`, man)).toMatchObject({ at: [9], inside: 0 });
		expect(found(`${family} ${man}`, '\u{1f469}').words).toEqual([]);
		expect(found(`${norway}${sweden}`, '\u{1f1f4}\u{1f1f8}').words).toEqual([]);
		// The whole character is found, alone or in a run of them.
		expect(found(`${toned}${toned}`, toned)).toMatchObject({ at: [0, 4] });
		expect(found(`${thumb}${thumb} ${family}`, thumb)).toMatchObject({ at: [0, 2] });
		expect(found(`${family} ${man}`, family)).toMatchObject({ at: [0] });
		expect(found(`${norway}${sweden}`, sweden)).toMatchObject({ at: [4] });
	});

	it('finds nothing for an empty search', () => {
		expect(found('anything', '')).toEqual({ words: [], at: [], inside: 0 });
	});
});

describe('replacementFor', () => {
	/** The replacement for the first `found` in `line`, read with the rest of that line. */
	function within(line: string, found: string, search: string, replace: string): string {
		const at = line.indexOf(found);
		return replacementFor(found, search, replace, {
			before: line.slice(0, at),
			after: line.slice(at + found.length)
		});
	}

	it("carries a match's capitals to the replacement of a lower-case search", () => {
		expect(replacementFor('hold', 'hold', 'wait')).toBe('wait');
		expect(replacementFor('Hold', 'hold', 'wait')).toBe('Wait');
		expect(within('NOW HOLD ME', 'HOLD', 'hold', 'wait')).toBe('WAIT');
		expect(within('JUST HOLD ON TIGHT', 'HOLD ON', 'hold on', 'wait up')).toBe('WAIT UP');
		expect(within('HOLD ON, HOLD TIGHT', 'HOLD', 'hold', 'wait')).toBe('WAIT');
		expect(within('HEY <i>DJ</i> PLAY', 'DJ', 'dj', 'deejay')).toBe('DEEJAY');
	});

	it('shouts only where the rest of the line is shouted', () => {
		expect(within("It's gonna be OK", 'OK', 'ok', 'okay')).toBe('okay');
		expect(within('Hey Mr. DJ, play it', 'DJ', 'dj', 'deejay')).toBe('deejay');
		expect(within('I said STOP right now', 'STOP', 'stop', 'halt')).toBe('halt');
		// Its own repeats and the markup around it are not evidence of a shout.
		expect(replacementFor('OK', 'ok', 'okay', { before: 'OK, ', after: ', OK' })).toBe('okay');
		expect(within('and (<i>OK</i>)', 'OK', 'ok', 'okay')).toBe('okay');
	});

	it('gives a word spelled in capitals an initial capital where it begins its line', () => {
		expect(replacementFor('OK', 'ok', 'okay')).toBe('Okay');
		expect(within('OK, OK, OK', 'OK', 'ok', 'okay')).toBe('Okay');
		expect(within("DJ, won't you play it", 'DJ', 'dj', 'deejay')).toBe('Deejay');
		expect(within('(<i>OK</i>) alright', 'OK', 'ok', 'okay')).toBe('Okay');
	});

	it('carries a capital for each word of a match capitalised word by word', () => {
		expect(replacementFor('New York', 'new york', 'los angeles')).toBe('Los Angeles');
		expect(within('In New York tonight', 'New York', 'new york', 'los angeles')).toBe(
			'Los Angeles'
		);
		expect(replacementFor('Hold On', 'hold on', 'wait up')).toBe('Wait Up');
		expect(replacementFor("Don't Stop", "don't stop", "can't quit")).toBe("Can't Quit");
		// One capital at the head of a phrase is the start of a line, not a title.
		expect(replacementFor('Hold on', 'hold on', 'wait up')).toBe('Wait up');
		expect(replacementFor('Hold', 'hold', 'wait up')).toBe('Wait up');
	});

	it('gives a one-letter capital an initial capital, not a shout', () => {
		expect(replacementFor('I', 'i', 'you')).toBe('You');
		expect(replacementFor('A', 'a', 'the')).toBe('The');
	});

	it('keeps the capitals typed into the replacement', () => {
		expect(replacementFor('mira', 'mira', 'Mira')).toBe('Mira');
		expect(replacementFor('Mcdonald', 'mcdonald', 'McDonald')).toBe('McDonald');
	});

	it('raises the first letter past an opening apostrophe, and leaves a leading digit alone', () => {
		expect(replacementFor('Because', 'because', "'cause")).toBe("'Cause");
		expect(replacementFor('Two', 'two', '2 times')).toBe('2 times');
		expect(replacementFor('Élan', 'élan', 'ånd')).toBe('Ånd');
	});

	it('writes the replacement exactly as typed when the search had a capital', () => {
		expect(replacementFor('Hold', 'Hold', 'wait')).toBe('wait');
		expect(replacementFor('HOLD', 'HOLD', 'wait')).toBe('wait');
	});

	it('changes nothing for text without case', () => {
		expect(replacementFor('愛', '愛', '恋')).toBe('恋');
		expect(replacementFor('2', '2', 'two')).toBe('two');
	});
});
