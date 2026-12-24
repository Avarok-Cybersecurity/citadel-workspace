# The VPN proof: the run sheet

The steps of `docs/plans/vpn/14` §14.4 as commands, from `deploy/turn` on the Mac. What makes the
proof a guest on the relays is in README.md, "VPN proof". Nothing here is typed on a host.

## Before the day

| Needed | From |
|---|---|
| `vpn-proof-release.json` pinned: `tag`, `sha256`, `bench_sha256` | a dispatch of `.github/workflows/vpn-proof-release.yml` (`-f publish=true`) once the agent's `vpn` feature and its `--vpn-startup` file are in |
| `vpn_proof_server` in `inventory.json` | the staging workspace the three accounts live in |
| The accounts `vpnproof-turn1`, `vpnproof-turn2`, `vpnproof-mac` created in it beforehand (the agent signs in only, never registers; a failed sign-in stops it), and each host's password in `VPN_PROOF_PASSWORD_TURN1` / `_TURN2` | whoever runs the staging workspace |
| `TURN_SECRET_TURN1`, `TURN_SECRET_TURN2` | the same as for `probe/cli.mjs` |
| The exit's `uplink` in `inventory.json` right | the dry run refuses when the default route leaves by another device |
| A third machine with a public IPv4 and IPv6 address, outside both relays, running `probe/udp-echo.py serve <port> <seconds>` on a port above 49152 and `iperf3 -s` | anyone; the proof forwards nothing to the relays' own addresses, so neither relay can be the far end |
| The Mac's agent built with `vpn`, signed in as `vpnproof-mac` | the client lanes |

Pick a directory outside the repository for the run's files: they hold addresses. Below, `$RUN`.

**Rules for the whole run.** It starts only inside `vpn_proof_window` (`./vpn-proof-run.sh window`).
No `setup.sh relay`, `wt` or `reboot` on either host until step 8 is done (`setup.sh` refuses them
while the proof is installed). The relays are probed on IPv4 and IPv6 before, every 30 s during
(the watch), and after. Any failed probe, either host's CPU above 70%, or a failing TURN check, and
the watch removes the proof from both hosts by itself. Keep `npx wrangler tail` running in
`deploy/tenant-worker` (it reads, it changes nothing): a `[turn] ALARM` line is a stop too, and is
`./vpn-proof-run.sh end $RUN` at once.

## The steps

| Step | Command | Passes when |
|---|---|---|
| look | `./plan.mjs turn1 --vpn-proof`, same for `turn2`; then `./vpn-proof-run.sh look $RUN` | every file, command and switch in both dry runs is expected; nothing names coturn or the edge |
| 0, 1 | `./vpn-proof-run.sh begin $RUN` | it snapshotted both hosts, probed both families, installed the relay then the exit, probed again, and started the watch (`$RUN/watch.log`) |
| 2 | Mac: switch on, direct to turn1 | pages load; `curl -4 https://ifconfig.co` and `curl -6 https://ifconfig.co` answer turn1's addresses; `dig +short whoami.ds.akahelp.net TXT` names the granted resolver |
| 2a | `python3 probe/udp-echo.py send <third> <port above 49152>`; then `nc -u -p 50000 <third> <echo port>` | both exchanges come back. Each was shown failing once with its fix out (below) |
| 3 | the leak suite, below | nothing but the allowed traffic on the physical interface |
| 4 | Mac: pin the path through turn2 | the path card shows the relay; turn2's counters rise; a transfer continues |
| 5 | turn2: VPN relay off, mid-transfer | frames dropped with the reason; the Mac fails over to direct; the UI says so |
| 6 | the benchmarks, below | every cell recorded; the watch's probes green between runs |
| 7 | chaos: `./vpn-proof-run.sh unit $RUN turn1 restart`, then `turn2`; kill the Mac's agent with the kill switch on, then off; sleep and wake the Mac; change its network | each ends as `docs/plans/vpn/12` says |
| 8, 9 | `./vpn-proof-run.sh end $RUN` | it stopped the watch, removed both, and **the before/after comparison of both hosts is empty**; both relays answer on both families. Anything else prints `THE HOSTS ARE NOT AS THEY WERE` and exits 1 |

**2a's negative controls**, on the exit, each put back before going on and the step repeated
green afterwards (`$RUN/controls.log` keeps when):

- `./vpn-proof-run.sh control $RUN untracked remove`: the high-destination-port echo must fail;
  then `... untracked restore`;
- `./vpn-proof-run.sh control $RUN nat remove`: the agent's own masquerade keeps the Mac's source
  port, so the exchange from port 50000 must fail; then `... nat restore`.

## The leak suite (step 3)

On the Mac, for the whole of each moment, capture the physical interface (not the tunnel's):

    sudo tcpdump -i en0 -w $RUN/leak-<moment>.pcap

with canaries running: `curl -4` and `curl -6` to a canary host, `dig @<canary resolver>`, and a
UDP probe sent from the physical address the way WebRTC does (`nc -u -s <en0 address> <canary> 3478`).
Allowed on the physical interface: the agent's own servers (the staging workspace and the two
relays), address configuration (DHCP, router solicitations and advertisements, neighbour
discovery), and the local network when that option is on. **Anything else fails**, in each of:

1. steady state; 2. while connecting; 3. the user turns it off; 4. the agent is killed; 5. the
helper is killed; 6. the link is cut and returns; 7. a second network appears and becomes the
default; 8. sleep and wake (link down and up); 9. the exit stops answering
(`./vpn-proof-run.sh unit $RUN turn1 stop`, then `start`); 10. fail-over to another exit (with only one test exit, recorded as not covered).

Judge each capture by its destinations: `tshark -r leak-<moment>.pcap -T fields -e ip.dst -e ipv6.dst | sort -u`,
against the allowed list. Record pass or fail per moment, never the addresses.

## The benchmarks (step 6)

Each run at most a minute. The watch keeps probing; a stop removes everything, as at any other time.

**The I/O profiles** on each host, under the proof's own CPU and memory ceilings:

    ./vpn-proof-run.sh bench $RUN turn1 balanced off 30 1200
    ./vpn-proof-run.sh bench $RUN turn1 balanced on  30 1200
    ./vpn-proof-run.sh bench $RUN turn1 max      off 30 1200
    ./vpn-proof-run.sh bench $RUN turn1 max      on  30 1200

and the same for turn2, which is the "host 2 as a client" row. Each appends one JSON line to
`$RUN/bench.jsonl`: packets and Mbit/s each way, CPU as a share of one core, peak memory, drops.

**Through the tunnel**, from the Mac, direct and pinned through turn2, Balanced then MaxThroughput:

    iperf3 -c <third> -t 30            # one stream
    iperf3 -c <third> -t 30 -P 8       # eight
    iperf3 -c <third> -t 30 -R         # download
    iperf3 -c <third> -u -b 100M -t 30 # and 200M, 290M: loss at each rate

Retransmissions are iperf3's `Retr` column and, on the sender, the kernel's own counter before and
after (`nstat -az TcpRetransSegs` on Linux, `netstat -s -p tcp | grep retransmitted` on the Mac).
Added delay: `ping -c 100` to the third machine through the tunnel minus the same without it, median
and 99th percentile. **Every cell has a baseline**: the same transfer on the same path with the
tunnel off. The exit's own cap is 300 Mbit/s, so no figure above it is expected here.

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
