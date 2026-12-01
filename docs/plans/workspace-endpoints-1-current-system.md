# Part 1: what exists, and what must be protected

Every claim here was read on `origin/master` at 0ec2fef8 unless another ref is named. SDK paths are
in the `citadel-internal-service` submodule at af865256 (`apps/sdk-fixtures/sdk/*` are symlinks
into it).

## 1.1 The tenant Worker is the control plane

- **One Worker, two faces.** `deploy/tenant-worker/wrangler.toml:29-32` routes both
  `work.avarok.net/*` and `*.work.avarok.net/*` to the Worker `citadel-tenant`.
  `control/dispatch.mjs:1-10` describes it: the bare host is the control plane (`/api/*`, the UI),
  `<slug>.work.avarok.net` is that tenant's Durable Object.
- **It holds everything that matters.** The `WORKSPACE_V2` Durable Object binding
  (`wrangler.toml:50-52`; `dispatch.mjs:35`), the D1 database `CONTROL_DB` (`wrangler.toml:160-166`;
  read by every store in `dispatch.mjs:38-55`), the 15-minute usage monitor
  (`wrangler.toml:158`), and secrets including the Stripe key, the control host's server key seed
  and the TURN key (`wrangler.toml:105-121`, comments).
- **Consequence:** customer code must never be a module, a route or a binding of this Worker. A
  `run_worker_first` Worker (`wrangler.toml:44`) that `import`ed or `eval`ed customer code would hand
  it `env` with all of the above.

## 1.2 What a workspace's domain serves today

- `stealth.work.avarok.net` is **not a web page**. A tenant host answers a WebSocket upgrade and
  `GET /.well-known/citadel`, and every other request gets `426` before the registry is read
  (`dispatch.mjs:104-108`; `control/http.mjs:29-34`: "A tenant host serves one thing, the
  workspace's WebSocket").
- The UI lives on `work.avarok.net`; a member joins a workspace by naming its server address, and an
  invite link is `https://work.avarok.net/?join=1&server=<host>`
  (`citadel-workspaces/src/lib/invite-link.ts:12-15`).
- A tenant may attach a **custom domain**; the registry row is the record and routing the domain's
  traffic to the Worker "is the operator's step" (`control/tenant-domains.mjs:56-70`;
  `dispatch.mjs:92-97`). Custom domains of the control plane's own names are refused
  (`tenant-domains.mjs:49`).

So the workspace's HTTP namespace is empty today. That makes `stealth.work.avarok.net/x/...`
*routable*. Part 4 shows what it takes to make it *safe*, which the owner's D1 requires.

## 1.3 What every `*.work.avarok.net` origin can reach

- **WebAuthn relying party.** Security keys are scoped to `work.avarok.net` for every tenant
  (`wrangler.toml:86-90`, `PQ_SECURITY_KEY_RP_ID`), and the UI uses that RP ID on the control host
  and on any host under it (`citadel-workspaces/src/lib/passkey/rp-id.ts:11-16`).
- **PRF.** The browser authenticator requests the PRF extension at enrolment and sign-in
  (`citadel-workspaces/src/lib/passkey/browser-authenticator.ts:26`, `:40`, `:92-99`); PRF outputs
  feed post-quantum key factors.
- **Browsers let any origin use an RP ID that is a domain suffix of it**: "The browser verifies that
  `rpId` matches the relying party's origin or is a domain suffix of the relying party's origin"
  (https://developer.mozilla.org/en-US/docs/Web/API/PublicKeyCredentialRequestOptions).
- **Same site.** A site is the registrable domain (eTLD+1); `avarok.net` is the registrable domain of
  every one of these hosts, so all are same-site with the UI and the control API
  (https://developer.mozilla.org/en-US/docs/Glossary/Site). `SameSite` cookies give no separation.
- **HSTS** `includeSubDomains` is sent by the UI (`control/ui.mjs:66`): harmless, noted for
  completeness.
- **What does protect the control API**: it accepts JSON only from an exact `Origin` allowlist
  (`control/http.mjs:174-182`, `ALLOWED_ORIGINS` in `wrangler.toml`), so a sibling host cannot post
  to it. Its UI CSP is `default-src 'self'`, `connect-src 'self'` + the loopback agent +
  analytics, `frame-ancestors 'none'` (`control/ui.mjs:45-61`).
- No production code sets a cookie with a `Domain` attribute (no match for `Domain=` or `SameSite`
  in `deploy/tenant-worker` or `citadel-workspaces/src`), so there is no cookie to steal today;
  cookie tossing onto `work.avarok.net` would still be possible from a sibling.

## 1.4 The app platform endpoints build on

- **Manifest**: `citadel-workspace-types/src/apps_manifest.rs:26-27`, `deny_unknown_fields`, so a
  new `endpoints` block needs a new manifest format (encapsulation part 3, lines 16-17).
  Capabilities are a list of `{cap, why, optional, ...}` (`apps_manifest.rs:133-134`;
  example `apps/first-party/synchronized-work/manifest.json`).
- **ABI**: `citadel-app-abi-1`, import namespace `citadel_app_abi_1`, `ABI_MINOR = 1`
  (`citadel-internal-service/citadel-app-sdk-types/src/abi.rs:23-31`). It is **event-driven, not blocking**: a call answers a
  reply handle, and the host later delivers `ReplyReady` through `app_event` ("A browser worker
  cannot block on a port", `abi.rs:9-15`). This is what lets the same module run in a Workers
  isolate, which cannot block either.
- **Internal HTTP**: `ihttp::serve(routes, on: ServeOn, handler)` with `Request { caller, method,
  path, query, headers, body }` (`citadel-internal-service/citadel-app-sdk/src/ihttp/mod.rs:28-38`, `:124-128`). `ServeOn`
  is `{relay, p2p}` and `Caller` is `{username, cid, app_id, install_id, via}`
  (`citadel-internal-service/citadel-app-sdk-types/src/calls/ihttp.rs:51-63`). The kernel relays and rate-limits it
  (`citadel-workspace-server-kernel/src/kernel/apps/ihttp_relay.rs:58`). Its design: routes are
  method+path patterns, at most 64 per app, identity is the session's and never asserted by the app,
  no bearer tokens (`citadel-apps-and-coupons-design-r2.md:83-101`).
- **Egress policy**: `net.server` + `hosts`, decided by the pure crate `citadel-app-net-policy`
  (https only, exact hosts, private ranges denied, redirects re-decided, size and time caps)
  (`citadel-apps-and-coupons-design-r2.md:64-66`, `:79`).
- **A native ABI host exists**: the fixtures harness implements `citadel_app_abi_1` on wasmi
  (`apps/sdk-fixtures/harness/Cargo.toml:2`, `:19`). The kernel embeds first-party bundles but does
  not execute them (`citadel-workspace-server-kernel/src/kernel/apps/first_party_bundles.rs:1-8`).
- **Signing**: ML-DSA-65, domain `citadel-app-v1\0`, signer tool `apps/first-party/signer`, kernel
  pins the publisher key at install (encapsulation part 3, lines 3-10 and 40-43).

## 1.5 Identity a non-member could use

"Sign in with Citadel" exists on the control host: a client is allowlisted with exact return
URLs (`control/sign-in-clients.mjs:9-24`), and the issuer hands back an assertion signed with
`work.avarok.net`'s server key whose subject is the key the person proved
(`control/sign-in-issuer.mjs:1-8`). Part 8 uses it for member and customer identity.

## 1.6 Billing as it is

- **SSOT**: `billing/tiers.json` (tiers, `addons` at line 70, `metered` at line 171 with
  `relay-overage` at 174). `control/addons.mjs:1-25`: "a new add-on is a tiers.json entry plus one
  line here".
- **Metering**: the tenant object measures absolute per-period totals (`control/meter.mjs:1-25`);
  the cron monitor reports overage to Stripe's `/billing/meter_events` with an idempotent
  identifier (`control/monitor.mjs:92-104`).
- **Shared Stripe account**: the portal configuration is pinned because "the account default ...
  belongs to another product on the same Stripe account" (`wrangler.toml:133-136`). Turning on
  Connect is therefore an account-wide change (decision D9).

## 1.7 What the product promises

Since #330 the claim is scoped: "Direct messages, calls, files and live documents are end-to-end
encrypted with post-quantum cryptography; workspace channels are encrypted in transit to your own
server, which you can self-host" (`citadel-workspaces/index.html:28`). The server builds channel
messages from plain text (`citadel-workspace-server-kernel/src/kernel/command_processor/
async_process_command.rs:816`). Endpoints must not blur that line (part 5.4).
