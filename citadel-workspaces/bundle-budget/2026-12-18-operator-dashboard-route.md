---
before: 400.52
after: 400.68
---
The /operator route (docs/plans/operator-dashboard/PLAN.md). What reaches the landing page is the
route itself and nothing of the dashboard: its path in app-route-paths.json (which the router and
the hosted Worker's route table both read), its tab title in DocumentTitle.tsx (a route without one
fails the type check), and the lazy `import("./pages/Operator")` and its <Route> in app-routes.tsx.
The page, its charts, the answer readers and the agent port load only when /operator opens; the
way in (OperatorLink) is part of the lazy /agent page.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile, twice each:
the branch with those four files as on origin/master at 400.52 and 400.50 KB; the branch as
committed at 400.64 and 400.64 KB, and at 400.65 KB (rounded; over 400.65 by under 0.005) in the
pre-push tier's own build, whose build stamp differs. The entry takes the larger before figure, and
the largest after figure plus 0.03 KB: the 0.02 KB of build-clock jitter the 2026-12-16 handover
entry describes, and the tier build's rounding.
