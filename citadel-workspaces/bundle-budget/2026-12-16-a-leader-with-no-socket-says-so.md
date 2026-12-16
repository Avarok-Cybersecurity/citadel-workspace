---
before: 397.86
after: 398.09
---
A leader with no agent socket answers "what does the agent offer?" with "not connected" within the
follower's ack deadline, instead of never (lib/agent-conversations/agent-not-connected.ts: the bounded
wait, the typed error, and the follower's reading of the leader's ack). It stays eager: capabilities.ts
and the follower's route (websocket-service/module-init.ts) are on the critical path already, and the
answer is needed exactly when the agent is gone, which is no time to fetch a chunk. Loading only the
follower's reading lazily made it larger (0.21 KB over rather than 0.19 KB), not smaller.
