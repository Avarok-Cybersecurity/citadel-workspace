# PR notes (draft) — feat/loopback-wt

## Browser prompts
- Safari 27.2 (real, by hand, owner-confirmed 2026-12-12): NO prompt for WebTransport to 127.0.0.1.
- Chrome 158: Local Network Access prompt once per origin (same permission today's loopback socket needs).
  What the UI says about it is Chrome-only; Safari and Firefox read `unknown` and never see it.
- Firefox 148: no prompt.

## CSP
- WebTransport is governed by `connect-src` in all three engines (measured: Chromium 147, WebKit 26.4,
  Firefox 148 each fire a `connect-src` securitypolicyviolation and refuse the session when
  `https://127.0.0.1:<port>` is absent; each connects when present).

## Harness note
- Playwright's Firefox holds every request while a page route is active, the WebTransport CONNECT
  included; the harness removes its route once the page has loaded. Not a product issue: from a real
  https page Firefox connects (measured).

## Security
- Outer TLS on the WebTransport listener is self-signed ECDSA P-256. It is transport-only and loopback-only,
  pinned by SHA-256 through serverCertificateHashes. Every Citadel payload inside it is protected
  end to end by Citadel's ML-KEM/ML-DSA, as before. This is the SECOND documented exception to
  "PQ only", beside the Web Push wrapper. Browsers offer no PQ option for serverCertificateHashes;
  it accepts only ECDSA P-256 with validity under 14 days.
- No CA and no embedded shared key. The key is minted on the device and lives in memory and in
  <data>/loopback-wt (directory 0700, files 0600, written atomically).
- The LAN is never exposed: the listener takes a port and binds 127.0.0.1 itself. The real-binary
  test asserts via lsof that the UDP socket is 127.0.0.1:<port> and never *:<port>.
- Admission happens on the CONNECT, before any kernel connection exists:
  - path /citadel-agent/v1;
  - authority exactly 127.0.0.1:<port>;
  - Origin present, not "null", and on the exact allowlist (even under Any).
  A refused session never reaches the kernel.
- Each handshake phase is bounded (10 s); a session that never opens its control stream is closed.
- The #wt= fragment is never sent: browsers keep fragments out of requests. The page strips it with
  replaceState before any other module runs. Measured: the logging server and Playwright's request
  log over three engines show no request containing "wt=" or the hash.

## Certificate rotation (coordinator decision, 2026-12-12)
- The agent always holds two certificates, the one it serves and its successor, and announces
  both hashes to every live page. Every page stores both.
- The successor is minted at once: with the first certificate, and again at every switch. It is
  dated to START at its switch (validity from switch - 1 h to switch + 14 d - 2 h), so it serves a
  full ten days like its predecessor. The switch happens every 10 days.
- Offline tolerance: a page that last connected at any moment still holds the served hash for at
  least 10 days, and up to 20, without connecting in between. Tested with a 60-day hour-by-hour
  walk over the real certificates ("a page nine days stale holds a hash the agent serves"), with
  two negative controls (successor dated "now" instead of at the switch; a schedule that
  under-dates the successor); both red.
- Correction to an earlier draft of these notes: "minting at each switch gives about 10 days" is
  true ONLY with the successor future-dated. Dated "now", a successor minted at a switch has 4 days
  of validity left when it is served, and a page offline past ~4 days would need the menu bar.
- A clock moved back more than an hour before the served certificate's start makes it unusable,
  and the agent mints a fresh pair (pages then need the menu bar, the recovery state below).

## Native path for the menu-bar app (coordinator decision, 2026-12-12)
- On TCP 127.0.0.1:<port>, a connection that does not open with a TLS ClientHello is the native
  path: plain ws, refused (403) to ANY request carrying an Origin header, even a listed one.
  Browsers always send Origin on a WebSocket, so no page reaches the agent this way; pages use
  WebTransport. A request with browser markers (Sec-Fetch-*, a Mozilla/ user agent) and no Origin
  is refused too. The Host check stays: 127.0.0.1/localhost/[::1]:<port> only (DNS rebinding).
- The menu-bar app's AgentClient and NoticeClient dial ws://127.0.0.1:<port> (one URL builder,
  AgentClient.nativeURL). Info.plist gains NSAllowsLocalNetworking for ATS. Captured on the wire:
  URLSession's WebSocket upgrade carries Host 127.0.0.1:<port>, a CFNetwork user agent, and no
  Origin or Sec-Fetch headers, so the native path admits it.
- Windows tray and Linux launcher have no agent client of their own; nothing to move.
- Linux: the launcher gains --open-workspaces, offered by the desktop entry as the action "Open
  Citadel Workspaces" (packaging/linux/citadel-agent.desktop.in, Version 1.5 for Actions). It
  opens the site with the agent's link as #wt= and nothing else; a link not in the exact
  <port>.<hash> form, or a multi-line file, opens the site without one.
  scripts/test-linux-open-workspaces.sh (14 assertions, in validate.yml; runs the rendered
  launcher with xdg-open stubbed on PATH, also checked under dash) with a negative control (the
  validation removed: 12 failures). The release smoke's Exec check now reads only the
  [Desktop Entry] group, since the action adds a second Exec line.
- Scope: like origin_policy.rs has always said, a local process is outside what an Origin check
  can police (it can send any header). The native path admits exactly what the bridge already
  admitted from native clients; it adds no capability for pages.

## Transitional bridge (removal plan)
- The bridge is citadel-workspace-internal-service/src/legacy_wss_bridge.rs plus the connector's
  io_interface/legacy_wss_bridge.rs. It shares TCP <port> with the native path, told apart by the
  first byte (0x16, a TLS handshake record), for UIs and agents up to 0.15.22
  (wss://local.avarok.net). Pages never reach the plain side (tested, with a control).
- Nothing native depends on it any more. Remove it when the last supported agent speaks
  WebTransport and the hosted UI no longer publishes LOOPBACK_BRIDGE_ORIGIN. Removal means:
  - pass None for the bridge in browser_transports.rs (the native path stays); delete both bridge
    modules, Arrival::Bridge and its Host arm, the Tls arm of AgentTransport;
  - delete the UI's bridge candidate and the citadel-loopback-bridge meta, and the CSP's wss entry;
  - delete renew-agent-tls.yml with the agent-certificate action/scripts, and tls/.

## Stale-hash recovery and the connection-modal redesign
- The recovery is one entry of the connection dialog's state table, `menu-bar-recovery` in
  lib/connection-states/connection-states.ts (feat/connection-modal-wt-state): title "Open Citadel
  from the menu bar", one sentence, "Try again" as the primary action, and "Use this browser
  instead" only behind "Other options", with what it does. It applies when installedAgentRecovery
  reads `needed`, after "permission denied" in priority.
- The notice that used to render it, the separate problem-state module and the rule that hid
  the top strip were removed: the dialog shows the state, and the agent strip itself became the
  pill under the header. The retry dialog stays closed only while Chrome has
  still to ask about local-network access.
- Chrome's local-network permission is said in one place each way (the floating explainer is
  gone), and while the in-page agent works neither blocks the page: `prompt` is the pill "Choose
  Allow when Chrome asks", whose press dials the installed agent and so raises the prompt, and
  whose × puts it away until the next page load; `denied` is the quiet pill "Citadel Agent blocked
  by Chrome", whose press opens the dialog's permission-denied state. That dialog opens by itself
  only when no agent works at all (the retry dialog, where the state ranks first).

## Deployment configs (coordinator decision 3)
- Every validator that refuses LOOPBACK_AGENT_ORIGIN names the line to set, with the operator's own
  port when the old value was ws(s)://127.0.0.1|localhost:<port>: deploy.sh, deploy-ui.sh,
  provision-tenant.sh (shared scripts/lib/loopback-origin.sh), the UI image's start-up check, and
  the tenant worker. INSTALL.md / PRODUCTION_DEPLOYMENT.md / .env.example / wrangler.toml /
  nginx template updated. scripts/test-loopback-origin-message.sh (8 assertions, in validate.yml)
  with two negative controls.

## Optimisation, not done (coordinator decision 5)
- Each connect opens two WebTransport sessions: a probe, then the client's own. Kept for now;
  handing the probe's session to the client would save one QUIC handshake per connect.

## Evidence (all on a throwaway port with a scratch data dir; owner's :12345 untouched)
- Connector: 142 lib tests (+8 others), clippy -D warnings clean. Agent: 107 unit tests plus every
  integration test, including the real-binary test (two hashes announced, next.pem 0600, native
  path 101 without an Origin and 403 with one), clippy clean. Swift tests and full-app typecheck
  pass. UI vitest: 1870 files / 11256 tests, all passing. Tenant-worker vitest: 506 passed.
- Negative controls, each red and then restored byte-for-byte:
  - Rust 17: admission path, authority, missing Origin, null Origin, allowlist, listener wiring,
    frame bound, switch timing, key 0600, dir 0700, idle-session close, CALLER const; successor
    dated now; under-dated successor; native arm admitting an Origin; plain TCP routed to the
    dev-proxy arrival; TLS on the shared port not reaching the bridge;
  - real-binary persistence: 1;
  - UI: fragment strip, stored-before-link order, stale-store recovery, retry dialog over the notice,
    strip yielding to the recovery state (unit and in a real browser: strip=true), takeover collapsed;
  - deploy messages: hardcoded port in the helper; the worker's old-origin sentence removed.
- Real browsers (Chromium 147, WebKit 26.4, Firefox 148):
  - transport harness 33/33: the pair announced from the start, connect, frames both ways, both
    hashes stored, the switch serving the announced successor with the next announced at once and
    pushed live, overlap, the store following, stale refused, a page closed through the switch
    connecting with the pair it stored before, CSP enforcement;
  - app harness 36/36 against the shipped binary: link connect, fragment strip and no leak, link
    unable to displace a stored pair, stale store leading to the one recovery state on top with no
    retry dialog and no top strip, fresh link recovering.
- Safari console snippet (safari-snippet.js) verified in WebKit 26.4; the owner runs it in Safari.

## Decisions taken (coordinator, 2026-12-12)
1. Rotation: current plus next, successor minted at each switch (above).
2. Menu-bar native path: plain ws refusing any Origin (above).
3. Every in-tree config updated; validators name the fix (above).
4. /agent#about and the web+citadel shim carry no #wt= link: accepted; the stored hashes cover them
   after the first connect.
5. Two sessions per connect: kept; noted as an optimisation.
6. Banner overlap: recovery is a modal state; the strip gives way to it.

## Still open
- Changing LOOPBACK_AGENT_ORIGIN from ws:// to https:// breaks a host env that still says ws://;
  the validators refuse it loudly, naming the line. Hosts must update before deploying this.
