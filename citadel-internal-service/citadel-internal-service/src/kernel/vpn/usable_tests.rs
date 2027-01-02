use super::super::other_end::OWN_SERVER;
use super::*;
use citadel_proto::constants::PROTOCOL_VERSION;
use citadel_sdk::citadel_negotiation::VpnRoles;
use citadel_sdk::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_sdk::vpn::citadel_vpn::{
    AdvertisedEntry, AdvertisedList, Audience, IpNet, RecordsOffer, ServerOffer, Serves, VPN_MTU,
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
            records: RecordsOffer {
                on: false,
                days: 30,
            },
        }],
    }
}

fn listed() -> WorkspaceServers {
    WorkspaceServers {
        own: None,
        list: Some(list()),
    }
}

fn hello(server: bool, offer: Option<ServerOffer>) -> Hello {
    let roles = VpnRoles {
        relay: false,
        server,
    };
    let body = VpnHelloBody {
        offer,
        ..VpnHelloBody::default()
    };
    Hello::new(*PROTOCOL_VERSION, Vec::new())
        .with_vpn_roles(roles)
        .with_body(SettingId::VPN, body.encode())
}

fn vetted(proved: Option<[u8; 32]>, hello: Option<&Hello>) -> Result<(), NotTaken> {
    let mine = &MyRecords::default();
    let heard = Heard {
        proved,
        hello,
        laneless: false,
    };
    vet(&listed(), (None, mine), NODE, heard, true)
}

/// 07 §7.10: where nobody can confirm this account to the server, listed or a person's, it is not
/// used, and the reason says which end is too old.
#[test]
fn a_server_nobody_can_confirm_this_account_to_is_not_used() {
    let mine = &MyRecords::default();
    let of = |protocol: u32| Hello::new(protocol, Vec::new());
    let (own, older) = (of(*PROTOCOL_VERSION), of(*PROTOCOL_VERSION - 1));
    let heard = |hello, laneless| Heard {
        proved: Some(PROVED),
        hello,
        laneless,
    };
    let refused = |why| Err(NotTaken::Unusable(why));
    for person in [None, Some(&Agreed::InFile)] {
        let vetted = |heard, confirms| {
            vet(
                &WorkspaceServers::default(),
                (person, mine),
                NODE,
                heard,
                confirms,
            )
        };
        let too_old = refused(VpnStopReason::ServerTooOld);
        assert_eq!(vetted(heard(Some(&older), false), true), too_old);
        assert_eq!(vetted(heard(None, true), true), too_old, "says no Hello");
        let workspace = refused(VpnStopReason::WorkspaceTooOld);
        assert_eq!(vetted(heard(Some(&own), false), false), workspace);
        assert_ne!(vetted(heard(Some(&own), false), true), too_old);
    }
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
fn a_listed_node_that_does_not_say_server_to_us_may_say_it_yet() {
    let off = hello(false, None);
    assert_eq!(vetted(Some(PROVED), Some(&off)), Err(NotTaken::NotYet));
}

#[test]
fn before_the_node_has_spoken_the_check_waits() {
    assert_eq!(vetted(Some(PROVED), None), Err(NotTaken::NotYet));
}

#[test]
fn a_persons_server_is_held_to_what_was_agreed_listed_or_not() {
    let mine = &MyRecords::default();
    let said = hello(true, Some(offer("home")));
    let heard = Heard {
        proved: Some(PROVED),
        hello: Some(&said),
        laneless: false,
    };
    let agreed = Agreed::To(people::terms_of(heard).ok());
    let nobody = Agreed::To(None);
    let changed = Err(NotTaken::Unusable(VpnStopReason::ServerChanged));
    for servers in [&WorkspaceServers::default(), &listed()] {
        assert_eq!(
            vet(servers, (Some(&agreed), mine), NODE, heard, true),
            Ok(())
        );
        assert_eq!(
            vet(servers, (Some(&nobody), mine), NODE, heard, true),
            changed
        );
    }
    // The offer may be late; an agreement taken back is over at once.
    let silent = hello(false, None);
    let heard = Heard {
        hello: Some(&silent),
        ..heard
    };
    let vetted = |agreed| {
        vet(
            &WorkspaceServers::default(),
            (Some(agreed), mine),
            NODE,
            heard,
            true,
        )
    };
    assert_eq!(vetted(&agreed), Err(NotTaken::NotYet));
    assert_eq!(vetted(&nobody), changed);
}

/// A workspace's server is used only while the session holds a list naming it: with the list
/// refused or not here yet, the attempt waits and the block stays.
#[test]
fn a_workspaces_server_is_waited_for_until_the_list_names_it() {
    let mine = &MyRecords::default();
    let heard = Heard::default();
    assert_eq!(
        vet(&listed(), (None, mine), NODE + 1, heard, true),
        Err(NotTaken::NotYet)
    );
    assert_eq!(
        vet(
            &WorkspaceServers::default(),
            (None, mine),
            NODE,
            heard,
            true
        ),
        Err(NotTaken::NotYet)
    );
}

/// Control: reach any server asked for, and an account registers itself with one the workspace
/// never named.
#[test]
fn only_a_listed_server_is_reached_for_a_choice_among_the_workspaces() {
    let named = listed();
    assert!(may_reach(&named, true, NODE));
    assert!(!may_reach(&named, true, NODE + 1));
    assert!(
        !may_reach(&WorkspaceServers::default(), true, NODE),
        "no list yet"
    );
    assert!(
        may_reach(&WorkspaceServers::default(), false, NODE),
        "a person's own computer"
    );
}

/// The workspace's own server is on no list and proves itself at sign-in, so its offer, held only
/// for the account's own workspace, is what it is used by. No confirming is asked of anybody.
///
/// Control: vet it as a listed one, and it is waited for without end.
#[test]
fn the_workspaces_own_server_is_used_while_its_offer_is_held() {
    let mine = &MyRecords::default();
    let own = WorkspaceServers {
        own: Some(offer("the office")),
        list: None,
    };
    let unheard = Heard::default();
    assert_eq!(vet(&own, (None, mine), OWN_SERVER, unheard, false), Ok(()));
    let gone = vet(&listed(), (None, mine), OWN_SERVER, unheard, true);
    assert_eq!(gone, Err(NotTaken::NotYet));
    // Chosen as a person's, it is nobody who agreed to anything.
    let person = Agreed::To(None);
    assert!(vet(&own, (Some(&person), mine), OWN_SERVER, unheard, true).is_err());
}

/// Control: leave the check of records out of `vet`, for a listed server, a person's or the
/// workspace's own.
#[test]
fn no_server_is_used_that_would_keep_more_than_was_agreed_to() {
    let keeps = |cid| {
        let states = RecordsOffer { on: true, days: 7 };
        let offer = ServerOffer {
            records: states,
            ..offer("home")
        };
        let mut list = list();
        list.entries[0].offer_digest = offer.digest();
        list.entries[0].records = states;
        let servers = WorkspaceServers {
            own: Some(offer.clone()),
            list: Some(list),
        };
        (cid, servers, hello(true, Some(offer)))
    };
    for (cid, person) in [
        (NODE, None),
        (NODE, Some(Agreed::InFile)),
        (OWN_SERVER, None),
    ] {
        let (cid, servers, said) = keeps(cid);
        let heard = Heard {
            proved: Some(PROVED),
            hello: Some(&said),
            laneless: false,
        };
        let vetted = |mine| vet(&servers, (person.as_ref(), &mine), cid, heard, true);
        let more = Err(NotTaken::Unusable(VpnStopReason::KeepsMoreRecords));
        assert_eq!(vetted(MyRecords::default()), more);
        assert_eq!(vetted(MyRecords::default().agree(cid, 6)), more);
        assert_eq!(vetted(MyRecords::default().agree(cid, 7)), Ok(()));
    }
}
