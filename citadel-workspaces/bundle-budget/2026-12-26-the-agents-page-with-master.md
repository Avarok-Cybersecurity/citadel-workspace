---
before: 408.91
after: 409.03
---
The agent 0.15.40 branch with master 6d73e4bf0 merged in. Both sides had entries that fit on their own;
together they measure 0.08 KB more than the entries add up to. The connection error is the part they
share: it chooses between Chrome's permission, an agent that is away and an agent that is not set up
(lib/mobile-onboarding/installed-agent-recovery.ts), and the connection that the landing page opens
raises it, so none of it can load later.
Measured with `npm run build` and `check:bundle` on one machine: the merge at 408.99 KB. before is what
the entries add up to; after is the reading plus 0.04 KB for the difference between build machines.
