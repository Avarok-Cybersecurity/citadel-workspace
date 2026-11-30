# Part 6: phased plan, security gates, owner decisions

## 6.1 Steps, each shippable on its own

"Needs" names what must have shipped first. Registry steps refer to the Apps encapsulation plan
(PR #334): manifest format 2, the per-app pipeline, the Registry Worker and the countersignature.
"Gates" names the tests of 6.2 that must be green before the step's content is live.

| Step | What ships | Needs | Gates | Users see |
|---|---|---|---|---|
| E0 | Hardening that is right with or without endpoints (implemented in #338): browser WebSocket upgrades refused unless their Origin is the UI's; the sidebar cookie becomes `__Host-`; CI rules (no unprefixed cookie writes, no control route reads `Cookie`); decisions D1-D3 and D13 recorded | nothing | G-WS-ORIGIN, G-COOKIES | nothing |
| E1 | Manifest format 2 `endpoints` and `site` blocks; `endpoints.public` capability and its install grant; SDK `endpoints::serve` + `PublicCaller` behind a new ABI minor; `citadel endpoints dev` on the wasmi host | Registry: format 2 | none (no hosting) | developers build locally |
| E2 | `host.mjs`; the firewall crate (reserved paths, response allowlist, added headers, CORS) as one pure Rust crate compiled to wasm for the dispatcher and native for self-hosting | E1 | G-RESERVED, G-ALLOWLIST, G-ADDED unit suites | nothing |
| E3 | Dispatch namespaces, `citadel-endpoints-dispatch`, `-egress`, `-control`; `citadel-tenant`'s `toTenant` hands non-reserved requests to the dispatcher; **Avarok's own demo tenant only**: JSON endpoints and a **script-free** `site` | E2; Registry: countersignature, `/apps/list` | all of E2's, plus G-SANDBOX-NOSCRIPT, G-EGRESS, G-PROBE, G-KILL | a demo tenant's public face |
| E4 | Workspace deploys for paid tiers: `EndpointManage`, the Endpoints page, secrets, entitlements and add-on, member auth, visitor sessions and page tokens (4.4.2); third-party review queue; **still script-free pages** | E3 | E3's, plus G-SESSIONS, G-LOOKALIKE review in place | businesses publish pages and free APIs |
| E5 | **Layer 3**: new RP ID, two-RP support in the protocol and the kernel, re-enrolment flow, sunset of the old RP (part 7.1) | E0 | G-RP-SCOPE, G-ROR, G-REENROL | members asked once to re-touch their key |
| E6 | **Customer scripts** (`site.scripts: true`) | E4; E5 past its sunset date | G-SCRIPTS (cross-browser), G-POPUPS, all earlier gates | interactive public faces |
| E7 | Stripe Connect: onboarding, prices, `/.citadel/billing`, customer keys, metering, application fee | E4; D9, D11 | G-BILLING-ISOLATION | businesses charge customers |
| E8 | Custom domains (part 8.2); opt-in channel-read port (D10); self-host `endpoint-host` | E4 (and E2 for self-host) | the same gates on each host | optional |

E0, E1, E2 and E5 need no customer content at all; E0 and E5 are worth doing even if endpoints
never ship. **No third-party content of any kind goes live before E4's gates pass, and no customer
script before E6's.**

## 6.2 Security gates (each one a test)

Every gate has a negative control: the guard is removed or inverted in a scratch build, the test
must then fail, and the control is reverted and re-verified (the repo's rule that a guard proven
only green is not proven).

| Gate | The test | Negative control |
|---|---|---|
| G-RESERVED | unit: for each reserved path and for `Upgrade: websocket` and `Service-Worker: script`, the router never calls the dispatcher; customer route tables that declare a reserved path are refused at RA review | route `/.well-known/citadel` to the dispatcher: test fails |
| G-ALLOWLIST | unit: a customer response carrying every header in a corpus (`Set-Cookie`, all CSP variants, `Permissions-Policy`, COOP/COEP/CORP, `Service-Worker-Allowed`, `Link`, `Clear-Site-Data`, `Reporting-Endpoints`, an unknown `x-foo`) leaves with none of them; `x-app-*` passes | add `set-cookie` to the allowlist: fails |
| G-ADDED | unit: every tenant-host response (2xx, 3xx, 4xx, 5xx, dispatcher errors, `/.citadel/*` pages) carries the sandbox CSP without `allow-same-origin`, the Permissions-Policy and nosniff; the `<meta>`-delivered sandbox is not relied on | skip the header on the 404 path: fails |
| G-SANDBOX-NOSCRIPT | browser (Playwright, Chromium + WebKit + Firefox) against `wrangler dev`: a script-free page cannot run script (an inline script's and an event handler's side effects never happen) and `navigator.credentials` is never reached | serve without the CSP: side effect happens |
| G-SCRIPTS | browser, all three engines: inside a sandboxed page with `allow-scripts`, `navigator.credentials.get` and `.create` (with PRF) for RP `work.avarok.net` reject; `document.cookie`, `localStorage`, `indexedDB.open`, `navigator.serviceWorker.register`, `caches.open` all fail; `self.origin === "null"`. Chromium runs it with a CDP virtual authenticator that holds a real credential for the RP | drop the CSP sandbox: Chromium's virtual authenticator returns a PRF result, and the test fails |
| G-POPUPS | browser: a popup opened by a sandboxed page to `blob:`, `about:blank` and another tenant-host URL has an opaque origin and the same WebAuthn refusal | serve the popup target without the CSP: fails |
| G-EGRESS | unit and staging: a user Worker's fetch to `work.avarok.net`, any `*.avarok.net`, its own host, a private range, or a host not in the manifest is refused; `connect()` is unavailable | allow `*.avarok.net`: fails |
| G-WS-ORIGIN | unit and `wrangler dev`: an upgrade with `Origin: null` or a tenant-host Origin is refused; the UI's Origin and no Origin (native) are accepted | accept any Origin: fails |
| G-COOKIES | CI scan: no `Set-Cookie`/`document.cookie` without `__Host-` in Avarok code; no control-plane route reads `Cookie` | add an unprefixed cookie write: fails |
| G-SESSIONS | unit: the visitor cookie is never accepted on a non-navigation request; a page token is bound to host, visit and expiry; `Origin: null` never gets `Access-Control-Allow-Credentials` | accept the cookie on `fetch`: fails |
| G-RP-SCOPE | browser: a document on a tenant host cannot run a ceremony for the new RP ID even unsandboxed (scope alone refuses it) | list the tenant host in the related-origins file: fails |
| G-ROR | browser: the UI on `work.avarok.net` completes a ceremony for the new RP in each engine, by related origins or the fallback (7.1) | remove the UI from the related-origins file: the ROR path fails |
| G-REENROL | kernel and UI: an account re-enrols a key under the new RP, signs in with it, and the old-RP factor is removed; after sunset the old RP is never named in a challenge | keep naming the old RP after sunset: fails |
| G-PROBE | production, after every deploy of `citadel-tenant` or the dispatcher: fetch `/` and a 404 on a set of live tenant hosts and fail the deploy job if any lacks the policy headers | deploy a dispatcher with the header off in staging: probe fails |
| G-KILL | staging: each kill-switch level stops invocation within one request, uncached | cache the switch: fails |
| G-BILLING-ISOLATION | unit: meter events and Checkout always carry the business's connected account, never the platform account | omit `Stripe-Account`: fails |
| G-LOOKALIKE | RA review: a `site` release with password inputs or Citadel marks is held for a human | n/a (a process gate) |

## 6.3 Owner decisions

**D1. Where does the public face live?** *Decided by the owner*: on `<tenant>.work.avarok.net`
("everything in one place is GOLD"). This design meets it with the five layers of parts 4 and 7,
ships script-free pages and JSON endpoints first, and holds customer scripts until layer 3 and the
cross-browser gate are done. The costs that remain (pooled reputation, phishable passwords, no
origin storage for pages) are stated in 7.3 and 7.4.

**D2. Where does the member UI live?** Recommend: stays on `work.avarok.net`; no `/app` on tenant
hosts (4.2).

**D3. Which new RP ID, and how?** *Decided by the owner* (2026-11-30): "Yes, have an
id.avarok.net for security-key sign in." The RP ID becomes `id.avarok.net`; the UI on
`work.avarok.net` uses it in place through Related Origin Requests, or through a popup where a
browser lacks them, never a redirect (7.1.1). This orphans every enrolled security key, so each
member re-enrols once; the sunset date of the old RP is still open.

**D4. Workers for Platforms or Dynamic Workers?** Recommend: WfP now; revisit Dynamic Workers when
Cloudflare labels it GA.

**D5. Is an endpoint part of a Citadel App?** Recommend: yes, format-2 `endpoints` and `site` blocks
in a normal app release, author-signed and Registry-Authority-countersigned.

**D6. Human review?** Recommend: automated checks for every release; a human for a publisher's first
release, any release adding an egress host or auth mode, and any `site` release that trips the
look-alike checks.

**D7. Limits per tier?** Recommend: Free none; Team 3 endpoints, 1M requests, 50 ms CPU, 10
subrequests; Business 20, 10M, 200 ms, 50; packs and overage above.

**D8. Endpoint storage?** Recommend: one KV namespace per deployment; a SQLite Durable Object when
an endpoint needs transactions.

**D9. Which Stripe account runs Connect?** Recommend: a separate one for the platform (the current
account is shared, `wrangler.toml:133-136`), Accounts v2, direct charges, `fees_collector = stripe`,
`losses_collector = stripe`; these are permanent once set.

**D10. May an endpoint read workspace data?** Recommend: channels only, opt-in per channel, later;
never DMs, calls, files or live documents.

**D11. Avarok's take rate?** The owner's call; infrastructure is already paid for by tier, add-on
and overage, so the fee is margin.

**D12. Who may deploy?** Recommend: paid workspaces, members with `EndpointManage`, plus Connect
onboarding to charge.

**D13. Ship script-free first?** Recommend: yes. Pages without `allow-scripts` cannot call WebAuthn
in any engine, whatever the sandbox's other properties, so they are safe before layer 3 lands;
scripts follow E5 and G-SCRIPTS.
