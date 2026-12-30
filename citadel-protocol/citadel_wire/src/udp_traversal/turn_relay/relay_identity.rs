//! Which TURN server carries a relayed path, as the application names it: a label and, when
//! known, a region. Never a host or an address, so it may be shown and reported freely.

/// The application's name for one TURN server (`TurnServerCredential::with_relay`).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct TurnRelayIdentity {
    /// What the server is called on screen, e.g. "Avarok relay 1" or "Cloudflare TURN".
    pub label: String,
    /// Where it is, e.g. "US East"; `None` for an anycast provider or when unknown.
    pub region: Option<String>,
}

impl TurnRelayIdentity {
    /// The longest label or region accepted, in characters: a name for a chip, not a payload.
    pub const MAX_CHARS: usize = 64;

    /// `None` when `label` is empty or either part is longer than [`Self::MAX_CHARS`] or holds a
    /// control character: such a name is dropped rather than shown cut or garbled.
    pub fn new(label: impl Into<String>, region: Option<String>) -> Option<Self> {
        let label = label.into();
        let shown =
            |s: &str| s.chars().count() <= Self::MAX_CHARS && !s.chars().any(char::is_control);
        let region_ok = region.as_deref().is_none_or(|r| !r.is_empty() && shown(r));
        (!label.is_empty() && shown(&label) && region_ok).then_some(Self { label, region })
    }
}

/// How long one allocation attempt took, and whether it allocated. Names the relay, never its
/// host: kept for the topology graph (docs/plans/network-topology/DESIGN.md §4.1).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AllocationSample {
    pub relay: Option<TurnRelayIdentity>,
    pub priority: Option<u8>,
    pub transport: super::TurnTransport,
    pub elapsed: std::time::Duration,
    pub allocated: bool,
}

/// The relay a TURN route was allocated on, by name, how this end reaches it, and what the race
/// that chose it measured. Empty when the peer allocated, but for `owner`, and where the end
/// cannot tell.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RelayChoice {
    pub relay: Option<TurnRelayIdentity>,
    pub transport: Option<super::TurnTransport>,
    pub samples: Vec<AllocationSample>,
    /// Whose relays the route crosses, every allocation's as its allocator said
    /// (`RelayClass::of_route`); `None` when nobody spoke for them, which counts as not ours.
    pub owner: Option<citadel_types::proto::RelayClass>,
}

#[cfg(not(target_family = "wasm"))]
impl super::TurnAllocation {
    /// What a route on this allocation reports of it, no race having been measured.
    pub fn choice(&self) -> RelayChoice {
        RelayChoice {
            owner: None,
            relay: self.relay.clone(),
            transport: Some(self.transport()),
            samples: Vec::new(),
        }
    }

    /// The name of the server this allocation is on, when its credential carried one.
    pub fn relay(&self) -> Option<&TurnRelayIdentity> {
        self.relay.as_ref()
    }
}

#[cfg(not(target_family = "wasm"))]
impl super::RankedAllocation {
    /// What a route on this allocation reports of it.
    pub fn choice(&self) -> RelayChoice {
        RelayChoice {
            samples: self.samples.clone(),
            owner: None,
            ..self.allocation.choice()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::TurnRelayIdentity;
    use crate::udp_traversal::turn_relay::TurnServerCredential;

    #[test]
    fn a_name_is_kept_whole_or_dropped() {
        let named = TurnRelayIdentity::new("Avarok relay 1", Some("US East".into())).unwrap();
        assert_eq!(named.label, "Avarok relay 1");
        assert_eq!(named.region.as_deref(), Some("US East"));
        assert!(TurnRelayIdentity::new("Cloudflare TURN", None).is_some());
        for (label, region) in [
            ("", None),
            ("x", Some(String::new())),
            ("bad\u{7}", None),
            ("x", Some("y".repeat(65))),
        ] {
            assert!(TurnRelayIdentity::new(label, region).is_none(), "{label:?}");
        }
        assert!(TurnRelayIdentity::new("z".repeat(64), None).is_some());
    }

    #[test]
    fn a_credential_carries_the_name_it_is_given() {
        let server = TurnServerCredential::new("turn:t.example:3478", "u", "p", None).unwrap();
        assert_eq!(server.relay, None);
        let relay = TurnRelayIdentity::new("Avarok relay 2", Some("US East".into())).unwrap();
        let named = server.with_relay(relay.clone());
        assert_eq!(named.relay, Some(relay));
        assert!(!format!("{named:?}").contains("\"p\""));
    }
}
