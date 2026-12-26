import { referenceCorpus } from '#lib/reference/corpus.server.js';
import { guidanceEntries, guidanceTopics } from '#lib/guidance/entries.js';
import { guidanceTopicLandmarks } from '#lib/guidance/guidance.js';
import { referenceTopics } from '#lib/reference/topics.js';
import { topicChecks } from '#lib/reference/topic-checks.server.js';
import { ruleLookupTable } from '#lib/rules/lookup-tables.js';
import type { LayoutServerLoad } from './$types.js';
import { musixmatchReferenceCorpus } from '#lib/profiles/reference.server.js';

// Server-derived once for the unified guide. The browser never imports the rule engine.
export const load: LayoutServerLoad = () => {
	return {
		sections: guidanceTopics()
			.sort(
				(a, b) =>
					referenceTopics.findIndex((topic) => topic.id === a.topic) -
					referenceTopics.findIndex((topic) => topic.id === b.topic)
			)
			.map(({ topic }) => ({ topic, ...topicChecks(topic) })),
		spellings: ruleLookupTable('spelling.standardized'),
		referenceCorpus: referenceCorpus(),
		musixmatchCorpus: musixmatchReferenceCorpus(),
		guidanceCount: guidanceEntries.length + Object.values(guidanceTopicLandmarks).flat().length,
		guidanceTopics: guidanceTopics().map(({ topic }) => topic)
	};
};
