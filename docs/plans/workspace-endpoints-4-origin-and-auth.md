# Part 4: the public face on `<tenant>.work.avarok.net`, made safe

The owner decided D1: "The 'forward-facing' part of the company can be served from
'stealth.work.avarok.net', editable/deployable/manageable from the Citadel App SDK. Let's find a way
to make this SECURE! Because, everything in one place is GOLD!" A separate domain is out. This part
and part 7 are the design that makes the tenant host safe to serve customer content from.

## 4.1 What has to be protected, precisely

- **The security-key factor is a bare PRF secret.** The SDK never verifies a WebAuthn signature:
  "Nothing verifies the key's signature (the factor is its PRF output), so the client data it signs
  carries nothing" (Citadel-Protocol at the pinned rev 191a683c,
  https://github.com/Avarok-Cybersecurity/Citadel-Protocol/blob/191a683c/citadel_proto/src/proto/pq_sign_in/security_key/native.rs#L28-L30;
  the browser backend says the same of its challenge,
  https://github.com/Avarok-Cybersecurity/Citadel-Protocol/blob/191a683c/citadel_proto/src/proto/pq_sign_in/security_key/browser.rs#L21-L23).
  The challenge, `clientDataJSON` and its `origin` never reach the server, so **no server can pin
  the calling origin**: there is nothing to pin. The only origin control is the browser's RP ID
  scope check.
- **Anyone can obtain what the ceremony needs.** The server's sign-in challenge, sent before any
  proof to whoever names a username, carries `prf_eval_salt`, each key's `credential_id` and the
  `rp_id`
  (https://github.com/Avarok-Cybersecurity/Citadel-Protocol/blob/191a683c/citadel_user/src/auth/pq/messages/login.rs#L49-L84);
  unknown usernames get decoys, real ones get the real values.
- **So**: any document that can run `navigator.credentials.get` for RP ID `work.avarok.net`
  (`wrangler.toml:86-90`) and get one touch from a member obtains that member's security-key factor,
  in every workspace, because one RP ID serves all tenants. Today every `*.work.avarok.net` origin
  is such a document (MDN, part 1.3). Layers 1 and 3 close that.
- The proposed "step 0" (pin `clientDataJSON.origin` on the server) therefore does not apply to this
  protocol. Pinning would need the factor redesigned around verified signed assertions, a
  Citadel-Protocol change listed as an alternative in part 7.2, not a prerequisite.

## 4.2 Layer 5: which host serves what (recommendation)

Today the member UI is served **only** on `work.avarok.net`: a tenant host is routed to `toTenant`
before the UI branch is reached, and answers only its WebSocket and `/.well-known/citadel`
(`dispatch.mjs:76-86`, `:104-108`).

| Host | Serves | Document origin |
|---|---|---|
| `work.avarok.net` | member UI, control API `/api/*`, Sign in with Citadel `/sign-in/*` (unchanged) | the UI's own, normal |
| `<tenant>.work.avarok.net` | `/` and every non-reserved path: the company's public face (`site` pages, endpoints); WebSocket upgrades → the workspace server; `/.well-known/*`, `/.citadel/*` → Avarok | **always opaque** (layer 1) |

**Recommendation: the member UI stays on `work.avarok.net`; nothing at `/app` on the tenant host.**
A tenant-host `/app` would be the one non-opaque document on a host full of customer responses: it
would share its origin's storage (account state in IndexedDB), service worker scope and WebAuthn
reach with customer content, so one firewall slip would hand customer code the UI's origin. Keeping
the UI elsewhere gives the tenant host a simple invariant, checked by a test: *no document on a
tenant host ever has a non-opaque origin*. The public face links members to
`https://work.avarok.net/?join=1&server=<tenant host>` (`invite-link.ts:12-15`); the link is also
listed in `/.well-known/citadel`.

## 4.3 Layer 2: the header firewall

`citadel-tenant` decides reserved paths before anything reaches the dispatcher; the dispatcher
rewrites every response after the user Worker answers. Both are pure functions over
`(request | response, policy)`, so every rule is a unit test with a negative control (part 6.2).

**Reserved on every tenant host, never forwarded to customer code**

- any request with `Upgrade: websocket` (the workspace server; `dispatch.mjs:106`, `http.mjs:27`);
- `/.well-known/*` (today `/.well-known/citadel`, `dispatch.mjs:105`; later `security.txt`);
- `/.citadel/*`, the dispatcher's own routes (visitor sessions, checkout, abuse reports);
- `/api/*` and `/sign-in/*`, the control segments of `dispatch.mjs:62`, so no customer path on any
  Avarok host ever looks like the control API;
- any request carrying `Service-Worker: script` (sent by a browser fetching a service worker
  script) is refused `403`, so no customer byte is ever installed as a service worker.

**Request side.** Incoming `Cookie` is removed (the dispatcher reads only its own `__Host-`
cookie, 4.4.2); `Authorization` is consumed by the dispatcher for `api_key` routes and never
forwarded; `x-citadel-*` and `cf-*` are stripped.

**Response side: an allowlist, not a denylist.** Only these customer headers pass: `Content-Type`,
`Content-Length`, `Content-Language`, `Content-Encoding`, `Cache-Control`, `ETag`,
`Last-Modified`, `Expires`, `Vary`, `Location` (same host, or `https:`), `Retry-After`, and
`x-app-*`. Everything else is dropped, which covers by construction `Set-Cookie`, every CSP header,
`Permissions-Policy`, `Cross-Origin-Opener-Policy`, `-Embedder-Policy`, `-Resource-Policy`,
`Service-Worker-Allowed`, `Link`, `Refresh`, `Clear-Site-Data`, `Reporting-Endpoints`,
`Report-To`, `NEL`, `Document-Policy`, `Origin-Agent-Cluster`, `Access-Control-*` (the dispatcher
answers CORS, part 8.1), `Strict-Transport-Security` and `Alt-Svc`. A header the platform does not
know is dropped too, so a future browser feature cannot be switched on by a tenant.

**Added by the dispatcher to every tenant-host response, customer-authored or not**

- `Content-Security-Policy`: the policy of part 9.4. The sandbox has `allow-scripts` only for
  Avarok's runtime, which is the only script `script-src` admits (D13), and the popup flags only
  for the sign-in popup. It never has `allow-same-origin` or `allow-top-navigation*`. It also
  carries `frame-ancestors 'none'` and `form-action 'none'`. CSP sandbox is a header-only directive; a `<meta>` copy would be ignored (4.4.1), and the
  dispatcher's header cannot be removed by the page.
- `Permissions-Policy: publickey-credentials-get=(), publickey-credentials-create=(),
  identity-credentials-get=(), otp-credentials=(), payment=(), camera=(), microphone=(),
  geolocation=(), display-capture=()`, the second guard; 4.4.1 says which engines honour it.
- `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Resource-Policy: same-site`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `X-Frame-Options: DENY` when `frame_ancestors` is empty, and HSTS.
- A response with no `Content-Type`, or one outside the served-inline list (HTML, CSS, JS, JSON,
  plain text, raster images, fonts, `text/event-stream`), gets `Content-Disposition: attachment`.
  SVG, XML and PDF are attachments too (4.4.1 explains why).

The egress half of the firewall (customer code reaching Avarok hosts) is in part 3.6.

## 4.4 Layer 1: an opaque origin for every document

### 4.4.1 What the sandbox removes, by spec and by engine

- **It applies to top-level documents.** The CSP `sandbox` directive applies "an HTML sandbox
  policy ... just as though it had been included in an iframe with a sandbox property", and is
  ignored in `<meta>` and in Report-Only headers (https://w3c.github.io/webappsec-csp/). HTML unions
  the response's CSP sandboxing flags into every navigation, top-level included
  (https://html.spec.whatwg.org/multipage/browsing-the-web.html), and "if sandboxFlags has its
  sandboxed origin browsing context flag set, then return a new opaque origin"
  (https://html.spec.whatwg.org/multipage/document-sequences.html).
- **Cookies**: for an opaque origin `document.cookie` "must throw a SecurityError"
  (https://html.spec.whatwg.org/multipage/dom.html). **Storage**: a storage key with an opaque
  origin is "failure" (https://storage.spec.whatwg.org/), so `localStorage`/`sessionStorage` throw
  (https://html.spec.whatwg.org/multipage/webstorage.html); IndexedDB and Cache Storage fail the
  same way (exact error text not quoted; G-SCRIPTS asserts it). **Service workers**: an opaque client
  gets no active service worker (https://w3c.github.io/ServiceWorker/); `register()` failing is
  asserted by G-SCRIPTS rather than quoted. Its requests carry `Origin: null`.
- **WebAuthn, the spec**: `[[Create]]` step 6 and `[[DiscoverFromExternalSource]]` step 5: "If
  callerOrigin is an opaque origin, throw a NotAllowedError" (https://w3c.github.io/webauthn/). The
  refusal comes before the RP ID is considered, so it holds for `work.avarok.net` and any other RP.

| Engine | WebAuthn from a CSP-sandboxed (opaque) document | `Permissions-Policy` header honoured? |
|---|---|---|
| Chromium | refused before the RP ID check: `if (caller_origin.opaque()) return ... OPAQUE_DOMAIN` (https://chromium.googlesource.com/chromium/src/+/57d342625c/content/browser/webauth/webauth_request_security_checker.cc, an older revision; current main not fetched); a reported error text: "The current origin is an opaque origin and hence not allowed to access 'PublicKeyCredential' objects" (https://lists.w3.org/Archives/Public/public-webauthn/2022Nov/0121.html) | yes, since 85; `publickey-credentials-*` since 88 |
| Gecko | refused: `IsWebAuthnAllowedForPrincipal` returns false for a null principal and the call rejects `SecurityError`; WebAuthn is also refused in any non-(X)HTML document (https://github.com/mozilla/gecko-dev/blob/master/dom/webauthn/WebAuthnUtil.cpp, mirror) | **no** (bug 1531012) |
| WebKit | **not established.** WebCore skips the spec's opaque step ("Skipped since SecurityOrigin doesn't have the concept of 'opaque origin'"), and the RP ID check happens in the UI process by registrable-suffix match, which an opaque origin's empty domain should fail (https://github.com/WebKit/WebKit/blob/main/Source/WebCore/Modules/webauthn/AuthenticatorCoordinator.cpp). WebKit let opaque origins through on the sibling Digital Credentials API until a fix on 2026-07-15 (https://www2.webkit.org/show_bug.cgi?id=318947) | **no** |

Permissions-Policy support is from MDN's compat data
(https://raw.githubusercontent.com/mdn/browser-compat-data/main/http/headers/Permissions-Policy.json).
No web-platform-test covers WebAuthn from a sandboxed or opaque origin today; G-SCRIPTS is that
test for this product, and contributing it upstream is cheap.

**Conclusions that drive the plan**

1. In Chromium and Gecko, layer 1 alone blocks the ceremony. In **WebKit it is unproven**, and the
   second guard (Permissions-Policy) does nothing in WebKit or Gecko. So for Safari users the only
   certain defence is layer 3, which is why layer 3 is required (part 7.1).
2. **No customer code can call `navigator.credentials` in any engine**, whatever the above:
   there is no customer script (D13), page wasm has no import for it, and the runtime never calls
   it (part 9). The sandbox is the second layer.
3. **Popups**: `allow-popups-to-escape-sandbox` makes popups unsandboxed, with "the real origin of
   whatever URL they load" (https://html.spec.whatwg.org/multipage/browsers.html). Every tenant-host
   URL is re-sandboxed by the dispatcher, and an `about:blank` or `blob:` popup inherits its creator's
   opaque origin, so this is safe only while *every* response on every Avarok host that could carry
   attacker-influenced content has the header. G-POPUPS and G-PROBE test exactly that. A business
   that does not need escaping popups gets `allow-popups` alone.
4. **Non-HTML documents**: no source was found on whether CSP sandbox is enforced for top-level SVG
   or XML, and PDF viewers have had sandbox interactions (Chromium 1187122, WebKit 284594: failures
   to load, not bypasses). Hence SVG, XML and PDF are served as attachments (4.3).

### 4.4.2 What an opaque origin costs a business, and what replaces it

| Lost | Replacement the dispatcher provides |
|---|---|
| cookies for their visitors | **visitor sessions**: on a top-level navigation the dispatcher sets `__Host-citadel-visit` (`HttpOnly`, `Secure`, `SameSite=Lax`); the handler reads and writes per-visit data through `session::get/set` in the SDK, stored server-side per deployment |
| the runtime knowing who the visitor is | **page tokens**: the dispatcher writes `<meta name="citadel-page-token">` into the HTML shell it serves (part 9.2), a 5-minute token bound to host, visit and deployment. The runtime sends it as `Authorization: Bearer` on `fetch` to its own endpoints, which the dispatcher maps back to the visit; `Origin: null` with a token gets `Access-Control-Allow-Origin: *`, never credentials (part 8.1). The page's own same-host fetches are cross-site for cookies (its site for cookies is opaque, per https://httpwg.org/http-extensions/draft-ietf-httpbis-rfc6265bis.html), so the cookie could not do this job anyway |
| forms that know the visitor | a form is a view-tree node; the runtime submits it with `call.endpoint` and the page token, and a request without a valid token is refused (CSRF protection the business gets for free) |
| `localStorage` / IndexedDB | per-visit server storage above; or the endpoint's own KV (part 3.6) |
| sign-in for the business's customers | only Avarok's hosted flow on `id.avarok.net`, opened as a popup by the runtime and completed at the reserved `/.citadel/auth/callback`, ending in a visitor session (part 9.6) |
| service worker, offline, push | none on the tenant host (stated cost, 7.4) |
| `alert`/`confirm`/`print`, downloads, top navigation | blocked (no `allow-modals`, `allow-downloads`, `allow-top-navigation`); downloads are served as attachments by the dispatcher instead |
| third-party widgets needing their own cookies or storage in the page | not supported in the page; payments go through a redirect to Stripe Checkout (`/.citadel/billing`) |

## 4.5 Layer 4: cookies and CSRF on a shared site

All `*.work.avarok.net` hosts and `work.avarok.net` are one site (`avarok.net`), so cookies and
same-site checks separate nothing between the UI and customer pages. The audit on `origin/master`:

- **Cookies today: one.** The UI's sidebar writes `sidebar:state=…; path=/; max-age=…` from script
  (`citadel-workspaces/src/components/ui/sidebar.tsx:28-29`, `:94`); nothing reads it server-side.
  No other `Set-Cookie`, `document.cookie` write or `credentials: 'include'` exists in
  `deploy/tenant-worker`, `citadel-workspaces/src` (outside tests) or the kernel. Change: rename it
  `__Host-sidebar-state` with `Secure; SameSite=Strict`, or move it to `localStorage`.
- **Rule for every future first-party cookie**: the `__Host-` prefix (host-only, `Secure`,
  `Path=/`, so no sibling host can set or shadow it under that name), enforced by a CI check that
  fails on a `Set-Cookie` or `document.cookie` write without the prefix in Avarok code.
- **Control API: no ambient credentials anywhere.** JSON routes accept only an exact `Origin` from
  `ALLOWED_ORIGINS` (`control/http.mjs:174-182`), used by tenant creation and the portal
  (`dispatch.mjs:142-152`) and by bug reports (`control/bug-reports.mjs:41`); the Stripe webhook
  verifies its signature (`control/webhook.mjs:25`); support and admin requests are ML-DSA-signed
  bodies (`control/support-verifier.mjs:13-24`); Sign in with Citadel's `begin` and `prove` take
  only the control host's Origin, and `complete` an exact CORS allowlist
  (`control/sign-in-routes.mjs:1-9`). A tenant page sends `Origin: null` or its own host, and
  neither is allowlisted. Keep it so: a CI rule that no control-plane route reads `Cookie`.
- **Workspace server: no cookie, and no Origin check either.** The Citadel protocol authenticates
  inside the WebSocket, and the tenant object accepts any upgrade (`worker.mjs:226`,
  `dispatch.mjs:106-119`; nothing reads `Origin` outside `http.mjs` and `sign-in-routes.mjs`). Add:
  refuse a browser upgrade whose `Origin` is present and is not the UI's (`null` included); native
  clients send none. A customer page then cannot drive a workspace session with credentials it
  phished.
- **The dispatcher's own visitor cookie** (4.4.2) is `__Host-citadel-visit`: `HttpOnly`, `Secure`,
  `SameSite=Lax`, read only on top-level navigations, never accepted as auth for an API call.
- Cloudflare may set its own cookies on the zone (bot management). They carry no auth of ours, but
  the zone's settings are checked before G-COOKIES is signed off.
