# 14. The pre-deploy proof on our relay hosts, and the benchmarks

Before anything is deployed, the tunnel is proved end to end on real networks: the Mac as client,
one of our two relay hosts as the exit, the other as a relay hop.

**This is a plan. Nothing on either host is touched until it is approved.**

## 14.1 The shape

```mermaid
flowchart LR
  mac["the Mac<br/>read"] -- "direct" --> t1["relay host 1<br/>exec (test exit)"]
  mac -- "pinned through" --> t2["relay host 2<br/>hop (VPN relay on)"] --> t1
  t1 --> net(("internet"))
  ws["staging workspace server<br/>signalling only, role off"] -.- mac
  ws -.- t1
  ws -.- t2
```

- Three test accounts in the staging workspace, which is approved for test accounts.
- Host 1 runs the agent from a start-up file with the role `server`. Host 2 runs it with Volunteer
  Mode and VPN relay on. Both are the real binaries, built in CI with the `vpn` feature. Each
  accepts the other two accounts as peers from its start-up file, since a relay must be connected
  directly to both ends.
- The workspace server only introduces them. No VPN packet crosses it, and a check in the proof
  asserts its relayed-byte counter did not move.

## 14.2 It must not disturb the live relays

Both hosts carry people's calls. The proof is a guest there.

| Rule | How |
|---|---|
| Its own service | a separate systemd unit and user; never a change to `coturn`, `wt-edge` or their timers |
| Its own port | one UDP port, outside coturn's listening ports, its relay range, and the edge's UDP 443 |
| Its own device and table | a device name and an `nftables` table of its own; coturn's rendered firewall is not edited |
| Forwarding only where needed | IPv4: switched on for the test device and the uplink only. IPv6: the per-interface switch if the kernel has it; otherwise the host-wide switch, with router advertisements still accepted on the uplink and a rule that drops every forwarded IPv6 packet that is not the tunnel's. Either way the host forwards for nobody it did not forward for before |
| A ceiling | CPU and memory limits on the unit; the test exit's own bandwidth limit set to 300 Mbit/s of the 1 Gbit/s line; each run at most a minute |
| It cannot lock us out | the firewall change is dropped again by itself in five minutes unless a new login gets through, the pattern `deploy/turn/setup.sh` already uses |
| The exit cannot reach in | the exit's default egress rules already block the host's own services and every private address; the relay's "no way in" rule stays true |
| Watched while it runs | coturn's watchdog, and `deploy/turn/probe/cli.mjs` run before, between runs and after |
| Stop conditions | a failed relay probe, the relay's CPU above 70%, or the Worker's own relay check failing: stop the test unit, then look |

## 14.3 Deployed with the tooling that exists

No ad-hoc SSH. The proof is installed the way the WebTransport edge was.

1. **Inventory.** A per-host flag in `deploy/turn/inventory.json`, as `"webtransport": true` is
   one: which role the host plays in the proof, and its port.
2. **Binary.** Built and attested in CI, pinned by digest in a release record beside
   `deploy/turn/wt-edge-release.json`. Nothing is compiled on a host.
3. **Render.** The unit, the start-up file, the firewall table and the limits are rendered from
   the inventory, beside `deploy/turn/render-wt.mjs`. Rendering is pure and tested here.
4. **Look first.** `deploy/turn/plan.mjs` shows what would change without logging in; then the new
   verb on the host with `--dry-run`: every file with its difference, every command.
5. **Install.** `deploy/turn/setup.sh <id> vpn-proof`. Enabling IPv6 forwarding is part of this
   verb, shown in the dry run like every other change, never a command typed on the host.
6. **Remove.** `deploy/turn/setup.sh <id> vpn-proof --remove`: the unit, the user, the table, the
   device, the files, the forwarding switches.

## 14.4 The run

| Step | What | Passes when |
|---|---|---|
| 0 | Snapshot both hosts: units, firewall, every forwarding and router-advertisement setting with its exact value, listening ports. Probe both relays, on IPv4 and on IPv6 | probes green on both families |
| 1 | Dry-run, then install: relay on host 2, exit on host 1 | units active; the live units unchanged; probes still green |
| 2 | Mac: switch on, direct to host 1. The test exit is dual-stack, by the owner's rule that IPv6 is used wherever it can be ([18](18-ipv6.md)) | pages load; the public address seen is host 1's, on IPv4 and on IPv6; DNS answers come from the granted resolver |
| 3 | Leak suite on the Mac: capture the physical interface while canaries run, through the ten moments of [13](13-testing.md) section 13.4 | nothing but the allowed traffic on the physical interface |
| 4 | Pin the path through host 2 | the path card shows the relay; host 2's counters rise; the transfer continues |
| 5 | Turn VPN relay off on host 2 mid-transfer | frames dropped with the reason; the Mac fails over to direct; the UI says so |
| 6 | Benchmarks, section 14.5 | results recorded; live relay probes green between runs |
| 7 | Chaos: restart each test unit; kill the Mac's agent with the kill switch on, then off; sleep and wake the Mac; change its network | each ends in the state [12](12-robustness.md) says it should |
| 8 | Remove from both hosts | |
| 9 | Snapshot again and compare with step 0. Probe both relays on both families | **no difference**: every forwarding and router-advertisement setting is back at the value recorded; probes green |

The record of the run goes in the pull request: a table of steps and results, with no addresses.

## 14.5 Benchmarks: the two I/O profiles

The source for what to measure is tun-rs's README, "Performance Benchmarks" and "Key Takeaways":
offload matters, concurrent I/O scales, memory is low, retransmissions vary by configuration, and
the profile is a choice between low CPU and maximum throughput. So every figure is taken per
profile, and retransmissions are a column of their own.

**Matrix.**

| Where | Profiles | Offload | Path |
|---|---|---|---|
| Mac client → host 1 | Balanced, MaxThroughput | none on macOS | direct; through host 2 |
| Host 2 as a client → host 1 | Balanced, MaxThroughput | off, on | direct |
| Host 1 as the exit | Balanced, MaxThroughput | off, on | under each of the above |

Each cell is run against a baseline: the same transfer on the same path with no tunnel.

**Measured in every cell.**

| | How |
|---|---|
| Throughput | a TCP transfer for 30 s, one stream and eight; UDP at fixed rates up to the cap |
| CPU | the process's, as a share of one core, at 100 Mbit/s and at the maximum |
| Memory | resident size at rest and at the maximum |
| Retransmissions | the transfer's own count, and the kernel's counter on the sender, against the baseline's |
| Added delay | round trip through the tunnel minus the baseline, median and 99th percentile |
| Loss | at each fixed UDP rate |
| Fragments | the share of packets split, and the live budget |

**Targets** are those of [05](05-os-packets.md), section 5.5. In short:

| | Balanced | MaxThroughput |
|---|---|---|
| Mac client, one download | 150 Mbit/s or 85% of the line | 300 Mbit/s or 90% of the line |
| Mac client CPU at 100 Mbit/s | under 60% of a core | under 100% |
| Exit, total, with offload | 400 Mbit/s | 700 Mbit/s (measured below the proof's 300 Mbit/s cap on the shared hosts; the full figure on a host that is not carrying calls) |
| Retransmissions | within 1.5 times the baseline | the same, or it is not a default |
| Client memory | under 4 MB for the tunnel | the same |
| Added delay | under 2 ms at the median | the same |

**What the results decide.**

- The default profile per platform, replacing the provisional ones.
- Whether offload is on by default for Linux exits.
- Whether fragmentation on narrow paths costs enough to justify raising the starting MTU of a
  direct path sooner, which is an SDK question for all datagram traffic.
- The gate values that phase 1 must meet to ship.

## 14.6 What the proof does not cover

- macOS first-run approval, which is a hand check on a clean user.
- Windows, which is phase 2.
- Many clients on one exit: the namespace suite covers correctness; load is measured on a host
  that carries no calls.
