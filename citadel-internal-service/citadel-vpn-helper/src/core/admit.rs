//! The helper's own check of an `Apply` (11 §11.3, "What it checks again"): the Plan's rules once
//! more, then what only the helper enforces. Refused whole, with the reason's name.

use citadel_vpn::PlanRole;
use citadel_vpn_helper_client::wire::{
    is_carrier, Apply, Refusal, KILL_SWITCH_HOLD_SECS, MAX_CARRIERS,
};

pub fn admit(apply: &Apply) -> Result<(), Refusal> {
    apply
        .plan
        .check()
        .map_err(|e| Refusal::Plan(format!("{e:?}")))?;
    if apply.plan.role != PlanRole::Client {
        return Err(Refusal::Role);
    }
    if apply.carriers.len() > MAX_CARRIERS || !apply.carriers.iter().all(is_carrier) {
        return Err(Refusal::Carriers);
    }
    if !(1..=KILL_SWITCH_HOLD_SECS).contains(&apply.hold_limit_secs) {
        return Err(Refusal::HoldLimit);
    }
    Ok(())
}
