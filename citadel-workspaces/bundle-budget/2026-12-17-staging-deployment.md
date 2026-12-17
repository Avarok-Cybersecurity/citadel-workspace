---
before: 399.63
after: 400.37
---
The staging deployment: the page learns which deployment served it from its meta tags.
What reaches the landing page, and why it cannot load later:
- lib/deployment/page-meta.ts: every hosted address (workspace-address.ts, the slug's host,
  admission copy, the agent's run command) now derives from the page's tenant domain instead of a
  production constant, and the landing page resolves addresses before any route loads.
- The "Staging" banner (components/deployment/StagingBanner.tsx), mounted above the routes so it
  shows on every screen of staging; a few hundred bytes, and its utilities in the one stylesheet
  Tailwind emits. Lazy-loading it would move the component, not the stylesheet's share.
The staging password field and its SHA3 code are create-flow code and load with /create.
Measured with `npm run check:bundle` after the hooks' `vite build`: 400.33 and 400.35 KB on two
builds of this change; the entry takes 400.35 plus 0.02 KB for the build-clock jitter the 2026-12-16
handover entry describes. `before` is the 2026-12-17 release entry's figure for origin/master fc2f85f20.
