---
before: 406.71
after: 406.84
---
One notice at a time on the first screen, and none over its legal links (fix/update-clutter).
What reaches the landing page, and why it cannot load later: the first screen itself
(components/first-screen/FirstScreen.tsx) now publishes its footer's height through the shared
usePublishedHeight hook, so the toast stack stands above the legal links, and passes the accounts
whose card already says "Signed out" to the line above the card, so a sign-out is said once. Both
are the landing page's own drawing. The mirror notice, now a toast, stays in its lazy chunk.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile: this
branch's base (master plus a Rust-only change) at 406.71 KB, this branch at 406.82 KB. The entry
takes that plus 0.02 KB for build-clock jitter.
