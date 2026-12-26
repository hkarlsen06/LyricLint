/** bun scripts/performance/build-lint.ts OUTPUT */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
const [output, ...rest] = process.argv.slice(2);
if (!output || rest.length > 0) {
	throw new Error('Usage: bun scripts/performance/build-lint.ts OUTPUT');
}
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const dirty =
	execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim().length > 0;
const result = await Bun.build({
	entrypoints: ['scripts/benchmark-lint.ts'],
	target: 'node',
	define: {
		'process.env.LYRICLINT_BENCHMARK_REVISION': JSON.stringify(revision),
		'process.env.LYRICLINT_BENCHMARK_DIRTY': JSON.stringify(String(dirty))
	}
});
if (!result.success) throw new Error(result.logs.join('\n'));
await Bun.write(resolve(output), result.outputs[0]!);
console.log(JSON.stringify({ output: resolve(output), revision, dirty }));
