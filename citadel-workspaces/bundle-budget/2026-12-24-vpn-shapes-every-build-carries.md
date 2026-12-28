---
before: 412.01
after: 412.29
---
VPN (docs/plans/vpn) adds, in every build and on purpose, a few names the landing path must hold
even where the VPN surface is compiled out (`__VPN__` off; the section, its words, the Volunteer
parts and the admin card all load by import() only in a VPN build):
- `VpnNotification` in the CID-routed set (lib/multi-instance/routing-rules.ts): a VPN agent sends it
  to every window of the session, and routing by request id would hand it to the wrong tab;
- `vpn: null` in the capability shapes the leader and followers exchange (agent-conversations/
  capabilities.ts, websocket-service/module-init.ts);
- the Use VPN permission and the ManageNetwork label "Manage TURN and VPN servers" in the role
  tables, which stay independent of the flag because roles are workspace-wide and admins on any
  build manage them.
- the VPN section's window address (`settings:vpn`) and its two waits (timeout-constants.ts);
- the VPN screens' own utility classes: Tailwind writes one stylesheet for the whole app, and the
  landing page loads it.
The greeting's VPN reader, the bulk of the first overrun, was dropped from a build without VPN.
Measured with `npx vite build` and `check:bundle` on one machine with the same node_modules: master
at f5173be79, then this branch with it merged.
