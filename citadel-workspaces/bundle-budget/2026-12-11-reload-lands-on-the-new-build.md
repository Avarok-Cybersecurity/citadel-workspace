---
before: 363.25
after: 363.59
---
Reload on an out-of-date tab waits for the new service worker to finish installing before it reloads
(lib/pwa/apply-waiting-update.ts: the bounded install wait and one shared attempt), and the deploy
banner says "Updating…" meanwhile. It stays eager: the tab that runs it is by definition a superseded
build, whose lazy chunks a deploy may already have removed from the server, so the way out of it
cannot depend on fetching one.
