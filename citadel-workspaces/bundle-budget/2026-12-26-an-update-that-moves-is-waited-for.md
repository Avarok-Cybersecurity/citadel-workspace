---
before: 407.61
after: 408.70
---
An update is waited for as long as its download moves, instead of 30 s in all. lib/pwa/follow-install.ts
reads the new worker's byte count for that, and apply-waiting-update.ts asks once more for a worker the
browser threw away and carry-on.ts goes on by itself when a dropped line is back. Both are on the landing path
because the crashed page's button and the stale tab's reload are, and neither may depend on a file of a
build that is being replaced. Measured with `npm run build` and `check:bundle` on one
machine at f307e23d5.
