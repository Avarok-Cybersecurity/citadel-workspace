# The front door: deploying a workspace's PWA or app to the outside, behind a wall

Status: design only, for owner review. Nothing here is built. Written on 2026-12-21 against
`origin/master` at 0820fb955. The diagram is [`WALL.txt`](WALL.txt), and its step numbers
(0 to 9) are used below. Platform facts are cited by URL; repo facts by `path:line`.

## 1. What it is, and how it relates to designs already agreed

The **front door** is the one place a workspace can publish a website, an app, or both to people
outside it. The workspace network sits behind a **wall**: members, agents, the workspace server and
P2P traffic. Exactly two ports face the WAN:

- the **pq-oauth door**, which authenticates outsiders and issues their credentials;
- the **I/O door**, which accepts authenticated, authorised calls into the deployed app, one
  "syscall" at a time.

This design builds on two existing ones rather than replacing them:

| Existing design | What the front door reuses | What the front door changes |
|---|---|---|
| Workspace endpoints, rev. 4 (`docs/plans/workspace-endpoints*.md`) | Workers for Platforms dispatch (D4); the signed format-2 manifest with `endpoints` and `site` blocks (D5); the reserved-path firewall; SDK-only pages and no customer JavaScript (D13); the gates G-RESERVED to G-KILL; the E0-E8 phasing | It adds the **whitelist**, the **PWA requirement**, a **second deploy target** and **non-member principals** |
| pq-oauth, frozen 2026-12-12 (`docs/contracts/pq-oauth/`) | Routes under `/.citadel/oauth/*`, PKCE with SHA3-256, opaque `cw*_` handles stored as SHA3-256, ML-DSA-65 ID tokens, PQ-DPoP, ML-DSA client assertions, pairwise `sub`, and the subset rule | Today it signs in **members** to outside apps. The front door also needs **outsiders** signing in to the workspace's own app, plus app-defined grants. That is a contract revision (open question Q3) |

## 2. Threat model

**Assets:**
- member keys and sessions;
- P2P, call, file and DM plaintext (never reachable from here);
- workspace data that an app is allowed to touch;
- the whitelist;
- the deploy channel;
- visitors' credentials;
- Avarok's domain reputation.

| Adversary | Can | Must not be able to |
|---|---|---|
| Anyone on the WAN | reach the two doors over TLS, and fetch the public PWA shell | reach a member, an agent, the kernel, or any route but the doors (I1); call an app op without a token (I2) |
| A whitelisted outsider who turns malicious | call the ops their scopes allow, at their rate | exceed those scopes, keep access after removal from the whitelist (checked live, step 4d), or replay another caller's request (DPoP) |
| A stolen access token | nothing: it is bound to the caller's ML-DSA key (PQ-DPoP) | be used without the private key; outlive 10 minutes |
| A member with `deploy-front-door` who turns malicious, or whose account is compromised | deploy content, and change whitelist entries if they also hold Q4's permission | ship JavaScript, password fields or look-alike branding (D13 pipeline, G-LOOKALIKE); widen an app's syscalls without a signed manifest change that is audited and reviewed |
| A malicious or buggy app handler | use its declared imports | reach member keys, other apps, the control plane or arbitrary hosts (WfP isolation, an outbound Worker egress allowlist, G-EGRESS) |
| Cloudflare as an honest-but-curious operator | see front-door HTTP traffic in the clear at the edge | see P2P, call or file plaintext (section 7 of `CLOUDFLARE-TRANSPORTS.md`) |
| A harvest-now-decrypt-later quantum attacker | record TLS | decrypt it: the edge uses X25519MLKEM768 (https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/). Edge certificates are still classical, so the I/O door **signs answers with ML-DSA-65** to give PQ authenticity |

**Invariants**, each to be enforced by a test with a negative control, as in the endpoints design:

- **I1:** only `/.citadel/oauth/*`, `/.citadel/io/*` and the static PWA shell are reachable from
  the WAN on a door host. Everything else returns 404. WebSocket upgrades to the workspace keep their
  existing Origin rule (G-WS-ORIGIN).
- **I2:** no app code runs before checks a to g of the I/O door pass.
- **I3:** an app never holds a member credential. Workspace data reaches it only through imports,
  and the kernel re-checks every one.
- **I4:** deploys and whitelist edits arrive only over a member's authenticated Citadel session,
  from inside. No WAN route can deploy.
- **I5, honesty:** front-door traffic is not end-to-end encrypted between an outsider and a member.
  It is PQ-hybrid TLS to the edge, and the edge runtime sees it. The UI says so at deploy time. For
  data that must stay sealed, use **inside execution** (section 6): the request body is sealed to
  the app's ML-KEM-1024 key, and only an agent inside the wall opens it.

## 3. Permission model

- **New permission `DeployFrontDoor`**, the owner's `deploy-front-door`. It is workspace-wide and
  allows creating, updating, pausing and deleting the front-door deployment. Recommendation: **it
  supersedes the endpoints design's proposed `EndpointManage`** (D12), so that one permission
  governs one surface (SSOT). It is added the way `ManageNetwork` was:
  - `citadel-workspace-types/src/structs.rs:119-234`: the enum, `ALL_VARIANTS`,
    `exhaustiveness_guard`, `has_permission`;
  - `src/roles.rs:146-177`: the seed roles;
  - the bindings and the `client-ts` mirror;
  - `tests/role_table.rs`;
  - `scripts/check-permission-parity.mjs`;
  - the UI labels and categories (`permissions-service/types.ts:85,121`, `permission-constants.ts:89`);
  - the kernel check, `holds_workspace_permission(actor, Permission::DeployFrontDoor)`, as at
    `kernel/workspace_turn/mod.rs:73`.
- **`ManageFrontDoorAccess`** (recommended, Q4): edits the whitelist. It is kept apart from
  deploying, so the person who ships code is not automatically the person who decides who may call
  it.
- **The whitelist** is a kernel-held list. A deployment starts with it **empty**: nobody outside can
  call anything until an entry is added. Each entry names a principal kind and a maximum scope set:

| Principal kind | How it proves itself at the pq-oauth door | Example |
|---|---|---|
| `CitadelIdentity { idfp }` | a fresh sign-in with their own workspace account, via "Sign in with Citadel" or pq-oauth's `identity` grant (portable identity fingerprint) | a partner's employee |
| `Workspace { canonical_domain, role? }` | as above, plus membership of that workspace, optionally with a role | "every member of partner.work.avarok.net" |
| `Visitor { handle }` | a door-local account with PQ factors (OPAQUE + ML-KEM password, passkey PRF), the same code as `docs/plans/pq-sign-in.md`, stored apart from members | a customer with no workspace (Q5) |
| `Service { client_id }` | a confidential client: ML-DSA-65 client assertion (`formats.md` §5) | a headless integration |
| `Anonymous` (off by default) | nothing; read-only scopes only; rate-limited by IP prefix | a public status page (Q6) |

- **Per-app scopes** are declared in the signed manifest (`site`/`endpoints` blocks, format 2):
  `scopes: [{ id: "orders.read", kind: "read" | "write", ops: [...] }]`.
- **Effective scopes** use pq-oauth's subset rule, computed at token issue and **again on every
  call**:
  `effective = consented ∩ whitelist_entry.max ∩ manifest.scopes`, and `∅` when the entry or the
  deployment is gone, paused or killed. Removing someone from the whitelist takes effect on their
  next call, not when their token expires.

## 4. The pq-oauth door (steps 1 to 3)

The door is the frozen pq-oauth contract, served for the front-door host, with three additions,
each a contract revision:

1. **Audience: the workspace's own app.** The issuer is the door host, and the client is the
   deployment's own first-party client (`cwa_…`, registered when it is deployed).
2. **Open grants.** Grant ids become `app:<scope_id>` from the manifest, alongside the closed
   member grants. The UI shows each scope's manifest description at consent.
3. **Non-member sign-in:** the `Visitor` and `Service` kinds above. A `Service` uses
   `grant_type=client_credentials` with the ML-DSA client assertion. It has no refresh token; it
   simply asserts again.

Unchanged and deliberately kept:
- an existing session can never approve (§2.3);
- attempts are single-use and bound to the client, origin and PKCE challenge;
- ID tokens are ML-DSA-65 JWS;
- refresh tokens are PQ-DPoP-bound and rotate, and reuse kills the family;
- handles are stored only as SHA3-256 hashes.

**One change of rule for this door:** access tokens (`cwt_`) are **also** DPoP-bound, not bearer.
The I/O door is a write path, so a leaked token must be useless on its own. The cost is one
ML-DSA-65 signature per call (3,309 bytes) and one verification in the Worker's wasm. Clients sign
with our wasm (`wasm32-unknown-unknown`), because browsers' WebCrypto has no ML-DSA.

## 5. The I/O door (steps 4 to 9)

```
POST https://<door>/.citadel/io/v1/<app>/<op>
Authorization: DPoP cwt_…
Citadel-DPoP: b64url( u64be(iat) ‖ jti[16] ‖ ML-DSA-65.Sign(sk, "citadel-io-v1" ‖ 0x00
              ‖ str16(method) ‖ str16(htu) ‖ u64be(iat) ‖ jti[16] ‖ SHA3-256(body)) )
Idempotency-Key: <b64url 16..64>          (required on write ops)
Content-Type: application/cbor | application/json
```

**Checks, in order**, each with its own reason code and each a gate test:
- **a.** reserved path, method, size (64 KiB by default, set per op in the manifest) and op
  schema (API Shield schema validation can run in front:
  https://developers.cloudflare.com/api-shield/plans/);
- **b.** token hash lookup, not revoked, not expired;
- **c.** DPoP: `|now − iat| ≤ 60 s`, the `jti` not seen before, the signature valid under the bound
  key;
- **d.** the whitelist entry still present;
- **e.** the op's scope is in the effective set;
- **f.** rate limits (below);
- **g.** idempotency: a repeated key returns the stored answer.

Then the runtime dispatches the call (step 6) with a `PublicCaller`, as in endpoints part 8.3,
extended with `principal_kind`. The handler never sees a raw credential.

**Answers** carry `Citadel-Signature: ML-DSA-65(door key, "citadel-io-answer-v1" ‖ call_id ‖
status ‖ SHA3-256(body))`. The door key is published at `/.well-known/citadel`. Headless clients
verify it, which gives post-quantum authenticity end to end even though the TLS certificate
signature is classical.

**Rate limiting and abuse controls**, in layers:

| Layer | Control |
|---|---|
| Zone | WAF custom rules on `/.citadel/io/*` (method, size, country if the owner wants it); one rate-limiting rule per IP (counts are plan-limited: Free 1, Pro 2, Business 5. https://developers.cloudflare.com/waf/rate-limiting-rules/) |
| Door | token buckets per principal, per app and per IP /64 or /24, held in the tenant DO (exact, consistent). Budgets per tier, from `billing/tiers.json` |
| pq-oauth door | the existing throttle (`citadel_user/src/auth/pq/throttle/`) and decoys for unknown users; Turnstile opt-in, off by default (existing owner decision); `MAX_CODE_FAILURES = 5` |
| Runtime | WfP custom limits on `cpuMs` and `subRequests` per call (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/custom-limits/); an outbound Worker as the egress allowlist |
| Operations | an audit log of every door call (principal, op, outcome, bytes); a kill switch per deployment, per workspace and global (G-KILL); an abuse-report link on every page (D13) |

## 6. Where the app runs, and deploy targets

**Execution placement**, declared per op in the manifest:
- **Edge** (default): the endpoints design's WfP user Worker. Generated by Avarok as a fixed shim
  plus the signed wasm, with no customer JavaScript.
- **Inside:** the call is sealed to the app's ML-KEM-1024 key and queued in the tenant DO. An agent
  that hosts the app (the existing executor, `citadel-workspace-executor/src/executor.rs:39`) picks
  it up over its Citadel session, runs it, and returns a sealed answer. The edge sees only
  ciphertext. If no agent is online, the call answers `503 inside_unavailable` with `Retry-After`.

**Deploy targets** (the wizard's last step):

| Target | What happens | State |
|---|---|---|
| **Workspace address** (default) | served at `https://<tenant>.work.avarok.net/` (endpoints D1). The dispatcher serves the PWA shell and the SDK pages; ops go to the WfP namespace | enabled |
| **Another server** | needs (a) a connection the workspace already has and (b) valid credentials for it. The kernel runs a **dry-run probe** before enabling it: authenticate, write and then delete a test object, check that DNS for the chosen host points at that server, and check TLS on 443. The bundle and the self-host door runtime (the endpoints firewall crate built native, E8) are pushed over that connection. Credentials sit in the kernel's secret store, sealed, and never reach the browser after entry (Q7) | enabled once the probe passes |
| **Vercel** | shown, greyed out: `aria-disabled="true"` with a "Coming soon!" tooltip on hover **and** on keyboard focus and tap, because a hover-only control is unreachable on touch devices | disabled |

## 7. Every site is a PWA: enforcement and the wizard

**The conflict to resolve first (Q1).** A PWA needs a service worker on a non-opaque origin.
Endpoints layer 1 serves every tenant-host document as an opaque, sandboxed origin, which forbids
one. And the tenant host also serves the pq-oauth consent pop-up (`/.citadel/authorize`), which
asks for credentials. A customer-controlled service worker scoped to `/` could intercept that
pop-up. **Recommendation:**
- the PWA shell is **generated by Avarok**: the manifest from the wizard, and one Avarok-signed
  service worker that precaches the signed bundle and **never handles `/.citadel/*` or
  `/.well-known/*`** (a gate test);
- customer content stays SDK-only (D13);
- the root document drops the `sandbox` CSP only after E5 has moved the security-key RP ID to
  `id.avarok.net`;
- arbitrary customer PWAs are allowed only on a separate, PSL-listed registrable domain, and only if
  the owner revisits D13.

**Enforcement:**
1. The build refuses a deployment without a valid manifest, the generated service worker and the
   required icons.
2. The dispatcher refuses to serve a release whose manifest hash does not match the signed one.
3. A post-deploy probe (like G-PROBE) checks installability in Chromium and WebKit.
4. Updates follow our own rule: **"update at most once"**. One prompt per new release, no banners
   after the update.

**Wizard fields**, all validated in the browser (Rust/wasm) and again by the pipeline:

| Group | Field | Validation |
|---|---|---|
| Identity | `name` (≤ 45), `short_name` (≤ 12), `description` (≤ 300), `lang`, `dir`, `id` | not a Citadel/Avarok mark or a near look-alike (G-LOOKALIKE); `id` is stable across releases |
| Launch | `start_url`, `scope`, `display` (standalone, minimal-ui, fullscreen), `orientation`, `display_override` | `start_url` lies inside `scope`; both are same-origin; never `/.citadel/` or `/.well-known/` |
| Colours | `theme_color`, `background_color` | hex only; the contrast of the generated splash text is at least 4.5:1 |
| Icons | one source (SVG, or PNG ≥ 1024²) generates 16, 32, 180 (apple-touch), 192, 512 and maskable 512, plus `favicon.ico` and `favicon.svg` | square; the maskable safe zone (inner 80%) has content; ≤ 1 MiB each; decoded in wasm, never by the server |
| Sharing | `og:title`, `og:description`, `og:image` (1200×630), `twitter:card` | image dimensions exact; PNG, JPEG or WebP; ≤ 5 MiB; metadata stripped |
| Store-like | `screenshots` (wide ≥ 1280×720, narrow), `categories`, `shortcuts` (≤ 4) | sizes and types as above; shortcut URLs inside `scope` |
| Legal | privacy policy URL, terms URL, contact | `https:` only; required when any non-`Anonymous` principal is whitelisted |
| Access | scopes from the manifest, the initial whitelist entries, `Anonymous` on or off | an empty whitelist is allowed (nobody gets in); `Anonymous` only with read-only scopes |
| Offline | offline page text, cache budget | ≤ 50 MiB precache; 25 MiB per file, 20k files per version (Workers static-asset limits, https://developers.cloudflare.com/workers/platform/limits/) |
| Target | workspace address, another server (connection + credentials + probe), Vercel (disabled) | the probe passes before Deploy is enabled |

## 8. Phasing

The front door slots into the endpoints plan rather than running beside it.

| Step | Work | Gates |
|---|---|---|
| F0 | E0 hardening (already implemented); `DeployFrontDoor` + `ManageFrontDoorAccess` + the whitelist in the kernel, with nothing yet exposed | permission parity, kernel unit tests |
| F1 | E1-E3 as planned, plus the I/O door's checks a-g and signed answers, on Avarok's demo tenant | G-RESERVED, G-ALLOWLIST, G-ADDED, new G-IO-ORDER (each check refuses alone), G-DPOP-REPLAY |
| F2 | pq-oauth revision: door audience, `app:` grants, DPoP-bound access tokens, `Service` principals (headless) | the e2e harness `deploy/tenant-worker/e2e-pq-oauth/` extended |
| F3 | E5 (RP ID to `id.avarok.net`), then the Avarok-built PWA shell and the wizard | G-RP-SCOPE, new G-SW-RESERVED (the service worker never sees `/.citadel/*`), G-PWA-INSTALL |
| F4 | `Visitor` principals; inside execution (sealed); the "another server" target | G-VISITOR-SIGNIN, a sealed-call test proving the edge sees ciphertext only |
| F5 | Vercel and custom domains (Cloudflare for SaaS) | the same gates on each host |

## 9. Open questions for the owner

- **Q1, PWA versus D13 and layer 1:** is an Avarok-generated PWA shell with SDK-only content enough?
  Or must customers ship arbitrary PWAs? That needs a separate PSL-listed domain and revisiting D13.
- **Q2, the default address:** the root of `<tenant>.work.avarok.net` (D1), or a dedicated
  `<tenant>.<door-domain>`? The latter isolates cookies and service workers by site.
- **Q3, the pq-oauth contract:** may the frozen contract be revised (door audience, `app:` grants,
  DPoP-bound access tokens, client credentials)? Or should the door be a sibling contract?
- **Q4:** a separate `ManageFrontDoorAccess` for the whitelist, or one permission for both?
- **Q5:** may outsiders without any Citadel account hold `Visitor` accounts on a door? Or must every
  outsider have a workspace account somewhere?
- **Q6:** is `Anonymous` read-only access allowed at all? It would make public sites possible, but
  "starts with a whitelist" suggests not.
- **Q7, "another server":** which connections count? SSH, the executor's transports
  (`citadel-workspace-executor/src/remote.rs:27`), or workspace relays? And may its credentials be
  stored in the kernel?
- **Q8:** do front-door calls count against `relay_gb` and the tier's request budget, or get their
  own add-on, as endpoints D7 proposed?
- **Q9:** should the endpoints design be renamed "front door", with this document becoming its
  part 10?
