/**
 * What an audio file says about itself for the price of a few small reads.
 *
 * Decoding a song takes several hundred megabytes for a moment, and that is too
 * much to ask of everyone who attaches one just to learn whether it is in
 * stereo. So this reads the header, and cuts out short pieces that a browser can
 * decode on their own.
 *
 * Rules: docs/subsystems/media.md.
 */

interface AudioSample {
	/** As the file declares it. `undefined` where the format is not one read here. */
	channels?: number;
	/** In seconds, where the file says so itself and players are known to guess. */
	length?: number;
	/** Short stretches, each a file. Empty where none can be cut. */
	pieces: Blob[];
	/** The pieces are from the opening alone, which need not be like the rest. */
	opening?: true;
}

const places = [0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92];
const pieceSeconds = 1.2;

async function read(file: Blob, from: number, length: number): Promise<DataView> {
	return new DataView(await file.slice(Math.max(0, from), from + length).arrayBuffer());
}

function text(view: DataView, at: number, length = 4): string {
	if (at + length > view.byteLength) return '';
	return String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + at, length));
}

/** Uncompressed: the format as it stands, around a shorter run of samples. */
async function readWav(file: Blob): Promise<AudioSample> {
	let format: DataView | undefined;
	for (let at = 12; at < file.size;) {
		const head = await read(file, at, 8);
		if (head.byteLength < 8) break;
		const size = head.getUint32(4, true);
		if (text(head, 0) === 'fmt ') format = await read(file, at + 8, size);
		if (text(head, 0) === 'data' && format) {
			const known = format;
			const bytesPerSecond = known.getUint32(8, true);
			const frame = known.getUint16(12, true);
			const from = at + 8;
			const whole = Math.min(size, file.size - from);
			const length = Math.floor((pieceSeconds * bytesPerSecond) / frame) * frame;
			const pieces = places.map((place) => {
				const start = from + Math.floor((place * whole) / frame) * frame;
				const samples = file.slice(start, Math.min(start + length, from + whole));
				const header = new DataView(new ArrayBuffer(28 + known.byteLength));
				const write = (offset: number, value: string) => {
					for (let index = 0; index < value.length; index += 1)
						header.setUint8(offset + index, value.charCodeAt(index));
				};
				write(0, 'RIFF');
				header.setUint32(4, header.byteLength - 8 + samples.size, true);
				write(8, 'WAVEfmt ');
				header.setUint32(16, known.byteLength, true);
				for (let index = 0; index < known.byteLength; index += 1)
					header.setUint8(20 + index, known.getUint8(index));
				write(20 + known.byteLength, 'data');
				header.setUint32(24 + known.byteLength, samples.size, true);
				return new Blob([header, samples]);
			});
			return { channels: known.getUint16(2, true), pieces };
		}
		at += 8 + size + (size % 2);
	}
	return { pieces: [] };
}

/**
 * Cut from the start of one frame to the start of another, told by the bytes
 * every frame of this file opens with. A false match only costs its own piece.
 */
async function cutAtFrames(
	file: Blob,
	from: number,
	seconds: number,
	opens: (view: DataView, at: number) => boolean,
	header: BlobPart[] = []
): Promise<Blob[]> {
	const length = Math.max(32_768, Math.ceil((pieceSeconds * (file.size - from)) / seconds));
	const pieces: Blob[] = [];
	for (const place of places) {
		const start = Math.floor(from + place * (file.size - from));
		const view = await read(file, start, length);
		const last = view.byteLength - 4;
		let first = 0;
		while (first < last && !opens(view, first)) first += 1;
		let end = last;
		while (end > first && !opens(view, end)) end -= 1;
		if (end > first) pieces.push(new Blob([...header, file.slice(start + first, start + end)]));
	}
	return pieces;
}

async function readMp3(file: Blob, from: number, seconds: number): Promise<AudioSample> {
	const head = await read(file, from, 4);
	const kind = head.getUint16(0);
	const rate = head.getUint8(2) & 0x0c;
	return {
		channels: head.getUint8(3) >> 6 === 3 ? 1 : 2,
		pieces: await cutAtFrames(
			file,
			from,
			seconds,
			(view, at) => view.getUint16(at) === kind && (view.getUint8(at + 2) & 0x0c) === rate
		)
	};
}

async function readFlac(file: Blob, from: number, seconds: number): Promise<AudioSample> {
	// `fLaC`, and the one block of metadata a decoder needs, marked as the last.
	const header = new Uint8Array(await file.slice(from, from + 42).arrayBuffer());
	if (header.length < 42) return { pieces: [] };
	header[4] = 0x80;
	const channels = ((header[20]! >> 1) & 7) + 1;
	// The pieces are shorter than it says, and zero is `unknown`.
	header[21]! &= 0xf0;
	header.fill(0, 22, 26);

	let at = from + 4;
	for (let last = false; !last;) {
		const block = await read(file, at, 4);
		if (block.byteLength < 4) return { channels, pieces: [] };
		last = block.getUint8(0) >= 0x80;
		at += 4 + (block.getUint32(0) & 0xffffff);
	}
	const frame = await read(file, at, 4);
	if (frame.byteLength < 4) return { channels, pieces: [] };
	const opening = frame.getUint32(0) >>> 8;
	return {
		channels,
		pieces: await cutAtFrames(
			file,
			at,
			seconds,
			(view, index) => view.getUint32(index) >>> 8 === opening,
			[header]
		)
	};
}

async function readOgg(file: Blob, seconds: number): Promise<AudioSample> {
	const head = await read(file, 0, 128);
	const body = 27 + head.getUint8(26);
	const opus = text(head, body, 8) === 'OpusHead';
	if (!opus && text(head, body + 1, 6) !== 'vorbis') return { pieces: [] };
	const rate = opus ? 48_000 : head.getUint32(body + 12, true);

	// The last page is stamped with the length, which a player may only estimate.
	const tail = await read(file, file.size - 65_536, 65_536);
	let last = tail.byteLength - 14;
	while (last >= 0 && text(tail, last) !== 'OggS') last -= 1;
	const stamp = last < 0 ? undefined : Number(tail.getBigUint64(last + 6, true));
	return {
		channels: head.getUint8(body + (opus ? 9 : 11)),
		...(stamp !== undefined && {
			length: (stamp - (opus ? head.getUint16(body + 10, true) : 0)) / rate
		}),
		pieces: [file.slice(0, Math.ceil((20 * file.size) / seconds))],
		opening: true
	};
}

interface Box {
	type: string;
	from: number;
	to: number;
}

function boxes(view: DataView, from = 0, to = view.byteLength): Box[] {
	const found: Box[] = [];
	for (let at = from; at + 8 <= to;) {
		const size = view.getUint32(at) || to - at;
		if (size < 8) break;
		found.push({ type: text(view, at + 4), from: at + 8, to: Math.min(to, at + size) });
		at += size;
	}
	return found;
}

function inside(view: DataView, box: Box | undefined, ...path: string[]): Box | undefined {
	return path.reduce<Box | undefined>(
		(outer, type) => outer && boxes(view, outer.from, outer.to).find((box) => box.type === type),
		box
	);
}

/** What the two bytes at the end of an `esds` box say, as an ADTS header would. */
function aacFormat(view: DataView, entry: Box) {
	let at = entry.from;
	while (at < entry.to && text(view, at) !== 'esds') at += 1;
	at += 8;
	const descriptor = (tag: number): boolean => {
		if (at + 2 > entry.to || view.getUint8(at) !== tag) return false;
		at += 1;
		while (at < entry.to && view.getUint8(at) >= 0x80) at += 1;
		at += 1;
		return true;
	};
	if (!descriptor(3)) return undefined;
	at += 3;
	if (!descriptor(4)) return undefined;
	at += 13;
	if (!descriptor(5) || at + 4 > entry.to) return undefined;
	const bits = view.getUint32(at);
	const kind = bits >>> 27;
	// The extended kinds name what they are built on a few bits later.
	const extended = kind === 5 || kind === 29;
	const base = extended ? (bits >>> 10) & 31 : kind;
	const rate = (bits >>> 23) & 15;
	const channels = (bits >>> 19) & 15;
	if (base < 1 || base > 4 || rate > 12) return undefined;
	return { base, rate, channels, heard: kind === 29 && channels === 1 ? 2 : channels };
}

async function readMp4(file: Blob, seconds: number): Promise<AudioSample> {
	let movie: DataView | undefined;
	for (let at = 0; at < file.size && !movie;) {
		const head = await read(file, at, 16);
		if (head.byteLength < 8) break;
		let size = head.getUint32(0);
		if (size === 1 && head.byteLength === 16) size = Number(head.getBigUint64(8));
		if (size === 0) size = file.size - at;
		if (size < 8) break;
		if (text(head, 4) === 'moov' && size < 16_000_000) movie = await read(file, at + 8, size - 8);
		at += size;
	}
	if (!movie) return { pieces: [] };
	const view = movie;
	const media = boxes(view)
		.filter((box) => box.type === 'trak')
		.map((box) => inside(view, box, 'mdia'))
		.find((box) => {
			const handler = inside(view, box, 'hdlr');
			return handler && text(view, handler.from + 8) === 'soun';
		});
	const table = inside(view, media, 'minf', 'stbl');
	const [entries, sizes, runs, chunks, farChunks] = ['stsd', 'stsz', 'stsc', 'stco', 'co64'].map(
		(type) => inside(view, table, type)
	);
	const entry = entries && boxes(view, entries.from + 8, entries.to)[0];
	if (!entry) return { pieces: [] };
	const declared = view.getUint16(entry.from + 16);
	const offsets = chunks ?? farChunks;
	const format = entry.type === 'mp4a' ? aacFormat(view, entry) : undefined;
	if (!format || !sizes || !runs || !offsets) return { channels: declared, pieces: [] };

	// Where each packet of sound is: packets lie in chunks, and `stsc` says how many.
	const same = view.getUint32(sizes.from + 4);
	const count = view.getUint32(sizes.from + 8);
	const packets: { at: number; size: number }[] = [];
	const runCount = view.getUint32(runs.from + 4);
	const chunkCount = view.getUint32(offsets.from + 4);
	for (let chunk = 0, run = 0; chunk < chunkCount && packets.length < count; chunk += 1) {
		while (run + 1 < runCount && view.getUint32(runs.from + 8 + 12 * (run + 1)) <= chunk + 1)
			run += 1;
		let at = chunks
			? view.getUint32(offsets.from + 8 + 4 * chunk)
			: Number(view.getBigUint64(offsets.from + 8 + 8 * chunk));
		const holds = view.getUint32(runs.from + 12 + 12 * run);
		for (let index = 0; index < holds && packets.length < count; index += 1) {
			const size = same || view.getUint32(sizes.from + 12 + 4 * packets.length);
			packets.push({ at, size });
			at += size;
		}
	}

	const run = Math.ceil((pieceSeconds * packets.length) / seconds);
	const pieces = places.map((place) => {
		const first = Math.floor(place * packets.length);
		return new Blob(
			packets.slice(first, first + run).flatMap(({ at, size }) => {
				const length = size + 7;
				const header = Uint8Array.of(
					0xff,
					0xf1,
					((format.base - 1) << 6) | (format.rate << 2) | (format.channels >> 2),
					((format.channels & 3) << 6) | (length >> 11),
					(length >> 3) & 0xff,
					((length & 7) << 5) | 0x1f,
					0xfc
				);
				return [header, file.slice(at, at + size)];
			}),
			{ type: 'audio/aac' }
		);
	});
	return { channels: format.heard || declared, pieces };
}

/**
 * Read a few places of a file that plays for `seconds`. `undefined` is a file
 * whose times a player can only guess at: AAC without a container around it.
 */
export async function sampleAudio(file: Blob, seconds: number): Promise<AudioSample | undefined> {
	let head = await read(file, 0, 12);
	if (head.byteLength < 12) return undefined;
	if (text(head, 0) === 'RIFF' && text(head, 8) === 'WAVE') return readWav(file);
	if (text(head, 0) === 'OggS') return readOgg(file, seconds);
	if (text(head, 4) === 'ftyp') return readMp4(file, seconds);

	let from = 0;
	if (text(head, 0, 3) === 'ID3') {
		from = 10;
		for (let index = 0; index < 4; index += 1) from += head.getUint8(6 + index) << (21 - 7 * index);
		head = await read(file, from, 4096);
	}
	if (text(head, 0) === 'fLaC') return readFlac(file, from, seconds);
	for (let at = 0; at + 4 <= head.byteLength; at += 1) {
		if ((head.getUint16(at) & 0xffe0) !== 0xffe0) continue;
		const layer = (head.getUint8(at + 1) >> 1) & 3;
		return layer === 0 ? undefined : readMp3(file, from + at, seconds);
	}
	return { pieces: [] };
}
