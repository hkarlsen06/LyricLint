import { readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * The editor themes through CodeMirror's CSS-in-JS, which the stylesheets do not
 * govern, so these tests read the sources as text to catch literals.
 */

const extensionsDir = dirname(fileURLToPath(import.meta.url));
const editorDir = dirname(extensionsDir);

function themeSources(): { path: string; source: string }[] {
	const files = [
		join(editorDir, 'create-editor.ts'),
		...readdirSync(extensionsDir)
			.filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
			.map((name) => join(extensionsDir, name))
	];
	return files.map((path) => ({ path, source: readFileSync(path, 'utf8') }));
}

/** Strip comments so prose explaining a banned pattern does not trip the ban. */
function withoutComments(source: string): string {
	return source.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/\/\/[^\n]*/g, '');
}

function relative(path: string): string {
	return path.slice(editorDir.length + 1);
}

function productStyleSources(root: string): { path: string; source: string }[] {
	const sources: { path: string; source: string }[] = [];
	for (const entry of readdirSync(root, { withFileTypes: true })) {
		const path = join(root, entry.name);
		if (entry.isDirectory()) {
			sources.push(...productStyleSources(path));
		} else if (
			['.css', '.svelte', '.ts'].includes(extname(entry.name)) &&
			!entry.name.endsWith('.test.ts')
		) {
			sources.push({ path, source: readFileSync(path, 'utf8') });
		}
	}
	return sources;
}

describe('editor theme token policy', () => {
	const sources = themeSources().map(({ path, source }) => ({
		path,
		source: withoutComments(source)
	}));

	it('declares no literal colors', () => {
		// `color-mix(in oklch, …)` is a color *space*, not a color, and stays legal.
		const banned = /oklch\(|#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;
		const offenders = sources
			.filter(({ source }) => banned.test(source))
			.map(({ path, source }) => `${relative(path)}: ${banned.exec(source)?.[0]}`);
		expect(offenders).toEqual([]);
	});

	it('declares no raw font stacks or numeric font weights', () => {
		const banned = /ui-sans-serif|ui-monospace|system-ui|sans-serif|monospace|fontWeight: '\d/;
		const offenders = sources
			.filter(({ source }) => banned.test(source))
			.map(({ path, source }) => `${relative(path)}: ${banned.exec(source)?.[0]}`);
		expect(offenders).toEqual([]);
	});

	it('reads no custom property it never defines', () => {
		const defined = new Set<string>();
		const read = new Map<string, string>();
		for (const { path, source } of sources) {
			// Two definition forms: a quoted object key (CSS-in-JS cannot spell a
			// custom property as a bare identifier) and an inline `style` string.
			for (const [, name] of source.matchAll(/(--ll-[a-z0-9-]+)['"]?\s*:/g)) {
				defined.add(name);
			}
			for (const [, name] of source.matchAll(/var\(\s*(--ll-[a-z0-9-]+)/g)) {
				if (!read.has(name)) read.set(name, relative(path));
			}
		}
		// bits-ui writes its floating layer's measurements (`--bits-select-anchor-width`
		// and the like) inline on the element it positions; the product can only read them.
		const orphans = [...read]
			.filter(([name]) => !defined.has(name) && !name.startsWith('--bits-'))
			.map(([name, path]) => `${path}: ${name}`);
		expect(orphans).toEqual([]);
	});

	/*
	 * The wrap column is a runaway-line limit, not a reading measure: a wrapped
	 * lyric draws two rows against one line number and timestamp, and lines with
	 * ad-libs run to about 80ch. Read as text because a test viewport may never
	 * reach the cap.
	 */
	it('caps the lyric line past the ad-lib band rather than at a prose measure', () => {
		const tokens = readFileSync(join(dirname(editorDir), 'ui', 'styles', 'tokens.css'), 'utf8');
		const editor = /--measure-editor:\s*(\d+)ch;/.exec(tokens)?.[1];
		const prose = /--measure-prose:\s*(\d+)ch;/.exec(tokens)?.[1];
		expect(editor).toBeDefined();
		expect(prose).toBeDefined();
		expect(Number(editor)).toBeGreaterThanOrEqual(90);
		expect(Number(editor)).toBeGreaterThan(Number(prose));
	});

	it('keys every performer solid and tint to paired tokens rather than colors', () => {
		const source = readFileSync(join(extensionsDir, 'performer-decorations.ts'), 'utf8');
		const palette = /export const performerPalette = \[([\s\S]*?)\] as const;/.exec(source)?.[1];
		expect(palette).toBeDefined();
		const solids = [...(palette ?? '').matchAll(/solid: '([^']+)'/g)].map(([, value]) => value);
		const tints = [...(palette ?? '').matchAll(/tint: '([^']+)'/g)].map(([, value]) => value);
		expect(solids).toHaveLength(8);
		expect(tints).toHaveLength(8);
		for (let index = 0; index < tints.length; index += 1) {
			const solid = solids[index];
			const tint = tints[index];
			expect(solid).toMatch(/^var\(--performer-[a-z]+\)$/);
			expect(tint).toBe(solid?.replace(/\)$/, '-tint)'));
		}
	});
});

describe('application custom-property policy', () => {
	it('reads no statically named custom property the product never defines', () => {
		const srcDir = join(dirname(editorDir), '..');
		const sources = productStyleSources(srcDir);
		const defined = new Set<string>();
		const read = new Map<string, string>();

		for (const { path, source } of sources) {
			for (const [, name] of source.matchAll(/(--[a-z0-9-]+)['"]?\s*:/g)) defined.add(name);
			// Svelte style directives also define custom properties on the element.
			for (const [, name] of source.matchAll(/\bstyle:(--[a-z0-9-]+)\s*=/g)) defined.add(name);
			for (const [, name] of source.matchAll(/setProperty\(\s*['"](--[a-z0-9-]+)['"]/g)) {
				defined.add(name);
			}
			for (const [, name] of source.matchAll(/var\(\s*(--[a-z0-9-]+)(?=\s*[,)]{1})/g)) {
				if (!read.has(name)) read.set(name, path.slice(srcDir.length + 1));
			}
		}

		// bits-ui writes its floating layer's measurements (`--bits-select-anchor-width`
		// and the like) inline on the element it positions; the product can only read them.
		const orphans = [...read]
			.filter(([name]) => !defined.has(name) && !name.startsWith('--bits-'))
			.map(([name, path]) => `${path}: ${name}`);
		expect(orphans).toEqual([]);
	});
});
