# Citadel Workspace

An open-source (AGPL-3.0) team workspace. Direct messages, calls, files and live
documents are end-to-end encrypted with post-quantum cryptography; workspace
channels are encrypted in transit to your own server, which you can self-host.

Built on the [Citadel Protocol](citadel-protocol/README.md), which is developed here and
published from [its own repository](https://github.com/Avarok-Cybersecurity/Citadel-Protocol).

## What it does

- **Messaging** — direct and group conversations, end-to-end encrypted. Messages
  sent while someone is offline are held and delivered when they return. Space
  channels are stored by the workspace server, which can read them.
- **Audio and video calls** — one-to-one and group, encoded in the browser and
  carried over the same end-to-end encrypted peer channel. No SFU; when a direct
  path cannot be made, a relay forwards the encrypted frames.
- **File transfer** — files sent in a direct conversation go to the people in it,
  end-to-end encrypted, without being uploaded to storage in between. Files
  attached in a channel are stored by the workspace server, like its messages.
- **Live documents** — several people editing at once, with changes appearing as
  they type.
- **Workspaces and spaces** — a structure teams can map onto how they
  actually work, with permissions that inherit downward.
- **Workspace theming** — an administrator sets the palette and icon everyone
  sees; each person still chooses light or dark for themselves.
- **Installable** — a PWA that installs to the desktop or home screen and loads
  without a connection.

## How it fits together

```
Browser (React + WASM)
   │  WebSocket, localhost only
   ▼
Internal service  ── a LOCAL agent, one per user, that owns protocol connections
   │
   ├─ Citadel P2P (reliable)   → chat, signalling, file transfer
   ├─ Citadel P2P (datagram)   → audio and video frames
   └─ Citadel C2S              → the workspace server: structure, membership, permissions
```

The internal service runs on the user's own machine. The workspace server stores
structure, membership and permissions, and the messages, files and documents of
space channels, which it can read. It never sees direct messages,
direct file transfers or call media in the clear.

Media is encoded and decoded in the browser with WebCodecs, so calls reach the
platform's hardware encoders. The protocol carries opaque encrypted frames and
never inspects them.

See [ARCHITECTURE.md](ARCHITECTURE.md) for protocol layers and the full message
flow.

## Repository layout

One repository; every folder below is plain files in it:

| Path | What it is |
|------|------------|
| `citadel-workspaces/` | React + TypeScript UI |
| `citadel-internal-service/` | Rust internal service, the local agent |
| `citadel-internal-service/intersession-layer-messaging/` | Reliable offline-capable messaging |
| `citadel-workspace-client-ts/` | TypeScript/WASM client bindings |
| `citadel-workspace-server-kernel/` | Rust workspace server |
| `citadel-workspace-types/` | Shared Rust protocol types |

## Running it

```bash
git clone https://github.com/Avarok-Cybersecurity/citadel-workspace
cd citadel-workspace
scripts/bootstrap.sh                     # the one setup: root npm ci, hooks on, both TS clients built

cp .env.example .env                     # then edit it: set WORKSPACE_MASTER_PASSWORD
                                         # to a real value, e.g. `openssl rand -hex 32`

docker compose up -d --build --wait      # or: tilt up

node scripts/check-stack-reachable.mjs   # confirm you can actually reach it
```

That last step is not ceremony. Every dev service uses `network_mode: host`, and
on **macOS and Windows** Docker runs inside a VM, so "host" is the VM's network
rather than your machine's — the ports get bound where your browser cannot see
them. The healthchecks cannot detect this, because they probe `127.0.0.1` from
*inside* their own container, where it is genuinely listening: `--wait` prints
success and the browser gets connection refused, with no diagnostic anywhere.

If that check fails, enable Docker Desktop's host-networking mode (Settings →
Resources → Network, opt-in and off by default), or use
`docker-compose.local.yml`, which does not rely on it.

Node 20 or newer is required — it is declared in `engines` but npm does not
enforce that by default, so an older runtime gets no useful warning: the build
runs most of the way and then dies with `ReferenceError: crypto is not defined`
from a transitive dependency that expects the Web Crypto global Node added in
19. CI runs Node 20.

`scripts/bootstrap.sh` is the only supported way to set a clone up, fresh or reused. A clone
without it has no hooks (git runs none until `core.hooksPath` is set, and says nothing), and the
hooks' UI checks need both TypeScript clients built. `scripts/pre-push-tier.mjs` refuses when the
hooks are off and the hooks refuse when the clients are missing, both up front and naming it. CI runs
every gate regardless.

`.env` is required, not optional. `docker-compose.yml` reads
`WORKSPACE_MASTER_PASSWORD` with no fallback, and the workspace server
deliberately refuses to start when it is empty or still the `__CHANGE_ME__`
placeholder that `.env.example` ships — so skipping this step fails the stack
at `--wait` rather than booting something insecure.

The UI is at <http://127.0.0.1:5291>, the internal service on `:12345`, and the
workspace server on `:12349`.

On this dev stack, the first account to connect becomes the workspace
administrator automatically — the root workspace itself is created at boot from
`WORKSPACE_MASTER_PASSWORD`, not by anyone registering. Everyone after that
joins as a member.

That promotion is `WORKSPACE_ALLOW_FIRST_CONNECT_ADMIN=1`, set in
`docker-compose.yml` because a dev stack is unreachable and typing the master
password to get editing rights is pure friction. It is **off** in
`docker-compose.production.yml` and off by default in the binary: registration
has no invite gate, so on a reachable deployment automatic promotion hands the
workspace to whoever finds the port first. See [docs/INSTALL.md](docs/INSTALL.md).

You will also see an **Initialize Workspace** prompt asking for that same master
password. On this stack it is optional: the workspace is already usable without
it, and it grants nothing the first account does not already have. If you are not
the operator and do not have the value from `.env`, choose **Not now** — nothing
is blocked. (It is shown to every user until somebody completes it.) On a
production deployment it is not optional — it is how the operator claims the
workspace.

**Code inside a container needs a rebuilt image, not a restart.**
`docker compose restart` reuses what is already in the image, so the container
keeps running old code while the source looks correct — a genuinely confusing
failure. This applies to the Rust services AND to `sync-wasm-clients.sh`, which
is copied into the sync image rather than mounted:

```bash
docker compose build internal-service server sync-wasm-client
docker compose up -d
```

## Before you push

```bash
npm run preflight
```

One command, and it is the same set CI runs: the gate list is DERIVED from
`.github/workflows/validate.yml`, so a check added to CI appears here with no
second edit and the two cannot drift.

It needs the generated artefacts to exist first — the WASM bindings and the
built client package — because the typecheck, lint and unit tests all consume
them. `docker compose up -d --build --wait` produces them as a side effect, and
`WASM_PKG_SOURCE=build ./sync-wasm-clients.sh` produces them on their own. Skip that and preflight now
says which artefact is missing and what builds it, rather than reporting eight
type errors about `GroupMessage` that look like broken source and are really an
unbuilt tree.

## Tests

The TypeScript commands below have the same prerequisite as `npm run preflight`
above: build the WASM bindings first, or the types they depend on resolve to
nothing.

```bash
# Rust
cargo test -p citadel-workspace-types -p citadel-workspace-server-kernel
(cd citadel-internal-service && cargo nextest run)

# TypeScript units
(cd citadel-workspaces && npx vitest run)

# End to end — these share ONE backend, so never run two at once.
#
# The suite has TWO runners, and `npx playwright test` is only one of them:
# verify: count citadel-workspaces/integration-tests/src/tests-pw .spec.ts == 42
# verify: count citadel-workspaces/integration-tests/src/tests .test.ts == 42
# its testDir is ./src/tests-pw (42 specs). The rest are driven by npm scripts,
# which is what CI runs -- 42 at the top level of src/tests, plus more under
# group-chat/ and reconnection/ -- so the playwright command alone covers well
# under a quarter of the E2E suite.
(cd citadel-workspaces/integration-tests && npx playwright test)   # the 22 ported specs
(cd citadel-workspaces/integration-tests && npm run test:all)      # the npm-script specs
(cd citadel-workspaces/integration-tests && npm run test:crud)     # or just one
```

The suite also gates accessibility (axe, zero serious violations), Lighthouse
baselines, PWA installability and offline behaviour, and a landing-page bundle
budget. See [docs/TESTING.md](docs/TESTING.md).

## Updating a checkout from before the folders were one repository

The UI, the agent and its messaging layer were git submodules. Git refuses to pull across that
change while a submodule's checkout is in the way. Once, before the pull:

```bash
git fetch origin
git show origin/master:scripts/clean-folded-checkouts.mjs | node --input-type=module -
git pull
```

It deletes nothing (the old checkouts move under `.git/folded-checkouts/`) and refuses, naming
them, while one holds uncommitted changes, unpushed commits or stashes.

## Documentation

- [docs/INSTALL.md](docs/INSTALL.md) — **start here to USE or HOST a workspace.** The
  quickstart above builds the *development* stack, which is deliberately ephemeral:
  accounts are lost on reload. Using or hosting is a different compose file.
- [docs/UPGRADING.md](docs/UPGRADING.md) — upgrading, rolling back, backup and restore
- [ARCHITECTURE.md](ARCHITECTURE.md) — protocol layers, P2P message flow, multi-tab coordination
- [docs/](docs/README.md) — deployment, testing, WASM build and sync, roadmap
- [CLAUDE.md](CLAUDE.md) — conventions, repository layout, and the rules agents follow

## License

Citadel Workspace is licensed under the GNU Affero General Public License v3.0
or later (AGPL-3.0-or-later). See [LICENSE](LICENSE).

Folders that were repositories of their own keep their own licenses: the Citadel agent,
[`citadel-internal-service/`](citadel-internal-service/LICENSE), is MIT, and
[`intersession-layer-messaging/`](citadel-internal-service/intersession-layer-messaging/LICENSE)
inside it is Apache-2.0. The Citadel Protocol, [`citadel-protocol/`](citadel-protocol/LICENSE-MIT),
and the document engine, [`citadel-docs/`](citadel-docs/LICENSE-MIT), are each MIT or Apache-2.0,
at your choice.
