---
before: 415.03
after: 415.18
---
A workspace has a page for people outside it. Its screen, port and rules load when that page is opened
(components/publishing/PublishedPageView.tsx, lazy). What the landing page holds is what it already holds
for every permission and every lazy file: the names of the two new permissions
(lib/permissions-service/types.ts) and the new files' names in the list the build preloads from.
Measured with `npx vite build` and `check:bundle` on one machine: 415.15 KB. before is what the entries
add up to; after is the reading plus 0.03 KB for the build's jitter.
