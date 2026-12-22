---
before: 407.89
after: 409.75
---
A call asks whose a signal, a media session and a frame are before it acts on them
(fix/call-identity-page).
What reaches the landing page, and why it cannot load later today:
- The rules themselves (lib/call/identity/: the signal gate, the answering window, the agreement
  on one connection, the ledger of what the call is attached to) are called from the call
  manager's signal handling and session lifecycle, and the call manager is part of the landing
  chunk: the call provider is mounted with the app so that an incoming call rings on any page.
  They are 1.7 KB of this.
- Routing: a `call:signal` carries its recipient (lib/p2p/message-handler.ts), the new signal has
  its delivery class (lib/p2p/delivery-class.ts), and the leader's frame relay asks whether the
  sending tab holds the session (lib/multi-instance/media-frame-relay.ts). These run as the page
  binds to the agent. They are the rest.
Loaded later, and not counted here: the diagnostics' identity lines (identity-text.ts) and the
"open in another window" notice (CallElsewhereNotice.tsx), both in the lazy CallHealthSection
chunk; the frame relay says a refusal on the event bus instead of importing the ledger, and the
names the provider listens for are in a module of constants (identity-events.ts), so listening
brings no rule with it.
This is expected to come back off the landing path when the call manager loads on demand (#515,
open): the rules live behind it. Lower the budget by what is measured then.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile:
origin/master bacac3f67 at 406.87 KB; this branch at 408.67 and 408.73 KB. The entry adds the
larger difference (1.86 KB) to the figure before it.
