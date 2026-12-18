---
before: 403.90
after: 404.16
---
The call-handover follow-ups (branch fix/call-handover-followups). What reaches the landing page,
and why it is not loaded later yet:
- The busy notice's second button and its switch (components/call/busy-notice.ts,
  use-switch-to-caller.ts, the DeclinedInvite the decline now carries): an invite can arrive on the
  landing page itself, and the provider that starts the call-back is mounted above the router.
- A remote tile's "Connecting video…" state and the decoder's hold after a gap (ParticipantTile,
  media-decoders.ts, peer-receiver.ts): the call surface and its receive path.
- The catch-up after a leader handover (lib/agent-conversations/bind-agent-conversations.ts,
  lib/file-transfer/agent-held-sync.ts): bound when the session starts, which is before any route.
Measured with `node scripts/check-bundle-budget.mjs` after `npx vite build`, on a007f80eb (before)
and on this branch (after), in the same checkout.
