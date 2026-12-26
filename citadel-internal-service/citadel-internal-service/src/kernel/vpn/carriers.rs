//! The addresses of the agent's server that the firewall lets out while the tunnel is on.

use std::net::IpAddr;

use crate::kernel::server_address::{explicit, ServerAddress};

/// What `address` resolves to now. Linux needs none: its firewall knows the agent's own
/// connections, wherever they go (`own_connections`).
pub(super) async fn of(address: &str) -> Vec<IpAddr> {
    if cfg!(target_os = "linux") {
        return Vec::new();
    }
    let found = match name(address) {
        Ok(name) => citadel_io::egress::lookup_host(&name)
            .await
            .map_err(|e| e.to_string()),
        Err(why) => Err(why),
    };
    match found {
        Ok(found) => super::tunnel::agent_ports::carriers_of(found.iter().map(|addr| addr.ip())),
        Err(why) => {
            log::warn!(target: "citadel", "[VPN] {address} did not resolve: {why}");
            Vec::new()
        }
    }
}

/// The `host:port` a session's recorded server address is looked up by: a URL, a host alone (a
/// hosted workspace), or already a `host:port`.
fn name(address: &str) -> Result<String, String> {
    let with_port = |host: &str, port: u16| match host.parse::<std::net::Ipv6Addr>() {
        Ok(_) => format!("[{host}]:{port}"),
        Err(_) => format!("{host}:{port}"),
    };
    Ok(match explicit(address)? {
        ServerAddress::WebSocket(url) => with_port(&url.host(), url.port()),
        ServerAddress::HostPort(given) if given.ends_with(']') || !given.contains(':') => {
            // Only the addresses are wanted.
            format!("{given}:0")
        }
        ServerAddress::HostPort(given) => given,
    })
}

#[cfg(test)]
mod tests {
    use super::name;

    #[test]
    fn every_form_an_address_is_recorded_in_can_be_looked_up() {
        for (recorded, looked_up) in [
            ("wss://acme.example.net/", "acme.example.net:443"),
            ("wss://acme.example.net:8443/", "acme.example.net:8443"),
            ("ws://[2001:db8::1]:12349/", "[2001:db8::1]:12349"),
            ("acme.example.net", "acme.example.net:0"),
            ("[2001:db8::1]", "[2001:db8::1]:0"),
            ("server.example.org:12349", "server.example.org:12349"),
            ("192.0.2.7:12349", "192.0.2.7:12349"),
        ] {
            assert_eq!(name(recorded).unwrap(), looked_up);
        }
        assert!(name("wss://").is_err());
    }
}
