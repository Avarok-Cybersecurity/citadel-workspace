//! A local network around the client, beyond what `setup` gives: a private one with a device on
//! it (.20), and, joined by a test, networks a hostile one could hand out. Everything is on the
//! one physical link; `arrives` watches the far end of it for one packet.

use std::process::{Command, Stdio};

use super::{sh, CLIENT, NET};

pub const DEVICE4: &str = "192.168.50.20";
pub const DEVICE6: &str = "fd50::20";
/// A public address, and the "local" network that claims it.
pub const PUBLIC: &str = "8.8.8.8";

pub fn client(cmd: &str) -> String {
    sh(&format!("ip netns exec {CLIENT} {cmd}"))
}

pub fn far(cmd: &str) -> String {
    sh(&format!("ip netns exec {NET} {cmd}"))
}

/// The far end answers for `there`, and the client is on `mine`'s network.
pub fn join(mine: &str, there: &str) {
    let nodad = if mine.contains(':') { "nodad" } else { "" };
    far(&format!("ip addr add {there} dev vn {nodad}"));
    client(&format!("ip addr add {mine} dev vc {nodad}"));
}

pub fn private_lan() {
    join("192.168.50.2/24", &format!("{DEVICE4}/24"));
    join("fd50::2/64", &format!("{DEVICE6}/64"));
}

/// The far end's link-local address, scoped to the client's link.
pub fn far_link_local() -> String {
    let out = far("ip -6 -o addr show dev vn scope link");
    let addr = out
        .split_whitespace()
        .skip_while(|w| *w != "inet6")
        .nth(1)
        .and_then(|w| w.split('/').next())
        .expect("a link-local address");
    format!("{addr}%vc")
}

/// Sends one UDP packet from the client, by no interface in particular, as a program does.
/// A refusal is quiet: what counts is what arrives.
pub fn send(to: &str, port: u16) {
    let py = "import socket,sys\n\
        a = socket.getaddrinfo(sys.argv[1], int(sys.argv[2]), type=socket.SOCK_DGRAM)[0]\n\
        s = socket.socket(a[0], socket.SOCK_DGRAM)\n\
        if a[0] == socket.AF_INET: s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)\n\
        try: s.sendto(b'lan', a[4])\n\
        except OSError: pass\n";
    let status = Command::new("ip")
        .args(["netns", "exec", CLIENT, "python3", "-c", py, to])
        .arg(port.to_string())
        .status()
        .unwrap();
    assert!(status.success(), "the sender itself failed for {to}");
}

/// Whether a packet to `to` arrives at the far end of the physical link.
pub fn arrives(to: &str, port: u16) -> bool {
    let addr = to.split('%').next().unwrap();
    let family = if addr.contains(':') { "ip6" } else { "ip" };
    let table = format!(
        "table inet one {{ chain c {{ type filter hook prerouting priority -301; policy accept;\n\
         iifname \"vn\" {family} daddr {addr} udp dport {port} counter\n }}\n}}"
    );
    far(&format!("nft -f - <<'EOF'\n{table}\nEOF"));
    send(to, port);
    std::thread::sleep(std::time::Duration::from_millis(200));
    let rules = far("nft list table inet one");
    far("nft delete table inet one");
    !rules.contains("counter packets 0 ")
}

/// A TCP listener on the far end, ended with the test.
pub fn listener(addr: &str, port: u16) -> super::Running {
    let py = "import socket,sys\n\
        s = socket.create_server((sys.argv[1], int(sys.argv[2])), family=socket.AF_INET6)\n\
        while True: s.accept()\n";
    let child = Command::new("ip")
        .args(["netns", "exec", NET, "python3", "-c", py, addr])
        .arg(port.to_string())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    std::thread::sleep(std::time::Duration::from_millis(500));
    super::Running(child)
}

/// Connects to the first of `addrs` that answers, one after another as a program does with a
/// name's addresses. The seconds it took and the address that answered.
pub fn connect(addrs: &[&str], port: u16) -> (f64, String) {
    let py = "import socket,sys,time\n\
        t = time.time()\n\
        got = 'none'\n\
        for a in sys.argv[2:]:\n\
        \x20   try:\n\
        \x20       socket.create_connection((a, int(sys.argv[1])), timeout=5); got = a; break\n\
        \x20   except OSError: pass\n\
        print(time.time() - t, got)\n";
    let out = Command::new("ip")
        .args(["netns", "exec", CLIENT, "python3", "-c", py])
        .arg(port.to_string())
        .args(addrs)
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let (secs, got) = text.trim().split_once(' ').expect("a time and an address");
    (secs.parse().unwrap(), got.to_owned())
}
