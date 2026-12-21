---
before: 403.33
after: 403.47
---
feat/upgrade-existing-workspace: "Upgrade plan" in Settings, Plan and billing.

What reaches the landing page, and why each part cannot load later:
- The `UpgradeCheckout` response is routed like every other protocol answer: its arm in
  generated-variant-handlers.ts, its entry in await-write-response.ts's answer table, and the
  `checkout_url` key in debug-formatter.ts's redaction list. The response handler is eager because
  any answer can arrive on the landing page, and the redaction must hold before the first log line.
- The six recovery plans of the upgrade's refusals (lib/recovery-route/surfaces/billing.ts) join
  the one registry that every RecoveryNotice reads; the registry is eager because notices are drawn
  on the landing page, and a plan loaded later could not be drawn by a notice already mounted.
Nothing else here reaches the landing path: the answer's parser and the send
(workspace-service/upgrade-checkout.ts) are imported by WorkspaceService.openUpgradeCheckout only
when it is called, and the plan row, the picker, the plan chooser and the tier polling load with
the Settings page. Making the send lazy took the growth from 0.35 KB to 0.13 KB.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile: origin/master
c7940921f at 403.33 KB; this branch at 403.46 and 403.45 KB. The entry takes the larger branch
figure plus 0.01 KB for build-clock jitter.
