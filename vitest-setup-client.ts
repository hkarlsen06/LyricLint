/*
 * Component tests load the real design tokens. Without them `var(--…)` resolves
 * to nothing and computed-style assertions test CSS fallbacks.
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
