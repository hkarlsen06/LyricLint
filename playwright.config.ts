import { defineConfig, devices } from '@playwright/test';

const port = Number.parseInt(process.env.PORT ?? '4173', 10);
const baseURL = `http://127.0.0.1:${port}`;
const prebuilt = process.env.PLAYWRIGHT_PREBUILT === '1';

export default defineConfig({
	testDir: './e2e',
	testMatch: '**/*.spec.ts',
	fullyParallel: true,
	// Agents share the developer's Mac with Xcode builds and simulators.
	workers: process.env.CI ? '100%' : 3,
	retries: process.env.CI ? 2 : 0,
	forbidOnly: !!process.env.CI,
	use: {
		baseURL,
		trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure'
	},
	projects: [
		{
			name: 'chromium',
			testIgnore: ['**/mobile-workbench.spec.ts', '**/mobile-guide.spec.ts'],
			use: { browserName: 'chromium', permissions: ['clipboard-read', 'clipboard-write'] }
		},
		{
			name: 'mobile-webkit',
			// WebKit renders in software across every core, so a second worker only slows
			// both tests down until they time out. See docs/ci.md.
			workers: 1,
			testMatch: [
				'**/mobile-workbench.spec.ts',
				'**/mobile-guide.spec.ts',
				'**/guide-help.spec.ts',
				'**/language-dialog.spec.ts',
				'**/immediate-reload.spec.ts',
				'**/draft-menu.spec.ts',
				'**/main-format-export.spec.ts'
			],
			use: { ...devices['iPhone 13'], browserName: 'webkit' }
		}
	],
	webServer: process.env.PORT
		? undefined
		: {
				command: `${prebuilt ? '' : 'bun run build && '}bun run preview -- --host 127.0.0.1 --port ${port} --strictPort`,
				url: baseURL,
				// A prebuilt artifact must be served by this run, including outside CI.
				reuseExistingServer: !process.env.CI && !prebuilt,
				timeout: 120_000
			}
});
