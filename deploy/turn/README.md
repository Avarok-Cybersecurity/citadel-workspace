# Our TURN servers

When two people's devices cannot reach each other directly, their call goes through a relay. These
are ours: the servers in `inventory.json`, set up from this directory by one script, and handed to
members by the tenant Worker (`deploy/tenant-worker/control/turn`).

## What a relay sees

Everything that passes through is already encrypted end to end between the two people on the call.
The relay has no key to it and cannot read, alter unnoticed or record what is said. Whoever runs a
relay (us), hosts it (OVH), or takes one over can still see:

- **who talks to whom, as addresses:** the IP address of each caller who uses the relay and of the
  other side, and that the two exchange data;
- **when and how long;**
- **how much:** the size and timing of packets, from which a voice call, a video call and silence
  can be told apart.

Names are not among it. A credential's username is an expiry time and two opaque tags that change
every day. Only our Worker can link a tag to a workspace. The relay's log holds the addresses above
and the tags, and is deleted after 7 days (`server/journald.conf`).

The WebTransport edge's datagram pairs (below) see the same and no more: both members' addresses,
the size and timing of each datagram, never its content, which is sealed with the two peers' keys.
A pairing token names the pair by a random id, the workspace by the same daily tag, and no person;
the edge logs neither the token nor the path that carries it.

## What is fixed by the protocol, and what is ours

TURN (RFC 8656) signs its requests with HMAC-SHA1 under a password derived with MD5, and the
credentials follow coturn's HMAC-SHA1 scheme. TLS to port 443 is ordinary TLS with an ECDSA
certificate, because that is what browsers and Let's Encrypt speak. We cannot change either. They
decide who may use a relay's bandwidth, never who can read a call: that is the end-to-end layer's
job, which is post-quantum. HMAC-SHA1 is not broken by collisions in SHA-1, and each credential
lasts one hour.

What we designed ourselves, the daily tags and the signed usage reports, is HMAC-SHA256 with 256-bit
keys. That is symmetric, so a quantum computer does not break it.

## What is where

| | |
|---|---|
| `inventory.json` | the servers: names, addresses, hours for updates and reboots (never the same) |
| `limits.mjs` | ports, limits, and the addresses nothing is relayed to |
| `render.mjs` | turns those into coturn's configuration, the firewall and the update schedule |
| `setup.sh` | sets up or updates one server: `ssh`, `relay`, `reboot`, `certificate` |
| `share-secret.sh` | copies a server's secret to GitHub without showing it (`--edge`: the edge's) |
| `plan.mjs` | what setting a server up would change, worked out here without logging in |
| `render-wt.mjs`, `wt-host.mjs` | the WebTransport edge's files and name, for a server that runs it |
| `server/` | what is installed there |
| `probe/cli.mjs` | checks the servers from outside, by relaying through them |
| `test/` | the rendered configuration against a real coturn |
| `render-vpn-proof.mjs`, `vpn-proof-*.mjs`, `vpn-proof-run.sh`, `vpn-proof-drill.sh`, `vpn-proof-bench.sh` | the pre-deploy VPN proof, a guest for two hours ("VPN proof") |

`inventory.json` is what exists; `TURN_POOL` in `deploy/tenant-worker/wrangler.toml` is what members
are given.

## First time

1. **SSH.** `./setup.sh turn1 ssh`, then `turn2`. It needs a key already in place, and the provider's
   console at hand. It holds one session open, proves a new key login works before keeping the new
   settings, and puts the old ones back by itself in 5 minutes otherwise.
2. **The relay.** `./setup.sh turn1 relay`, then `turn2`. It builds the pinned coturn, makes the
   server's secret there, and starts everything. The firewall too is dropped again in 5 minutes
   unless a new login gets through it.
3. **Updates and a reboot.** `./setup.sh turn1 reboot`, then `turn2`: it waits for the server to come
   back and checks that everything started by itself.
4. **DNS,** not proxied: `A` and `AAAA` for each `host`, to the addresses in `inventory.json`.
5. **The certificate.** `./setup.sh turn1 certificate`, then `turn2`. It renews itself from then on,
   without dropping a call.
6. **Prove it** before anyone is given them, with each secret in the environment (`probe/cli.mjs`):
   `relay`, `closed`, and both again with `--ipv6`.
7. **The secrets.** `./share-secret.sh turn1`, then `turn2`, then `gh workflow run turn-secrets.yml`.
8. **Use them.** List them in `TURN_POOL` and deploy.

## Staying up

- **coturn dies:** systemd starts it again, without limit, and at boot: 2 to 3 s without a relay.
- **It runs but does not answer:** `turn-watchdog.timer` asks it every minute and restarts it. A
  frozen one was replaced after 29 s; expect up to 80 s.
- **A server reboots:** it relays again within about 20 s.
- **A server is down:** the Worker relays bytes through each server every minute over TCP and TLS,
  and after two failures stops giving it out, within about two minutes. Every answer names two
  servers, so a member who already has the dead one's address falls over to the other.
- **The checks are wrong or missing:** then every server is given out. No answer is ever empty.
- **Both are down, or not known to work:** Cloudflare's relay is added last, or answers alone.
- **Updates:** security updates install and reboot at different hours on each server.
- **People are told** by a GitHub issue (`.github/workflows/turn-check.yml`).

A call in progress on a server that dies is cut, and the app has to connect again. An agent of
version 0.15 or earlier tries servers one after another, and one that is silent costs it 15.5 s.
The order of the list is chosen for that (`urlsFor` in `control/turn/pool.mjs`).

Measured on both servers on 2026-12-11 with the agent's own TURN client, one caller on each server,
one server stopped during the call. The client was made to connect again after 5 s of silence; how
soon the app does that is the app's part and comes on top.

| What happened | Connecting again took |
|---|---|
| coturn killed, back by itself | 0.8 s, on the same server |
| coturn stopped for good, or still rebooting | 16 s, on the other server (15.5 s of it waiting for the silent one) |
| the server is full | 0.9 s, on the other server |

## How much one server carries

Measured on 2026-12-11 from one server against the other, both callers of every call on the same
relay, each direction counted. Voice is 50 packets a second of 200 bytes; video is 1.5 Mbit/s each
way, what a 720p call sends.

| Calls at once | Over | Lost | The server's CPU |
|---|---|---|---|
| 500 voice | UDP | none | 50% |
| 750 voice | UDP | none in one run, 0.6% in another | 60% |
| 200 video (610 Mbit/s each way on the wire) | UDP | none | 60% |
| 400 voice | TLS | none | 79% |
| 150 video | TLS | none | 83% |
| 200 video | TLS | 3.5% | 88% |

Above 750 voice or 200 video calls over UDP the sending machine ran out of CPU first, so those are
what was proven, not the relay's end. The 1 Gbit/s line ends near 320 video calls in any case.

- **Plan with 500 voice or 200 video calls for the pool, not per server,** if one server must be able
  to carry everything while the other is down.
- **A call whose callers are on different servers** uses both, each for a little over half the CPU
  (300 voice calls: 0.7 of 4 cores) and the same line rate as if it carried the call alone. A call
  where only one side needs the relay, such as a phone in a browser to a desktop, should cost its
  server the same: the packets take the same path through it. That one was not measured by itself.
- **A group call** has a connection between every two people: count each pair as a call.

**Full by count** (8192 allocations, or 256 for one member): coturn answers 486 at once and calls in
progress are untouched. The client takes the next server. The Worker's check is refused too, so new
members are sent to the other server within about two minutes, and to Cloudflare if both are full.

**Full by traffic comes first, and is not refused.** Nothing in coturn turns a caller away because
the line or the CPU is busy; packets are lost, and the app lowers its picture quality. The check
still passes until it is bad. The answer is a third server in `TURN_POOL`. Nothing alerts on this
yet: each server's hourly bytes are in the control plane's `turn_usage` table, and have to be looked at.

## Why these limits

- **256 allocations per member** (`user-quota`): a call's device holds one, a browser up to four for
  each person it is connected to. One stolen credential cannot use up a server.
- **8192 in total:** half the relay ports, so coturn finds a free one quickly.
- **50 Mbit/s each way per allocation:** above any call we make, and above the hourly ceiling in
  `billing/tiers.json` sustained, so it stops only abuse. There is no total cap in coturn
  (`bps-capacity`), because it reserves each allocation's maximum up front and would refuse callers
  on an idle server.
- **50 refusals per second to one address:** an office behind one address still gets through, and
  nobody can use our refusals to flood someone else.

## No way in through the relay

A TURN server sends packets for strangers, so it must not send them to anything of ours. coturn
refuses every private, local and special address, in both families (`DENIED_PEERS`), and relays no
TCP at all. The firewall repeats that for coturn's user and adds what coturn cannot express: on our
own servers' addresses only the relay ports may be reached, never SSH, 80, 443 or 3478. Relay ports
must stay open between our servers, because two people who are given different servers meet there.

`node probe/cli.mjs closed` proves it from outside, and the daily check repeats it.

## Usage

Billing and the plan's relay limit count what members' agents report, capped per member
(`control/turn-cap.mjs`), because an agent also uses relays that are not ours. Our servers count the
bytes themselves: each posts its totals by workspace tag every hour (`server/turn-usage.py`), and
the Worker's monitor logs a warning when a workspace's agents report clearly less than we carried
(`control/turn/usage.mjs`). Nothing is billed from the measurement.

## A new secret

Replace one when a server may have been read by someone else, one server at a time. Both secrets
work while the change is under way, so no call is lost:

    ssh ubuntu@<address> 'sudo sh -c "umask 077; cp /etc/turn/secret /etc/turn/secret.previous; openssl rand -hex 32 > /etc/turn/secret"'
    ./setup.sh <id> relay
    ./share-secret.sh <id> && gh workflow run turn-secrets.yml

An hour after that workflow has passed, every old credential has expired:

    ssh ubuntu@<address> 'sudo rm /etc/turn/secret.previous'
    ./setup.sh <id> relay

The edge's secret (`/etc/wt-edge/secret`) is replaced the same way. While
`/etc/wt-edge/secret.previous` exists, `setup.sh` installs a drop-in that loads it as the edge's
second key (`EDGE_PREVIOUS_SECRET_FILE`), so datagram-pair tokens the Worker minted before it holds
the new secret still connect; once the file is gone, the next `setup.sh` removes the drop-in. Only
pair tokens take the previous secret: the heartbeat and the forwarded client address use the new one
at once, so they are refused until `turn-secrets.yml` has given the Worker the new secret.

    ssh ubuntu@<address> 'sudo sh -c "umask 077; cp /etc/wt-edge/secret /etc/wt-edge/secret.previous; openssl rand -hex 32 > /etc/wt-edge/secret"'
    ./setup.sh <id> relay
    ./share-secret.sh <id> --edge && gh workflow run turn-secrets.yml

Once that workflow has passed and a pair token's lifetime (`WT.pairTokenSeconds` in `limits.mjs`)
has gone by, no token under the old secret is left:

    ssh ubuntu@<address> 'sudo rm /etc/wt-edge/secret.previous'
    ./setup.sh <id> relay

## A new coturn

We build our own, because Ubuntu's is version 4.6.1, years behind on security fixes. The daily check
fails when there is a newer release than ours. Read its notes, change both values in
`server/build-coturn.sh`, let the tests pass, then `./setup.sh <id> relay` on one server, check it,
and do the other.

## When a check fails

    ssh ubuntu@<address>
    systemctl status coturn turn-watchdog.timer
    journalctl -u coturn --since -1h

- **Every step of one server fails:** it is down or unreachable. Members are already being sent to
  the other. If SSH does not answer either, use the provider's console.
- **Only `tls`, or the certificate step:** `sudo turn-certificate issue` shows why renewal fails.
- **Only `udp`:** something between here and there drops it. Compare with another network.
- **`closed` fails:** take the server out of `TURN_POOL` and deploy before anything else.
- **"coturn has no newer release":** see "A new coturn".

## IPv6

The provider says the whole /64 is on the local link, but neighbours in it do not answer, so our two
servers could not reach each other. `render.mjs` sends the /64 through the gateway instead
(`ipv6_gateway` in `inventory.json`).

Each server relays over IPv6 as well, but GitHub's runners have none and the Worker's check uses
IPv4, so nothing watches it continuously. `probe/cli.mjs --ipv6` checks it from a machine that has
it. Run on one relay against the other, it also needs `--peer-port 49200`.

## WebTransport edge

A server whose entry says `"webtransport": true` also runs the edge (`deploy/wt-edge`): a client
already connected over its WebSocket tries WebTransport to `https://<id>.wt.avarok.net` on UDP 443
in the background, and the tenant Worker, not the client, picks the server, from the heartbeats
below and the TURN check. It sees what the WebSocket's edge sees, timing and sizes; the bytes are
the Citadel session's ciphertext. coturn (4.18 and later) leaves UDP 443 alone.

- **Binary:** built and attested in CI; `wt-edge-release.json` pins it. `setup.sh` downloads it here,
  checks the hash and GitHub's attestation, and the server checks the hash again. Nothing is built there.
- **Made on the server once, shown to nobody:** `/etc/wt-edge/secret` and the certificate's key.
- **Certificate:** `setup.sh <id> wt` brings back the key's request (`wt-certs/<id>.csr.pem`, commit it);
  `wt-edge-certs.yml` issues by DNS-01 with the zone token, which never leaves CI, and commits the
  certificate; `wt-cert.timer` installs it daily if it is for this key and name, from a public
  authority, and later than the one in place, then reloads the edge without dropping a session.
  Until then a placeholder lets it start, and the Worker sends nobody to it.
- **Heartbeat:** `wt-status.timer` posts the edge's load, its pair pool's and its readiness every
  minute to `wt_status_url`, signed with the edge secret. A server not heard from, not ready, nearly
  full, or failing its TURN check is not chosen; one whose pair pool is nearly full is not chosen to
  open a pair.
- **Pair usage:** the same timer then posts the bytes the edge's datagram pairs relayed since its
  last report, by workspace tag, to `wt_pair_usage_url`. The Worker counts them against the
  workspace's relay allowance (`wt_pair_bytes`). A report is written down before it is sent and kept
  until accepted; what the edge counted after the last report is lost if the edge restarts first.
- **Check before changing:** `node plan.mjs <id> --inventory <copy with webtransport on>` here, then
  `./setup.sh <id> wt --dry-run` on the server: every file with its difference, every command.
- **Datagrams:** only the probe uses them (sessions are streams). `deploy/wt-edge/browser-proof.mjs`
  measures them after a 1 s settle, because early echoes were lost while the edge probed its path MTU,
  seen on a home Wi-Fi path. Re-measured without the settle on 2026-12-24 from a home path, 400
  datagrams 10 ms apart from the moment the session was ready (in `deploy/wt-edge`: `cargo run
  --release --example datagram_loss -- <id>.wt.avarok.net <size>`; and the same from headless
  Chromium): no early loss on either relay. A native client lost one datagram of 4,800 at 200 to
  1300 bytes, Chromium none of 3,600 at 200 to 1200. A native client's `max_datagram_size` is 1350
  at ready and 1413 within 300 ms. Chromium reports 1024 throughout, yet carries 1200 bytes and none
  of 1250. Playwright's WebKit (it has `datagrams.createWritable()`, not `datagrams.writable`)
  reports 65535, also carries 1200 and none of 1250, and lost 3 of 1,000 at 200 to 1200 bytes, all
  in the first 200 ms of one 1150-byte run of three. Plan on a fixed 1200, never on what a browser
  reports. Firefox is not measured yet: `.github/workflows/wt-datagram-browsers.yml` measures it, with
  Chromium and WebKit, from GitHub's runners (`deploy/wt-edge/browser-datagrams.mjs`, the same 400
  datagrams with no settle; it fails a leg that loses over 1% at 1200 bytes or under). Its first run
  that passes the Firefox leg is to be cited here; until then the SDK keeps Firefox on the reliable path.

- **Datagram pairs:** a session to `/p/<token>` is one side of a pair of two members' sessions, and
  each datagram it sends goes, as it came, to the other side's session only: one in, at most one
  out, never larger, never queued, and never a WebSocket. The tenant Worker mints the token with a
  key derived from the relay's edge secret (`deploy/wt-edge/src/pair_token.rs`; the vector its
  minter must match is `deploy/wt-edge/tests/fixtures/pair-token.json`). A datagram over 1200
  bytes, over the token's rate, too large for the partner, or with no partner is dropped and
  counted (`edge_pair_datagrams_dropped_total`). A newer session on the same side replaces the old
  one, which is closed with code `0x5001`; a side alone, idle or past its lifetime closes with
  `0x5002`, `0x5003` or `0x5004` (`limits.mjs` `WT` has the values and why).

Turning it on, one server at a time:

1. Set `"webtransport": true` for it and merge; release the edge and pin it in `wt-edge-release.json`.
2. DNS, not proxied: `A` and `AAAA` for `<id>.wt.avarok.net`, to the server's addresses.
3. `./setup.sh <id> wt --dry-run`, then `./setup.sh <id> wt`; commit `wt-certs/<id>.csr.pem`.
4. `gh workflow run wt-edge-certs.yml`; once its PR merges, the server installs it within a day (`sudo systemctl start wt-cert` there: at once).
5. `./share-secret.sh <id> --edge`, then `gh workflow run turn-secrets.yml`.
   The Worker checks the secrets only of servers flagged in the inventory it was deployed with,
   and answers an unflagged one with the same 401 as a wrong secret. Until a Deploy whose *title*
   names a commit containing step 1 is live, the heartbeat 401s whatever the secret. A Deploy run's
   head commit is master's tip when it was dispatched, not what it deployed.
6. Turn the Worker's `WT_ROUTES` on and deploy.
7. After any change to the relay list, prove a real session through each new relay, not only its
   heartbeat: `node deploy/wt-edge/browser-proof.mjs --relay <id> --expect-edge up` (its header has the rest).
   The Worker answers a heartbeat on the new deploy at once; a workspace's object answers a session, and
   one with members online keeps its previous code and relay list for up to 5 minutes after a deploy,
   refusing the new relay with 403 `edge-unauthenticated` until it restarts on the new version.

## VPN proof

The pre-deploy proof of the VPN (`docs/plans/vpn/14`): the agent built with `vpn` runs as an exit
on one relay and as a client on the other, beside coturn and the edge, for one run, then leaves
without a trace. Each server's role and uplink are its `vpn_proof` in `inventory.json`, and `vpn_proof_window` the only UTC hours a run may start, kept 60 minutes clear of both hosts' update and reboot hours. The workspace it signs in to is on a temporary server of its own (`deploy/vpn-proof-env`) and never committed (this repository is public): the
operator sets `VPN_PROOF_SERVER` (`wss://vpnproof-<12 hex>.staging.avarok.net/<org>`, or a server's `<host>:<port>`) for `setup.sh` and `plan.mjs --vpn-proof`, which refuse
to render without it. Removing the proof does not need it. The client's public test endpoints are
the operator's too, `VPN_PROOF_TARGETS` (literal addresses, chosen on the day). With
`VPN_PROOF_AUDIENCE=workspace` the exit serves every member the workspace server says holds Use
VPN (`workspace = true` in its start-up file, `docs/plans/vpn/07` §7.10) instead of the
inventory's named peers, who need Use VPN as well; the renderer refuses it for the client.

What makes it a guest, each enforced and tested in `test/`:

- **Its own everything:** unit, user, state, device and nftables table. It opens no port: its P2P
  UDP is on one the system chooses, and coturn's established/related accept admits the replies. It never names a coturn or edge unit or timer.
- **coturn's firewall drops by policy**, and a drop is final, so the proof's own table holds every
  restriction (the tunnel forwards to the uplink only, never inside, to a relay or to the host
  itself) and is loaded first; the accepts tagged `citadel-vpn-proof` go into the live
  `inet turn` after it and come out by handle before it. The tunnel skips coturn's `notrack`
  chain and is translated into ports 10000-48999, clear of 3478, 443 and the relay range. A
  reload of coturn's firewall flushes both together: never the accepts without the restrictions.
- **The client carries only its targets:** host routes to the granted resolvers and
  `VPN_PROOF_TARGETS`, never a default route and never the host's DNS, so coturn, the edge, SSH
  and the host's lookups stay on its uplink. Refused when rendering: a private, documentation or
  relay address (the exit's included). Refused when installing: a target that is the host's own
  resolver or an SSH peer. Checked once the tunnel is up, and by the run's watch every 30 s. Its
  tunnel is opened by the proof's own copy of the helper (own unit, socket, journal, callers file
  naming only the proof's user and agent); the client's agent has no capability at all.
- **No relay set-up or reboot while it is installed:** `setup.sh relay|wt|reboot` refuse.
- **Its own drop timer**, never the relay's, on each host: ten minutes after it last heard from the
  run (`limits.mjs` `dropMinutes`), the host takes the proof's network changes out by itself.
  `setup.sh` renews it once, over a new login; then only the run's watch does, every round. So the
  operator's machine asleep or cut off ends the proof. `vpn-proof-drill.sh`, first in every run,
  shows it with the watch stopped, and that an agent hung or dead leaves SSH, coturn, the edge, the
  host's lookups and default routes alone.
- **No network of a host's own is the proof's** (`vpn-proof-overlap.mjs`, in `look`), IPv4 or IPv6.
- **Every forwarding and router-advertisement switch is recorded before anything changes** and put
  back exactly on removal. IPv6 forwards per device where the kernel can; otherwise host-wide, with
  `accept_ra` 2 on the uplink and the guard `citadel_vpn` renders (`vpn-proof-nft.mjs`, held to
  the Rust text by a test).
- **What a run on two relays cannot show is shown in CI**, in network namespaces: a destination
  port above 49152 through the exit with coturn's table loaded, failing with either fix out
  (`test/netns/vpn-proof-exit.sh`).
- **The binaries** (agent, benchmark, helper) are CI's (`.github/workflows/vpn-proof-release.yml`), pinned in
  `vpn-proof-release.json`, each unit started with them first (`test/units`); "unpinned" until then, which `setup.sh` refuses.

The run sheet, with its stop conditions, the leak suite and the benchmarks: `vpn-proof-runbook.md`.

