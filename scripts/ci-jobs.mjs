/**
 * Lets a CI job start before the work it depends on has finished.
 *
 * `needs:` holds a job back until its dependency completes, and then pays for a
 * runner and its setup. A job that waits here has already done both. Every
 * caller still gets the same answer as `needs:`; see docs/ci.md.
 */

const shards = (name, total) =>
	Array.from({ length: total }, (_, index) => `${name} ${index + 1}/${total}`);

/** Every job that must succeed before production publishes, by its displayed name. */
export const RELEASE_GATES = [
	'build',
	'checks',
	'lint',
	'node tests',
	...shards('unit', 3),
	...shards('e2e chromium', 6),
	...shards('e2e webkit', 6)
];

/** The named jobs that have not succeeded yet. A finished job without success throws. */
export function pendingJobs(names, jobs) {
	return names.filter((name) => {
		const job = jobs.find((entry) => entry.name === name);
		// GitHub reports an unfinished job as null over REST and as '' through `gh run view`.
		if (!job?.conclusion) return true;
		if (job.conclusion !== 'success') {
			throw new Error(`The ${name} CI job ended as ${job.conclusion}.`);
		}
		return false;
	});
}

/** The latest attempt of every job in this workflow run. */
export async function readRunJobs(env = process.env, fetchApi = fetch) {
	const response = await fetchApi(
		`${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/jobs?filter=latest&per_page=100`,
		{
			headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${env.GH_TOKEN}` },
			signal: AbortSignal.timeout(15_000)
		}
	);
	if (!response.ok) throw new Error(`Cannot read the CI jobs: HTTP ${response.status}.`);
	return (await response.json()).jobs;
}

/**
 * Resolves true once every named job has succeeded, and throws as soon as one
 * ends any other way. `shouldStop` ends the wait early with false.
 */
export async function waitForJobs(
	names,
	{
		readJobs = readRunJobs,
		shouldStop = async () => false,
		wait = () => new Promise((resolve) => setTimeout(resolve, 2_000)),
		attempts = 600
	} = {}
) {
	let pending = names;
	let failures = 0;
	for (let attempt = 0; attempt < attempts; attempt++) {
		let jobs;
		try {
			jobs = await readJobs();
			failures = 0;
		} catch (error) {
			// One dropped API request must not fail a green release.
			if (++failures === 5) throw error;
		}
		if (jobs) {
			pending = pendingJobs(names, jobs);
			if (pending.length === 0) return true;
		}
		// A failed check says nothing about this run, so keep waiting and ask again.
		if (await shouldStop().catch(() => false)) return false;
		await wait();
	}
	throw new Error(`Gave up waiting for CI jobs: ${pending.join(', ')}.`);
}

if (import.meta.main) {
	const names = process.argv.slice(2);
	await waitForJobs(names.length ? names : RELEASE_GATES);
}
