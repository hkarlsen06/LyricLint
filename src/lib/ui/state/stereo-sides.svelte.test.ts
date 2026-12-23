import { describe, expect, it, vi } from 'vitest';
import { findSides, makeSides, sidesFile, sidesMakeup } from './stereo-sides.js';

// Needs a browser for its decoder; nothing here makes a sound.
const rate = 44_100;
const seconds = 4;
const length = rate * seconds;

/** A buzz with a voice's overtones, coming and going like syllables. */
function voice(pitch: number, level: number): Float32Array {
	return Float32Array.from({ length }, (_, index) => {
		const time = index / rate;
		let sample = 0;
		for (let harmonic = 1; harmonic <= 12; harmonic += 1)
			sample += Math.sin(2 * Math.PI * pitch * harmonic * time) / harmonic;
		return level * sample * Math.sin(Math.PI * 3 * time) ** 2;
	});
}

const silence = new Float32Array(length);
const lead = voice(140, 0.25);
const backing = voice(233, 0.06);
const mix = (a: Float32Array, b: Float32Array, by = 1) => a.map((sample, i) => sample + by * b[i]!);

function level(samples: Float32Array, from = 0, to = seconds): number {
	const part = samples.subarray(from * rate, to * rate);
	return 10 * Math.log10(part.reduce((sum, sample) => sum + sample * sample, 1e-20) / part.length);
}

/** What `sidesFile` writes, read back as samples. */
async function sidesOf(left: Float32Array, right: Float32Array, makeup: number) {
	const file = await sidesFile(left.slice(), right.slice(), rate, makeup);
	return Float32Array.from(
		new Int16Array(await file!.slice(44).arrayBuffer()),
		(sample) => sample / 32_767
	);
}

function wav(...channels: Float32Array[]): File {
	const samples = Int16Array.from(
		{ length: channels[0]!.length * channels.length },
		(_, i) => channels[i % channels.length]![Math.floor(i / channels.length)]! * 32_767
	);
	const head = new DataView(new ArrayBuffer(44));
	const text = (at: number, value: string) =>
		[...value].forEach((letter, i) => head.setUint8(at + i, letter.charCodeAt(0)));
	text(0, 'RIFF');
	head.setUint32(4, 36 + samples.byteLength, true);
	text(8, 'WAVEfmt ');
	head.setUint32(16, 16, true);
	head.setUint16(20, 1, true);
	head.setUint16(22, channels.length, true);
	head.setUint32(24, rate, true);
	head.setUint32(28, rate * channels.length * 2, true);
	head.setUint16(32, channels.length * 2, true);
	head.setUint16(34, 16, true);
	text(36, 'data');
	head.setUint32(40, samples.byteLength, true);
	return new File([head, samples], 'take.wav', { type: 'audio/wav' });
}

/** Six seconds of a tone in the middle, and in the wide ones another at the sides. */
const recordings = import.meta.glob<string>('./test-audio/*', {
	query: '?url',
	import: 'default',
	eager: true
});
async function found(name: string): Promise<boolean> {
	const response = await fetch(recordings[`./test-audio/${name}`]!);
	return findSides(new File([await response.blob()], name), 6);
}

describe('the sides of a stereo mix', () => {
	const left = mix(lead, backing);
	const right = mix(lead, backing, -1);

	it('takes out the middle, keeps the sides, and plays them as loud as the mix', async () => {
		const makeup = (await sidesMakeup(left, right, rate))!;
		expect(level(await sidesOf(lead, lead, makeup), 1)).toBeLessThan(level(lead, 1) - 60);
		expect(level(await sidesOf(backing, silence, makeup), 1)).toBeGreaterThan(level(backing, 1));
		const whole = await sidesOf(left, right, makeup);
		expect(Math.abs(level(whole, 1) - level(left, 1))).toBeLessThan(2);
	});

	it('holds its peaks under full scale without a click', async () => {
		const loud = await sidesOf(backing, mix(silence, backing, -1), 40);
		expect(loud.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0)).toBeLessThan(0.71);
	});

	it('puts every moment where the song has it', async () => {
		// A click a second at the sides, through the decoder at both rates.
		const clicks = new Float32Array(length);
		for (let second = 0; second < seconds; second += 1)
			clicks.fill(0.5, second * rate, second * rate + 20);
		const made = await makeSides(
			wav(
				clicks,
				clicks.map((sample) => -sample / 2)
			),
			seconds
		);
		if (!(made instanceof Blob)) throw new Error('No sides were made.');
		const reader = new OfflineAudioContext(1, 1, rate);
		const [out] = [(await reader.decodeAudioData(await made.arrayBuffer())).getChannelData(0)];
		for (let second = 1; second < seconds; second += 1) {
			const around = out.subarray((second - 0.5) * rate, (second + 0.5) * rate);
			const loudest = around.reduce(
				(best, sample, index) => (Math.abs(sample) > Math.abs(around[best]!) ? index : best),
				0
			);
			expect(Math.abs(loudest / rate - 0.5)).toBeLessThan(0.002);
		}
	});

	it('offers a stereo file, and nothing for one that has no sides', async () => {
		expect(await findSides(wav(left, right), seconds)).toBe(true);
		expect(await findSides(wav(lead), seconds)).toBe(false);
		expect(await findSides(wav(lead, lead), seconds)).toBe(false);
		// What a lossy codec leaves between two identical channels is not a backing vocal.
		expect(await findSides(wav(lead, mix(lead, backing, 0.01)), seconds)).toBe(false);
		expect(await findSides(wav(lead, silence), seconds)).toBe(false);
		expect(await findSides(wav(silence, silence), seconds)).toBe(false);
		expect(await findSides(wav(left, right, silence), seconds)).toBe(false);
		expect(await findSides(new File(['not audio'], 'x.mp3'), seconds)).toBe(false);
		expect(await findSides(wav(left, right), 3600)).toBe(false);
	});

	it('asks less of a phone than of a computer', async () => {
		const wide = new File([wav(left, right)], 'take.wav');
		const heavy = new File([wide, new Uint8Array(31 * 1024 * 1024)], 'take.wav');
		expect([await findSides(wide, 8 * 60), await findSides(heavy, seconds)]).toEqual([true, true]);
		const media = vi.spyOn(window, 'matchMedia');
		media.mockImplementation((query) =>
			Object.assign(new EventTarget(), {
				matches: query === '(pointer: coarse)',
				media: query,
				onchange: null,
				addListener() {},
				removeListener() {}
			})
		);
		expect([
			await findSides(wide, seconds),
			await findSides(wide, 8 * 60),
			await findSides(heavy, seconds)
		]).toEqual([true, false, false]);
		media.mockRestore();
	});

	it.each(['wide.mp3', 'wide.m4a', 'wide.flac', 'wide.opus'])('tells that %s is wide', (name) =>
		expect(found(name)).resolves.toBe(true)
	);
	it.each(['narrow.mp3', 'narrow.m4a', 'narrow.flac'])('tells that %s is not', (name) =>
		expect(found(name)).resolves.toBe(false)
	);

	it('finds out on the press what a few pieces could not tell', async () => {
		expect(await makeSides(wav(left, right), seconds)).toBeInstanceOf(Blob);
		expect(await makeSides(wav(lead, lead), seconds)).toBe('none');
		// The player and the decoder disagree about where things are in it.
		expect(await makeSides(wav(left, right), seconds + 0.5)).toBe('none');
		expect(await makeSides(wav(left, right), seconds, () => false)).toBeUndefined();
	});

	it('looks at small pieces and never reads the whole song', async () => {
		const file = wav(left, right);
		let most = 0;
		class Watched extends File {
			override slice(from = 0, to = this.size, type?: string): Blob {
				most = Math.max(most, to - from);
				return super.slice(from, to, type);
			}
			override arrayBuffer(): Promise<ArrayBuffer> {
				throw new Error('The whole song was read.');
			}
		}
		expect(await findSides(new Watched([file], 'take.wav'), seconds)).toBe(true);
		expect(most).toBeLessThan(file.size / 2);
	});
});
