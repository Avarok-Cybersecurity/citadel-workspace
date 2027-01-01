# Installing Citadel Workspace

Three different things are called "installing", and picking the wrong one is the
most common way to lose an afternoon. Start here.

| You want to… | Use | What you get |
|---|---|---|
| **Use** the workspace | `docker-compose.local.yml` | The agent that holds your keys, plus the UI. Point it at someone's server. |
| **Host** a workspace others join | `scripts/provision-tenant.sh`, then `deploy.sh` (see [Hosting](#hosting-a-workspace)) | The shared server. Each person runs their own agent. Persistent data. |
| **Develop** on it | `docker-compose.yml` (the README quickstart) | Everything built from source, in-memory, **ephemeral**. |

The development stack is the one the README documents, and it is deliberately
ephemeral: accounts vanish on reload. If you follow the README expecting a usable
workspace, that is what goes wrong.

## Prerequisites

- Docker and Docker Compose. Nothing else: the Rust and Node toolchains run
  inside the image builds.
- A clone:

  ```bash
  git clone https://github.com/Avarok-Cybersecurity/citadel-workspace
  cd citadel-workspace
  ```
- For the **development** stack only: Rust and Node 20 or newer as well.

The images Avarok publishes are private, so you build all three from this
checkout. No `docker login` and no registry account are involved: each compose
file has a `*.build.yml` companion that adds the builds and tells Compose never
to pull. The images keep the names the compose files give them, tagged with
`IMAGE_TAG`; set it to `local` so they are never confused with a published tag.
The first build takes a while (two Rust release builds and the UI bundle); later
builds reuse Docker's layer cache.

## Using the workspace

```bash
export IMAGE_TAG=local
docker compose -f docker-compose.local.yml -f docker-compose.local.build.yml build
docker compose -f docker-compose.local.yml -f docker-compose.local.build.yml up -d
open http://localhost:8080
```

Then enter the workspace server's address at the login screen. To update, `git
pull` and run the same two commands again. (A clone from before the agent became
part of this repository needs [one step first](../README.md#updating-a-checkout-from-before-the-folders-were-one-repository).)

**The agent runs on your machine on purpose.** It holds your ratchet keys and
does the crypto; a browser cannot. That is what makes messages and file
transfers end-to-end encrypted — nobody else's machine ever holds your keys.
It is also why `agent_data` matters: see the backup note below.

## Hosting a workspace

A public server hosts the **server only**. Each person who joins runs their own
agent on their own machine (see `docs/AGENT_README.md`, shipped in every agent
release), because the agent holds that person's keys and decrypted messages; an
agent run for other people would put their plaintext on your host. So the path
for a real deployment is:

1. **Provision** a server-only tenant. This writes the tenant directory, its
   `.env` (with a generated master password), and a compose file trimmed to the
   `server` service, and picks a free block of ports:

   ```bash
   ./scripts/provision-tenant.sh --tenant acme            # server-only (default)
   ./scripts/provision-tenant.sh --tenant acme --dry-run  # see what it would write
   ```

2. **Build** the server image in your checkout, then **deploy** the tenant with
   it. `--local-images` tells `deploy.sh` not to contact a registry; it still
   checks every image it deploys is present:

   ```bash
   export IMAGE_TAG=local
   docker compose -f docker-compose.production.yml -f docker-compose.build.yml build server
   cd /srv/citadel-tenants/acme && ./deploy.sh --no-pull --local-images
   ```

   `--no-pull` skips the `git pull` of the source tree: a tenant directory is
   not a checkout. Run `deploy.sh` with the same `IMAGE_TAG` you built with.

3. **Serve the UI** (optional; people can also run it locally). Build it with
   `docker compose -f docker-compose.production.yml -f docker-compose.build.yml
   build ui`, then run `ALLOW_PRELOADED=1 scripts/deploy-ui.sh local`, which
   needs `LOOPBACK_AGENT_ORIGIN` (see below) and a `UI_PORT`, and put your TLS
   ingress in front of it.

4. **Claim** the workspace (below), then give people the server's `host:port`.

The rest of this section describes the single compose file that runs server,
agent and UI together. That is for a host whose agent serves its own operator
(`--topology full`), not for a public server.

```bash
cp .env.example .env          # then edit it
export IMAGE_TAG=local
docker compose -f docker-compose.production.yml -f docker-compose.build.yml build
docker compose -f docker-compose.production.yml -f docker-compose.build.yml up -d --wait
```

`.env` must set **five** variables, and a deployment that serves the UI a
**sixth**. None has a default, and the stack will not come up without them —
`--wait` fails while you look for a reason.

`WORKSPACE_MASTER_PASSWORD`. The server refuses to start if it is missing or
still the `__CHANGE_ME__` placeholder — two independent checks, in `deploy.sh`
and in the binary. Generate one with `openssl rand -hex 32`.

`INTERNAL_SERVICE_ALLOWED_ORIGINS`. The comma-separated list of origins the UI
is served from, e.g. `https://work.example.com`. The agent exits at startup
without it, because an agent that accepts any origin can be driven by any page
the user happens to visit. Pass `*` on a development box only.

`INTERNAL_SERVICE_CONNECTION_OWNER`. Not one of the five: the compose files set it to
`any-user`. The agent otherwise checks which user of its computer a connection comes from and
refuses one it finds to be another user's, and in these containers the page's proxy is one. With your own compose file, add
`INTERNAL_SERVICE_CONNECTION_OWNER=any-user` to the agent's environment; an agent installed on a
computer must not have it.

`INTERNAL_SERVICE_STUN_SERVERS`. Exactly three STUN servers, `host:port` separated by
commas, that the agent learns its public address from for peer-to-peer connections, e.g.
`stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302` (the value in
`.env.example`). Three, because the agent classifies its NAT by comparing three answers. The
agent exits at startup without it rather than falling back to a list nobody chose.

`INTERNAL_SERVICE_IDENTITY_UNLOCK_IDLE_SECS`. How long the agent's unsealed portable identity
stays in memory after its last use, in whole seconds above zero (`.env.example` gives 900). The
agent exits at startup without it.

`INTERNAL_SERVICE_DIRECT_PATH`. When the agent trusts a direct peer-to-peer route, and when it
gives one up for the relay, re-sending what the route swallowed: `probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000`, the SDK's production
policy (the value in `.env.example`). The agent exits at startup without it.

`INTERNAL_SERVICE_WEBTRANSPORT`. Whether the agent measures the WebTransport path its workspace
server offers: `off` (what `.env.example` and every installer ship until the relays' edge is
live) or `measure`, which measures it in the background and reports it as a standby path, never
moving the session. The agent exits at startup without it.

`INTERNAL_SERVICE_TENANT_HOST_SUFFIX` is not yours to set: `docker-compose.production.yml`
gives the agent `.work.avarok.net`, the domain Avarok's hosted workspaces live under, and the
agent refuses to start without one.

`LOOPBACK_AGENT_ORIGIN` — required by `./deploy.sh` whenever the deployment
serves the UI (a server-only tenant does not). A publicly served UI has no
agent of its own: each visitor's page dials the agent on the visitor's own
machine at this origin, and the page's Content-Security-Policy allows nothing
else. Left empty, the page loads, looks correct, and can connect to nothing.
The value is `https://127.0.0.1:12345` (the released agent's port): the page
opens WebTransport to the agent on loopback, pinned by the hash of a
certificate the agent mints on that machine, so no name or CA is involved. A
`.env` from before WebTransport says `ws://127.0.0.1:12345`; every validator
refuses that and prints the line to set instead.

`LOOPBACK_BRIDGE_ORIGIN` — optional, transitional: `wss://local.avarok.net:12345`,
the address agents released before WebTransport answer on. Set it while such
agents are in use; leave it empty otherwise. It goes when the bridge does.

`./deploy.sh` checks the three required ones before it starts anything, and reports which one
is missing. `docker compose … up -d --wait` does not.

Optional: `IMAGE_TAG` (defaults to `latest`; pin it to `sha-<commit>` to control
exactly what runs), `WORKSPACE_BIND_ADDR`, `INTERNAL_SERVICE_PORT`, and
`TUNNEL_TOKEN` with `--profile tunnel` to expose it via Cloudflare Tunnel.

### Your server as a VPN exit (optional)

A Linux server you host can also be the VPN server of its members: their internet traffic then
leaves by it. It is off unless you add a `[vpn_exit]` section to the server's `kernel.toml`, and
without that section the server needs none of what follows. Members see it once the agent and page
they run have the VPN in them.

Copy `docker/workspace-server/kernel.toml` next to your compose file and add at its end, with your
own name, link and resolver:

```toml
[vpn_exit]
label = "The office"             # what members see
device = "citadel0"              # the device it makes
uplink = "eth0"                  # the link your internet comes in by: `ip route show default`
v4_pool = "10.77.0.0/24"         # the addresses members get; none your network uses. Or "none"
v6_prefix = "none"               # or a /64, where the server has IPv6
resolvers = ["9.9.9.9"]
block_private_destinations = true   # members reach the internet, never your own network
block_outgoing_mail = true
blocked_ports = []
new_connections_per_second = 50     # for each member, and below for all of them
new_connections_per_second_total = 500
tracked_connections = 2000
tracked_connections_total = 8000
masquerade_ports = "10000-32767"
bandwidth_kbps_total = "unlimited"
bandwidth_kbps_per_peer = "unlimited"
records = "counts"
profile = "balanced"
offload = "off"
nft = "/usr/sbin/nft"            # in the image already
```

Every key is required, and the server does not start on one it cannot use. The image asks for no
right on your machine, so give the container what an exit needs in your compose file's `server`:

```yaml
    user: "0:0"
    cap_add: [NET_ADMIN]
    devices: ["/dev/net/tun:/dev/net/tun"]
    volumes:
      - server_data:/data/server
      - ./kernel.toml:/usr/src/app/kernel.toml:ro
```

and let the machine itself forward, as its containers share its network:

```bash
printf 'net.ipv4.ip_forward=1\nnet.ipv6.conf.all.forwarding=1\n' | sudo tee /etc/sysctl.d/60-citadel-vpn-exit.conf
sudo sysctl --system
```

Leave the forwarding of IPv6 out where `v6_prefix` is `"none"`.

- Members with a role that holds **Use VPN** are offered it, under your label. Taking that right
  away ends their VPN at once.
- Restarting the server interrupts it. Whatever a member's settings block meanwhile stays blocked,
  and the VPN comes back with the server.
- Through the VPN a member does not reach other services on the server's own address, such as a
  website it also serves: the exit keeps its machine closed to them. Serve those from another machine.
- Going back: remove the section and what you added, then `sudo chown -R 1000` the files in the
  `server_data` volume, which the server made as root meanwhile.

### Claiming the workspace

Bring the stack up, register an account, and initialize the workspace with
`WORKSPACE_MASTER_PASSWORD` when the app asks for it. That is what makes you the
administrator; nothing else does.

Do this before anyone else can reach the port, but note that being first is no
longer what grants ownership. On the production compose file
`WORKSPACE_ALLOW_FIRST_CONNECT_ADMIN` is `0`, so a fresh workspace has no
administrator until somebody presents the master password. Registration has no
invite gate, so if the first account to connect were promoted automatically —
as it is on the dev stack, where the same variable is `1` — a stranger who found
the port before you did would own your workspace.

**If remote people will use this workspace, set `WORKSPACE_BIND_ADDR=0.0.0.0:12400`
in `.env` and open that port on your firewall.** 12400 is the port the app
assumes when someone types only your hostname; any other port works, but then
everyone has to type it (`host:port`).

The server binds `127.0.0.1` by default, which is correct only when everyone
using it is on the same machine. Each user runs their own local agent, and that
agent dials your server directly over the Citadel protocol — so unlike an
ordinary web app, there is nothing a tunnel or HTTP reverse proxy can do here.
The tunnel profile publishes the **UI** on `:8080`; it carries no route to
the server's port and could not carry the raw protocol if it did.

This paragraph used to say to put a tunnel or proxy in front "not widening the
bind address", which left every remote user with connection refused and pointed
away from the one line that fixes it.

### Back up before you upgrade

```bash
# Production stack (the default):
./scripts/backup-volumes.sh

# Local stack — you MUST name its compose file, or none of your volumes match:
COMPOSE_FILE=docker-compose.local.yml ./scripts/backup-volumes.sh
```

Archives land in `~/.local/share/citadel-backups` (override with `BACKUP_DIR`),
deliberately outside the checkout. The script exits non-zero if it archived
nothing, so a wrong compose file fails loudly instead of reporting success over
an empty backup.

There is **no server-side key escrow, by design**. Account keys live in the
agent's volume and nowhere else, so losing it does not mean "restore from the
server" — that identity is gone and the user re-registers as somebody new.

See [UPGRADING.md](./UPGRADING.md) for upgrades, rollbacks and restores.

## Developing

The README quickstart. Accounts and workspaces are held in memory and are lost on
every reload — that is the dev contract, not a bug.
