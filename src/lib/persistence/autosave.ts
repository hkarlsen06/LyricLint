import { randomId } from '../core/random-id.js';
import {
	copyCompareBaseline,
	copyConversionFields,
	copySectionLinks,
	copyUnclearMarks
} from './copy.js';
import type {
	AutosaveController,
	AutosaveOptions,
	AutosaveSnapshot,
	AutosaveStatus,
	DraftRecord,
	DraftRepository,
	DraftSaveResult,
	DraftSaveSideRecords,
	DepartureSnapshot
} from './types.js';

const DEFAULT_DEBOUNCE_MS = 250;

interface PendingSave {
	order: number;
	revision: number;
	draft: DraftRecord;
	generation: number;
	retainedFailure: boolean;
	sideRecords?: DraftSaveSideRecords;
}

function copySnapshot(snapshot: AutosaveSnapshot): DraftRecord {
	const { draft } = snapshot;
	const copy: DraftRecord = {
		id: draft.id,
		title: draft.title,
		text: draft.text,
		language: draft.language,
		performers: draft.performers.map((performer) => ({
			id: performer.id,
			displayName: performer.displayName,
			normalizedKey: performer.normalizedKey,
			aliases: [...performer.aliases],
			colorId: performer.colorId,
			order: performer.order
		})),
		createdAt: draft.createdAt,
		updatedAt: draft.updatedAt,
		ruleSetVersion: draft.ruleSetVersion
	};

	if (draft.geniusUrl !== undefined) {
		copy.geniusUrl = draft.geniusUrl;
	}

	if (draft.originalText !== undefined) {
		copy.originalText = draft.originalText;
	}

	if (draft.editorSelection !== undefined) {
		copy.editorSelection = {
			anchor: draft.editorSelection.anchor,
			head: draft.editorSelection.head
		};
	}

	if (draft.lineAnchors !== undefined) {
		copy.lineAnchors = draft.lineAnchors.map((anchor) => ({
			line: anchor.line,
			time: anchor.time
		}));
	}

	const unclearMarks = copyUnclearMarks(draft.unclearMarks);
	if (unclearMarks) copy.unclearMarks = unclearMarks;

	if (draft.sectionLinks !== undefined) {
		copy.sectionLinks = copySectionLinks(draft.sectionLinks);
	}

	if (draft.compareBaseline !== undefined) {
		copy.compareBaseline = copyCompareBaseline(draft.compareBaseline);
	}
	copy.storageGeneration = draft.storageGeneration;
	copy.storageWriteId = draft.storageWriteId;
	copyConversionFields(draft, copy);

	return copy;
}

/**
 * Create a debounced local autosave controller.
 *
 * Writes are serialized. If a newer snapshot arrives while an older write is
 * in flight, the newer write runs after it, so the older completion cannot
 * become the final durable state.
 */
export function createAutosaveController(
	// Saving is the whole of what this asks of a repository, and saying so is what
	// lets a test drive the real controller against a repository double.
	repository: Pick<DraftRepository, 'save' | 'compareAndSave'>,
	options: AutosaveOptions = {}
): AutosaveController {
	const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
	let nextOrder = 0;
	const pending = new Map<string, PendingSave>();
	const suspensions = new Set<Map<string, { save: PendingSave; resumeGeneration: number }>>();
	const suspensionScopes = new Map<
		Map<string, { save: PendingSave; resumeGeneration: number }>,
		string | undefined
	>();
	const timers = new Map<string, ReturnType<typeof setTimeout>>();
	const latestRevision = new Map<string, number>();
	const generations = new Map<string, number>();
	const committedGenerations = new Map<string, number>();
	const savedListeners = new Set<(result: DraftSaveResult) => void>();
	let drainQueue = Promise.resolve();
	let isSaving = false;
	let inFlight: PendingSave | undefined;
	let checkpointWritten = false;
	const checkpoint = (): boolean => {
		if (!options.checkpoint) return pending.size === 0 && !inFlight;
		try {
			const latest = new Map<string, DepartureSnapshot>();
			const saves = [...(inFlight ? [inFlight] : []), ...pending.values()]
				.filter((save) => generationFor(save.draft.id) === save.generation)
				.sort((a, b) => a.order - b.order);
			for (const save of saves) {
				const previous = latest.get(save.draft.id);
				const draft = {
					...save.draft,
					storageGeneration: Math.max(
						committedGenerations.get(save.draft.id) ?? 0,
						save.draft.storageGeneration ?? 0
					)
				};
				const snapshot: DepartureSnapshot = { draft, sideRecords: save.sideRecords };
				if (previous?.draft.storageWriteId)
					snapshot.precedingWrite = {
						id: previous.draft.storageWriteId,
						generation: previous.draft.storageGeneration ?? 0
					};
				latest.set(draft.id, snapshot);
			}
			const snapshots = [...latest.values()];
			if (snapshots.length === 0 && !checkpointWritten) return true;
			options.checkpoint.write(snapshots);
			checkpointWritten = snapshots.length > 0;
			return true;
		} catch {
			options.onCheckpointFailure?.();
			return false;
		}
	};
	let lastSettledStatus: Extract<AutosaveStatus, 'idle' | 'saved'> = 'idle';
	let currentStatus: AutosaveStatus = 'idle';

	const setStatus = (status: AutosaveStatus) => {
		if (currentStatus !== status) {
			currentStatus = status;
			options.onStatusChange?.(status);
		}
	};

	const refreshStatus = () => {
		if (isSaving) {
			setStatus('saving');
		} else if ([...pending.values()].some((save) => !save.retainedFailure)) {
			setStatus('scheduled');
		} else if (pending.size > 0) {
			setStatus('failed');
		} else {
			setStatus(lastSettledStatus);
		}
	};

	const clearDraftTimer = (draftId: string) => {
		const timer = timers.get(draftId);
		if (timer !== undefined) {
			clearTimeout(timer);
			timers.delete(draftId);
		}
	};

	const clearAllTimers = () => {
		for (const timer of timers.values()) {
			clearTimeout(timer);
		}
		timers.clear();
	};

	const generationFor = (draftId: string) => generations.get(draftId) ?? 0;

	const drainOnce = async (draftId?: string): Promise<void> => {
		const attemptedOrders = new Set<number>();

		while (true) {
			const save = [...pending.values()]
				.filter(
					(candidate) =>
						(draftId === undefined || candidate.draft.id === draftId) &&
						!attemptedOrders.has(candidate.order)
				)
				.sort((left, right) => left.order - right.order)[0];

			if (save === undefined) {
				return;
			}

			attemptedOrders.add(save.order);
			const saveDraftId = save.draft.id;
			if (pending.get(saveDraftId) !== save) {
				continue;
			}

			pending.delete(saveDraftId);
			clearDraftTimer(saveDraftId);

			// A queued write may not outlive the draft it was scheduled for: a save
			// whose generation has moved on belongs to a draft that has since been
			// deleted or discarded, and putting it back recreates the row the
			// delete removed. `cancelDraft` drops the pending entry as well, so
			// today this is the second gate on one fact rather than the only one.
			// It is what keeps the invariant true of any write picked up before it
			// is issued, which is the shape a queue acquires by accident.
			if (generationFor(saveDraftId) !== save.generation) {
				continue;
			}

			isSaving = true;
			inFlight = save;
			save.draft.storageGeneration = Math.max(
				committedGenerations.get(saveDraftId) ?? 0,
				save.draft.storageGeneration ?? 0
			);
			refreshStatus();

			try {
				if (repository.compareAndSave) {
					const result = await repository.compareAndSave(
						save.draft,
						Math.max(committedGenerations.get(saveDraftId) ?? 0, save.draft.storageGeneration ?? 0),
						save.sideRecords
					);
					committedGenerations.set(result.draft.id, result.draft.storageGeneration ?? 0);
					if (result.conflicted) {
						const redirect = (next: PendingSave) => {
							next.draft.id = result.draft.id;
							if (next.sideRecords?.media) next.sideRecords.media.draftId = result.draft.id;
							next.draft.title = result.draft.title;
							next.draft.createdAt = result.draft.createdAt;
							next.draft.storageGeneration = result.draft.storageGeneration;
							next.generation = generationFor(result.draft.id);
						};
						const next = pending.get(saveDraftId);
						if (next) {
							pending.delete(saveDraftId);
							clearDraftTimer(saveDraftId);
							redirect(next);
							latestRevision.set(result.draft.id, next.revision);
							pending.set(result.draft.id, next);
							void enqueueDrain(result.draft.id);
						}
						for (const suspended of suspensions) {
							const recovery = suspended.get(saveDraftId);
							// A later cancellation owns the decision to discard this work.
							if (!recovery || generationFor(saveDraftId) !== recovery.resumeGeneration) continue;
							suspended.delete(saveDraftId);
							redirect(recovery.save);
							recovery.resumeGeneration = generationFor(result.draft.id);
							suspended.set(result.draft.id, recovery);
						}
					}
					for (const listener of savedListeners) listener(result);
				} else {
					await repository.save(save.draft);
				}
				if (generationFor(saveDraftId) === save.generation) {
					lastSettledStatus = 'saved';
				}
			} catch {
				const current = pending.get(saveDraftId);
				const sameGeneration = generationFor(saveDraftId) === save.generation;

				// A failed snapshot is retained only when no later accepted schedule
				// (and therefore no newer order/revision) exists for this draft.
				if (sameGeneration && current === undefined) {
					pending.set(saveDraftId, {
						...save,
						retainedFailure: true
					});
				}
			} finally {
				isSaving = false;
				inFlight = undefined;
				if (checkpointWritten) checkpoint();
				refreshStatus();
			}
		}
	};

	const enqueueDrain = (draftId?: string): Promise<void> => {
		const drain = drainQueue.then(() => drainOnce(draftId));
		drainQueue = drain.catch(() => {});
		return drain;
	};

	function cancellationRecovery(draftId?: string, tracked = false) {
		const canceled = new Map<string, { save: PendingSave; resumeGeneration: number }>();
		for (const save of [inFlight, ...pending.values()]) {
			if (!save || (draftId !== undefined && save.draft.id !== draftId)) continue;
			if (generationFor(save.draft.id) !== save.generation) continue;
			canceled.set(save.draft.id, {
				resumeGeneration: save.generation + 1,
				save: {
					...save,
					draft: copySnapshot(save),
					sideRecords: save.sideRecords
						? {
								...save.sideRecords,
								ignoredDiagnostics: save.sideRecords.ignoredDiagnostics
									? [...save.sideRecords.ignoredDiagnostics]
									: undefined,
								media: save.sideRecords.media
									? { ...save.sideRecords.media }
									: save.sideRecords.media
							}
						: undefined
				}
			});
		}
		if (tracked) {
			suspensions.add(canceled);
			suspensionScopes.set(canceled, draftId);
		}
		const discard = () => {
			suspensions.delete(canceled);
			suspensionScopes.delete(canceled);
			canceled.clear();
		};
		const resume = (onlySurvivors: boolean) => {
			const saves = [...canceled.entries()];
			discard();
			for (const [id, { save, resumeGeneration }] of saves) {
				if (onlySurvivors && (draftId === undefined || id === draftId)) continue;
				if (
					generationFor(id) !== resumeGeneration ||
					(!tracked && latestRevision.has(id)) ||
					pending.has(id)
				)
					continue;
				controller.schedule(save);
			}
		};
		return {
			ready: drainQueue,
			discard: () => {
				resume(true);
				if (checkpointWritten) checkpoint();
			},
			restore: () => resume(false)
		};
	}

	const controller: AutosaveController = {
		checkpoint() {
			if (suspensionScopes.size > 0) {
				options.onCheckpointFailure?.();
				return false;
			}
			return checkpoint();
		},
		suspend(draftId) {
			const recovery = cancellationRecovery(draftId, true);
			if (draftId === undefined) controller.cancel();
			else controller.cancelDraft?.(draftId);
			return recovery;
		},
		subscribeSaved(listener) {
			savedListeners.add(listener);
			return () => savedListeners.delete(listener);
		},
		schedule(snapshot) {
			const draftId = snapshot.draft.id;
			const existing = pending.get(draftId);
			const newestAcceptedRevision = latestRevision.get(draftId);

			/**
			 * Revisions are ordered only within a draft. A retained failed save may
			 * be replaced by any incoming revision, which treats that schedule as a
			 * new generation; otherwise lower revisions are ignored.
			 */
			if (
				existing?.retainedFailure !== true &&
				newestAcceptedRevision !== undefined &&
				snapshot.revision < newestAcceptedRevision
			) {
				return;
			}

			const order = ++nextOrder;
			latestRevision.set(draftId, snapshot.revision);
			const next: PendingSave = {
				order,
				revision: snapshot.revision,
				draft: copySnapshot(snapshot),
				generation: generationFor(draftId),
				retainedFailure: false
			};
			if (snapshot.sideRecords !== undefined) {
				const sideRecords: DraftSaveSideRecords = {};
				if (snapshot.sideRecords.ignoredDiagnostics !== undefined)
					sideRecords.ignoredDiagnostics = [...snapshot.sideRecords.ignoredDiagnostics];
				if (snapshot.sideRecords.media !== undefined)
					sideRecords.media =
						snapshot.sideRecords.media === null ? null : { ...snapshot.sideRecords.media };
				next.sideRecords = sideRecords;
			}
			next.draft.storageWriteId = randomId();
			const suspension = [...suspensionScopes].find(
				([, scope]) => scope === undefined || scope === draftId
			)?.[0];
			// An accepted edit of a surviving fork owns its state even if a new
			// editor session restarted its revision counter, or the save already landed.
			for (const held of suspensions) {
				if (held !== suspension) held.delete(draftId);
			}
			if (suspension) {
				suspension.set(draftId, { save: next, resumeGeneration: next.generation });
				clearDraftTimer(draftId);
				return;
			}
			pending.set(draftId, next);
			if (checkpointWritten) checkpoint();
			refreshStatus();

			clearDraftTimer(draftId);
			const timer = setTimeout(() => {
				if (timers.get(draftId) === timer) {
					timers.delete(draftId);
				}
				void enqueueDrain(draftId);
			}, debounceMs);
			timers.set(draftId, timer);
		},

		async flush() {
			clearAllTimers();
			await enqueueDrain();
		},

		cancel() {
			const restore = cancellationRecovery();
			clearAllTimers();
			const knownDraftIds = new Set([
				...pending.keys(),
				...latestRevision.keys(),
				...generations.keys(),
				...[...suspensions].flatMap((suspended) => [...suspended.keys()])
			]);
			pending.clear();
			latestRevision.clear();
			committedGenerations.clear();
			for (const draftId of knownDraftIds) {
				generations.set(draftId, generationFor(draftId) + 1);
			}
			if (checkpointWritten) checkpoint();
			lastSettledStatus = 'idle';
			refreshStatus();
			return restore.restore;
		},

		cancelDraft(draftId) {
			const restore = cancellationRecovery(draftId);
			clearDraftTimer(draftId);
			pending.delete(draftId);
			latestRevision.delete(draftId);
			committedGenerations.delete(draftId);
			generations.set(draftId, generationFor(draftId) + 1);
			if (checkpointWritten) checkpoint();
			if (pending.size === 0) {
				lastSettledStatus = 'idle';
			}
			refreshStatus();
			return restore.restore;
		},

		/**
		 * Forget the revision high-water mark for a draft that has just been
		 * loaded into the editor.
		 *
		 * Revisions count from zero within one editor session, and reopening a
		 * draft mounts a fresh editor that starts over at zero, so a draft opened
		 * twice in one session came back carrying the previous visit's mark, and
		 * `schedule` dropped every save until the new session out-typed the old
		 * one. A sync run never does: an anchor tap changes no text and therefore
		 * never advances the revision, so a reopened draft's whole timing pass was
		 * written nowhere.
		 *
		 * Deliberately not `cancelDraft`, which bumps the generation as well: that
		 * would also discard a retained failed save whose text is newer than the
		 * record being read back.
		 */
		noteDraftLoaded(draftId) {
			latestRevision.delete(draftId);
			committedGenerations.delete(draftId);
		},

		status() {
			return currentStatus;
		}
	};
	return controller;
}
