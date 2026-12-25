// Rules: docs/subsystems/rules-catalog.md (The shipped Harper wasm). Read it before changing this file.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Plugin, Rolldown } from 'vite';

/**
 * Production builds ship Harper's wasm without its thesaurus.
 *
 * The thesaurus is 4 MB of already compressed data, half of the download, and
 * only Harper's `BoringWords` rule reads it. LyricLint never enables that rule
 * (`harper-lints.ts`), and enabling it on this file would crash the engine.
 *
 * The bytes are overwritten in place rather than cut out, so every other byte
 * of the module keeps its offset. A run of zeros compresses to almost nothing.
 *
 * Everything below was reviewed for one Harper release. A different file fails
 * the build instead of shipping unreviewed.
 */
const reviewed = {
	version: '2.7.0',
	wasmSha256: '116210e8c7ceaa8c7834145179ed09885c9d3a3cad83c1f6174c00d5da7970f2',
	// The zstd frame. It unpacks to `harper-thesaurus/thesaurus.txt` at tag v2.7.0.
	thesaurusBytes: 4_023_603,
	thesaurusSha256: 'd3edf881b995a680f684cc008d6eaa84115caa48633a9296005fabd4fa3f4e4f'
};
const zstdMagic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/** Harper is Apache-2.0, which asks a modified file to say that it was modified. */
const modificationNotice = Buffer.from(
	`Modified by LyricLint from harper.js ${reviewed.version} (Apache-2.0, https://github.com/Automattic/harper): the thesaurus stored here was removed.`
);

const wasmName = 'harper_wasm_bg.wasm';
const binaryModule = /\/harper\.js\/dist\/binary\.js$/u;
const wasmReference = `new URL("${wasmName}", import.meta.url).href`;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function refuse(reason: string): never {
	throw new Error(
		`Cannot remove the thesaurus from Harper's wasm: ${reason}. ` +
			'Review the new release as docs/subsystems/rules-catalog.md describes, then update src/lib/build/harper-wasm.ts.'
	);
}

export function removeHarperThesaurus(wasm: Uint8Array, version: string): Buffer {
	if (version !== reviewed.version) {
		refuse(`harper.js is ${version}, and ${reviewed.version} was reviewed`);
	}
	const output = Buffer.from(wasm);
	const start = output.indexOf(zstdMagic);
	if (start < 0 || output.indexOf(zstdMagic, start + 1) >= 0) {
		refuse('it does not hold exactly one zstd frame');
	}
	const thesaurus = output.subarray(start, start + reviewed.thesaurusBytes);
	if (
		thesaurus.length !== reviewed.thesaurusBytes ||
		sha256(thesaurus) !== reviewed.thesaurusSha256
	) {
		refuse('the zstd frame is not the reviewed thesaurus');
	}
	if (sha256(output) !== reviewed.wasmSha256) refuse('the file is not the reviewed one');
	thesaurus.fill(0);
	modificationNotice.copy(thesaurus);
	return output;
}

/** Fail unless the client bundle carries the reduced wasm and no other. */
export function assertHarperWasm(
	bundle: Record<string, Pick<Rolldown.OutputAsset, 'type' | 'source'> | { type: 'chunk' }>,
	expected: Uint8Array | undefined
): void {
	const shipped = Object.entries(bundle).flatMap(([file, output]) =>
		output.type === 'asset' && file.endsWith('.wasm') ? [output.source] : []
	);
	const [source] = shipped;
	if (
		!expected ||
		shipped.length !== 1 ||
		source === undefined ||
		!Buffer.from(source).equals(expected)
	) {
		refuse(
			`the client bundle holds ${shipped.length} wasm files and must hold only the reduced one`
		);
	}
}

export function harperWasmPlugin(): Plugin {
	let reduced: Buffer | undefined;
	return {
		name: 'lyriclint-harper-wasm',
		apply: 'build',
		// Before Vite's own asset handling, which would emit the published file.
		enforce: 'pre',
		transform: {
			filter: { id: binaryModule },
			handler(code, id) {
				if (this.environment.name !== 'client') return;
				if (code.split(wasmReference).length !== 2) {
					refuse(`harper.js/binary no longer names ${wasmName} once`);
				}
				const dist = dirname(id);
				const { version }: { version: string } = JSON.parse(
					readFileSync(join(dist, '../package.json'), 'utf8')
				);
				reduced = removeHarperThesaurus(readFileSync(join(dist, wasmName)), version);
				const reference = this.emitFile({ type: 'asset', name: wasmName, source: reduced });
				return {
					code: code.replace(wasmReference, `import.meta.ROLLUP_FILE_URL_${reference}`),
					map: null
				};
			}
		},
		generateBundle(_options, bundle) {
			if (this.environment.name === 'client') assertHarperWasm(bundle, reduced);
		}
	};
}
