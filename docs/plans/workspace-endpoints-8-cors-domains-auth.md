# Part 8: CORS, custom domains and caller authentication

These sections were part 4 of the first revision. They are unchanged in substance except where
the owner's D1 (serve on `<tenant>.work.avarok.net`) changes them, which each one says.

## 8.1 CORS

CORS is declared in the manifest (`cors.origins`, `cors.credentials`) and answered by the dispatcher,
not the handler: preflights never reach customer code, and an origin not listed gets no
`Access-Control-Allow-Origin`. `*` is allowed only for `anonymous` and `api_key` routes with
`credentials: false`. A `member` route never allows `*`.

**Changed by D1.** A `site` page on the tenant host has an opaque origin (part 4.4), so its
`fetch()` to its own host's endpoints is a cross-origin request with `Origin: null`. The dispatcher
therefore treats a request that carries a valid **page token** (part 4.4) as the site's own: it
answers with `Access-Control-Allow-Origin: *` and **never** with `credentials: true`, because
`Origin: null` is also what every sandboxed page on every other site sends. `null` is never placed
in an allowlist, and no endpoint answer depends on ambient cookies.

## 8.2 Custom domains (optional, phase 5)

**Changed by D1.** The public face lives on `<tenant>.work.avarok.net`; a business's own domain is
an optional second address, not the primary one. Two routes to it:

- **The workspace's existing custom domain.** A tenant can already attach one; it reaches the same
  `toTenant` path (`dispatch.mjs:92-97`, `tenant-domains.mjs:56-70`), so the public face is served
  there with no new routing, and the same five layers apply. It is a different site from
  `avarok.net`, so its pages cannot claim the `work.avarok.net` RP ID even without layer 3.
- **A separate hostname for the public face only**, if a business wants its server address and its
  website on different names: Cloudflare for SaaS custom hostnames combined with WfP exactly as
  documented: custom hostname plus fallback origin, the customer's CNAME, a `*/*` route on the
  dispatch Worker, and hostname-to-deployment in the registry
(https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/get-started/hostname-routing/).
100 hostnames are included on non-Enterprise plans, then $0.10 each up to 50,000; wildcard custom
hostnames are Enterprise-only
(https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/).
Validation by TXT or delegated DCV so renewals need no further action from the business
(https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/security/certificate-management/issue-and-validate/validate-certificates/).
Either way the host's WebSocket upgrades and reserved paths stay the workspace's (part 4.3).

## 8.3 How callers authenticate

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
- **Customers who are not members** need no workspace account: a magic link or a "Sign in with
  Citadel" identity, both run only on `id.avarok.net` (part 9.6, D13), creates a customer record on the business's side, linked to a Stripe
  customer on the business's connected account (5.1).
- **What never happens**: the handler receives no raw credential (keys, assertions and tokens are
  consumed by the dispatcher), and no Citadel session, CID-bound key or P2P channel is exposed.
