// Rules: docs/subsystems/drafts.md. Read them before changing this file, and update them with any behavior change.

export class WorkspaceBackupError extends Error {}

/**
 * The most JSON that is ever decoded and parsed in one piece.
 *
 * A file up to this size is read whole. A larger one is read record by record,
 * and this bounds each record instead, so no file makes the browser parse more
 * at once than it did when larger files were refused.
 */
export const MAX_JSON_BYTES = 50 * 1024 * 1024;

const CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * Anything `JSON.parse` can hand back. A backup file is somebody else's bytes
 * until every field below has been read out of it, so this is the only thing
 * the parsers may say about their input before they have checked it.
 */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** A top-level field of a backup, the opening of one of its lists, or one item of that list. */
export type BackupEntry =
	{ kind: 'field' | 'item'; key: string; value: Json } | { kind: 'list'; key: string };

export function invalidBackup(): WorkspaceBackupError {
	return new WorkspaceBackupError('This is not a valid LyricLint backup file.');
}

const QUOTE = 0x22;
const COMMA = 0x2c;
const COLON = 0x3a;
const BACKSLASH = 0x5c;
const LIST_START = 0x5b;
const LIST_END = 0x5d;
const OBJECT_START = 0x7b;
const OBJECT_END = 0x7d;

function isSpace(byte: number): boolean {
	return byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;
}

/**
 * Read a backup's top level in file order, holding one record at a time.
 *
 * It only finds where each value starts and ends. `JSON.parse` still reads the
 * value, so what counts as valid JSON is the same as for a file read whole.
 * Every byte it looks for is ASCII, which UTF-8 never uses inside a longer
 * character. The caller checks each entry as it arrives, so a file that is not
 * a backup is refused at its first bad record and the rest is never read.
 */
export async function* readBackupEntries(
	file: Blob,
	listKeys: ReadonlySet<string>,
	{ maxValueBytes = MAX_JSON_BYTES, chunkBytes = CHUNK_BYTES } = {}
): AsyncGenerator<BackupEntry, void, undefined> {
	const decoder = new TextDecoder();
	let chunk = new Uint8Array();
	let at = 0;
	let loaded = 0;

	/** Replace the used-up chunk. False at the end of the file. */
	async function load(): Promise<boolean> {
		if (loaded >= file.size) return false;
		const end = Math.min(loaded + chunkBytes, file.size);
		chunk = new Uint8Array(await file.slice(loaded, end).arrayBuffer());
		loaded = end;
		at = 0;
		return chunk.length > 0;
	}

	/** The next byte that is not whitespace, left unread, or nothing at the end. */
	async function peek(): Promise<number | undefined> {
		for (;;) {
			while (at < chunk.length) {
				const byte = chunk[at]!;
				if (!isSpace(byte)) return byte;
				at += 1;
			}
			if (!(await load())) return undefined;
		}
	}

	async function take(...allowed: number[]): Promise<number> {
		const byte = await peek();
		if (byte === undefined || !allowed.includes(byte)) throw invalidBackup();
		at += 1;
		return byte;
	}

	/** Read one whole value, whatever its kind. */
	async function value(): Promise<Json> {
		if ((await peek()) === undefined) throw invalidBackup();
		const pieces: Uint8Array<ArrayBuffer>[] = [];
		let bytes = 0;
		let start = at;
		let depth = 0;
		let quoted = false;
		let escaped = false;
		let ended = false;

		function keep(): void {
			bytes += at - start;
			if (bytes > maxValueBytes)
				throw new WorkspaceBackupError('One item in this backup file is too large to import.');
			pieces.push(chunk.subarray(start, at));
		}

		while (!ended) {
			if (at === chunk.length) {
				keep();
				if (!(await load())) throw invalidBackup();
				start = 0;
			}
			const byte = chunk[at]!;
			if (quoted) {
				at += 1;
				if (escaped) escaped = false;
				else if (byte === BACKSLASH) escaped = true;
				else if (byte === QUOTE) {
					quoted = false;
					ended = depth === 0;
				}
			} else if (byte === QUOTE) {
				quoted = true;
				at += 1;
			} else if (byte === LIST_START || byte === OBJECT_START) {
				depth += 1;
				at += 1;
			} else if (byte === LIST_END || byte === OBJECT_END) {
				// At depth zero this closes what the value sits in, and is not part of it.
				if (depth > 0) {
					depth -= 1;
					at += 1;
				}
				ended = depth === 0;
			} else if (depth === 0 && (byte === COMMA || isSpace(byte))) {
				ended = true;
			} else {
				at += 1;
			}
		}
		keep();

		let text = '';
		for (const piece of pieces) text += decoder.decode(piece, { stream: true });
		text += decoder.decode();
		try {
			return JSON.parse(text);
		} catch {
			throw invalidBackup();
		}
	}

	const seen = new Set<string>();
	await take(OBJECT_START);
	do {
		const key = await value();
		// A repeated field has no single meaning here: some of the first copy is already read.
		if (typeof key !== 'string' || seen.has(key)) throw invalidBackup();
		seen.add(key);
		await take(COLON);
		if (listKeys.has(key) && (await peek()) === LIST_START) {
			await take(LIST_START);
			yield { kind: 'list', key };
			if ((await peek()) === LIST_END) {
				await take(LIST_END);
			} else {
				do yield { kind: 'item', key, value: await value() };
				while ((await take(COMMA, LIST_END)) === COMMA);
			}
		} else {
			yield { kind: 'field', key, value: await value() };
		}
	} while ((await take(COMMA, OBJECT_END)) === COMMA);
	if ((await peek()) !== undefined) throw invalidBackup();
}
