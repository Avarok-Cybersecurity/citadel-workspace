# The front door: publishing a workspace's PWA to the outside, behind a wall

Status: design only, for owner review. Nothing here is built. Written on 2026-12-21 against
`origin/master` at 0820fb955. Revision 2 (same day) applies the owner's correction:

> Citadel Apps are *internal*, i.e. the back side of the workspace. Citadel Apps do NOT touch the
> front door. However, they can be set up to handle requests from the inside when the app is
> installed on an authorised node/person.

The diagram is [`WALL.txt`](WALL.txt), and its step numbers (0 to 11) are used below. Platform
facts are cited by URL; repo facts by `path:line`.

## 1. What it is, and how it relates to designs already agreed

The **front door** is the one place a workspace can publish a website to people outside it. The
**wall** hides everything else: members, their nodes and agents, the workspace server, P2P traffic
and every **Citadel App**. Exactly two ports face the WAN:

- the **pq-oauth door**, which authenticates outsiders and issues their credentials;
- the **I/O door**, which accepts authenticated, authorised calls, one "syscall" at a time.

**Two sides, never mixed:**

| Front side (the front door) | Back side (inside the wall) |
|---|---|
| The deployed PWA or site: an Avarok-generated shell, SDK pages and assets | Citadel Apps, installed on members' nodes, in the unchanged app sandbox |
| The door logic: pq-oauth, I/O checks a to g, signed answers | The workspace server: permissions, whitelist, bindings, audit log, routing |
| Runs on Cloudflare (the tenant Worker plus Workers for Platforms for site isolation) | Runs on members' agents and nodes, and in the tenant DO kernel |
| **Never runs app code** | **Never faces the WAN** |

An I/O door call that passes the checks **crosses the wall inward as a sealed request**. A Citadel
App on an **authorised node**, explicitly bound to that operation, handles it as an internal
request (section 6).

This design builds on two existing ones:

| Existing design | What the front door reuses | What the front door changes |
|---|---|---|
| Workspace endpoints, rev. 4 (`docs/plans/workspace-endpoints*.md`) | Workers for Platforms for serving the site (D4); the signed `site` manifest block (D5); the reserved-path firewall; SDK-only pages and no customer JavaScript (D13); gates G-RESERVED, G-ALLOWLIST, G-ADDED, G-PROBE and G-KILL; the E0-E8 phasing | **Endpoint handlers no longer run at the edge.** The endpoints design's "customer code runs in a WfP user Worker" (part 3) is replaced by inward routing to bound in-wall apps. It adds the **whitelist**, the **PWA requirement**, **bindings**, a **second deploy target** and **non-member principals** |
| pq-oauth, frozen 2026-12-12 (`docs/contracts/pq-oauth/`) | Routes under `/.citadel/oauth/*`, PKCE with SHA3-256, `cw*_` handles stored as SHA3-256, ML-DSA-65 ID tokens, PQ-DPoP, ML-DSA client assertions, pairwise `sub`, and the subset rule | Today it signs in **members** to outside apps. The door also signs in **outsiders** to the workspace's own site, with operation-defined grants: a contract revision (Q3) |
| Citadel Apps internal HTTP (`ihttp`, `citadel-app-sdk/src/ihttp/mod.rs:124`) | `serve(routes, on, handler)`, `Request`/`ResponseWriter`, and the install-grant model (`AppInstallAllowInternalServe`, `citadel-workspace-types/src/structs.rs:216`) | A third serving plane, `door`, beside `relay` and `p2p`, and a new install grant (section 6.1) |

## 2. Threat model

**Assets:**
- member keys and sessions;
- P2P, call, file and DM plaintext;
- workspace data that a bound app may touch;
- the whitelist and the bindings;
- the deploy channel;
- visitors' credentials;
- Avarok's domain reputation.

| Adversary | Can | Must not be able to |
|---|---|---|
| Anyone on the WAN | reach the two doors over TLS, and fetch the public PWA shell | reach a member, a node, an app or the kernel (I1); reach a bound app without a token (I2) |
| A whitelisted outsider who turns malicious | call the operations their scopes allow, at their rate | exceed those scopes, keep access after removal (checked live, step 4d), replay a request (DPoP), or learn which node handled a call |
| A stolen access token | nothing: it is bound to the caller's ML-DSA key (PQ-DPoP) | be used without the private key; outlive 10 minutes |
| A member with `deploy-front-door` who turns malicious | deploy a site, propose bindings | bind someone else's node without that node owner's consent (6.2); ship JavaScript or look-alike pages (D13, G-LOOKALIKE) |
| A compromised bound node or app | answer the calls bound to it, through its granted imports | receive calls for operations it is not bound to; read other bindings' calls (each call is sealed to its handler's key); reach the WAN (the app sandbox has no network beyond its granted imports) |
| The front-door runtime or Cloudflare (honest but curious) | see site traffic; see door-sealed call bodies **only** in default mode (I5) | see bodies of caller-sealed calls; see P2P, call or file plaintext; run app code (I3) |
| A harvest-now-decrypt-later quantum attacker | record TLS and the inward hop | decrypt either: the edge uses X25519MLKEM768 (https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/), and the inward envelope is ML-KEM-1024. Edge certificates are classical, so the I/O door **signs answers with ML-DSA-65** |

**Invariants**, each enforced by a test with a negative control:

- **I1:** only `/.citadel/oauth/*`, `/.citadel/io/*` and the static PWA shell are reachable from
  the WAN on a door host; everything else returns 404.
- **I2:** no call crosses the wall before checks a to g pass, and the workspace server re-checks
  scope and binding before it routes.
- **I3:** no Citadel App, and no app wasm, runs in the front-door runtime or on Cloudflare's edge.
  The front side serves the site and runs the door. A build-time gate (G-NO-EDGE-APP) refuses a
  front-door bundle that contains an app module.
- **I4:** deploys, whitelist edits and bindings arrive only over a member's authenticated Citadel
  session, from inside.
- **I5, honesty:** in **door-sealed** mode (the default) the door sees a call's body, as TLS
  termination requires, and seals it at once to the handling node. In **caller-sealed** mode (opt-in
  per operation) the caller seals the body to the handler set's ML-KEM-1024 key, and nothing on the
  front side ever sees plaintext. The wizard states which mode each operation uses.

## 3. Permission model

- **New permission `DeployFrontDoor`**, the owner's `deploy-front-door`. It is workspace-wide and
  covers creating, updating, pausing and deleting the site, declaring its operations, and
  **proposing** bindings. Recommendation: it supersedes the endpoints design's `EndpointManage`
  (D12), so one permission governs one surface. It is added as `ManageNetwork` was:
  - `citadel-workspace-types/src/structs.rs:119-234`: the enum, `ALL_VARIANTS`,
    `exhaustiveness_guard`, `has_permission`;
  - `src/roles.rs:146-177`: the seed roles;
  - the bindings and the `client-ts` mirror;
  - `tests/role_table.rs`;
  - `scripts/check-permission-parity.mjs`;
  - the UI labels (`permissions-service/types.ts:85,121`, `permission-constants.ts:89`);
  - the kernel check, `holds_workspace_permission(actor, Permission::DeployFrontDoor)`, as at
    `kernel/workspace_turn/mod.rs:73`.
- **New install grant `AppInstallAllowDoorServe`**, a sibling of `AppInstallAllowInternalServe`
  (`structs.rs:216`): "let an app on this node serve front-door operations". It is required, together
  with `AppInstall`, from the **node owner** who accepts a binding.
- **`ManageFrontDoorAccess`** (recommended, Q4) edits the whitelist, so the person who ships the
  site does not automatically decide who may call it.
- **The whitelist** is kernel-held and **starts empty**:

| Principal kind | How it proves itself at the pq-oauth door | Example |
|---|---|---|
| `CitadelIdentity { idfp }` | a fresh sign-in with their own workspace account ("Sign in with Citadel" / pq-oauth `identity` grant) | a partner's employee |
| `Workspace { canonical_domain, role? }` | as above, plus membership of that workspace | "every member of partner.work.avarok.net" |
| `Visitor { handle }` | a door-local account with PQ factors (OPAQUE + ML-KEM, passkey PRF; `docs/plans/pq-sign-in.md`), stored apart from members | a customer with no workspace (Q5) |
| `Service { client_id }` | a confidential client: ML-DSA-65 client assertion (`formats.md` §5) | a headless integration |
| `Anonymous` (off by default) | nothing; read-only operations only; rate-limited by IP prefix | a public status feed (Q6) |

- **Operations and scopes** are declared in the signed site manifest:
  `ops: [{ id: "orders.create", scope: "orders.write", kind: "write", sealing: "door" | "caller",
  max_body: 65536, on_offline: ... }]`.
- **Effective scopes** use pq-oauth's subset rule at token issue **and on every call**:
  `effective = consented ∩ whitelist_entry.max ∩ manifest.scopes`. It is `∅` when the entry or the
  deployment is gone, paused or killed.

## 4. The pq-oauth door (steps 1 to 3)

The frozen pq-oauth contract, served for the door host, with three revisions:

1. **Audience:** the deployment's own first-party client (`cwa_…`, registered when the site is
   deployed).
2. **Open grants:** `op:<scope>` from the manifest, beside the closed member grants. Consent shows
   each scope's description.
3. **Non-member sign-in:** `Visitor` and `Service`. A `Service` uses
   `grant_type=client_credentials` with an ML-DSA client assertion.

**Kept unchanged:**
- an existing session can never approve (§2.3);
- attempts are single-use and bound to the client, origin and PKCE challenge;
- ID tokens are ML-DSA-65 JWS;
- refresh tokens are PQ-DPoP-bound and rotate, and reuse kills the family.

**One change of rule:** access tokens (`cwt_`) are also DPoP-bound. Each call costs one ML-DSA-65
signature, made by our wasm because WebCrypto has no ML-DSA.

## 5. The I/O door (steps 4 to 5, and 11)

```
POST https://<door>/.citadel/io/v1/<op>
Authorization: DPoP cwt_…
Citadel-DPoP: b64url( u64be(iat) ‖ jti[16] ‖ ML-DSA-65.Sign(sk, "citadel-io-v1" ‖ 0x00
              ‖ str16(method) ‖ str16(htu) ‖ u64be(iat) ‖ jti[16] ‖ SHA3-256(body)) )
Idempotency-Key: <b64url 16..64>          (required on write operations)
Content-Type: application/cbor | application/json | application/citadel-sealed (caller-sealed)
```

**Checks, in order**, each with its own reason code and its own gate test:
- **a.** reserved path, method, size (the operation's `max_body`) and schema. API Shield schema
  validation can run in front (https://developers.cloudflare.com/api-shield/plans/); caller-sealed
  bodies get a size check only.
- **b.** token hash lookup: not revoked, not expired.
- **c.** DPoP: `|now − iat| ≤ 60 s`, `jti` unseen, signature valid under the bound key.
- **d.** the whitelist entry is still present.
- **e.** the operation's scope is in the effective set.
- **f.** rate limits.
- **g.** idempotency: a repeated key returns the stored answer.

The door then seals the call (6.4) and hands it inward (step 5). **The door never executes the
operation.**

**Answers** (step 11) carry `Citadel-Signature: ML-DSA-65(door key, "citadel-io-answer-v1" ‖
call_id ‖ status ‖ SHA3-256(body))`. The door key is published at `/.well-known/citadel`.

**Rate limiting and abuse controls:**

| Layer | Control |
|---|---|
| Zone | WAF custom rules on `/.citadel/io/*`; one rate-limiting rule per IP (Free 1, Pro 2, Business 5. https://developers.cloudflare.com/waf/rate-limiting-rules/) |
| Door | token buckets per principal, per operation and per IP /64 or /24, held in the tenant DO; budgets per tier |
| pq-oauth door | the existing throttle (`citadel_user/src/auth/pq/throttle/`) and decoys; Turnstile opt-in, off by default; `MAX_CODE_FAILURES = 5` |
| Inward | a per-binding concurrency cap and queue bound (6.3), so outsiders cannot flood a member's node; the node owner can pause their binding at any time |
| Operations | an audit log of every call (principal, op, handler node, outcome, bytes, latency); kill switches per operation, per deployment, per workspace and global (G-KILL); an abuse link on every page |

## 6. Inside the wall: bindings and inward routing (steps 6 to 10)

### 6.1 What the app sees

The app serves door operations through the existing `ihttp` shape, with no new imports:
- `ServeOn` (`citadel-app-sdk-types/src/calls/ihttp.rs:51`, today `{ relay, p2p }`, both required)
  gains a required `door: bool`. There is no default, so every server states it.
- The caller arrives as a new `Via::Door` variant carrying `DoorCaller { principal_kind,
  pairwise_sub, scopes, op, call_id, deadline }`. There is no username or CID, and no raw token or
  key.
- To the app it is an ordinary internal request. **The sandbox ABI is unchanged**: no DOM, GPU or
  network beyond the app's granted imports. An app that does not hold `AppInstallAllowDoorServe` on
  that node never receives a door call, and `serve` with `door: true` is refused at install.

### 6.2 The binding: which node handles which operation, and who decides

```
DoorBinding {
  op:        OpId,                         // from the signed site manifest
  handlers:  Vec<Handler>,                 // 1..=8, ordered
  policy:    Failover | Spread,            // first online, or least-loaded among online
  offline:   Refuse | Queue { ttl_s: 60..=900, max: 1..=1000 },   // required, no default
  status:    Proposed | Active | Paused | Revoked,
}
Handler { member_cid: u64, node_id: NodeId, app_id: AppId, install_id: InstallId,
          release_hash: [u8; 32], kem_pk: MlKem1024Pk, sig_pk: MlDsa65Pk, max_inflight: u16 }
```

**Who may make it.** The options:

| Option | Rule | Strength | Weakness |
|---|---|---|---|
| **A (recommended): two-key** | a `DeployFrontDoor` holder **proposes** (op → node, app); the **node's owner accepts on that node**, holding `AppInstall` + `AppInstallAllowDoorServe`; acceptance generates the handler keys on the node | no one can turn another person's device into a public endpoint; whoever ships the site cannot silently pick the handler | two people for each binding, unless one person holds both permissions |
| B: one admin | a holder of `DeployFrontDoor` + `AppManage` binds any node directly | fast | a member's device becomes WAN-facing without their consent |
| C: self-bind only | a node owner binds only their own nodes, needing both permissions | simple | a site owner cannot assign a service account or shared node |

Under A, one person holding both permissions binds their own node in one step. **Shared nodes** (a
headless workspace agent run as a service account) are bound by whoever administers that account.

**Pinning.** A binding names the app's `release_hash`. An app update suspends the binding
(`Paused`) until the node owner re-accepts, so a new release cannot inherit WAN exposure. Removing
the app, revoking the grant, or removing the member revokes the binding at once.

### 6.3 Routing a call to an online authorised node

1. **Step 6:** the tenant DO (workspace server) re-checks the effective scope, the deployment
   status and the binding (`Active`, handler grant still held), and writes the audit entry.
2. The DO knows which nodes are online from their live Citadel sessions. It picks a handler by
   `policy`, skipping any at `max_inflight`.
3. **Step 7:** it sends the sealed envelope over that node's **existing Citadel session**. The
   node's agent opens it and delivers it to the app (step 8) through `ihttp` with `Via::Door`.
4. **No handler online:**
   - `Refuse` answers `503 handler_unavailable` with `Retry-After`. This is the default the wizard
     suggests for reads.
   - `Queue` stores the sealed envelope in DO storage (bounded by `max`, expiring after `ttl_s`).
     The door answers `202 { call_id }`, and the caller polls
     `GET /.citadel/io/v1/calls/<call_id>`, with the same principal and DPoP.
   - Writes that queue must carry an Idempotency-Key, so a retry after expiry cannot apply twice.
5. **Deadline:** a call not answered by `deadline` (5 s by default per operation, at most 30 s) is
   reassigned once to the next handler (only if it is read-only or idempotent), then answers `504`.

### 6.4 Sealing from the door to the node, and the answer's return

- **Door-sealed (default):** the door generates an ephemeral ML-KEM-1024 keypair for this call and
  produces `env = Seal(handler.kem_pk, header ‖ body ‖ eph_pk)`, using the HPKE-style ML-KEM-1024 +
  ChaCha20-Poly1305 seal that `citadel_treekem/src/crypto.rs` already implements. It signs the
  envelope with the door's ML-DSA-65 key. When `policy` lists several handlers, the body is sealed
  once and the content key is wrapped to each.
- **Caller-sealed (opt-in):** the caller fetches the operation's handler-set keys from
  `/.citadel/io/v1/<op>/keys` (signed by the door) and seals the body itself. The door checks only
  the size and the authorisation; it adds the authorised header but cannot read the body.
- **The clear header**, `{call_id, op, principal_kind, pairwise_sub, scopes, deadline}`, is what the
  workspace server needs to re-check and route. It is authenticated as AEAD associated data, so the
  node detects any change.
- **The answer** (steps 9 and 10) is sealed by the node to `eph_pk` (or to the caller's key in
  caller-sealed mode) and signed with the handler's `sig_pk`. The door verifies that signature
  against the binding before re-signing for the outside (step 11). An answer from a node not in
  the binding is dropped and audited.
- **Hop security:** the inward hop rides the node's Citadel session, which is post-quantum per pair.
  The envelope adds end-to-end confidentiality from the door (or the caller) to the one node, so the
  DO routes ciphertext as it does for P2P today (`raw_primary_packet.rs:231`).

## 7. Every site is a PWA: enforcement and the wizard

**The conflict to resolve first (Q1).** A PWA needs a service worker on a non-opaque origin.
Endpoints layer 1 serves tenant-host documents as opaque, sandboxed origins, and the same host
serves the pq-oauth consent pop-up (`/.citadel/authorize`). A customer-controlled service worker
scoped to `/` could intercept that pop-up. **Recommendation:**
- the PWA shell is **generated by Avarok**: the manifest from the wizard, and one Avarok-signed
  service worker that **never handles `/.citadel/*` or `/.well-known/*`** (gate G-SW-RESERVED);
- page content stays SDK-only (D13);
- the root document drops the `sandbox` CSP only after E5 has moved the security-key RP ID to
  `id.avarok.net`.

**Enforcement:** the build refuses a site without a valid manifest, the generated service worker
and the required icons. The dispatcher serves only the signed release hash. A post-deploy probe
checks installability in Chromium and WebKit. Updates follow "update at most once".

**Wizard fields**, validated in the browser (Rust/wasm) and again by the pipeline:

| Group | Field | Validation |
|---|---|---|
| Identity | `name` (≤ 45), `short_name` (≤ 12), `description` (≤ 300), `lang`, `dir`, `id` | not a Citadel/Avarok mark or look-alike (G-LOOKALIKE); `id` stable across releases |
| Launch | `start_url`, `scope`, `display`, `orientation`, `display_override` | `start_url` inside `scope`; same-origin; never `/.citadel/` or `/.well-known/` |
| Colours | `theme_color`, `background_color` | hex; splash text contrast ≥ 4.5:1 |
| Icons | one source (SVG, or PNG ≥ 1024²) generates 16, 32, 180, 192, 512, maskable 512, `favicon.ico`, `favicon.svg` | square; maskable safe zone (inner 80%) has content; ≤ 1 MiB each; decoded in wasm |
| Sharing | `og:title`, `og:description`, `og:image` (1200×630), `twitter:card` | exact dimensions; PNG, JPEG or WebP; ≤ 5 MiB; metadata stripped |
| Store-like | `screenshots` (wide ≥ 1280×720, narrow), `categories`, `shortcuts` (≤ 4) | shortcut URLs inside `scope` |
| Legal | privacy policy URL, terms URL, contact | `https:` only; required when any non-`Anonymous` principal is whitelisted |
| Operations | each operation's id, scope, kind, `max_body`, `sealing`, `offline` policy, deadline | every operation needs at least a **proposed** binding before deploy, and an **active** one before it answers anything other than 503 |
| Handlers | per operation: propose node(s) and app(s) (6.2); shows each node owner's acceptance state | the proposal goes to the node owner's inbox; nothing is bound until accepted |
| Access | initial whitelist entries, `Anonymous` on or off | an empty whitelist is allowed; `Anonymous` only with read-only operations |
| Offline | offline page text, cache budget | ≤ 50 MiB precache; 25 MiB per file, 20k files per version (https://developers.cloudflare.com/workers/platform/limits/) |
| Target | workspace address, another server, Vercel (disabled) | the probe passes before Deploy is enabled |

**Deploy targets** (only the site and the door move; apps stay inside):

| Target | What happens | State |
|---|---|---|
| **Workspace address** (default) | served at `https://<tenant>.work.avarok.net/` (endpoints D1) | enabled |
| **Another server** | needs a connection the workspace already has and valid credentials. A kernel dry-run probe authenticates, writes and deletes a test object, and checks DNS and TLS on 443. The site plus the self-host door runtime (the endpoints firewall crate built native, E8) are pushed over that connection. Inward calls still route through the workspace server to bound nodes. Credentials are sealed in the kernel's secret store (Q7) | enabled once the probe passes |
| **Vercel** | greyed out: `aria-disabled="true"` with a "Coming soon!" tooltip on hover **and** on keyboard focus and tap (hover-only controls are unreachable on touch) | disabled |

## 8. Phasing

| Step | Work | Gates |
|---|---|---|
| F0 | E0 hardening (done); `DeployFrontDoor`, `AppInstallAllowDoorServe`, `ManageFrontDoorAccess`, the whitelist and `DoorBinding` in the kernel, with nothing exposed | permission parity; kernel unit tests for 6.2 (proposal without acceptance binds nothing; an app update pauses) |
| F1 | `ServeOn.door` + `Via::Door` in the SDK (ABI minor, no new imports); agent delivery of sealed envelopes; `citadel endpoints dev` drives door calls locally | G-ENVELOPE (a tampered header fails to open; an answer from an unbound node is dropped) |
| F2 | the I/O door: checks a-g, routing, Refuse/Queue, signed answers, on Avarok's demo tenant | G-IO-ORDER (each check refuses alone), G-DPOP-REPLAY, G-NO-EDGE-APP, G-RESERVED, G-KILL |
| F3 | pq-oauth revision: door audience, `op:` grants, DPoP-bound access tokens, `Service` principals | `deploy/tenant-worker/e2e-pq-oauth/` extended |
| F4 | E5 (RP ID to `id.avarok.net`), then the Avarok-built PWA shell and the wizard | G-RP-SCOPE, G-SW-RESERVED, G-PWA-INSTALL |
| F5 | `Visitor` principals, caller-sealed mode, the "another server" target | G-VISITOR-SIGNIN, a caller-sealed test proving the front side sees ciphertext only |
| F6 | Vercel and custom domains (Cloudflare for SaaS) | the same gates on each host |

## 9. Open questions for the owner

- **Q1, PWA versus D13 and layer 1:** is an Avarok-generated PWA shell with SDK-only content enough?
  Or must arbitrary PWAs be allowed (a separate PSL-listed domain, and revisiting D13)?
- **Q2, the default address:** the root of `<tenant>.work.avarok.net` (D1), or a dedicated
  `<tenant>.<door-domain>`?
- **Q3, the pq-oauth contract:** may the frozen contract be revised (door audience, `op:` grants,
  DPoP-bound access tokens, client credentials), or should the door get a sibling contract?
- **Q4:** a separate `ManageFrontDoorAccess` for the whitelist, or one permission for both?
- **Q5:** may outsiders without any Citadel account hold `Visitor` accounts on a door?
- **Q6:** is `Anonymous` read-only access allowed at all?
- **Q7, "another server":** which connections count (SSH, the executor's transports,
  `citadel-workspace-executor/src/remote.rs:27`, workspace relays), and may their credentials be
  stored in the kernel?
- **Q8:** do door calls count against `relay_gb` and the tier's budget, or get their own add-on?
- **Q9, the binding rule:** option A (propose plus the node owner's acceptance), B (one admin) or C
  (self-bind only)? And when nobody is online, should the default be Refuse for everything, or
  Queue for writes?
- **Q10:** should the parts of the endpoints design that put handlers in Workers for Platforms be
  formally superseded by this design, with the endpoints design renamed "front door"?
