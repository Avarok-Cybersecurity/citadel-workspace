---
before: 397.94
after: 398.24
---
The browser tab reads "(N) <Workspace>" inside a workspace (owner request 2026-12-16): N is the
notification bell's own count for this tab's session, the workspace name is this tab's. The title is
written by DocumentTitle, which App mounts above the routes so every route keeps a title, so the
little that decides it is eager: the formatter (lib/document-title.ts), the bell's count
(bellUnreadCount) and the session-scoped notification hook the bell now shares with it
(components/notification/use-session-notifications.ts). NotificationService, connectionManager and
the event emitter were already on the critical path; nothing new was pulled in with them.
Measured on this branch, off master d960ea8bc, against the 397.94 KB budget: 398.20 KB (local build)
and 398.22 KB (the pre-push tier's build). The entry takes the larger, plus 0.02 KB for the
build-clock jitter the 2026-12-16 handover entry describes.
