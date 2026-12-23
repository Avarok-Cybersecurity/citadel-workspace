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
  - The server signs every notice **in v1**: with ML-DSA-44, which fits in the push (the finding
    below; owner, 2026-12-22).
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

**Decided (owner, 2026-12-22): ML-DSA-44 in the push, no fetch.**

- The notice is binary (`PushMessageData.arrayBuffer()`): the ML-KEM seal, the notice and an
  ML-DSA-44 signature (FIPS 204, security category 2). That leaves about **230 bytes** for the
  sealed title and preview; the designer says so and truncates cleanly.
- Notice v2 carries a **signature-version byte**, so a later algorithm needs no format change.
- The key is a dedicated server **ML-DSA-44 wake key**, delivered by `GetPushKey` over the PQ
  session (below). It is not published in `/.well-known/citadel` (owner, 2026-12-22).
- Not chosen: (a) fetching the ML-DSA-65 signature by notice id (a request per push), and (c) a
  per-device symmetric key (loses forward secrecy for captured pushes).

**FN-DSA (FIPS 206, Falcon) was evaluated and deferred:**

- FIPS 206 is not published, not even as a draft (NIST's FIPS list ends at 205, 2026-12-22).
- `fn-dsa` 0.4.0 (pornin/rust-fn-dsa) says it is a "best guess" at the forthcoming draft, keeps no
  backward compatibility, and reaches 1.0 only after the final standard; no audit is mentioned.
  Signing is constant-time "best effort": strict-IEEE hardware floating point on x86-64 and
  aarch64, integer emulation elsewhere (wasm32 included).
- Measured: FN-DSA-1024 has a 1793-byte key and a 1280-byte signature (category 5); verify and
  sign build for wasm32-unknown-unknown. It would fit, with ~1.3 KB of text room.
- Revisit when FIPS 206 is final and `fn-dsa` reaches 1.0: the version byte makes FN-DSA-1024 a
  new signature version, not a new format.

## The signature (applies to every option)

- **What is signed:** the canonical bytes of the notice:
  - version, kind, server host, account, recipient device id, sender (username and display
    name), link token, issued_at, expires_at;
  - the SHA-256 of the sealed sender text.

  Naming the device and the expiry stops a notice being replayed to another device or after it
  expires. The context string is `citadel-wake-notice-v2`.
- **Key:** a dedicated server ML-DSA-44 wake key, derived from the server's identity seed
  (`kernel/wake_notices/signer`). Not in `/.well-known/citadel`: that document refuses unknown
  fields, so the key would need a new document version, and `GetPushKey` already delivers it
  over the PQ session (owner, 2026-12-22).
- **How the worker learns the key:** `GetPushKey` returns it. That answer travels over the PQ
  Citadel session at subscription, and the page stores it in IndexedDB for that server, where
  the worker reads it. The worker never fetches a key over plain TLS.
- **Verifier:** an ML-DSA-44 verify step added to the `citadel-wake-seal` wasm, so there is one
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
   - **Built:**
     - `kernel/wake_links` (`config`, `rules`, `mint`). `LinkRecord.kind` is `Shared` or
       `Wake`; a wake link is listed only in its expiry bucket.
     - `[wake] link_ttl_seconds` in `kernel.toml` and in tenant provisioning, above 0 and at
       most 30 days.
     - The page keeps `{token, server, account}` with `keepWakeLink`
       (`share/pending-redirect.ts`). It resolves the link only through that account's
       session; another account's session leaves it waiting.
     - Every refusal says "This notification has expired".
     - Stage 4 calls `keepWakeLink` once the worker has opened a v2 notice.
3. **Stage 3: server sender, rules, signing** (after stage 2).
   - `wake_notices::rules`, pure, with required `[wake]` config.
   - `SendWakeNotice`, `GetWakeKeys`, and `WakeNoticeSender` (`DurableObjectWake`,
     `LiveSessionWake` and a test double).
   - Server-side wake permission: workspace by default, plus per-sender mute and allow.
   - Notice v2 encoding (binary, with a signature-version byte) and ML-DSA-44 signing.
   - `TenantPush.notice()`, with urgency per kind.
   - The mailbox adopts v2.
   - Tests: T1 and T7, plus signature tests with negative controls: a flipped byte, another
     device's notice, an expired notice, the wrong key.
   - **Built (3a, the kernel):**
     - `kernel/wake_notices`: `config` (`[wake]`: `link_ttl_seconds`, `per_pair_burst`,
       `per_pair_refill_seconds`, `per_sender_per_hour`, all required), `rules` (pure), `prefs`
       (the W7 default: anyone in the workspace, nobody muted), `notice` (v2), `signer` (the
       ML-DSA-44 wake key, derived from the server's identity seed with its own label) and
       `sender` (the `WakeNoticeSender` host capability; none means no notice is sent).
     - `Permission::SendWakeNotice`, given to every role but Guest; role table format 4.
     - `WakeNotices { Send, GetPrefs, SetPrefs }`. A refused send counts nothing; a muted
       recipient, one who cannot be woken and one with no device all get the same
       `NotDelivered` and are counted, so a sender cannot tell them apart.
     - `GetPushKey` returns `wake_verifying_key`; a server with no identity gives no key.
   - **Built (3b, Web Push):** server-wasm `wake.rs` (`DurableObjectWake`) relays to the
     tenant object's `devices` and `notice` (`control/push/wake-delivery.mjs`). Each notice is
     sealed as bytes, not base64url text; urgency is `normal` for Basic and `high` for Persistent
     and Call; it carries no topic, so it neither replaces nor is replaced by another push; the
     per-device minimum interval holds; a gone subscription is unregistered. The push plaintext
     limit is RFC 8291's 3993 bytes (it was the record size less 17, which ignored the header).
   - **Built (3c, part 1: the mailbox on v2):**
     - Notice v2 has a fourth kind, `MailboxCatchUp { up_to }`, under the same header,
       signature, device binding and expiry as a member's wake. The codec is one crate,
       `citadel-wake-notice`, which the server signs with and the wake seal verifies with.
     - The kernel signs a catch-up at every deposit for an offline device, for that device
       alone, expiring with the deposit (`kernel::mailbox::catch_up`). The tenant stores the
       signed bytes with the pending push, coalesces them with the cursor, and sends them as
       they are. The bare-cursor notice (`notice.mjs`) and the text payload are gone, and
       pending rows from before are dropped: no unsigned path is left.
     - The page hands the service worker each server's wake key for the device it registered
       (`wake-anchor.ts`, `public/wake-seal/wake-anchors.js`). The worker passes the page a
       notice only once one of those keys signed it for that device and it has not expired.
       Anything else still shows the generic notification, with no notice.
   - **Built (3c, part 2: `LiveSessionWake`):**
     - Besides the push, the kernel tells every live session signed in as the recipient
       (the mailbox's session queues) a `WakeArrived` frame (citadel-multipath `server::wake`,
       tag 0xC7): the sender's account and name, the kind, the wake link's token and its expiry.
       It is not signed: the C2S channel already authenticates the server. It carries no content.
     - Only a send made through a connection is told live, since the frame names the sender's
       account. A recipient with no push device but a live session is now `Sent`; a muted
       recipient, or one with neither, is still `NotDelivered`.
     - That `Sent` reveals nothing new, so it stays (checked 2026-12-22, at the coordinator's
       request):
       - Whether an account is signed in is already public to every account on the server.
         The Citadel server answers any session's peer list (`GetRegisteredPeers`, the agent's
         `ListAllPeers`) with every local account and its online status
         (`peer_cmd_packet.rs`, `check_online_status`). A member's Online Status choice only
         asks other members' clients to hide it (`profile_update.rs`,
         `SHOWS_ONLINE_STATUS_KEY`).
       - That the recipient does not mute the sender was already told by `Sent` for any
         recipient with a push device. `NotDelivered` still covers muted, Nobody, no device
         and not signed in alike.
     - The agent keeps the frame from its windows and raises a native notice
       (`kernel/notices/wake.rs`). Where the account shows previews, the text is the newest unread
       message it holds from the sender (sender text: D). A Call wake rings through a mute, and an
       open window of the account shows it instead.
     - A click opens `?account=&server=&open=wake:<token>`. The page keeps the token as that
       account's wake link (`onboarding/keep-link-target.ts`, `keepWakeLink`), which resolves only
       through that account's session. A link with no server keeps nothing, and the account
       still opens.
     - An agent from before this release passes the frame to its windows, which ignore it.
   - **Sender text: D only (owner, 2026-12-22).**
     - A push carries no preview text at all, on every device: the sender and the kind only.
       The notice's `has_text` byte stays 0; the field is kept so B needs no new format.
     - On a desktop running the Citadel agent, the agent shows the real message text it already
       holds (3c). The server never sees it.
     - The designer (stage 5) offers only sender and type as preview options on phones and
       browsers, with a note that message text appears only on desktops running the Citadel
       agent.
     - B (the sender seals the text with the notice, per device) and A (a second ML-KEM
       ciphertext, once FIPS 206 is final) stay recorded as future options in
       `wake-notifications-sender-text.md`.
4. **Stage 4: service-worker verification and display rules.**
   - The worker opens, verifies, then evaluates the recipient's display rules. The pure core is
     shared by the worker and the designer's preview, so the preview cannot disagree with what
     is shown.
   - Fall back to the generic text on any failure.
   - Persistent kinds use `requireInteraction`, high urgency and `setAppBadge`.
   - Clicking goes through the pending-destination store.
   - Tests: T6 and T9, with an unsigned or tampered notice proven to show only the generic text.
   - **Built (stage 4):**
     - One display core, `public/wake-seal/wake-display.js`: the worker shows with it and the
       designer (stage 5) previews with it.
       - A rule set is kept per server and account on this browser (IndexedDB
         `citadel-wake-display`) and never sent.
       - Per kind, it says whether details show and which: the sender's name, the kind, and the
         account line. Per sender it says mute, allow, or its own choice of what shows.
       - With no rules kept, the owner's choice applies (sender text D): the sender and the
         kind. No push carries message text, so no rule can show any.
       - These show only the generic text: a catch-up, anything unverified, a sender muted
         here, details turned off, and rules that are not well formed.
     - The worker shows what `render` returns.
       - Catch-ups keep the one shared tag; a member's wakes get one tag per sender.
       - Persistent and Call stay until dismissed (`requireInteraction`) and set the app badge,
         which a click clears.
     - Clicking a member's wake opens `/?account=&server=&open=wake:<token>`, from the
       verified notice's server and account. That is the account link the agent's notices use
       (3c part 2), so the page keeps the link for that account and resolves it through that
       account's session. An open app window is navigated there; otherwise one is opened.
     - check:pwa-push (T9): a member's signed wake shows its sender and kind under its
       sender's tag and carries its link, and the link opened is kept for its account
       (Chromium and WebKit). The check now pushes real signed notices as bytes: CDP
       delivers text only, so a sealed push is dispatched as the `PushEvent` a delivery
       becomes.
   - **Built (stage 5, the designer):** Settings → Notifications → "What a notification shows"
     (`components/settings/WakeDisplaySection.tsx`).
     - Per kind: details on or off, and which of the sender, the kind and the account line
       show. Per person: show nothing about them, always show details, or their own choice
       of what shows; at most `MAX_SENDERS`, as the worker reads.
     - The preview renders with the worker's own core, loaded from its served file
       (`lib/push/wake-display.ts`), and with what is kept now. So it shows the generic text
       while kept rules are unreadable, and says so.
     - It says what the web cannot do. On phones and in browsers a notification never
       carries message text, which shows only on desktops running the agent (sender text
       D). The rules stay on the browser they were set on.
     - Rules are kept under the server's canonical name (`Workspace.accepted_domains[0]`,
       now carried into the page's workspace state) and the account's id, which is what a
       notice names. A server with no identity signs no wakes, and the section says there
       is nothing to choose.
     - Tests: unit tests on the real core and its real store over an in-memory IndexedDB.
       The polish harness runs Chromium and WebKit at 390px and 1280px, light and dark,
       with axe, over the browser's real IndexedDB.
5. **Stage 5: the notification designer.**
   - Settings → Notifications.
   - Rule rows per type, with per-sender overrides (show the header, the sender name, the
     type), plus mute or allow per sender. On phones and browsers the preview options are sender
     and type only, with the note that message text appears only on desktops running the
     Citadel agent (sender text: D only).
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
