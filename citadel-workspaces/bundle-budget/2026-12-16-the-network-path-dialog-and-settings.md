---
before: 398.28
after: 399.26
---
The network path dialog (opened from the Direct/Relayed chip) and the admin Network settings tab.
Both load lazily: NetworkPathDialog and @xyflow/react are a 98.5 KB chunk of their own, the Network
section is lazy in section-panels.tsx, and the six icons only they draw moved to a chunk of their
own (components/network-path/network-path-icons.ts, the Calendar's mechanism), so vendor-icons
grows by 15 bytes, not 0.5 KB. What reaches the landing page is the stylesheet: Tailwind emits one
global index.css, and the utilities these surfaces use that nothing else did (the dialog's grid and
size arbitraries, the bottom sheet's radius, the tone borders) add 0.90 KB to it gzipped (29.37 →
30.27 KB). The one landing module touched is timeout-constants.ts (NETWORK_PATH_REQUEST_MS), 8
bytes. Measured on feat/network-path-ui against origin/feat/topology-p1 (8f114b8f1) built in a
scratch worktree with the same node_modules: 398.28 KB before, 399.21 KB after. The TURN test
results (per-URL lines, the Test action) added 0.05 KB more of the same stylesheet: 399.26 KB.
