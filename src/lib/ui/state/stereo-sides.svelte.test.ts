import { describe, expect, it } from 'vitest';
import { makeSides, measureSides, sidesFile, sidesMakeup } from './stereo-sides.js';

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
		// A click a second on one side only, through the decoder at both rates.
		const clicks = new Float32Array(length);
		for (let second = 0; second < seconds; second += 1)
			clicks.fill(0.5, second * rate, second * rate + 20);
		const made = await makeSides(wav(clicks, silence), 1);
		const reader = new OfflineAudioContext(1, 1, rate);
		const [out] = [(await reader.decodeAudioData(await made!.arrayBuffer())).getChannelData(0)];
		for (let second = 1; second < seconds; second += 1) {
			const around = out.subarray((second - 0.5) * rate, (second + 0.5) * rate);
			const loudest = around.reduce(
				(best, sample, index) => (Math.abs(sample) > Math.abs(around[best]!) ? index : best),
				0
			);
			expect(Math.abs(loudest / rate - 0.5)).toBeLessThan(0.002);
		}
	});

	it('reads a stereo file, and finds nothing in one that has no sides', async () => {
		expect(await measureSides(wav(left, right), seconds)).toBeGreaterThan(1);
		expect(await measureSides(wav(lead), seconds)).toBeUndefined();
		expect(await measureSides(wav(lead, lead), seconds)).toBeUndefined();
		// What a lossy codec leaves between two identical channels is not a backing vocal.
		expect(await measureSides(wav(lead, mix(lead, backing, 0.01)), seconds)).toBeUndefined();
		expect(await measureSides(wav(lead, silence), seconds)).toBeUndefined();
		expect(await measureSides(wav(silence, silence), seconds)).toBeUndefined();
		expect(await measureSides(new File(['not audio'], 'x.mp3'), seconds)).toBeUndefined();
		expect(await measureSides(wav(left, right), 3600)).toBeUndefined();
		// The player and the decoder disagree about where things are in it.
		expect(await measureSides(wav(left, right), seconds + 0.5)).toBeUndefined();
	});
});
