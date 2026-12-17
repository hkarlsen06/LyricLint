---
name: lyriclint-guidance-entries
description: Adds entries to the guidance catalog behind `/guidelines/`. Load when turning supplied screenshots or pasted Genius guideline text into reviewed entries, registering sources with their authority tier, or verifying annotation acceptance states.
---

# Guidance catalog entries

Follow `docs/guidelines.md` exactly. It holds the catalog reference (what an entry is, the authority ladder) and the step-by-step workflow.

- Write an entry only from source material the user supplied. genius.com is not fetchable from an agent session.
- Register or update the source in `src/lib/rules/data/sources.ts` before writing the entry, and mirror it in the `docs/rules.md` source table.
- Finish with the checks the workflow lists, including `src/lib/rules/data/sources.test.ts`.
