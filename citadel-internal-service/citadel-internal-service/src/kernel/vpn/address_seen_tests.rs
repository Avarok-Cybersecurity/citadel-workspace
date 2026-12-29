use super::*;
use citadel_internal_service_types::vpn::VpnNetwork;
use VpnAddressSeen::{CitadelIsOutside, NotYetAnswered, OlderWorkspace, OnlySomeNetworks};

fn settings(enabled: bool, include_citadel: bool) -> VpnSettings {
    VpnSettings {
        enabled,
        include_citadel: Some(include_citadel),
        ..VpnSettings::unchosen()
    }
}

fn some_networks() -> VpnSettings {
    let one = VpnNetwork {
        addr: "192.0.2.0".parse().unwrap(),
        prefix: 24,
    };
    VpnSettings {
        send_through: VpnSendThrough::OnlyNetworks(vec![one]),
        ..settings(true, true)
    }
}

/// Nobody is told that their address is kept while it may not be.
#[test]
fn the_address_is_said_to_be_seen_until_the_server_keeps_it() {
    let on = settings(true, true);
    assert_eq!(seen(&settings(true, false), None), Some(CitadelIsOutside));
    assert_eq!(seen(&settings(false, false), None), Some(CitadelIsOutside));
    assert_eq!(seen(&some_networks(), Some(true)), Some(OnlySomeNetworks));
    assert_eq!(seen(&on, None), Some(NotYetAnswered));
    assert_eq!(seen(&on, Some(false)), Some(OlderWorkspace));
    assert_eq!(seen(&on, Some(true)), None);
    assert_eq!(seen(&settings(false, true), None), None, "nothing is asked");
}

/// Where the system decides by address, the page is told that it cannot choose, and no more.
#[test]
fn nothing_is_said_of_who_sees_the_address_where_the_system_cannot_say() {
    let view = |can_include| {
        let kept = None;
        OwnTrafficNow { can_include, kept }.view(&settings(true, false))
    };
    assert_eq!(view(true).address_seen, Some(CitadelIsOutside));
    assert_eq!(
        (view(false).can_include, view(false).address_seen),
        (false, None)
    );
}

#[test]
fn an_answer_is_news_once() {
    let wishes = Wishes::default();
    assert!(wishes.answered(1, Some(false)));
    assert!(!wishes.answered(1, Some(false)));
    assert_eq!(wishes.now(1).kept, Some(false));
    assert_eq!(wishes.now(2).kept, None, "of another account");
    assert!(wishes.answered(1, None) && !wishes.answered(1, None));
}
