# Cloudflare products we could use

Written 2026-12-21. "Already used?" was checked against the repository:
- `deploy/tenant-worker/wrangler.toml`, the only wrangler config. There is no Terraform.
- `deploy/`.
- `.github/workflows/`.
- `docs/PRODUCTION_DEPLOYMENT.md`.

Prices and plan requirements come from Cloudflare's docs as fetched on 2026-12-21 (sources at the
end). The account's and zone's current plans are not recorded in the repo, so **"Plan"** says what
a product requires, not whether we already have it.

**Legend**
- **When:** Now = it helps the current product. FD = it serves the front door.
- **Effort:** S (days), M (1-3 weeks), L (more).
- **E2E:** does the product see plaintext of member content? Front-door HTTP is not E2E by design
  (`FRONT-DOOR.md` I5).

| Product | What it does for us | When | Effort | Cost notes (plan) | Security / E2E impact | Already used? |
|---|---|---|---|---|---|---|
| Realtime SFU | fan-out for group calls above 4, 1:many streams, data broadcast over DataChannels | Now | M | $0.05/GB egress; 1,000 GB/mo free, shared with TURN (Workers account, no zone plan) | sees SFrame ciphertext only; learns IPs, sizes, timing; DTLS leg is classical | No |
| MoQ relay | broadcast-shaped pub/sub over WebTransport; data tracks | Now (flag) | M | beta, free; about $0.05/GB at GA | ciphertext objects (secure-objects draft); tokens per relay, not per track; max 10 tokens | No |
| Realtime TURN | relay of last resort behind our coturn | Now | — | $0.05/GB, free when used with the SFU | relays Citadel ciphertext | **Yes** (`control/turn/cloudflare.mjs`) |
| Workers | the tenant Worker: control plane, dispatch, sign-in, pq-oauth | Now + FD | — | Paid: $5/mo, then $0.30/M requests, $0.02/M CPU-ms | runs our verify-only code | **Yes** (`citadel-tenant`) |
| Durable Objects | the workspace server node (DO relay), pairing shards; door rate buckets, the whitelist, door bindings and the offline-handler queue | Now + FD | — | $0.15/M requests, plus duration and SQLite rows | forwards ciphertext (`check_proxy`) | **Yes** (`WORKSPACE_V2`, `PAIRING_SHARD`) |
| D1 | control database: tenants, domains, usage, wt-edge health | Now | — | 25B reads / 50M writes included (Paid) | metadata only | **Yes** (`CONTROL_DB`) |
| R2 | storage for front-door releases and assets; agent release artefacts; backups of non-secret state | FD | S | $0.0185/GB-mo from 2027 (the old price holds until 2027-03-15); no egress fees | stores signed and, where private, sealed blobs; never keys | No (owner decision on record: R2 for storage) |
| KV | read-mostly front-door config: release-hash pointers, kill-switch fan-out | FD | S | $0.50/M reads, $5/M writes | eventually consistent: never for the whitelist or revocation | No |
| Queues | usage reconciliation; webhook retries (calls queued for an offline handler node stay in the tenant DO, next to the binding) | Now | S | $0.40/M ops after 1M (Paid) | metadata only | No |
| Workflows | durable deploy pipeline: validate, sign check, upload, probe, promote; billing jobs | FD | M | Workers pricing; step billing announced, not yet active | none | No |
| Hyperdrive | Postgres/MySQL pooling, for a "another server" target with a database | FD (later) | S | free / unlimited on Paid | credentials held by Cloudflare | No |
| Workers AI | summaries and moderation of front-door submissions; abuse triage | FD (later) | M | $0.011 per 1k neurons after 10k/day | sees what it processes: never member content | No |
| Vectorize | search over a front-door app's public content | FD (later) | S | $0.01/M queried dimensions | public data only | No |
| Images | the wizard's icon and og-image resizing at scale (wasm does it today) | FD | S | $0.50 per 1k transformations after 5k free | public assets only | No |
| Stream | recorded or VOD streams; live ingest with WHIP | Later | M | $5 per 1k minutes stored, $1 per 1k delivered | **sees plaintext video**: only for content meant to be public | No |
| Workers static assets (Pages is de-emphasised) | our UI bundle; front-door PWA assets in user Workers | Now + FD | — | asset requests free; 25 MiB per file; 20k/100k files (Free/Paid) | public | **Yes** (`ASSETS`, `ui-dist`) |
| **Workers for Platforms** | **the front side's runtime: one isolated user Worker per deployment serving that site's PWA shell, SDK pages and static assets, with per-request CPU limits. It serves the site only and runs no Citadel App: door calls go inward to bound nodes** | **FD** | M | **$25/mo**: 20M requests, 60M CPU-ms, 1,000 scripts included | untrusted mode by default (no `request.cf`, its own cache) | No (planned, endpoints D4) |
| Containers | not for Citadel Apps: apps run only inside the wall, on members' nodes. A possible later use is a workspace-owned headless agent node, but Cloudflare would then hold that node's keys | Not recommended | M | Paid; active-CPU pricing; GA 2026-04 | would put a node's keys and plaintext on Cloudflare | No |
| Sandbox SDK | review sandbox: build and test a submitted release in isolation before countersigning | FD | M | Container pricing; SDK 1.0 on the `@next` tag | isolates untrusted builds | No |
| Access / Zero Trust | gate operator dashboards, staging and admin routes behind SSO plus device posture | Now | S | free to 50 seats | protects ops only | No |
| Tunnel | self-host: expose a workspace server with no open ports; PQ key exchange by default | Now (self-host) | S | free | carries Citadel ciphertext | Compose profile only, not live |
| Spectrum | raw TCP/UDP proxying, e.g. putting the agent's or wt-edge's UDP behind Cloudflare | Later | M | Pro/Business: limited apps, Worker-origin beta; arbitrary TCP/UDP needs **Enterprise** | carries ciphertext; adds DDoS cover | No |
| API Shield | I/O door schema validation (all plans: Free 100 endpoints, 5 schemas); mTLS | FD | S | **JWT validation and larger mTLS need Enterprise** + add-on; its JWT validation lists no ML-DSA | schema checks before our Worker runs | No |
| WAF custom rules + rate limiting | zone-level guard on `/.citadel/io/*` and `/.citadel/oauth/*` | FD | S | custom rules: Free 5, Pro 20, Business 100; rate rules: Free 1, Pro 2, Business 5 | none | No |
| Bot Fight Mode / Super Bot Fight Mode / Bot Management | crude bot filtering on the doors | FD | S | Bot Management (scores, JA4) is an **Enterprise** add-on | may challenge headless clients; exempt `/.citadel/io/*` for DPoP callers | No (not in config) |
| Turnstile | sign-up and sign-in abuse control; pq-oauth door visitors | Now + FD | — | free: 20 widgets | opt-in, off by default (owner decision) | **Yes** (`control/turnstile.mjs`) |
| mTLS client certs (managed CA) | an option for `Service` principals that cannot do DPoP | FD | S | 100 certificates per zone on any plan; BYO CA is Enterprise | classical signatures: only ever *in addition to* PQ-DPoP | No |
| Custom Hostnames / Cloudflare for SaaS | tenant domains for the workspace and the front door, with automatic TLS | Now + FD | M | 100 hostnames included, then $0.10 each; wildcard and apex are Enterprise | X25519MLKEM768 at the edge | Partial: `tenant-domains.mjs` routes them, but hostnames are attached by hand |
| Email Routing | inbound to support@ / abuse@ on mail.avarok.net | Now | S | free | sees mail plaintext | No |
| Email Sending | receipts, billing, magic links for door visitors | Now | S | Paid: 3k/mo, then $0.35 per 1k | sees mail plaintext: no secrets in mail | Planned (`deploy/profiles/production.toml:135`) |
| Logpush / Analytics Engine | per-door-call audit export and usage metering (`fanout_bytes`, door calls) | Now + FD | S | Workers trace Logpush is Paid; Analytics Engine billing announced, not yet active | metadata: keep CIDs out | No (an Analytics Engine dataset was proposed in `tenant-quotas.md`) |
| Snippets | tiny header fixes at the zone (e.g. strict headers on `/.well-known`) | Later | S | Pro 25, Business 50 | none | No |
| Load Balancing | health-steered choice between turn1/turn2 and wt-edges, and failover | Now | M | from $5/mo plus usage (price **unverified**) | carries ciphertext | No (the Worker steers by heartbeat today) |
| Argo Smart Routing | faster edge-to-origin for self-hosted origins | Later | S | about $5/mo + $0.10/GB (price **unverified**) | none | No |
| Web Analytics | privacy-first page analytics | Now | — | free | sees URLs: keep secrets out of paths | **Yes** (zone-injected beacon, CSP in `control/ui.mjs:27`) |
| Secrets Store | account-level secrets (TURN, wt-edge and Stripe keys) instead of per-Worker secrets; per-deployment secrets for the front door | Now + FD | S | open beta; pricing not stated | secrets never in repo or logs | No |
| Flagship | feature flags (MoQ leg, SFU caps, door rollouts) through a binding | Now | S | public beta; no price published | flag values only | No |
| AI Gateway | if Workers AI or third-party models are used: caching, logging, rate limits | FD (later) | S | free core | logs prompts unless disabled | No |
| Browser Rendering | the G-PROBE and PWA-installability probes after deploy, from Cloudflare | FD | S | Paid: 10 h included, then $0.09/h | public pages only | No |
| DNS / DNS-01 API | certificates for wt-edge and the agent's TLS | Now | — | included | none | **Yes** (`wt-edge-certs.yml`, `renew-agent-tls.yml`) |
| Cron Triggers | periodic control jobs | Now | — | included | none | **Yes** (wrangler.toml:211-212) |

**Plan upgrades the recommendations would need:**
- Workers for Platforms: a $25/mo subscription.
- WAF and rate-limiting counts beyond Free: at least Pro.
- Enterprise only: API Shield JWT validation, Bot Management, arbitrary Spectrum, and wildcard or
  apex custom hostnames. **None of them is needed by the recommendations below.**

## Recommended first three, now

1. **Realtime SFU (DataChannel mode) with SFrame-over-TreeKEM.** It lifts the 8/12 call cap and
   enables 1:many with no plaintext exposure. See `CLOUDFLARE-TRANSPORTS.md` S1-S4.
2. **Secrets Store + Flagship.** Small: move TURN, wt-edge and Stripe secrets to one audited store,
   and put the new transports behind flags so they ship dark and roll back without a deploy.
3. **Analytics Engine (or Logpush) for path and fan-out metering.** The baseline that
   `topology-design.md` §6 asks for, and the `fanout_bytes` reconciliation that SFU billing needs.

## Recommended first three, front door

1. **Workers for Platforms**: isolated serving of each workspace's site (PWA shell, SDK pages, assets) next to the door logic. No app code runs there; door calls cross the wall to bound in-wall nodes.
2. **R2 + Workflows**: signed release storage, and a durable validate → probe → promote deploy
   pipeline.
3. **WAF custom rules + rate limiting + API Shield schema validation** on the two door paths. Cheap
   zone-level layers in front of our own checks a to g.

## Sources

https://developers.cloudflare.com/realtime/sfu/platform/pricing/ ·
https://developers.cloudflare.com/moq/ ·
https://developers.cloudflare.com/realtime/turn/ ·
https://developers.cloudflare.com/workers/platform/pricing/ ·
https://developers.cloudflare.com/r2/pricing/ ·
https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/platform/pricing/ ·
https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/worker-isolation/ ·
https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/static-assets/ ·
https://developers.cloudflare.com/changelog/post/2026-04-13-containers-sandbox-ga/ ·
https://developers.cloudflare.com/changelog/post/2026-09-30-sandbox-sdk-1-0/ ·
https://www.cloudflare.com/plans/zero-trust-services/ ·
https://developers.cloudflare.com/spectrum/protocols-per-plan ·
https://developers.cloudflare.com/api-shield/plans/ ·
https://developers.cloudflare.com/ssl/client-certificates/ ·
https://developers.cloudflare.com/waf/custom-rules/ ·
https://developers.cloudflare.com/waf/rate-limiting-rules/ ·
https://developers.cloudflare.com/bots/plans/pro/ ·
https://developers.cloudflare.com/turnstile/plans/ ·
https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/ ·
https://developers.cloudflare.com/email-service/platform/pricing/ ·
https://developers.cloudflare.com/analytics/analytics-engine/pricing/ ·
https://developers.cloudflare.com/rules/snippets/ ·
https://developers.cloudflare.com/smart-shield/ ·
https://developers.cloudflare.com/secrets-store/ ·
https://developers.cloudflare.com/changelog/post/2026-05-26-public-beta/ ·
https://developers.cloudflare.com/ai-gateway/reference/pricing/ ·
https://developers.cloudflare.com/browser-rendering/pricing/ ·
https://developers.cloudflare.com/stream/pricing/ ·
https://developers.cloudflare.com/images/pricing/ ·
https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/
