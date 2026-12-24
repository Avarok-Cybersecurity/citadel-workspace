---
before: 405.65
after: 406.91
---
Sign-in keeps where the visitor was going (docs/plans/wake-notifications-flow-and-tests.md).
What reaches the landing page, and why each part cannot load later:
- The one list of app destinations and its check (src/app-destinations.json,
  lib/destinations/destinations.ts): the boot reads `?return=` and the loader keeps the
  destination before anything else renders, and both must refuse what is not an app page.
- The kept destination (lib/destinations/pending-destination.ts, leave.ts): written as the
  loader sends a signed-out visitor away, and taken by resolvePendingRedirect, which the
  landing page's sign-in already calls.
- An account link's target held in sessionStorage (lib/onboarding/link-target.ts), read as the
  link is opened.
Loaded later, and not counted here: the push lifecycle (lib/push/browser-lifecycle.ts and what
it imports), behind lib/push/lazy-lifecycle.ts; it was 0.31 KB of this before it was split out.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile: origin/master
bacac3f67 at 406.87 and 406.85 KB; this branch at 408.27 KB with the push lifecycle on the landing
path, then 407.97 and 407.96 KB with it lazy. The entry takes the largest figure plus 0.02 KB for
build-clock jitter.
Measured again for release/agent-0.15.37, which lands this on origin/master 4fc627a95: master at
405.63 and 405.65 KB; this tree through stage 2 (a wake notice's link opens for its recipient
alone, which adds the wake link's parse, ~0.04 KB, and has no entry of its own) at 406.85 and
406.89 KB. The figures above replace bacac3f67's (406.87 -> 407.99) and take the largest plus
0.02 KB, as before.
