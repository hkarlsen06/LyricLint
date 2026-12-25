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
import { createStubPoll, createStubYouTubeApi, stubPlayerState } from './media-test-youtube.js';
import { resetAppleMusic, type AppleMusicInstance } from './media-apple.js';
import type { SpotifyPlaybackState } from './media-spotify.js';
import { setSpotifyTokens } from './spotify-auth.js';
import { createWorkbenchController } from './workbench.svelte.js';

const databases: LyricLintDatabase[] = [];
const backups: ReturnType<typeof createWorkspaceBackup>[] = [];
afterEach(async () => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	setSpotifyTokens(undefined);
	resetAppleMusic();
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

interface SetupOptions {
	linked?: boolean;
	/** Another tab or a later session over a workspace that already exists. */
	database?: LyricLintDatabase;
	player?: Partial<Parameters<typeof createMediaPlayer>[0]>;
}

async function setup(debounceMs = 60_000, options: SetupOptions = {}) {
	const database =
		options.database ?? (await openDatabase(`workbench-conflicts-${crypto.randomUUID()}`));
	if (!options.database) databases.push(database);
	const repository = createDraftRepository(database);
	const initial =
		(await repository.get('song')) ?? (await repository.create(record('[Verse]\nOriginal')));
	const feedback = createFeedbackState();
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
		feedback,
		createAudio: () => audio,
		createObjectUrl: () => 'blob:test',
		revokeObjectUrl() {},
		...options.player
	});
	const controller = createWorkbenchController({
		feedback,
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
		feedback,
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

type Run = Awaited<ReturnType<typeof setup>>;

/** Every transaction already issued has finished once these overlapping ones have. */
async function settled(run: Run) {
	await run.database.transaction(
		'rw',
		run.database.drafts,
		run.database.mediaHandles,
		async () => void (await run.database.mediaHandles.count())
	);
}

describe('playback progress through the real workbench wiring', () => {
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

	it.each([
		['types', async (run: Run) => run.edit('[Verse]\nTyped in the stale tab')],
		['pauses', async (run: Run) => run.player.pause()],
		['is hidden', async (run: Run) => void (await run.controller.flushAutosave())]
	])('keeps both tabs’ work and says so once a stale playing tab %s', async (_name, act) => {
		const stale = await playing();
		stale.edit('[Verse]\nWritten in the first tab');
		await listen(stale, 1);
		await vi.waitFor(() => expect(stale.controller.saveStatus).toBe('saved'));

		const other = await setup(250, { database: stale.database });
		await other.controller.media?.attachFile(new File(['other'], 'other.wav'));
		other.edit('[Chorus]\nWritten in the second tab');
		await other.controller.flushAutosave();
		const second = await stored(other);
		const secondMedia = await other.mediaRepository.get('song');

		await listen(stale, 12);
		expect(await stored(stale)).toEqual(second);
		expect(await stale.database.drafts.count()).toBe(1);
		expect(stale.feedback.toasts).toEqual([]);

		await act(stale);
		await vi.advanceTimersByTimeAsync(250);
		await vi.waitFor(() => expect(stale.controller.draftId).not.toBe('song'));
		await settled(stale);
		expect(await stored(stale)).toEqual(second);
		expect(await stale.mediaRepository.get('song')).toEqual(secondMedia);
		const copy = await stored(stale, stale.controller.draftId);
		expect(copy.draft?.text).toBe(stale.controller.snapshot.text);
		expect(copy.position).toBe(13);
		expect((await stale.mediaRepository.get(stale.controller.draftId))?.name).toBe('local.wav');
		expect(stale.feedback.announcement).toBe(
			'Another tab saved this draft. Your edits were saved as a separate conflict copy.'
		);
		expect(stale.feedback.toasts.map((toast) => toast.message)).toEqual([
			'Your edits were saved as a separate conflict copy.'
		]);
		// The copy is this tab's own, so its checkpoints are accepted again.
		if (stale.player.playing) {
			await listen(stale, 6);
			expect((await stored(stale, stale.controller.draftId)).position).toBeGreaterThan(13);
		}
		stale.player.destroy();
		other.player.destroy();
	});
});

/** What a service's own player does, said through the stub that stands in for it. */
interface ServiceDriver {
	player: SetupOptions['player'];
	attach(run: Run): Promise<void>;
	/** The service's player arrives, which a reconnect waits for as well. */
	arrive(run: Run): Promise<void>;
	start(at: number): void;
	/** A periodic report while the service says it is playing. */
	tick(at: number): void;
	pause(at: number): void;
	/** A position the service reports while it is already paused. */
	pausedReport(at: number): void;
	/** The service says it is waiting for data. Only YouTube has a word for that. */
	stall(): void;
	/** The service learns the title after playback has begun. */
	name(): void;
	end(length: number): void;
	/** Where the service leaves the playhead when a track ends. */
	endsAt(length: number): number;
	identity: Record<string, string>;
	title: string;
}

function youtubeDriver(): ServiceDriver {
	const api = createStubYouTubeApi();
	const poll = createStubPoll();
	const video = () => api.players.at(-1)!;
	const pausedAt = (at: number) => {
		video().currentTime = at;
		video().setState(stubPlayerState.PAUSED);
	};
	return {
		player: { loadYouTubeApi: api.load, scheduleYouTubePoll: poll.schedule },
		async attach(run) {
			await run.controller.media?.attachYouTube('https://youtu.be/dQw4w9WgXcQ');
		},
		async arrive(run) {
			const element = () =>
				Object.assign(new EventTarget(), {
					appendChild: (child: Node) => child,
					remove() {}
				}) as HTMLElement;
			vi.stubGlobal('document', { createElement: element });
			run.player.mountVideo(element());
			video().ready({ duration: 300 });
		},
		start(at) {
			video().currentTime = at;
		},
		tick(at) {
			video().currentTime = at;
			poll.advance();
		},
		pause: pausedAt,
		pausedReport: pausedAt,
		stall: () => video().setState(stubPlayerState.BUFFERING),
		name: () => video().ready({ title: 'Late title' }),
		end(length) {
			video().currentTime = length;
			video().setState(stubPlayerState.ENDED);
		},
		endsAt: (length) => length,
		identity: { source: 'youtube', videoId: 'dQw4w9WgXcQ' },
		title: 'Late title'
	};
}

function spotifyDriver(): ServiceDriver {
	const trackId = '4cOdK2wGLETKBW3PvgPWqT';
	const poll = createStubPoll();
	const listeners = new Map<string, (payload: never) => void>();
	const emit = (event: string, payload: unknown) => listeners.get(event)?.(payload as never);
	let state: SpotifyPlaybackState = { paused: true, position: 0, duration: 300_000 };
	const change = (paused: boolean, at: number) => {
		state = { ...state, paused, position: at * 1000 };
		emit('player_state_changed', state);
	};
	setSpotifyTokens({ accessToken: 'token', expiresAt: Date.now() + 3_600_000 });
	return {
		player: {
			loadSpotifySdk: async () => ({
				Player: class {
					async connect() {
						emit('ready', { device_id: 'device' });
						return true;
					}
					disconnect() {}
					addListener(event: string, listener: (payload: never) => void) {
						listeners.set(event, listener);
						return true;
					}
					getCurrentState = async () => state;
					async pause() {}
					async resume() {}
					async seek() {}
				}
			}),
			spotifyToken: async () => 'token',
			// The catalogue read is refused, so the name can only come from the player.
			spotifyRequest: (async (url: RequestInfo | URL) =>
				new Response(null, {
					status: String(url).includes('/tracks/') ? 503 : 204
				})) as typeof fetch,
			scheduleSpotifyPoll: poll.schedule
		},
		async attach(run) {
			await run.controller.media?.attachSpotify(`spotify:track:${trackId}`);
		},
		arrive: async () => {},
		start: (at) => change(false, at),
		tick(at) {
			state = { ...state, position: at * 1000 };
			poll.advance();
		},
		pause: (at) => change(true, at),
		pausedReport: (at) => change(true, at),
		stall() {},
		name() {
			state = {
				...state,
				track_window: { current_track: { name: 'Late title', artists: [{ name: 'Mul' }] } }
			};
			emit('player_state_changed', state);
		},
		end: () => change(true, 0),
		// Spotify reports the end of a track as a pause at the top of it.
		endsAt: () => 0,
		identity: { source: 'spotify', trackId },
		title: 'Mul — Late title'
	};
}

function appleDriver(): ServiceDriver {
	const songId = '1091453645';
	const listeners = new Map<string, (event: never) => void>();
	const emit = (event: string, payload: unknown) => listeners.get(event)?.(payload as never);
	const named = Promise.withResolvers<Response>();
	const music: AppleMusicInstance & { currentPlaybackTime: number } = {
		isAuthorized: true,
		storefrontId: 'no',
		currentPlaybackTime: 0,
		currentPlaybackDuration: 300,
		playbackRate: 1,
		authorize: async () => 'token',
		setQueue: async () => undefined,
		play: async () => undefined,
		pause() {},
		stop: async () => undefined,
		seekToTime: async () => undefined,
		addEventListener: (event: string, listener: (event: never) => void) =>
			void listeners.set(event, listener),
		removeEventListener: (event: string) => void listeners.delete(event)
	};
	const time = (at: number) => {
		music.currentPlaybackTime = at;
		emit('playbackTimeDidChange', { currentPlaybackTime: at, currentPlaybackDuration: 300 });
	};
	return {
		player: {
			loadMusicKit: async () => ({
				PlaybackStates: { playing: 2, paused: 3, ended: 5, waiting: 8 },
				configure: async () => music
			}),
			appleMusicRequest: (async () => (await named.promise).clone()) as typeof fetch
		},
		// Not awaited: the attach resolves with the name, which is what arrives late.
		async attach(run) {
			void run.controller.media?.attachAppleMusicSong(songId, `music.apple.com/song/${songId}`);
		},
		arrive: async () => {},
		start(at) {
			music.currentPlaybackTime = at;
			emit('playbackStateDidChange', { state: 2 });
		},
		tick: time,
		pause(at) {
			time(at);
			emit('playbackStateDidChange', { state: 3 });
		},
		pausedReport: time,
		stall: () => emit('playbackStateDidChange', { state: 8 }),
		name: () =>
			named.resolve(
				new Response(
					JSON.stringify({ data: [{ attributes: { name: 'Late title', artistName: 'Kygo' } }] })
				)
			),
		end(length) {
			time(length);
			emit('playbackStateDidChange', { state: 5 });
		},
		endsAt: (length) => length,
		identity: { source: 'apple', songId },
		title: 'Kygo — Late title'
	};
}

describe.each([
	['YouTube', youtubeDriver],
	['Spotify', spotifyDriver],
	['Apple Music', appleDriver]
])('playback progress reported by %s', (_service, createDriver) => {
	async function playing() {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		const driver = createDriver();
		const run = await setup(250, { player: driver.player });
		const checkpoints = vi.spyOn(run.mediaRepository, 'checkpointPosition');
		await driver.attach(run);
		await driver.arrive(run);
		await vi.advanceTimersByTimeAsync(1000);
		await begin(run, driver, 0);
		return { run, driver, checkpoints };
	}
	/** Playing, with nothing pending and the throttle just started. */
	async function begin(run: Run, driver: ServiceDriver, at: number) {
		run.player.play();
		driver.start(at);
		await vi.advanceTimersByTimeAsync(1000);
		await run.controller.flushAutosave();
		await vi.advanceTimersByTimeAsync(500);
		expect(run.controller.saveStatus).toBe('saved');
		expect(run.player.playing).toBe(true);
	}
	/** One report a second, at whatever position the service gives. */
	async function report(run: Run, positions: number[], send: (at: number) => void) {
		for (const at of positions) {
			await vi.advanceTimersByTimeAsync(1000);
			send(at);
			await settled(run);
		}
	}
	const from = (start: number, count: number) => Array.from({ length: count }, (_, i) => start + i);
	const row = async (run: Run) => (await run.mediaRepository.get('song'))!;
	const generation = async (run: Run) =>
		(await run.database.drafts.get('song'))!.storageGeneration!;

	it('checkpoints progress, a stall and a jump backwards without saving the draft', async () => {
		const { run, driver, checkpoints } = await playing();
		const before = await row(run);
		const saved = await generation(run);
		expect(before).toMatchObject(driver.identity);

		await report(run, from(1, 12), driver.tick);
		expect((await row(run)).position).toBeGreaterThanOrEqual(7);
		driver.stall();
		await report(run, Array(6).fill(12), driver.tick);
		expect((await row(run)).position).toBe(12);
		expect(run.player.playing).toBe(true);
		// An ad, or a listener moving the service's own playhead.
		await report(run, Array(6).fill(2), driver.tick);
		expect((await row(run)).position).toBe(2);
		await report(run, from(60, 6), driver.tick);

		const after = await row(run);
		expect(after.position).toBeGreaterThanOrEqual(60);
		expect({ ...after, position: 0 }).toEqual({ ...before, position: 0 });
		expect(await generation(run)).toBe(saved);
		expect(checkpoints.mock.calls.length).toBeGreaterThanOrEqual(5);
		expect(await Promise.all(checkpoints.mock.results.map((result) => result.value))).not.toContain(
			false
		);
		run.player.destroy();
	});

	it('saves a name that arrives during playback and keeps checkpointing after it', async () => {
		const { run, driver, checkpoints } = await playing();
		const before = await row(run);
		await report(run, from(1, 6), driver.tick);
		driver.name();
		// Longer than the debounce, and a report lands while that save is pending.
		await report(run, [7, 8], driver.tick);
		await vi.waitFor(async () => expect((await row(run)).name).toBe(driver.title));
		expect(await row(run)).toMatchObject({ ...driver.identity, attachedAt: before.attachedAt });

		const saved = await generation(run);
		checkpoints.mockClear();
		await report(run, from(9, 16), driver.tick);
		expect(checkpoints.mock.calls.length).toBeGreaterThanOrEqual(3);
		expect(await Promise.all(checkpoints.mock.results.map((result) => result.value))).not.toContain(
			false
		);
		expect((await row(run)).position).toBeGreaterThanOrEqual(20);
		expect((await row(run)).name).toBe(driver.title);
		expect(await generation(run)).toBe(saved);
		run.player.destroy();
	});

	it('takes the guarded save for a position reported while paused', async () => {
		const { run, driver, checkpoints } = await playing();
		await report(run, from(1, 3), driver.tick);
		driver.pause(3);
		await run.controller.flushAutosave();
		const saved = await generation(run);
		expect((await row(run)).position).toBe(3);
		checkpoints.mockClear();

		await vi.advanceTimersByTimeAsync(6000);
		driver.pausedReport(40);
		await vi.advanceTimersByTimeAsync(250);
		await vi.waitFor(async () => expect((await row(run)).position).toBe(40));
		expect(await generation(run)).toBeGreaterThan(saved);
		expect(checkpoints).not.toHaveBeenCalled();
		expect(await row(run)).toMatchObject(driver.identity);
		run.player.destroy();
	});

	it('saves the end of the track through the guarded save', async () => {
		const { run, driver } = await playing();
		await report(run, from(290, 8), driver.tick);
		const saved = await generation(run);
		driver.end(300);
		expect(run.player.playing).toBe(false);
		expect(run.autosave.status()).toBe('scheduled');
		await run.controller.flushAutosave();
		expect(await generation(run)).toBeGreaterThan(saved);
		expect(await row(run)).toMatchObject({ ...driver.identity, position: driver.endsAt(300) });
		run.player.destroy();
	});

	it('reconnects in a later session and checkpoints against the stored attachment', async () => {
		const { run, driver } = await playing();
		driver.name();
		await report(run, from(1, 8), driver.tick);
		await run.controller.flushAutosave();
		const before = await row(run);
		expect(before).toMatchObject({ name: driver.title, position: 8 });
		run.player.destroy();

		const later = createDriver();
		const next = await setup(250, { database: run.database, player: later.player });
		// A signed-in Spotify comes back by itself. The other two wait for the press,
		// which is not awaited because Apple Music resolves it with the late name.
		if (next.controller.media?.pendingName) void next.controller.media.reconnect();
		await vi.advanceTimersByTimeAsync(100);
		await later.arrive(next);
		later.name();
		const checkpoints = vi.spyOn(next.mediaRepository, 'checkpointPosition');
		expect(next.player.currentTime).toBe(8);
		await begin(next, later, 8);
		await report(next, from(9, 12), later.tick);
		const after = await row(next);
		expect(after.position).toBeGreaterThanOrEqual(14);
		expect({ ...after, position: 0 }).toEqual({ ...before, position: 0 });
		expect(checkpoints.mock.calls.length).toBeGreaterThanOrEqual(2);
		expect(await Promise.all(checkpoints.mock.results.map((result) => result.value))).not.toContain(
			false
		);
		next.player.destroy();
	});
});
