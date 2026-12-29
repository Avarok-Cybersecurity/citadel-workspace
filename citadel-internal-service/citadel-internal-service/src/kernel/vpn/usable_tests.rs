use super::*;
use citadel_sdk::citadel_negotiation::VpnRoles;
use citadel_sdk::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_sdk::vpn::citadel_vpn::{
    AdvertisedEntry, Audience, IpNet, Records, ServerOffer, Serves, VPN_MTU,
};

const NODE: u64 = 77;
const PROVED: [u8; 32] = [7; 32];

fn offer(label: &str) -> ServerOffer {
    ServerOffer {
        label: label.into(),
        region: None,
        serves: Serves::Internet,
        v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 24).unwrap()),
        v6_prefix: None,
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        mtu: VPN_MTU,
        records: Records::Counts,
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Workspace,
    }
}

/// The admin's list naming NODE with PROVED and the offer labelled "home".
fn list() -> AdvertisedList {
    AdvertisedList {
        workspace: [1; 32],
        serial: 1,
        issued_ms: 0,
        expires_ms: u64::MAX,
        entries: vec![AdvertisedEntry {
            cid: NODE,
            label: "home".into(),
            region: None,
            roles: 4,
            identity_fingerprint: PROVED,
            offer_digest: offer("home").digest(),
            records: Records::Counts,
        }],
    }
}

fn hello(server: bool, offer: Option<ServerOffer>) -> Hello {
    let roles = VpnRoles {
        relay: false,
        server,
    };
    let body = VpnHelloBody {
        offer,
        advertised: None,
        asks: None,
        verdicts: None,
        server_key: None,
    };
    Hello::new(1, Vec::new())
        .with_vpn_roles(roles)
        .with_body(SettingId::VPN, body.encode())
}

fn vetted(proved: Option<[u8; 32]>, hello: Option<&Hello>) -> Result<(), NotTaken> {
    vet(Some(&list()), true, NODE, Heard { proved, hello })
}

#[test]
fn the_node_the_list_names_saying_its_offer_is_used() {
    let said = hello(true, Some(offer("home")));
    assert_eq!(vetted(Some(PROVED), Some(&said)), Ok(()));
}

#[test]
fn another_identity_or_another_offer_is_the_server_changed() {
    let changed = Err(NotTaken::Unusable(VpnStopReason::ServerChanged));
    let said = hello(true, Some(offer("home")));
    assert_eq!(vetted(Some([9; 32]), Some(&said)), changed);
    assert_eq!(vetted(None, Some(&said)), changed, "nothing was proved");
    let other = hello(true, Some(offer("elsewhere")));
    assert_eq!(vetted(Some(PROVED), Some(&other)), changed);
    let no_offer = hello(true, None);
    assert_eq!(vetted(Some(PROVED), Some(&no_offer)), changed);
}

#[test]
fn a_node_that_does_not_say_server_to_us_is_not_offered() {
    let off = hello(false, None);
    assert_eq!(
        vetted(Some(PROVED), Some(&off)),
        Err(NotTaken::Unusable(VpnStopReason::NoLongerOffered))
    );
}

#[test]
fn before_the_node_has_spoken_the_check_waits() {
    assert_eq!(vetted(Some(PROVED), None), Err(NotTaken::NotYet));
}

#[test]
fn a_person_the_list_does_not_name_is_not_this_checks_to_refuse() {
    let heard = Heard::default();
    assert_eq!(vet(Some(&list()), false, NODE + 1, heard), Ok(()));
    assert_eq!(vet(None, false, NODE, heard), Ok(()));
}

/// A workspace's server is used only while the session holds a list naming it: with the list
/// refused or not here yet, the attempt waits and the block stays.
#[test]
fn a_workspaces_server_is_waited_for_until_the_list_names_it() {
    let heard = Heard::default();
    assert_eq!(
        vet(Some(&list()), true, NODE + 1, heard),
        Err(NotTaken::NotYet)
    );
    assert_eq!(vet(None, true, NODE, heard), Err(NotTaken::NotYet));
}

/// Control: reach any server asked for, and an account registers itself with one the workspace
/// never named.
#[test]
fn only_a_listed_server_is_reached_for_a_choice_among_the_workspaces() {
    let named = list();
    assert!(may_reach(Some(&named), true, NODE));
    assert!(!may_reach(Some(&named), true, NODE + 1));
    assert!(!may_reach(None, true, NODE), "no list yet");
    assert!(may_reach(None, false, NODE), "a person's own computer");
}
