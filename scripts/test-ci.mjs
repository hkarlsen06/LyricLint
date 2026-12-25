/**
 * Runs every CI gate for the current commit on GitHub, without deploying.
 *
 * The commit goes to a throwaway `ci/<sha>-<time>` branch, which is removed when
 * the run ends. The repository is public, so the commit is visible there.
 */
import { execFileSync } from 'node:child_process';
import { RELEASE_GATES } from './ci-jobs.mjs';

const LOG_LINES = 60;
const capture = (command, args) =>
	execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

if (capture('git', ['status', '--porcelain'])) {
	console.error('Commit your changes first: CI tests the commit, not the working tree.');
	process.exit(1);
}

const revision = capture('git', ['rev-parse', 'HEAD']);
const started = Date.now();
// Unique per invocation, so an earlier run of this commit is never read as this one.
const branch = `ci/${revision.slice(0, 12)}-${started}`;
let runId;

function readRun() {
	runId ??= JSON.parse(
		capture('gh', ['run', 'list', '--branch', branch, '--limit', '1', '--json', 'databaseId'])
	)[0]?.databaseId;
	return (
		runId && JSON.parse(capture('gh', ['run', 'view', String(runId), '--json', 'status,jobs,url']))
	);
}

function removeBranch() {
	try {
		execFileSync('git', ['push', '--quiet', '--no-verify', 'origin', '--delete', branch]);
	} catch {
		console.error(`Could not remove ${branch}; run: git push origin --delete ${branch}`);
	}
}

function interrupt() {
	try {
		if (runId) capture('gh', ['run', 'cancel', String(runId)]);
	} finally {
		removeBranch();
		process.exit(130);
	}
}

execFileSync('git', ['push', '--quiet', '--no-verify', 'origin', `HEAD:refs/heads/${branch}`]);
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);

let run;
try {
	let announced = false;
	while (run?.status !== 'completed') {
		await sleep(5_000);
		if (Date.now() - started > 25 * 60_000) throw new Error('Gave up after 25 minutes.');
		try {
			run = readRun() ?? run;
		} catch {
			continue; // A dropped API request; the next poll asks again.
		}
		if (run && !announced) console.log(run.url);
		announced = Boolean(run);
	}
} finally {
	removeBranch();
}

const seconds = Math.round((Date.now() - started) / 1000);
const failed = RELEASE_GATES.filter(
	(name) => !run.jobs.some((job) => job.name === name && job.conclusion === 'success')
);
for (const name of failed) {
	const job = run.jobs.find((entry) => entry.name === name);
	console.error(`\n${name}: ${job?.conclusion ?? 'never ran'}`);
	if (job?.conclusion !== 'failure') continue;
	const log = capture('gh', ['run', 'view', '--job', String(job.databaseId), '--log-failed']);
	// Each line starts with the job and step names, then a timestamp.
	const lines = log.split('\n').map((line) =>
		line
			.split('\t')
			.at(-1)
			.replace(/^\S+Z /, '')
	);
	console.error(lines.slice(-LOG_LINES).join('\n'));
}
console.log(
	failed.length
		? `\n${failed.length} of ${RELEASE_GATES.length} gates failed after ${seconds}s.`
		: `All ${RELEASE_GATES.length} gates passed in ${seconds}s.`
);
process.exitCode = failed.length ? 1 : 0;
