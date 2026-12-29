---
before: 415.03
after: 415.21
---
A call lives while its media arrives (lib/call/call-liveness.ts, call-liveness-binding.ts), and a send
says what it is, so that its failure can be judged by that (lib/p2p/delivery-class.ts,
send-failure.ts). Both change modules the landing page already loads with the connection layer: a call
can ring there. The words and the button for a chosen route load with the chats, not here.
Measured with `npm run build` and `check:bundle` on one machine. before is what the entries add up to.
