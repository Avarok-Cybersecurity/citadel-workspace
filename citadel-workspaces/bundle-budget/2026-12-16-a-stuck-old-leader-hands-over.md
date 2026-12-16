---
before: 397.86
after: 397.94
---
An old-build leader that is handing over to a newer tab now does so within HANDOVER_GRACE_MS, even when a
request it is still running never finishes (lib/multi-instance/stale-leader-handover.ts). And a tab that is
stale only because a newer build is deployed may still lead and connect (tab-staleness.ts). Without the
first, a newer tab sat behind a leader that dropped every request; without the second, no tab reconnected
after an agent restart (the 2026-12-16 lockout). Both stay eager: they are part of the leader election and
the socket gate, which run before the landing page can reach the agent, and the refusal text that names
why a tab steps aside is longer. Measured on master af34956b6, after #450 and #451 had grown the critical
path to the baseline's edge. Three builds of the same tree measured 397.89 KB (local), 397.90 KB (the
merge queue: 0.04 over) and 397.92 KB (the pre-push tier's build). The build's own clock is part of the
bundle, so the compressed size moves by a few hundredths between builds. The entry takes the largest,
plus 0.02 KB for that jitter.
