---
before: 406.88
after: 407.06
---
A wake the agent raises opens its account with `open=wake:<token>` (docs/plans/wake-notifications.md,
stage 3c). The account link is read on the landing page, before anything else renders, so what
reads it is landing code and cannot load later:
- the wake target in the account link's parser (lib/onboarding/account-link.ts, link-target.ts),
  which refuses a malformed token whole;
- keeping the token as the wake link it is, for that account on the link's server
  (lib/onboarding/keep-link-target.ts), taken from account-link-runner.ts.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile, on
release/agent-0.15.37: the tree just before this change (37e748118) at 406.88 KB; the tree with it
at 407.04 and 407.02 KB. after takes the largest plus 0.02 KB for build-clock jitter.
