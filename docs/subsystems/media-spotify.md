# Spotify: the third source with no cue, no rate, and a sign-in that must survive itself

Touches: `src/lib/ui/state/media-spotify.ts`, `src/lib/ui/state/spotify-auth.ts`

## The rules

- The rate is `[1]` permanently (`reconcileRates` narrows and announces once); the picker
  states it as a fact under the control.
- The way in is a search (one field, link-or-query); a sign-in redirect carries the intent
  through `sessionStorage`, and `resumeSignIn` re-parses it: a link attaches, a query
  reopens the picker (`takeResumedQuery`, cleared on read).
- Switching tracks pauses the one playing. Player state and poll results are ignored until
  the attached track has been sent to the device, so the old one cannot rename or move it.
- There is no cue: attaching fetches metadata only, the `PUT /me/player/play` is deferred to
  the first `play()` (`started`), and a restored playhead is spent as `position_ms` there,
  never as a seek. Both layers are used on purpose: SDK for playback/position, Web API for
  exactly two calls; never the Connect poll.
- The deployed build ships without Spotify (`PUBLIC_SPOTIFY_CLIENT_ID` unset in production,
  `spotifyAvailable` gates the picker). Local opt-in goes in `.env.development.local`; the
  `.development.` is load-bearing, `.env.local` reaches `vite build`. The suite pins its own
  value in `vite.config.ts`. Dev mode is permanent (5-user allowlist, `/search` capped at
  10, no batch endpoints; do not "optimise" the metadata read into one).
- Tokens live in `sessionStorage`, neither longer (credential at rest; untouched-page reach)
  nor shorter (module memory dies on reload); a refused refresh (400 or 401) clears storage
  too. A network failure, 429 or 5xx keeps the tokens, and `spotifyAccessToken` rejects so
  callers say Spotify could not be reached rather than that the sign-in expired.
- Spotify refuses the *name* `localhost`, and its `Insecure` error means the host: dev runs
  on `https://127.0.0.1:5173/`. `spotifyRedirectAllowed()` reports, never rewrites: a
  retargeted origin loses the PKCE verifier.
- The sign-in is a full-page redirect; `attachSpotify` is re-entrant and runs **after**
  `openFor` at boot. The client id is committed (not a secret; runtime env vars never reach
  the bundle, and `envPrefix` carries `PUBLIC_`).
- The attribution mark is a brand requirement: the one literal color in the stylesheet
  outside the favicon, 21px floor, opens in a new tab. `trackId` is its own field, never a
  reused `videoId`; the store's `forget()` exists because pending fields are cleared in
  several hand-written runs.
- `media-spotify.test.ts`'s stub SDK makes "attaching plays nothing" an assertion.
