/*
 * Component tests run against the real design tokens.
 *
 * Without this, the browser project mounted components into a document with no
 * stylesheet at all, so every `var(--…)` resolved to nothing and any assertion
 * on a computed style was really asserting the CSS fallback. That was survivable
 * only while the editor theme carried literal fallback colors and weights of its
 * own, exactly the second palette that made the editor drift away from the
 * design system. With those gone, a test that reads a computed style has to see
 * the same tokens the app ships.
 */
import './src/lib/ui/styles/global.css';
// Standalone components have no route layout to supply their content styles.
import './src/lib/ui/styles/workbench.css';
import './src/lib/ui/styles/site.css';
import { configure } from '@testing-library/dom';
import { flushSync, tick } from 'svelte';

// The browser renderer (`vitest-browser-svelte`) is the only component renderer and
// owns mounting and cleanup. Its `render`, `rerender` and `unmount` are
// asynchronous: await them, including in shared setup helpers. DOM Testing
// Library remains the query/event layer for tests whose assertions inspect real
// elements (`within(view.container)` scoping has no browser-locator equivalent);
// teach it Svelte's flush boundaries without reinstating a second component
// renderer. Adding a DOM query helper is fine; adding a second renderer is the
// drift this split prevents.
configure({
	// Cold lazy imports can outlast Testing Library's one-second default in CI.
	asyncUtilTimeout: 5000,
	eventWrapper: flushSync,
	asyncWrapper: async (callback) => {
		const result = await callback();
		await tick();
		return result;
	}
});
