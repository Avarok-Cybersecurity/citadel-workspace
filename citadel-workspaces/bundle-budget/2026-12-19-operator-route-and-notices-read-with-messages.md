---
before: 400.45
after: 401.13
---
One entry for the release that merges the operator dashboard (feat/operator-dashboard), notices read
with their messages (fix/unread-ssot) and the reattach integrity fix (fix/reattach-integrity, Rust
only, nothing on the landing path). It replaces the operator branch's entry (400.52 to 400.68 KB) and
the unread branch's (400.48 to 400.96 KB), so that one measured figure describes the tree that ships.
What reaches the landing page, and why each part cannot load later:
- The /operator route: its path in app-route-paths.json (read by the router and the hosted Worker's
  route table), its tab title in DocumentTitle.tsx, and the lazy import and <Route> in
  app-routes.tsx. The page, its charts, the answer readers and the agent port load only when
  /operator opens; the way in (OperatorLink) is part of the lazy /agent page.
- Notices read with their messages: the read sources' registry and derivation
  (lib/notification-service/notice-reads.ts) are imported by the notification service, which is
  eager because the landing page's Active Sessions strip shows each session's derived unread count.
  The two sources (lib/p2p/peer-notice-reads.ts, lib/group-conversations/group-notice-reads.ts) are
  registered where their stores are built, both already on the landing path. Of withdrawing a read
  notice from the system's surface, only os-withdraw.ts readSince and os-tag.ts are eager; closing
  shown notifications loads with the delivery's own lazy chunk (browser-notification.ts).
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile, twice each:
origin/master 9738abcc8 at 400.44 and 400.45 KB; the release branch with all three merges at 401.11
and 401.08 KB. The entry takes the larger master figure, and the larger merged figure plus 0.02 KB
for the build-clock jitter the 2026-12-16 handover entry describes.
