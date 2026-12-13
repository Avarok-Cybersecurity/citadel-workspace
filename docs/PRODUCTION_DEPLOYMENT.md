# Citadel Workspace Server — Production Deployment Analysis

> **Date**: March 3, 2026 (original analysis)  
> **Status**: ✅ Backend selection now IMPLEMENTED by this PR. The sections
> below are retained as historical context; see "Backend Selection (now
> implemented)" for the current behavior.

## Summary

This was originally a development-only setup whose single most critical issue
was that **all user data was stored in-memory and lost on every restart**. That
is now resolved: both services select their backend from env vars, and the
production compose runs them on the `Filesystem` backend.

---

## Backend Selection (now implemented)

Both services choose their backend at startup; in-memory remains the dev
default (ephemeral `tilt` runs). Production selects:

| Service | Env vars | Production value |
|---------|----------|------------------|
| Workspace Server | `WORKSPACE_BACKEND` / `WORKSPACE_DATA_DIR` | `sqlite` → `/data/server/kernel.db` (override with `WORKSPACE_BACKEND=filesystem`) |
| Internal Service | `INTERNAL_SERVICE_BACKEND` / `INTERNAL_SERVICE_DATA_DIR` | `filesystem` → `/data/internal-service` |

`docker-compose.production.yml` sets these, and both services persist to named
volumes. The internal service logs a loud startup warning if it falls back to
in-memory (which disables file transfer).

### Historical: what the in-memory analysis found

Before this PR, both services were hardcoded to `BackendType::InMemory`:

- `ServerConfig` had `backend: Option<String>` defined but never read (now read,
  with the env override taking precedence)
- `BackendType::Filesystem(path)` exists in `citadel_sdk` and was already used
  in 5 tests
- The `"filesystem"` argument is just a directory path where the SDK stores data

### Tests using Filesystem backend

| Test File | Test Name |
|-----------|-----------|
| `tests/file_transfer.rs` | `test_internal_service_standard_file_transfer_c2s` |
| `tests/file_transfer.rs` | `test_internal_service_c2s_revfs` |
| `tests/intra_kernel.rs` | `test_intra_kernel_send_file` |
| `tests/intra_kernel.rs` | `test_intra_kernel_revfs` |
| `tests/service.rs` | `test_internal_service_peer_with_psk_negative_case` (ignored, unrelated reason) |

> **Note**: These tests set `Filesystem` on the internal-service side only. The server side in tests uses `EmptyKernel` with the SDK default backend.

### Switchover (1-line change per service)

**Workspace Server** (`lib.rs:416-417`):
```diff
-    // Always use in-memory backend for now
-    let backend_type_for_node_builder = BackendType::InMemory;
+    let backend_type_for_node_builder = match &config.backend {
+        Some(path) => BackendType::Filesystem(path.into()),
+        None => BackendType::InMemory,
+    };
```

**Internal Service** (`main.rs:23`):
```diff
-        .with_backend(BackendType::InMemory) // TODO: parameterize this in the opts
+        .with_backend(BackendType::Filesystem("/data/citadel".into()))
```

**kernel.toml**:
```toml
backend = "/data/citadel-server"
```

**docker-compose.yml** (add persistent volume):
```yaml
server:
  volumes:
    - server_data:/data/citadel-server
```

---

## Prioritized Action Items

### P0 — Must Fix

| Item | Difficulty | Files |
|------|-----------|-------|
| Switch backends InMemory → Filesystem | Trivial (1-line each) | `lib.rs`, `main.rs`, `kernel.toml`, `docker-compose.yml` |

### P1 — Should Fix

Both earlier items are done: every service in `docker-compose.production.yml`
has `restart: unless-stopped`, and the UI image is a production nginx build
(`docker/ui/Dockerfile`), pulled from GHCR rather than built on the host.

### Network exposure

What runs where in `docker-compose.production.yml`:

| Service | Networking | Binds |
|---|---|---|
| `server` | host | `WORKSPACE_BIND_ADDR`, default `127.0.0.1:12349` |
| `internal-service` (agent) | host | `127.0.0.1` only (`INTERNAL_SERVICE_BIND_HOST`), always |
| `ui` | bridge | published on `127.0.0.1:${UI_PORT}` |
| `cloudflared` | host | outbound only |

- **The server is the public service.** Each person runs their own agent,
  and that agent dials the server directly over the Citadel protocol, which a
  tunnel or HTTP proxy cannot carry. So a server others use binds
  `WORKSPACE_BIND_ADDR=0.0.0.0:12400` (12400 is the port the app assumes for
  a bare hostname), with a host firewall that opens that port and nothing
  else. The protocol is end-to-end encrypted, so a public bind is by design.
- **The agent is never public, and never proxied.** It holds a user's keys
  and decrypted messages behind an unauthenticated WebSocket, so it binds
  loopback in every topology, and the UI's same-origin `/ws` proxy is off
  (`WS_PROXY_ENABLED=0`). A public server should not run one at all:
  `provision-tenant.sh` defaults to server-only.
- **The UI is static.** It is published on loopback for the TLS ingress
  (nginx or cloudflared) in front of it, and each visitor's page dials the
  visitor's own agent at `LOOPBACK_AGENT_ORIGIN`.
- **Firewall, regardless:** allow the server's port and your ingress (443);
  block `8080`/`${UI_PORT}` and `12345` from the public internet. Host
  networking means Docker's port mapping does not isolate the host-networked
  services.

### Browser access (optional)

A browser cannot dial TCP, so by default it cannot reach a self-hosted server,
and an account made there by the installed agent cannot be continued in a
browser (a handover is refused with `no_web_endpoint`). To allow it, the
server opens a WebSocket listener beside its TCP one and advertises the URL
browsers reach it at:

```toml
# kernel.toml
[web]
bind = "127.0.0.1:12350"                         # the listener, ip:port
web_endpoint = "wss://citadel.example.com/ws"    # the public URL, ws:// or wss://
```

or the environment, which wins and must name both:
`WORKSPACE_WEB_BIND=127.0.0.1:12350` and
`WORKSPACE_WEB_ENDPOINT=wss://citadel.example.com/ws`.

- **No defaults.** Without `[web]` or both variables there is no listener and
  no advertisement, and the server logs that once at start. One variable
  without the other, a bind that is not `ip:port`, a URL that is not
  `ws://`/`wss://`, or a `[web]` section missing a key or naming an unknown
  one, all refuse to start.
- **TLS is your reverse proxy's.** The listener speaks plain `ws://`. For
  `wss://`, bind it on loopback and put a TLS-terminating proxy (nginx,
  Caddy, cloudflared) in front that forwards WebSocket upgrades to it, then
  advertise the proxy's public URL as `web_endpoint`. Advertise the listener
  itself (`ws://`) only on a private network.
- **Firewall:** open the proxy's 443 (or the listener's port if you expose it
  directly) alongside the server's TCP port. The listener carries the same
  end-to-end encrypted Citadel protocol as TCP.
- **Never 12345.** That is the agent's loopback port; the server refuses to
  bind its listener there, and nothing should publish or proxy it.
- **Hosted servers** refuse `[web]`: their host supplies the WebSocket.
- `docker-compose.yml` (dev) sets both variables to `127.0.0.1:12350`.
  `docker-compose.production.yml` sets neither.

### P2 — Investigate

| Item | Question |
|------|----------|
| TLS for browser path | Does citadel protocol encryption cover the browser ↔ internal-service WebSocket, or does it need WSS? |
| Password hashing | How does `AsyncWorkspaceServerKernel` store the master password? The old (commented out) code stored it as plain text. |

### Fine As-Is

| Item | Why |
|------|-----|
| Resource limits (2G/2CPU) | Reasonable defaults, tune after deployment |
| Logging (stdout) | Standard for Docker; pipe to aggregator as needed |
| `.env` security | Already gitignored; env vars are standard Docker secrets approach |
| Monitoring/backups | Operational concerns post-deployment |

---

## Current Architecture

Each person runs their own agent. The public host runs the server, and
optionally serves the static UI.

```
  Each person's machine                        Public host
 ┌───────────────────────────────────┐        ┌──────────────────────────┐
 │ Browser ── wss://local.avarok.net │        │ TLS ingress (443)        │
 │   │        :12345 (loopback)      │        │   └─► static UI          │
 │   ▼                               │        │       (127.0.0.1:UI_PORT)│
 │ Agent (internal service)          │        │                          │
 │   holds keys, decrypts messages   │ Citadel│ Workspace server         │
 │   binds 127.0.0.1 only ───────────┼───────►│   0.0.0.0:12400          │
 └───────────────────────────────────┘ E2E    │   persistent volume      │
                                               └──────────────────────────┘
```

The page is loaded from the public host but talks only to the visitor's own
agent. Nothing on the public host can see a user's keys or decrypted
messages. That is why the agent is never hosted for other people, and never
proxied.

## Identity: the server's name and key

The server's `kernel.toml` must carry an `[identity]` section, and the server
refuses to start without one (`citadel-workspace-server-kernel/src/kernel/server_identity/config.rs`
documents every key; none has a default, and the name is never taken from
`bind_addr`).

- **`canonical_domain`** is the name clients reach the server by, canonical
  (lowercase, no scheme, no trailing `/`, no `:443`). Accounts registered
  before identities keep their bare names and keep signing in.
- **`registration_names`** decides which new names register. With
  `"require_canonical"` every registration is `handle@<canonical_domain>`, and a
  bare name is refused with `citadel-identity-v1 canonical=<canonical_domain>`.
  With `"allow_legacy"`, the shipped value until the UI's identity sign-up
  ships, a bare name registers too. A handle and the same bare name are still
  reserved against each other, and any other domain is still refused.
- **`former_domains`** lists names the server answered to before (`[]` for
  none): still accepted for sign-in and identity bindings, never for
  registration.
- **`discovery = "well_known"`** means you serve the kernel's
  `/.well-known/citadel` over HTTPS from any reverse proxy: set `citadel_wss`
  (the `wss://` address the document publishes) and `well_known_file`, where
  the server writes the signed document at every start for the proxy to serve.
  **`discovery = "pinned"`** is for a server without HTTPS: give users the key
  fingerprint the server logs at start; clients show the domain as unverified
  until the post-connect challenge matches the key they were given.
- **The server key** (`server_key_file`) is a 32-byte seed, mode 0600, made
  once with `citadel-workspace-server-kernel --init-server-key <path>`. The
  image's start script runs that on a data volume's first start; the server
  never makes one. **Back it up and never replace it**: clients pin the key,
  and a new one makes every one of them refuse the server.

## Sign-in: post-quantum, security keys, Turnstile

The server's `kernel.toml` must carry a `[sign_in]` section, and the server
refuses to start without one (`citadel-workspace-server-kernel/src/kernel/sign_in/config.rs`
documents every key; none has a default).

- **The OPRF seed** (`oprf_seed_file`) is 32 random bytes, mode 0600, made once
  with `citadel-workspace-server-kernel --init-sign-in-seed <path>`. The image's
  start script (`docker/workspace-server/start.sh`) runs that on a data volume's
  first start; the server itself never makes one. **Back it up with the
  volume and never replace it**: every post-quantum account's password check
  depends on it, so a new seed locks all of them out.
- **`ksf = "owasp-floor"`** is the Argon2id cost browsers stretch passwords
  with, the same as the hosted tenants'.
- **`security_key_rp_id`** is the WebAuthn relying party ID your security keys
  are scoped to, and the server names it in every sign-in challenge. Set it to
  the domain your UI is served from (`work.example.com`). The shipped
  `kernel.toml` names `localhost`, the development stack's UI, so a deployment
  served from anywhere else must change it before anyone enrols a key. It is
  permanent: a key enrolled under one ID never signs in under another.
- **`resume_max_lifetime_secs`** is the longest a device may sign in again
  without the account's factors after a full sign-in, so a dropped connection
  comes back without a password or a security-key touch. People choose a
  shorter time per device; none gets longer than this. The shipped value is
  `604800` (seven days); `0` turns it off. Changing the password, the sign-in
  policy or the security keys ends every such sign-in at once.
- **`admission = "none"`** (the shipped value) means no human check, and the
  admin's "Require a human check" switch cannot be turned on. For
  `admission = "turnstile"`, set `turnstile_secret_env` to the NAME of an
  environment variable holding the Turnstile secret (pass it to the `server`
  container), `turnstile_site_key`, `turnstile_hostnames`, `turnstile_cdata`
  (the identity the sign-in widget must render as its cData) and
  `settings_file`, where the switch is kept.
- **`turnstile_site_key`** is the widget's public site key (Cloudflare gives it
  to every visitor), so it is written inline. The browser reaches a
  self-hosted server only through its local agent, with no HTTP discovery to
  ask, so the server publishes the site key and `turnstile_cdata` on each
  "check required" refusal; the sign-in form then renders the widget and
  retries with its token. Never put the secret here.

## Audio and video calls

Calls are peer to peer. There is no SFU, no TURN server and no media relay — the
workspace server never sees a frame — so what they need from a deployment is
different from what messaging needs.

**A datagram path between peers.** Peer connections are established with
`UdpMode::Enabled`, and media rides that channel. Media deliberately does not
fall back to the reliable channel: on a reliable ordered transport there is no
such thing as a lost packet, so congestion becomes unbounded latency instead,
and a call running seconds behind is worse than one that dropped a frame.

If UDP cannot be negotiated between two peers, messaging still works and only
calling is lost. The client says so explicitly rather than appearing to connect
and carrying nothing.

Practical consequences:

- Peers behind symmetric NAT or a UDP-blocking firewall may fail to establish
  the datagram path. Nothing needs to be opened on the SERVER for this; it is a
  property of the two clients' networks.
- No media ports need to be exposed on the workspace server. It carries call
  SIGNALLING inside ordinary messages, and nothing else.

**Browser requirements.** Encoding and decoding happen in the browser via
WebCodecs, which is the only route to hardware encoders. The client probes
support at runtime and disables the call buttons with the reason when it is
missing, so an unsupported browser degrades to a working messaging client rather
than a broken call.

**Group calls are a full mesh**, capped at 8 participants with video and 12
audio-only. Each participant uploads one stream per peer, so the practical limit
is uplink bandwidth rather than server capacity. Above the cap the UI refuses
with an explanation instead of starting a call that would collapse.

**Membership matters.** A room's callable roster comes from its members.
Registering an account does not make someone a member of any domain, so a
brand-new room has nobody to call until members are added.

## Existing Remote Deployment

> **The UI on `avarok2` does not run under Compose.** `docker compose config
> --services` there lists only `server`; the UI is a hand-started container
> named `citadel-ui`. So `deploy.sh` does not touch it, and its configuration
> existed nowhere in this repository -- it was reconstructed with
> `docker inspect`, and the running image's tag turned out to be absent from
> GHCR entirely, so that container could not have been recreated at all.
> Deploy it with **`scripts/deploy-ui.sh`**, which is that `docker run`
> written down, with the flags that have no safe default checked before
> anything is destroyed:
>
> ```bash
> cd /srv/citadel-tenants/avarok
> set -a && . ./.env && set +a            # UI_PORT, LOOPBACK_AGENT_ORIGIN
> bash scripts/deploy-ui.sh sha-<12 hex>  # tag from the Publish Images run
> ```
>
> It refuses an empty or malformed `LOOPBACK_AGENT_ORIGIN` (exit 1, printing the line to set;
> an old `ws://127.0.0.1:<port>` is told to become `https://127.0.0.1:<port>`) and a
> missing tag (exit 2), and it **pulls before it removes**, so a mistyped tag
> fails with the old container still serving. On success it asserts that the
> served CSP and the `citadel-loopback-agent` meta tag both name that origin --
> the two things that let a visitor's browser reach their own agent, and the
> two a silently-wrong deploy breaks while still returning 200.
>
> The flags live in the script rather than being repeated here on purpose: a
> document and a script disagreeing is how the running container came to have
> settings nobody could review.
>
> `-p 127.0.0.1:8099` is not decorative: nginx on the host proxies :443 to it,
> and binding the wildcard would publish the UI -- and behind it the `/ws`
> route -- to the whole network. `WS_PROXY_ENABLED=0` keeps that route off
> entirely; the browser reaches the agent on the user's own machine, never
> through the server. See [agent-is-loopback-only].
>
> Why it is separate at all: all three services in
> `docker-compose.production.yml` share one `${IMAGE_TAG}`, and the server has
> been stable on `sha-aeafb7ecad6c` for days while the UI needs to move. Moving
> the shared tag to deploy a UI fix would carry the server forward ~140 commits
> in the same step. Running the UI on its own tag is the smaller risk, but it
> costs this divergence, and the two tags must be reconciled deliberately rather
> than left to drift.


The deployment on `avarok2` lives at **`/srv/citadel-tenants/avarok`** — compose
project `avarok`, holding `deploy.sh`, `docker-compose.production.yml`, `.env`,
the loopback certificate pair, and the tenant provisioning scripts.

`~/development/citadel-workspace-server` is a stale source checkout on the same
host. It has no `deploy.sh` in it. Both operator scripts defaulted to it, so
both failed with `./deploy.sh: No such file or directory` for a deploy that was
otherwise correct.

`deploy.sh` on the host is the deploy. It reads `.env`, refuses a
`__CHANGE_ME__` master password before touching anything, pulls prebuilt images
from GHCR, verifies every image came from the same commit, and restarts
services sequentially without touching the data volumes. (CI publishes the same
images to Docker Hub as `avarok/citadel-workspace-*` as well, but
`docker-compose.production.yml` names GHCR, so that is what a deploy pulls — see
[UPGRADING.md](UPGRADING.md#two-registries). `verify-image-revisions.sh` reads
the `org.opencontainers.image.revision` label off whatever was pulled, so the
consistency gate is registry-agnostic and covers either.) It deploys the whole
stack, not just the workspace server, and the data volumes persist across
deploys.

| Script | Purpose |
|--------|---------|
| `update-avarok-server.sh` | SSH wrapper: checks `deploy.sh` is there, runs it, confirms the port. Flags pass straight through (`--no-pull`, `--tunnel`). |

`AVAROK_SSH_HOST` and `AVAROK_REMOTE_DIR` override the host and path.

**The server's port comes from `WORKSPACE_BIND_ADDR` in the host's `.env`** — it
is 12400 on avarok2, not the 12349 of the dev stack. Both scripts hardcoded
12349 and so reported a closed port on a server that was serving. Read the port
from that file; do not assume the dev value.

`restart-remote-server.sh` is gone. Its one distinct job was uploading a
`kernel.toml` to `$REMOTE_DIR/docker/workspace-server/`, and neither half of
that exists any more: the deployment directory has no `docker/` tree, and
`docker-compose.production.yml` mounts no kernel config — the file is baked into
the image and production is configured through `.env`. Everything else it did
was a second copy of `update-avarok-server.sh`.

### The UI half, which `deploy.sh` does not currently manage

Measured on the host, because none of it was written down and all of it matters
for the next deploy:

```
internet → nginx :443  (/etc/nginx/sites-available/work.avarok.net.conf,
                        Let's Encrypt cert for work.avarok.net)
         → 127.0.0.1:8099
         → the citadel-ui container  (bridge network, 8099->8080)
```

There is **no cloudflared**, despite this compose file carrying a profile for
one. The public edge is that host nginx.

Three divergences to reconcile deliberately, not one at a time:

1. **The HOST's `docker-compose.production.yml` declares only `server`.** That
   is why `deploy.sh` prints "Skipping ui" and why the container currently
   serving the site is an ad-hoc `docker run` outside compose — image
   `citadel-workspace-ui:loopback-3078d2f1`, built by hand from a branch that
   was never merged. Nothing in the tree can reproduce it, which is how the
   loopback support in round 679 came to exist in a comment and in no file.
2. **`127.0.0.1:8080` on that host is already bound by an unrelated process.**
   A `network_mode: host` UI would collide with it while nginx kept proxying to
   8099, where nothing would answer. The service in this repo is therefore
   bridge with `127.0.0.1:${UI_PORT:-8080}:8080`, and this host sets
   `UI_PORT=8099` in its `.env`.

   The port is a variable and not a literal because hard-coding 8099 made the
   shared compose file describe avarok2 and nobody else: CI's "Smoke Test -
   Services Start" waits on `http://localhost:8080/` and timed out. A
   deployment-specific value belongs in that deployment's `.env`.
3. **`LOOPBACK_AGENT_ORIGIN` must be in the host's `.env`**
   (`https://127.0.0.1:12345`; until 2026-12 it was `wss://local.avarok.net:12345`,
   which is now `LOOPBACK_BRIDGE_ORIGIN`). The running container has it; the compose
   file in this repo passes it through, and `deploy.sh` refuses to deploy a
   `ui` service without it. Empty means the page ships an empty agent meta tag
   and a `connect-src 'self'` that forbids the agent — it loads, looks correct,
   and can open no socket.

   **Added to the host on 2026-09-07**, because it was NOT there: the `.env`
   carried `WORKSPACE_MASTER_PASSWORD`, `INTERNAL_SERVICE_ALLOWED_ORIGINS`,
   `INTERNAL_SERVICE_BIND_HOST`, `INTERNAL_SERVICE_PORT`, `WORKSPACE_BIND_ADDR`
   and `IMAGE_TAG`, and nothing else. The value the running container carries
   reached it through `docker run -e`, not from that file, so the first
   compose-managed deploy would have aborted on the guard — which is the guard
   working, and a better outcome than the alternative. The value now in `.env`
   was verified equal to the one the live container is running, and a timestamped
   backup of the previous file sits beside it.

**What a deploy would pull, measured on the host.** `IMAGE_TAG` in its `.env` is
**`sha-aeafb7ecad6c`** — pinned to a commit, not `latest`. The running server
matches it. The running UI does not: it is `citadel-workspace-ui:loopback-3078d2f1`,
a tag from the hand-built branch image, which is how the UI came to be both
outside compose AND off the tag every other service shares.

Two consequences for the deploy that follows:

- **Adding the `ui` service without changing `IMAGE_TAG` would pull the UI built
  from `sha-aeafb7ecad6c`** — older than the one now serving, and without any of
  the loopback work. `deploy.sh` verifies every image came from the SAME commit,
  which is the right rule; satisfying it means moving `IMAGE_TAG` forward, not
  exempting the UI.
- **Moving `IMAGE_TAG` forward also moves the SERVER**, from `sha-aeafb7ecad6c`
  to the new commit — roughly 140 commits. That is a bigger change than "deploy
  the UI fix", and it is the honest cost of having one tag for the stack. The
  server data volumes persist across it; the persistence smoke test in CI exists
  precisely to prove a restart does not re-seed the workspace tree.

**Before moving `IMAGE_TAG`, back the data up.** The server's store is the
docker volume `avarok_server_data` (mounted at `/data/server`), holding
`accounts`, `config`, `server`, `transfers`, `virtual` — 7.4 MB, so this costs
nothing:

```bash
sudo tar -czf /srv/citadel-tenants/avarok/backups/server_data-$(date +%Y%m%d-%H%M%S).tar.gz \
     -C /var/lib/docker/volumes/avarok_server_data/_data .
```

Taken on 2026-09-07 (`server_data-20260907-061522.tar.gz`, 2.2 MB, 111 entries,
verified by listing the archive back).

The reason is the 140-commit jump, not superstition. The tree does carry
migrations — `group_message_pages.rs` treats a room with no index as unmigrated
and migrates on write, asserting that the migration "reordered or lost
messages" did not happen, and `tree_validator.rs` validates the whole tree on
startup — so this is handled rather than hoped. But nothing here has run a
140-commit-old store against the new binary, and a backup is the difference
between a bad deploy costing minutes and costing a workspace.

After any UI deploy, check the two things that fail silently:

```bash
curl -sI https://work.avarok.net/ | grep -i content-security-policy   # must name wss://local.avarok.net:12345
curl -s  https://work.avarok.net/ | grep -o 'citadel-loopback-agent[^>]*'  # must have a non-empty content
```

Then the behaviour, not just the headers:

```bash
node scripts/prove-users-can-talk.mjs --origin https://work.avarok.net \
                                      --server citadel.avarok.net:12400 --users 3
```

## The Cloudflare beacon, and why it is left blocked

Every page load on work.avarok.net produces this, in every visitor's console:

```
Loading the script 'https://static.cloudflareinsights.com/beacon.min.js/…'
violates the following Content Security Policy directive:
  "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'"
```

It is injected by Cloudflare at the edge, not by this build — nothing in the
repository asks for it, and `grep` will not find it. The site's own policy then
refuses it, so it never executes.

**The operator has two options, and they are not equivalent.**

1. **Turn it off at Cloudflare** (Web Analytics / Browser Insights → off for
   this hostname). The injection stops, the console is clean, and no
   third-party script is offered the page at all.

2. **Allow it**, by adding `https://static.cloudflareinsights.com` to
   `script-src` in `docker/ui/nginx.conf.template`. The analytics start
   working, at the cost of admitting a third-party script to a page that
   otherwise loads nothing it did not ship.

Option 1 is the recommendation for this product specifically. The whole premise
is that the operator cannot read users' traffic — the `/ws` proxy is disabled
and each visitor runs their own agent for exactly that reason — and a
third-party analytics beacon on the same page is in tension with that, whether
or not it is currently blocked.

**What must NOT happen is drift into option 2 by accident.** Adding the origin
to `script-src` is a two-word change that looks like fixing a console error.
`scripts/prove-users-can-talk.mjs` prints CDN-injected refusals as notes rather
than failures precisely so this stays a decision rather than an irritation, and
so a *genuine* violation — one the app itself causes, like the DNS-over-HTTPS
lookup that made registration impossible for weeks — is not lost among them.

Blocked-and-noisy is the safe state. It is recorded here so the next person
seeing that console line knows it was chosen, not overlooked.
