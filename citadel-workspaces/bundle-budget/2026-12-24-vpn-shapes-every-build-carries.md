---
before: 407.06
after: 407.22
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
The greeting's VPN reader, the bulk of the first overrun, was dropped from a build without VPN.
Measured with `npm run check:bundle` after `npx vite build`, same machine and node_modules: origin/
master (0e34aadf9) at 407.06 KB; vpn/ui (d22fec7b8) at 407.20 KB twice. after takes that plus
0.02 KB for build-clock jitter.
