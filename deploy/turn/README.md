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
| `setup.sh` | sets up or updates one server: `ssh`, `relay`, `certificate` |
| `share-secret.sh` | copies a server's secret to GitHub without showing it |
| `server/` | what is installed there |
| `probe/cli.mjs` | checks the servers from outside, by relaying through them |
| `test/` | the rendered configuration against a real coturn |

`inventory.json` is what exists; `TURN_POOL` in `deploy/tenant-worker/wrangler.toml` is what members
are given.

## First time

1. **SSH.** `./setup.sh turn1 ssh`, then `turn2`. It needs a key already in place, and the provider's
   console at hand. It holds one session open, proves a new key login works before keeping the new
   settings, and puts the old ones back by itself in 5 minutes otherwise.
2. **The relay.** `./setup.sh turn1 relay`, then `turn2`. It builds the pinned coturn, makes the
   server's secret there, and starts everything. The firewall too is dropped again in 5 minutes
   unless a new login gets through it.
3. **DNS,** not proxied: `A` and `AAAA` for each `host`, to the addresses in `inventory.json`.
4. **The certificate.** `./setup.sh turn1 certificate`, then `turn2`. It renews itself from then on,
   without dropping a call.
5. **Prove it** before anyone is given them, with each secret in the environment (`probe/cli.mjs`):
   `relay`, `closed`, and both again with `--ipv6`.
6. **The secrets.** `./share-secret.sh turn1`, then `turn2`, then `gh workflow run turn-secrets.yml`.
7. **Use them.** List them in `TURN_POOL` and deploy.

## Staying up

- **coturn dies:** systemd starts it again after one second, without limit, and at boot.
- **It runs but does not answer:** `turn-watchdog.timer` asks it every minute and restarts it.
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

Each server relays over IPv6 as well, but GitHub's runners have none and the Worker's check uses
IPv4, so nothing watches it continuously. `probe/cli.mjs --ipv6` checks it from a machine that has
it. Run on one relay against the other, it also needs `--peer-port 49200`.
