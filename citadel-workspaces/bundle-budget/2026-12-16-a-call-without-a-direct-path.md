---
before: 397.94
after: 398.19
---
A call now offers the window's current relay servers with every media open (lib/ice-servers/call-relay.ts,
registered once in module-init.ts beside the TURN source the peer dial already used). It backs off while
the agent is still looking for a path (open-session-retry.ts), and when no path forms it says why: a VPN
or firewall may be blocking it. Before this, a call between two devices with no direct path between them
sent "still looking" dozens of times and never carried sound or video. The registry and the refusal text
stay eager because module-init and the call runtime run before the landing page renders. Measured on this
branch merged with release/agent-fixes-1216 at 751c30c9d. With the call-path files reverted to the base,
the same tree measured 397.88 KB. With them, it measured 398.14 KB (local build) and 398.17 KB (the
pre-push tier's build). The entry takes the largest, plus 0.02 KB for build-clock jitter.
