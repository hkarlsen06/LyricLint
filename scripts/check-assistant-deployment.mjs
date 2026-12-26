import { fetchReleaseMetadata, siteReleaseCorpora } from './production-release.mjs';

/** Verify the live Worker serves the corpus built into this site's revision. */
export async function checkAssistantDeployment(
	answersUrl,
	corpus,
	fetchHealth = fetch,
	liveRelease
) {
	const corpora = Array.isArray(corpus) ? corpus : [corpus];
	const genius = corpora.find((entry) => (entry.profile ?? 'genius') === 'genius');
	if (!genius) throw new Error('The incoming website has no Genius corpus metadata.');
	const healthUrl = new URL('/health', answersUrl);
	const response = await fetchReleaseMetadata(healthUrl, fetchHealth);
	if (!response.ok) throw new Error(`Assistant health check failed: HTTP ${response.status}.`);
	const health = await response.json();
	if (health.ruleSetVersion !== genius.ruleSetVersion || health.corpusHash !== genius.contentHash) {
		throw new Error(
			`Assistant deployment is stale: expected ruleset ${genius.ruleSetVersion} and corpus ${genius.contentHash}, ` +
				`received ${health.ruleSetVersion} and ${health.corpusHash}. ` +
				'Rerun the coordinated production release with bun run assistant:deploy.'
		);
	}
	// Publication must preserve the still-live website if Pages fails, not only support the candidate.
	if (liveRelease || corpora.length > 1) {
		for (const release of [
			...corpora.map((entry) => ({
				profile: entry.profile ?? 'genius',
				ruleSetVersion: entry.ruleSetVersion,
				corpusHash: entry.contentHash,
				clientCorpusHash: true
			})),
			...(liveRelease ? siteReleaseCorpora(liveRelease) : [])
		]) {
			const supported = (
				Array.isArray(health.supportedCorpora) ? health.supportedCorpora : []
			).find(
				(entry) =>
					(entry?.profile ?? 'genius') === release.profile &&
					entry?.ruleSetVersion === release.ruleSetVersion &&
					entry.corpusHash === release.corpusHash
			);
			if (!supported || (!release.clientCorpusHash && supported.acceptsLegacyClients !== true)) {
				throw new Error(
					`The assistant does not support the live and incoming websites: missing ruleset ${release.ruleSetVersion}, ` +
						`corpus ${release.corpusHash}${release.clientCorpusHash ? '' : ' (legacy clients)'}. ` +
						'Pages publication was stopped; rerun bun run assistant:deploy.'
				);
			}
		}
	}
}
