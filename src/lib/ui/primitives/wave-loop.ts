/**
 * The brand mark's waveform, with a phase: the running curve behind every
 * indeterminate loading mark in the application.
 *
 * The mark's own wave is a quadratic approximation of a sine over `2` to `30` in
 * its 32-unit viewBox. Computing that sine instead lets it move: the phase is one
 * number in the expression, and at phase 0 the result *is* the mark, within 0.27
 * units at its worst, about a third of a pixel at the size a boot screen draws
 * it. So nothing has to transition into the animation or out of it.
 *
 * The span is fixed, so the ends never move and no clipping or mask is needed.
 */

/** The horizontal span of the mark's wave, and the line it oscillates about. */
const WAVE_FROM = 2;
const WAVE_TO = 30;
const WAVE_MID = 16;
/** The peak deviation of `M2 16Q9 6.7 16 16T30 16`. */
const WAVE_PEAK = 4.65;

/** One wavelength per this long. */
const WAVE_PERIOD_MS = 950;

/** The wave at a given phase, in wavelengths. Whole numbers are the mark itself. */
export function wavePath(phase: number): string {
	const span = WAVE_TO - WAVE_FROM;
	let path = '';
	for (let x = WAVE_FROM; x <= WAVE_TO; x += 1) {
		const y = WAVE_MID - WAVE_PEAK * Math.sin(2 * Math.PI * ((x - WAVE_FROM) / span + phase));
		path += `${path ? 'L' : 'M'}${x} ${y.toFixed(2)}`;
	}
	return path;
}

interface WaveLoopOptions {
	/**
	 * A multiplier on the clock. Reduced motion slows the wave rather than
	 * stopping it: a still wave reads as a drawing, and it is usually the only
	 * thing on screen reporting that anything is happening.
	 */
	rate?: number;
}

/**
 * Runs the wave on an existing path, and puts the path's own `d` back when it
 * stops.
 *
 * It writes the `d` **attribute** rather than the CSS `d` property. That property
 * exists only in Blink, and behind an `@supports` it once silently cost WebKit
 * the entire animation while leaving something plausible enough on screen to ship.
 * As an attribute it is as old as SVG. A curve with a phase in it is not
 * something a keyframe could state anyway.
 *
 * It runs until stopped, with no run-out to a whole wavelength, because callers
 * remove or cover the wave on exit.
 *
 * @returns a function that stops the loop and restores the path.
 */
export function runWave(path: SVGPathElement, options: WaveLoopOptions = {}): () => void {
	const { rate = 1 } = options;
	const own = path.getAttribute('d');

	const started = performance.now();
	let frame = requestAnimationFrame(function draw(now) {
		path.setAttribute('d', wavePath(((now - started) * rate) / WAVE_PERIOD_MS));
		frame = requestAnimationFrame(draw);
	});

	return () => {
		cancelAnimationFrame(frame);
		if (own !== null) path.setAttribute('d', own);
	};
}
