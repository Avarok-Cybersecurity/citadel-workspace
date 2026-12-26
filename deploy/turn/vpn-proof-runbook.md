# The VPN proof: the run sheet

The steps of `docs/plans/vpn/14` §14.4 as commands, for an exit on turn1 and a client on turn2.
What makes the proof a guest on the relays is in README.md, "VPN proof".

## Before the day

| Needed | From |
|---|---|
| `vpn-proof-release.json` pinned: `tag`, `sha256`, `bench_sha256`, `helper_sha256` | a dispatch of `.github/workflows/vpn-proof-release.yml` from `feat/vpn` (`-f publish=true`), pinned as below |
| `VPN_PROOF_SERVER=wss://vpnproof-<12 hex>.staging.avarok.net/<org>` in the operator's environment, never committed | a workspace on the night's own temporary server ("The server" below). Any staging workspace is refused |
| The accounts `vpnproof-turn1` (the exit) and `vpnproof-turn2` (the client), on that server only: each host's agent registers its own once, through the agent's Register path, and teardown deregisters both. If either has to be registered again on the same server, use new names for both, or remove the proof from both hosts first: an agent's stored identity is refused for a new account. Their passwords from `./vpn-proof-passwords.sh ~/.citadel-staging` (made once, 0600, never printed), each read into `VPN_PROOF_PASSWORD_TURN1` / `_TURN2`: `export VPN_PROOF_PASSWORD_TURN1="$(cat ~/.citadel-staging/vpnproof-turn1.password)"` | the operator |
| `VPN_PROOF_TARGETS=<a>,<b>,...`: the literal addresses of a public dual-stack iperf3 server and a STUN server on UDP 3478, picked on the day; the granted resolvers are always added | the operator. `setup.sh` refuses private, documentation and relay addresses; the client's install refuses any that is turn2's own resolver or an SSH peer of it |
| `VPN_PROOF_SECRETS=<dir>`: the two relays' TURN secrets, for the probes only. `./vpn-proof-secrets.sh copy <dir>` last of all, shortly before `begin`; teardown deletes both and says so. If the run is called off or moved, `./vpn-proof-secrets.sh delete <dir>` | the relays themselves, with the owner's approval for this run |
| Both hosts' `uplink` in `inventory.json` right | the dry run refuses when the default route leaves by another device |

**Pinning the release.** `gh workflow run vpn-proof-release.yml --ref feat/vpn -f publish=true`
builds three binaries: the agent, `tun_profile_bench` and the helper. Once it is green, the release
`vpn-proof-agent-<12-character sha>` names in its notes the hashes to pin. Set `version` and `tag`
to that tag, and `sha256`, `bench_sha256` and `helper_sha256` from the notes. Check each against
the release's own files (`gh release download <tag> --pattern '*.sha256'`) and run
`gh attestation verify` on each binary, then commit the record. `./plan.mjs turn1 --vpn-proof`
then prints the hashes where it said "setup.sh refuses".

**The server.** `.github/workflows/vpn-proof-env.yml`, dispatched from `feat/vpn`, makes a third
copy of the hosted server beside production and staging, for one night. Without `-f send=true` each
action only prints what it would do.

1. `gh workflow run vpn-proof-env.yml --ref feat/vpn -f action=check -f send=true`. A cost it can
   read stops here. What it cannot read, it says, and that alone does not stop a create.
2. The same with `action=delete`, **while nothing exists**. It must end in "nothing to do", having
   seen production and staging in the listing. It only reads: no note, no issue. This proves the
   token, the record's permission and the listings before anything depends on them.
3. The operator's token: 32 bytes from the system's random source, made for this environment alone
   and kept in an 0600 file. **Never a password, nor made from one**: the salt and the verifier are
   public in the run's inputs, and their hash is fast to guess against.
4. `action=create` with `proof_salt` and `proof_verifier`. It opens the issue "The VPN proof
   environment is up", then makes the database, the Worker and the route, noting each. Create it
   less than 12 hours before the run ends: from then on the schedule may delete it. **If it fails,
   for any reason, dispatch the delete at once and read its last message**, as in 7. A Worker listed
   too late to be noted, or a runner that died partway, makes the delete refuse by design: tell the
   lead the exact message, and wait.
5. At once, **in a terminal of its own that stays open**:
   `deploy/vpn-proof-env/deadline.sh start $RUN "$(command -v gh)"`. It waits there and asks for
   the delete 20 hours later, if that same environment is still the one that is up. It ends, asking
   for nothing, when that terminal closes, the session that started it ends or the machine
   restarts. Then run the same command again: it goes on to the time kept in `$RUN`. While it is
   not running, only the workflow's schedule (below) removes a forgotten environment. So look at
   that terminal before `begin` and again after teardown.
6. Make the workspace with the operator's token, set `VPN_PROOF_SERVER`, then prove the server
   before `begin`, from `citadel-internal-service/citadel-internal-service`:

       CITADEL_VPN_PROOF_SERVER=$VPN_PROOF_SERVER cargo test --features vpn --test integration a_server_of_another_build -- --ignored --nocapture

   It checks the server's certificate, registers two accounts of its own, carries a VPN frame each
   way, twice, and deregisters both. It must print `CARRIED each way` twice and `DEREGISTERED` with
   `Ok(())` twice, and pass. Anything else, and there is no `begin`.
7. **At once after teardown, always**: `action=delete` with `send=true` again. It is done only when
   its log ends in `PROVED GONE` ("nothing to do" when nothing was made). Judge it by its log, never by the run's
   colour: a red run may have failed in a later step, so say which. **If it does not, stop and tell the lead the exact message at
   once, at any hour**: do not leave it to the schedule, and remove nothing by hand unasked. Then
   `deadline.sh cancel $RUN "$(command -v gh)"`, which refuses while the issue is open.
8. Note when the first scheduled run on master came, and what it said.

**While an environment is up, nobody edits or removes on master** the workflow, `deploy/vpn-proof-env/`,
`deploy/adapters/cloudflare/vpn-proof.mjs` or the `[ports.deploy]` line and `apex` of
`deploy/profiles/production.toml` and `staging.toml`: the unattended delete runs from them.

It must be gone within 24 hours, whatever happened, by the first of three that works: the delete
above; `deadline.sh`, while what started it is there; the workflow's schedule, from 12 hours on, which GitHub may start many hours
late. The next morning someone checks that the issue is closed. **If none works, or the runner died
in the middle of a create, a person asked to follows the steps in the issue by hand.** They are these:

1. Cloudflare dashboard, zone `avarok.net`, Workers Routes: the route
   `vpnproof-<12 hex>.staging.avarok.net/*`, with the id in the issue.
2. Workers & Pages: the Worker `citadel-tenant-vpn-proof`. Its Durable Objects go with it.
3. Storage & Databases, D1: the database `citadel-control-vpn-proof`, with the id in the issue.
4. It is gone when none of the three is listed and Durable Objects lists no namespace of that
   Worker. One that was never there was never made. Remove nothing with any other name; then close
   the issue.

There is no third machine (the owner's decision) and no Mac in the run: **the client is turn2**,
its agent the unprivileged proof user, its tunnel opened by the proof's own helper. The tunnel
carries host routes to the targets and nothing else: no default route, no DNS change, so coturn,
the edge, SSH and turn2's own lookups stay on its physical interface. The install checks that
once the tunnel is up, and the watch checks it every 30 s. Two things move to CI instead, in
network namespaces: a destination port above 49152 through the exit, each fix shown needed
(`test/netns/vpn-proof-exit.sh`); and the hop through a VPN relay, with the relay switched off
(see "What the run cannot show" below).

Pick a directory outside the repository for the run's files: they hold addresses. Below, `$RUN`.
Commands "on turn2" are typed in a login to turn2 (`ssh` as for `setup.sh`), as root where they
capture; everything else is from `deploy/turn` on this machine.

**Rules for the whole run.** It starts only inside `vpn_proof_window` (`./vpn-proof-run.sh window`).
No `setup.sh relay`, `wt` or `reboot` on either host until step 8 is done (`setup.sh` refuses them
while the proof is installed). `begin` needs 100 minutes of the window left, and the watch ends the run and removes the proof 15
minutes before the window closes. **A full run takes about 2 hours, the drill
before it about 10 minutes and the teardown about 15: start 2 h 25 min before the close.** That has never been timed. The steps are in the order
that matters, so when time runs short drop benchmark steps from the end of the list, never the leak
suite, the chaos step or the teardown.
The relays are probed on IPv4 and IPv6 before, every 30 s during
(the watch), and after. **This machine must stay awake** (`caffeinate -i` in
another terminal): ten minutes after a host last hears from the watch, it takes the proof off by itself.
Any failed probe, a probe slower than its limit (below), either host's CPU above 70%, a client route outside its
targets, or a failing TURN check, and the watch removes the proof from both hosts by itself. Keep
`npx wrangler tail` running in `deploy/tenant-worker` (it reads, it changes nothing): a
`[turn] ALARM` line is a stop too, and is `./vpn-proof-run.sh end $RUN` at once.

**Only the probes cross a relay.** They use the two TURN secrets, on this machine alone. The proof's
server has none and names no relay, so every step's VPN traffic goes straight from turn2 to turn1.
How the VPN behaves through a relay is not shown by this run, and must not be read into it.

If the session ends during a step, note the time and send the agent's log to the lead.

**People may be on calls.** The relays carry theirs throughout. Before anything is installed,
`begin` measures for at least 10 minutes and 10 probes (`limits.mjs` `load`): how long a probe takes
to be given a relay and to be relayed, how many calls are on, and the Mbit/s of each uplink. From
then on **the run stops, and removes the proof, at the first probe whose middle time for either is
over all three of: the slowest of the baseline; 1.5 times its median; its median plus 10 ms.**
`node vpn-proof-load.mjs degraded $RUN/baseline.json <probe output>` says the same by hand. A
restarting agent (15 s apart, for as long as the proof is installed) is stopped by the removal too.

## The steps

| Step | Command | Passes when |
|---|---|---|
| look | `./plan.mjs turn1 --vpn-proof`, same for `turn2`; then `./vpn-proof-run.sh look $RUN` | first line `ipv4: … reach each other directly on UDP` (the agents have no relay to fall back on; `look` stops there if not); both hosts say none of the proof's networks is among their own (or `look` stops: an unattended client waits for ever on an overlap; choose another in `limits.mjs`, change nothing on a host); every file, command and switch in both dry runs is expected; nothing names coturn or the edge; turn2's routes are the targets only; both pass the uplink check (each host's IPv4 and IPv6 default routes leave by its `uplink`, `ens3`) |
| 0, 1 | `./vpn-proof-run.sh begin $RUN` | it snapshotted both hosts, took the baseline (10 minutes, nothing changed yet), installed the exit then the client (each agent registers its account once, then signs in), checked turn2's own traffic stays on its uplink, probed again, and started the watch (`$RUN/watch.log`) |
| 1a | `begin` prints `waiting for the client's tunnel` | it says the tunnel carries the targets. It waits 5 minutes at most (`limits.mjs` `tunnelWaitSeconds`), the watch probing throughout; past that it removes the proof from both hosts and fails. No permission is granted on staging: the exit serves by the names in its start-up file. If staging refuses a registration (a human check, an invite), the run ends here: ask, change nothing |
| 1b | `begin` prints `drill 1` to `drill 3` | the client's agent and helper hung, then its agent killed, then this machine silent (its watch stopped, the hosts' leases short): each time a new login to both hosts, both relays on both families, the edge, the hosts' lookups and default routes are as before, turn2 has no firewall table of the helper's, and in the last each host put its own network back as at step 0. Then the proof goes on again. Any failure removes it: there is no run |
| 2 | on turn2: `ip route get <each target>` and `curl -4`/`curl -6 --resolve` to the iperf3 server's address; `resolvectl status` unchanged | each target leaves by the tunnel's device; turn1's addresses are the ones the far end sees (the iperf3 server's own report); turn2's DNS settings are as in the step 0 snapshot |
| 2a | on turn2, the STUN binding and the source-port-50000 `dig` below | both families answer through the tunnel. Each was shown failing once with its fix out (below); the port-above-49152 case is CI's |
| 2b | on turn2, as root: `ss -Hunp \| grep "pid=$(systemctl show -p MainPID --value citadel-vpn-proof),"` (the process name is cut to 15 characters, so match the PID); `ip route get` and `dig example.com @` each granted resolver | the agent's UDP peer is turn1: **direct**, the only path there is. Any other peer fails the step: nothing here gives the agents a relay; both resolvers answer, each by the tunnel's device |
| 3 | the leak suite, below | on turn2's physical interface, nothing to a target except inside the carrier to turn1 |
| 4, 5 | the one-relay hop and the relay switched off | **not covered by this run**: the proof's server gives its members no relay (its `TURN_POOL` is empty), so a hop cannot happen. Nor yet in CI (below) |
| 7 | chaos: `./vpn-proof-run.sh unit $RUN turn1 restart`, then `turn2`; then `turn2 kill-helper` | each ends as `docs/plans/vpn/12` says, and after each the watch's scope check is green again or has stopped the run |
| 6 | the benchmarks, below | every cell recorded; the watch's probes green between runs |
| 8, 9 | `./vpn-proof-run.sh end $RUN` | it stopped the watch, removed the client then the exit (each deregistering its staging account once its agent stopped, before its store went; a refused deregister fails the removal by name after the host is clean), and **the before/after comparison of both hosts is empty**, routes and DNS included; both relays answer on both families. Anything else prints `THE HOSTS ARE NOT AS THEY WERE` and exits 1 |

**2a's negative controls**, on the exit, each put back before going on and the step repeated
green afterwards (`$RUN/controls.log` keeps when):

- `./vpn-proof-run.sh control $RUN untracked remove`: the STUN binding (destination 3478, in the
  same untracked set as 49152-65535) must fail in both families; then `... untracked restore`;
- `./vpn-proof-run.sh control $RUN nat remove`: the agent's own masquerade keeps the client's source
  port, so the `dig` from port 50000 must fail; then `... nat restore`.

The two checks, on turn2 (the client's install put the script there), each target address of the
right kind:

    python3 /usr/local/lib/citadel-vpn-proof/vpn-proof-udp.py stun <STUN server, IPv4>   # and its IPv6
    python3 /usr/local/lib/citadel-vpn-proof/vpn-proof-udp.py dns 9.9.9.9                # and 2620:fe::fe

`stun` sends to destination port 3478, which coturn's raw chain marks untracked like 49152-65535;
`dns` sends from source port 50000, so the answer comes back to a port in that set unless the exit
translated it into its own range.

## The leak suite (step 3)

On turn2, for the whole of each moment, capture its physical interface (not the tunnel's):

    tcpdump -i <uplink> -w /root/leak-<moment>.pcap 'not port 22'

with canaries running on turn2 as the proof's user: `curl -4` and `curl -6` to each target,
`dig @9.9.9.9` and `dig @2620:fe::fe`. Allowed to a target on the physical interface: **nothing**;
its traffic must appear only as the carrier between turn2 and turn1 (direct: there is no relay to use).
Everything else on the interface is the relay's own (coturn, the edge, the workspace, address
configuration) and is not judged. Each of:

in this order, `unit` being `./vpn-proof-run.sh unit $RUN`: 1. steady state; 2. the exit stops
answering (`unit turn1 stop`, then `start`); 3. the exit's agent dies (`unit turn1 kill`); 4. while
connecting (`unit turn2 restart`); 5. the helper killed (`unit turn2 kill-helper`); 6. the agent
stopped (`unit turn2 stop`, then `start`); **last**, 7. the agent killed (`unit turn2 kill`). Always
through `unit`: it alone tells the watch the tunnel may be away, for four minutes; any other gap
ends the run. The link cut, a second network, sleep
and wake, and fail-over to another exit are a desktop's moments: recorded as not covered here.

Judge each capture on turn2: `tshark -r /root/leak-<moment>.pcap -T fields -e ip.dst -e ipv6.dst | sort -u`
must not contain a target. Delete the captures before step 8 (`rm /root/leak-*.pcap`): the
snapshot does not look at /root, so this is the operator's to do. Record pass or fail per moment,
never the addresses.

**What holds the targets here is their routes, not a firewall.** The client's file says
`on_agent_gone = "hold"`, and a plan of named networks has no firewall rule: turn2 never gets one.

- **Moments 2 and 3, the path lost with the client's agent alive.** The routes stay on the device
  and the canaries go nowhere. While the path is down check `ip route get` for each target; after
  it, that the tunnel came back unaided. Keep both agents' reasons:
  `journalctl -u citadel-vpn-proof --since <start> | grep -iE 'stopped|closed'`. A canary on the
  physical interface, or a target leaving by the uplink, is **a real failure**, `RelayRuleClosed`
  or any other reason: stop there, `./vpn-proof-run.sh end $RUN`, and report it. No benchmarks.
- **Moment 7, the agent killed.** This build takes the routes off with the agent, so the canaries
  go out in the clear. Record it as **a known failure**: not a pass, not expected behaviour. The run
  may go on. If they do not go out, say so: the code was misread. **The second night repeats it
  with the fix in, and it must pass.**

**The ten-minute limit.** When the workspace is lost and the exit stays unreachable, this build ends
its block ten minutes after the tunnel stopped carrying, even once the session is back: the tunnel
says `Stopped(ExitUnreachable)` and traffic goes out without the VPN. That is known, not a leak
found here; keep a moment that holds a block after losing the workspace under ten minutes. Traffic
getting out **before** ten minutes is a leak.

## The benchmarks (step 6)

Each run at most a minute, and only through `vpn-proof-bench.sh`, which measures nothing unless the
watch is running and content. The watch keeps probing; a stop removes everything, as at any other
time, and the bench then refuses.

**Through the tunnel**, from turn2 against the public iperf3 server (its address is a target), the
next step each time it is called, lowest rate first (`limits.mjs` `load.steps`: 10, 50 and 100
Mbit/s, then uncapped with one stream, with eight, and download):

    ./vpn-proof-bench.sh tunnel $RUN <server>

It waits two rounds of the watch after each step before the next may run. **An uncapped step is
skipped, and written down as skipped, while any call is on a relay** or when that cannot be read.
It does not wait for the call to end: do not repeat it to get past one.

**The I/O profiles** on each host, under the proof's own CPU and memory ceilings:

    ./vpn-proof-bench.sh profile $RUN turn1 balanced off 30 1200
    ./vpn-proof-bench.sh profile $RUN turn1 balanced on  30 1200
    ./vpn-proof-bench.sh profile $RUN turn1 max      off 30 1200
    ./vpn-proof-bench.sh profile $RUN turn1 max      on  30 1200

and the same for turn2 (`max` is skipped during a call, too). The exit runs with offload off (its
start-up file's `offload = "off"`), the baseline: these rows are the offload measurement. Each
appends one JSON line to `$RUN/bench.jsonl`: packets and Mbit/s each way, CPU as a share of one
core, peak memory, drops.

The tunnel steps run only if iperf3 is already on turn2; nothing is installed for the proof. Without it,
`curl --limit-rate 1M --max-time 30 -o /dev/null -w '%{speed_download}'` of a large file from a target
address over HTTPS, then `6M`, then `12M` (8, 48 and 96 Mbit/s), each only after two content rounds
in `$RUN/watch.log`, is the download figure, recorded as such; never without `--limit-rate`. Retransmissions: `nstat -az TcpRetransSegs` before and after. Added delay:
`ping -c 100` to the server through the tunnel against the same from turn1 directly, median and 99th
percentile. **Every cell has a baseline**: the same transfer from turn1 itself, tunnel not involved. It takes the relay's uplink as much as the tunnel's does: the same steps, the same order, and nothing uncapped during a call.
The exit's own cap is 300 Mbit/s, so no figure above it is expected.

## What the run cannot show, and where it is shown instead

| Not on these hosts | Why | Where instead |
|---|---|---|
| A destination port in 49152-65535 through the exit | no public service listens there | CI, `test/netns/vpn-proof-exit.sh`: with coturn's rendered table, the exchange leaves translated into 10000-48999 and comes back, both families; fails with the notrack skip out, and with the proof's range out |
| The one-relay hop, and the VPN relay switched off mid-transfer | the proof has two hosts, an exit and a client | a namespace test of three vpn-built agents (client, relay, exit): not yet written, since it needs the agent with `vpn` in CI |
| A tunnel over our own coturn relays, when no direct path forms | two reasons, each enough: the proof's server names no relay (`TURN_POOL` is empty), and an unattended agent never asks for one (its peer connections say `turn: None`) | **not covered**, and a server with relays would not cover it: the agent has to ask first |
| **The main kill switch**: everything through the VPN, held by firewall rules, with the agent alive or dead | it would cut a relay off; the client here sends named networks only, which have no firewall rule | **not covered live.** A namespace test in CI, before release |
| UDP loss at set rates (`iperf3 -u`) | public servers refuse or limit it | not shown: recorded as not covered |
| Throughput near the 300 Mbit/s cap | a public server is shared and often slower | recorded with the server's own baseline beside it |
| A desktop's moments (link cut, second network, sleep, fail-over) | a relay is not a desktop | the client lanes' own tests |

## The record

Goes in the pull request, as one table, with **no addresses**:

| Step | Result | Note |
|---|---|---|
| 0 | probes green, v4 and v6 | |
| 1 | installed; live units unchanged | |
| ... | | |
| 9 | comparison empty, both hosts; probes green | |

then the benchmark table of §14.5 (per cell: Mbit/s, CPU, memory, retransmissions against the
baseline, added delay median and p99, loss per rate), and what the results decide.
