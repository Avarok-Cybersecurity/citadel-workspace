---
before: 405.78
after: 405.98
---
A browser whose agent claimed the accounts while the installed agent restarted for an update, and
whose mirrors were refused from then on, named its own agent as the store's last writer, and the
page that last ran it skipped the read and assumed the same. Either way, "an installed agent lives
here, ask first" read no evidence, and the in-page agent started unasked at every restart.
That an installed agent ever answered a dial from this browser is now durable evidence
(idb-hash-store.ts's answered record, written by page-loopback.ts when a loopback candidate
answers), and it outranks both. The write sits in the loopback candidates and the read in the
unanswered-evidence gather (page-transport-config.ts). Both run while the page chooses its
transport, before any route loads, so they stay eager.
Measured with `npm run build && npm run check:bundle`, same machine and lockfile, twice each: the
integration branch at 405.77 and 405.78 KB without the change, 405.94 and 405.94 KB with it. The
entry takes the larger figure before, and the larger figure after plus 0.04 KB, the build-clock jitter
seen between two builds of this branch earlier today.
