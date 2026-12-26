---
before: 406.03
after: 406.62
---
Contacts that went, and who removed them (feat/ended-pair-reasons).
What reaches the landing page, and why each part cannot load later:
- Routing the agent's ContactsRemovedNotification to the tab whose session it names
  (lib/multi-instance/routing-rules.ts, the notification's name from lib/contacts-removed/read.ts):
  the router runs as the page binds to the agent, and a notice routed by request id would reach
  another session's tab.
- Reading the notice and keeping it until it is shown (lib/contacts-removed/read.ts, pending.ts):
  a dial refused because the registration is gone is recognised in the auto-connect loop
  (lib/p2p-auto-connect-service/connection-logic.ts), which runs as the page connects, so the
  retry stops instead of backing off for ever.
Loaded later, and not counted here: the notice itself (components/contacts/RemovedContactsDialog.tsx
and its hook), now a lazy chunk (lazy-removed-contacts.ts) that reads what is pending when it mounts;
it was 0.52 KB of this before it was split out.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile: origin/master
37a5c1600 at 405.99 KB; this branch at 407.08 KB with the dialog on the landing path, then 406.56
and 406.60 KB with it lazy. The entry takes the largest figure plus 0.02 KB for build-clock jitter.
