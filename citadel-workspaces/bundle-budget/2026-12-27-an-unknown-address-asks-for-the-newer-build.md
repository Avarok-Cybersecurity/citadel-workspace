---
before: 410.97
after: 411.46
---
An address the cached build does not know asks at once whether a newer build has it, and takes that build.
What reaches the landing page is the shared half: the question itself (lib/pwa/deployed-build.ts), which the
version poll already on this path now uses too; the reload that answers whether it could; the hash a terminal
encoded, put back before the router reads the address (lib/boot-links.ts); and the first screen's header and
card as components of their own, so the pages outside the shell draw them instead of copies. The first screen
is the landing page, the poll starts with the app and the router reads the address once, so none of it can
load later. The 404 page and the sign-in page stay in chunks of their own.
Measured with `npm run build` and `check:bundle` on one machine, the base at 2140905ba.
