//! Names the relay a browser reports for its half of a route: by the URL it was configured with,
//! among the relays this attempt was given. A browser that gives no URL (Firefox) leaves it
//! unnamed, and so do two relays of different names at one URL: a name is known or not given.

use citadel_wire::udp_traversal::turn_relay::{RelayChoice, TurnServerCredential, TurnUrl};
use citadel_wire::udp_traversal::webrtc_types::ReportedRelay;

pub(crate) fn choice_of(reported: &ReportedRelay, given: &[TurnServerCredential]) -> RelayChoice {
    let url = reported
        .url
        .as_ref()
        .and_then(|u| u.parse::<TurnUrl>().ok());
    let mut names = given
        .iter()
        .filter(|server| Some(&server.url) == url.as_ref())
        .map(|server| server.relay.as_ref());
    let first = names.next().flatten();
    let relay = first.filter(|name| names.all(|other| other == Some(*name)));
    RelayChoice {
        // Nobody said whose it is, so VPN does not cross it.
        owner: None,
        relay: relay.cloned(),
        transport: reported.transport.or(url.map(|u| u.transport)),
        samples: Vec::new(),
    }
}

#[cfg(test)]
#[path = "reported_relay_tests.rs"]
mod tests;
