import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseDocument } from '#lib/core/parser.js';
import type { DraftRecord, EditorHandle, EditorSnapshot } from '#lib/core/types.js';
import { importDocument } from '#lib/conversion/import.js';
import { profilePolicyVersions } from '#lib/profiles/versions.js';
import { createConversionEnvelope } from '#lib/persistence/conversion.js';
import { createDepartureCheckpoint } from '#lib/persistence/departure-checkpoint.js';
import { createMemorySessionStorage } from './in-memory.js';
import { createAutosaveController } from '#lib/persistence/autosave.js';
import { createWorkspaceBackup, parseWorkspaceBackup } from '#lib/persistence/backup.js';
import { closeDatabase, openDatabase, type LyricLintDatabase } from '#lib/persistence/database.js';
import { createDraftRepository } from '#lib/persistence/draft-repository.js';
import { createDraftIgnoreStore } from '#lib/persistence/draft-ignores.js';
import { createMediaRepository } from '#lib/persistence/media-repository.js';
import { recoverStartupDraft } from '#lib/persistence/recovery.js';
import { createFeedbackState } from './feedback.svelte.js';
import { createMediaPlayer } from './media-player.svelte.js';
import { StubAudio } from './media-test-audio.js';
import { createWorkbenchController } from './workbench.svelte.js';

const databases: LyricLintDatabase[] = [];
const backups: ReturnType<typeof createWorkspaceBackup>[] = [];
afterEach(async () => {
	vi.useRealTimers();
	for (const backup of backups.splice(0)) backup.destroy();
	for (const database of databases.splice(0)) {
		closeDatabase(database);
		await Dexie.delete(database.name);
	}
});
function record(text: string): DraftRecord {
	const imported = importDocument({ text, profile: 'genius', language: 'en' });
	if (!imported.ok) throw new Error(imported.refusal.message);
	const conversion = createConversionEnvelope(imported.value, 'genius', profilePolicyVersions);
	return {
		id: 'song',
		title: 'Song',
		text,
		language: 'en',
		performers: [],
		createdAt: '2026-09-16T00:00:00Z',
		updatedAt: '2026-09-16T00:00:00Z',
		ruleSetVersion: 'test',
		conversion
	};
}
function snapshot(draft: DraftRecord, revision = 0): EditorSnapshot {
	return {
		revision,
		text: draft.text,
		conversion: draft.conversion,
		selection: { anchor: 0, head: 0 },
		parsed: parseDocument(draft.text),
		diagnostics: [],
		composing: false,
		canUndo: revision > 0,
		canRedo: false
	};
}
/** A linked file whose finished writes are readable; workspace reads stay real. */
function linkedFile(database: LyricLintDatabase): string[] {
	const writes: string[] = [];
	const handle = {
		kind: 'file' as const,
		name: 'workspace.json',
		getFile: async () => new File([], 'workspace.json'),
		isSameEntry: async () => false,
		queryPermission: async () => 'granted' as const,
		requestPermission: async () => 'granted' as const,
		createWritable: async () =>
			Object.assign(new WritableStream(), {
				write: async (data: FileSystemWriteChunkType) => void writes.push(String(data)),
				close: async () => {},
				seek: async () => {},
				truncate: async () => {}
			})
	};
	vi.spyOn(database.backupHandles, 'get').mockResolvedValue({
		key: 'workspace',
		name: handle.name,
		handle,
		linkedAt: '2026-09-16'
	});
	return writes;
}

async function setup(debounceMs = 60_000, options: { linked?: boolean } = {}) {
	const database = await openDatabase(`workbench-conflicts-${crypto.randomUUID()}`);
	databases.push(database);
	const repository = createDraftRepository(database);
	const initial = await repository.create(record('[Verse]\nOriginal'));
	const ignores = await createDraftIgnoreStore(database);
	const mediaRepository = createMediaRepository(database);
	const storage = createMemorySessionStorage();
	const checkpoint = createDepartureCheckpoint(() => storage);
	const autosave = createAutosaveController(repository, { debounceMs, checkpoint });
	const backupWrites = options.linked ? linkedFile(database) : [];
	const backup = options.linked
		? createWorkspaceBackup(database, { ignoreStore: ignores })
		: undefined;
	if (backup) backups.push(backup);
	let current = snapshot(initial);
	const editor: EditorHandle = {
		focus() {},
		getSnapshot: () => current,
		dispatchAtomic() {},
		undo() {},
		redo() {},
		revealRange() {},
		setSelection() {}
	};
	const audio = new StubAudio();
	const player = createMediaPlayer({
		feedback: createFeedbackState(),
		createAudio: () => audio,
		createObjectUrl: () => 'blob:test',
		revokeObjectUrl() {}
	});
	const controller = createWorkbenchController({
		initialDraft: initial,
		initialSnapshot: current,
		editor,
		repository,
		autosave,
		ignoreStore: ignores,
		mediaRepository,
		mediaPlayer: player,
		backup,
		onOpenDraft(draft) {
			current = snapshot(draft);
			return current;
		}
	});
	await vi.waitFor(() => expect(controller.media?.restoring).toBe(false));
	return {
		database,
		backup,
		backupWrites,
		autosave,
		checkpoint,
		repository,
		controller,
		ignores,
		mediaRepository,
		player,
		audio,
		edit(text: string) {
			current = snapshot(record(text), current.revision + 1);
			controller.onSnapshot(current);
		},
		async remoteSave() {
			const draft = record('[Chorus]\nNewer work');
			const result = await repository.compareAndSave!(draft, 0, {
				media: { draftId: draft.id, name: 'newer.wav', attachedAt: draft.createdAt },
				ignoredDiagnostics: ['remote-ignore']
			});
			return result.draft;
		}
	};
}

describe('actual workbench mutation order across competing writers', () => {
	it.each(['delete', 'reset'] as const)(
		'holds new edits until the actual %s outcome, even with no entry save',
		async (operation) => {
			for (const pending of [false, true]) {
				for (const refused of [false, true]) {
					const run = await setup(10);
					if (pending) run.edit('[Verse]\nEntry save');
					const entered = Promise.withResolvers<void>();
					const release = Promise.withResolvers<void>();
					const remove =
						operation === 'delete'
							? run.repository.delete.bind(run.repository)
							: run.repository.deleteAll.bind(run.repository);
					vi.spyOn(
						run.repository,
						operation === 'delete' ? 'delete' : 'deleteAll'
					).mockImplementation(async () => {
						entered.resolve();
						await release.promise;
						if (refused) throw new Error('refused');
						await remove('song');
					});
					const deleting =
						operation === 'delete'
							? run.controller.deleteDraft('song')
							: run.controller.deleteAllDrafts();
					await entered.promise;
					run.ignores.ignore('song', 'latest-ignore');
					run.edit('[Verse]\nDuring deletion');
					const envelope = run.controller.snapshot.conversion;
					expect(run.autosave.checkpoint?.()).toBe(false);
					await new Promise<void>((resolve) => setTimeout(resolve, 30));
					await run.autosave.flush();
					const before = (await run.repository.get('song'))?.text;
					release.resolve();
					await deleting;
					await run.autosave.flush();
					expect(before).toBe('[Verse]\nOriginal');
					if (refused) {
						expect((await run.repository.get('song'))?.text).toBe('[Verse]\nDuring deletion');
						expect((await run.repository.get('song'))?.conversion).toEqual(envelope);
						expect((await run.database.draftIgnores.get('song'))?.keys).toEqual(['latest-ignore']);
					} else {
						expect(await run.repository.get('song')).toBeUndefined();
						expect(await run.repository.list()).toEqual([]);
						expect(run.autosave.checkpoint?.()).toBe(true);
						expect(run.checkpoint.read()).toEqual([]);
					}
					run.autosave.cancel();
					run.player.destroy();
				}
			}
		}
	);

	it.each(['delete', 'reset'] as const)(
		'%s waits for issued CAS and preserves only a surviving fork',
		async (operation) => {
			for (const fork of [false, true]) {
				const run = await setup();
				if (fork) await run.remoteSave();
				const compare = run.repository.compareAndSave!.bind(run.repository);
				const started = Promise.withResolvers<void>();
				const release = Promise.withResolvers<void>();
				vi.spyOn(run.repository, 'compareAndSave').mockImplementationOnce(async (...args) => {
					started.resolve();
					await release.promise;
					return compare(...args);
				});
				const remove =
					operation === 'delete'
						? run.repository.delete.bind(run.repository)
						: run.repository.deleteAll.bind(run.repository);
				const entered = Promise.withResolvers<void>();
				const finishDelete = Promise.withResolvers<void>();
				const deletingSpy = vi
					.spyOn(run.repository, operation === 'delete' ? 'delete' : 'deleteAll')
					.mockImplementation(async () => {
						entered.resolve();
						await finishDelete.promise;
						await remove('song');
					});
				run.edit('[Verse]\nS1');
				const saving = run.autosave.flush();
				await started.promise;
				run.edit('[Verse]\nS2');
				const queued = run.autosave.flush();
				const deleting =
					operation === 'delete'
						? run.controller.deleteDraft('song')
						: run.controller.deleteAllDrafts();
				await new Promise<void>((resolve) => setTimeout(resolve, 10));
				expect(deletingSpy).not.toHaveBeenCalled();
				release.resolve();
				await Promise.all([saving, queued, entered.promise]);
				const activeId = run.controller.draftId;
				run.edit('[Verse]\nS3');
				await run.autosave.flush();
				finishDelete.resolve();
				await deleting;
				await run.autosave.flush();
				expect(await run.repository.get('song')).toBeUndefined();
				if (fork && operation === 'delete') {
					expect(activeId).not.toBe('song');
					expect((await run.repository.get(activeId))?.text).toBe('[Verse]\nS3');
					expect((await recoverStartupDraft(run.repository, run.mediaRepository)).id).toBe(
						activeId
					);
				} else expect(await run.repository.list()).toEqual([]);
				run.autosave.cancel();
				run.player.destroy();
			}
		}
	);

	it('restores the newest failed rich save with explicit detach and ignored choices', async () => {
		const run = await setup();
		await run.controller.media?.attachFile(new File(['local'], 'local.wav'));
		await run.autosave.flush();
		run.edit('[Verse]\nFailed save');
		const failed = vi
			.spyOn(run.repository, 'compareAndSave')
			.mockRejectedValue(new Error('save refused'));
		await run.autosave.flush();
		expect(run.autosave.status()).toBe('failed');
		failed.mockRestore();
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		vi.spyOn(run.repository, 'delete').mockImplementation(async () => {
			entered.resolve();
			await release.promise;
			throw new Error('refused');
		});
		const deleting = run.controller.deleteDraft('song');
		await entered.promise;
		await run.controller.media?.detach();
		run.ignores.ignore('song', 'latest-ignore');
		run.edit('[Verse]\nNewest rich work');
		const conversion = run.controller.snapshot.conversion;
		release.resolve();
		await deleting;
		expect(run.autosave.checkpoint?.()).toBe(true);
		expect(run.checkpoint.read()[0]?.sideRecords).toEqual({
			media: null,
			ignoredDiagnostics: ['latest-ignore']
		});
		await run.autosave.flush();
		expect((await run.repository.get('song'))?.text).toBe('[Verse]\nNewest rich work');
		expect((await run.repository.get('song'))?.conversion).toEqual(conversion);
		expect(await run.mediaRepository.get('song')).toBeUndefined();
		expect((await run.database.draftIgnores.get('song'))?.keys).toEqual(['latest-ignore']);
		run.autosave.cancel();
		run.player.destroy();
	});

	it.each([false, true])(
		'serializes navigation across deletion, refusal=%s, while other saves remain independent',
		async (refused) => {
			const run = await setup();
			const other = await run.repository.create({ ...record('[Verse]\nOther'), id: 'other' });
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			const remove = run.repository.delete.bind(run.repository);
			vi.spyOn(run.repository, 'delete').mockImplementation(async (id) => {
				entered.resolve();
				await release.promise;
				if (refused) throw new Error('refused');
				await remove(id);
			});
			const deleting = run.controller.deleteDraft('song');
			await entered.promise;
			const opening = run.controller.openDraft('other');
			run.edit('[Verse]\nLatest A');
			run.autosave.schedule({
				revision: 1,
				draft: {
					...other,
					text: '[Verse]\nOther latest',
					conversion: record('[Verse]\nOther latest').conversion
				}
			});
			await run.autosave.flush();
			expect(run.controller.draftId).toBe('song');
			expect((await run.repository.get('other'))?.text).toBe('[Verse]\nOther latest');
			release.resolve();
			await Promise.all([deleting, opening]);
			expect(run.controller.draftId).toBe('other');
			run.edit('[Verse]\nLatest B');
			await run.autosave.flush();
			expect((await run.repository.get('other'))?.text).toBe('[Verse]\nLatest B');
			expect((await run.repository.get('song'))?.text).toBe(
				refused ? '[Verse]\nLatest A' : undefined
			);
			run.autosave.cancel();
			run.player.destroy();
		}
	);

	it.each(['reset', 'delete', 'mixed', 'failed-reset'] as const)(
		'preserves rich pending work through overlapping refused %s operations',
		async (operation) => {
			const run = await setup();
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			let attempts = 0;
			const refuse = async () => {
				attempts++;
				entered.resolve();
				await release.promise;
				throw new Error('deletion refused');
			};
			vi.spyOn(run.repository, 'deleteAll').mockImplementation(refuse);
			vi.spyOn(run.repository, 'delete').mockImplementation(refuse);
			await run.controller.media?.attachFile(new File(['local'], 'local.wav'));
			run.ignores.ignore('song', 'local-ignore');
			const latest = '[Verse]\nLatest pending';
			run.edit(latest);
			const other = await run.repository.create({
				...record('[Chorus]\nOther pending'),
				id: 'other'
			});
			run.autosave.schedule({
				revision: 1,
				draft: other,
				sideRecords: { ignoredDiagnostics: ['other-ignore'] }
			});
			if (operation === 'failed-reset') {
				vi.spyOn(run.repository, 'compareAndSave').mockRejectedValue(new Error('write refused'));
				await run.autosave.flush();
				expect(run.autosave.status()).toBe('failed');
				vi.mocked(run.repository.compareAndSave!).mockRestore();
			}
			expect(run.autosave.checkpoint?.()).toBe(true);
			const first =
				operation === 'delete'
					? run.controller.deleteDraft('song')
					: run.controller.deleteAllDrafts();
			await entered.promise;
			const second =
				operation === 'reset' || operation === 'failed-reset'
					? run.controller.deleteAllDrafts()
					: run.controller.deleteDraft('song');
			// Allow both confirmation handlers to reach their first asynchronous boundary.
			await new Promise<void>((resolve) => setTimeout(resolve, 10));
			release.resolve();
			await Promise.all([first, second]);
			expect(attempts).toBe(2);
			expect(run.autosave.checkpoint?.()).toBe(true);
			expect(
				run.checkpoint
					.read()
					.map(({ draft }) => draft.text)
					.sort()
			).toEqual([latest, other.text].sort());
			await run.autosave.flush();
			expect((await run.repository.get('song'))?.text).toBe(latest);
			expect((await run.repository.get('song'))?.conversion).toEqual(
				run.controller.snapshot.conversion
			);
			expect((await run.mediaRepository.get('song'))?.name).toBe('local.wav');
			expect((await run.database.draftIgnores.get('song'))?.keys).toEqual(['local-ignore']);
			expect((await run.database.draftIgnores.get('other'))?.keys).toEqual(['other-ignore']);
			run.autosave.cancel();
			run.player.destroy();
		}
	);

	it.each(['none', 'edit', 'before-fork', 'after-restore', 'cancel'] as const)(
		'restores suspended S2 to the real conflict fork, later edit=%s',
		async (laterEdit) => {
			const run = await setup();
			const remote = await run.remoteSave();
			await run.controller.media?.attachFile(new File(['local'], 'local.wav'));
			const compare = run.repository.compareAndSave!.bind(run.repository);
			const started = Promise.withResolvers<void>();
			const releaseSave = Promise.withResolvers<void>();
			vi.spyOn(run.repository, 'compareAndSave').mockImplementationOnce(async (...args) => {
				started.resolve();
				await releaseSave.promise;
				return compare(...args);
			});
			const deleting = Promise.withResolvers<void>();
			const refuse = Promise.withResolvers<void>();
			vi.spyOn(run.repository, 'deleteAll').mockImplementation(async () => {
				deleting.resolve();
				await refuse.promise;
				throw new Error('reset refused');
			});
			run.edit('[Verse]\nS1');
			const saving = run.autosave.flush();
			await started.promise;
			run.edit('[Verse]\nS2');
			const resetting = run.controller.deleteAllDrafts();
			// The destructive operation must wait for the already-issued CAS.
			await new Promise<void>((resolve) => setTimeout(resolve, 10));
			if (laterEdit === 'before-fork') run.edit('[Verse]\nS3');
			releaseSave.resolve();
			await saving;
			await deleting.promise;
			const forkId = run.controller.draftId;
			expect(forkId).not.toBe('song');
			if (laterEdit === 'edit') run.edit('[Verse]\nS3');
			if (laterEdit === 'cancel') run.autosave.cancel();
			refuse.resolve();
			await resetting;
			expect(run.autosave.checkpoint?.()).toBe(true);
			if (laterEdit === 'none' || laterEdit === 'after-restore') {
				const [resumed] = run.checkpoint.read();
				expect(resumed?.draft.id).toBe(forkId);
				expect(resumed?.draft.text).toBe('[Verse]\nS2');
				expect(resumed?.sideRecords?.media?.draftId).toBe(forkId);
			}
			if (laterEdit === 'after-restore') run.edit('[Verse]\nS3');
			await run.autosave.flush();
			// Also exercise the originally reported later S3, after S2 has resumed.
			if (laterEdit === 'none') {
				expect((await run.repository.get(forkId))?.text).toBe('[Verse]\nS2');
				run.edit('[Verse]\nS3');
				await run.autosave.flush();
			}
			expect(await run.repository.get('song')).toEqual(remote);
			expect((await run.repository.list()).length).toBe(2);
			expect((await run.repository.get(forkId))?.text).toBe(
				laterEdit === 'cancel' ? '[Verse]\nS1' : '[Verse]\nS3'
			);
			expect((await run.mediaRepository.get(forkId))?.draftId).toBe(forkId);
			expect((await run.mediaRepository.get(forkId))?.name).toBe('local.wav');
			expect(await run.database.draftIgnores.get(forkId)).toBeUndefined();
			expect(await run.repository.getCurrent()).toBe(forkId);
			const recovered = await recoverStartupDraft(run.repository, run.mediaRepository);
			expect(recovered.id).toBe(forkId);
			expect(recovered.text).toBe(laterEdit === 'cancel' ? '[Verse]\nS1' : '[Verse]\nS3');
			run.autosave.cancel();
			run.player.destroy();
		}
	);

	it.each(['delete', 'reset'] as const)(
		'successful %s discards suspended rich saves and recovery',
		async (operation) => {
			const run = await setup();
			await run.controller.media?.attachFile(new File(['local'], 'local.wav'));
			run.ignores.ignore('song', 'local-ignore');
			run.edit('[Verse]\nPending');
			expect(run.autosave.checkpoint?.()).toBe(true);
			if (operation === 'delete') await run.controller.deleteDraft('song');
			else await run.controller.deleteAllDrafts();
			await run.autosave.flush();
			expect(await run.repository.get('song')).toBeUndefined();
			expect(await run.mediaRepository.get('song')).toBeUndefined();
			expect(await run.database.draftIgnores.get('song')).toBeUndefined();
			expect(run.checkpoint.read()).toEqual([]);
			run.autosave.cancel();
			run.player.destroy();
		}
	);

	it('saves a stale clear as a recoverable empty conflict copy without deleting newer work', async () => {
		const run = await setup();
		const remote = await run.remoteSave();
		run.edit('');
		await run.controller.flushAutosave();
		expect(await run.repository.get('song')).toEqual(remote);
		expect((await run.mediaRepository.get('song'))?.name).toBe('newer.wav');
		expect((await run.database.draftIgnores.get('song'))?.keys).toEqual(['remote-ignore']);
		const local = await run.repository.get(run.controller.draftId);
		expect(local?.id).not.toBe('song');
		expect(local?.text).toBe('');
		expect(local?.conversion).toBeDefined();
		expect((await recoverStartupDraft(run.repository, run.mediaRepository)).id).toBe(local?.id);
		expect(await run.repository.get('song')).toEqual(remote);
		run.player.destroy();
	});

	it('keeps attachment and ignore mutations local until CAS forks them together', async () => {
		const run = await setup();
		const remote = await run.remoteSave();
		await run.controller.media?.attachFile(new File(['local'], 'local.wav'));
		run.ignores.ignore('song', 'local-ignore');
		expect((await run.mediaRepository.get('song'))?.name).toBe('newer.wav');
		expect((await run.database.draftIgnores.get('song'))?.keys).toEqual(['remote-ignore']);
		await run.controller.flushAutosave();
		const localId = run.controller.draftId;
		expect(localId).not.toBe('song');
		expect(await run.repository.get('song')).toEqual(remote);
		expect((await run.mediaRepository.get('song'))?.name).toBe('newer.wav');
		expect((await run.database.draftIgnores.get('song'))?.keys).toEqual(['remote-ignore']);
		expect((await run.mediaRepository.get(localId))?.name).toBe('local.wav');
		expect((await run.database.draftIgnores.get(localId))?.keys).toEqual(['local-ignore']);
		expect(run.controller.media?.storageSnapshot()?.draftId).toBe(localId);
		const backup = createWorkspaceBackup(run.database, { ignoreStore: run.ignores });
		const portable = parseWorkspaceBackup(await backup.serialize());
		expect(portable.ignoredDiagnostics.find((entry) => entry.draftId === 'song')?.keys).toEqual([
			'remote-ignore'
		]);
		expect(portable.ignoredDiagnostics.find((entry) => entry.draftId === localId)?.keys).toEqual([
			'local-ignore'
		]);
		backup.destroy();
		// Detach and restore are also guarded writes, including empty side records.
		await run.controller.media?.detach();
		run.ignores.restore(localId, 'local-ignore');
		expect((await run.mediaRepository.get(localId))?.name).toBe('local.wav');
		await run.controller.flushAutosave();
		expect(await run.mediaRepository.get(localId)).toBeUndefined();
		expect(await run.database.draftIgnores.get(localId)).toBeUndefined();
		expect((await run.mediaRepository.get('song'))?.name).toBe('newer.wav');
		await run.controller.openDraft('song');
		expect(run.ignores.list('song')).toEqual(['remote-ignore']);
		// Clearing the mirror after explicit deletion must not schedule a resurrection.
		await run.controller.deleteDraft('song');
		await run.controller.flushAutosave();
		expect(await run.repository.get('song')).toBeUndefined();
		run.player.destroy();
	});

	it('commits side-only changes and playhead checkpoints with the current draft generation', async () => {
		const run = await setup();
		await run.controller.media?.attachFile(new File(['local'], 'local.wav'));
		run.ignores.ignore('song', 'local-ignore');
		await run.controller.flushAutosave();
		expect((await run.repository.get('song'))?.storageGeneration).toBeGreaterThan(0);
		expect((await run.mediaRepository.get('song'))?.name).toBe('local.wav');
		expect((await run.database.draftIgnores.get('song'))?.keys).toEqual(['local-ignore']);
		run.audio.setDuration(120);
		run.audio.currentTime = 35;
		await run.controller.flushAutosave();
		expect((await run.mediaRepository.get('song'))?.position).toBe(35);
		run.player.destroy();
	});

	it('rechecks the generation before sweeping a historical blank record', async () => {
		const run = await setup();
		const blank = record('');
		delete blank.conversion;
		await run.database.drafts.put(blank);
		const listRecords = run.repository.listRecords.bind(run.repository);
		const competingRepository = {
			...run.repository,
			async listRecords() {
				const stale = await listRecords();
				await run.repository.compareAndSave!(record('[Chorus]\nNewer work'), 0);
				return stale;
			}
		};
		const recovered = await recoverStartupDraft(competingRepository, run.mediaRepository);
		expect(recovered.text).toBe('[Chorus]\nNewer work');
		expect((await run.repository.get('song'))?.text).toBe(recovered.text);
		run.player.destroy();
	});
});

describe('playback progress through the real workbench wiring', () => {
	type Run = Awaited<ReturnType<typeof setup>>;

	/** A saved draft with stored audio, playing from the start on a clock the test owns. */
	async function playing(options: { linked?: boolean } = {}) {
		// Before setup: a real backup timer left running would absorb later deadlines.
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		const run = await setup(250, options);
		await run.controller.media?.attachFile(new File(['local'], 'local.wav'));
		run.audio.setDuration(600);
		await vi.advanceTimersByTimeAsync(2000);
		// The last step before playing, because writing the position starts the throttle.
		await run.controller.flushAutosave();
		await run.backup?.flush();
		run.player.play();
		return run;
	}
	async function listen(run: Run, seconds: number) {
		for (let second = 0; second < seconds; second += 1) {
			await vi.advanceTimersByTimeAsync(1000);
			run.audio.currentTime += 1;
			run.audio.dispatchEvent(new Event('timeupdate'));
			await settled(run);
		}
	}
	/** Every transaction already issued has finished once these overlapping ones have. */
	async function settled(run: Run) {
		await run.database.transaction(
			'rw',
			run.database.drafts,
			run.database.mediaHandles,
			async () => void (await run.database.mediaHandles.count())
		);
	}
	const stored = async (run: Run, id = 'song') => ({
		draft: await run.database.drafts.get(id),
		position: (await run.mediaRepository.get(id))?.position
	});

	it('records progress without committing the draft row', async () => {
		const run = await playing();
		const before = await run.database.drafts.get('song');
		const save = vi.spyOn(run.autosave, 'schedule');
		await listen(run, 12);
		expect(await stored(run)).toEqual({ draft: before, position: 10 });
		expect(save).not.toHaveBeenCalled();
		expect(run.controller.saveStatus).toBe('saved');
		run.player.destroy();
	});

	it('rewrites a linked backup at the position cadence, and promptly on pause', async () => {
		const run = await playing({ linked: true });
		await listen(run, 4);
		const writes = run.backupWrites.length;
		await listen(run, 30);
		expect(run.backupWrites).toHaveLength(writes);
		await listen(run, 2);
		await vi.waitFor(() => expect(run.backupWrites).toHaveLength(writes + 1));
		expect(parseWorkspaceBackup(run.backupWrites.at(-1)!).media[0].position).toBeGreaterThanOrEqual(
			30
		);
		run.player.pause();
		await vi.advanceTimersByTimeAsync(2000);
		await vi.waitFor(() =>
			expect(parseWorkspaceBackup(run.backupWrites.at(-1)!).media[0].position).toBe(36)
		);
		run.player.destroy();
	});

	it('leaves a competing generation alone until a pause forks through the guarded save', async () => {
		const run = await playing();
		const generation = (await run.database.drafts.get('song'))!.storageGeneration!;
		await run.repository.compareAndSave!(record('[Chorus]\nNewer work'), generation);
		const remote = await stored(run);
		await listen(run, 12);
		expect(await stored(run)).toEqual(remote);
		expect(await run.database.drafts.count()).toBe(1);
		expect(run.controller.draftId).toBe('song');
		run.player.pause();
		await run.controller.flushAutosave();
		expect(run.controller.draftId).not.toBe('song');
		expect(await stored(run)).toEqual(remote);
		expect((await stored(run, run.controller.draftId)).position).toBe(12);
		run.player.destroy();
	});

	it('never brings back a deleted draft or its audio', async () => {
		const run = await playing();
		await run.repository.delete('song');
		await listen(run, 12);
		expect(await run.database.drafts.count()).toBe(0);
		expect(await run.database.mediaHandles.count()).toBe(0);
		run.player.destroy();
	});

	it('never writes one recording’s playhead onto another attachment', async () => {
		const run = await playing();
		const swapped = {
			draftId: 'song',
			name: 'local.wav',
			recordingId: 'file:other',
			attachedAt: '2026-09-17T00:00:00Z',
			position: 3
		};
		await run.database.mediaHandles.put(swapped);
		await listen(run, 12);
		expect(await run.mediaRepository.get('song')).toEqual(swapped);
		run.player.destroy();
	});

	it('does not restore audio detached while a checkpoint is in flight', async () => {
		const run = await playing();
		await listen(run, 4);
		await vi.advanceTimersByTimeAsync(1000);
		run.audio.currentTime = 5;
		run.audio.dispatchEvent(new Event('timeupdate'));
		await run.controller.media?.detach();
		await run.controller.flushAutosave();
		await settled(run);
		expect(await run.mediaRepository.get('song')).toBeUndefined();
		expect(await run.repository.get('song')).toBeDefined();
		run.player.destroy();
	});

	it.each([
		['pause', (run: Run) => run.player.pause()],
		['step', (run: Run) => run.player.nudge(-2)],
		['scrub', (run: Run) => run.player.seek(200)]
	])('schedules the guarded draft save with the position on %s', async (_name, act) => {
		const run = await playing();
		await listen(run, 5);
		// A scrub is throttled with progress, so the throttle has to be open for it.
		await vi.advanceTimersByTimeAsync(5000);
		const before = (await run.database.drafts.get('song'))!.storageGeneration!;
		act(run);
		// Asked of the autosave, because a flush would add the position by itself.
		expect(run.autosave.status()).toBe('scheduled');
		await run.autosave.flush();
		const after = await stored(run);
		expect(after.draft?.storageGeneration).toBe(before + 1);
		expect(after.position).toBe(run.audio.currentTime);
		run.player.destroy();
	});

	it('commits the guarded draft save on hide, even at the last checkpoint’s position', async () => {
		const run = await playing();
		await listen(run, 5);
		const before = await stored(run);
		expect(before.position).toBe(run.audio.currentTime);
		await run.controller.flushAutosave();
		const after = await stored(run);
		expect(after.draft?.storageGeneration).toBe(before.draft!.storageGeneration! + 1);
		expect(after.position).toBe(before.position);
		run.player.destroy();
	});

	it('leaves the playhead to a pending save and survives a crash after either', async () => {
		const run = await playing();
		await listen(run, 4);
		const checkpoint = vi.spyOn(run.mediaRepository, 'checkpointPosition');
		await vi.advanceTimersByTimeAsync(1000);
		run.audio.currentTime = 5;
		run.edit('[Verse]\nTyped while playing');
		run.ignores.ignore('song', 'kept');
		run.audio.dispatchEvent(new Event('timeupdate'));
		expect(checkpoint).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(250);
		await vi.waitFor(() => expect(run.controller.saveStatus).toBe('saved'));
		expect((await stored(run)).position).toBe(5);
		await listen(run, 6);
		expect(checkpoint).toHaveBeenCalledTimes(1);
		// Nothing below was flushed: this is what a killed page leaves behind.
		const recovered = await recoverStartupDraft(run.repository, run.mediaRepository);
		expect(recovered.text).toBe('[Verse]\nTyped while playing');
		expect(recovered.conversion).toBeDefined();
		expect((await run.database.draftIgnores.get('song'))?.keys).toEqual(['kept']);
		expect((await run.mediaRepository.get('song'))?.position).toBe(10);
		run.player.destroy();
	});

	it('still retries a failed draft save while audio plays', async () => {
		const run = await playing();
		vi.spyOn(run.database.drafts, 'put').mockImplementationOnce(() => {
			throw new Error('Disk refused the write');
		});
		run.edit('[Verse]\nMust not be lost');
		await vi.advanceTimersByTimeAsync(250);
		await vi.waitFor(() => expect(run.controller.saveStatus).toBe('failed'));
		await listen(run, 6);
		await vi.waitFor(() => expect(run.controller.saveStatus).toBe('saved'));
		expect((await run.repository.get('song'))?.text).toBe('[Verse]\nMust not be lost');
		run.player.destroy();
	});

	it('falls back to the guarded save when storage refuses the checkpoint', async () => {
		const run = await playing();
		const before = (await run.database.drafts.get('song'))!.storageGeneration!;
		vi.spyOn(run.mediaRepository, 'checkpointPosition').mockRejectedValueOnce(new Error('Refused'));
		await listen(run, 6);
		await vi.waitFor(async () =>
			expect((await run.database.drafts.get('song'))?.storageGeneration).toBe(before + 1)
		);
		expect((await stored(run)).position).toBeGreaterThanOrEqual(5);
		run.player.destroy();
	});
});
