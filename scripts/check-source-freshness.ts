/**
 * Reports every registered Genius annotation that was edited after the date
 * its source record says it was last verified.
 *
 * Run it by hand with `bun run sources:freshness`. It reads genius.com, so it
 * is not part of any test or CI run. `docs/guidelines.md` describes the API it
 * calls.
 */
import { sourceRegistry } from '../src/lib/rules/data/sources.ts';

const userAgent =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

interface AnnotationVersion {
	editedOn: string;
	author: string;
	role: string;
}

/** Anything `JSON.parse` can hand back, which is all that is known about the answer. */
type Json = string | number | boolean | null | Json[] | JsonObject;
type JsonObject = { [key: string]: Json };

function isRecord(value: Json | undefined): value is JsonObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The newest saved version in a `/versions` answer. A shape it cannot read throws. */
export function newestOf(payload: Json): AnnotationVersion | undefined {
	const response = isRecord(payload) ? payload.response : undefined;
	const versions = isRecord(response) ? response.versions : undefined;
	if (!Array.isArray(versions)) throw new Error('the answer lists no versions');
	let newest: { at: number; user: Json | undefined } | undefined;
	for (const version of versions) {
		if (!isRecord(version) || typeof version.created_at !== 'number') continue;
		if (!newest || version.created_at > newest.at) {
			newest = { at: version.created_at, user: version.user };
		}
	}
	if (!newest) {
		if (versions.length > 0) throw new Error('no version carries a date');
		return undefined;
	}
	const user = isRecord(newest.user) ? newest.user : {};
	return {
		editedOn: new Date(newest.at * 1000).toISOString().slice(0, 10),
		author: typeof user.login === 'string' ? user.login : 'unknown',
		role: typeof user.role_for_display === 'string' ? user.role_for_display : 'no role'
	};
}

/**
 * `curl`, not `fetch`: given the same browser user agent, the site answers 403
 * to Bun's and Node's `fetch` and 200 to curl.
 */
async function newestVersion(annotationId: number): Promise<AnnotationVersion | undefined> {
	const curl = Bun.spawn(
		[
			'curl',
			'-sS',
			'--compressed',
			'--fail',
			'--max-time',
			'30',
			'-A',
			userAgent,
			`https://genius.com/api/annotations/${annotationId}/versions?text_format=plain`
		],
		{ stdout: 'pipe', stderr: 'pipe' }
	);
	const [body, failure, exitCode] = await Promise.all([
		new Response(curl.stdout).text(),
		new Response(curl.stderr).text(),
		curl.exited
	]);
	if (exitCode !== 0) {
		throw new Error(failure.trim() || `curl exited with ${exitCode}`);
	}
	const payload: Json = JSON.parse(body);
	return newestOf(payload);
}

if (import.meta.main) {
	const annotations = [...sourceRegistry.values()].flatMap((source) =>
		source.annotationId === undefined ? [] : [{ source, annotationId: source.annotationId }]
	);
	let stale = 0;
	let unread = 0;
	for (const { source, annotationId } of annotations) {
		try {
			const newest = await newestVersion(annotationId);
			// A source verified on the day of an edit may have been read before it.
			if (newest && newest.editedOn >= source.lastVerifiedAt) {
				stale += 1;
				console.log(
					`${source.id}  ${source.url}  verified ${source.lastVerifiedAt}, edited ${newest.editedOn} by ${newest.author} (${newest.role})`
				);
			}
		} catch (error) {
			unread += 1;
			console.log(
				`${source.id}  could not be read: ${error instanceof Error ? error.message : String(error)}`
			);
		}
		// One request a second is well under what the site tolerates from a browser.
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
	console.log(
		`${annotations.length} annotations read; ${stale} edited on or after their verification date; ${unread} unread.`
	);
	process.exitCode = stale > 0 || unread > 0 ? 1 : 0;
}
