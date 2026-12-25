//! Phase 0's I/O profile comparison (docs/plans/vpn/14-vps-proof-and-benchmarks.md §14.5, 05
//! §5.1): pumps UDP packets through a real device in both directions for a fixed time and prints
//! one JSON line per run: packets and Mbit/s each way, the process's CPU as a share of one core,
//! its peak resident memory, and the packets the sink's queue dropped.
//!
//! Linux, as root or with CAP_NET_ADMIN, on the relay hosts; never on the shared Mac runner.
//! Every argument is required:
//!
//!   tun_profile_bench --profile balanced|max --offload on|off --seconds 30 --size 1200 \
//!       --name citunb0 --subnet 10.97.0
//!
//! Inbound (OS to source): a thread sends datagrams to <subnet>.2, routed into the device; the
//! source counts them. Outbound (sink to OS): packets addressed to a local socket are written to
//! the sink; the socket counts what arrives. Each direction runs alone, then both at once.

#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("tun_profile_bench runs on Linux only");
    std::process::exit(2);
}

#[cfg(target_os = "linux")]
fn main() {
    linux::main()
}

#[cfg(target_os = "linux")]
mod linux {
    use citadel_tun::*;
    use citadel_vpn::{IfAddr, Packet};
    use futures::{SinkExt, StreamExt};
    use std::net::{Ipv4Addr, UdpSocket};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    struct Args {
        profile: Performance,
        offload: Offload,
        seconds: u64,
        size: usize,
        name: String,
        subnet: [u8; 3],
    }

    fn args() -> Result<Args, String> {
        let a: Vec<String> = std::env::args().skip(1).collect();
        let get = |k: &str| -> Result<String, String> {
            let i = a
                .iter()
                .position(|x| x == k)
                .ok_or(format!("{k} is required"))?;
            a.get(i + 1).cloned().ok_or(format!("{k} needs a value"))
        };
        let profile = match get("--profile")?.as_str() {
            "balanced" => Performance::Balanced,
            "max" => Performance::MaxThroughput,
            o => return Err(format!("--profile {o}: balanced or max")),
        };
        let offload = match get("--offload")?.as_str() {
            "on" => Offload::On,
            "off" => Offload::Off,
            o => return Err(format!("--offload {o}: on or off")),
        };
        let subnet: Vec<u8> = get("--subnet")?
            .split('.')
            .map(|o| o.parse().map_err(|_| "--subnet a.b.c".to_string()))
            .collect::<Result<_, _>>()?;
        let size: usize = get("--size")?.parse().map_err(|_| "--size bytes")?;
        if !(28..=usize::from(MIN_MTU)).contains(&size) {
            return Err(format!("--size between 28 and {MIN_MTU}"));
        }
        Ok(Args {
            profile,
            offload,
            seconds: get("--seconds")?.parse().map_err(|_| "--seconds n")?,
            size,
            name: get("--name")?,
            subnet: subnet.try_into().map_err(|_| "--subnet a.b.c")?,
        })
    }

    /// User plus system CPU of this process, in clock ticks, and its peak resident set in kB.
    fn usage() -> (u64, u64) {
        let stat = std::fs::read_to_string("/proc/self/stat").unwrap_or_default();
        let rest = stat.rsplit(')').next().unwrap_or("");
        let f: Vec<u64> = rest
            .split_whitespace()
            .filter_map(|x| x.parse().ok())
            .collect();
        let ticks = f.get(10).copied().unwrap_or(0) + f.get(11).copied().unwrap_or(0);
        let status = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
        let hwm = status
            .lines()
            .find(|l| l.starts_with("VmHWM:"))
            .and_then(|l| l.split_whitespace().nth(1)?.parse().ok())
            .unwrap_or(0);
        (ticks, hwm)
    }

    fn udp(src: Ipv4Addr, dst: Ipv4Addr, dport: u16, size: usize) -> Vec<u8> {
        let mut p = vec![0u8; size];
        p[0] = 0x45;
        p[2..4].copy_from_slice(&(size as u16).to_be_bytes());
        p[8] = 64;
        p[9] = 17;
        p[12..16].copy_from_slice(&src.octets());
        p[16..20].copy_from_slice(&dst.octets());
        let mut sum: u32 = p[..20]
            .chunks(2)
            .map(|c| u32::from(u16::from_be_bytes([c[0], c[1]])))
            .sum();
        while sum > 0xffff {
            sum = (sum & 0xffff) + (sum >> 16);
        }
        p[10..12].copy_from_slice(&(!(sum as u16)).to_be_bytes());
        p[20..22].copy_from_slice(&7000u16.to_be_bytes());
        p[22..24].copy_from_slice(&dport.to_be_bytes());
        p[24..26].copy_from_slice(&((size - 20) as u16).to_be_bytes());
        p
    }

    async fn run(a: &Args, inbound: bool, outbound: bool) -> std::io::Result<String> {
        let [x, y, z] = a.subnet;
        let (me, peer) = (Ipv4Addr::new(x, y, z, 1), Ipv4Addr::new(x, y, z, 2));
        let config = OsPackets {
            device: DeviceSource::Open(OpenDevice {
                name: a.name.clone(),
                setup: Setup::Configure {
                    addresses: vec![IfAddr::new(me.into(), 24)
                        .map_err(|e| std::io::Error::other(format!("{e:?}")))?],
                },
            }),
            mtu: MIN_MTU,
            profile: a.profile,
            offload: a.offload,
        };
        let (mut source, mut sink, guard) = get_from_os(config)?;
        let stop = Arc::new(AtomicBool::new(false));
        let (got_in, got_out) = (Arc::new(AtomicU64::new(0)), Arc::new(AtomicU64::new(0)));
        let rx = UdpSocket::bind((me, 0))?;
        rx.set_read_timeout(Some(Duration::from_millis(200)))?;
        let port = rx.local_addr()?.port();
        let mut threads = Vec::new();
        if inbound {
            let (stop, payload) = (stop.clone(), vec![0u8; a.size - 28]);
            let tx = UdpSocket::bind((me, 0))?;
            threads.push(std::thread::spawn(move || {
                while !stop.load(Relaxed) {
                    let _ = tx.send_to(&payload, (peer, 9));
                }
            }));
        }
        {
            let (stop, got) = (stop.clone(), got_out.clone());
            threads.push(std::thread::spawn(move || {
                let mut buf = [0u8; 2048];
                while !stop.load(Relaxed) {
                    if rx.recv(&mut buf).is_ok() {
                        got.fetch_add(1, Relaxed);
                    }
                }
            }));
        }
        let packet = Packet(udp(peer, me, port, a.size).as_slice().into());
        let (cpu0, _) = usage();
        let t0 = Instant::now();
        let deadline = t0 + Duration::from_secs(a.seconds);
        let counter = got_in.clone();
        let reading = async move {
            while Instant::now() < deadline {
                match tokio::time::timeout(Duration::from_millis(100), source.next()).await {
                    Ok(Some(Ok(_))) => {
                        counter.fetch_add(1, Relaxed);
                    }
                    Ok(_) => break,
                    Err(_) => {}
                }
            }
        };
        let writing = async {
            while outbound && Instant::now() < deadline {
                for _ in 0..64 {
                    sink.feed(packet.clone()).await?;
                }
                sink.flush().await?;
                tokio::task::yield_now().await;
            }
            Ok::<_, std::io::Error>(())
        };
        let ((), w) = tokio::join!(reading, writing);
        w?;
        let secs = t0.elapsed().as_secs_f64();
        stop.store(true, Relaxed);
        let (cpu1, hwm) = usage();
        let dropped = sink.dropped();
        drop(guard);
        for t in threads {
            let _ = t.join();
        }
        let ticks = 100.0; // USER_HZ on every Linux the relays run
        let (pin, pout) = (got_in.load(Relaxed) as f64, got_out.load(Relaxed) as f64);
        let mbit = |p: f64| p * a.size as f64 * 8.0 / secs / 1e6;
        Ok(format!(
            "{{\"profile\":\"{:?}\",\"offload\":\"{:?}\",\"size\":{},\"inbound\":{inbound},\"outbound\":{outbound},\"seconds\":{secs:.2},\"in_pps\":{:.0},\"in_mbit\":{:.1},\"out_pps\":{:.0},\"out_mbit\":{:.1},\"cpu_core_share\":{:.3},\"peak_rss_kb\":{hwm},\"sink_dropped\":{dropped}}}",
            a.profile, a.offload, a.size, pin / secs, mbit(pin), pout / secs, mbit(pout),
            (cpu1 - cpu0) as f64 / ticks / secs,
        ))
    }

    pub fn main() {
        let a = args().unwrap_or_else(|e| {
            eprintln!("{e}");
            std::process::exit(2)
        });
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("a runtime");
        for (inbound, outbound) in [(true, false), (false, true), (true, true)] {
            match rt.block_on(run(&a, inbound, outbound)) {
                Ok(line) => println!("{line}"),
                Err(e) => {
                    eprintln!("run failed: {e}");
                    std::process::exit(1);
                }
            }
            std::thread::sleep(Duration::from_millis(300));
        }
    }
}
