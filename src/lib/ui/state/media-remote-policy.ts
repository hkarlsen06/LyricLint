/** Shared timing and result limits for remote media sources. */
// 4 Hz matches a media element's `timeupdate`, which the write throttle was tuned
// against. Spotify's `getCurrentState()` is answered in-tab, so polling it is not
// rate limited.
export const remotePollIntervalMs = 250;
export const remoteLoadTimeoutMs = 20_000;
// Small so the dialog is not a list to scroll. Spotify answers a `limit` over 10
// with a 400 for development-mode apps.
export const remoteSearchLimit = 6;

// A polled player still answers with the old position right after a seek, so the
// target is held (or a back-2 then resume would move 4s), but not forever.
const settleToleranceSeconds = 1;
const settleMaxPolls = 8;

/** Whether a polled remote seek has landed, or has waited long enough to yield. */
export function remoteSeekSettled(actual: number, target: number, polls: number): boolean {
	return Math.abs(actual - target) <= settleToleranceSeconds || polls >= settleMaxPolls;
}
