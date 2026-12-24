# Wake notifications: reach a closed page, open it where the news is

Status: **design, awaiting owner decisions (§9).** Nothing here is built. Part two, the link,
the click, sign-in, the lifecycle and the tests, is
[wake-notifications-flow-and-tests.md](wake-notifications-flow-and-tests.md).

## 1. The ask

When A cannot reach B, A sends B a notification, not the packet. Clicking it opens Citadel
Workspace where the news is, through sign-in if needed. The page then works out the latest state
itself. The notification carries no secret and runs no protocol.

The payload has four parts:

- an optional title;
- an optional preview;
- a type: basic by default (**owner decision W1**), or persistent;
- a style.

## 2. What already exists (audit, origin/master 406a0eb31)

| Piece | Where | State |
|---|---|---|
| VAPID key | `.github/workflows/web-push-vapid-key.yml`, secret `WEB_PUSH_VAPID_KEY` | One per deployment. Made by CI, never printed. **No new secret is needed.** |
| Push sender | `deploy/tenant-worker/control/push/` (`tenant-push.mjs`, `web-push-notify.mjs`, `ece.mjs`, `vapid.mjs`) | RFC 8291/8292 in the DO. The decision core (`notifier-policy.mjs`) is pure, with explicit config in `wrangler.toml` `WEB_PUSH_*` |
| Subscriptions | DO SQLite `push_targets (user_id, device_id, endpoint, p256dh, auth, wake_key, topic)` | Per (member, certified device), at most `WEB_PUSH_MAX_DEVICES_PER_ACCOUNT` |
| PQ inner layer | `control/push/wake-seal.mjs`, `public/wake-seal/` | The notice is sealed to the device's ML-KEM-768 wake key inside the P-256 layer |
| Who may register | kernel `push_targets.rs` `may_register_push` (ReadMessages), `push_wake_keys.rs` (certified keys) | Kernel decides, host stores (`PushTargetHost`) |
| What triggers a push | Mailbox deposit only (`mailbox-wake.mjs`, server-wasm `mailbox.rs`) | Direct messages only. Groups are refused on purpose |
| Service worker | `citadel-workspaces/public/push-sw.js` | Shows ONE generic "Something new is waiting" under tag `citadel-wake`. A click posts or opens `/?wake=push&notice=…` |
| Page wake | `src/lib/push/wake.ts`, `session-wake-port.ts` | Brings the selected session online. **It never navigates.** |
| Subscribe UI | `src/lib/push/subscribe.ts`, `notification-ask/*` | Asks once when the workspace is ready, from a click. In worker-agent mode only |
| Agent native notices | agent `kernel/notices/decide.rs`, `docs/plans/multi-window-mw6-notifications.md` | macOS live. `SenderOnly` preview is the per-account default. Clicks open `/?account=…&open=<target>` |
| Link targets | `src/lib/onboarding/link-target.ts` | `conversation:<cid>`, `call:<cid>`, `requests`, `settings:notifications`, `node:<id>`, `sign-in` |
| Secure links | kernel `secure_links/` (`target.rs`, `rules.rs`, `token.rs`), UI `src/lib/share/` | Hash-only tokens, grants, TTL or one-time, member quota, purged by the DO alarm |
| Push e2e | `citadel-workspaces/scripts/check-pwa-push.mjs` (`check:pwa-push`) | Chromium via CDP `ServiceWorker.deliverPushMessage`. WebKit activation only |

So the transport, key handling, encryption and per-device storage exist. What is missing:

- a way for a *member* to ask for a notice;
- content (sender, kind, title, preview);
- a deep link;
- navigation on click;
- a sign-in redirect that keeps the destination.

## 3. Platform truth (verified 2026-12-22)

| Platform | Page closed, screen off | Notes |
|---|---|---|
| Android Chrome, not installed | **Yes** | The browser is woken for the push and the worker started [web.dev FAQ]. Doze may delay `Urgency: normal`; `high` is for calls [RFC 8030 §5.3, FCM priority]. Since Oct 2025 Chrome auto-revokes permission from low-engagement sites, but not installed apps [blog.google]. |
| iOS/iPadOS Safari | **Only a Home-Screen web app, 16.4+** | [webkit.org/blog/13878, Apple docs]. iOS 26 opens every Home-Screen site as a web app by default [webkit.org/blog/17333]; the push rule is unchanged. **The owner's "ideally no install" is impossible on iPhone.** Our UI already says so (`support.ts` `ios-needs-home-screen`). |
| macOS Safari 16+ (macOS 13+) | Yes, in an ordinary tab, while Safari runs | [Apple docs, webkit.org/blog/12945] |
| Desktop Chrome/Edge | While the browser process runs, no window needed | [web.dev FAQ] |
| Desktop Firefox | Only while Firefox runs (some Windows exceptions) | Mozilla KB, not fetched directly: **unverified** |
| Desktop with the installed agent | The agent's native notices (mw6) | The agent must be running. Web Push is subscribed only in worker mode today (`turn-on.ts`). |

A push must show a notification:

- Chrome substitutes "This site has been updated in the background".
- Safari revokes the subscription [web.dev, Apple docs].

Our worker already always shows one.

**Persistent "like a music player":** the web has no ongoing-notification API, and Notification
Triggers was discontinued [developer.chrome.com]. Media Session controls exist only while media
plays [MDN], and a push cannot start playback. The closest honest equivalents:

- `requireInteraction: true` keeps it on screen until dismissed. This works on Chrome desktop and
  on Firefox for Windows; Safari ignores it [BCD]. Android already keeps notifications until
  dismissed [web.dev].
- `Urgency: high` delivers promptly through Doze.
- The **app badge** (`setAppBadge`, or `app_badge` in Declarative Web Push) is a count that stays
  on the Home-Screen or Dock icon until cleared. It works on Chrome for installed apps and on iOS
  16.4+ Home-Screen apps. This is the only thing that really "stays on the home screen".

**Styling:** title, body, icon, badge (a monochrome mask, Android only), image (Chrome only),
actions (Chrome and Firefox 152+), `silent`, `tag`/`renotify` and `dir`/`lang` [BCD].
`vibrate` has no effect on Android 8+ [crbug 40630890]. Safari ignores `icon` and `tag` [BCD,
webkit.org/b/280162, /b/258922]. **There is no colour or accent option anywhere**, and tinting
by `theme_color` is unverified. So "style" can only pick among bundled icons, a badge and
actions. It cannot set colours.

Declarative Web Push (iOS 18.4+, Safari 18.5+) lets the browser render a JSON payload and open
`navigate` with no worker [webkit.org/blog/16535]. The displayed text would sit under the P-256
layer only, with no ML-KEM seal, so **not adopted** (see §6).

## 4. The sender path

```
A's page or agent ── WorkspaceProtocolRequest::SendWakeNotice ──▶ kernel (rules, pure)
   { to: username, kind: Basic|Persistent|Call, sealed_text?: [per-device], style?: Style }
kernel ──▶ mints a wake link (secure-links store, part two §1) ──▶ WakeNoticeSender (host)
DO host ──▶ TenantPush.notice(): seal v2 notice per device ──▶ Web Push (existing path)
```

- **SBIO.** The kernel holds a pure `wake_notices::rules` module and a host capability:
  - `decide(sender, recipient, prefs, bucket, now, request, limits) -> Decision` takes no I/O.
    It checks membership and permission, the recipient's `wake_from` preference, per-pair and
    per-sender token buckets, and the shape and size of `sealed_text`.
  - `trait WakeNoticeSender { async fn send(&self, to: &str, notice: WakeNoticeOut) -> Result<WakeOutcome, WakeRefused>; }`
    sits beside `PushTargetHost`, and is absent unless the host passes one. A kernel built with
    none answers `WakeUnavailable`: no default sender and no silent success (PCND).
  - Implementations:
    - `DurableObjectWake`, in server-wasm, which relays to the `TenantPush.notice()` new method;
    - `LiveSessionWake`, which raises `NativeNotice` through B's live agent sessions over C2S, for
      desktops with the agent;
    - a test double.
- **Config, PCND.** These are required keys under a `[wake]` table in kernel.toml and DO
  provisioning, with no defaults:
  - `per_pair_burst`, `per_pair_refill_seconds`;
  - `per_sender_per_hour`;
  - `max_sealed_text_bytes`;
  - `link_ttl_seconds`.

  The kind's default of Basic is the single owner-approved default (W1). It is applied in the UI
  type, not by the server.
- **Who may wake whom.** The sender needs a role granting a new `Permission::SendWakeNotice`,
  migrated once to non-Guest roles the way `ShareSecureLinks` was. The recipient must pass
  `may_register_push`. The recipient's `wake_from` must be `Everyone`, `Contacts` or `Nobody`;
  the default is owner decision W7. `Contacts` needs the server to see peer registrations, which
  the SDK node holds; the kernel's access to them is **to verify**. This closes the suspected
  defect "anyone on the tenant can wake anyone" (memory, 2026-12-15).
- **Stores nothing sensitive.** It stores the bucket counters and the wake link's SHA-256, and
  nothing else. `sealed_text` is never stored or logged.
- **Messages keep the mailbox path.** A held message already wakes the device (deposit, then
  `TenantPush.deposited`). That path adopts the v2 notice and a `conversation:` link, so there
  is one notifier and one presentation (SSOT). `SendWakeNotice` is for what the mailbox does not
  carry: calls, file offers, peer and group requests, and app or node notices.

## 5. Payload privacy

Notice v2 is sealed per device to its ML-KEM-768 wake key, inside RFC 8291:

```
server part (kernel-built):   v=2, kind, server host, account username, sender display name,
                              link token (43 chars), issued_at
sender part (optional):       sealed_text — title and preview, sealed END TO END by A's device
                              to each of B's certified wake keys; the server relays bytes
```

- **No sensitive data by default.** With nothing opted in, the notification reads
  "<Sender> · <kind label>", which mirrors mw6 `SenderOnly` and M3/M11 ("lock screen shows
  sender+kind by default, snippet opt-in").
  - The title and preview are *sender text*. They are shown only if B turned on "Message text in
    notifications" for that account; otherwise the worker drops them unopened.
  - The visible title always comes from the server-attested sender, so A cannot make a
    notification claim to be someone else. A's title becomes the first line of the body.
- **A needs B's wake keys** to seal end to end. The kernel already holds them certified
  (`push_wake_keys.rs`). A new `GetWakeKeys { username }` would return them only to a sender that
  `decide` admits.
- Size: the whole sealed notice must fit 4 KB (Apple's push service refuses more). `wake.ts`
  allows 6000 base64url characters.

## 6. The PQ / VAPID conflict (flag for the owner)

RFC 8291 mandates P-256 ECDH and aes128gcm, and RFC 8292 mandates ES256. Neither has a PQ
alternative [rfc-editor.org]. The owner allowed P-256 on 2026-12-04 *only as the wrapper of a
content-free wake, with the notice sealed inside to the device's ML-KEM key*. This design adds a
sender name and opt-in text, so the exception needs an explicit extension.

**Mitigation as designed:**

- Confidentiality of everything shown is ML-KEM (the inner seal), and the text is end to end.
- Navigation cannot be forged. The token only means something once the server resolves it over
  the PQ Citadel session (part two, §1), and it grants nothing by itself.
- **Residual:** an attacker who breaks P-256 *and* sits at the push service could forge VAPID and
  show fake *text*: a made-up sender name, never a working link. An inner ML-DSA-65 signature by
  the server (its identity key, published in `/.well-known/citadel`) removes this, at the cost of
  an ML-DSA verifier in the worker's wasm. I recommend it as a follow-up, not v1.

## 7. Multiple workspaces

- One origin has one push subscription, bound to one `applicationServerKey`. Hosted tenants share
  the deployment's VAPID key, so one endpoint can be registered with several tenant DOs; the v2
  notice names the server and account.
- A **self-hosted** server has its own VAPID key, so the hosted UI cannot hold a second
  subscription for it. Self-hosted servers reach desktops through the agent; phones would need
  their own UI origin. This needs to be stated in the UI.
- **Bug, to prove by test first:** `disablePush` calls `unsubscribe()` unconditionally, which ends
  push for the other workspaces on that browser too. Only the last registration may unsubscribe.

## 8. Staging

1. The sign-in guard and `return` (part two, §3), one route list, and the three push-lifecycle
   fixes.
2. The wake-link resolver.
3. The server sender, rules and ML-DSA signing.
4. Service-worker verification and display rules.
5. The notification designer UI.

Each stage is its own PR. Stages 2 to 5 are planned in
[wake-notifications-decisions.md](wake-notifications-decisions.md).

## 9. Owner decisions (2026-12-22)

These were answered. The record, and what each changes in this design, is in
[wake-notifications-decisions.md](wake-notifications-decisions.md):

- W1: the default type is Basic.
- W2: yes, and the server signs each notice **in v1** (ML-DSA-44; see the decisions file).
- W3: the opaque token.
- W4: wake links sit outside the 5/50 quota and live 24 h.
- W5: replaced by per-sender, per-type display control with a live-preview designer.
- W6: as recommended.
- W7: the whole workspace may wake by default; the recipient can narrow it.
- W8: as recommended.
- W9: as recommended.
