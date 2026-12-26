import type { Attachment } from 'svelte/attachments';
import { prefersReducedMotion } from '#lib/interaction/motion.js';

/*
 * The loop shared by the landing page and the docs' figures. There is no
 * `autoplay` attribute, so a reader with no JavaScript gets frame one.
 *
 * It plays only while at least 35% in view, so it starts when it is read rather
 * than at load, and it rewinds on the way out so nothing decodes into an empty
 * viewport. Under reduced motion the still stays.
 *
 * `frameSelector` names the ancestor that receives `data-video-ready` once a
 * decoded frame can replace the still, and `posterSelector` the still inside it.
 */
export function createAutoplayInView(
	frameSelector: string,
	posterSelector: string
): Attachment<HTMLVideoElement> {
	return (video) => {
		if (prefersReducedMotion()) return;

		video.defaultPlaybackRate = Number(video.dataset.playbackRate ?? 1);
		video.playbackRate = video.defaultPlaybackRate;
		const frame = video.closest(frameSelector);
		const poster = frame?.querySelector<HTMLImageElement>(posterSelector);
		// A video's native poster is removed when playback starts, not when the
		// first decoded frame is ready to replace it. Keep a real image over the
		// media until the decoder and compositor have both had a turn; otherwise
		// the browser exposes the video's black backing canvas between the two.
		let revealFrame: number | undefined;
		const revealVideo = () => {
			cancelAnimationFrame(revealFrame ?? 0);
			revealFrame = requestAnimationFrame(() => {
				revealFrame = requestAnimationFrame(() => frame?.setAttribute('data-video-ready', ''));
			});
		};
		video.addEventListener('loadeddata', revealVideo);
		if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) revealVideo();

		// Starting behind an image that has not decoded yet would recreate the
		// same gap at the other edge of the hand-off. The stills are small and
		// decoded only on arrival, so below-fold lazy images stay out of the
		// initial waterfall. The image owns the no-script and reduced-motion state.
		const posterReady = () => poster?.decode().catch(() => undefined) ?? Promise.resolve();
		let shouldPlay = false;
		const observer = new IntersectionObserver(
			([entry]) => {
				shouldPlay = entry.isIntersecting;
				if (!entry.isIntersecting) {
					video.pause();
					// Wound back on the way out as well as on the way in, so a section
					// scrolled past is left showing the state it rests on rather than
					// frozen mid-gesture.
					video.currentTime = 0;
					return;
				}
				// Rewound on every arrival, not resumed. These are demonstrations
				// rather than films: each opens on a problem and ends on it fixed, so
				// a reader who scrolls back to a copy left halfway through meets the
				// result before the gesture that produced it, which is the one order
				// in which none of it explains anything.
				void posterReady().then(() => {
					if (!shouldPlay || !video.isConnected) return;
					// Pick one hero rendition on first playback. A <source> fallback list
					// can download the desktop movie after a failed phone request.
					if (!video.hasAttribute('src') && video.dataset.src) {
						video.src =
							video.dataset.mobileSrc && window.matchMedia('(max-width: 30rem)').matches
								? video.dataset.mobileSrc
								: video.dataset.src;
					}
					video.currentTime = 0;
					// A browser may refuse to start even a muted video, and the refusal is
					// nothing to act on: what is behind it is frame one, which is a
					// complete answer on its own.
					void video.play().catch(() => undefined);
				});
			},
			// Enough of the frame showing that the reader is looking at it rather
			// than passing it. These shots are tall, so a threshold on their own
			// area is the honest measure of "on screen".
			{ threshold: 0.35 }
		);
		observer.observe(video);
		return () => {
			observer.disconnect();
			video.removeEventListener('loadeddata', revealVideo);
			cancelAnimationFrame(revealFrame ?? 0);
		};
	};
}
