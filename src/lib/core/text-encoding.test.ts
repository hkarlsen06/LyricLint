import { describe, expect, test } from 'vitest';
import { decodeTextFile } from './text-encoding.js';

/** Encode through the decoder itself: every one and two byte code it knows. */
function encode(text: string, encoding: string): Uint8Array {
	const decoder = new TextDecoder(encoding, { fatal: true });
	const codes = new Map<string, number[]>();
	const learn = (bytes: number[]) => {
		try {
			const character = decoder.decode(new Uint8Array(bytes));
			if ([...character].length === 1 && !codes.has(character)) codes.set(character, bytes);
		} catch {
			// Not a code in this encoding.
		}
	};
	for (let lead = 0; lead < 256; lead += 1) learn([lead]);
	if (!encoding.startsWith('windows'))
		for (let lead = 0x81; lead < 255; lead += 1)
			for (let trail = 0x40; trail < 255; trail += 1) learn([lead, trail]);
	return new Uint8Array(
		[...text].flatMap((character) => {
			const bytes = codes.get(character);
			if (!bytes) throw new Error(`${character} is not in ${encoding}`);
			return bytes;
		})
	);
}

const lines = (...words: string[]) =>
	words.map((word, index) => `[00:0${index}.00]${word}`).join('\n');

describe('decodeTextFile', () => {
	test('is certain about UTF-8 and UTF-16, marked or not', () => {
		const text = lines('Blå lykter', '灯り');
		const wide = new Uint8Array(new Uint16Array([...text].map((c) => c.charCodeAt(0))).buffer);
		const swapped = wide.map((_, index) => wide[index ^ 1]!);
		for (const bytes of [
			new TextEncoder().encode(text),
			new Uint8Array([0xff, 0xfe, ...wide]),
			new Uint8Array([0xfe, 0xff, ...swapped]),
			wide,
			swapped
		])
			expect(decodeTextFile(bytes, 'en')).toEqual({ text });
	});

	// The language is wrong on purpose in the first five: the bytes have to say it.
	test.each([
		['windows-1252', 'en', lines('Blå lykter på kaia', 'Où est la forêt, déjà loin')],
		['shift_jis', 'en', lines('夜の海に灯りがゆれる', 'きみのこえをまっている')],
		['euc-kr', 'en', lines('밤바다에 등불이 흔들려', '너의 목소리를 기다려')],
		['gb18030', 'en', lines('夜里的海上有一点灯光', '我在等你的声音回来')],
		['windows-1251', 'en', lines('Над морем тихо светят огни', 'Я жду твой голос')],
		['big5', 'zh-Hant', lines('夜裡的海上有一點燈光', '我在等你的聲音回來')],
		['windows-1250', 'pl', lines('Światło łodzi śpi', 'Czekam na twój głos')],
		['windows-1254', 'tr', lines('Işıklar denizde', 'Seni bekliyorum şimdi')],
		['windows-1253', 'el', lines('Φώτα στη θάλασσα', 'Περιμένω τη φωνή σου')]
	])('reads %s with the scribe in %s', (encoding, language, text) => {
		const read = decodeTextFile(encode(text, encoding), language);
		expect(read.text).toBe(text);
		expect(read.guessed).toBeTruthy();
	});

	test('keeps a UTF-8 file with one damaged letter as UTF-8', () => {
		const bytes = new TextEncoder().encode(lines('Blå lykter på kaia', 'Ærlig og nær åsen'));
		const broken = new Uint8Array([...bytes, 0xc3]);
		expect(decodeTextFile(broken, 'no').text).toContain('Ærlig og nær åsen');
	});
});
