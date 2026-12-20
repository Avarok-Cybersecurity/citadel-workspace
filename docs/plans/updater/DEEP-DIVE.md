# Updater deep dive

2026-12-20. Scope: the installed Citadel Agent's update and the page/PWA update, read end to end at
`origin/master` b6af9dde7. Rule this serves: **a person clicks "update" at most once for a given
update**; afterwards there is no "out of step" or "out of date" banner, no sign-out, and one update
surface at a time.

Evidence grades: **measured** (computed or fetched during this dive), **code** (follows from the
source as written, not executed), **inferred** (the most likely reading; not confirmed).

## 1. The flow as it is

### Agent

- Detect: one check at start, then every 6 h, against GitHub `releases/latest`; drafts and
  prereleases are never candidates (`citadel-internal-service/citadel-internal-service/src/updater/mod.rs:46-125`, `citadel-internal-service/citadel-internal-service/src/updater/release.rs:11,55`).
- Download, verify (Sigstore attestation plus the embedded release key), stage in the per-user cache,
  then broadcast `UpdateAvailable{ready}` to every connection (`citadel-internal-service/citadel-internal-service/src/updater/engine.rs:83-183`,
  `citadel-internal-service/citadel-internal-service/src/kernel/updates.rs:84-128`).
- Install is asked for by: the page's "Restart to update" (`UpdateApply`,
  `citadel-workspaces/src/lib/agent-update/restart-controller.ts:69`); the page's idle rule, 15 min without input in any
  window (`citadel-workspaces/src/components/agent-update/use-idle-install.ts:88-100`); the agent's own idle rule, on by
  default (`citadel-internal-service/citadel-internal-service/src/updater/policy.rs:13-81`).
- macOS restart: the agent hands the image to the menu-bar app, which verifies it, stops the agent
  (SIGTERM, SIGKILL after 5 s), swaps the bundles, opens the new one and probes it for up to 60 s
  before rolling back (`citadel-internal-service/citadel-internal-service/src/kernel/updates_handoff.rs:58-87`, `apps/macos-agent/UpdateSteps.swift:91-177`,
  `AppUpdater.swift:54-146`). The page waits up to 120 s (`citadel-workspaces/src/lib/agent-update/restart-flow.ts:18`).
- On SIGTERM nothing is saved (`citadel-internal-service/citadel-internal-service/src/stop.rs:22-58`).

### Page

- Three independent detectors raise a "deploy notice": the service worker's `waiting` event
  (`citadel-workspaces/src/components/pwa/PwaUpdatePrompt.tsx:164-168`), the `/version.json` poll every 10 min and on
  wake (`citadel-workspaces/src/lib/pwa/version-watch.ts`, `watch-deployed-version.ts`), and a newer build open in another
  tab (`citadel-workspaces/src/lib/multi-instance/tab-staleness.ts`).
- A notice is routed (`citadel-workspaces/src/lib/pwa/deploy-notice.ts`, `silent-update.ts`): with nobody signed in it is
  applied without asking once the page is quiet; otherwise it is the banner, which needs a click.
- Reload must hand control to the new worker first: a plain reload under the old worker serves the
  old precached build again (`citadel-workspaces/src/lib/pwa/apply-waiting-update.ts:12-27`).

### What ties the two together

Nothing. The agent's update lives in `agentUpdate`, `updaterSettings` and `restartPhase`
(`citadel-workspaces/src/lib/agent-update/`), drawn by `AgentUpdateWatcher`'s strip. The page's lives in the deploy-notice
store and `updateProgress`, drawn in `OfflineBanner`'s stack. The compatibility check
(`types-step.ts`) is a third reading, drawn in the first strip. None of them knows about the others.

## 2. What the two ids are

`817e85da` and `9db6b441` are **not commit hashes**. Each is the first 8 hex digits of
`CITADEL_TYPES_HASH`: SHA3-256 over the committed ts-rs bindings, comments removed
(`citadel-internal-service/citadel-internal-service-types/build_types_hash.rs`). The agent says its
own in the greeting; the page reads its WASM client's (`citadel-workspaces/src/lib/agent-update/types-step.ts`).

Recomputed from git with the same algorithm (**measured**):

| Commit | Release | Types hash |
|---|---|---|
| fc2f85f20 | 0.15.29 | ee05a391 |
| 9c45be3ba | 0.15.30 | **9db6b441** |
| 1dbdf345f | 0.15.31 | **817e85da** |
| 8fc986118 | 0.15.32 | 817e85da |

The committed WASM client embeds the matching hash at each of those commits, and the live site's
`/wasm/citadel_internal_service_wasm_client_bg.wasm` embeds `817e85da…` (**measured**, fetched
2026-12-20 14:50Z; `version.json` names agent 0.15.32). Cache headers are right: `sw.js` no-store,
shell and WASM `no-cache`, hashed assets immutable.

So the comparison used the right ids and reported a true fact: **the page on screen was the build
deployed from the 0.15.30 types**, two site deploys behind the agent. That build was live from
2026-12-19 13:52Z (Deploy 0c19860) to 22:44Z (Deploy 1dbdf345). The deploy that is live now is
consistent with the agent. The fault is that an old page was still running, and that nothing in the
update flow replaced it.

## 3. Symptoms and root causes

### 3.1 "Agent 0.15.32 and this page are out of step (agent 817e85da, page 9db6b441)"

- **Cause A (code).** "Restart to update" updates the agent only. A page that is behind stays
  behind; after the restart the agent is, by construction, newer than the page whenever a release
  changed a wire type. The agent's update makes the page's update mandatory, and nothing does it.
- **Cause B (code).** The banner has no action. Its advice, "Reload this page", is a plain reload,
  which under a service worker with a newer build still installing or waiting serves the old build
  again. The banner then stays and its second sentence blames the site ("has not been updated for
  this agent yet"), which was false here.
- **Cause C (measured).** A real window exists on every release that changes types: the Deploy
  workflow publishes the agent release, then deploys the site (`.github/workflows/deploy.yml`,
  `release` before `deploy`). 0.15.31 was published 22:24:29Z and its site finished 22:44:39Z;
  0.15.32, 10:44:18Z and 11:03:14Z. For those 20 minutes an agent that installs by itself is ahead
  of the live site, and the banner is true with nothing a person can do.
- **Cause D (code).** The check runs as soon as the greeting and the WASM are both read, with no
  regard for an update in progress, so it also shows during a normal restart.
- Not the cause: a CDN or HTTP cache serving stale files, a deploy built from a different commit, or
  the wrong ids (section 2).
- Grade: ids, deploy state and the release window are measured. That the owner's tab was a
  long-lived or worker-served old build is inferred from its hash; which of the two is not known.

### 3.2 "Citadel Agent 0.15.32 is installed. Updated to Citadel Agent 0.15.32. Close"

- **Cause (code).** `restart-flow.ts` ends in `updated`, and `AgentUpdateBanner` keeps that row until
  Close is pressed. It is a second surface, drawn directly under the compatibility row by the same
  strip, and it needs a second click. Working as written.

### 3.3 Both accounts signed out

- **Cause (code).** By design today. The confirm dialog says so: "Restarting the agent signs out
  every account on this computer" (`citadel-workspaces/src/components/agent-update/RestartToUpdate.tsx:10`). The
  installed agent keeps sessions and their resume credentials in memory only
  (`citadel-internal-service/citadel-internal-service/src/kernel/kept_sessions/mod.rs:16-17`, `citadel-internal-service/citadel-internal-service/src/kernel/resume/mod.rs:4-7`); `restore_kept_sessions`
  returns at once without a shelf (`kept_sessions/restore.rs:28-30`).
- The browser does hold a mirrored copy of the kept sessions (the standby, refreshed every 10 s),
  and the agent can sign in from one (`citadel-internal-service/citadel-internal-service/src/kernel/handover/kernel_side.rs:186-201`). But the
  hand-back is skipped exactly when the installed agent was the last lease holder, which is the
  normal state: `bringAccountsBack` returns `already-there` (`citadel-internal-service/typescript-client/src/transport/handover-return.ts:24`) and
  `bringBack` returns early while the page mirrors (`citadel-workspaces/src/lib/mobile-onboarding/resolve-agent-transport.ts:189`).
- Worse, the first successful mirror after the restart stamps the now-absent sessions as removals
  and the standby applies them, erasing the browser's copy (`citadel-internal-service/citadel-internal-service/src/kernel/handover/side.rs:98-100`,
  `manifest.rs:67-96`, `standby.rs:201-216`). The exemption for sessions lost to a restart exists on
  the import side only (`manifest.rs:126-147`).
- No grace either: after a reconnect the page waits 5 s, asks once and reports the loss
  (`citadel-workspaces/src/lib/connection/sessions-lost-with-agent.ts:75-85`); the agent has no "still restoring" signal.
- The tests named "accounts come back to the installed agent" cover the browser's agent taking over
  and handing back. None restarts a lease-holding installed agent and expects its sessions back.
- Open: "nologik was signed out" comes from the agent's `signed_out` list, which only a failed
  restore or a reconnect giving up fills (`restore.rs:76,178`, `reconnect/report.rs:37-40`). Which one
  fired is not known without the agent log (**inferred**).

### 3.4 "Changes made through the Citadel Agent are not being copied to this browser"

- **Cause (code).** The last mirror threw (`citadel-workspaces/src/lib/mobile-onboarding/mirror-status.ts:42`). Mirroring
  stops when the socket drops and starts again when it is back, so right after a restart this is a
  mirror against the new agent failing. It clears on the next mirror that succeeds.
- Why it threw is not recorded: the error is stored and never logged (`citadel-workspaces/src/lib/websocket/page-mirror-steps.ts:37`).
  The page was out of step with the agent at that moment, so a decode failure across the two type
  generations is the likely reason (**inferred**).

### 3.5 "This tab is out of date. Reload to continue" after signing in again

- **Cause (code).** The page was still the old build (3.1), and a deploy notice is the banner
  whenever someone is signed in (`silent-update.ts`). Signing in turned the pending update into a
  banner with a button: the second update click.
- Open: why the silent update did not take the build while nobody was signed in (the screen in
  between). Candidates in the code: it was waiting for the page to be quiet, or it had applied and
  failed, which is terminal and invisible (`createSilentUpdater` drops every later notice once
  `applied`, and a failed install is reported to a banner that is not shown). **Inferred**; not
  reproduced.

### 3.6 Two or three banners at once

- **Cause (code).** There is no single owner of update state. Five stores feed three places:
  the deploy notice and its progress (banner stack), the compatibility reading and the agent
  offer/restart (the watcher's strip, which draws both rows together), and the "Updated" pill. Each
  decides alone whether to show, so one underlying fact, "a newer Citadel is available and partly
  applied", is said up to three ways with up to three actions.

## 4. What phase 2 changes

One integration branch (`fix/updater-once`), one PR.

1. **One owner (UI, pure core).** A single update state machine folds every input (page build
   behind, worker waiting, agent offer, restart phase, compatibility, sign-in state) into one
   surface: nothing, one offer, progress, a failure with Try again, or a real incompatibility. The
   existing stores become its inputs; the banner stack draws its one output. I/O stays at the edges.
2. **One click.** Accepting runs, in order: download and install the new page build, ask the agent
   to install if it has an update ready, wait for it to come back, hand the kept sessions back,
   then reload once into the new worker. The route survives the reload; drafts already do. No
   "Close" row: the outcome is the existing 2 s "Updated" pill. The confirm dialog and its
   "signs out every account" warning go.
3. **Accounts stay signed in.** After a restart the page gives the standby's kept sessions back to
   the installed agent even when the lease says `already-there`, before the first mirror; the
   agent's export stops stamping restart-lost sessions as removals; the page waits for the restore
   instead of reporting a loss after 5 s. The credential stays out of the agent's disk, as
   AGENT-HANDOVER.md §5 requires. This is agent code, so it ships as an agent release.
4. **Compatibility.** While the page is behind and a newer build exists, being out of step is the
   update itself: no separate banner, and with nothing to lose the page takes the build by itself.
   During a restart, and for a short grace after the agent returns, it is not shown. It remains
   only for a persistent mismatch with no newer page to load, in plain words with one action. The
   type hash stays the check: it is exact, and the failure it guards against was real (2026-11-18).
5. **Release order.** Publish the agent release as a prerelease, deploy the site, then promote it
   to latest in the verify job. Agents read `releases/latest` and skip prereleases, so no agent
   installs a release before the site that speaks its types is live. `scripts/check-deploy-order.mjs`
   holds the new order.
6. **Diagnostics.** The mirror's error is logged and traced.
7. **Tests.** Unit tests first for the state machine and each new guard, each with a negative
   control; a Rust test that restarts a lease-holding agent and gets its sessions back from a
   standby; a Playwright spec for "update once, stay signed in, no banners" with the loopback agent
   blocked, run by CI. Layouts checked at desktop width and 390 px.

## 5. Decisions (owner, 2026-12-20)

- **Sessions across a restart:** the browser hands them back; no credential on the agent's disk.
  The browser's copy is never erased until the restarted agent holds the sessions again, the
  "signed out" report has a grace that covers a normal restart, and the mirror's error is logged.
- **Release order:** prerelease, deploy the site, promote to latest, gated on the site deploy.
- **Idle auto-install:** stays on, and never signs anyone out. With a page open it installs, the
  page hands the sessions back and reloads once if it is behind, with no press. With accounts
  signed in and no page open it waits for one. With nobody signed in it installs freely.

## 6. What was built

| Part | Where |
|---|---|
| One owner of update state, pure | `citadel-workspaces/src/lib/update/update-surface.ts`, `citadel-workspaces/src/lib/update/compat-words.ts` |
| One press: agent, then page, then one reload | `citadel-workspaces/src/lib/update/run-update.ts`, `citadel-workspaces/src/lib/update/start-update.ts` |
| The update nobody presses for, once per build | `citadel-workspaces/src/lib/update/auto-take.ts`, `citadel-workspaces/src/components/agent-update/use-unasked-update.ts` |
| One row in the banner stack | `citadel-workspaces/src/components/update/UpdateSurfaceRow.tsx`, `citadel-workspaces/src/components/update/UpdateOfferBanner.tsx`, `citadel-workspaces/src/components/update/UpdateAgentRow.tsx` |
| The agent's side, fed by the lazy watcher | `citadel-workspaces/src/lib/update/agent-side.ts`, `citadel-workspaces/src/components/agent-update/AgentUpdateWatcher.tsx` |
| A silent update that fails becomes the banner | `citadel-workspaces/src/lib/pwa/silent-update.ts` |
| Hand-back before any mirror, and the grace | `citadel-workspaces/src/lib/mobile-onboarding/hand-kept-sessions-back.ts`, `citadel-workspaces/src/lib/connection/sessions-lost-with-agent.ts` |
| An export keeps quiet about sessions a restart took | `citadel-internal-service/citadel-internal-service/src/kernel/handover/manifest.rs`, `citadel-internal-service/citadel-internal-service/src/kernel/kept_sessions/mod.rs` |
| The idle install waits for a page | `citadel-internal-service/citadel-internal-service/src/updater/policy.rs` |
| Prerelease, deploy, promote | `.github/workflows/deploy.yml`, `scripts/agent-release-promote.mjs`, `scripts/lib/deploy-order.mjs` |
| Layout, desktop and 390 px | `citadel-workspaces/scripts/check-update-banner.mjs` |

The separate strip under the header is gone, with its confirm dialog ("signs out every account")
and its "Close" row. The compatibility reading still exists (`citadel-workspaces/src/lib/agent-update/types-step.ts`):
the connection dialog words it, and the surface acts on it.

### Not covered by an automated end-to-end run

No test restarts a real installed agent under a real browser and watches the accounts come back.
The parts are tested where each lives (the agent's export and policy in Rust, the hand-back order
and grace and the one press in the page's unit tests, the page's reload in `check:pwa-update`), and
the harness for a real agent (`citadel-workspaces/scripts/prove-the-page-hands-over.mjs`) is run by
hand, not by CI. The first real update to a release that contains this is the end-to-end check.

Two limits remain. A session that is not signed in again within the handover's wait (20 s) can
still be reported as signed out while the agent keeps trying. And the agent cannot tell whether
the connected page's browser holds the mirrored copy, only that a page is connected.

## 7. The mirror that failed on every reload (2026-12-20, later)

The notice was then seen on every plain reload, with no update anywhere, and the browser's store
named a lease that had lapsed weeks before. A takeover from that copy put old records over new.

- **Mechanism (code, reproduced in tests).** Lease generations come from the clock and a renewal
  keeps its generation. A standby that knows a newer lease than the installed agent holds refuses
  to follow the older one (`LeaseHeld`) on every mirror, for good, and the refusal is decided in
  the browser, so the agent's log has nothing
  (`citadel-internal-service/citadel-internal-service/src/kernel/handover/lease_stuck_tests.rs`).
  The browser's own agent claiming the accounts while the installed one is away is one way there.
- **Not established:** how this machine's standby got ahead and stayed there. A page that opens on
  the installed agent while the standby's lease names the browser's agent already hands over
  (`citadel-internal-service/typescript-client/src/transport/handover-return.ts`), which ends it.
  The refusal text, now logged, will say which lease the standby held.
- **Recovery.** On a mirror refused over the lease, the page has the agent take a lease above
  both, once: by a hand-over where the browser's agent was the writer, so none of its records is
  dropped; carrying nothing where the standby only ever followed
  (`citadel-workspaces/src/lib/mobile-onboarding/lease-recovery.ts`).
- **One unwritable record** stopped a mirror's import before the lease was saved, with the same
  frozen copy as its result. A mirror now goes on past it and names it
  (`citadel-internal-service/citadel-internal-service/src/kernel/handover/poisoned_record_tests.rs`).
- **Refusals are logged at error** on the agent
  (`citadel-internal-service/citadel-internal-service/src/kernel/handover/respond.rs`) and the page.
- **A takeover from an old copy is never quiet:** the dialog says the copy's age and its cost
  beside "Use this browser instead" (`citadel-workspaces/src/lib/mobile-onboarding/claim-guard.ts`).
