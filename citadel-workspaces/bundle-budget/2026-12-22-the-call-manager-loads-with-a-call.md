---
before: 406.87
after: 403.04
---
The call manager loads when a call is placed or arrives (perf/call-manager-on-demand).
CallProvider is mounted for the whole app, so that a call survives navigation, and its runtime
imported the manager statically: the manager, its signal handling, the reducer and the media-session
lifecycle were downloaded before the landing page could render, for a feature that exists only in a
call. The runtime already built the manager in an async step, beside two other dynamic imports
(components/call/use-call-runtime.ts); the manager's module now loads there with them.
Still on the landing path, and why: the provider's hooks, which must be listening before a call
arrives, and the call transport, which the leader tab builds in the same turn to end the call of a
tab that is closing (use-call-departure.ts).
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile: master
3f1b04d84 at 406.87 KB; this branch at 402.54 KB, 4.33 KB less. The entry lowers the budget by
3.83 KB and not by all of it: master stood 0.07 KB under its budget, where a changed chunk name
alone moves the total by more (it failed "over budget by 0.00 KB" and "by 0.01 KB" on changes that
added nothing), so 0.50 KB of the saving is kept as room for that.
