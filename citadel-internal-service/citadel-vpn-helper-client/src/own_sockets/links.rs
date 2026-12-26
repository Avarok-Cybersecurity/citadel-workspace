//! Which of the machine's links its own default route leaves by, read from the kernel's tables.
//! The tunnel never takes the default route (06 §6.4: it adds more specific ones), so what the
//! default route names is a link of the machine's.

/// `RTF_UP`, and `RTF_REJECT` for a route that refuses.
const UP: u32 = 0x1;
const REJECT: u32 = 0x200;

fn least<'a>(found: impl Iterator<Item = (u32, &'a str)>) -> Option<&'a str> {
    found.min_by_key(|(metric, _)| *metric).map(|(_, dev)| dev)
}

/// From `/proc/net/route`: `Iface Destination Gateway Flags RefCnt Use Metric Mask ...`.
pub fn default_v4(table: &str) -> Option<&str> {
    least(table.lines().filter_map(|line| {
        let f: Vec<&str> = line.split_whitespace().collect();
        let (dev, to, flags, metric, mask) =
            (f.first()?, f.get(1)?, f.get(3)?, f.get(6)?, f.get(7)?);
        let flags = u32::from_str_radix(flags, 16).ok()?;
        let everything = *to == "00000000" && *mask == "00000000";
        (everything && flags & UP != 0 && flags & REJECT == 0)
            .then(|| Some((metric.parse().ok()?, *dev)))?
    }))
}

/// From `/proc/net/ipv6_route`: `to plen from plen via metric refs use flags dev`, in hex.
pub fn default_v6(table: &str) -> Option<&str> {
    least(table.lines().filter_map(|line| {
        let f: Vec<&str> = line.split_whitespace().collect();
        let (to, prefix, metric, flags, dev) =
            (f.first()?, f.get(1)?, f.get(5)?, f.get(8)?, f.get(9)?);
        let flags = u32::from_str_radix(flags, 16).ok()?;
        let everything = to.bytes().all(|b| b == b'0') && *prefix == "00";
        (everything && flags & UP != 0 && flags & REJECT == 0 && *dev != "lo")
            .then(|| Some((u32::from_str_radix(metric, 16).ok()?, *dev)))?
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const V4: &str =
        "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n\
        citvpn0\t00000000\t00000000\t0001\t0\t0\t0\t00000080\t0\t0\t0\n\
        citvpn0\t00000080\t00000000\t0001\t0\t0\t0\t00000080\t0\t0\t0\n\
        wlan0\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0\n\
        eth0\t00000000\t0100000A\t0003\t0\t0\t100\t00000000\t0\t0\t0\n\
        eth0\t0000000A\t00000000\t0001\t0\t0\t100\t00FFFFFF\t0\t0\t0\n";

    #[test]
    fn the_default_route_names_the_link_and_the_tunnels_halves_do_not() {
        assert_eq!(default_v4(V4), Some("eth0"));
        let no_ethernet = V4
            .replace("eth0", "")
            .replace("0003\t0\t0\t100", "0000\t0\t0\t100");
        assert_eq!(default_v4(&no_ethernet), Some("wlan0"));
        assert_eq!(default_v4("Iface\tDestination\n"), None);
    }

    #[test]
    fn an_ipv6_default_that_refuses_is_none() {
        let zero = "0".repeat(32);
        let half = format!("8{}", "0".repeat(31));
        let gw = "fe800000000000000000000000000001";
        let refuse =
            format!("{zero} 00 {zero} 00 {zero} ffffffff 00000001 00000000 00200200       lo\n");
        assert_eq!(default_v6(&refuse), None);
        let table = format!(
            "{zero} 01 {zero} 00 {zero} 00000400 00000001 00000000 00000001  citvpn0\n\
             {half} 01 {zero} 00 {zero} 00000400 00000001 00000000 00000001  citvpn0\n\
             {zero} 00 {zero} 00 {gw} 00000258 00000001 00000000 00000003    wlan0\n\
             {zero} 00 {zero} 00 {gw} 00000064 00000001 00000000 00000003     eth0\n{refuse}"
        );
        assert_eq!(default_v6(&table), Some("eth0"));
    }
}
