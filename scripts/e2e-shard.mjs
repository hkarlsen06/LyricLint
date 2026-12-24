/**
 * Lists one shard's E2E tests for `playwright test --test-list`.
 *
 * Playwright's own `--shard` cuts the suite into consecutive runs of tests, so
 * one long spec file lands in a single shard. This deals the tests out in an
 * order that ignores their file; see docs/ci.md.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const SEPARATOR = ' › ';

/** Every test in a Playwright JSON report, as `[project] › file › describe › title`. */
export function listedTests(report) {
	const lines = [];
	// Playwright splits a list line on the arrow and trims each part. A title that does
	// not survive that would match nothing, and its test would silently never run.
	const listable = (title) => {
		if (!title || title !== title.trim() || /[›\r\n]/.test(title)) {
			throw new Error(`This title cannot go in a test list: ${JSON.stringify(title)}`);
		}
		return title;
	};
	const visit = (suite, titles) => {
		for (const spec of suite.specs ?? []) {
			for (const { projectName } of spec.tests) {
				lines.push(
					[`[${projectName}]`, spec.file, ...titles, listable(spec.title)].join(SEPARATOR)
				);
			}
		}
		for (const child of suite.suites ?? []) visit(child, [...titles, listable(child.title)]);
	};
	// The outermost suites are the files themselves.
	for (const file of report.suites) visit(file, []);
	return lines;
}

/** Every test lands in exactly one of the `total` shards, whose sizes differ by at most one. */
export function dealShard(lines, index, total) {
	if (new Set(lines).size !== lines.length) throw new Error('Two tests share one full title.');
	const key = (line) => createHash('sha1').update(line).digest('hex');
	return lines
		.toSorted((a, b) => (key(a) < key(b) ? -1 : 1))
		.filter((_, position) => position % total === index - 1);
}

if (import.meta.main) {
	const [project, shard] = process.argv.slice(2);
	const [index, total] = shard.split('/').map(Number);
	const report = execFileSync(
		'bunx',
		['playwright', 'test', '--list', '--reporter=json', `--project=${project}`],
		{ encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
	);
	const tests = listedTests(JSON.parse(report));
	if (!tests.length) throw new Error(`Playwright listed no tests for ${project}.`);
	console.log(dealShard(tests, index, total).join('\n'));
}
