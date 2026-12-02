# Part 7: fixing the RP ID exposure at its root, and the risks that remain

## 7.1 Layer 3: move the security-key RP ID off every tenant's suffix

**Required, not defence in depth**, for three reasons that compound:

1. The factor is a bare PRF secret with no server-side origin check (part 4.1). The browser's RP ID
   scope is its *only* origin control, so it should not also have to rely on every response header
   on every tenant host being right forever.
2. The RP ID is shared by every tenant: one slip on one tenant's host exposes members of *every*
   workspace, not just that tenant's.
3. Layer 1's WebAuthn refusal is proven in Chromium and Gecko but **not in WebKit**, where the
   Permissions-Policy second guard is also unsupported (4.4.1). Safari users would otherwise rest on
   an unverified code path.

D13 (part 9) removes customer script entirely, so layer 3 now guards against a bug in Avarok's own
runtime or in an engine's sandbox, not against customer code. It stays required (D3).

### The target: an RP ID that no tenant host is a suffix of

A tenant host `x.work.avarok.net` may claim the RP IDs `x.work.avarok.net`, `work.avarok.net` and
`avarok.net` (MDN, part 1.3). Any RP ID outside that set is safe from tenants. The member UI is on
`work.avarok.net`, which cannot claim such an ID natively either, so it needs **WebAuthn Related
Origin Requests**: the client fetches `https://<rp id>/.well-known/webauthn`, whose `origins` list
names the origins allowed to use the RP ID; clients "MUST support at least five registrable origin
labels" (https://w3c.github.io/webauthn/ §5.11; https://web.dev/articles/webauthn-related-origin-requests).
An opaque origin can never be listed, and tenant hosts are simply not listed.

| Option | RP ID | How the UI uses it | Tenant reach | Verdict |
|---|---|---|---|---|
| **R1** | `id.avarok.net` | Related Origin Requests listing `https://work.avarok.net`; fallback R1-popup where unsupported | none: not a suffix of `*.work.avarok.net`, not listed | **recommended** |
| R2 | `auth.work.avarok.net` (`auth` is already a reserved slug, `control/slug.mjs:12`) | the same | none: a sibling, not a suffix | works, but sits under the tenant wildcard route and certificate; one routing mistake makes it a tenant |
| R3 | move the UI to a new host (e.g. `app.avarok.net`) and use it as RP ID | native, no ROR | none | changes the product's address, installed PWAs and every link; not worth it |
| R4 | keep the RP; make the factor a verified signed assertion with the origin pinned | n/a | the PRF output still leaks to any page in scope; pinning fixes forgery, not leakage | protocol redesign; does not solve the problem |

**R1 in detail**

- `id.avarok.net` serves only `/.well-known/webauthn` (`{"origins": ["https://work.avarok.net"]}`)
  and the fallback page below, from Avarok's control Worker on a new route; nothing user-authored
  ever runs there. Self-hosted servers keep their own `security_key_rp_id` (kernel
  `sign_in/config.rs:9`, `:48`); the change is the hosted product's configuration.
- **Sign-in on `work.avarok.net`** is described step by step in 7.1.1: no redirect where the
  browser supports Related Origin Requests, a popup where it does not.
- **The native agent** runs ceremonies with origin `https://<rp_id>` itself
  (https://github.com/Avarok-Cybersecurity/Citadel-Protocol/blob/191a683c/citadel_proto/src/proto/pq_sign_in/security_key/native.rs#L341-L343),
  so it follows the server's new RP ID with no change.

### 7.1.1 Signing in on `work.avarok.net` with a security key: is there a redirect?

**No redirect in browsers with Related Origin Requests; a popup, never a redirect, elsewhere.**
The owner decided the RP ID (D3, 2026-11-30): `id.avarok.net`.

1. **With ROR (the normal path).** The page on `https://work.avarok.net` calls
   `navigator.credentials.get({ publicKey: { rpId: "id.avarok.net", ... } })` in place. The
   browser sees that `work.avarok.net` is not within `id.avarok.net`, fetches
   `https://id.avarok.net/.well-known/webauthn`, finds the page's exact origin in `origins`, and
   runs the ceremony; the member touches the key and stays on the page. No navigation, no second
   tab, and the PRF output comes back to the page exactly as it does today
   (https://w3c.github.io/webauthn/ §5.11; https://web.dev/articles/webauthn-related-origin-requests).
2. **Without ROR (fallback).** The UI detects the refusal (a `SecurityError` naming the RP ID, or
   `PublicKeyCredential.getClientCapabilities()` reporting no `relatedOrigins` where that call
   exists) and opens a popup on `https://id.avarok.net/ceremony`, where the RP ID is native. The
   popup runs the ceremony and returns the result by `postMessage`, with an **exact origin check
   on both sides**:
   - the popup sends with `window.opener.postMessage(result, "https://work.avarok.net")`, so the
     browser drops the message unless the opener is exactly that origin, and it first checks that
     the request it received came from `event.origin === "https://work.avarok.net"`;
   - the UI accepts a reply only if `event.origin === "https://id.avarok.net"` and
     `event.source` is the window it opened, and matches a one-time nonce it put in the request.
   The member's main page never navigates; the popup closes itself after replying. A tenant page
   that opens the popup receives nothing, because the reply is addressed to the UI's origin only.
   The ceremony page sends `frame-ancestors 'none'` and is script-pinned (SRI, no third-party
   scripts). The UI must not send a COOP header that severs its opener; it sends none today
   (`control/ui.mjs:64-73`).
3. **The ROR origin list.** `https://id.avarok.net/.well-known/webauthn` is exactly
   `{"origins": ["https://work.avarok.net"]}`: one exact origin, **never a tenant host**, never a
   wildcard (the format has none), never `null`. Adding any `*.work.avarok.net` host would hand
   that host's pages the RP ID and undo layer 3; gate G-RP-SCOPE fails if one is listed.

**Browser support for ROR** (sources fetched 2026-11-30):

| Engine | Support | Source |
|---|---|---|
| Chrome and Edge, desktop and Android | 128+ | https://passkeys.dev/device-support/ |
| Safari | 18+ (macOS 15+, iOS and iPadOS 18+) | https://webkit.org/blog/15865/webkit-features-in-safari-18-0/ ("adds support for using passkeys across related origins"); passkeys.dev |
| Firefox | **unsettled**: passkeys.dev lists 152+; web.dev says "As of January 2026, Firefox is still considering the feature"; Firefox 152's release notes (https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/152) do not mention it | treated as unsupported; Firefox uses the popup |

The popup path is therefore not an edge case: it is how Firefox members sign in until G-ROR
proves otherwise in a real Firefox, at which point the detection in step 2 picks ROR on its own.

### Migration (E5) and what it costs

A credential is bound to its RP ID, so **every enrolled security key must be re-enrolled**
(`wrangler.toml:86-89`: "Permanent: a key enrolled under one ID never signs in under another").

1. **Protocol** (Citadel-Protocol, committed first in the bottom-up order): the challenge names one
   `rp_id` per server (`ChallengeCeremony.rp_id`, login.rs lines 66-72 at 191a683c); it becomes per
   factor, so one account can hold an old-RP and a new-RP key during the window.
2. **Kernel and server-wasm**: `security_key_rp_id` gains a `legacy_security_key_rp_id` (explicit,
   no default) accepted for sign-in only, never for enrolment; `PQ_SECURITY_KEY_RP_ID` in
   `wrangler.toml:90` becomes `id.avarok.net`.
3. **UI**: after a sign-in with an old-RP key, a one-time "Move your security key" step: a step-up
   (the SDK's `SecurityKeyPurpose::StepUp`), then an enrolment under the new RP (two touches), then
   removal of the old factor. Accounts are never left without a factor mid-flow.
4. **Sunset**: on a fixed date (D3), the server stops naming the legacy RP. Members who never
   returned sign in with their other factors or recovery, then enrol again.
5. **Cost**: one Citadel-Protocol change, a kernel and server-wasm config change, a UI flow, one
   extra minute and two or three touches per member with a key, and a support load at sunset.
   Until sunset, old-RP keys are reachable from a tenant-host page only if Avarok's runtime calls
   WebAuthn, which G-RUNTIME forbids (9.10). So under D13, E6 follows E5's release, not its sunset (owner decision D14, 2026-12-02).

## 7.2 Alternatives considered for the key exposure

- **Server-side origin pinning** (the brief's step 0): not possible today; the server never sees
  `clientDataJSON` (4.1). R4 above is the redesign that would make it possible, and it would still
  not stop PRF leakage.
- **Permissions-Policy alone**: Chromium only (4.4.1).
- **Sandbox alone**: proven in two engines of three.
- **A Public Suffix List entry for `work.avarok.net`**: would make each tenant its own site, but a
  public suffix cannot be an RP ID or hold cookies, and the UI lives on it (7.4).

## 7.3 Threats, and which are prevented by construction (D13)

D13 (part 9) makes customer artefacts SDK output only. **Construction** means no customer
artefact can express the attack: the pipeline refuses it and the dispatcher will not serve it,
whatever the second layer does. **Mitigated** means the attack can still be expressed, and review,
takedown or the second layer (sandbox CSP, Permissions-Policy, header allowlist, reserved paths,
egress Worker) reduces it. None of the mitigated rows is zero.

| Threat | What it looks like | First layer (D13) | Second layer | Status | Left over |
|---|---|---|---|---|---|
| **Key phishing from a tenant page** | page script calls WebAuthn for the members' RP and takes a PRF output | no customer script; wasm has no credentials import (9.3); the runtime never calls it (G-RUNTIME) | opaque origin; Permissions-Policy where honoured; RP ID `id.avarok.net` lists no tenant host (7.1) | **construction** | a bug in Avarok's runtime, still behind the sandbox and the RP move |
| **Password field on a look-alike page** | `stealth.work.avarok.net/login` copies Citadel's sign-in | no password-type input or credential autocomplete exists (9.5) | look-alike review (G-LOOKALIKE), banner, takedown | **construction** for a password field | see next row |
| **Password asked in a plain text field** | a `text` input labelled "Citadel password" | the banner names the workspace on every page (9.7); visitors sign in only on `id.avarok.net` (9.6) | review flags password and sign-in copy; abuse report and kill switch | **mitigated** | passwords stay phishable by social engineering; security keys are the real answer |
| **Shared reputation** | one tenant's page gets `*.work.avarok.net` or `work.avarok.net` onto a blocklist | content is SDK-rendered and reviewable, which narrows what can be abused | review, takedown, blocklist monitoring, `security.txt` abuse contact | **mitigated** | a listing at the wrong granularity is an outage for every tenant (7.4) |
| **Clickjacking** | a customer page frames the UI, or another site frames a customer page | no frame element in the view tree; `frame-ancestors 'none'` is fixed by the runtime policy, not a manifest option (9.4) | the UI sends `frame-ancestors 'none'` and `X-Frame-Options: DENY` (`control/ui.mjs:57`, `:67`) | **construction** | none known |
| **Calls to Avarok with credentials** | `fetch("https://work.avarok.net/api/…", {credentials: "include"})` | wasm can call only its own release's routes, by route name (9.3); `connect-src` is the tenant host | no ambient credentials exist (4.5); JSON routes refuse an Origin not allowlisted | **construction** | none known |
| **Driving a workspace socket** | a page opens `wss://stealth.work.avarok.net` with phished credentials | no `WebSocket` import; `connect-src` excludes `wss:` | browser upgrades refused unless Origin is the UI's (E0, #338) | **construction** | a native script with the password, as for any attacker |
| **Popups that escape the sandbox** | a page opens an unsandboxed window | only the runtime opens a popup, and only to `id.avarok.net/sign-in` (9.6) | a `blob:`/`about:blank` popup inherits the opaque origin; tenant-host URLs are re-sandboxed (4.4.1) | **construction** | none known |
| **Covering or removing the banner** | an overlay hides "belongs to <workspace>" | no CSS, no DOM access, no overlapping layout (9.2, 9.7) | G-BANNER in three engines | **construction** | none known |
| **Serving unsigned or non-SDK content** | an uploaded HTML/JS/SVG file, or bytes changed after signing | pipeline validation and RA countersignature; the dispatcher serves only hashed, countersigned files (9.8) | header allowlist; attachment disposition for unknown types (4.3) | **construction** | none known |
| **Tenant-to-tenant** | one tenant's page reads another's visitor data | no storage import; visit data is keyed per deployment server-side | opaque origins hold no storage; host-only visitor cookie; WfP untrusted mode (3.4) | **construction** | none known |
| **Visitor-side abuse** | mining or heavy work in visitors' browsers | fuel-instrumented wasm with a per-event budget (9.3) | acceptable-use terms, takedown | **mitigated** | bounded CPU, not none |
| **Bug in Avarok's runtime, dispatcher or firewall** | a code path renders an unlisted element or forgets a header | allowlist design; G-RUNTIME, G-PIPELINE, G-SERVE-SIGNED, G-ADDED with negative controls | opaque-origin sandbox; production probe G-PROBE fails the deploy | **mitigated** | the window between a bad deploy and the probe; layer 3 bounds the damage to non-key data |
| **A browser bug in sandbox enforcement** | an engine fails to make the document opaque | nothing customer-authored can call the APIs anyway | RP ID scoping; Permissions-Policy where honoured | **construction** (for customer code) | an engine bug that also breaks RP scoping would hit every site |

## 7.4 What "everything in one place" costs, honestly

- **No Public Suffix List entry is possible** for `work.avarok.net` while the UI lives there and keys
  are scoped under it: a public suffix cannot hold cookies or be an RP ID, and it would make the
  UI's own host a suffix. So tenants stay same-site with each other and with the UI forever, and
  every defence above must work without site boundaries.
- **The public face cannot use origin storage, cookies or service workers**, so no offline PWA,
  no cookie-based analytics and no third-party widgets that need either (4.4.2).
- **No customer JavaScript at all** (D13): no analytics snippets, chat widgets or embedded
  third-party scripts. Pages are as expressive as the SDK's view tree and page wasm allow (part 9).
- **Reputation is pooled** (7.3).
- In exchange: one name, one certificate, one place to manage, and the workspace's own address is
  its storefront, which is what the owner asked for.
