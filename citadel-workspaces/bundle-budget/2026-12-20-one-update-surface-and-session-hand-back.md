---
before: 403.37
after: 405.70
---
One update surface and the session hand-back after an agent restart (fix/updater-once).
What reaches the landing page, and why each part cannot load later:
- The owner of update state (lib/update/update-surface.ts) and its three small stores
  (lib/update/agent-side.ts), read by the banner stack, which the landing page draws: a newer page
  build is offered there from the first frame, and the same row must be the only one once the
  agent's side is known. The agent's side itself still arrives with the lazily loaded watcher.
- The press (lib/update/run-update.ts, start-update.ts): it runs on a build that is by definition
  superseded, and on a page no service worker controls that build's lazy chunks may already be
  gone from the server, so the one thing an out-of-date page must still be able to do cannot sit
  behind a chunk it would have to fetch.
- The banner's agent part (components/update/UpdateOfferBanner.tsx, UpdateProgressView.tsx, the
  agent's fields in lib/pwa/update-progress.ts): the same component that drew the page-only banner,
  now with the combined offer, the agent's headline and a failure's reason.
- Handing the kept sessions back before the first mirror (lib/mobile-onboarding/kept-sessions-back.ts,
  kept-sessions-wait.ts, the writer's order in installed-agent-writer.ts, lib/websocket/mirror-trace.ts)
  and the "signed out" report's wait for it (lib/connection/sessions-lost-with-agent.ts): this is
  the connection's own start-up, which runs when the page first binds to the agent, before any route.
- Dating the browser's copy before a takeover (lib/mobile-onboarding/claim-guard.ts, read in
  page-transport-config.ts, kept in installed-agent-recovery.ts) and the trigger of the lease
  recovery (installed-agent-writer.ts, with its outcome in lib/websocket/page-mirror-steps.ts): both
  are the transport choice and the mirror schedule, which run as the page connects. 0.28 KB.
Loaded later, and not counted here: the lease recovery itself (lease-recovery.ts) and the stale
copy's words (claim-guard-words.ts); the two rows only an agent's facts can raise and the words they
say (components/update/UpdateAgentRow.tsx, lib/update/compat-words.ts), which were 0.5 KB of this
before they were split out; the unasked update and the agent's installer, with the watcher.
Removed from the app: the separate agent strip, its confirm dialog and its outcome row (they were
in the watcher's lazy chunk, so the landing path does not shrink by them).
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile: origin/master
b6af9dde7 at 403.34 and 403.37 KB; this branch at 405.37, 405.39 and 405.40 KB, and at 405.67 and
405.68 KB with the claim guard and the lease recovery. The entry takes the
largest master figure, and the largest merged figure plus 0.02 KB for build-clock jitter.
