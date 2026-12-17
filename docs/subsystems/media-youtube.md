# YouTube: the second source, asked for every session

Touches: `src/lib/ui/state/media-youtube.ts`, `src/lib/ui/media/MediaVideo.svelte`,
`src/lib/ui/state/media-test-youtube.ts`, `src/lib/ui/state/media-video-focus.ts`

## The rules

- The playback opt-in is per session and deliberately not persisted; `loadYouTubeApi()`
  loads the player script only after that opt-in, never at module scope; the host is
  `youtube-nocookie.com`.
  A remembered video comes back pending, waiting on a press.
- When `PUBLIC_YOUTUBE_API_KEY` is set, the audio picker can search for embeddable videos
  after a Search press. A selected result passes its title into the existing attachment path.
  Without a key, the external YouTube search link remains. Search does not load the player
  or grant the playback opt-in.
- The source hides the async gap: `seekTo`'s target is reported from `time` until the player
  agrees (back-2-then-resume must not move five seconds, and there is a test with read
  latency). `getCurrentTime` polls at 250ms while playing only.
- `playbackRates` is the offer; `availableRates` is that list intersected with what the
  source can do. `preservesPitch` has no YouTube counterpart and is not faked.
- No schema bump: `source`/`videoId` are unindexed on the live `version(2)` `mediaHandles`
  table, and absence reads as `'file'`.
- The player must be visible (embed terms, 200×200 minimum, `px` deliberately, not `rem`).
  Workspace mounts it in a stable `.workspace-video` sibling outside the editor and panel,
  floating in 16:9 at the editor’s bottom-right on every desktop width, including expanded writing, above audio/navigation on portrait phones, and beside the
  task region on landscape phones. Switching
  Write, Review, or Tools cannot hide or rebuild it (`MobileMedia.svelte.test.ts` pins
  visibility, element identity, and dimensions). Independent `RightPanel` usage retains
  its own video mount (`RightPanel.svelte.test.ts`).
- `media-test-youtube.ts`'s load count is what makes "nothing has contacted Google" an
  assertion rather than a hope.
- After a pointer focuses the video iframe, `keepVideoShortcuts` returns focus to the
  labelled video group without scrolling, so Escape and the other workbench shortcuts
  remain available. Tab entry and fullscreen retain YouTube's keyboard controls.
  Events inside that cross-origin frame cannot reach the workbench; Escape there belongs
  to the provider or browser. Unrelated frames and focus outside the document stay untouched.
  `media-video-focus.svelte.test.ts` exercises real clicks inside an opaque-origin iframe.
