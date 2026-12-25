# The VPN proof: the run sheet

The steps of `docs/plans/vpn/14` §14.4 as commands, for an exit on turn1 and a client on turn2.
What makes the proof a guest on the relays is in README.md, "VPN proof".

## Before the day

| Needed | From |
|---|---|
| `vpn-proof-release.json` pinned: `tag`, `sha256`, `bench_sha256`, `helper_sha256` | a dispatch of `.github/workflows/vpn-proof-release.yml` from `feat/vpn` (`-f publish=true`), pinned as below |
| `VPN_PROOF_SERVER=<org>.staging.avarok.net` (hosted: no port) in the operator's environment, never committed | the staging workspace the two accounts live in (its details are the operator's, in 0600 files) |
| The accounts `vpnproof-turn1` (the exit) and `vpnproof-turn2` (the client): each host's agent registers its own once, through the agent's Register path, and teardown deregisters both. Their passwords from `./vpn-proof-passwords.sh ~/.citadel-staging` (made once, 0600, never printed), each read into `VPN_PROOF_PASSWORD_TURN1` / `_TURN2`: `export VPN_PROOF_PASSWORD_TURN1="$(cat ~/.citadel-staging/vpnproof-turn1.password)"` | the operator |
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
while the proof is installed). The relays are probed on IPv4 and IPv6 before, every 30 s during
(the watch), and after. Any failed probe, either host's CPU above 70%, a client route outside its
targets, or a failing TURN check, and the watch removes the proof from both hosts by itself. Keep
`npx wrangler tail` running in `deploy/tenant-worker` (it reads, it changes nothing): a
`[turn] ALARM` line is a stop too, and is `./vpn-proof-run.sh end $RUN` at once.

## The steps

| Step | Command | Passes when |
|---|---|---|
| look | `./plan.mjs turn1 --vpn-proof`, same for `turn2`; then `./vpn-proof-run.sh look $RUN` | first line `ipv4: … reach each other directly on UDP` (the agents have no relay to fall back on; `look` stops there if not); every file, command and switch in both dry runs is expected; nothing names coturn or the edge; turn2's routes are the targets only; both pass the uplink check (each host's IPv4 and IPv6 default routes leave by its `uplink`, `ens3`) |
| 0, 1 | `./vpn-proof-run.sh begin $RUN` | it snapshotted both hosts, probed both families, installed the exit then the client (each agent registers its account once, then signs in), checked turn2's own traffic stays on its uplink, probed again, and started the watch (`$RUN/watch.log`) |
| 1a | `begin` prints `waiting for the client's tunnel` | it says the tunnel carries the targets. It waits 5 minutes at most (`limits.mjs` `tunnelWaitSeconds`), the watch probing throughout; past that it removes the proof from both hosts and fails. No permission is granted on staging: the exit serves by the names in its start-up file. If staging refuses a registration (a human check, an invite), the run ends here: ask, change nothing |
| 2 | on turn2: `ip route get <each target>` and `curl -4`/`curl -6 --resolve` to the iperf3 server's address; `resolvectl status` unchanged | each target leaves by the tunnel's device; turn1's addresses are the ones the far end sees (the iperf3 server's own report); turn2's DNS settings are as in the step 0 snapshot |
| 2a | on turn2, the STUN binding and the source-port-50000 `dig` below | both families answer through the tunnel. Each was shown failing once with its fix out (below); the port-above-49152 case is CI's |
| 2b | on turn2, as root: `ss -Hunp \| grep "pid=$(systemctl show -p MainPID --value citadel-vpn-proof),"` (the process name is cut to 15 characters, so match the PID); `ip route get` and `dig example.com @` each granted resolver | the path is recorded: **direct** when the agent's UDP peer is turn1, **relay** otherwise (which relay by name, never its address); both resolvers answer, each by the tunnel's device |
| 3 | the leak suite, below | on turn2's physical interface, nothing to a target except inside the carrier to turn1 |
| 4, 5 | the one-relay hop and the relay switched off | not on these hosts: CI's (below) |
| 6 | the benchmarks, below | every cell recorded; the watch's probes green between runs |
| 7 | chaos: `./vpn-proof-run.sh unit $RUN turn1 restart`, then `turn2`; on turn2 `systemctl kill citadel-vpn-proof` (the agent gone: on_agent_gone = restore) and `systemctl restart citadel-vpn-proof-helper` | each ends as `docs/plans/vpn/12` says, and after each the watch's scope check is green again or has stopped the run |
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
its traffic must appear only as the carrier between turn2 and turn1 (direct, or through a relay: record which).
Everything else on the interface is the relay's own (coturn, the edge, the workspace, address
configuration) and is not judged. Each of:

1. steady state; 2. while connecting (`./vpn-proof-run.sh unit $RUN turn2 restart`); 3. the agent
stopped; 4. the agent killed; 5. the helper killed; 6. the exit stops answering
(`./vpn-proof-run.sh unit $RUN turn1 stop`, then `start`). The link cut, a second network, sleep
and wake, and fail-over to another exit are a desktop's moments: recorded as not covered here.

Judge each capture on turn2: `tshark -r /root/leak-<moment>.pcap -T fields -e ip.dst -e ipv6.dst | sort -u`
must not contain a target. Delete the captures before step 8 (`rm /root/leak-*.pcap`): the
snapshot does not look at /root, so this is the operator's to do. Record pass or fail per moment,
never the addresses.

## The benchmarks (step 6)

Each run at most a minute. The watch keeps probing; a stop removes everything, as at any other time.

**The I/O profiles** on each host, under the proof's own CPU and memory ceilings:

    ./vpn-proof-run.sh bench $RUN turn1 balanced off 30 1200
    ./vpn-proof-run.sh bench $RUN turn1 balanced on  30 1200
    ./vpn-proof-run.sh bench $RUN turn1 max      off 30 1200
    ./vpn-proof-run.sh bench $RUN turn1 max      on  30 1200

and the same for turn2. The exit runs with offload off (its start-up file's `offload = "off"`), the
baseline: these rows are the offload measurement. Each appends one JSON line to `$RUN/bench.jsonl`: packets and Mbit/s each
way, CPU as a share of one core, peak memory, drops.

**Through the tunnel**, on turn2 against the public iperf3 server (its address is a target):

    iperf3 -c <server> -t 30            # one stream
    iperf3 -c <server> -t 30 -P 8       # eight
    iperf3 -c <server> -t 30 -R         # download

if iperf3 is already on turn2; nothing is installed for the proof. Without it, `curl -o /dev/null
-w '%{speed_download}'` of a large file from a target address over HTTPS is the download figure,
recorded as such. Retransmissions: `nstat -az TcpRetransSegs` before and after. Added delay:
`ping -c 100` to the server through the tunnel against the same from turn1 directly, median and 99th
percentile. **Every cell has a baseline**: the same transfer from turn1 itself, tunnel not involved.
The exit's own cap is 300 Mbit/s, so no figure above it is expected.

## What the run cannot show, and where it is shown instead

| Not on these hosts | Why | Where instead |
|---|---|---|
| A destination port in 49152-65535 through the exit | no public service listens there | CI, `test/netns/vpn-proof-exit.sh`: with coturn's rendered table, the exchange leaves translated into 10000-48999 and comes back, both families; fails with the notrack skip out, and with the proof's range out |
| The one-relay hop, and the VPN relay switched off mid-transfer | the proof has two hosts, an exit and a client | a namespace test of three vpn-built agents (client, relay, exit): not yet written, since it needs the agent with `vpn` in CI |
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
