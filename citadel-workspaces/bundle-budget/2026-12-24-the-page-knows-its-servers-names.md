---
before: 407.02
after: 407.13
---
The notification designer (wake notifications, stage 5) keeps its rules under the server's
canonical name, `Workspace.accepted_domains[0]`, which is the name a wake notice carries. The
workspace's accepted domains therefore reach the page's workspace state, and that path is landing
code: the response handler that maps the workspace record (workspace-events.ts and
generated-variant-handlers.ts), WorkspaceContext, and the cross-tab broadcast of the workspace
(useWorkspaceEventSetup.ts). The designer itself, its display core and its hooks load only when
Settings → Notifications is opened (WakeDisplaySettings.tsx, loaded lazily).
Measured by CI's `check:bundle` on the same runner image: master 4cac6c26b at 407.02 KB, and this
branch (3f634b8f5) at 407.11 KB. On this machine the two read 407.06 to 407.09 KB, within the
build's jitter of each other. after takes CI's reading plus 0.02 KB for that jitter.
