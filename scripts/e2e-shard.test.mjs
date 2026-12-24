import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dealShard, listedTests } from './e2e-shard.mjs';

test('every listed test lands in exactly one shard', () => {
	const lines = Array.from({ length: 173 }, (_, index) => `[chromium] › a.spec.ts › case ${index}`);
	const shards = [1, 2, 3, 4, 5, 6].map((index) => dealShard(lines, index, 6));
	assert.deepEqual(shards.flat().toSorted(), lines.toSorted());
	assert.deepEqual(shards.map((shard) => shard.length).toSorted(), [28, 29, 29, 29, 29, 29]);
});

const spec = (title) => ({ title, file: 'a.spec.ts', tests: [{ projectName: 'chromium' }] });

test('names a test by its project, file and every describe title', () => {
	const suites = [
		{
			title: 'a.spec.ts',
			specs: [spec('top')],
			suites: [{ title: 'phone', specs: [spec('taps')] }]
		}
	];
	assert.deepEqual(listedTests({ suites }), [
		'[chromium] › a.spec.ts › top',
		'[chromium] › a.spec.ts › phone › taps'
	]);
});

test('refuses a title Playwright would misread instead of dropping its test', () => {
	for (const title of ['File › Open', ' padded', 'two\nlines', '']) {
		assert.throws(() => listedTests({ suites: [{ specs: [spec(title)] }] }), /test list/);
	}
	assert.throws(() => dealShard(['same', 'same'], 1, 1), /share one full title/);
});
