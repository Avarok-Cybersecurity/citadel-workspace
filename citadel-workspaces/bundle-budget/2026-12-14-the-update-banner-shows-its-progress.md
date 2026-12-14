---
before: 393.76
after: 396.51
---
The update banner's progress and the agent's download count (owner-approved 2026-12-14, boards F, G
and B), both sizes measured on this machine: the branch before (393.76, at "Allow access") and
after (396.51), +2.75 KB.

The deploy banner is in the strip stack every page draws from the first frame (OfflineBanner.tsx),
so its pressed states come with it: the progress store (lib/pwa/update-progress.ts) the worker's
stage events feed, the byte listener and the stage events in apply-waiting-update.ts, the open
view with its bar and steps (DeployBanner.tsx, update-banner.css), the "Updated to the latest
version" pill and its mark (UpdatedPill.tsx, updated-mark.ts, reload-after-update.ts), and the
phone card's byte count of the in-page agent (agent-download.ts). A press has to answer at once and
the pill has to show on the first frame after the reload, so none of it can load later.
