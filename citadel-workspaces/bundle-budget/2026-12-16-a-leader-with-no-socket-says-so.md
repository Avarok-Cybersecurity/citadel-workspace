---
before: 407.56
after: 407.99
---
A leader with no agent socket answers "what does the agent offer?" with "not connected" within the
follower's ack deadline, instead of never (lib/agent-conversations/agent-not-connected.ts: the bounded
wait, the typed error, and the follower's reading of the leader's ack). It stays eager: capabilities.ts
and the follower's route (websocket-service/module-init.ts) are on the critical path already, and the
answer is needed exactly when the agent is gone, which is no time to fetch a chunk. Loading only the
follower's reading lazily made it larger (0.21 KB over rather than 0.19 KB), not smaller.

Re-sized on master 1332fec1b (2026-12-26), where the same change adds more than it did on 16 December.
Builds of master measured 407.56 and 407.57 KB, and of master plus this change 407.97 and 407.99 KB. The
build's own clock is part of the bundle, so the entry takes the smallest before and the largest after.
