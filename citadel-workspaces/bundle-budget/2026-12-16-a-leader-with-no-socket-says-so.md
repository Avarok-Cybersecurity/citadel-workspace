---
before: 397.94
after: 398.23
---
A leader with no agent socket answers "what does the agent offer?" with "not connected" within the
follower's ack deadline, instead of never (lib/agent-conversations/agent-not-connected.ts: the bounded
wait, the typed error, and the follower's reading of the leader's ack). It stays eager: capabilities.ts
and the follower's route (websocket-service/module-init.ts) are on the critical path already, and the
answer is needed exactly when the agent is gone, which is no time to fetch a chunk. Loading only the
follower's reading lazily made it larger (0.21 KB over rather than 0.19 KB), not smaller.

Re-sized on master 64d2d1d25, after #452's own entry. Three builds of master plus this change measured
398.20, 398.21 and 398.21 KB. The build's own clock is part of the bundle, so the compressed size moves by
a few hundredths between builds; the entry takes the largest plus 0.02 KB. A change queued behind this one
may move the baseline again.
