# Part 4: origins, URLs and caller authentication

## 4.1 The schemes considered

| Scheme | Example | Same site as the UI? | WebAuthn RP `work.avarok.net` usable? | Certificate | Verdict |
|---|---|---|---|---|---|
| A. Path on the workspace host | `stealth.work.avarok.net/x/quote` | yes | **yes** | existing | rejected |
| B. Sibling host under the workspace | `api.stealth.work.avarok.net/quote` | yes | **yes** | per tenant (third level) | rejected |
| C. Separate registrable domain, slug subdomain | `stealth.<endpoints-domain>/quote` | no | no | one wildcard | **recommended** |
| D. The business's own domain | `api.stealth.com/quote` | no | no | Cloudflare for SaaS | **recommended, phase 5** |

### Why A and B are unsafe, not just untidy

1. **Security-key phishing.** Any origin under `work.avarok.net` may call WebAuthn with
   `rpId: "work.avarok.net"` (MDN, part 1.3), the RP every tenant's keys are enrolled under
   (`wrangler.toml:86-90`). A customer endpoint answering `text/html` on scheme A or B could show
   "Sign in to Stealth", fetch a real challenge server-side, and relay the member's assertion.
   Whether the SDK's verifier also pins `clientDataJSON.origin` to an exact list was not established
   in this review (decision-relevant, flagged in part 6 risks); it would not help with the next item.
2. **PRF secrets.** The UI evaluates the PRF extension (`browser-authenticator.ts:26`, `:40`). PRF
   output depends on the credential and the salt, not the calling origin, so the same page could
   obtain the PRF output a member's key factor is derived from, if it learns the salt the UI
   evaluates with (where that salt comes from was not traced in this review). That is key material, not a session.
3. **Same site.** All `*.work.avarok.net` hosts share the site `avarok.net` with the UI and control
   API (part 1.3). `SameSite` cookies, `Sec-Fetch-Site` checks and any future same-site trust would
   not separate customer code from Citadel.
4. **Cookie tossing.** A host under `work.avarok.net` may set `Domain=work.avarok.net` cookies the UI
   origin then receives (MDN Set-Cookie: `Domain=` covers the domain and all subdomains). Stripping
   `Set-Cookie` in the dispatcher stops the header path but not `document.cookie` in an HTML response.
5. **Certificates (B only).** `api.stealth.work.avarok.net` is a second-level subdomain of
   `avarok.net`; Universal SSL "covers only the root domain and first-level subdomains" in a full
   setup zone (https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/),
   so B needs Advanced Certificate Manager or uploaded certificates per tenant.

**Could A be rescued with `Content-Security-Policy: sandbox`** on every response, which gives a
document an opaque origin (no cookies, no storage, no WebAuthn)? It would mitigate 1, 2 and 4 for
documents, but it rests on one header surviving every code path forever, it does not change 3, and
`stealth.work.avarok.net` is today the workspace's WebSocket host whose request handling
(`dispatch.mjs:104-120`) would have to share a Worker with customer traffic, against invariant 1 of
part 3.1. Rejected.

### The trade-off against the owner's wording, plainly

The owner asked for endpoints "on their workspace's domain". This design does **not** serve customer
code on `stealth.work.avarok.net`, because doing so would let any endpoint author attack every
member's security key, the product's strongest credential. What the workspace's domain still does:

- `stealth.work.avarok.net/.well-known/citadel` (already served, `dispatch.mjs:105`) gains an
  `endpoints` field listing the workspace's public endpoint base URLs, so the workspace domain is
  where they are discovered;
- the endpoint URL reuses the workspace slug (`stealth.<endpoints-domain>`), so the brand carries;
- a business that wants its own name uses scheme D (`api.stealth.com`), which is what a business
  charging customers would want in any case.

If the owner still wants the workspace host itself, the prerequisite is moving security keys and PRF
to an RP ID no customer origin can claim, which would orphan every enrolled key
(`wrangler.toml:86-89`: "Permanent: a key enrolled under one ID never signs in under another").
That is decision D1.

## 4.2 The endpoints domain

- A new registrable domain, **not** a subdomain of `avarok.net` (name: decision D2; this review did
  not check availability and proposes none as fact).
- A Cloudflare zone of its own, holding only `citadel-endpoints-dispatch` on `*.<domain>/*`. No UI,
  no control plane, no Avarok cookies, ever.
- **Public Suffix List**: submit `<domain>` to the PSL private section so each
  `<slug>.<domain>` is its own site and tenants are isolated from each other (cookies, same-site).
  The PSL requires a permanent `_psl` TXT record, at least two years of registration left and a
  rationale, has no SLA, may decline small projects, and browsers adopt changes on their own release
  schedule (https://github.com/publicsuffix/list/wiki/Guidelines). Until it lands, the dispatcher's
  header rules (4.3) are the tenant-to-tenant protection, and the apex serves nothing but a static
  page.

## 4.3 Response headers the dispatcher enforces

The dispatcher rewrites every response after the user Worker returns:

- `Set-Cookie`: dropped unless host-only (no `Domain`), `Secure`, and prefixed `__Host-` (which by
  definition has no Domain and `Path=/`, MDN Set-Cookie). Endpoints are APIs; most need no cookie.
- `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox` on every response
  whose type is not `application/json`, `text/plain`, `application/octet-stream` or `text/event-stream`;
  plus `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: cross-origin` always.
  HTML is not forbidden, but it renders sandboxed (opaque origin) unless decision D8 allows endpoint
  web pages.
- `Strict-Transport-Security` set by the dispatcher, not the endpoint.
- No `Service-Worker-Allowed`; a `Service-Worker: script` request is refused, so no endpoint
  installs a service worker on its host.
- Hop-by-hop and Cloudflare-internal headers (`cf-*`, `x-citadel-*`) are stripped in both
  directions.

## 4.4 CORS

CORS is declared in the manifest (`cors.origins`, `cors.credentials`) and answered by the dispatcher,
not the handler: preflights never reach customer code, and an origin not listed gets no
`Access-Control-Allow-Origin`. `*` is allowed only for `anonymous` and `api_key` routes with
`credentials: false`. A `member` route never allows `*`.

## 4.5 Custom domains (scheme D, phase 5)

Cloudflare for SaaS custom hostnames on the endpoints zone, combined with WfP exactly as documented:
custom hostname plus fallback origin, the customer's CNAME, a `*/*` route on the dispatch Worker,
and hostname-to-deployment in the registry
(https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/get-started/hostname-routing/).
100 hostnames are included on non-Enterprise plans, then $0.10 each up to 50,000; wildcard custom
hostnames are Enterprise-only
(https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/).
Validation by TXT or delegated DCV so renewals need no further action from the business
(https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/security/certificate-management/issue-and-validate/validate-certificates/).
This is separate from the workspace's existing custom domain (`tenant-domains.mjs`), which names the
workspace server and must never route to customer code.

## 4.6 How callers authenticate

Authentication happens in the dispatch Worker; the handler gets a `PublicCaller` and nothing it can
mistake for one. Request headers named `x-citadel-*` are stripped on entry.

| Mode | Caller presents | Dispatcher checks | Handler sees |
|---|---|---|---|
| `anonymous` | nothing | rate limit by IP prefix | `Anonymous { ip_hash }` (keyed hash, rotated daily) |
| `api_key` | `Authorization: Bearer cep_<id>_<secret>` | hash lookup (keys stored as SHA-256 of a 256-bit secret), not revoked, endpoint in key's scope | `ApiKey { key_id, label }` |
| `member` | a Citadel assertion (below) | signature, audience = this endpoint, expiry, subject is a member of the workspace | `Member { username, cid, workspace }` |
| `customer` | an API key issued to a customer, or a Citadel assertion linked to one | as above, plus an active entitlement for the route's price | `Customer { customer_id, entitlement }` |

- **API keys** are created by workspace admins (for their own integrations) or by the customer
  self-service flow (5.1). Shown once, stored as a hash, revocable, scoped to endpoints, optionally
  with an expiry. No key is ever placed in a URL.
- **Members** reuse "Sign in with Citadel" (part 1.5): the endpoint's origin becomes a registered
  client with exact return URLs (`sign-in-clients.mjs:9-24`), and the issuer's ML-DSA-signed
  assertion is exchanged once at `/.citadel/session` for a short-lived bearer token (15 minutes,
  audience-bound, `__Host-` cookie or header). Membership is confirmed with the endpoints control
  service's narrow call to the control plane (part 3.7), never by the handler.
- **Customers who are not members** need no workspace account: an emailed magic link or a "Sign in
  with Citadel" identity creates a customer record on the business's side, linked to a Stripe
  customer on the business's connected account (5.1).
- **What never happens**: the handler receives no raw credential (keys, assertions and tokens are
  consumed by the dispatcher), and no Citadel session, CID-bound key or P2P channel is exposed.
