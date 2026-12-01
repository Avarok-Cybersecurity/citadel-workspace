# Part 3: where the code runs, and how it is isolated

## 3.1 Invariants (any option must meet all of them)

1. Customer code never runs in `citadel-tenant`, never shares its `env`, and is never reachable
   through a binding of it (part 1.1).
2. Customer code has no binding to `WORKSPACE_V2`, `CONTROL_DB`, `ASSETS`, any Avarok secret, or any
   other tenant's resources.
3. Every document served on a tenant host has an opaque origin, whoever wrote it: the dispatcher
   adds `Content-Security-Policy: sandbox` without `allow-same-origin` to every response there, and
   customer code cannot remove it. No Citadel cookie, storage, service worker or WebAuthn ceremony is
   reachable from such a document (part 4).
4. Every request reaches customer code only after Avarok code has routed, authenticated, rate
   limited and metered it, and Avarok code can refuse it without the customer's cooperation (kill
   switch).
5. Egress is deny-by-default and limited to the manifest's hosts.

## 3.2 The options

| | Workers for Platforms (WfP) | Dynamic Workers (Worker Loader) | Containers / Sandbox SDK | Self-run wasm host (wasmtime) on VMs |
|---|---|---|---|---|
| Isolation unit | a V8 isolate per user Worker in a dispatch namespace; untrusted mode by default | a V8 isolate created at runtime by our Worker | a microVM per instance ("its own kernel and network") | a wasm instance in our process, per request |
| Egress control | Outbound Worker intercepts `fetch()` only; enabling it disables `connect()`; bindings not intercepted | `globalOutbound` intercepts `fetch()` and `connect()`; `null` blocks all | `enableInternet: false`; otherwise a full Linux network | ours entirely |
| Per-call limits | `cpuMs`, `subRequests` per invocation, set by the dispatcher | Worker limits; 4 Dynamic Workers in flight per request | instance size (1/16 vCPU..4 vCPU) | ours |
| Deploy model | one API upload per script; no gradual deployments | code handed over at runtime; no per-deploy API call | image push + Durable Object per container | ours |
| Maturity in docs | product docs, pricing, limits, observability pages | no beta/GA label found; per-Worker-per-day pricing from 2026-05-26 | snapshots labelled public beta; Sandbox scheduling public beta | n/a |
| Fit for ABI-1 wasm | good: module bundled at upload | good: module passed at load | heavy: a VM to run a wasm module | good, but we own the sandbox and the fleet |

Sources: WfP how it works, isolation, custom limits, outbound Workers, limits
(https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/how-workers-for-platforms-works/,
.../reference/worker-isolation/, .../configuration/custom-limits/, .../configuration/outbound-workers/,
.../platform/limits/); Dynamic Workers (https://developers.cloudflare.com/dynamic-workers/,
.../dynamic-workers/usage/egress-control/, .../dynamic-workers/platform/limits/,
.../dynamic-workers/pricing/); Containers (https://developers.cloudflare.com/containers/pricing/,
.../containers/platform-details/limits/); Sandbox (https://developers.cloudflare.com/sandbox/).

## 3.3 Recommendation: Workers for Platforms, with wasm-only user Workers

**WfP**, one production and one staging dispatch namespace (the docs' recommended layout), a
dedicated dispatch Worker `citadel-endpoints-dispatch`, and an Outbound Worker
`citadel-endpoints-egress`.

**Where the dispatcher sits.** The owner's decision D1 puts the public face on
`<tenant>.work.avarok.net`, whose route belongs to `citadel-tenant` (`wrangler.toml:29-32`). Two
Workers cannot both own `*.work.avarok.net/*`, so `citadel-tenant` stays the router and hands off:
in `toTenant` (`dispatch.mjs:104-120`), where a non-upgrade request is answered `426` today
(`dispatch.mjs:106-108`), it instead (1) answers a reserved path itself or refuses it (part 4.3),
then (2) forwards the request over a **service binding** to `citadel-endpoints-dispatch`, passing
only the request and `{slug, tenant_id, tier}`. The dispatcher holds the namespace binding; the
control plane holds only a one-way service binding to the dispatcher, so the dispatcher cannot call
back, and customer code is two Workers away from `env`. WebSocket upgrades never take this branch.
The rejected alternative, binding the dispatch namespace in `citadel-tenant` itself, would put the
code that parses untrusted responses in the control plane's process.

Why WfP over Dynamic Workers, though Dynamic Workers' egress control is stronger:

- WfP is documented end to end for exactly this ("platforms"), with per-script bindings, tags for
  bulk deletion "when a customer leaves", per-namespace Logpush and GraphQL analytics by script.
  For Dynamic Workers this review found no release-status label and a hard cap of 4 in flight per
  request, which caps fan-out if an endpoint ever calls another.
- The `connect()` gap is closed by WfP itself: with an Outbound Worker configured, user Workers
  cannot open TCP sockets (outbound-workers page).
- The binding gap is closed by construction: the only bindings a user Worker gets are the ones
  Avarok attaches (3.6), none of which reach the network.

**Dynamic Workers stay the named alternative** (decision D3): if Cloudflare labels it GA and the
concurrency cap does not bite, it removes the per-deploy API upload, the script-count fee and the
1,200-requests-per-5-minutes API ceiling from the deploy path (3.7, part 5.5). The design keeps that
switch cheap: the user Worker is generated by Avarok (below), so the same shim and module can be
uploaded to WfP or handed to a loader.

### What a user Worker is

Avarok generates every user Worker. Its two modules are:

1. **`host.mjs`**, the endpoint ABI host: fixed, Avarok-authored, versioned with the platform, the
   same for every endpoint. It instantiates the module, implements `citadel_app_abi_1`'s event
   loop (reply handles, `ReplyReady`; `abi.rs:9-15`), maps `net.*` to `fetch()` (which the Outbound
   Worker sees), `storage.*` to the endpoint's own binding, `secrets.get` to its own secret
   bindings, and refuses every other group with `Refused::Unavailable`.
2. **`app.wasm`**, byte-identical to the signed release's module; the deploy step re-hashes it
   against the countersigned manifest before upload.

So customer code is wasm that can only call imports `host.mjs` offers. A V8 isolate escape is the
second wall, not the first; the import set (enforced at instantiate, as the existing `undeclared-
import` and `exfil-attempts` fixtures under `apps/sdk-fixtures/` test) is the first.

### The request path

```text
client ──HTTPS──▶ citadel-tenant (route *.work.avarok.net/*; dispatch.mjs)
                    upgrade: websocket ─▶ the tenant's Durable Object (unchanged)
                    reserved path      ─▶ answered or refused by citadel-tenant (part 4.3)
                    anything else      ─▶ service binding, {slug, tenant_id, tier} only
                         │
                         ▼
                  citadel-endpoints-dispatch  (Avarok code; no route of its own)
                    1. host → deployment  (registry lookup, cached)
                    2. kill switches       (global, tenant, endpoint, version)
                    3. route match         (manifest routes only)
                    4. auth                (part 8.3) → PublicCaller
                    5. rate limit + quota  (3.5)
                    6. env.DISPATCHER.get(script, {caller}, {limits:{cpuMs, subRequests}},
                                          {outbound:{deployment_id}})
                    7. header firewall     (part 4.3: allowlist, sandbox CSP, no Set-Cookie)
                    8. meter               (part 5.1)
                         │
                         ▼
                 user Worker (host.mjs + app.wasm)   ── fetch() ──▶ citadel-endpoints-egress
                                                                     allowlist by deployment_id
```

The dispatch Worker binds the dispatch namespace, a rate-limit binding, its own D1 or KV for the
deployment registry (3.7), and an Analytics Engine dataset. It binds **nothing** of `citadel-tenant`
(the binding runs the other way) in phases 1-5; the workspace-data port of phase 6 is a narrow RPC entrypoint (part 6, D10).

## 3.4 Isolation mode

Untrusted mode (the default) only: each user Worker gets its own cache, `caches.default` is
disabled and `request.cf` is absent. Trusted mode shares one cache across the namespace and is
"for internal platforms" (worker-isolation page), so it is never enabled. The dispatcher passes the
few `cf` facts an endpoint may need (country) inside `PublicCaller`, deliberately coarse.

## 3.5 Resource limits

- **Per invocation**: `cpuMs` and `subRequests`, set by the dispatcher on every `get()` from the
  manifest's request clamped to the tier's ceiling; exceeding either "will immediately throw an
  exception" (custom-limits page), which the dispatcher maps to `503 endpoint-limit`. Proposed
  ceilings (decision D6): Team 50 ms / 10 subrequests, Business 200 ms / 50; WfP's own cap is 30 s
  CPU per request (pricing page).
- **Body sizes**: the dispatcher refuses a request body above `limits.request_bytes` before the
  user Worker runs, and truncates nothing: an over-size response is replaced by `502`.
- **Rate**: the Workers rate-limit binding per (endpoint, caller key) for burst control. Its
  counters are per Cloudflare location and approximate (https://developers.cloudflare.com/workers/
  runtime-apis/bindings/rate-limit/), so **billing quotas are not enforced with it**: exact
  quotas (a customer's paid allowance, a tier's monthly request cap) are counted in one Durable
  Object per (deployment, customer) owned by the dispatch Worker.

## 3.6 Egress, storage and secrets per endpoint

- **Egress**: the Outbound Worker receives `deployment_id` as a parameter (`dispatcher.get(...,
  {outbound: {...}})`, outbound-workers page), loads that deployment's countersigned `egress.hosts`,
  and runs `citadel-app-net-policy` (compiled to wasm; it is a pure crate, R2 line 79) on every
  request: https only, exact host, private ranges, redirects re-decided. Denials answer the uniform
  `Policy` refusal. Bytes are counted for the deployment.
- **Egress header firewall**: whatever the manifest lists, the egress Worker refuses `avarok.net`
  and every host under it (the control API, every tenant host including the endpoint's own, which
  would otherwise loop through the dispatcher), strips `cf-*` and `x-citadel-*` request headers,
  and never lets customer code set `Host`. A server-side fetch carries no visitor cookies, so this
  closes the server-side path to Avarok's APIs; the browser-side path is part 4.7.
- **No binding reaches the network.** The Outbound Worker does not see bindings (KV, R2, Durable
  Objects, service bindings), so the user Worker gets no service binding, no Hyperdrive, no VPC
  binding, ever.
- **Storage**: one KV namespace (or one SQLite Durable Object namespace, decision D7) per
  deployment, created at first deploy and bound to that user Worker only, so a "storage key" in one
  endpoint can never name another's data. Deleted with the deployment after a 30-day grace.
- **Secrets**: set by a workspace admin through the Endpoints page, sent to the endpoints control
  service, stored only as the user Worker's secret bindings (never in D1, never logged), and
  readable by the module only under names the manifest declares. Rotating a secret redeploys the
  current version's script with the same code.

## 3.7 The deployment registry (who decides what is live)

A small **endpoints control service** (its own Worker, `citadel-endpoints-control`, with its own D1
`citadel-endpoints`) holds: deployments (tenant, app id, version, script name, status, limits),
the host-to-deployment map, API keys (hashes only), kill switches, and the pointer from an endpoint
to its live version. The dispatch Worker reads it (cached for seconds, kill switches with no cache);
the deploy step (part 5.5) writes it. It is separate from `CONTROL_DB` so that no endpoint path
holds a binding to the control plane's data. The two talk over one authenticated, narrow call each
way: "is tenant X active, on which tier, with which entitlements" (endpoints → control plane) and
"this tenant was suspended or deleted" (control plane → endpoints).
