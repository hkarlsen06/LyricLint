/** Text read out of a file, and the encoding when it had to be guessed. */
export interface DecodedText {
	text: string;
	/** Absent when the bytes said it themselves: UTF-8, or a byte order mark. */
	guessed?: string;
}

const names = new Map([
	['shift_jis', 'Japanese (Shift JIS)'],
	['euc-kr', 'Korean (EUC-KR)'],
	['gb18030', 'Chinese (GB 18030)'],
	['big5', 'Chinese (Big5)'],
	['windows-1250', 'Central European (Windows-1250)'],
	['windows-1251', 'Cyrillic (Windows-1251)'],
	['windows-1252', 'Western European (Windows-1252)'],
	['windows-1253', 'Greek (Windows-1253)'],
	['windows-1254', 'Turkish (Windows-1254)'],
	['windows-1255', 'Hebrew (Windows-1255)'],
	['windows-1256', 'Arabic (Windows-1256)'],
	['windows-1257', 'Baltic (Windows-1257)'],
	['windows-1258', 'Vietnamese (Windows-1258)'],
	['windows-874', 'Thai (Windows-874)']
]);

/** What older software wrote in each language, by primary subtag. */
const byLanguage = new Map([
	...['pl', 'cs', 'sk', 'hu', 'sl', 'hr', 'bs', 'ro'].map((tag) => [tag, 'windows-1250'] as const),
	...['ru', 'uk', 'be', 'bg', 'sr', 'mk'].map((tag) => [tag, 'windows-1251'] as const),
	...['lt', 'lv', 'et'].map((tag) => [tag, 'windows-1257'] as const),
	...['ar', 'fa', 'ur'].map((tag) => [tag, 'windows-1256'] as const),
	['el', 'windows-1253'],
	['tr', 'windows-1254'],
	['he', 'windows-1255'],
	['vi', 'windows-1258'],
	['th', 'windows-874'],
	['ja', 'shift_jis'],
	['ko', 'euc-kr'],
	['zh', 'gb18030']
]);

function decode(bytes: Uint8Array, encoding: string): string | undefined {
	try {
		return new TextDecoder(encoding, { fatal: true }).decode(bytes);
	} catch {
		return undefined;
	}
}

/** UTF-16 with no mark: every ASCII character leaves a zero on the same side. */
function unmarkedUtf16(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | undefined {
	const length = Math.min(bytes.length, 4096) & ~1;
	let even = 0;
	let odd = 0;
	for (let index = 0; index < length; index += 2) {
		if (bytes[index] === 0) even += 1;
		if (bytes[index + 1] === 0) odd += 1;
	}
	if (odd > length / 10 && even < odd / 10) return 'utf-16le';
	if (even > length / 10 && odd < even / 10) return 'utf-16be';
	return undefined;
}

/**
 * How much `text` reads like the writing an encoding was made for: near 1 for
 * the right one, and low for the same bytes read as something else. The lead
 * bytes stand in for how common a Chinese character is, because both Chinese
 * encodings list the everyday ones first.
 */
function plausibility(text: string, bytes: Uint8Array, encoding: string): number {
	let score = 0;
	let judged = 0;
	const characters = [...text];
	for (const [index, character] of characters.entries()) {
		const previous = characters[index - 1] ?? '';
		if (character.charCodeAt(0) >= 0x80) {
			judged += 1;
			const kana = /[\p{Script=Hiragana}\p{Script=Katakana}ー]/u.test(character);
			const punctuation = /[\u3000-\u303F\uFF00-\uFF60\u2010-\u203B]/u.test(character);
			if (encoding === 'windows-1251') {
				const cyrillic = /\p{Script=Cyrillic}/u.test(character);
				const settled = /\p{Ll}/u.test(character) || !/\p{L}/u.test(previous);
				// A Cyrillic letter inside a Latin word is an accent misread.
				const mixed = /[a-z]/iu.test(previous + (characters[index + 1] ?? ''));
				score += cyrillic && !mixed ? (settled ? 0.9 : 0.2) : -0.5;
			} else if (punctuation) score += 0.3;
			else if (encoding === 'shift_jis')
				score += /[\uFF61-\uFF9F]/u.test(character)
					? -1
					: kana
						? 1
						: /\p{Script=Han}/u.test(character)
							? 0.4
							: -0.5;
			else if (encoding === 'euc-kr') score += /\p{Script=Hangul}/u.test(character) ? 1 : -0.5;
			else if (!/\p{Script=Han}/u.test(character)) score -= 0.5;
		}
	}
	if (encoding === 'gb18030' || encoding === 'big5') {
		const [from, to] = encoding === 'gb18030' ? [0xb0, 0xd7] : [0xa4, 0xc6];
		for (let index = 0; index < bytes.length; index += 1) {
			const lead = bytes[index]!;
			if (lead < 0x81) continue;
			const trail = bytes[index + 1] ?? 0;
			index += 1;
			if (lead < 0xa4) continue;
			score += lead >= from && lead <= to && (encoding === 'big5' || trail >= 0xa1) ? 0.7 : -0.3;
		}
	}
	return judged === 0 ? 0 : score / judged;
}

/**
 * Read a text file whose encoding nobody states.
 *
 * UTF-8 and marked files are certain. Anything older is a guess from the bytes,
 * leaning on the 'scribe's language, and `guessed` names it so the reader can
 * be told: a wrong guess is wrong letters, and only they can see that.
 */
export function decodeTextFile(bytes: Uint8Array, language: string): DecodedText {
	if (bytes[0] === 0xff && bytes[1] === 0xfe)
		return { text: new TextDecoder('utf-16le').decode(bytes) };
	if (bytes[0] === 0xfe && bytes[1] === 0xff)
		return { text: new TextDecoder('utf-16be').decode(bytes) };
	const wide = unmarkedUtf16(bytes);
	if (wide) return { text: new TextDecoder(wide).decode(bytes) };
	const utf8 = decode(bytes, 'utf-8');
	if (utf8 !== undefined) return { text: utf8 };

	// A few damaged characters do not make a UTF-8 file something else.
	const loose = new TextDecoder('utf-8').decode(bytes);
	const damaged = loose.match(/\uFFFD/gu)?.length ?? 0;
	const sound = loose.match(/[^\p{ASCII}\uFFFD]/gu)?.length ?? 0;
	if (sound > damaged * 4) return { text: loose, guessed: 'damaged UTF-8' };

	const [primary = ''] = language.toLowerCase().split('-');
	const hinted =
		primary === 'zh' && /hant|tw|hk|mo/iu.test(language) ? 'big5' : byLanguage.get(primary);
	// An accented letter among plain ones is a high byte on its own. The other
	// scripts write their letters side by side.
	let high = 0;
	let alone = 0;
	for (let index = 0; index < bytes.length; index += 1) {
		if (bytes[index]! < 0x80) continue;
		high += 1;
		if ((bytes[index - 1] ?? 0) < 0x80 && (bytes[index + 1] ?? 0) < 0x80) alone += 1;
	}
	const accents = hinted && /125[0478]$/u.test(hinted) ? hinted : 'windows-1252';
	let best = { encoding: accents, score: (alone / high) * 0.75 };
	const others = new Set(['shift_jis', 'euc-kr', 'gb18030', 'big5', 'windows-1251']);
	if (hinted && !others.has(hinted) && hinted !== accents) others.add(hinted);
	for (const encoding of others) {
		const text = decode(bytes, encoding);
		if (text === undefined) continue;
		// Greek, Hebrew, Arabic and Thai are taken only on the language's word.
		const read =
			names.has(encoding) && /125[356]|874/u.test(encoding)
				? 0.6
				: plausibility(text, bytes, encoding);
		const score = read + (encoding === hinted ? 0.25 : 0);
		if (score > best.score) best = { encoding, score };
	}
	return {
		text: new TextDecoder(best.encoding).decode(bytes),
		guessed: names.get(best.encoding) ?? best.encoding
	};
}
