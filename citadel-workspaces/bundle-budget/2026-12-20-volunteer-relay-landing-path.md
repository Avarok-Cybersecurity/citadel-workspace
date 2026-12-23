---
before: 403.39
after: 403.47
---
Volunteer relaying's page half (feat/volunteer-relay). What reaches the landing page, and why it
cannot load later:
- `VolunteerTunnelNotification` in CID_ROUTED_NOTIFICATIONS (lib/multi-instance/routing-rules.ts).
  The router runs on every frame from the first connection; a volunteer's tunnel notices arrive
  unsolicited, and without the entry they would reach no tab, or another session's.
- Reading `via` from a path report (lib/ice-servers/path.ts parsePeerPathReport), which the eager
  auto-connect service runs for every path change; one line.
Nothing else here reaches the landing path: the Volunteer Mode and consent rows, their hook, copy
and requests load with Settings, and the chip's volunteer label and heart with the chat header.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile: the UI
source at the commit before this change at 403.35 and 403.39 KB; with it, five builds at 403.41,
403.43, 403.44, 403.44 and 403.45 KB. Reverting only those two lines measured 403.39, the base's
own upper figure. The entry takes the larger base figure, and the largest merged figure plus
0.02 KB for build-clock jitter.
