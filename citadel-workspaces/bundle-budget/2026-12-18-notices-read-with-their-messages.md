---
before: 400.48
after: 400.96
---
A message's notice is read when the message is (fix/unread-ssot): the bell kept a red 1 for a
message already read in its conversation, because the notice carried a read flag of its own that
only a layout change and the bell itself ever set.
What reaches the landing page, and why it cannot load later:
- The read sources' registry and the derivation (lib/notification-service/notice-reads.ts). The
  notification service is eager because the landing page's Active Sessions strip shows each
  session's unread count (OrphanSessionsNavbar, useOrphanSessions), and that count is now derived
  from the sources, so the registry is imported by the service itself.
- The two sources (lib/p2p/peer-notice-reads.ts, lib/group-conversations/group-notice-reads.ts),
  registered where their stores are built (the messenger's constructor, the group notification
  bindings), both already on the landing path.
- Taking a read notice off the system's surface: only the diff of what was unread and its tag
  (os-withdraw.ts readSince, os-tag.ts) are eager; closing the shown notifications loads with the
  delivery's own lazy chunk (browser-notification.ts).
Measured with `npm run check:bundle` after `npx vite build` on this branch: 400.94 KB. The entry
takes the previous entry's merged figure (400.48 KB, the 0.15.30 tree this branch starts from) as
`before`, and the branch figure plus 0.02 KB for the build-clock jitter the 2026-12-16 handover
entry describes.
