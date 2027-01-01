//! A VPN server's offer and `Hello`, as a member's agent would send them, for the unit tests.

use citadel_sdk::citadel_negotiation::{Hello, SettingId, VpnRoles};
use citadel_sdk::vpn::citadel_vpn::{
    Audience, IpNet, RecordsOffer, ServerOffer, Serves, VpnHelloBody,
};
use citadel_types::proto::volunteer::{Bound, ResourceLimit};

pub(crate) fn offer(label: &str) -> ServerOffer {
    ServerOffer {
        label: label.into(),
        region: Some("DE".into()),
        serves: Serves::Internet,
        v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 16).unwrap()),
        v6_prefix: None,
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        mtu: 1280,
        records: RecordsOffer {
            on: false,
            days: 30,
        },
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Workspace,
    }
}

/// A member's `Hello` with `roles` and, always, an offer labelled `label` in its body.
pub(crate) fn exit_hello(roles: VpnRoles, label: &str) -> Hello {
    let body = VpnHelloBody {
        offer: Some(offer(label)),
        ..VpnHelloBody::default()
    };
    Hello::new(*citadel_proto::constants::PROTOCOL_VERSION, Vec::new())
        .with_vpn_roles(roles)
        .with_body(SettingId::VPN, body.encode())
}
