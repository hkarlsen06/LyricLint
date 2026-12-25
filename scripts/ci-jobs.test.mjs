import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pendingJobs, readRunJobs, RELEASE_GATES, waitForJobs } from './ci-jobs.mjs';

const wait = async () => {};
const succeeded = (names) => names.map((name) => ({ name, conclusion: 'success' }));

/** The names GitHub displays for a workflow job, one per matrix entry. */
function displayedNames(id, job) {
	const { matrix } = job.strategy ?? {};
	if (!matrix) return [job.name ?? id];
	const { include, ...axes } = matrix;
	assert.equal(include, undefined, `${id} needs plain matrix axes for this test to expand`);
	let entries = [{}];
	for (const [axis, values] of Object.entries(axes)) {
		entries = entries.flatMap((entry) => values.map((value) => ({ ...entry, [axis]: value })));
	}
	return entries.map((entry) =>
		job.name.replace(/\$\{\{ matrix\.(\w+) \}\}/g, (_, axis) => entry[axis])
	);
}

test('production waits for every CI job except the publisher itself', () => {
	const workflow = Bun.YAML.parse(
		readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
	);
	const { deploy, ...gates } = workflow.jobs;
	assert.ok(deploy);
	const names = Object.entries(gates).flatMap(([id, job]) => displayedNames(id, job));
	assert.deepEqual(names.toSorted(), RELEASE_GATES.toSorted());
	for (const job of Object.values(gates)) {
		assert.ok(!job['continue-on-error'], 'a tolerated failure would report success');
	}
});

test('a job that is missing or unfinished is pending, and any other ending is an error', () => {
	assert.deepEqual(
		pendingJobs(
			['done', 'running', 'listed-by-gh', 'missing'],
			[
				{ name: 'done', conclusion: 'success' },
				{ name: 'running', conclusion: null },
				{ name: 'listed-by-gh', conclusion: '' }
			]
		),
		['running', 'listed-by-gh', 'missing']
	);
	for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out', 'neutral']) {
		assert.throws(
			() => pendingJobs(['build'], [{ name: 'build', conclusion }]),
			new RegExp(`build CI job ended as ${conclusion}`)
		);
	}
});

test('waits for every job and fails on the first one that does', async () => {
	const pages = [[], succeeded(['a']), succeeded(['a', 'b'])];
	let reads = 0;
	assert.equal(await waitForJobs(['a', 'b'], { wait, readJobs: async () => pages[reads++] }), true);
	assert.equal(reads, 3);
	await assert.rejects(
		waitForJobs(['a', 'b'], { wait, readJobs: async () => [{ name: 'b', conclusion: 'failure' }] }),
		/b CI job ended as failure/
	);
});

test('a superseded or endless wait never reports success', async () => {
	const readJobs = async () => succeeded(['a']);
	assert.equal(
		await waitForJobs(['a', 'b'], { wait, readJobs, shouldStop: async () => true }),
		false
	);
	await assert.rejects(waitForJobs(['a', 'b'], { wait, readJobs, attempts: 3 }), /Gave up.*: b\./);
});

test('a dropped supersede check does not fail a green wait', async () => {
	let reads = 0;
	const readJobs = async () => succeeded(reads++ ? ['a'] : []);
	const shouldStop = async () => {
		throw new Error('HTTP 502');
	};
	assert.equal(await waitForJobs(['a'], { wait, readJobs, shouldStop }), true);
});

test('rides out a dropped API request but not an outage', async () => {
	let reads = 0;
	const readJobs = async () => {
		if (reads++ === 0) throw new Error('HTTP 502');
		return succeeded(['a']);
	};
	assert.equal(await waitForJobs(['a'], { wait, readJobs }), true);
	await assert.rejects(
		waitForJobs(['a'], {
			wait,
			readJobs: async () => {
				throw new Error('HTTP 502');
			}
		}),
		/HTTP 502/
	);
});

test('reads the latest attempt of this workflow run', async () => {
	const env = {
		GITHUB_API_URL: 'https://api.test',
		GITHUB_REPOSITORY: 'owner/repo',
		GITHUB_RUN_ID: '7',
		GH_TOKEN: 'token'
	};
	const jobs = await readRunJobs(env, async (url, options) => {
		assert.equal(
			url,
			'https://api.test/repos/owner/repo/actions/runs/7/jobs?filter=latest&per_page=100'
		);
		assert.equal(options.headers.authorization, 'Bearer token');
		return Response.json({ jobs: succeeded(['a']) });
	});
	assert.deepEqual(jobs, succeeded(['a']));
	await assert.rejects(
		readRunJobs(env, async () => new Response('', { status: 403 })),
		/HTTP 403/
	);
});
