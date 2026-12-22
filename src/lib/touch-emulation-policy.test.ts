import { globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/*
 * Chromium can keep reporting a coarse or missing pointer after a test turns touch emulation off,
 * and the next test file on that page inherits it. `vite.config.ts` therefore gives every file
 * that emulates touch its own browser instance.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

it('runs every test file that emulates touch away from the desktop tests', () => {
	const config = readFileSync(join(root, 'vite.config.ts'), 'utf8');
	const emulating = globSync('src/**/*.svelte.test.ts', { cwd: root }).filter((file) =>
		readFileSync(join(root, file), 'utf8').includes('Emulation.setTouchEmulationEnabled')
	);
	expect(emulating).not.toEqual([]);
	expect(emulating.filter((file) => !config.includes(`'${file}'`))).toEqual([]);
});
