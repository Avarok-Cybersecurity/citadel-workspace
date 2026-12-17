---
before: 398.15
after: 398.27
---
A path change now carries which relay carries a TURN path, whether both peers relay, and the path's
smoothed round trip (network-topology P0). Their reader, parsePeerPathReport (lib/ice-servers/path.ts),
stays eager: PeerConnectSuccess and every PeerPathChangedNotification go through it before the chat
loads, and a dropped field there would be dropped for good. The copy that names the relay
(route-copy.ts) is loaded with the chat, off the landing path. Measured on release/agent-fixes-1216
(6ed31b8ad): 398.15 KB before, 398.25 KB after in two builds of the same tree; the entry adds 0.02 KB
for the build-to-build jitter.
