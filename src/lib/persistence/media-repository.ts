import type { LyricLintDatabase } from './database.js';
import type { MediaHandleRecord } from './types.js';

function now(): string {
	return new Date().toISOString();
}

/** What a caller supplies when attaching audio; the timestamp is stamped here. */
interface MediaAttachInput {
	draftId: string;
	recordingId?: string;
	name: string;
	size?: number;
	/** Absent means `'file'`, which is what every record written before this was. */
	source?: 'file' | 'youtube' | 'spotify' | 'apple';
	videoId?: string;
	trackId?: string;
	songId?: string;
	handle?: FileSystemFileHandle;
	position?: number;
}

export interface MediaRepository {
	get(draftId: string): Promise<MediaHandleRecord | undefined>;
	attach(input: MediaAttachInput): Promise<MediaHandleRecord>;
	/**
	 * Move the remembered playhead without touching anything else on the record.
	 *
	 * A field update rather than a `put`, because this runs while audio is
	 * playing and a whole-record write would carry a stale copy of the handle
	 * back over the live one every few seconds.
	 */
	savePosition(draftId: string, position: number): Promise<void>;
	/**
	 * Record progress for a tab that owns the draft at `generation`.
	 *
	 * One transaction checks that the draft still exists at that generation and
	 * still holds this attachment, then moves the playhead alone. The draft row is
	 * read and never written, so its generation stands. False means another writer
	 * owns the draft now, and nothing was written.
	 *
	 * Optional, because a store without draft generations has nothing to check.
	 */
	checkpointPosition?(
		attachment: MediaHandleRecord,
		position: number,
		generation: number
	): Promise<boolean>;
	/**
	 * Rename the remembered source, for the one that arrives late.
	 *
	 * A file is named before it is opened; a video is an id until Google's player
	 * answers with a title. That title is what the strip and next session's
	 * reconnect control say, so it is worth the one extra field update.
	 */
	saveName(draftId: string, name: string): Promise<void>;
	detach(draftId: string): Promise<void>;
	clear(): Promise<void>;
}

/** The name and handle can change on one attachment; a new attachment changes one of these. */
function isSameAttachment(stored: MediaHandleRecord, held: MediaHandleRecord): boolean {
	return (
		stored.attachedAt === held.attachedAt &&
		stored.recordingId === held.recordingId &&
		stored.size === held.size &&
		stored.source === held.source &&
		stored.videoId === held.videoId &&
		stored.trackId === held.trackId &&
		stored.songId === held.songId
	);
}

/**
 * The attached-audio side of local storage.
 *
 * Deliberately separate from `DraftRepository`: a draft is the text, and audio
 * is a pointer at a file on the user's disk that may or may not still be there.
 * Keeping them apart is what lets the draft record stay JSON.
 */
export function createMediaRepository(database: LyricLintDatabase): MediaRepository {
	return {
		async get(draftId) {
			return await database.mediaHandles.get(draftId);
		},

		async attach({
			draftId,
			recordingId,
			name,
			size,
			source,
			videoId,
			trackId,
			songId,
			handle,
			position
		}) {
			const record: MediaHandleRecord = {
				draftId,
				name,
				attachedAt: now()
			};
			if (recordingId !== undefined) record.recordingId = recordingId;
			if (size !== undefined) record.size = size;
			if (source !== undefined) record.source = source;
			if (videoId !== undefined) record.videoId = videoId;
			if (trackId !== undefined) record.trackId = trackId;
			if (songId !== undefined) record.songId = songId;
			if (handle !== undefined) record.handle = handle;
			if (position !== undefined) record.position = position;
			await database.mediaHandles.put(record);
			return record;
		},

		async savePosition(draftId, position) {
			await database.mediaHandles.update(draftId, { position });
		},

		async checkpointPosition(attachment, position, generation) {
			const { draftId } = attachment;
			return await database.transaction('rw', database.drafts, database.mediaHandles, async () => {
				const [draft, stored] = await Promise.all([
					database.drafts.get(draftId),
					database.mediaHandles.get(draftId)
				]);
				if (!draft || (draft.storageGeneration ?? 0) !== generation) return false;
				if (!stored || !isSameAttachment(stored, attachment)) return false;
				await database.mediaHandles.update(draftId, { position });
				return true;
			});
		},

		async saveName(draftId, name) {
			await database.mediaHandles.update(draftId, { name });
		},

		async detach(draftId) {
			await database.mediaHandles.delete(draftId);
		},

		async clear() {
			await database.mediaHandles.clear();
		}
	};
}
