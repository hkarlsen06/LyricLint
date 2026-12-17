# Apple Music: the fourth source, and the only remote one production ships

Touches: `src/lib/ui/state/media-apple.ts`, `scripts/apple-music-token.mjs`

## The rules

- The developer token is not a secret: inlined as `PUBLIC_APPLE_MUSIC_TOKEN` (a **build**
  variable; runtime vars never reach the bundle), signed by the `.p8` that never leaves the
  minting machine, capped at six months. `appleMusicConfigured` reads `exp`, because the real
  failure is a stale token, and it must surface as the picker not drawing, not as a 401
  under a press. Rotate with `bun run token:apple -- --key <path>`; `ieee-p1363` in that
  script is load-bearing.
- `setQueue({ startPlaying: false })` is the cue; `playbackTimeDidChange` feeds the mirror
  but `time` answers from `currentPlaybackTime` (`rawTime()`, behind `started`). A tap
  stamps `liveTime()`, and reading the event-fed mirror there made every sync anchor early
  by a jitter no offset could fix. The stub's `emit` moves the property with the event and
  `advance()` moves it without one, or the bug is invisible.
- The seek hold reports the target until the player agrees, and its give-up tally ignores
  the burst of stale events still carrying the origin (`settleToleranceSeconds` /
  `settleMaxEvents`); only an event that is neither origin nor target counts.
  `media-apple.test.ts` drives a burst longer than the tally.
- A seek before the first press is remembered and spent on the first play; the queue is
  built at `known` and rebuilt (`queuedAt`) if the position moved before starting.
- A remembered song is always pending, because asking MusicKit whether it holds a token means
  loading Apple's script, which an untouched page must not do.
- The press may not pay for the script and the pop-up in that order: `prepareAppleMusic`
  runs when the audio dialog opens (pinned in `MediaPicker.svelte.test.ts`), and
  `authorizeAppleMusic` watches `window.open` for the blocked pop-up. MusicKit's promise
  stays pending forever on one, and everything downstream (`busy`, the picker) hangs with
  it. `blocked` is its own outcome. The user token is per origin, which is why no ordinary
  session tests this path; `media-store.test.ts` drives it end to end and asserts on `busy`.
- The search uses the developer token (no sign-in) against `music.storefrontId`. The link
  parser checks `?i=` before the path, because Apple's share sheet copies album URLs and the
  album id in the path is valid.
- The attribution is Apple's own lockup, unmodified: an `<img>` (inline SVGs collide on
  Illustrator's ids), inlined as a data URI via the `vite.config.ts` exception, `<picture>`
  with a `prefers-color-scheme` source, aspect ratio in CSS not integer attributes
  (`MediaStrip.svelte.test.ts` measures the box), 21px tall.
- Catalogue limits are the catalogue's: no producers exist to fetch, writers are one flat
  `composerName` passed through unsplit, the label is the played release's. Absent fields
  are left out, not emptied. The read asks `include=albums` for the label.
- A refused play names its reason. `playbackFailureMessage` reads MusicKit's `errorCode` (or a
  `DOMException`'s `name`) from `mediaPlaybackError` and a rejected `setQueue`, `play()` or `seekToTime`,
  gives a sentence to the codes a user can act on (`DEVICE_LIMIT` first), and appends any other
  code in parentheses. MusicKit's logger is silent by default, so the strip is the only place the
  reason shows. `CONTENT_RESTRICTED` names the playback refusal and keeps the code for reporting.
- Unverified: whether `playbackRate` holds on DRM-protected full tracks. If not, `rates`
  narrows to `[1]` in the `apple()` factory and the picker gains the third fact.
