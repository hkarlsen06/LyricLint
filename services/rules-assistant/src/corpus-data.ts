/** The two generated corpora, typed. The browser's rule previews load this module too. */
import type { AssistantCorpus } from '../generated/rules-context';
import musixmatchJson from '../generated/musixmatch-context.json';
import geniusJson from '../generated/rules-context.json';

// SAFETY: `bun run assistant:corpus` writes both files from an `AssistantCorpus`, and
// `src/lib/rules/assistant-corpus.test.ts` fails when either body differs from a fresh build.
const corpus = geniusJson as AssistantCorpus;
// SAFETY: written and checked the same way as the Genius corpus above.
const musixmatchCorpus = musixmatchJson as AssistantCorpus;

export { corpus, musixmatchCorpus };
