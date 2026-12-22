# Wake notifications, part two: link, click, sign-in, lifecycle, tests

Part one, covering the platform, the sender, privacy and the owner decisions, is
[wake-notifications.md](wake-notifications.md).

## 1. The tamper-proof link (recommendation: opaque secure-link token)

**Mechanism.** When the kernel admits a `SendWakeNotice`, it mints a secure link and puts the
token inside the sealed notice:

- Grant `Members([B])`.
- Target: one in-app destination.
- Lifetime: TTL `link_ttl_seconds`, reusable.
- Kind `Wake`, outside the member quota (W4).

The store keeps the SHA-256 only (`secure_links/token.rs`), and the DO alarm purges it on
expiry, as today. A click resolves the token with the existing `SecureLinks::Resolve` over B's
Citadel session. Every refusal there is the same `LinkUnavailable` (`secure_links_resolve.rs`).

**Why a token, not an ML-DSA-signed path:**

| | Opaque token (recommended) | ML-DSA-signed path |
|---|---|---|
| Tamper | A changed token is just an unknown hash; nothing to edit | Signature check in the worker/page |
| Forgery under a P-256 break (§6 of part one) | A forged token resolves to nothing | Needs the inner signature anyway |
| What the OS notification store, history and logs see | 43 random chars | The path, with CIDs and node ids |
| Revocable / expiring server-side | Yes (delete, purge) | Only by embedding an expiry; no revoke |
| Re-checks B's permission at click time | Yes (`decide_resolve`, and the target enforces its own) | No |
| New crypto in the worker | None | ML-DSA verifier wasm, pinned server key |
| Works offline | No, but the page must reach the server to show anything anyway | Yes |

The secure-links decision (2026-10-17) rejected plain deep links because "they leak paths,
structure, usernames and CIDs". A wake target such as `conversation:<peerCid>` is exactly that.

**Only a same-origin path comes out.** Today there are four allow-lists:

- kernel `secure_links/target.rs`;
- UI `src/lib/share/target-rules.ts`;
- `src/lib/onboarding/link-target.ts`;
- `src/lib/sessions/last-location.ts`. This one allows `/files`, which is not a route, and lacks
  `/groups/`.

Stage 2 makes **one route grammar the SSOT**, generated from `src/app-route-paths.json` plus the
target kinds. The kernel validates against it when the link is made and again when it resolves;
the page validates the resolved string again before `navigate()`. The grammar allows only
printable ASCII with no backslash, a leading `/` but not `//`, a fixed set of route patterns, and
typed parameters: CID as a u64, node id as `[A-Za-z0-9_-]{1,128}`, group id as today.
`navigate()` is the only sink. Nothing is assigned to `window.location`.

**Expiry and replay.**

- Within the TTL, the token opens the target for B on any of B's devices. That is the intended
  "replay": every device got the same notice.
- For anyone else it is `LinkUnavailable`, and nothing burns, because burning happens only after
  a granted resolve.
- Once expired, the page lands on the account's workspace home and says "This notification has
  expired". The app still opens.
- One-time links are rejected for wakes, because the first device would burn it for the others.

## 2. Click flow (service worker)

- `notificationclick` closes the notification. If there is a same-origin window, it posts
  `{type: 'citadel-push-wake', notice}` and calls `focus()`. Otherwise it calls
  `openWindow('/?wake=push&notice=<opened notice, base64url>')`. This is today's code; only the
  notice format changes.
- The page parses notice v2 in `wake.ts`. It hands `{token, server, account}` to the pending
  destination store (§3) and strips the keys with `replaceState`, as now. Then:
  - with a live session for that account, it switches to it and resolves;
  - otherwise it opens sign-in for that account with the username filled in
    (`open-account-link.ts` `decideAccountLink`).
- Actions: none in v1, except "Open" for Call/Persistent on Chrome. There is no "reply" or
  "accept" action, because an action would run protocol from a notification (§4).
- `tag` is `citadel:<server>:<account>:<sender>:<kind>`, so a newer notice from the same sender
  and kind replaces the older one. Safari ignores `tag` [BCD], so iOS may stack them.

## 3. Sign-in redirect that keeps the destination

**The audit (origin/master).** There are 17 routes. Six need a session:

- `/workspace`;
- `/messages`;
- `/directory`;
- `/groups/:groupId`;
- `/settings`;
- `/settings/:section`.

All six sit behind `WorkspaceLoader` (`src/app-routes.tsx:71-84`), which is a loader, not a
redirect guard.

| Situation | Today | Destination kept? |
|---|---|---|
| The agent holds a session | Claimed, and the URL renders as asked | Yes, the only case |
| Nothing to claim | After 5 s, `navigate('/connect')` (`workspace-loader.tsx:148-152`) | **No** |
| Session ended | `/?account=&server=` (`workspace-loader.tsx:63-67`) | **No** |
| Agent unreachable | `/agent` (`:69`) | **No** |
| Push wake | Stays on `/` and never navigates (`session-wake-port.ts`) | **No destination at all** |
| Account link `open=` | Kept in a module variable (`link-target.ts:46`) | Lost on reload |
| Secure link `?redirect=` | sessionStorage, resolved after sign-in (`pending-redirect.ts`) | Yes, validated |

So **all six protected routes fail to redirect to sign-in with their destination**. No open
redirect was found: every sink is `navigate()` behind an allow-list.

**Design.**

- **A pending destination store** (`src/lib/destinations/pending-destination.ts`), beside the
  secure-link store (`pending-redirect.ts`). It holds one `{path}`, validated by the §1 grammar.
  It lives in sessionStorage, is checked again on read, is taken once, expires after an hour, and
  is cleared on sign-out. Both stores are read by one consumer, `resolvePendingRedirect`. A secure
  link wins there, and the kept path is dropped with it. Stage 2 adds the wake token to the
  secure-link side.
- **Capture at boot** (`captureBootLinks`): `?redirect=`, `?wake=` and `?continue=` are read and
  stripped. The "exactly two keys" rule is kept for each link shape, and shapes are not combined.
- **The guard.** When `WorkspaceLoader` decides to leave (`nothing-to-claim`, `session-ended`,
  `agent-unreachable`), it saves `{path: location.pathname + search}` if that path parses under
  the grammar, then navigates as today. Saving the path to the store is the change.
  `/?continue=<path>` is the spelling for links made outside the page, for example in email.
- **After sign-in,** the existing calls to `resolvePendingRedirect` (Landing, Connect,
  switch-to-session, loader `ready`) take the store. A token is resolved, then validated, then
  `navigate()`d. A path is validated, then `navigate()`d. If there is nothing, they keep today's
  behaviour.
- `account-link` `open=` targets are kept in sessionStorage too (`link-target.ts`), so they
  survive a reload.
- **Built in stage 1:** the owner reported (2026-12-22) that a menu-bar or notice link showed
  sign-in for a signed-in account and then forgot its target. Two causes:
  - The link opened sign-in after 2.5 s without the session list, even when the agent had been
    reached and was still answering.
  - The target was held in memory only.

  Now the sign-in deadline (8 s) applies only while the agent has not been reached
  (`open-account-link.ts` `agentReached`), and the target is kept in sessionStorage.
  `a-tray-or-notice-link-opens-its-item.spec.ts` proves a live session lands on the item with no
  sign-in form at any point.

## 4. What the page does on open

The page navigates, and the destination page loads the latest state as it always does
(conversation fetch, mailbox take, node load). The click resumes the account's session, which is
needed to show anything, and nothing more:

- it does not accept a call;
- it does not accept a request;
- it does not mark anything read;
- it does not send anything.

A test asserts that the wake path issues no request beyond session resume, `Resolve`, and the
destination page's ordinary loads (§6, T9).

## 5. Subscription lifecycle

- **Prompt.** Unchanged (`notification-ask/ask-rule.ts`): an in-page question once the workspace
  is ready after sign-in, never on the landing page, and the browser prompt only from the click
  (Safari requires it). "Not now" is remembered, with one reminder after 3 days and a real miss.
  See W9.
- **Per device, per member.** This exists: `(user_id, certified device_id)` and the device
  certificate's wake key.
- **`pushsubscriptionchange`.** This is missing today. Chrome 138+, Firefox and macOS Safari fire
  it; iOS does not [BCD]. The worker resubscribes with the same `applicationServerKey` and posts
  to an open page, which re-registers. With no page open, the worker marks "re-register on next
  open". At every app open, the page compares `pushManager.getSubscription()` with what it
  registered and re-registers if they differ. That covers iOS.
- **Sign-out.** This is missing. Sign-out unregisters this device from that server, and
  `unsubscribe()`s only if no other account or server on this browser still uses it
  (part one, §7).
- **Member removed or role loses ReadMessages.** The kernel deletes the member's push targets and
  wake links in the removal transaction. The send path re-checks `may_register_push` too (to
  verify; this is a suspected gap). Device revocation already forgets targets
  (`push_wake_keys.rs`).
- **Dead endpoints.** Exist: 404 and 410 unregister (`web-push-notify.mjs`).

## 6. Tests (each written first, and each shown failing without the change)

Unit tests, kernel (Rust):

- **T1 `wake_notices::rules`.** Covers:
  - sender non-member, Guest, or no `SendWakeNotice`, which is refused;
  - recipient non-member, `wake_from` Nobody, or Contacts without registration;
  - per-pair and per-sender bucket exhaustion and refill;
  - `sealed_text` over the cap or malformed;
  - missing `[wake]` keys, which are fatal at start (PCND).
- **T2 wake-link mint and resolve.**
  - The same token works for B on two devices.
  - It is `LinkUnavailable` for C.
  - It expires at TTL.
  - It does not count against the quota.
  - It is purged.
  - A stored record with an off-grammar target is never handed out.

Unit tests, UI (vitest, `--maxWorkers=4`):

- **T3 grammar.** One table drives the kernel and UI tests: the same strings are accepted and
  refused on both sides.
- **T4 link verifier, negative controls:**
  - an edited path after resolve, for example `/workspace` to `//evil.example`, `/\evil`,
    `javascript:`, `%2F%2F` or a tab or newline;
  - a swapped token, for example C's token in B's notice, which is `LinkUnavailable`;
  - a foreign origin in `return`;
  - an expired token;
  - an over-long notice;
  - non-base64url input.
- **T5 pending destination store.** Validated on write and read, taken once, cleared on sign-out,
  and survives a reload.
- **T6 worker v2 rendering.**
  - Sender text is shown only when opted in.
  - The title is always the attested sender.
  - Persistent maps to `requireInteraction`.
  - An unopenable push still shows the generic notification.

Server (`deploy/tenant-worker`, vitest):

- **T7 `TenantPush.notice()`.**
  - It seals per device.
  - Urgency is high for Call/Persistent.
  - It respects the per-device minimum interval.
  - 404 and 410 unregister.

End to end (Playwright, Chromium and WebKit, 390px and 1280px):

- **T8 guard + return.** For each of the six protected routes, open it signed out, sign in, and
  land on the same path and query. A `?continue=https://evil.example` or `//evil.example` lands on
  `/workspace`. Negative control: revert the loader change and every case fails.
- **T9 push click to destination** (extends `check:pwa-push`):
  - CDP `ServiceWorker.deliverPushMessage` delivers a v2 notice sealed as the DO seals it.
  - Clicking it with no window lands, through sign-in, on the conversation.
  - With a window open, the window navigates there.
  - The request log shows nothing beyond session resume, `Resolve` and the page's loads.

  WebKit cannot deliver a push in Playwright, so it covers the address-bar half
  (`/?wake=push&notice=`). Negative control: the old worker without navigation fails the
  destination assertion.
- **T10 `pushsubscriptionchange`.** Dispatched by the worker test harness; the page re-registers.

Each PR is CI green with screenshots at 390px and 1280px in Chromium and WebKit, through the
merge queue with `&&`-gated commands.
