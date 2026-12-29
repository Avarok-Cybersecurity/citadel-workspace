# 5. OS packets: `get_from_os()`

The one new kind of I/O. Everything about tun-rs, threads, batching and offload is inside this
function and the sink beside it. Nothing above it can tell which profile runs.

```rust
pub fn get_from_os(config: OsPackets) -> io::Result<(impl PacketSource, impl PacketSink, OsGuard)>;
```

`OsPackets` says how the device is obtained and how it is driven. Every field is required; there is
no default device, name, MTU or profile.

| Field | Values |
|---|---|
| `device` | `Adopt(fd)`: a descriptor the privileged helper opened (a client on macOS or Linux, a mobile app later). `Open { name }`: open a device by name; at an exit, a persistent device the helper created for the exit's own user (section 5.3). `Helper(pipe)`: Windows, where the helper owns the adapter and passes packets |
| `mtu` | 1280 |
| `profile` | `Balanced` or `MaxThroughput` |
| `offload` | `Off`, or `On` where the platform has it |

`OsGuard` owns the device. Dropping it closes the device, which removes the device's routes with
it, and tells the helper to put DNS and the firewall back ([06](06-client-os.md)).

## 5.1 What tun-rs measured

From the README's "Performance Benchmarks" section (Ubuntu 20.04, i7-13700K, their
`tun-benchmark2`):

| Configuration | Throughput | CPU | Memory | Retransmissions |
|---|---|---|---|---|
| Sync + offload + concurrent | 70.6 Gbps | 124% | 10.6 MB | 2748 |
| Async + offload | 35.7 Gbps | 64.9% | 7.4 MB | 0 |
| Async + offload + BytesPool | 31.4 Gbps | 93.0% | 16.0 MB | 0 |
| Sync + offload + channel | 29.5 Gbps | 90.4% | 14.9 MB | 0 |
| Async, no offload | 8.84 Gbps | 87.6% | 3.7 MB | 326 |

And its "Key Takeaways", each with what we do about it:

| Takeaway | Here |
|---|---|
| "Offload Matters: TSO/GSO improved throughput in this benchmark" | offload on wherever the platform has it (section 5.3) |
| "Concurrent I/O Scales: Dual-threaded sync operations achieve the highest throughput" | the `MaxThroughput` profile is exactly that (section 5.2) |
| "Memory Efficiency: tun-rs uses significantly less memory than Go alternatives" | a fixed, small buffer budget per tunnel (section 5.4); it matters most for a phone's tunnel extension later |
| "Retransmissions Vary: The concurrent sync result includes retransmissions; compare configurations for your workload" | retransmissions are a measured column in our own benchmark, per profile ([14](14-vps-proof-and-benchmarks.md)) |
| "Flexible Performance Profile: Choose async for low CPU usage or sync+concurrent for maximum throughput" | two profiles behind one function |

One caution about scale. Those figures are a device talking to a device. Our tunnel also seals
every packet and sends it across the internet; the SDK's datagram path has been measured at 50,000
packets a second on one connection, around 400 Mbit/s. The device is not our bottleneck. The
profile decides CPU, battery and how close to that ceiling a busy exit gets.

## 5.2 Two profiles

| | `Balanced` | `MaxThroughput` |
|---|---|---|
| tun-rs | `AsyncDevice` on the runtime the process already has | `SyncDevice` shared by two dedicated threads |
| Reading | one task: wait readable, read a batch, hand packets to the pipeline | thread 1 blocks in `recv` (or `recv_multiple`) and hands each **batch**, up to 128 packets, to the source the pipeline polls |
| Writing | one task: write what the pipeline yields | thread 2 drains the sink's queue and writes synchronously, coalescing where offload is on |
| Between the threads and the pipeline | nothing | one bounded hand-off per batch on the way in, two batches deep, which **blocks** the reader when full; on the way out, the bounded inbound queue the plan already has |
| Idle cost | sleeps in the runtime | two parked threads |
| Good for | laptops, phones, anything on a battery | exits and wired desktops moving a lot |

Why a hand-off, and why it is harmless. `get_from_os` returns a source the pipeline polls, so a
thread blocked in `recv` has to pass packets across; an earlier draft said otherwise and was wrong
for the trait this plan defines. The profile stays hidden inside the function, which matters more.
The hand-off is per batch, not per packet: without offload a batch is one blocking read followed
by non-blocking reads until the device is empty. In the README's own table the variant with a
channel still reaches 29.5 Gbps, against our ceiling of about 0.4.

A full hand-off stops the reader, so the device's own queue backs up and TCP inside the tunnel
slows down: the pressure rule of [04](04-data-path.md), section 4.8. Nothing is dropped there. No
buffer pool is added unless the benchmark shows it wins; in that same table the pooled variant is
slower and heavier than plain async.

**Defaults, written explicitly at first run, never implied:**

| Node | Default | Why |
|---|---|---|
| Client on macOS, Windows, Linux | `Balanced` | battery and heat; a home line rarely outruns it |
| Node whose role is `server`, Linux | `MaxThroughput`, with offload where section 5.3 allows it | many clients, mains power |
| A phone's tunnel, later | `Balanced` | the OS caps its memory and CPU |

**Is it a setting?** Yes, one: Settings → VPN → Advanced → Performance: *Balanced* or *Maximum
throughput*, with one line under it: "Maximum throughput uses more processor and battery." An exit
sets it in its start-up file. Nothing switches profile by itself: a tunnel that changes its
behaviour when the charger is pulled is harder to reason about than a setting.

## 5.3 Offload

Linux only. With `offload(true)` the kernel hands over one large TCP segment instead of dozens of
small packets, and accepts a coalesced one back.

**Device to Citadel (segmentation).** `recv_multiple` splits the kernel's super-packet into
ordinary packets of at most the device MTU, with correct checksums. That happens **before** the
pipeline sees anything. So:

- every packet entering `read` or leaving `Serve` is at most 1280 bytes, as without offload;
- each is sealed and sent as its own datagram, or as fragments if the path is narrow;
- a lost datagram costs one segment, never the whole super-packet.

**Citadel to device (coalescing).** `send_multiple` takes the batch of packets that arrived
together and, with its `GROTable`, joins consecutive segments of one connection into a single
write. Only packets that are whole, in order and from one flow are joined; the table is flushed at
the end of every batch, so nothing waits for a segment that may never come.

**Rules that keep it correct:**

- Offload needs the device opened without the packet-information header. We never use that header.
- UDP offload needs a newer kernel; it is asked for and used only if the device reports it.
- Buffers follow tun-rs's stated sizes: one of 10 + 65535 bytes for the read, and a batch of
  packet buffers. They are allocated once.
- The device MTU stays 1280 with offload on. Offload changes how many system calls move the data,
  not the size of anything that crosses the Citadel hop.

**Only on a device this process opened.** tun-rs refuses offload on an adopted descriptor, so
`Adopt` with offload on is refused at configuration time, with a named error.

- A client's device is adopted. Clients run without offload, which costs nothing at their rates.
- An exit's device must not be opened by giving the process that holds keys a capability. Instead
  the helper creates a **persistent** device owned by the exit's own user and configures it; the
  exit then opens it by name with offload on. The kernel lets a device's owner attach without a
  capability. Phase 0 proves that tun-rs's open path does the same. If it does not, exits run
  without offload and the benchmark says whether offload is worth a change upstream.
- A persistent device outlives its process. The helper journals creating it and deletes it on stop
  and at recovery. Clients never use one: "the routes die with the device" is their crash safety.

**Where there is none.** macOS and Windows read and write one packet per call. On Windows the
adapter's ring already delivers packets in bursts without a call each. Both run the same two
profiles; the pipeline cannot tell.

## 5.4 Memory

Fixed at start, per tunnel:

| | Size |
|---|---|
| Read buffer, with offload | 66 KB |
| Packet buffers for one batch (128) | about 180 KB |
| The reader's hand-off, two batches (`MaxThroughput` only) | about 360 KB |
| The same for writing | about 180 KB |
| Citadel's outbound queue (512 datagrams, exists) | about 700 KB |
| Our inbound queue (1024 packets) | about 1.4 MB |
| Reassembly (64 packets) | about 85 KB |
| **Budget for a client tunnel** | **under 4 MB**, gated at 8 MB |

An exit adds a small record per client (addresses, counters, a short queue), bounded by its client
limit.

## 5.5 Targets

Provisional until phase 0 measures the datagram path with 1280-byte packets; then they are fixed
and become gates. Each is measured per profile.

| | `Balanced` | `MaxThroughput` |
|---|---|---|
| Client, one download, wired | at least 150 Mbit/s, or 85% of the line | at least 300 Mbit/s, or 90% of the line |
| Client CPU at 100 Mbit/s | under 60% of one core | under 100% of one core |
| Added round trip, client to exit | under 2 ms at the median | the same |
| Exit, total across clients, 4 cores, with offload if phase 0 allows it | at least 400 Mbit/s | at least 700 Mbit/s |
| TCP retransmissions on a clean path | within 1.5 times the same path without the tunnel | the same; if `MaxThroughput` retransmits more than that, it does not become any default |
| Memory | section 5.4 | section 5.4 |

A release needs the `Balanced` client figures and either exit figure. The rest are reported.
