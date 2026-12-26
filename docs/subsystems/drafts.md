# Drafts: the menu, the switcher, and what persistence owes a record

Touches: `src/lib/ui/layout/DraftMenu.svelte`, `src/lib/ui/layout/DraftMenuBody.svelte`, `src/lib/ui/primitives/RemoveButton.svelte`,
`src/lib/ui/styles/rows.css`, `src/lib/ui/drafts/draft-date.ts`,
`src/lib/ui/state/draft-store.svelte.ts`, `src/lib/persistence/`, `src/lib/core/handoff.ts`,
`src/lib/ui/state/handoff-links.ts`, `src/hooks.client.ts`, `src/app.html`

## The rules

- Each draft owns one main writing format, fixed after original content or semantic formatting
  begins, including after clearing the lyrics. Only an untouched new draft offers inline
  creation choices. The last deliberate choice is the `newDraftProfile` preference; opening
  or importing a saved draft never changes it. Legacy records use their saved conversion
  profile, or Genius when absent, regardless of retained model ancestry.
  A successful workspace reset clears the creation preference and starts again in Genius.
- The populated toolbar names the main format, copies its exact text, and offers Export to
  the other format. The native export dialog edits independent plain output, never editor
  history, source metadata or selection. Copy and Download use the exact edited output.
  Edited output persists per draft, and no edit to the original removes it. It is saved with
  `base`, the generated output its edits have answered for (`ExportCopy` in
  `persistence/writing.ts`). Target generation is the pure `generateExport`
  (`conversion/export-output.ts`) without upgrading primary storage. Live switching is superseded for the application UI;
  the pure conversion engine and editor history APIs remain internal.

- Genius `.txt` import extracts the complete source-header roster before model construction
  and persists both together. Opening the imported draft must not be the first discovery:
  reconciliation preserves existing anonymous assignments. Scribe and saved rich drafts
  keep their retained assignments without a retroactive identity migration.

- A refused delete or reset restores every canceled pending save, including retained failures
  and side records, so departure recovery and a later retry retain the latest work. Successful
  deletion keeps those saves canceled. A refused reset keeps the running preferences unchanged.
  The draft store serializes all destructive operations through one queue, including row delete
  versus workspace reset. Each operation owns an autosave suspension and settles it exactly once:
  restore on refusal, discard deleted saves after committed deletion and editor replacement.
  The reservation exists even without entry saves and holds new complete snapshots without
  timers or writes until the outcome. Physical deletion waits for already-issued and queued
  autosave drains to settle. Draft opening and creation wait for the destructive queue before
  replacing the editor. Departure refuses its checkpoint while a destructive outcome is pending,
  so navigation warns instead of claiming held work is recoverable. Suspended snapshots follow in-flight
  conflict copies with their media identity and storage generation. A later edit or cancellation
  of the adopted copy prevents restoring its older suspended work. A successful row deletion
  resumes held work that forked to a different draft; reset discards all held work. Ordinary cancellation keeps
  its optional restore callback and registers no long-lived suspension.

- A deliberate roster edit keeps a metadata-only draft through the normal guarded save path,
  including its Undo. An empty lyric document does not discard named performers on switching
  drafts or reload. Roster toast actions are scoped to their originating draft load session;
  a stale action never writes to a different draft, including a duplicate with shared IDs.

- In-app navigation checkpoints pending drafts before leaving the workbench. A failed
  synchronous checkpoint cancels that navigation and keeps the editor available for saving
  or export. Teardown also captures a checkpoint before its asynchronous flush. When a
  guarded save creates a conflict copy, pending media references follow the new draft ID,
  so a subsequent checkpoint validates and recovers the complete pending snapshot.

- Rich drafts store the exact active text with a versioned `conversion` envelope. Its pinned
  renderer, guideline versions, model, and recovery projection must validate together. The
  guideline versions are each format's representation identity (`profiles/versions.ts`), not the
  lint rule set's version: publishing a rule set must leave every saved rich draft readable.
  `readsPolicyVersions` admits the saved identities the current renderer reads, reading keeps
  the saved identity, and the envelope must still re-render to its exact saved text. Change an
  identity only when what the renderer writes for that format changes, and keep the old one in
  the readable list unless a reviewed migration replaces it. Legacy
  line-number anchors and links are omitted after migration; the model owns their stable records.
  A metadata-only rich draft survives every blank-document sweep. Unreadable rich state is never
  downgraded over its original row: startup creates a separately labeled text recovery and keeps
  the original bytes available through `exportRawDraft`. A text recovery is a stand-in, not
  a fork: when startup finds that its source row reads again and nobody wrote in the recovery
  (same lyrics and language as the source, the title it was created with, no performers,
  guarded save, writing state, comparison baseline or Genius link), it
  deletes the recovery at the generation it read and opens the source. Any difference keeps
  both.
- A rich model owns `defaultLanguage`; the top-level draft language is its compatibility copy
  and mismatches are refused at reads/imports. This keeps language changes, rendered text,
  persistence, and undo in the same document transaction.
- Schema 7 uses physical `draftsV7`, `appMetadataV7`, `mediaHandlesV7`, and `draftIgnoresV7`
  stores, atomically copied from V6. Deletion clears V6 and pre-V6 copies too. The public database properties retain their
  existing names. A version number alone is insufficient: Dexie retries `VersionError` without
  a requested version, allowing an older bundle to reopen. Its legacy stores cannot overwrite
  current rich records or their attachments. Mutation readers use the actual table names.
  Blocked upgrades report a close-other-tabs notice before opening finishes. A superseded
  connection closes explicitly and stops Dexie's default version-change handler, which would
  otherwise re-enable automatic reopening; the editor keeps its local state and offers Scribe
  export while further storage operations refuse.
- Autosave compares `storageGeneration` within the write transaction. A stale writer creates a
  separate conflict copy with its local ignored choices and media reference in that same
  transaction, then continues under the new ID without replacing the editor or restarting audio.
  The editor and entrance follow the document load session, not the saved record ID: adopting
  a conflict copy preserves native history, focus and selection; Open and New start a fresh editor.
  On a fine pointer that fresh editor takes the keyboard at the draft's restored caret, as it
  does after a duplicate, an import, a hand-off and the page's own load; a phone leaves focus
  where it was (`docs/subsystems/shell.md`, the arrival rule).
  Roster Undo actions use that same load session, so a save fork keeps them valid while a real
  document switch still refuses stale actions.
  A failed transaction retains the complete pending snapshot and reports failure. Editor undo
  revisions and timestamps never arbitrate competing writers. Media attachment, detach, title,
  settled playhead, and ignored-diagnostic changes remain local until that same guarded transaction.
  Progress of running audio is the exception: it checks the same generation and writes only the
  stored position (`docs/subsystems/media.md`), so playback alone changes no draft row,
  `updatedAt` or menu order.
  Consumers without a draft generation context retain their legacy direct-storage behavior.
- Immediate reload uses a versioned, tab-scoped session-storage departure checkpoint, written
  synchronously on `beforeunload`, `pagehide`, or hidden visibility before async flushing. It keeps
  the latest complete snapshot per draft plus any in-flight predecessor identity, at most 16
  drafts and 2 Mi UTF-16 code units. Normal typing retains its debounce and does no checkpoint
  serialization until departure. `storageWriteId` makes interrupted writes and conflict forks
  idempotent. Recovery validates the existing workspace-file boundary and replays through CAS
  atomically before startup selection or ignore-store hydration. It never trusts timestamps or
  overwrites a competing generation. Malformed or failed recovery keeps its bytes and offers a
  download with an alert; a refused departure checkpoint warns visibly and announces, and asks
  the browser to confirm leaving. File capabilities never enter JSON or request permission:
  recovery reuses only the same recording's committed handle; unsaved files need reconnecting.
  Recovery consumes both current and legacy session keys when they coexist. Identical write
  identities deduplicate; dependent writes replay after their predecessors, and independent
  writes use the normal guarded save, including conflict copies. Unreadable or contradictory
  files preserve both raw values for download. Acknowledgement removes only the exact files
  read before replay; a file changed during recovery is retained and blocks startup.
- Backups and Scribe files carrying grouped `writing` ownership and output use version 3.
  Rich version 2 and ordinary legacy version 1 remain accepted. Import
  refuses unknown or mismatched rich state before writing. Reconciliation recovery carries both
  latest visible text and the last valid checkpoint; unreadable originals carry a source-draft
  reference as portable provenance, and inputs beyond the engine limit retain exact text without inventing a checkpoint.

- A backup has no size limit as a whole, so a large library's export can always be imported. Up to 50 MB the file is
  parsed whole. A larger file must open with `format` and `version`, as every export does, and is
  then read record by record (`backup-reader.ts`). Each record passes the same checks as in a small
  file and may be 50 MB at most, so no file makes the browser parse more at once than that. Reading
  stops at the first bad record, and nothing is written until the whole file has passed.
  Pin: `backup-reader.test.ts`.
- A recovery's `sourceDraftId` is portable provenance, never lookup authority. Its separate
  `localSourceDraftId` names the original owned by this workspace; null means unavailable.
  Scribe serialization and parsing clear that association, including hand-edited files. Backups
  remap associations only to originals carried by the same archive; dangling references become
  unavailable. Older local recoveries regain an association only through the repository's
  remembered recovery ownership, never through a matching draft ID alone. Local duplication,
  conflict copies, autosave and departure checkpoints preserve verified associations. Deliberate
  original export refuses unavailable data visibly; Song offers it only with a local association.
  Legacy archive ownership is checked against its original IDs and remembered owner before
  remapping. Departure recovery resolves ownership before adopting a predecessor or conflict
  identity. Replaying an already committed legacy fork records the verified association once,
  advances its storage generation and leaves later replay idempotent.

- At five saved drafts the menu offers case-insensitive title/full-lyric search. Filtering never
  changes the saved records; a no-match result retains the search field, and closing the
  menu clears search and pending row actions. `DraftMenu.svelte.test.ts` pins recovery.
  Escape and outside presses close the native menu even before its queued toggle event updates
  the bound state. Escape returns focus to Open; an outside press retains its own focus target.
  `Ctrl-Alt-O` opens the menu from anywhere with the keyboard on the search, or on the first
  row while there is no search, and `Ctrl-Alt-N` is New's chord.

- Every row names its draft's main format in a chip beside the date, and adds the other
  format when the draft carries an edited export (`Genius + Musixmatch`, with `export` for
  screen readers). Both are derived in `summarizeDraft` and never persisted. The title is
  what truncates; the chip and the date stay whole. Two versions of one song share a title
  and an opening line, so the chip is what tells them apart before one is opened.
- A uniquely titled draft has one identity row with its title, format, date and Actions disclosure.
  Only one row reveals its named Rename, Duplicate, Export Scribe and Delete controls below
  that trigger. Search, another row, Escape and closing the menu abandon pending actions.
  The confirm takes the trigger's own slot
  (`RemoveButton`, shared by every list that offers a way out of a row) and moves focus onto
  itself; the armed row is the list's state, one question open at a time. Deleting the open
  draft loads the next one that reads (an unreadable row is left as it is) without sending focus
  to the lyrics: it goes to the next row.
  Cancel returns focus to the restored Delete control, keeping Escape within the menu.
- An untouched new blank draft is transient: it writes no record. New still moves the
  current-draft pointer to it (`setCurrent(id, { unsaved: true })`), so a reload reopens a blank
  draft under that id, in the most recent language, rather than the newest saved one. Any
  ordinary `setCurrent` clears the unsaved mark, and a pointer at a missing record without it
  still falls through to the newest draft. Backup import never carries the mark. A deliberate
  clear of saved work is a guarded save, including an empty conflict copy, and survives reload. `recoverStartupDraft` sweeps
  historical blanks without a storage generation only after rechecking that generation in the
  deletion transaction; a concurrent save wins. Audio, a Genius page link, and rich metadata
  also keep wordless drafts recoverable. Duplicates and Scribe imports can lack a generation.
  Authored writing state (including an edited export), performers, original text or a
  comparison baseline each protect a wordless draft from the historical sweep.
  The editor shares that check (`hasSavedWork`) so a rename after reload persists.
  Explicit Delete remains the way to remove saved work, including a row this build cannot read.
- A landed save re-reads the drafts list, bounded by `sawPendingSave`; `noteSaveStatus` in
  `draft-store.svelte.ts` is the one place `saveStatus` is assigned.
- The list caches derived summaries in memory, never on disk. Committed Dexie mutation keys
  invalidate changed drafts; broad changes rebuild the list. Imports and other connections use
  that same invalidation path, and closing the database releases the cache and its subscription.
- Duplicate flushes pending edits and opens the new copy through the existing guarded draft
  loader. If flushing forks the open draft, Duplicate follows that copy when the open
  draft was selected. A different selected row keeps its own ID. The original stays unchanged.
  A copy that cannot be opened remains saved and the failure is visible and announced. `workbench.test.ts` pins the active copy and independent edits.
- The way into the list is beside the draft's name (`.draft-switcher`): title field and named Open disclosure, one
  bordered group, popover anchored to the switcher's left edge. Dates are read, not parsed,
  and English like the rest of the chrome.
- The menu deletes one 'scribe at a time, never all of them. Deleting everything is
  `Reset LyricLint…` under Preferences > Local data, beside the claim it undoes, and nowhere else.
  `DraftMenu.svelte.test.ts` asserts the absence at both list states.
- **A `DraftRecord` field is only as safe as the least careful place that rebuilds one.**
  The copiers are `copySnapshot` (`persistence/autosave.ts`), `copyDraft`
  (`persistence/draft-repository.ts`, which `createRecord` ends in), and `writeRecord` (`ui/state/draft-store.svelte.ts`);
  `cloneDraft` (`ui/state/in-memory.ts`) also copies full records;
  shared shapes live in `persistence/copy.ts` (`copySectionLinks`, `copyUnclearMarks`). Adding a field means
  grepping for its siblings, not trusting a list. `persistence.test.ts` populates every
  optional field and asserts the record comes back whole; `workbench.test.ts` drives the real
  copier in its editor stub on purpose.
- A link hands over a lyric as `/workbench/#open=1.<payload>` (`core/handoff.ts`): base64url of
  `deflate-raw` UTF-8 JSON `{ text, title?, geniusUrl? }`. An inline script at the top of
  `src/app.html` takes the fragment out of the address while the page parses, the client `init` hook
  (`handoff-links.ts`) collects it and takes later ones before the router reads them,
  `decodeHandoff` trusts nothing in it, and `openHandoff` writes a new 'scribe through the tail it shares with `importScribe`. It
  never calls `replaceDocument`, a failed flush refuses and stays put, and a refused payload creates
  nothing. Hand-overs run one at a time; one whose text is already open creates nothing; a page opens
  at most `MAX_HANDOFFS_PER_PAGE` and then says to reload. Its messages are fixed text that never
  repeats the link's title, and they wait for the workspace to draw. `static/_headers` severs a
  cross-origin opener of `/workbench/`. It owns no `DraftRecord` field and no control.
- The song names the draft only while it still carries `DEFAULT_DRAFT_TITLE` (exported from
  `draft-repository.ts`, compared against, never respelled). See
  `docs/subsystems/media.md` for what counts as a name worth having.
