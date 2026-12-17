---
before: 399.66
after: 399.77
---
With nobody signed in in this browser, a newer build is taken without the deploy banner
(lib/pwa/silent-update.ts). What stays eager is only the router installed in watchThisBuild before any
notice can be raised, and the dynamic import of its page side (silent-update-page.ts, its own chunk with
the session singletons): a notice raised before the router existed would have been the banner. Measured
in one checkout: 399.66 KB with the release branch's src, 399.75 KB with this change. The entry takes
that, plus the 0.02 KB jitter the build's own clock adds between builds.
