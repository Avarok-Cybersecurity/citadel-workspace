---
before: 397.94
after: 398.25
---
The browser tab reads "(N) <Workspace>" inside a workspace (owner request 2026-12-16): N is the
notification bell's own count for this tab's session, the workspace name is this tab's. The title is
written by DocumentTitle, which App mounts above the routes so every route keeps a title, so the
little that decides it is eager: the formatter (lib/document-title.ts), the bell's count
(bellUnreadCount) and the session-scoped notification hook the bell now shares with it
(components/notification/use-session-notifications.ts). NotificationService, connectionManager and
the event emitter were already on the critical path; nothing new was pulled in with them.
The same component also writes the ringing-call title, through the override store in
lib/document-title.ts, so one writer owns document.title and a title saved at ring start is never
put back stale.
Measured on this branch, off master d960ea8bc, against the 397.94 KB budget: 398.20 and 398.22 KB
before the ringing override, 398.23 KB with it (+0.29 KB). The entry takes the largest, plus 0.02 KB
for the build-clock jitter the 2026-12-16 handover entry describes.
