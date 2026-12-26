//! When an undo's failure means its target is already gone (06 §6.6): the kernel took an address
//! or a route with its device, or an earlier try removed it. Such an undo is done. Each tool's own
//! words, matched whole on a line and, where the tool names it, for this undo's own device; any
//! other failure stays a failure and the restore is retried.

use crate::core::route::{macos_device_gone, Route};

fn any_line(output: &str, wanted: impl Fn(&str) -> bool) -> bool {
    output.lines().map(str::trim).any(wanted)
}

fn route_dev(route: &Route) -> &str {
    match route {
        Route::Tunnel { dev, .. } | Route::OnLink { dev, .. } => dev,
        Route::Exception { hop, .. } => &hop.dev,
    }
}

/// Linux `ip` on a device that no longer exists.
fn linux_no_device(output: &str, dev: &str) -> bool {
    let gone = format!("Cannot find device \"{dev}\"");
    any_line(output, |l| l == gone)
}

/// Linux `ip addr del`: the device is gone, or the address is no longer on it, in the errno's
/// words or, from a kernel that explains its refusal, in the kernel's own.
pub fn linux_address_gone(dev: &str, output: &str) -> bool {
    linux_no_device(output, dev)
        || any_line(output, |l| {
            l == "RTNETLINK answers: Cannot assign requested address"
                || l == "Error: ipv4: Address not found."
                || l == "Error: ipv6: address not found."
        })
}

/// Linux `ip route del`: the route's device is gone, or the route is no longer in the table.
pub fn linux_route_gone(route: &Route, output: &str) -> bool {
    linux_no_device(output, route_dev(route))
        || any_line(output, |l| l == "RTNETLINK answers: No such process")
}

/// `resolvectl revert <dev>`: the link went with the device, and its DNS settings with it.
pub fn linux_link_dns_gone(dev: &str, output: &str) -> bool {
    let named = format!("\"{dev}\"");
    any_line(output, |l| {
        l.contains(&named)
            && [
                "Failed to resolve interface",
                "No such device",
                "Unknown interface",
            ]
            .iter()
            .any(|w| l.contains(w))
    })
}

/// macOS `ifconfig <dev> ... -alias`: the device is gone, or the address is no longer on it.
pub fn macos_address_gone(dev: &str, output: &str) -> bool {
    let gone = format!("ifconfig: interface {dev} does not exist");
    any_line(output, |l| {
        l == gone
            || l == "ifconfig: ioctl (SIOCDIFADDR): Can't assign requested address"
            || l == "ifconfig: ioctl (SIOCDIFADDR): Device not configured"
    })
}

/// macOS `route delete`: not in the table, or its utun closed and took it ([`macos_device_gone`]).
pub fn macos_route_gone(route: &Route, output: &str) -> bool {
    macos_device_gone(route, output)
        || any_line(output, |l| {
            l == "route: writing to routing socket: not in table"
                || (["delete net ", "delete host "]
                    .iter()
                    .any(|p| l.starts_with(p))
                    && l.ends_with(": not in table"))
        })
}
