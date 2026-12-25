import 'fake-indexeddb/auto';

import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_JSON_BYTES, readBackupEntries, WorkspaceBackupError } from './backup-reader.js';
import type { Json } from './backup-reader.js';
import { createWorkspaceBackup } from './backup.js';
import { closeDatabase, openDatabase, type LyricLintDatabase } from './database.js';
import type { DraftRecord } from './types.js';

const lists = new Set(['drafts', 'media']);

/** Put the entries back together, to compare with what `JSON.parse` makes of the same text. */
async function reassembled(text: string | Uint8Array<ArrayBuffer>, options = {}): Promise<Json> {
	const result: { [key: string]: Json } = {};
	for await (const entry of readBackupEntries(new Blob([text]), lists, options)) {
		const list = result[entry.key];
		if (entry.kind === 'list') result[entry.key] = [];
		else if (entry.kind === 'field') result[entry.key] = entry.value;
		else if (Array.isArray(list)) list.push(entry.value);
	}
	return result;
}

const tricky = {
	format: 'lyriclint-workspace',
	version: 3,
	negative: -1.5e-7,
	nothing: null,
	drafts: [
		{
			text: 'Don\'t "stop" \\ [Chorus] {x}, y: z\n\t\u0001\u2028',
			nested: [[], {}, [{ a: [1, 2] }]]
		},
		{ text: 'Blåbær 夜に駆ける 🎤 e\u0301 \ud800', ends: 'in a backslash \\' },
		'text, with ] and }',
		7,
		true
	],
	media: [],
	'odd "key\\': false
};

describe('reading a backup record by record', () => {
	it.each([1, 2, 3, 5, 7, 16, 61, 4096])(
		'reads the same values as JSON.parse in chunks of %i bytes',
		async (chunkBytes) => {
			for (const text of [JSON.stringify(tricky, null, 2) + '\n', JSON.stringify(tricky)])
				expect(await reassembled(text, { chunkBytes })).toEqual(JSON.parse(text));
		}
	);

	it('refuses a file cut off at any byte', async () => {
		const bytes = new TextEncoder().encode(JSON.stringify(tricky, null, 1));
		for (let end = 0; end < bytes.length; end += 1)
			await expect(reassembled(bytes.slice(0, end), { chunkBytes: 64 })).rejects.toBeInstanceOf(
				WorkspaceBackupError
			);
	});

	it.each([
		'[]',
		'null',
		'{"a":1,}',
		'{"a" 1}',
		'{"a":}',
		'{a:1}',
		'{"a":1 2}',
		'{"a":1}{"a":1}',
		'{"a":1,"a":2}',
		'{"drafts":[1,]}',
		'{"drafts":[,1]}',
		'{"drafts":[1 2]}',
		'{"drafts":[1}',
		'{"drafts":[{]}]}',
		'{"drafts":[[1}]}',
		'{"drafts":[nul]}'
	])('refuses %s', async (text) => {
		await expect(reassembled(text)).rejects.toBeInstanceOf(WorkspaceBackupError);
	});

	it('refuses one oversized record without reading the rest of the file', async () => {
		const file = new Blob([`{"drafts":["${'x'.repeat(5000)}"]}`]);
		const slice = vi.spyOn(file, 'slice');
		const read = async () => {
			for await (const entry of readBackupEntries(file, lists, {
				maxValueBytes: 100,
				chunkBytes: 64
			}))
				void entry;
		};
		await expect(read()).rejects.toThrow('too large');
		expect(slice.mock.calls.length).toBeLessThan(5);
	});
});

describe('a backup over 50 MB', () => {
	const opened: LyricLintDatabase[] = [];

	async function workspace(): Promise<LyricLintDatabase> {
		const db = await openDatabase(`large-backup-${crypto.randomUUID()}`);
		opened.push(db);
		return db;
	}

	afterEach(async () => {
		for (const db of opened.splice(0)) {
			closeDatabase(db);
			await Dexie.delete(db.name);
		}
	});

	const line = 'Vi går hjem i natt, "så sent" 夜\n';
	const text = line.repeat(Math.ceil((9 * 1024 * 1024) / new TextEncoder().encode(line).length));
	const drafts = Array.from({ length: 6 }, (_, index): DraftRecord => ({
		id: `draft-${index}`,
		title: `Song ${index}`,
		text: `${index}\n${text}`,
		language: 'no',
		performers: [],
		createdAt: '2026-07-01T10:00:00.000Z',
		updatedAt: '2026-07-02T10:00:00.000Z',
		ruleSetVersion: '2026.7',
		lineAnchors: [{ line: 2, time: 12.5 }]
	}));

	async function exported(): Promise<string> {
		const db = await workspace();
		await db.drafts.bulkAdd(drafts);
		await db.mediaHandles.add({ draftId: 'draft-1', name: 'song.wav', attachedAt: '2026-07-02' });
		await db.draftIgnores.add({ draftId: 'draft-5', keys: ['a', 'b'], updatedAt: '2026-07-02' });
		const backup = createWorkspaceBackup(db);
		const file = await backup.serialize();
		backup.destroy();
		return file;
	}

	it('imports every draft it exported, and refuses a damaged one without writing', async () => {
		const good = await exported();
		const target = await workspace();
		await target.drafts.add({ ...drafts[0]!, id: 'local', text: 'keep me' });
		const backup = createWorkspaceBackup(target);

		const damaged = {
			'cut short': [good.slice(0, -40)],
			'one bad draft at the end': [good.replace('"id": "draft-5"', '"id": 5')],
			'a repeated draft': [good.replace('"id": "draft-5"', '"id": "draft-4"')],
			'a missing list': [good.replace('"media": [', '"other": [')],
			'an unknown version': [good.replace('"version": 1', '"version": 9')],
			'not a backup': ['[', good, ']'],
			'no header': ['{"drafts": ', good, '}']
		};
		for (const [name, parts] of Object.entries(damaged)) {
			const file = new File(parts, 'backup.json');
			expect(file.size, name).toBeGreaterThan(MAX_JSON_BYTES);
			await expect(backup.restore(file), name).rejects.toBeInstanceOf(WorkspaceBackupError);
			expect(await target.drafts.count(), name).toBe(1);
			expect(await target.mediaHandles.count(), name).toBe(0);
		}

		expect(await backup.restore(new File([good], 'backup.json'))).toBe(drafts.length);
		expect((await target.drafts.get('local'))?.text).toBe('keep me');
		for (const draft of drafts) {
			const imported = await target.drafts.get(draft.id);
			// A plain comparison first: a failed match would print nine megabytes.
			expect(imported?.text === draft.text).toBe(true);
			expect({ ...imported, text: '' }).toEqual({ ...draft, text: '' });
		}
		expect((await target.mediaHandles.get('draft-1'))?.name).toBe('song.wav');
		expect((await target.draftIgnores.get('draft-5'))?.keys).toEqual(['a', 'b']);
		backup.destroy();
	}, 60_000);
});
