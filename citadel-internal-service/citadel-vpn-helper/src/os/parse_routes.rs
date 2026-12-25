//! Reading the machine's route table from the tools' answers. Pure, tested with real output. A
//! line that is not a route this understands is left out: what it carries is the firewall's.

use std::net::{IpAddr, Ipv4Addr};

use citadel_vpn::IpNet;

use crate::core::route::{interface_ok, Row};

fn row(net: Option<IpNet>, dev: &str) -> Option<Row> {
    let net = net.filter(|_| interface_ok(dev) && !matches!(dev, "lo" | "lo0"))?;
    Some(Row {
        net,
        dev: dev.to_owned(),
    })
}

/// `ip -4|-6 route show`: `<net> ... dev <if>`. A kind that sends nothing (`unreachable`, …)
/// starts with a word, not a network.
pub fn ip_rows(text: &str) -> Vec<Row> {
    let one = |line: &str| {
        let t: Vec<&str> = line.split_whitespace().collect();
        let dev = t.iter().position(|w| *w == "dev")?;
        let net = match t.first()?.split_once('/') {
            Some((addr, prefix)) => IpNet::new(addr.parse().ok()?, prefix.parse().ok()?).ok(),
            None => Some(IpNet::host(t.first()?.parse().ok()?)),
        };
        row(net, t.get(dev + 1)?)
    };
    text.lines().filter_map(one).collect()
}

/// `netstat -rn -f inet|inet6`. Left out: `default` lines, neighbours (flag `L`), and routes
/// scoped to one interface (flag `I`), which carry only what is bound to it.
pub fn netstat_rows(text: &str, v4: bool) -> Vec<Row> {
    let one = |line: &str| {
        let t: Vec<&str> = line.split_whitespace().collect();
        let (dest, flags, dev) = (t.first()?, t.get(2)?, t.get(3)?);
        if flags.contains(['L', 'I']) {
            return None;
        }
        let net = if v4 { bsd_v4(dest) } else { bsd_v6(dest) };
        row(net, dev)
    };
    text.lines().filter_map(one).collect()
}

/// `192.168.68/22`, `169.254` (a prefix of whole octets is not printed), `10.0.0.1` (a host).
fn bsd_v4(dest: &str) -> Option<IpNet> {
    let (addr, prefix) = match dest.split_once('/') {
        Some((a, p)) => (a, Some(p.parse::<u8>().ok()?)),
        None => (dest, None),
    };
    let given = addr
        .split('.')
        .map(|o| o.parse::<u8>().ok())
        .collect::<Option<Vec<u8>>>()
        .filter(|o| o.len() <= 4)?;
    let mut octets = [0u8; 4];
    octets[..given.len()].copy_from_slice(&given);
    let prefix = prefix.unwrap_or(given.len() as u8 * 8);
    IpNet::new(IpAddr::V4(Ipv4Addr::from(octets)), prefix).ok()
}

/// `fd00::/64`, `fe80::%en0/64`, `ff02::%en0/32`, `fd00::1` (a host).
fn bsd_v6(dest: &str) -> Option<IpNet> {
    let (addr, prefix) = match dest.split_once('/') {
        Some((a, p)) => (a, Some(p.parse().ok()?)),
        None => (dest, None),
    };
    let addr: IpAddr = addr.split('%').next()?.parse().ok()?;
    match prefix {
        Some(p) => IpNet::new(addr, p).ok(),
        None => Some(IpNet::host(addr)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(rows: Vec<Row>) -> Vec<String> {
        rows.iter()
            .map(|r| format!("{}/{} {}", r.net.addr(), r.net.prefix(), r.dev))
            .collect()
    }

    #[test]
    fn reads_linuxs_table() {
        let v4 = "default via 192.168.1.1 dev wlp2s0 proto dhcp src 192.168.1.20 metric 600\n\
                  0.0.0.0/1 dev citvpn0 scope link\n\
                  8.8.8.0/24 via 192.168.1.1 dev wlp2s0 proto dhcp metric 600\n\
                  unreachable 10.9.0.0/16\n\
                  172.17.0.0/16 dev docker0 proto kernel scope link src 172.17.0.1 linkdown\n\
                  192.168.1.1 dev wlp2s0 proto dhcp scope link metric 600\n";
        assert_eq!(
            read(ip_rows(v4)),
            [
                "0.0.0.0/1 citvpn0",
                "8.8.8.0/24 wlp2s0",
                "172.17.0.0/16 docker0",
                "192.168.1.1/32 wlp2s0"
            ]
        );
        let v6 = "2001:db8:1::/64 dev wlp2s0 proto ra metric 600 pref medium\n\
                  fe80::/64 dev wlp2s0 proto kernel metric 1024 pref medium\n\
                  default via fe80::1 dev wlp2s0 proto ra metric 600 pref medium\n";
        assert_eq!(
            read(ip_rows(v6)),
            ["2001:db8:1::/64 wlp2s0", "fe80::/64 wlp2s0"]
        );
    }

    #[test]
    fn reads_macoss_table() {
        let v4 = "Routing tables\n\nInternet:\n\
            Destination        Gateway            Flags               Netif Expire\n\
            default            192.168.68.1       UGScg                 en0       \n\
            default            link#32            UCSIg           bridge100      !\n\
            127                127.0.0.1          UCS                   lo0       \n\
            169.254            link#17            UCS                   en0      !\n\
            192.168.68/22      link#17            UCS                   en0      !\n\
            192.168.68.1/32    link#17            UCS                   en0      !\n\
            192.168.68.59      ae:df:ae:87:bc:3c  UHLWI                 en0   1170\n\
            192.168.68.60      ae:df:ae:87:bc:3d  UHLS                  en0       \n\
            128.0/1            utun9              USc                 utun9       \n\
            224.0.0/4          link#17            UmCS                  en0      !\n";
        assert_eq!(
            read(netstat_rows(v4, true)),
            [
                "169.254.0.0/16 en0",
                "192.168.68.0/22 en0",
                "192.168.68.1/32 en0",
                "128.0.0.0/1 utun9",
                "224.0.0.0/4 en0"
            ]
        );
        let v6 = "Internet6:\n\
            Destination   Gateway      Flags  Netif Expire\n\
            default       fe80::1%en0  UGcg   en0\n\
            ::1           ::1          UHL    lo0\n\
            fe80::%en0/64 link#17      UCI    en0\n\
            fd3f:6179:3e6f:a77::/64 link#17 UC en0\n\
            2001:db8:5::/64 link#17    UC     en0\n";
        assert_eq!(
            read(netstat_rows(v6, false)),
            ["fd3f:6179:3e6f:a77::/64 en0", "2001:db8:5::/64 en0"]
        );
    }
}
