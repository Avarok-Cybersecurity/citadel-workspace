---
before: 402.72
after: 403.81
---
A call asks whose a signal, a media session and a frame are before it acts on them
(fix/call-identity-page).
What reaches the landing page, and why each part cannot load later:
- The ledger of what the tab's call is attached to (lib/call/identity/call-identity.ts) and the
  two hooks that read it (components/call/use-inbound-media.ts, use-call-taken-elsewhere.ts).
  The call provider is mounted with the app so that an incoming call rings on any page, and its
  inbound gate decides, for every media-session answer on the socket, whether this tab asked for
  it: an answer can arrive before any call code has loaded, and it must not be admitted then.
- Routing: a `call:signal` carries its recipient (lib/p2p/message-handler.ts), and the leader's
  frame relay asks whether the sending tab holds the session
  (lib/multi-instance/media-frame-relay.ts). These run as the page binds to the agent.
Loaded later, and not counted here: the rules themselves (the signal gate, the answering
window, the agreement on one connection, the held-elsewhere lifecycle) are called from the call
manager and load with it, in its chunk; the diagnostics' identity lines and the "open in another
window" notice are in the lazy CallHealthSection chunk; the frame relay says a refusal on the
event bus instead of importing the ledger; and the names the provider listens for are in a module
of constants (identity-events.ts), so listening brings no rule with it. Before the call manager
loaded on demand this entry was 1.86 KB.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile:
origin/master d6e9d13d3 at 402.72 KB; this branch, merged with it, at 403.79 KB. The entry takes
that figure plus 0.02 KB for build-clock jitter.
