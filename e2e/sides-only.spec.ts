import { expect, test, type Page } from '@playwright/test';

test.use({ reducedMotion: 'reduce' });

const rate = 22_050;

/** The lead: one steady tone in the middle. */
const leadPitch = 220;
/** The sides: a tone that climbs, so its pitch says where in the song it is. */
const sidePitch = { start: 1000, perSecond: 100 };

/** The lead, and in stereo also the sides, which the two channels hold in opposition. */
function tones(channels: 1 | 2, seconds = 20): Buffer {
	const frames = rate * seconds;
	const file = Buffer.alloc(44 + frames * channels * 2);
	file.write('RIFF', 0);
	file.writeUInt32LE(file.length - 8, 4);
	file.write('WAVEfmt ', 8);
	file.writeUInt32LE(16, 16);
	file.writeUInt16LE(1, 20);
	file.writeUInt16LE(channels, 22);
	file.writeUInt32LE(rate, 24);
	file.writeUInt32LE(rate * channels * 2, 28);
	file.writeUInt16LE(channels * 2, 32);
	file.writeUInt16LE(16, 34);
	file.write('data', 36);
	file.writeUInt32LE(frames * channels * 2, 40);
	for (let frame = 0; frame < frames; frame += 1) {
		const at = frame / rate;
		const lead = 6000 * Math.sin(2 * Math.PI * leadPitch * at);
		const side =
			2000 * Math.sin(2 * Math.PI * (sidePitch.start + (sidePitch.perSecond / 2) * at) * at);
		for (let channel = 0; channel < channels; channel += 1)
			file.writeInt16LE(
				Math.round(lead + (channels === 1 ? 0 : channel === 0 ? side : -side)),
				44 + (frame * channels + channel) * 2
			);
	}
	return file;
}

async function attach(page: Page, name: string, buffer: Buffer): Promise<void> {
	const chooser = page.waitForEvent('filechooser');
	await page
		.getByRole('button', { name: /^(?:Add|Change) audio source$/u })
		.first()
		.click();
	await page.getByRole('button', { name: 'Choose a file…' }).click();
	await (await chooser).setFiles({ name, mimeType: 'audio/wav', buffer });
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
	const details = page.getByRole('button', { name: 'Audio details', exact: true });
	if ((await details.isVisible()) && (await details.getAttribute('aria-expanded')) === 'false')
		await details.click();
	await expect(page.getByRole('button', { name: 'Loop from here' })).toBeEnabled();
}

interface Listener {
	elements: HTMLAudioElement[];
	/** Live audio contexts the page itself opened. */
	contexts: number;
	hear(): Promise<{ lead: number; loud: number; pitch: number; clock: number; playing: number }>;
}

declare global {
	interface Window {
		listener: Listener;
	}
}

/** Listen to every audio element the page makes, from the moment `hear` is first called. */
async function listen(page: Page): Promise<void> {
	await page.addInitScript((leadPitch) => {
		const Context = window.AudioContext;
		const tapped = new Set<HTMLAudioElement>();
		let tap: { context: AudioContext; analyser: AnalyserNode } | undefined;
		const listener: Listener = {
			elements: [],
			contexts: 0,
			async hear() {
				if (!tap) {
					const context = new Context();
					await context.resume();
					tap = { context, analyser: new AnalyserNode(context, { fftSize: 4096 }) };
				}
				const { context, analyser } = tap;
				for (const element of listener.elements) {
					if (tapped.has(element)) continue;
					tapped.add(element);
					// The left channel: the two together would cancel the sides out.
					const split = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
					context.createMediaElementSource(element).connect(split);
					split.connect(analyser, 0);
				}
				await new Promise((resolve) => setTimeout(resolve, 300));
				const sound = new Float32Array(analyser.fftSize);
				analyser.getFloatTimeDomainData(sound);
				const playing = listener.elements.filter((element) => !element.paused);
				const clock = playing[0]?.currentTime ?? 0;
				let [across, along, power] = [0, 0, 0];
				const crossings: number[] = [];
				for (const [index, sample] of sound.entries()) {
					const angle = (2 * Math.PI * leadPitch * index) / context.sampleRate;
					across += sample * Math.cos(angle);
					along += sample * Math.sin(angle);
					power += sample * sample;
					const before = sound[index - 1] ?? 0;
					if (before < 0 && sample >= 0) crossings.push(index - sample / (sample - before));
				}
				const span = (crossings.at(-1) ?? 0) - (crossings[0] ?? 0);
				return {
					lead: (Math.SQRT2 * Math.hypot(across, along)) / sound.length,
					loud: Math.sqrt(power / sound.length),
					pitch: ((crossings.length - 1) * context.sampleRate) / span,
					// The pitch is that of the middle of what was heard.
					clock: clock - sound.length / 2 / context.sampleRate,
					playing: playing.length
				};
			}
		};
		const Element = window.Audio;
		window.Audio = class extends Element {
			constructor(source?: string) {
				super(source);
				listener.elements.push(this);
			}
		};
		window.AudioContext = class extends Context {
			constructor(options?: AudioContextOptions) {
				super(options);
				listener.contexts += 1;
			}
		};
		window.listener = listener;
	}, leadPitch);
}
const hear = (page: Page) => page.evaluate(() => window.listener.hear());

test('a stereo file can play only its sides, and a mono one never offers it', async ({
	page,
	browserName
}) => {
	await listen(page);
	// Chromium's own picker cannot be answered from here; the plain one can.
	await page.addInitScript(() => Reflect.deleteProperty(window, 'showOpenFilePicker'));
	await page.goto('/workbench/');
	const editor = page.getByRole('textbox', { name: 'Lyrics editor' });
	await expect(editor).toBeVisible();
	await expect(page.locator('.boot-screen')).not.toBeVisible();
	await editor.fill('[Verse]\nPaper lanterns on the water');

	const sides = page.getByRole('button', { name: 'Sides only' });
	await attach(page, 'wide.wav', tones(2));
	await expect(sides).toHaveAttribute('aria-pressed', 'false');
	const row = page.locator('.media-strip__controls');
	expect(await row.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);

	await page.getByRole('button', { name: 'Play', exact: true }).click();
	const elapsed = page.getByRole('slider').first();
	const position = async () => Number(await elapsed.inputValue());
	await expect.poll(position).toBeGreaterThan(0.5);

	await sides.focus();
	await page.keyboard.press('Enter');
	await expect(sides).toHaveAttribute('aria-pressed', 'true');
	await expect(sides).toHaveAttribute('aria-busy', 'false');
	const pressed = await position();
	// The song runs on from where it was, and nothing had to be refused.
	await expect.poll(position).toBeGreaterThan(pressed + 0.5);
	await expect(sides).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

	// The song may never pass through Web Audio: WebKit's clock and sound part ways there.
	// Listening does exactly that, so this is counted first and the times below are not
	// compared in WebKit.
	expect(await page.evaluate(() => window.listener.contexts)).toBe(0);
	await expect.poll(async () => (await hear(page)).loud).toBeGreaterThan(0.02);
	const alone = await hear(page);
	expect(alone.playing).toBe(1);
	expect(alone.lead).toBeLessThan(alone.loud / 50);
	const heardAt = (alone.pitch - sidePitch.start) / sidePitch.perSecond;
	if (browserName === 'chromium') expect(Math.abs(heardAt - alone.clock)).toBeLessThan(0.1);

	await sides.focus();
	await page.keyboard.press('Enter');
	await expect(sides).toHaveAttribute('aria-pressed', 'false');
	await expect
		.poll(async () => {
			const whole = await hear(page);
			return whole.playing === 1 && whole.lead > whole.loud / 2;
		})
		.toBe(true);

	await attach(page, 'narrow.wav', tones(1));
	await expect(sides).toHaveCount(0);
});

test('leaving the workbench stops the song and lets its files go', async ({ page }) => {
	await listen(page);
	await page.addInitScript(() => Reflect.deleteProperty(window, 'showOpenFilePicker'));
	await page.goto('/workbench/');
	await expect(page.locator('.boot-screen')).not.toBeVisible();
	await page.getByRole('textbox', { name: 'Lyrics editor' }).fill('[Verse]\nPaper lanterns');
	await attach(page, 'wide.wav', tones(2));
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	const sides = page.getByRole('button', { name: 'Sides only' });
	await sides.click();
	const state = () =>
		page.evaluate(() => {
			const { elements } = window.listener;
			return [
				elements.filter((element) => !element.paused).length,
				elements.filter((element) => element.hasAttribute('src')).length
			];
		});
	await expect.poll(state).toEqual([1, 2]);

	const tools = page
		.getByRole('navigation', { name: 'Workbench views' })
		.getByRole('button', { name: 'Tools', exact: true });
	if (await tools.isVisible()) await tools.click();
	await page.getByRole('tab', { name: 'Preferences', exact: true }).click();
	await page.getByRole('link', { name: 'About LyricLint', exact: true }).click();
	await expect.poll(() => new URL(page.url()).pathname).toBe('/');
	await expect.poll(state).toEqual([0, 0]);
});
