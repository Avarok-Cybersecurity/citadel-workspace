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

So customer scripts wait for layer 3 (E6 after E5); script-free content does not need it (D13).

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
   Until sunset, old-RP keys remain exposed to any tenant-host page that runs script, which is why
   E6 waits for the sunset, not just for E5's release.

## 7.2 Alternatives considered for the key exposure

- **Server-side origin pinning** (the brief's step 0): not possible today; the server never sees
  `clientDataJSON` (4.1). R4 above is the redesign that would make it possible, and it would still
  not stop PRF leakage.
- **Permissions-Policy alone**: Chromium only (4.4.1).
- **Sandbox alone**: proven in two engines of three.
- **A Public Suffix List entry for `work.avarok.net`**: would make each tenant its own site, but a
  public suffix cannot be an RP ID or hold cookies, and the UI lives on it (7.4).

## 7.3 Residual risks, stated plainly

These remain with all five layers in place. Each has an owner-visible mitigation; none is zero.

| Risk | What it looks like | Mitigation | Left over |
|---|---|---|---|
| **Look-alike phishing on a trusted name** | `stealth.work.avarok.net/login` renders a perfect copy of the Citadel sign-in and asks for a password; the URL bar shows an Avarok name | members sign in only at `work.avarok.net` (said in the UI and in onboarding); security keys are phishing-resistant once layer 3 lands, and the sandbox blocks WebAuthn before that; the RA's automated review flags `site` pages containing password inputs or Citadel branding for human review; the abuse form and the kill switch take a page down in minutes | **passwords stay phishable**, as on any site with user content. The password factor is the weak one; recommending security keys is the real answer |
| **Shared reputation** | one tenant's phishing page gets `*.work.avarok.net`, or `work.avarok.net` itself, onto a browser blocklist, taking down every workspace's server address and the UI | review of `site` releases, fast takedown, monitoring of the domain's blocklist status, abuse contact in `/.well-known/security.txt` | a blocklist listing at the wrong granularity is outside Avarok's control and would be an outage for every tenant; this is the main price of "everything in one place" (part 7.4) |
| **Clickjacking** | a customer page frames the UI to trick a click; or another site frames a customer page | the UI already sends `frame-ancestors 'none'` and `X-Frame-Options: DENY` (`control/ui.mjs:57`, `:67`); customer pages default to `frame-ancestors 'none'` | a business that allows framing of its own pages owns that choice |
| **Customer scripts calling Avarok with credentials** | `fetch("https://work.avarok.net/api/…", {credentials: "include"})` from a customer page | there are no ambient credentials to send (4.5); JSON routes refuse any Origin not allowlisted, and the page's is `null`; read-only public routes answer data that is public anyway | none known |
| **Customer scripts driving a workspace socket** | a page opens `wss://stealth.work.avarok.net` and replays phished credentials | 4.5: refuse browser upgrades whose Origin is not the UI's | a native script is unaffected, but that is true of any attacker with the password |
| **Popups that escape the sandbox** | `allow-popups-to-escape-sandbox` lets a customer page open an unsandboxed window | the window gets only what its own URL is served with: on a tenant host the dispatcher sandboxes it again; a `blob:` or `about:blank` popup inherits the creator's opaque origin (4.4.1); elsewhere it is just another website | a popup to an attacker's own site is ordinary phishing, as from any link |
| **A browser bug in sandbox enforcement** | an engine fails to make the document opaque, or leaks WebAuthn to it | layer 3 makes the RP ID unreachable from any tenant host regardless; Permissions-Policy as a second guard where honoured | an engine bug that also breaks RP ID scoping would hit every site on the web |
| **Dispatcher or firewall bug** | a code path forgets the sandbox header or forwards `Set-Cookie` | allowlist design, pure unit tests with negative controls, a production probe (G-PROBE) that fetches every live tenant host and fails the deploy if any response lacks the policy | the window between a bad deploy and the probe; layer 3 bounds the damage to non-key data |
| **Visitor-side abuse** | crypto mining or heavy scripts in visitors' browsers | acceptable-use terms, CPU-free for Avarok, takedown | none for Avarok's systems |
| **Tenant-to-tenant** | one tenant's page reads another's visitor data | opaque origins hold no storage; the dispatcher's visitor cookie is host-only; WfP untrusted mode gives each user Worker its own cache (part 3.4) | same site for all tenants, so nothing relies on `SameSite` |

## 7.4 What "everything in one place" costs, honestly

- **No Public Suffix List entry is possible** for `work.avarok.net` while the UI lives there and keys
  are scoped under it: a public suffix cannot hold cookies or be an RP ID, and it would make the
  UI's own host a suffix. So tenants stay same-site with each other and with the UI forever, and
  every defence above must work without site boundaries.
- **The public face cannot use origin storage, cookies or service workers**, so no offline PWA,
  no cookie-based analytics and no third-party widgets that need either (4.4.2).
- **Reputation is pooled** (7.3).
- In exchange: one name, one certificate, one place to manage, and the workspace's own address is
  its storefront, which is what the owner asked for.
