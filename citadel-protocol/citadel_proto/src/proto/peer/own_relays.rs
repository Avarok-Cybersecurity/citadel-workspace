//! The workspace's own relays among those an attempt may use. Behind a tunnel they are the only
//! ones asked for this node's outside address (`StunServers::to_ask`).

use citadel_types::proto::RelayClass;
use citadel_wire::stun_servers::StunServers;
use citadel_wire::udp_traversal::turn_relay::{TurnRelayConfig, TurnServerCredential};

use super::p2p_plan::{P2pPlan, PlanStep};

/// `listed` for an attempt that may use the relays of `configs`.
pub(crate) fn stun_servers<'a>(
    listed: &StunServers,
    configs: impl Iterator<Item = &'a TurnRelayConfig>,
) -> StunServers {
    let own =
        |relay: &&TurnServerCredential| RelayClass::of_priority(relay.priority) == RelayClass::Ours;
    let own: Vec<_> = configs
        .flat_map(|config| config.servers.iter().filter(own))
        .cloned()
        .collect();
    listed.clone().with_own_relays(&own)
}

/// The relay configs of `plan`'s steps.
pub(crate) fn of_plan(plan: &P2pPlan) -> impl Iterator<Item = &TurnRelayConfig> {
    plan.steps.iter().filter_map(|timed| match &timed.step {
        PlanStep::Turn(config) => Some(config),
        PlanStep::Direct => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_wire::udp_traversal::turn_relay::TurnPolicy;

    #[test]
    fn a_third_partys_relay_is_not_asked_behind_a_tunnel() {
        let listed: StunServers = "a.example:1,b.example:1,c.example:1".parse().unwrap();
        let relay = |url| TurnServerCredential::new(url, "u", "c", None).unwrap();
        let config = TurnRelayConfig::new(
            vec![
                relay("turn:ours.example:3478").with_priority(0),
                relay("turn:theirs.example:3478").with_priority(u8::MAX),
                relay("turn:unranked.example:3478"),
            ],
            TurnPolicy::Fallback,
        );
        let servers = stun_servers(&listed, std::iter::once(&config));
        assert_eq!(servers.to_ask(true), ["ours.example:3478"]);
    }
}
