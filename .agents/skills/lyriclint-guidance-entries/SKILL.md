---
name: lyriclint-guidance-entries
description: Adds entries to the guidance catalog behind `/guidelines/`. Load when turning Genius guideline text (supplied, or fetched from genius.com) into reviewed entries, registering sources with their authority tier, verifying annotation acceptance states, or reading a Genius annotation, roster, edit history or forum thread.
---

# Guidance catalog entries

Follow `docs/guidelines.md` exactly. It holds the catalog reference (what an entry is, the authority ladder) and the step-by-step workflow.

- Write an entry only from source material: what the user supplied, or the live page read with `curl` and a browser `User-Agent` through the API paths in "Reading Genius from a session". Memory of what a page probably says is not source material.
- Register or update the source in `src/lib/rules/data/sources.ts` before writing the entry, and mirror it in the `docs/rules.md` source table.
- Finish with the checks the workflow lists, including `src/lib/rules/data/sources.test.ts`.
