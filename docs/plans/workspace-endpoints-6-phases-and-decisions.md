# Part 6: phased plan, risks, owner decisions

## 6.1 Steps, each shippable on its own

"Needs" names what must have shipped first. Registry steps refer to the Apps encapsulation plan
(PR #334): manifest format 2, the per-app pipeline, the Registry Worker and the countersignature.

| Step | What ships | Needs | Touches Cloudflare? | Users see |
|---|---|---|---|---|
| E0 | Decisions D1-D4; the endpoints domain registered; PSL submission filed (long lead time) | nothing | DNS zone only | nothing |
| E1 | Manifest format 2 `endpoints` block (types, schema, catalogue checks); `endpoints.public` capability and `AppInstallAllowPublicEndpoints` grant; SDK `endpoints::serve` + `PublicCaller` behind a new ABI minor; `citadel endpoints dev` on the wasmi host | Registry: manifest format 2 | no | developers can build and run endpoints locally |
| E2 | `host.mjs` (the endpoint ABI host for Workers) with its conformance run against `apps/sdk-fixtures` (the same fixtures the browser and wasmi hosts pass); shared Rust crate for route match, CORS, header rules, compiled to wasm for the dispatcher | E1 | no (tests under `wrangler dev`/miniflare) | nothing |
| E3 | Staging then production dispatch namespaces, `citadel-endpoints-dispatch`, `-egress`, `-control` (own D1); anonymous and API-key routes; kill switches; rate limits; privacy logs; **first-party endpoints only** (an Avarok-published sample) | E2; Registry: countersignature, `/apps/list` | yes | an Avarok demo endpoint at `demo.<endpoints-domain>` |
| E4 | Workspace deploys for paid tiers: `EndpointManage` permission, the Endpoints settings page, secrets, `endpoints` entitlement + add-on + request overage in `tiers.json`, member auth via Sign in with Citadel, `.well-known/citadel` `endpoints` field; third-party review queue | E3 | yes | businesses deploy free-to-call endpoints |
| E5 | Stripe Connect onboarding (Accounts v2), price configuration, `/.citadel/billing` Checkout and portal, customer API keys, metering to connected-account meters, application fee | E4; D9, D11 settled | yes | businesses charge customers |
| E6 | Custom domains through Cloudflare for SaaS | E4 | yes | `api.stealth.com` |
| E7 | Opt-in `workspace.channels.read` port (narrow RPC from the dispatcher to the tenant Worker, channels only) | E4; D10 | yes | endpoints that serve channel content |
| E8 | Self-host `endpoint-host` on wasmtime | E2 | no | self-hosters run endpoints |

E1, E2 and E8 need no Cloudflare and no Stripe; E3 is the first deploy. E5 is the only step that
changes the shared Stripe account.

Each step's tests follow the repo's rules: pure cores with fakes for I/O (route match, auth
decisions, header rules, metering totals, net policy), a negative control for every security rule
(an undeclared import refused, a `Domain=` cookie dropped, an off-list egress host refused, a
revoked key refused, a killed deployment never invoked), and the WfP behaviour proved in staging,
not assumed.

## 6.2 Risks

| Risk | Where | Mitigation |
|---|---|---|
| A customer page phishes security keys or PRF output | schemes A/B | scheme C/D only (part 4.1); never route customer code under `work.avarok.net` (a check in the dispatcher's and tenant Worker's config tests) |
| The SDK's WebAuthn verifier may not pin `clientDataJSON.origin` | sign-in | not established here; verify independently of this feature, since any future same-RP origin would be exposed |
| PSL entry refused or slow | E0 | separate registrable domain gives Citadel-vs-tenant separation without it; dispatcher header rules cover tenant-vs-tenant until it lands |
| An isolate or ABI host escape | runtime | wasm-only user Workers (imports are the first wall), untrusted mode, no bindings that reach Avarok data, per-deployment storage |
| Egress around the Outbound Worker | runtime | no service/VPC/Hyperdrive bindings ever; `connect()` disabled by the Outbound Worker |
| Abuse (phishing pages, spam APIs, crypto mining) | E4+ | paid tiers only, CPU caps, HTML sandboxed by default, review, kill switch, abuse reporting |
| Financial liability for a business's chargebacks | E5 | direct charges, `losses_collector = stripe` |
| Connect switched on for a Stripe account shared with another product | E5 | D9: a separate Stripe account for the platform is the cleaner option |
| WfP API rate limit stalls mass redeploys | ops | queued uploads, lazy regeneration, pointer-flip rollback needs no upload |
| Owner expects the workspace host | product | D1 states the trade-off; discovery on the workspace host; custom domains |

## 6.3 Owner decisions

**D1. Serve endpoints on `stealth.work.avarok.net`?** Recommend: **no**; serve on a separate
registrable domain plus the business's own domain, and list them in the workspace's
`/.well-known/citadel`. Serving under `work.avarok.net` exposes every member's security key and PRF
secret to endpoint authors (part 4.1); fixing that would orphan every enrolled key.

**D2. Which domain?** Recommend: a short, neutral registrable domain owned only for endpoints,
outside `avarok.net`, two-year-plus registration (a PSL prerequisite). Name is the owner's call.

**D3. Workers for Platforms or Dynamic Workers?** Recommend: WfP now; revisit Dynamic Workers when
Cloudflare labels it GA, since the generated-Worker design makes the switch cheap.

**D4. Is an endpoint part of a Citadel App?** Recommend: yes, a manifest-format-2 `endpoints` block
in a normal app release, signed by the author and countersigned by the Registry Authority.

**D5. Human review for third-party endpoint releases?** Recommend: automated checks for every
release; a human review only for a publisher's first release and for any release that adds an
egress host or an auth mode.

**D6. Limits and included amounts per tier?** Recommend: Free none; Team 3 endpoints, 1M requests,
50 ms CPU, 10 subrequests; Business 20, 10M, 200 ms, 50; packs and overage above that.

**D7. Endpoint storage backend?** Recommend: one KV namespace per deployment first (simple, cheap);
a SQLite Durable Object per deployment when an endpoint needs transactions.

**D8. May endpoints serve web pages (HTML) unsandboxed?** Recommend: not in E3-E5; APIs only, HTML
rendered sandboxed. Revisit with custom domains, where the page is clearly the business's.

**D9. Which Stripe account runs Connect, and who owns losses and fees?** Recommend: a separate
Stripe account for the endpoints platform (the current one is shared with another product,
`wrangler.toml:133-136`), Accounts v2, direct charges, `fees_collector = stripe`,
`losses_collector = stripe`. The responsibility settings are permanent once set.

**D10. May an endpoint ever read workspace data?** Recommend: only channels, only opt-in per channel
by an admin, only after E4 has run in production for a while; never DMs, calls, files or live
documents, which the server cannot read either.

**D11. Avarok's take rate?** The owner's call. For reference: Avarok's own infrastructure costs are
already recovered by the tier, add-on and overage (part 5.2), so the fee is margin, not cost
recovery. Taken as `application_fee_percent` per invoice.

**D12. Who may deploy?** Recommend: paid workspaces only, members holding `EndpointManage` (Owner
and Admin by default), plus completed Connect onboarding to charge.
