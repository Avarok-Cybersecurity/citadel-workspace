/**
 * Fails the build if the landing route's critical path grows past its budget.
 *
 * "Lightning fast" is easy to achieve once and lose gradually: one eager import
 * in a shared provider pulls a chunk onto the first paint and nobody notices,
 * because nothing was measuring. This measures.
 *
 * The critical path is taken from dist/index.html rather than guessed — the
 * entry script, everything Vite modulepreloads alongside it, and the stylesheet.
 * That is exactly the set a first-time visitor must download before the landing
 * page can render, which is the number worth defending.
 *
 * Note what is NOT in it, and should stay out: the Office route (~128 KB gzip)
 * and the collaborative-editor vendor chunk (~128 KB) are lazy, and the WASM
 * client is fetched after auth. If either shows up here, something started
 * importing them eagerly.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

/**
 * Budget in gzipped KB.
 *
 * Measured at 273 KB when this was introduced. The headroom is deliberate but
 * small: enough that an ordinary feature does not trip it, tight enough that
 * pulling a vendor chunk onto the landing page does. Raising it should be a
 * decision someone makes on purpose, with the breakdown below in front of them.
 *
 * Most of the current total is load-bearing: the landing page itself renders
 * OrphanSessionsNavbar and ManageAccountsButton, so the connection/session layer
 * is genuinely needed there and cannot simply be deferred.
 *
 * Raised from 300 to 310 after thirty hardening rounds put the measured path at
 * 305 KB. I looked for the single import to blame and there isn't one: stubbing
 * out the presence module's service imports moved the number by 0.1 KB, and
 * moving the discard-prompt constant out of an office module moved it by none.
 * The growth is the consolidation itself — one `formatBytes` where there were
 * eleven, one claim path where there were eight — and a shared module the
 * landing page reaches costs what eleven tree-shaken copies did not.
 *
 * Ten, not fifty: the point of the number is that the NEXT ten kilobytes have
 * to be argued for too. A budget raised to whatever the current total happens
 * to be has stopped being a budget.
 *
 * Raised from 310 to 311 for 0.6 KB, and this time there IS a single import to
 * blame — two of them, both bought something:
 *
 *   +0.4 KB  index/         `WorkspaceAppearanceSection` moved onto
 *                           `usePermission`. It had built its own permission
 *                           gate with a fetch-once effect, so one unanswered
 *                           request left the workspace's own owner looking at a
 *                           read-only theme editor captioned "Set by a
 *                           workspace admin", permanently.
 *   +0.1 KB  app-services/  `describeError`. Eight toasts interpolated a raw
 *                           thrown value, and the revfs and websocket layers
 *                           reject with structured payloads, so what a user
 *                           actually read was "Failed to delete: [object
 *                           Object]".
 *
 * One kilobyte, not ten: at 310.3 measured this leaves 0.7 KB, so the next
 * growth has to be argued for as well. `callFailureDetail`, added in the same
 * stretch, is correctly OFF the critical path and cost nothing — checked by
 * grepping the built chunks rather than assumed.
 *
 * 311 -> 312, for `data-testid` on shell components that specs address:
 * the workspace switcher, the shared confirm dialog's action, the group
 * conversation log and each message. Six attributes, and the measured overage
 * was TWELVE gzipped bytes on 318,464.
 *
 * That number is the argument. Removing one of the six -- the confirm dialog's
 * Cancel, which no spec addresses and which should not have been added -- made
 * the total WORSE, 12 bytes over to 40, because deleting text reshuffles gzip's
 * dictionary. At this granularity the reading is compression noise, so trimming
 * attributes is not optimisation, it is guessing. The budget exists to catch a
 * CHUNK arriving on the critical path, which shows up as tens of kilobytes and
 * is still caught with a kilobyte of headroom.
 *
 * Raised from 312 in round 481, deliberately and with the reasoning recorded.
 *
 * CI measured 312.3 KB against 312 after the peer-group work — a real product
 * capability, and an overage of 0.1%. Two experiments in round 476 established
 * that no chunk had arrived, which is what this budget exists to catch: making
 * the RE-VFS delivery path a dynamic import changed the total by nothing, and
 * removing `p2p` and `peer-registration-store` from the `app-services` chunk
 * also changed it by nothing, because they are reachable from the landing
 * ENTRY. Chunk assignment cannot move what the import graph pulls in.
 *
 * The header above already says what a reading at this granularity is worth:
 * twelve gzipped bytes moved the wrong way when text was DELETED, because
 * deleting reshuffles gzip's dictionary. A 0.3 KB overage is that noise, not a
 * regression, and the local build cannot even reproduce it — macOS/Node 20
 * measures 311.0 for the same source CI reads as 312.3.
 *
 * 314 keeps roughly the kilobyte of headroom the header assumes, so a chunk
 * arriving is still caught by tens of kilobytes.
 *
 * The real reduction is recorded rather than done: the landing page — the
 * connect and login screen — eagerly reaches the P2P messenger and the peer
 * registration store, now 87 KB on the critical path. That is an import-graph
 * change worth tens of kilobytes, and verifying it needs the integration suite.
 * Lowering this number back is what finishing that work looks like.
 *
 * ## Raised to 322, deliberately, for rounds 482-510
 *
 * Measured 321.9. The growth is entirely `app-services` — `lib/p2p`,
 * `connection-service`, `peer-registration-store`, kept as one chunk because
 * their barrels cycle — which gained roughly eight gzipped kilobytes across
 * thirty rounds of correctness work: the message-status ladder, the
 * pagination-boundary dedupe, the conversation session reset, the file-transfer
 * delivery path, the peer-failure translator, the per-account metadata filter.
 * Every one of those is a fix with a failing test behind it, and none of them
 * put a new CHUNK on the path — which is the thing this check exists to catch,
 * and it would still catch it by tens of kilobytes.
 *
 * That is the second deliberate raise, and a third should not happen. `app-services`
 * is on the critical path for one reason: `WorkspaceApp` wraps the entire app,
 * landing page included, and reaches those services eagerly. Splitting it is not
 * the answer — it is a provider shell, not a route, so lazy-loading it would
 * delay the landing page it is meant to speed up. Deferring the service
 * initialisation until after auth is, and that returns the whole 87 KB rather
 * than arguing about eight.
 *
 * ## 322.6 -> 309.6 without raising it
 *
 * Most of that 87 KB was never needed on the landing page at all; it was pulled
 * there by three things that did nothing. `MessagingService` was constructed and
 * cleaned up by `useConnectionHandler` and held by `ConnectionService` behind a
 * getter nobody called, and it imported the whole P2P barrel. Two landing
 * modules imported `useRetry`/`useToast`/`useEventListener` through the
 * `@/hooks` barrel, whose side-effect imports reach the messenger and the group
 * stores. And `manualChunks` put every P2P module in `app-services` whatever
 * reached it, so even an unreachable messenger was preloaded. The messenger is
 * still constructed at boot, by main.tsx's dynamic import, after first paint.
 * DEFERRED_MODULES below fails if any of it comes back.
 *
 * 322 -> 323, approved by the owner (2026-09-28): features are not cut to fit this number; it is
 * our own tripwire for a chunk arriving on the landing page by accident, not a Lighthouse limit.
 *
 * CI read 322.0 for the fix that stops polling sessions the agent no longer holds: the session
 * start-up sequence runs on the landing page, so its new "is this session still the agent's?"
 * check is on the critical path. That is a real fix, not a chunk arriving. The way to lower this
 * is skeleton-first loading with the shell in smaller chunks and service initialisation deferred
 * until after sign-in -- worth tens of kilobytes -- not trimming features.
 *
 * 323 -> 324 (2026-09-29), same standing approval: CI read 323.0 once the phone navigation
 * drawer carried its accessible title and description (UI #93). The sidebar renders on the
 * landing page, so those two visually hidden lines are on the critical path. An accessibility
 * fix, not a chunk arriving.
 *
 * 324 -> 325 (2026-10-01), same standing approval: CI read 324.2 for UI #104. The landing page now
 * says which saved accounts the server signed out (agent #92's signed_out list) and waits for the
 * saved-account list before saying there is none (#105's useSavedAccounts). Both run on the
 * landing page by design; DEFERRED_MODULES still passes, so nothing deferred arrived early.
 * 325 -> 326 (2026-10-01), same approval, multi-window sessions (UI #107): the greeting and join check
 * run at start-up; deferring takeover, rejoin, watchers and sender cut 326.5 to 325.2, rest is gzip noise.
 * 326 -> 327 (2026-10-03), same approval: the 0.8.7 release assembly measured 326.002 at UI 3a13c9fd.
 * #114 had already moved its update banner off the path (it renders from the lazy AgentUpdateWatcher;
 * an eager import measured +0.9 KB). The rest is #117 (+49 shared, +28 CSS): a leader tab whose agent
 * socket never opens now ends the sign-in dialog's wait instead of leaving it blank forever. A
 * fix on the landing page by design, not a chunk arriving; DEFERRED_MODULES still passes.
 * 327 -> 328 (2026-10-04), the connection supervisor's UI side: 326.3 -> 327.2. The capability the
 * agent declares (`supervises_p2p`) decides, on the landing path, whether every dial, poll and retry
 * runs at all, so reading it (capabilities.ts, its gates in connection-logic/polling/service) cannot be
 * deferred. Everything else was: Interest, the status listener and the stand-down wiring are lazy and
 * listed in DEFERRED_MODULES, the chat pill's copy moved out of the shared path-copy module, and the
 * Interest builder lives in the lazy module rather than the wire-name module. Measured, not guessed:
 * source-map attribution of app-services put the remaining +1.7 KB raw in capabilities.ts (346 B),
 * supervised.ts (347 B), the wire names (154 B), and the follower's answer (107 B).
 *
 * 328 -> 332 (2026-10-05), once, for N+1 notification ownership (UI #126) and the room the sign-in
 * (#127) and polish (#129) PRs need, both also at the limit: one raise rather than three that conflict.
 * #126 measured 328.2 against master's 327.6. What did not have to be on the landing path was moved
 * off it: the OS notification's delivery (who owns it, the surface, the chime -- interrupt-os.ts,
 * listed in DEFERRED_MODULES) loads with the first notification for a window not in front, and the
 * window is still read as the notification arrives, so nothing is decided late or lost. That took it
 * to 327.9. What remains (+0.3 KB) is state that has to be kept from the moment the socket opens,
 * before any chat loads: whether a notifier is attached to the agent (`notices_heard`, its change
 * notification, the leader's relay to followers) and the announcement of every successful claim,
 * which the landing page's own claims make.
 *
 * 332 -> 334 (2026-10-18), for secure links (UI #166) meeting Citadel Docs on master: master measured
 * 331.6, the merge 333.9. What did not have to be on the landing path was moved off it: resolving a
 * link, its target rules and the secure-links client (3.7 KB raw by source map) now load only when a
 * visitor arrived with one (lib/share/resolve-here.ts; listed in DEFERRED_MODULES). That took it to
 * 332.7. What remains (+1.1 KB) is what must run before render: capturing `?redirect=&server=`
 * before sign-in can drop it (pending-redirect.ts, 1,041 B), the no-link answer every ordinary
 * sign-in takes (resolve-here.ts, 607 B) and the landing page's sign-in prompt for a link (141 B).
 *
 * 334 -> 335 (2026-10-18), for opening a document from the kept workspace tree while the server
 * link is down: r1 measured 334.6 with the tree rules (offline-tree.ts) eager in the landing
 * chunk. They now load with the first save or read (hooks/use-kept-tree.ts; listed in
 * DEFERRED_MODULES), which took it to 334.1. What remains is what the loader must decide before
 * render on a reload with no connection: whether this device kept a tree, so the workspace opens
 * offline instead of spinning on "Reconnecting" (useKeptTree and the loader rule).
 *
 * 335 -> 338 (2026-10-21), for tabs of different builds in one browser (the channel envelope):
 * the base measured 335.0, this 337.3. What did not have to be on the landing path was moved off
 * it: the kill switch loads only when /version.json pulls it (lib/pwa/kill-switch.ts; listed in
 * DEFERRED_MODULES), which took it to 337.2. What remains has to run from the first message on
 * the channel, before any page renders: the envelope, the epoch fence, the ranking of builds and
 * the protocol-1 put-down in the election (+1.4 KB, app-services), and the stale tab's banner and
 * hidden-tab reload with its safety registry (+0.7 KB, index). The stale response is not deferred
 * on purpose: a stale tab is the one whose lazy chunks may be gone, and a failed chunk load
 * reloads at once (main.tsx), during a call or an upload, which is what it exists to avoid.
 *
 * 338 -> 339 (2026-10-21), for Citadel Apps' links: the base measured 337.8, this 338.2. The
 * marketplace, its consent screen, the manifest rules and the app-zone runtime are all off the
 * path (listed in DEFERRED_MODULES), and its new styles reuse classes the landing CSS already
 * has, so the CSS is byte-identical. What remains has to run before sign-in can drop it, like a
 * secure link's: keeping `/workspace?app=…` at boot (citadel-apps/app-link-capture.ts, 339 B raw,
 * judged only when taken), the boot composition of both captures (boot-links.ts, 130 B), and the
 * response handler passing an Apps answer to its waiter (+53 B in app-services).
 *
 * 339 -> 340 (2026-11-15), for calls from any tab (fix/chat-files-calls): master measured 338.0,
 * the files lane 338.2 (the picture bubble's CSS), the calls lane alone 339.8, the merge 340.0.
 * What did not have to be on the landing path was moved off it: the media lifecycle imported one
 * string from the failed-call copy and carried all of it (lib/call/lost-on-takeover.ts now holds
 * the string; call-failure-detail.ts is listed in DEFERRED_MODULES), which took it to 339.7. What
 * remains has to run in every tab from boot, because a call may now ring, be answered or end in
 * any of them: the ringing hand-off (1,037 + 652 B raw by source map), the departure and
 * taken-elsewhere notices (550 + 683, 455 + 335 B), and the follower's media-frame relay (693 B).
 *
 * 340 -> 341 (2026-11-15), for a Connect that names its server (fix/chat-files-calls-switch):
 * the base measured 339.9, this 340.5. Resolving which server a sign-in names, the typed refusals
 * and the registration form's held-username check load with their forms (sign-in-server.ts,
 * connect-refusal.ts, join/use-held-username.ts), and the agent's account list loads when asked
 * (io.ts agentAccounts), all off the path. What remains is what the reconnect paths need from
 * boot: `server_address` on the Connect with its refusal to send an empty one (auth-operations.ts),
 * and the stored record's server, taken from the agent and backfilled when the record has none,
 * with the hand-off to a sign-in when nobody can say (connection/stored-server.ts, +0.5 KB).
 *
 * 341 -> 342 (2026-11-16), for the welcome, call-goodbye and dialog-footer fixes merged onto
 * fix/chat-files-calls: measured 341.1. What each adds runs from boot (raw bytes by source map):
 * the per-account "welcome shown" check made on every connection, including the reconnect a
 * returning user boots into (welcome/welcome-once.ts, 343 B); the goodbye a tab sends before it
 * lets a call's media go, since any tab may be closed mid-call (multi-instance/departure-steps.ts
 * and release-holds.ts, 122 + 268 B); and the shared footer that wraps a dialog's answers so none
 * is clipped at 390px (ui/footer-layout.ts, 97 B, used by Dialog and AlertDialog).
 *
 * 341 -> 344 (2026-11-15), for the Calendar release (fix/chat-files-calls-calendar): the batch
 * at 341 merged with three lanes that each fit their own lane's headroom under 339, and the sum
 * measured 343.7 (343.9 once the batch's 342 above merged too; 344 holds both). What the
 * lanes put on the path runs from boot in every tab: a node's tabs, read
 * when any node renders (node-tabs/tab-list.ts 1,072 + tab-memory.ts 535 + tab-keys.ts 62 B raw
 * by source map, and the service's node-tabs-operations.ts 551); a node channel's reactions,
 * receipts and typing, which arrive whatever page is open (group-conversations/channel-signals.ts
 * 580, workspace-service/group-chat-signals.ts 626, response-handler/group-signal-handlers.ts 446,
 * chat-attachments-event.ts 138); and the Members answer's booking guests (members-event.ts).
 *
 * 344 -> 345 (2026-11-17), for identity batch 1116 (PR #267): master measured 344.0 against
 * 344 with no headroom left, and the batch tipped it over by under 0.05 KB. What it adds runs
 * on the landing page's agent setup: the run command now carries the identity's required
 * --identity-unlock-idle-secs (lib/agent-download.ts, UI commits b4fd4fb7 + df22eee0).
 *
 * 345 -> 348 (2026-11-23), for release 0.15.3 (PR #294), four lanes folded into one branch.
 * Master measured 340.2 (#289's run). Each lane fitted the headroom alone: the live fixes 344.9
 * (#290), the scratchpad 340.7 (#291), resume credentials 341.7 (#292); the synchronized.work
 * app (#293) was never measured, its job having been skipped. Together they measure 347.5 in CI
 * (run 45316205339) and 347.6 on a Mac. No lane's import is new to the fold; the sum is. What
 * each puts on the path, by source map (raw bytes of the new modules; the rest is growth in
 * modules already there, the service's operations, the generated variant handlers and
 * AbiConstants chief among them):
 *  - live fixes: the file openers mounted for every page (file-openers/FileOpenersProvider.tsx
 *    1,019, citadel-apps/runtime/opened-files.ts 784, openers/* 641), the session's billing
 *    portal request (workspace-service/billing-portal.ts 591), the empty workspace's root
 *    (tree-node-utils.ts) and the manifest's `opens` rule (manifest-shape.ts).
 *  - synchronized.work app: the node envelope that names an installed app
 *    (citadel-apps/node-app-envelope.ts 1,536) and the two session notifications' routing.
 *  - scratchpad: the refusal to send to your own account on every P2P road
 *    (scratchpad/self-conversation.ts 569, websocket-service/core.ts) and the agent's
 *    `notes_to_self` capability (agent-conversations/capabilities.ts).
 *  - resume credentials: the lifetime a sign-in carries and the expiry notice a connected tab
 *    raises (resume/lifetime.ts 966, expiry-notice.ts 610, copy.ts 581), with the reconnect's
 *    two credential reasons (reconnect/server-reconnect.ts, types/agent-reconnect.ts).
 * Nothing was moved off the path in the fold, which adds no feature work of its own. Candidates,
 * each loadable with the surface that uses it: the file openers (with the file browser and a
 * chat's files), the billing portal request (with its dialog), the node envelope (with a node's
 * page) and the expiry notice's copy.
 *
 * 348 -> 349 (2026-11-26), for the multi-instance start fix in release 0.15.4 (PR #316): the
 * batch measured 347.94 (356,287 B gzip), the PR 348.03 (356,381 B), +94 B. All of it is the
 * coordination layer, which now starts from main.tsx instead of at import, so that importing it
 * schedules no timers (raw bytes by source map, PR minus batch): channel-leader-election.ts +275
 * (stop, and the initial wait taken at start), instance-inbound-router.ts +86 (idempotent
 * start/stop), multi-instance/index.ts +35 (startInstanceCoordination), main.tsx +16, against
 * instance-channel.ts -169 and the broadcast service -8 (the constructors' calls moved out).
 * Leader election has to run before the landing page renders, so none of it can be deferred.
 * The transfer work in the same PR (transfer-failure.ts, push-watch.ts, push-phase-events.ts,
 * tick-events.ts, the revfs push timers) adds 0 B to the path: it loads with the file browser.
 * The same 348 -> 349 raise also covers chat documents open in two windows (rel-1124/cdoc-tabs,
 * PR #318): another window's stored snapshot is brought in through a Citadel Docs runtime of its
 * own (cdoc/chat/chat-snapshot-diff.ts), loaded lazily; the lazy import only adds its entry to the
 * entry chunk's preload map (alone it measured 348.007). Nothing new runs on the landing page.
 * Both together, after merging #316 into #318, measured 348.10 (356,454 B gzip), under 349.
 *
 * 349 -> 352 (2026-11-27), for release 0.15.5 (REL-1127). The fold measured 356.1; the RECOVERY
 * lane moved the recovery-route renderer, surface registries, toast view, ports, ask-an-admin and
 * the bug-report host/dialog behind lazy imports (10 DEFERRED_MODULES entries), down to 351.5.
 * What stays must run before anything else and was measured by removing it from main.tsx and
 * restoring it byte-identical: the console ring with redaction at capture, 1.5 KB (it must hook
 * the console before the app boots so a bug report holds boot errors, and it redacts as it
 * captures so no unredacted line is ever held); the boot-failure page, 0.7 KB (it must work when
 * React or a chunk fails to load, so it cannot itself be a chunk). Without both: 349.2. The last
 * 0.2 KB is request breadcrumbs from the first frame, the outage copy by cause and the answer
 * pairing every server frame passes through (REL-1127 APP-AVAIL). Lower it by moving the ring's
 * formatter behind the first flush if a future measurement shows that is safe.
 *
 * 352 -> 353 (2026-12-04), for signing in with another device (feat/mobile-devices). This branch
 * measured 352.5 with the sign-in card's change reverted (Login.tsx and login-with-password.ts
 * from HEAD, measured and restored byte-identical), so 0.5 KB was already over before it and is
 * not traced here; the card's "Sign in with another device" adds 0.1 (352.6): the button, the
 * lazy loader's entry and its one line of copy (device-pairing/entry-copy.ts, kept apart from the
 * flow's copy for this). The flow, the QR encoder and the camera decoder (zxing_reader.wasm)
 * load only when the button is pressed or Settings opens. Find the 0.5 KB before raising again.
 *
 * 353 -> 353.8 with master merged in: the 0.8 KB managed links added there, on top of the
 * device sign-in raise above. As measured on master:
 * 352 -> 352.8 (2026-12-05), for managed links (R1, PR #352). Master measured 351.5; R1 352.3,
 * all of it in the entry chunk, measured by building with master's copies of R1's ten UI sources
 * and restoring them. It is the connection strip's numbered retry row ("Reconnecting (attempt 4,
 * next try in 1s)": RetryStatus.tsx, retry-progress.ts) and the watch that feeds it from the
 * agent's SupervisorNotification (retry-watch.ts, wired in ServerReconnectWatcher). Both must be
 * on the landing page: a reload while the server is out of reach comes back to that row alone,
 * and a watch that loaded later would miss the retries reported before it did.
 *
 * 352.8 -> 353.3 (2026-12-05), for the Citadel Docs batch. It measured 353.2; with the nine icons the
 * document's context menu brought (menu-items.ts: table, image and clipboard commands) aliased
 * to one the app already had, 352.7. lucide icons share the vendor-icons chunk, which the landing
 * page loads, so a new icon anywhere costs ~55 B here. Recently opened and the phone ribbon's
 * Actions add nothing. Lower it by taking icons used only behind a lazy route out of that chunk.
 *
 * 353.3 -> 353.7 (2026-12-05), merging master's managed links on every node (#353) into the batch:
 * 353.6, and 353.2 with #353's seven UI sources (the server link's derivation, server-link.ts, and
 * what reads it: OfflineBanner, WorkspaceView, the reconnect pause, the outdated-agent notice, the
 * documents transport, held edits) built from their copies before it. The link's state has to be
 * read from the first frame, as the retry row's is, so it stays on the landing page.
 *
 * 353.7 -> 353.8 (2026-12-06), for the picture controls (crop, resize, move, drop). It measured
 * 353.8, and 353.7 with the context menu's new Crop icon aliased to one the app already had
 * (built both ways, the menu restored byte-identical): the icon is the whole of it, ~55 B in the
 * shared vendor-icons chunk. The handles, drop zone and preview are behind the document route.
 *
 * 353.8 -> 354.1 (2026-12-07), for the friendlier Calendar and calendars in chats (PR #360).
 * Master (9e0fe135, after the picture controls above) measured 362,266 B gzip and the PR merged
 * onto it 362,515 B (+249 B; +230 B against 33ec1365 the day before), 0.22 KB over 353.8.
 * Rebuilding the same tree moves the entry chunk by up to ~35 B, so 354.1 leaves 83 B above the
 * PR: more than a rebuild moves, and no more than that.
 * The Calendar's code, its icons and its classes all load with it: the eight icons only it draws
 * are a chunk of their own (calendar-icons.ts, src/build/lazy-icons.ts; vendor-icons -37 B) and
 * its classes and colour tokens are a stylesheet of its own (calendar.css,
 * scripts/lib/lazy-stylesheet.mjs), both listed in DEFERRED_ASSETS. What stays is index.css
 * +125 B and the entry chunk +128 B. The CSS is net of 83 Calendar-only classes leaving and 73
 * staying: those a landing class the Calendar also uses may need to override (`w-[170px]` before
 * `w-full`, `transition-[…]` before `duration-200`, the source tints before `bg-primary`), some
 * of them new here. They keep their Tailwind position on the landing page, because a class only
 * the lazy sheet held would come after every landing class and win where Tailwind meant it to
 * lose. The set is conservative (any landing class the Calendar's sources use, not only one on
 * the same element). The entry chunk's growth is its preload map: the Calendar's lazy imports
 * now list its stylesheet and icon chunk beside its code. Lower it by narrowing that set to
 * classes that share an element, which needs the class lists per element rather than per source
 * tree; src/build/lazy-icons.ts is also the way to take other lazy-only icons out of vendor-icons.
 *
 * 353.8 -> 359.6 (2026-12-05), for the mobile lanes on feat/mobile-devices-r3, measured at
 * 359.5 after master merged in. The persist lane's storage seam in main.tsx is 0.2 (359.3
 * without it, restored byte-identical). The other 5.5 is what the onboarding, push, PWA and
 * transport lanes put on the landing path, about 106 KB of source in all: onboarding's
 * transport choice, loopback probe, device profile, invite hand-off and gate (about 20 KB);
 * push's wake and support checks (about 10 KB); the PWA register prompt (about 6.6 KB); and
 * typescript-client's worker, RTC and agent-store transports (about 30 KB). Follow-up: load
 * onboarding, push, the PWA prompt and the non-default transports on first use, then lower this.
 *
 * 359.6 -> 360.0 (2026-12-05), measured at 359.9 when master's managed links (#353) merged into
 * feat/mobile-devices-r3: its server-link watch (lib/reconnect/server-link.ts) is on the landing
 * path by design (see 352.8 above), and fitted master's budget only without the mobile lanes.
 *
 * 360.0 -> 361.9 (2026-12-05), feat/mobile-onboarding with feat/mobile-devices-r3 merged in: the
 * onboarding lane's own work that 359.5 never included (the persistence lane's durable in-page
 * agent and handover to the installed one, the held-store fallback, transport readiness and the
 * request queue). Measured 364.7 after the merge; first-use loading took it to just over 361.8: the in-page
 * agent's construction, the installed-lease read, the service-worker registration, the PWA update
 * prompt, the another-tab notice, and the agent's download instructions in the connection dialog
 * (LazyAgentSetup, 2.9 KB). What stays, and why:
 * - typescript-client's worker, RTC, standby, handover and store transports (about 11 KB in
 *   app-services). The page loads them lazily already; the library's single "." export makes
 *   every page import go through its barrel, whose re-exports put them in the entry's graph.
 *   Subpath exports for the transports, used by the eager page modules, would take them off.
 * - onboarding's transport choice, loopback probe, readiness and queue: they start at boot.
 * - push's page wake: it must read the address and the worker's messages before the router.
 * - the install copy (agent-setup-copy.ts, 5.3 KB): one module by rule (agent-setup-has-one-home).
 *
 * 361.9 -> 362.2 (2026-12-05; measured just over 362.1), the installed agent's mirror on the library's schedule: the schedule,
 * its status and its notice load lazily (AgentNotices takes the another-tab notice's place, so one
 * lazy module serves both); what stays is the notice's copy, in agent-setup-copy.ts by the same
 * rule, and the entry's preload map naming the new chunks.
 *
 * 362.2 -> 358.6 (2026-12-05; measured 358.54 with feat/mobile-devices-r3 b29b4c69 merged, whose
 * server-link watch is the 0.4 KB of its 360.0 entry above): the agent client's narrow entry points
 * (the agent repo's d51a928, in agent f21a2ca). The page's eager modules and citadel-workspace-client-ts
 * import its subpaths (client, type-guards, types, agent-errors, agent-store, loopback-transport)
 * instead of its barrel, and the worker transport loads only when the page runs the in-page agent,
 * so the worker, WebRTC host and transport selection left app-services. A new eager import of the
 * barrel would put them back: import a subpath instead.
 *
 * 358.6 -> 359.5 (2026-12-06), master merged into feat/mobile-onboarding with the Citadel Docs batch
 * (#354), whose 352.8 -> 353.3 entry above gives the reason: the document context menu's icons in the
 * vendor-icons chunk the landing page loads. Measured 359.39 and 359.41 on two builds; the agent client's move from f21a2ca to
 * 7ae1baa adds nothing (359.4 with its typescript-client source at f21a2ca, restored). Lower it with
 * that entry's follow-up: icons used only behind a lazy route out of vendor-icons.
 *
 * 359.5 -> 359.9 (2026-12-07; measured 359.8): master merged into feat/mobile-onboarding with the
 * picture controls (#371, whose 353.7 -> 353.8 entry above gives the reason) and the rest of its
 * batch, 359.7 on their own; and the landing page's agent download chip, which a signed-out visitor
 * on a computer with no installed agent had no other way to reach. Eager it measured 360.4 (its
 * popover); loaded only once the page runs the in-page agent (LazyAgentDownloadChip) it is 0.1.
 *
 * 359.9 -> 360.1 (2026-12-07; measured 360.0 on two builds): master's friendlier Calendar (#360)
 * merged into feat/mobile-onboarding, whose 353.8 -> 354.1 entry above gives the reason (the
 * Calendar's lazy imports listed in the entry's preload map, and the index.css classes it shares
 * with the landing page). The branch measured 359.8 before it.
 *
 * 360.1 -> 361.2 (2026-12-07), for holding what arrives before a sign-in settles (sessions/
 * held-arrivals, arrival-gate, arrival-gate-browser, and the six receive paths that use it). It
 * measured 361.09 with master (after the mobile lanes, #361) merged in, and 360.0 with master's
 * copies of the five receive-path sources it changes built in the same tree and restored. It is
 * the whole of it, and it cannot load later: the server's sign-in replay arrives on the socket
 * the landing page opens, and a gate that loaded after it would miss the very notifications it
 * exists to hold. 361.2 leaves ~110 B above it, for the rebuild drift noted at 354.1.
 *
 * 361.2 -> 361.4 (2026-12-07; measured 361.3), the calendar and sidebar polish: the shared
 * stylesheet's new classes (one-row members, the live-updates indicator, the Calendar's column and
 * its top-bar button, which AppLayout and TopBar draw on every signed-in page) and reloadHolds() in
 * reload-safety, which the idle auto-install reads. What they show loads lazily: the Calendar's
 * column and sheet, the event popover, the new-event menu and the custom-length dialog are their
 * own chunks, off the critical path.
 *
 * 361.4 -> 361.5 (2026-12-07; measured 361.4 rounded, 0.0 KB over), a chat member adding the
 * Calendar to the chat: the zone data port's `install` (zone-data.ts), which the page's apps
 * data carries on every signed-in page. The rest of it (the chat install choice, the column's
 * chat picker, the answer-together buttons) is in lazy chunks, off the critical path.
 *
 * 361.5 -> 362.0 (2026-12-08; measured 361.8), the phone fixes from the owner's iPhone report: the
 * in-page agent, which a phone starts from the landing page, now forwards the browser's network
 * signals to its worker (typescript-client network-signals.ts, in the in-page-agent chunk), and the
 * shared stylesheet carries the z-index scale's role classes and the strip's keyboard-aware offset.
 * The drawer's download row, the agent page's back control and the tree's page entrance load with
 * the signed-in shell, off the critical path.
 *
 * 361.5 -> 362.0 (2026-12-09; measured 361.9, and 361.4 with master's copies of the changed sources
 * built in the same tree and restored), events in place of polling: agent health re-read when its
 * inputs announce a change (health-monitor, health-signals, and the service's announcing client and
 * initialised flag), the leader's reconnect hearing 'online', and the outbound handler's socket slot
 * that a registration releases. All of it is what the landing page's socket and its banner run on,
 * so none of it can load later. The installed-agent watch, which grew most, loads only where it
 * runs (page-watch-signals), which took this from 362.4 to 361.9.
 *
 * 361.5 -> 361.7 (2026-12-08; measured 361.61, 0.11 KB over), the landing text index.html carries
 * for crawlers and no-JS readers styled as a calm version of the landing (#static-landing in
 * index.css): before it, the first paint was black text on white until the bundle ran. It has to
 * be in the stylesheet the first paint waits for, so it cannot move off the critical path.
 *
 * 361.5 -> 362.2 (2026-12-08; measured 362.1, all of it the shared stylesheet, 24.3 KB), the
 * phone chat: touch-controls.css (the 16px floor that stops iOS zooming on focus, which the
 * sign-in fields on the landing page need, so it cannot load later) and the new phone classes
 * on the shell, top bar, chat header, composer and bubbles, which the one stylesheet carries for
 * every page. The keyboard tracking (keyboard-inset.ts) was already on the path; it grew by a
 * few lines. 362.2 leaves ~100 B above it, for the rebuild drift noted at 354.1.
 *
 * 362.2 holds (2026-12-10; measured 362.09), the first-paint landing styles above merged with the
 * phone chat: both in one tree build within 362.2, so neither needs a raise of its own.
 *
 * 362.2 -> 362.4 (2026-12-10; measured 362.3), the two entries above together: each was measured
 * from 361.5 without the other, and #393 (network signals, z-index roles, keyboard-aware strip)
 * merged after #392 (phone chat classes, 16px floor). 362.4 keeps the ~100 B drift margin.
 *
 * 362.2 -> 362.5 (2026-12-10; measured 362.42), the two entries above merged: the events in place
 * of polling (+0.5 KB of script: health, the reconnect's 'online', the socket slot) and the phone
 * chat (+0.7 KB of the shared stylesheet) each sit on the landing path for the reasons given there,
 * and each raise was measured without the other. 362.5 leaves ~80 B for the rebuild drift noted
 * at 354.1.
 *
 * 362.2 -> 362.4 (2026-12-10; measured 362.23, and 361.90 with MemberAvatar's colour import
 * reverted in the same tree), per-person avatar colours: MemberAvatar draws each person's
 * initials in their own swatch (lib/avatar-color.ts, now its own 0.3 KB chunk, shared with the
 * document cursors), and the landing page draws people with MemberAvatar (the account rows), so
 * the palette cannot load later. The AvatarGroup and the top bar's member list are in the lazy
 * Office chunk. 362.4 leaves ~170 B above it, for the rebuild drift noted at 354.1.
 *
 * 362.5 -> 363.3 (2026-12-10; measured 363.23, one build of them all), the raises above landing
 * together in #393: the phone chrome and network signals (#393), the phone chat (#392), events in
 * place of polling (#398), per-person avatar colours (#422) and the first-paint landing styles
 * (#390). Each was measured with at most one of the others; each keeps the reason given above.
 * 363.3 leaves ~70 B for the rebuild drift noted at 354.1.
 *
 * 361.5 -> 361.9 (2026-12-09; measured 361.8 on two builds, 361.5 at #400's head in the same tree),
 * the phone audit's follow-ups, all in primitives every page draws, so none can load later: 44px
 * targets under `pointer: coarse` (the `coarse:` minimums in Button, Input, SelectTrigger and the
 * dialog and sheet Close, `.tap-target`'s coarse rule and `.tap-floor` in index.css; CSS +0.1, the
 * class strings in the entry +0.1) and the avatar fallback's `absent` state.
 *
 * 361.5 -> 361.6 (2026-12-09; measured 361.49 locally, over 361.5 in CI), #400's phone fixes on
 * the landing path: Back's 44px box in Login.tsx, the landing row's flex-wrap gap-x-4 gap-y-1,
 * and text-destructive-emphasis on the hand-off. They are shared-stylesheet classes (153.60 ->
 * 153.83 kB raw), so they load with the landing page. 361.6 leaves ~110 B, as at 361.2.
 *
 * 363.3 -> 363.7 (2026-12-10; measured 363.6), the two entries above (#404 and #400) on top of #393,
 * each first measured from 361.5 without it; each keeps the reason given above.
 *
 * 363.3 -> 363.7 (2026-12-11; measured 363.6, and 363.2 with src/ at master in the same tree),
 * "Report a Bug" in the account menu: BugReportHost sits in the app's shell, so its choice between
 * the two forms and the second lazy import are on the path. The form itself, its sender and the
 * menu item are not: they are in the lazy ReportABugDialog, ReportSent and WorkspaceShell chunks.
 *
 * 361.5 -> 362.1 (2026-12-09; measured 362.0), contact requests stored again after sign-in: the
 * peer-registration store's read-before-write (read-before-write.ts, account-lists.ts) and its
 * read on instance:cid-changed. No new chunk. It cannot load later: the store is initialised by
 * ConnectionManager at boot, and the sign-in replay's PeerRegisterNotifications land in it.
 *
 * 363.3 -> 364.9 (2026-12-11; measured 364.8, one build of them all), the raises above landing together:
 * the phone fixes (#400, #404, +0.4), "Report a Bug" (+0.4) and the peer store's read-before-write
 * (#409, +0.5), each measured from a base without the others and each keeping its reason above; and
 * ~0.2 that the rest of the same batch adds, chiefly ui/return-focus.tsx, which the shared dialog
 * primitives import and the landing page draws. 364.9 leaves ~100 B for the rebuild drift noted at 354.1.
 *
 * 363.3 -> 369.8 (2026-12-10; measured 369.7), the look: palette x material x glass strength x mode
 * (owner, 2026-12-10: textured glass + Mist by default, every combination supported). Two things,
 * both needed before the first paint the bundle makes, so neither can load later without the page
 * showing one theme and then another:
 *   ~3.8 KB  the rules that derive a look from a palette (lib/theme/material/): the strengths, the
 *            worst-case contrast measurement and the raising of opacity until each pair passes.
 *            They run at boot because a look is derived, not stored, which is what keeps every
 *            palette x strength passing AA.
 *   ~2.7 KB  styles/material.css in the shared stylesheet, about 1 KB of it the texture tiles.
 * The way to give most of the first back, if wanted: store the derived variables beside the choice
 * and apply that snapshot at boot, loading the rules only when a choice changes.
 *
 * 364.9 and 369.8 are both raises from 363.3 (+1.6 and +6.5), made apart; together 371.4, the sum,
 * not yet measured in one build.
 */
const BUDGET_KB = 371.4;

/**
 * Assets that must stay OFF the critical path, by the file name the build gives them: what a
 * surface loads with itself rather than with its modules. Each must also be in dist/, so a rename
 * or a merge back into a landing asset (an eager import of the stylesheet makes it part of
 * index.css) fails here instead of passing by finding nothing.
 */
const DEFERRED_ASSETS = [
  // The Calendar's classes and colour tokens (components/calendar/calendar.css).
  { name: /^calendar-[\w-]+\.css$/, what: "the Calendar's stylesheet (components/calendar/calendar.css)" },
  // The icons only the Calendar draws (components/calendar/calendar-icons.ts, src/build/lazy-icons.ts).
  { name: /^calendar-icons-[\w-]+\.js$/, what: "the Calendar's icons (components/calendar/calendar-icons.ts)" },
];

/**
 * Modules that must stay OFF the critical path, checked against the source
 * maps of the assets index.html loads. Each must also appear in SOME map, so a
 * rename cannot turn this into a check of nothing.
 */
const DEFERRED_MODULES = [
  'src/lib/p2p/p2p-messenger-manager.ts',
  'src/lib/agent-supervisor/interest.ts',
  'src/lib/agent-supervisor/status.ts',
  'src/lib/agent-supervisor/wire-up.ts',
  'src/lib/notification-service/interrupt-os.ts',
  // Citadel Docs: the page view, the worker and the decoder load when a document opens.
  'src/components/documents/DocsCanvas.tsx',
  'src/lib/cdoc/worker/cdoc.worker.ts',
  'src/lib/cdoc/display-list/decoder.ts',
  // Secure links: resolving one, its target rules and the client load only when a visitor
  // arrived with a link (lib/share/resolve-here.ts); boot keeps just the capture.
  'src/lib/share/resolve-pending-redirect.ts',
  'src/lib/share/target-rules.ts',
  'src/lib/workspace-service/secure-links-operations.ts',
  // The kept workspace tree: its rules load with its first save or read (hooks/use-kept-tree.ts).
  'src/lib/offline-tree.ts',
  // Encryption at rest: sealing, sweeps and the agent's root load with the first sealed record
  // read or the setting turned on (lib/document-replica-cache.ts).
  'src/lib/at-rest/at-rest-records.ts',
  'src/lib/at-rest/record-crypto.ts',
  'src/lib/at-rest/agent-root-store.ts',
  // Its shapes and errors too: the kept-tree hook reads the lock lazily (hooks/use-kept-tree.ts).
  'src/lib/at-rest/at-rest-shape.ts',
  // A failed call's copy loads with the call stage; the landing page's media lifecycle needs only
  // the takeover reason (lib/call/lost-on-takeover.ts).
  'src/lib/call/call-failure-detail.ts',
  // The kill switch loads only when /version.json pulls it (lib/pwa/watch-deployed-version.ts).
  'src/lib/pwa/kill-switch.ts',
  // Console capture for opt-in diagnostic logs: it runs while a workspace is open (TermsGate),
  // and does nothing until a consent answer allows uploads (lib/telemetry/console-capture).
  'src/lib/telemetry/console-capture/capture.ts',
  // Citadel Apps: the marketplace, its consent screen and the manifest rules load when the Apps
  // modal first opens or a page with an app zone renders (App.tsx's lazy AppsModalHost); boot
  // keeps just the app-link capture and the menu item's open request.
  'src/components/citadel-apps/marketplace/AppsModal.tsx',
  'src/components/citadel-apps/marketplace/ConsentPanel.tsx',
  'src/lib/citadel-apps/manifest/manifest-rules.ts',
  // The required-apps header is read when a document opens (Office), and an app link is judged
  // once the workspace has the apps client (apps-api); boot only keeps the link (app-link-capture).
  'src/lib/citadel-apps/md-header.ts',
  'src/lib/citadel-apps/app-link.ts',
  // The sandbox host: the zone runtime, the instance handle and the worker's host load with the
  // first app zone that has an app to run (components/office/app-zone/lazy-runtime.ts).
  'src/lib/citadel-apps/runtime/page-runtime.ts',
  'src/lib/citadel-apps/host/instance.ts',
  'src/lib/citadel-apps/host/worker-host.ts',
  // Coupons: the plan step's code field, its quote and the re-check load with the create-workspace
  // page (pages/CreateWorkspace), never on the landing page.
  'src/components/create-workspace/CouponField.tsx',
  'src/lib/onboarding/coupon-quote.ts',
  'src/lib/onboarding/coupon-recheck.ts',
  // Chat documents kept in step peer to peer: what records a closed one's incoming edits loads
  // with the first CdocChatSync command (lib/p2p/chat-document-inbox.ts, in the messenger's
  // chunk); the message handler only recognises the envelope (types/cdoc-chat-sync.ts).
  'src/lib/cdoc/chat/chat-inbox.ts',
  'src/lib/cdoc/chat/chat-local-db.ts',
  'src/lib/cdoc/chat/chat-wire.ts',
  // A chat document's canvas, its keeper and its sync load when its tab opens
  // (components/p2p/chat-document/use-chat-documents.ts, by dynamic import), never before.
  'src/components/documents/chat-replica.ts',
  'src/lib/cdoc/chat/chat-replica-keeper.ts',
  'src/lib/cdoc/chat/chat-sync.ts',
  // RecoveryRoute: the plan registry, its renderer and controls load with the first notice or
  // recovery toast (components/recovery-route/recovery-toast.ts by dynamic import, RecoveryNotice
  // inside lazy pages); the ports and the bug reporter mount lazily (App.tsx), and asking an admin
  // or a browser permission loads with its press. Boot keeps the console ring and the self-contained
  // boot failure page (lib/recovery-route/dom-fallback.ts), which must work when chunks do not load.
  'src/lib/recovery-route/surfaces/index.ts',
  'src/lib/recovery-route/controls.ts',
  'src/lib/recovery-route/labels.ts',
  'src/components/recovery-route/RecoveryNotice.tsx',
  'src/components/recovery-route/recovery-toast-view.ts',
  'src/components/recovery-route/use-recovery-ports.ts',
  'src/components/recovery-route/recovery-ports-ask.ts',
  'src/lib/recovery-route/permission-how.ts',
  'src/components/bug-report/BugReportHost.tsx',
  'src/components/bug-report/BugReportDialog.tsx',
  // The reaction picker's emoji list and chips: read only where a chat is open. The fold that
  // group events need on the landing path checks an emoji's shape instead (reaction-state.ts).
  'src/lib/reactions/reaction-emojis.ts',
  // The in-page agent is made, and a held lease read, only once the worker is chosen; the update
  // prompt and the follow-another-tab notice draw nothing until there is something to say.
  'src/lib/mobile-onboarding/make-in-page-agent.ts',
  'src/lib/mobile-onboarding/installed-lease.ts',
  'src/components/pwa/PwaUpdatePrompt.tsx',
  'src/components/agent-setup/AgentInAnotherTabNotice.tsx',
  // The agent's download instructions load when the connection dialog shows them (LazyAgentSetup).
  'src/components/agent-setup/AgentSetup.tsx',
  // Draw nothing until this tab follows another, or a mirror into this browser fails.
  'src/components/agent-setup/AgentNotices.tsx',
  'src/components/agent-setup/MirrorStatusNotice.tsx',
  'src/lib/mobile-onboarding/mirror-status.ts',
  // The in-page agent's transport and WebRTC host: loaded when the page runs the in-page agent.
  'typescript-client/dist/transport/worker-agent.js',
  'typescript-client/dist/transport/rtc-page-host.js',
];

/**
 * The Citadel Docs binaries (public/cdoc, vendored by the parent's scripts/build-cdoc-engine.mjs), in bytes:
 * the editor artefact, which the worker fetches when a document opens, and the PDF artefact,
 * fetched on the first PDF export. Never on the critical path, but each is precached with its
 * glue, so it is part of every install and must stay under workbox's per-file cap
 * (vite.config.ts, maximumFileSizeToCacheInBytes), above which workbox drops it from the
 * precache SILENTLY.
 *
 * 3,000,000 (2026-10-17): introduced at 2,679,138 bytes (1.0 MB gzipped; wasm-opt -Oz over
 * citadel-docs 84182f3: model, ProseMirror mapping, layout, shaping, display list, DOCX, MD,
 * TXT and PDF).
 * 4,400,000 (2026-10-18): the editor arrived. citadel-docs aff63f9 (cdoc-edit, cdoc-crdt with
 * its codec, the faster DOCX reader) is 4,222,829 bytes (1.5 MB gzipped); measured plus ~4%,
 * with the precache cap raised to 4,500,000 beside it. It comes back down with the per-app
 * wasm split (formats, editing and PDF loaded lazily); raise it on purpose, with the reason here.
 *   Re-measured at citadel-docs 59d18eb (EditorHandle gc and addImage, result v2 with caret
 *   formatting): 4,323,294 bytes, 1.8% under; held, not raised.
 * 4,600,000 (2026-10-18): citadel-docs b5cd990 adds file open and export on the live replica
 * (cdoc-edit-io with the DOCX, ODT, MD, TXT and PDF writers reachable from EditorHandle), the
 * chunked diff, styles and the clipboard text: 4,429,022 bytes; measured plus ~4%, the cap
 * raised to 4,700,000 beside it. Still down with the per-app wasm split.
 * 5,300,000 (2026-10-18): citadel-docs f8656c6 shapes every run (cdoc-shape, Knuth-Plass line
 *   breaking, display list v2): 5,086,603 bytes; measured plus ~4%, the cap raised to 5,400,000
 *   beside it. The editor/pdf split (citadel-docs #39) is what brings it back under 4 MiB.
 * Split (2026-10-18, citadel-docs 791ffeb, #39 and #43 with the patterns out of the binary):
 *   the editor artefact is 3,731,952 bytes, budget 3,900,000 (measured plus ~4.5%), under the
 *   restored 4 MiB cap; the PDF artefact is 2,248,236, budget 2,350,000 (plus ~4.5%).
 * Editor 4,130,000 (2026-12-05): citadel-docs e6e1cfd adds the document's context menu, tables
 *   resized by their borders with per-column widths, and format 3 runs: 3,950,967 bytes; measured
 *   plus ~4.5%, still under the 4 MiB precache cap (4,194,304), which it must not pass.
 *   Headroom under that cap is now 243,337 bytes (~240 KB): the next engine growth of that size
 *   needs the per-app wasm split, or the cap raised beside the budget, not just a budget bump.
 */
const CDOC_ARTEFACTS = [
  { name: 'editor', budget: 4_130_000, loaded: 'loaded on document open' },
  { name: 'pdf', budget: 2_350_000, loaded: 'loaded on the first PDF export' },
];

/**
 * This measures dist/ and does not build it, so a dist/ older than the source
 * measures some other commit. That happened on the first merge of the
 * deferred-messenger change: a build from before the merge, checked by the
 * script from after it, reported the pre-fix 322.6 KB and the messenger "on
 * the critical path again" for a tree where neither was true.
 */
const newestSource = (path) => {
  const info = statSync(path);
  if (!info.isDirectory()) return /[\\/]__tests__[\\/]|\.test\.tsx?$/.test(path) ? 0 : info.mtimeMs;
  return Math.max(0, ...readdirSync(path).map((name) => newestSource(join(path, name))));
};
const builtAt = statSync(join(dist, 'index.html')).mtimeMs;
const sourceAt = Math.max(...['src', 'index.html', 'vite.config.ts', 'scripts/lib'].map((p) => newestSource(join(root, p))));
if (sourceAt > builtAt) {
  console.error(
    `dist/ was built ${((sourceAt - builtAt) / 1000).toFixed(0)}s before the newest source change, so it measures\n` +
    'a different tree. Run `npx vite build` first; nothing below would be about this checkout.'
  );
  process.exit(1);
}

const html = readFileSync(join(dist, 'index.html'), 'utf8');

const assets = [
  ...html.matchAll(/<script[^>]+src="([^"]+)"/g),
  ...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g),
  ...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g),
].map((m) => m[1]);

if (assets.length === 0) {
  console.error('No critical-path assets found in dist/index.html — has the build output changed shape?');
  process.exit(1);
}

let total = 0;
const rows = assets.map((href) => {
  const bytes = gzipSync(readFileSync(join(dist, href.replace(/^\//, '')))).length;
  total += bytes;
  return { href, kb: bytes / 1024 };
});

rows.sort((a, b) => b.kb - a.kb);
for (const r of rows) {
  console.log(`  ${r.kb.toFixed(1).padStart(7)} KB  ${r.href}`);
}

const totalKb = total / 1024;
console.log(`  ${'-'.repeat(50)}`);
console.log(`  ${totalKb.toFixed(1).padStart(7)} KB  landing critical path (budget ${BUDGET_KB} KB)`);

// Report the lazy chunks too, so their absence above is visibly intentional.
const lazy = readdirSync(join(dist, 'assets'))
  .filter((f) => f.endsWith('.js') && !assets.some((a) => a.endsWith(f)))
  .map((f) => ({ f, kb: gzipSync(readFileSync(join(dist, 'assets', f))).length / 1024 }))
  .sort((a, b) => b.kb - a.kb)
  .slice(0, 3);
if (lazy.length) {
  console.log('\n  Largest chunks kept OFF the critical path:');
  for (const l of lazy) console.log(`  ${l.kb.toFixed(1).padStart(7)} KB  ${l.f}`);
}

const sourcesOf = (file) => {
  const map = join(dist, 'assets', `${file}.map`);
  return existsSync(map) ? JSON.parse(readFileSync(map, 'utf8')).sources : [];
};
const holds = (sources, mod) => sources.some((src) => src.replace(/\\/g, '/').endsWith(mod));
const critical = assets.map((href) => href.split('/').pop()).filter((f) => f.endsWith('.js'));
const everywhere = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'));
let deferralBroken = false;
for (const mod of DEFERRED_MODULES) {
  const eagerIn = critical.filter((f) => holds(sourcesOf(f), mod));
  if (eagerIn.length > 0) {
    console.error(`\n${mod} is on the landing critical path again (in ${eagerIn.join(', ')}).`);
    deferralBroken = true;
  } else if (!everywhere.some((f) => holds(sourcesOf(f), mod))) {
    console.error(`\n${mod} is in no chunk's source map, so this check examined nothing. Update DEFERRED_MODULES.`);
    deferralBroken = true;
  } else {
    console.log(`\n  off the critical path, as intended: ${mod}`);
  }
}
const landingFiles = assets.map((href) => href.split('/').pop());
const builtFiles = readdirSync(join(dist, 'assets'));
for (const { name, what } of DEFERRED_ASSETS) {
  const eager = landingFiles.filter((f) => name.test(f));
  if (eager.length > 0) {
    console.error(`\n${what} is on the landing critical path (${eager.join(', ')}).`);
    deferralBroken = true;
  } else if (!builtFiles.some((f) => name.test(f))) {
    console.error(`\n${what} is not a file of its own in dist/assets (${name}): it was merged into another asset or renamed. Update DEFERRED_ASSETS if renamed.`);
    deferralBroken = true;
  } else {
    console.log(`\n  off the critical path, as intended: ${what}`);
  }
}
if (deferralBroken) {
  console.error(
    'Something the landing page imports statically reaches it. Trace the import chain from\n' +
    'src/main.tsx -- a barrel re-export is the usual cause -- and cut it; do not raise BUDGET_KB.'
  );
  process.exit(1);
}

const serviceWorker = readFileSync(join(dist, 'sw.js'), 'utf8');
for (const { name, budget, loaded } of CDOC_ARTEFACTS) {
  const file = `cdoc/cdoc_wasm_${name}_bg.wasm`;
  if (!existsSync(join(dist, file))) {
    console.error(`\n${file} is not in dist/: the Citadel Docs ${name} binary was not served at all.`);
    process.exit(1);
  }
  const bytes = statSync(join(dist, file)).size;
  console.log(`${name === CDOC_ARTEFACTS[0].name ? '\n' : ''}  ${(bytes / 1e6).toFixed(2).padStart(7)} MB  Citadel Docs ${name} binary, precached, ${loaded} (budget ${(budget / 1e6).toFixed(2)} MB)`);
  if (bytes > budget) {
    console.error(`The Citadel Docs ${name} binary is ${bytes} bytes, over its ${budget}-byte budget. Find what grew, or raise the budget on purpose.`);
    process.exit(1);
  }
  if (!serviceWorker.includes(`"${file}"`)) {
    console.error(`The Citadel Docs ${name} binary is not in the service worker precache: its glue would be served without it.`);
    process.exit(1);
  }
}
// The hyphenation patterns are pinned by a manifest in the precached JS: from the network, a
// deploy that changed one would fail every document open from the old generation.
const patternFiles = existsSync(join(dist, 'cdoc', 'patterns')) ? readdirSync(join(dist, 'cdoc', 'patterns')) : [];
if (patternFiles.length === 0) {
  console.error('\ndist/cdoc/patterns holds no hyphenation patterns: the Citadel Docs patterns were not served at all.');
  process.exit(1);
}
const unprecached = patternFiles.filter((file) => !serviceWorker.includes(`"cdoc/patterns/${file}"`));
if (unprecached.length > 0) {
  console.error(`Hyphenation patterns missing from the service worker precache: ${unprecached.join(', ')}. vite.config.ts globPatterns must include tex.`);
  process.exit(1);
}
console.log(`  ${String(patternFiles.length).padStart(7)} hyphenation pattern files, precached with the manifest that pins them`);

if (totalKb > BUDGET_KB) {
  console.error(
    `\nOver budget by ${(totalKb - BUDGET_KB).toFixed(1)} KB.\n` +
    'Something is being downloaded before the landing page can render. Check whether a\n' +
    'newly-imported module pulled a chunk onto the critical path — an eager import in a\n' +
    'shared provider is the usual cause — and lazy-load it, or raise BUDGET_KB on purpose.'
  );
  process.exit(1);
}
