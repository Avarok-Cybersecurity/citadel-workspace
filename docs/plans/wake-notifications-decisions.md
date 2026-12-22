# Wake notifications, part three: owner decisions and stages 2–5

Part one is [wake-notifications.md](wake-notifications.md). Part two, covering the link, the
click, sign-in and the tests, is [wake-notifications-flow-and-tests.md](wake-notifications-flow-and-tests.md).
Where this file and the earlier parts disagree, this file wins.

## Owner decisions, 2026-12-22

- **W1. Default type.** A notice is Basic unless its sender says otherwise. This is the one
  default the owner approved; the UI type applies it.
- **W2. PQ.**
  - The sender name, the kind and opt-in end-to-end text may travel inside the P-256 wrapper,
    sealed to the device's ML-KEM key as today.
  - The server signs every notice with ML-DSA-65 **in v1**.
  - The service worker verifies the signature before it shows anything. An unsigned notice, or
    one whose signature fails, shows only the generic content-free text.
- **W3. Link.** The notice carries an opaque secure-link token (part two, §1).
- **W4. Link quota.** Wake links do not count against the member's 5/50 limit, and they live
  24 h (`link_ttl_seconds = 86400`).
- **W5 (replaced). Display control.** The recipient controls what the lock screen shows, per
  sender and per notification type: the header, the body or preview, whether the sender is
  named, and so on.
  - This is set in a designer with a live preview on a phone lock screen and on a desktop.
  - Everyone starts with sender and kind, and no text.
  - The rules are evaluated in the pure core, at display time, in the service worker.
- **W6. Persistent.** Maps to stay-until-dismissed, high urgency and the app badge. The UI says
  plainly that ongoing notifications are not possible on the web.
- **W7. Who may wake whom.** By default, anyone in the workspace may wake anyone, rate-limited
  per pair and per sender. The recipient can narrow this, and mute or allow particular senders,
  in the same designer.
- **W8. Style.** The recipient's own app theme, chosen among the icons we ship.
- **W9. Prompt.** Ask once, after sign-in, when the workspace is ready.

## Where the recipient's settings live (W5, W7)

The two settings are different kinds of rule, so they are kept in different places.

- **Who may wake me** is kept on the server, in the kernel's wake rules.
  - It decides whether a push is sent at all, so it must be known before sending. A rule kept on
    the device could only hide a push after it had already woken the phone and cost battery.
  - The server therefore learns which senders the recipient muted or allowed. That is the
    minimum it needs, and it already knows who sends to whom.
- **What a notification shows** is kept on the recipient's side only. The server never sees it.
  - The service worker reads it from IndexedDB on that device when a push arrives, so it must be
    on the device. A rule kept on the server would tell the server, per sender and per type, what
    the recipient keeps private.
  - The authoritative copy is in the account's own settings and is synced between the
    recipient's devices end to end. Stage 5 confirms the sync mechanism first. If no end-to-end
    account-settings sync exists for worker-mode devices, v1 stores the settings per device and
    the designer says "applies to this device".

## Blocking finding for W2: ML-DSA-65 does not fit in one Web Push message

RFC 8291 §4 limits a push's plaintext to **3993 octets**, because push services must accept
4096-octet bodies. Apple's push service rejects anything larger.

| Part | Bytes |
|---|---|
| ML-KEM-768 ciphertext (the current seal) | 1088 |
| ML-DSA-65 signature | 3309 |
| ML-DSA-44 signature (for comparison) | 2420 |
| Notice: kind, server, account, sender, token, issued_at, device id | ~250 |
| Sealed sender text (title + preview) | 0 to a few hundred |

Totals:

- ML-DSA-65 with the seal: at least **4647** bytes. This does not fit.
- ML-DSA-44 with the seal, as binary: about 3760 bytes. This leaves almost no room for text.
- Today's payload is base64url *text*, which adds a third again. Anything signed must move to
  binary (`PushMessageData.arrayBuffer()`). CDP delivery in tests takes a string, so the
  test-only delivery path would encode it.

Options, for the owner:

- **(a) Recommended: the push carries the sealed notice, and the worker fetches the signature.**
  - The push carries the ML-KEM-sealed notice as today, plus a random 16-byte notice id.
  - The worker fetches the 3309-byte ML-DSA-65 signature over the notice from
    `/<server>/wake/<notice id>`, verifies it, then shows the notification.
  - If the fetch or the check fails, it shows the generic text.
  - The server keeps only the signature, until the TTL ends.
  - Costs: one network request per push, which a delivered push implies is possible. On a slow
    network the notification appears a moment later.
- **(b) Use ML-DSA-44 instead of ML-DSA-65.** Binary payload, about 230 bytes of text room. This
  needs the owner to accept security category 2 instead of 3.
- **(c) Replace the per-push ML-KEM seal with a per-device symmetric key** agreed once by ML-KEM
  at subscription. ML-DSA-65 then fits as binary. This loses the property that the server cannot
  open a push it captured earlier, so it is not recommended.

Stage 3 waits on this answer. Stage 2 does not.

## The signature (applies to every option)

- **What is signed:** the canonical bytes of the notice:
  - version, kind, server host, account, recipient device id, sender (username and display
    name), link token, issued_at, expires_at;
  - the SHA-256 of the sealed sender text.

  Naming the device and the expiry stops a notice being replayed to another device or after it
  expires. The context string is `citadel-wake-notice-v2`.
- **Key:** the server's identity key (`kernel/server_identity`, ML-DSA-65), already published in
  `/.well-known/citadel`.
- **How the worker learns the key:** `GetPushKey` returns it. That answer travels over the PQ
  Citadel session at subscription, and the page stores it in IndexedDB for that server, where
  the worker reads it. The worker never fetches a key over plain TLS.
- **Verifier:** an ML-DSA-65 verify step added to the `citadel-wake-seal` wasm, so there is one
  wasm module and one loader.

## Stage plans

Every stage is test-first with negative controls, has screenshots at 390px and 1280px in Chromium
and WebKit, and goes through the merge queue with `&&`-gated commands.

1. **Stage 1** (in progress): the sign-in redirect that keeps the destination, the one route
   list, the pending-destination store, `?continue=`, and the three push-lifecycle fixes.
2. **Stage 2: the link resolver.**
   - A `Wake` secure-link kind outside the quota, minted by the kernel only and granted to one
     member, with a TTL from the required `[wake] link_ttl_seconds`. One-time is refused.
   - The page resolves a wake token into the pending-destination store.
   - Extends the shared fixture.
   - Tests: T2 and T4 (part two, §6).
3. **Stage 3: server sender, rules, signing** (after the size answer).
   - `wake_notices::rules`, pure, with required `[wake]` config.
   - `SendWakeNotice`, `GetWakeKeys`, and `WakeNoticeSender` (`DurableObjectWake`,
     `LiveSessionWake` and a test double).
   - Server-side wake permission: workspace by default, plus per-sender mute and allow.
   - Notice v2 encoding and ML-DSA-65 signing.
   - `TenantPush.notice()`, with urgency per kind.
   - The mailbox adopts v2.
   - Tests: T1 and T7, plus signature tests with negative controls: a flipped byte, another
     device's notice, an expired notice, the wrong key.
4. **Stage 4: service-worker verification and display rules.**
   - The worker opens, verifies, then evaluates the recipient's display rules. The pure core is
     shared by the worker and the designer's preview, so the preview cannot disagree with what
     is shown.
   - Fall back to the generic text on any failure.
   - Persistent kinds use `requireInteraction`, high urgency and `setAppBadge`.
   - Clicking goes through the pending-destination store.
   - Tests: T6 and T9, with an unsigned or tampered notice proven to show only the generic text.
5. **Stage 5: the notification designer.**
   - Settings → Notifications.
   - Rule rows per type, with per-sender overrides (show the header, the body or preview, the
     sender name), plus mute or allow per sender.
   - A live preview rendered by the same core, on a phone lock screen and a desktop background
     (a toggle), showing the header, body, icon and actions.
   - Light and dark, at 390px and 1280px, in Chromium and WebKit.
   - Must pass the polish harness and axe.
   - States honestly what the web cannot do: ongoing notifications, colours, and iPhone without
     the Home Screen.

## Screen off and browser closed: what is guaranteed (owner, 2026-12-22)

The core requirement is that B's notification appears with the phone screen off and the browser
closed, on every platform that allows it.

- **Sending.** Every push goes out with `Urgency: high` and `TTL: WEB_PUSH_TTL_SECONDS` (86400,
  the same as the link's lifetime).
  - Both are already set (`web-push-notify.mjs`). High urgency is what lets Android deliver
    during Doze instead of waiting for a maintenance window [RFC 8030 §5.3, FCM priority].
  - The cost is battery, which the per-pair and per-sender limits bound.
  - The 24 h TTL keeps a push for a phone that is off; after that, the link it points at has
    expired too.
- **The worker always shows something.** It calls `showNotification` for every push, inside
  `event.waitUntil`, on every path:
  - a verified notice;
  - an unverified, tampered or unopenable notice, which shows the generic text;
  - a notice whose sender B has muted on display, which still shows the generic text. A muted
    *wake* is stopped on the server (W7), so it never arrives.

  This holds today (`push-sw.js`) and stage 4 keeps it. Chrome otherwise shows its own "updated
  in the background" text, and Safari revokes the subscription.
- **Desktop with the browser closed.** When B's agent is online, `LiveSessionWake` (stage 3)
  delivers the notice over C2S. The agent raises it through `kernel/notices` as a `NativeNotice`,
  and Citadel Agent.app shows it. The same signed notice and the same display rules apply.
  - Both sinks run, and the agent drops a notice whose id it has already shown.
  - Without an agent, desktop Chrome and Edge still receive Web Push while the browser process
    runs in the background. Safari on macOS receives it while Safari runs.
- **In-CI proof** (stage 4, extending `check:pwa-push`):
  - Close every page.
  - Deliver a push to the worker through a browser-level CDP session attached to the worker's
    target.
  - Assert that the notification exists (`registration.getNotifications()` from a page opened
    afterwards) and that no client existed at delivery.
  - Negative control: a worker that returns without showing anything fails the check.

### Real-device checklist (for the owner)

Before each test, B signs in once on the device, turns notifications on in the app, and confirms
in Settings → Notifications that "When closed" reads "subscribed" or "agent".

1. **Android, Chrome, not installed.**
   - Open the workspace, turn notifications on, swipe Chrome away from Recents, and lock the
     screen for at least 5 minutes so Doze starts.
   - A sends. The notification should appear within seconds.
   - Tap it: Chrome opens on the conversation, through sign-in if needed.
2. **Android, installed app.** The same test with the app swiped away.
3. **iPhone, Home Screen app** (iOS 16.4 or later).
   - Add to Home Screen, open it from the icon, turn notifications on, swipe it away, and lock
     the phone.
   - A sends. The notification appears.
   - Tap it: the app opens on the destination.
   - A Safari tab never receives pushes on iPhone. The app says so.
4. **macOS, browser quit, agent running.** Quit Chrome or Safari (Cmd-Q). Citadel Agent.app is in
   the menu bar. A sends. A native notification appears, and clicking it opens the browser on the
   destination.
5. **Windows, browser quit, agent running.** The same test, with the agent's toast.

If it does not arrive:

- **Android battery optimisation.**
  - Settings → Apps → Chrome (or the installed app) → Battery → "Unrestricted".
  - On Samsung, also remove it from "Sleeping apps" and "Deep sleeping apps".
  - On Xiaomi, Huawei or OnePlus, turn on "Autostart" and remove the app from battery saver.
  - Check that notifications for the site are allowed in Chrome → Settings → Notifications.
  - Chrome revokes notification permission from low-engagement sites. Installing the app exempts
    it.
- **iPhone.** Settings → Notifications → (app) → Allow. Focus modes can hold notifications back.
  Low Power Mode can delay them.
- **Desktop.** Check that the OS allows notifications from the agent and the browser
  (macOS: System Settings → Notifications; Windows: Settings → System → Notifications). On
  Windows, Chrome's "Continue running background apps" setting must be on for pushes without the
  agent.
- **Everywhere.** The workspace's diagnostics count push targets. A device missing from that count
  never subscribed.
