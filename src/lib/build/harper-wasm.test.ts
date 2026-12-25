import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBinaryModuleFromUrl, LocalLinter } from 'harper.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarperDiagnosticProvider } from '#lib/rules/harper.js';
import { lyricHarperLints } from '#lib/rules/harper-lints.js';
import { parseDocument } from '#lib/core/parser.js';
import { assertHarperWasm, removeHarperThesaurus } from './harper-wasm.js';

const dist = fileURLToPath(new URL('.', import.meta.resolve('harper.js/binary')));
const published = readFileSync(join(dist, 'harper_wasm_bg.wasm'));
const { version }: { version: string } = JSON.parse(
	readFileSync(join(dist, '../package.json'), 'utf8')
);
const source = fileURLToPath(new URL('../../', import.meta.url));
const zstdMagic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

describe('the shipped Harper wasm', () => {
	let folder: string;
	let reduced: Buffer;
	const linter = () =>
		new LocalLinter({
			binary: createBinaryModuleFromUrl(pathToFileURL(join(folder, 'reduced.wasm')).href, 'full')
		});

	beforeAll(() => {
		folder = mkdtempSync(join(tmpdir(), 'harper-wasm-'));
		reduced = removeHarperThesaurus(published, version);
		writeFileSync(join(folder, 'reduced.wasm'), reduced);
	});
	afterAll(() => rmSync(folder, { recursive: true, force: true }));

	it('changes only the thesaurus and says that it was modified', () => {
		const start = published.indexOf(zstdMagic);
		const end = start + 4_023_603;
		expect(reduced.length).toBe(published.length);
		expect(reduced.subarray(0, start).equals(published.subarray(0, start))).toBe(true);
		expect(reduced.subarray(end).equals(published.subarray(end))).toBe(true);
		const [notice, ...rest] = reduced.subarray(start, end).toString('latin1').split('\0');
		expect(notice).toMatch(/^Modified by LyricLint .*Apache-2\.0/u);
		expect(rest.join('')).toBe('');
	});

	it('refuses another release, another file, and a missing or second frame', () => {
		const start = published.indexOf(zstdMagic);
		const altered = (at: number, bytes: Uint8Array): Buffer => {
			const copy = Buffer.from(published);
			copy.set(bytes, at);
			return copy;
		};
		expect(() => removeHarperThesaurus(published, '2.7.1')).toThrow(/2\.7\.1/u);
		expect(() => removeHarperThesaurus(altered(start, Buffer.alloc(4)), version)).toThrow(
			/exactly one zstd frame/u
		);
		expect(() => removeHarperThesaurus(altered(start + 5_000_000, zstdMagic), version)).toThrow(
			/exactly one zstd frame/u
		);
		expect(() => removeHarperThesaurus(altered(start + 100, Buffer.from('x')), version)).toThrow(
			/not the reviewed thesaurus/u
		);
		expect(() => removeHarperThesaurus(published.subarray(0, start + 100), version)).toThrow(
			/not the reviewed thesaurus/u
		);
		expect(() => removeHarperThesaurus(altered(8, Buffer.from('x')), version)).toThrow(
			/not the reviewed one/u
		);
	});

	it('fails a bundle that carries any other Harper wasm', () => {
		const asset = (source: Uint8Array) => ({ type: 'asset' as const, source });
		const chunk = { type: 'chunk' as const };
		expect(() =>
			assertHarperWasm({ 'a.js': chunk, 'a.wasm': asset(reduced) }, reduced)
		).not.toThrow();
		expect(() => assertHarperWasm({ 'a.js': chunk }, undefined)).toThrow(/0 wasm files/u);
		expect(() => assertHarperWasm({ 'a.wasm': asset(published) }, reduced)).toThrow();
		expect(() =>
			assertHarperWasm({ 'a.wasm': asset(reduced), 'b.wasm': asset(published) }, reduced)
		).toThrow(/2 wasm files/u);
	});

	// Harper reads the thesaurus from `BoringWords` alone, so this file is sound
	// only while nothing can switch that rule on.
	it('runs the provider with BoringWords explicitly off', async () => {
		const engine = linter();
		const configs: Record<string, boolean>[] = [];
		const setLintConfig = engine.setLintConfig.bind(engine);
		engine.setLintConfig = async (config) => {
			configs.push(config as Record<string, boolean>);
			await setLintConfig(config);
		};
		const provider = createHarperDiagnosticProvider(async () => engine);
		const text = '[Verse]\nThis is very interesting and I has several of the the most';
		try {
			const findings = await provider.lint({
				text,
				document: parseDocument(text),
				language: 'en',
				performers: [],
				revision: 1
			});
			expect(findings.length).toBeGreaterThan(0);
			expect(configs).toHaveLength(1);
			expect(configs[0]?.BoringWords).toBe(false);
			expect((await engine.getLintConfig()).BoringWords).toBe(false);
			expect(lyricHarperLints).not.toContain('BoringWords');
		} finally {
			await provider.dispose();
		}
	});

	it('gives nothing outside the provider a way to configure Harper', () => {
		const users = (pattern: RegExp): string[] =>
			readdirSync(source, { recursive: true, encoding: 'utf8' })
				.map((file) => file.replaceAll('\\', '/'))
				.filter((file) => /\.(?:ts|js|svelte)$/u.test(file) && !/\.test\.ts$/u.test(file))
				.filter((file) => pattern.test(readFileSync(join(source, file), 'utf8')))
				.sort();
		expect(users(/['"]harper\.js/u)).toEqual(['lib/rules/harper.ts']);
		expect(users(/setLintConfig|setLintConfigWithJSON/u)).toEqual(['lib/rules/harper.ts']);
		const provider = readFileSync(join(source, 'lib/rules/harper.ts'), 'utf8');
		expect(provider.match(/setLintConfig\(/gu)).toHaveLength(2); // its type and its one call
	});
});
