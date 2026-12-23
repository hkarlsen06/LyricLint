import { sampleAudio } from './audio-excerpts.js';

/**
 * Hearing what a stereo mix keeps out of the middle.
 *
 * A lead vocal is almost always mixed equally into both channels, and wide
 * backing vocals are not. Subtracting one channel from the other takes out
 * everything they share. The rest plays in both ears, raised to about the
 * loudness of the full mix.
 *
 * The result is a file of its own, played the way the song is. Nothing here may
 * route the song through Web Audio: in WebKit that puts the sound up to a second
 * from the element's clock, and lyrics are timed by that clock.
 *
 * Rules: docs/subsystems/media.md.
 */

/**
 * Decoding a whole song takes about 25 MB a minute, and five times the file on
 * top. A phone reloads a page that asks for too much, so it is asked for less.
 */
const limits = {
	computer: { seconds: 10 * 60, bytes: 150 * 1024 * 1024 },
	touch: { seconds: 7 * 60, bytes: 30 * 1024 * 1024 }
};

/** Enough of the spectrum to weigh loudness, at a fifth of the memory. */
const readingRate = 8000;

/** Everything a voice has, at three quarters of a CD's memory. */
const playingRate = 32_000;

/** Two lengths further apart than this are a file whose times the browser guessed. */
const lengthSlack = 0.1;

/** Sides this far under the mix are what a lossy codec or a worn record leaves of mono. */
const faintestSides = 30;
const mostMakeup = 24;

const decibels = (ratio: number) => 10 * Math.log10(ratio);

/** The two filters of ITU-R BS.1770, which weigh a sound the way an ear does. */
function loudnessFilter(sampleRate: number): (sample: number) => number {
	const stage = (b: number[], a: number[]) => {
		let x1 = 0;
		let x2 = 0;
		let y1 = 0;
		let y2 = 0;
		return (x: number) => {
			const y = b[0]! * x + b[1]! * x1 + b[2]! * x2 - a[0]! * y1 - a[1]! * y2;
			x2 = x1;
			x1 = x;
			y2 = y1;
			y1 = y;
			return y;
		};
	};

	let k = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
	let q = 0.7071752369554196;
	const high = 10 ** (3.999843853973347 / 20);
	const band = high ** 0.4996667741545416;
	let norm = 1 + k / q + k * k;
	const shelf = stage(
		[
			(high + (band * k) / q + k * k) / norm,
			(2 * (k * k - high)) / norm,
			(high - (band * k) / q + k * k) / norm
		],
		[(2 * (k * k - 1)) / norm, (1 - k / q + k * k) / norm]
	);

	k = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
	q = 0.5003270373238773;
	norm = 1 + k / q + k * k;
	const lowCut = stage([1, -2, 1], [(2 * (k * k - 1)) / norm, (1 - k / q + k * k) / norm]);

	return (sample) => lowCut(shelf(sample));
}

/**
 * The gain that brings the sides up to the full mix, or `undefined` for a file
 * with nothing to separate: silence, mono in two channels, or one empty channel.
 *
 * Both are weighed over the moments that have something at the sides, so a song
 * whose only wide part is its chorus is matched on the chorus.
 */
export async function sidesMakeup(
	left: Float32Array,
	right: Float32Array,
	sampleRate: number,
	/** Weigh one stretch in this many, which a whole song has enough of. */
	every = 1
): Promise<number | undefined> {
	const weighLeft = loudnessFilter(sampleRate);
	const weighRight = loudnessFilter(sampleRate);
	const weighSide = loudnessFilter(sampleRate);
	const blockLength = Math.round(sampleRate * 0.4);
	const blocks: { left: number; right: number; side: number }[] = [];
	let rested = performance.now();

	for (let start = 0; start < left.length; start += blockLength * every) {
		const end = Math.min(left.length, start + blockLength);
		const block = { left: 0, right: 0, side: 0 };
		for (let index = start; index < end; index += 1) {
			const l = left[index]!;
			const r = right[index]!;
			block.left += weighLeft(l) ** 2;
			block.right += weighRight(r) ** 2;
			// Played in both ears, so it counts twice.
			block.side += 2 * weighSide((l - r) / 2) ** 2;
		}
		blocks.push(block);
		// A long song is a tenth of a second of arithmetic; typing must not wait for it.
		if (performance.now() - rested > 8) {
			await new Promise((resolve) => setTimeout(resolve));
			rested = performance.now();
		}
	}

	const sum = (list: typeof blocks, key: 'left' | 'right' | 'side') =>
		list.reduce((total, block) => total + block[key], 0);

	const quieter = Math.min(sum(blocks, 'left'), sum(blocks, 'right'));
	const louder = Math.max(sum(blocks, 'left'), sum(blocks, 'right'));
	if (louder === 0 || decibels(quieter / louder) < -faintestSides) return undefined;

	const gate = sum(blocks, 'side') / blocks.length / 100;
	const wide = blocks.filter((block) => block.side > gate);
	const sides = sum(wide, 'side');
	if (sides === 0) return undefined;
	const under = decibels((sum(wide, 'left') + sum(wide, 'right')) / sides);
	return under > faintestSides ? undefined : 10 ** (Math.min(under, mostMakeup) / 20);
}

/**
 * Whether a file has sides worth offering, told from a few short pieces of it.
 * This runs for everyone who attaches a song, so it never decodes the whole one.
 *
 * A format that cannot be cut gets the benefit of the doubt, and the press finds out.
 */
export async function findSides(file: Blob, seconds: number): Promise<boolean> {
	const touch = globalThis.matchMedia?.('(pointer: coarse)').matches;
	const most = touch ? limits.touch : limits.computer;
	if (file.size === 0 || file.size > most.bytes || !(seconds <= most.seconds)) return false;
	try {
		const sample = await sampleAudio(file, seconds);
		if (!sample) return false;
		const { channels = 2, length = seconds, pieces, opening } = sample;
		// Surround has a channel of its own for the voice, and the two at the front are not a mix.
		if (channels !== 2 || Math.abs(length - seconds) > lengthSlack) return false;
		if (pieces.length === 0) return true;

		let decoded = 0;
		for (const piece of pieces) {
			const reader = new OfflineAudioContext(2, 1, readingRate);
			try {
				const audio = await reader.decodeAudioData(await piece.arrayBuffer());
				if (audio.numberOfChannels !== 2) return false;
				decoded += 1;
				const [left, right] = [audio.getChannelData(0), audio.getChannelData(1)];
				if ((await sidesMakeup(left, right, audio.sampleRate)) !== undefined) return true;
			} catch {
				// One piece in many is cut in a place its decoder will not start from.
			}
		}
		return decoded > 0 && opening === true;
	} catch {
		return false;
	}
}

/** Loudest sample the makeup may reach, as a share of full scale. */
const ceiling = 0.7;
/** How fast the limiter lets go, and how far ahead of a peak it starts, in seconds. */
const release = 0.1;
const attack = 0.0015;

/**
 * The sides as a WAV: one channel, because both ears hear the same thing.
 *
 * `left` and `right` are overwritten. A long song is already the most memory
 * this page ever holds, so the work is done in the arrays it came in. Stops with
 * `undefined` once nobody wants it.
 */
export async function sidesFile(
	left: Float32Array,
	right: Float32Array,
	sampleRate: number,
	makeup: number,
	wanted: () => boolean = () => true
): Promise<Blob | undefined> {
	let rested = performance.now();
	const rest = async () => {
		if (performance.now() - rested < 8) return;
		await new Promise((resolve) => setTimeout(resolve));
		rested = performance.now();
	};
	const stretch = 32_768;
	const { length } = left;

	// Forward for how far each sample has to come down, letting go slowly.
	const letGo = 1 - Math.exp(-1 / (release * sampleRate));
	let gain = 1;
	for (let start = 0; start < length; start += stretch) {
		const end = Math.min(length, start + stretch);
		for (let index = start; index < end; index += 1) {
			const sample = (makeup * (left[index]! - right[index]!)) / 2;
			const allowed = Math.min(1, ceiling / Math.max(Math.abs(sample), 1e-9));
			gain = Math.min(allowed, gain + (1 - gain) * letGo);
			left[index] = sample;
			right[index] = gain;
		}
		await rest();
		if (!wanted()) return undefined;
	}

	// And backward, so that it is already down when the peak arrives.
	const samples = new Int16Array(length);
	const reach = 1 - Math.exp(-1 / (attack * sampleRate));
	gain = 1;
	for (let end = length; end > 0; end -= stretch) {
		const start = Math.max(0, end - stretch);
		for (let index = end - 1; index >= start; index -= 1) {
			gain = Math.min(right[index]!, gain + (1 - gain) * reach);
			samples[index] = Math.round(left[index]! * gain * 32_767);
		}
		await rest();
		if (!wanted()) return undefined;
	}

	const header = new DataView(new ArrayBuffer(44));
	const text = (at: number, value: string) => {
		for (let index = 0; index < value.length; index += 1)
			header.setUint8(at + index, value.charCodeAt(index));
	};
	text(0, 'RIFF');
	header.setUint32(4, 36 + samples.byteLength, true);
	text(8, 'WAVEfmt ');
	header.setUint32(16, 16, true);
	header.setUint16(20, 1, true);
	header.setUint16(22, 1, true);
	header.setUint32(24, sampleRate, true);
	header.setUint32(28, sampleRate * 2, true);
	header.setUint16(32, 2, true);
	header.setUint16(34, 16, true);
	text(36, 'data');
	header.setUint32(40, samples.byteLength, true);
	return new Blob([header, samples], { type: 'audio/wav' });
}

/**
 * Make the sides of a file, or answer `none` for one that turns out to have
 * nothing there. `undefined` is that nobody wants them any more: a browser's
 * decoder cannot be stopped, so the question is asked when it is done, and
 * somebody may want them again by then.
 */
export async function makeSides(
	file: Blob,
	seconds: number,
	wanted?: () => boolean
): Promise<Blob | 'none' | undefined> {
	const reader = new OfflineAudioContext(2, 1, playingRate);
	const audio = await reader.decodeAudioData(await file.arrayBuffer());
	if (wanted?.() === false) return undefined;
	// The sides are placed by the decoder's times and the song by the player's.
	if (audio.numberOfChannels !== 2 || Math.abs(audio.duration - seconds) > lengthSlack)
		return 'none';
	const [left, right] = [audio.getChannelData(0), audio.getChannelData(1)];
	const makeup = await sidesMakeup(left, right, audio.sampleRate, seconds > 60 ? 4 : 1);
	if (makeup === undefined) return 'none';
	return sidesFile(left, right, audio.sampleRate, makeup, wanted);
}
