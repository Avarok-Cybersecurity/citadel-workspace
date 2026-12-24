//! The helper's own check of an `Apply` (11 §11.3, "What it checks again"): the Plan's rules once
//! more, then what only the helper enforces. Refused whole, with the reason's name.

use std::net::IpAddr;

use citadel_vpn::PlanRole;
use citadel_vpn_helper_client::wire::{Apply, Refusal, MAX_CARRIERS, MAX_HOLD_SECS};

/// A carrier is one host the agent reaches outside the tunnel: never everything, never itself.
fn carrier_ok(ip: &IpAddr) -> bool {
    let broadcast = matches!(ip, IpAddr::V4(v4) if v4.is_broadcast());
    !(ip.is_unspecified() || ip.is_loopback() || ip.is_multicast() || broadcast)
}

pub fn admit(apply: &Apply) -> Result<(), Refusal> {
    apply
        .plan
        .check()
        .map_err(|e| Refusal::Plan(format!("{e:?}")))?;
    if apply.plan.role != PlanRole::Client {
        return Err(Refusal::Role);
    }
    if apply.carriers.len() > MAX_CARRIERS || !apply.carriers.iter().all(carrier_ok) {
        return Err(Refusal::Carriers);
    }
    if !(1..=MAX_HOLD_SECS).contains(&apply.hold_limit_secs) {
        return Err(Refusal::HoldLimit);
    }
    Ok(())
}
