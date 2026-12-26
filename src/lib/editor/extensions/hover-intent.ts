/**
 * How long the pointer has to settle on one target before a surface appears.
 *
 * Long enough that crossing a lint-heavy verse on the way somewhere else opens
 * nothing, short enough to read as immediate to anyone who actually stopped.
 * A pointer merely passing through clears any one target well inside this.
 */
const hoverIntentDelay = 110;

/**
 * The wait before the severity underline or the line-end count badge reveals its
 * surface.
 *
 * Arming the already pending target is a no-op, so a pointer that stops still
 * opens it. Targets are compared by identity and must be stable.
 */
export class HoverIntent<T> {
	private pending?: T;
	private timer?: ReturnType<typeof setTimeout>;

	constructor(private readonly reveal: (target: T) => void) {}

	arm(target: T): void {
		if (this.pending === target) {
			return;
		}
		this.cancel();
		this.pending = target;
		this.timer = setTimeout(() => {
			this.timer = undefined;
			this.pending = undefined;
			this.reveal(target);
		}, hoverIntentDelay);
	}

	cancel(): void {
		if (this.timer !== undefined) {
			clearTimeout(this.timer);
			this.timer = undefined;
		}
		this.pending = undefined;
	}
}
