use crate::vpn::*;
use uuid::Uuid;

fn settings() -> VpnSettings {
    VpnSettings {
        enabled: true,
        server: VpnServerChoice::Automatic,
        send_through: VpnSendThrough::OnlyNetworks(vec![VpnNetwork {
            addr: "10.1.0.0".parse().unwrap(),
            prefix: 16,
        }]),
        local_network: true,
        block_when_dropped: true,
        path: VpnPath::Automatic,
        profile: VpnProfile::Balanced,
        include_citadel: Some(true),
    }
}

#[test]
fn the_view_round_trips_as_the_page_reads_it() {
    let view = VpnView {
        cid: 9,
        request_id: Some(Uuid::nil()),
        settings: settings(),
        records: VpnMyRecords {
            choice: VpnRecordsChoice::On,
            kept: Some(VpnRecords::Connections { days: 30 }),
            waiting: true,
        },
        status: VpnStatus {
            state: VpnState::Reconnecting {
                attempt: 3,
                next_try_ms: 8000,
                because: Some(VpnRetryReason::RelayMayNotCarry),
            },
            server: Some(5),
            live: Some(VpnLive {
                carrier: Some(VpnCarrier::Contact { cid: Some(7) }),
                since_utc_ms: Some(2),
                rtt_ms: Some(23),
                sent_bps: Some(1_200_000),
                received_bps: None,
                again_within_ms: 6_000,
            }),
            resolvers: vec!["9.9.9.9".parse().unwrap()],
            blocking: Some(true),
        },
        support: VpnSupport::NeedsHelper,
        offered: vec![VpnOfferedServer {
            cid: 5,
            label: "Frankfurt".into(),
            region: None,
            source: VpnServerSource::Workspace,
            records: VpnRecords::Connections { days: 30 },
            states: VpnRecordsStated {
                on: false,
                days: 30,
            },
            records_due: Some(30),
            online: true,
            agreed: false,
            identity: None,
            new_since_agreed: true,
        }],
        workspace_agreed: true,
        families: Some(VpnFamilies::Ipv4WithIpv6Blocked),
        turn_off_command: Some("citadel-agent --turn-vpn-off".into()),
        may_come_back: true,
        own_traffic: Some(VpnOwnTraffic {
            can_include: true,
            address_seen: Some(VpnAddressSeen::OlderWorkspace),
        }),
    };
    let json = serde_json::to_string(&view).unwrap();
    assert_eq!(serde_json::from_str::<VpnView>(&json).unwrap(), view);
    let without = json.replace(",\"may_come_back\":true", "");
    assert_ne!(without, json);
    let older: VpnView = serde_json::from_str(&without).unwrap();
    assert!(!older.may_come_back, "an agent that does not say so");
}

/// A page from before the choice still saves the others, and does not make this one.
#[test]
fn settings_without_the_choice_for_citadels_own_traffic_do_not_make_it() {
    let json = serde_json::to_string(&settings()).unwrap();
    let without = json.replace(",\"include_citadel\":true", "");
    assert_ne!(without, json);
    let older: VpnSettings = serde_json::from_str(&without).unwrap();
    assert_eq!(older.include_citadel, None);
}

#[test]
fn requests_and_failures_round_trip() {
    let set = crate::InternalServiceRequest::SetVpnSettings {
        request_id: Uuid::nil(),
        cid: 1,
        settings: settings(),
    };
    let json = serde_json::to_string(&set).unwrap();
    let back: crate::InternalServiceRequest = serde_json::from_str(&json).unwrap();
    assert_eq!(
        back.session_cid(),
        Some(1),
        "the ownership gate sees its cid"
    );
    assert_eq!(serde_json::to_string(&back).unwrap(), json);
    let failure = VpnFailure {
        cid: 1,
        request_id: None,
        reason: VpnFailureReason::OnElsewhere { cid: 2 },
    };
    let json = serde_json::to_string(&failure).unwrap();
    assert_eq!(serde_json::from_str::<VpnFailure>(&json).unwrap(), failure);
}

#[test]
fn an_account_that_never_chose_has_the_kill_switch_on_and_balanced() {
    let unchosen = VpnSettings::unchosen();
    assert!(!unchosen.enabled);
    assert!(unchosen.block_when_dropped);
    assert_eq!(unchosen.profile, VpnProfile::Balanced);
    assert_eq!(unchosen.server, VpnServerChoice::Automatic);
    assert_eq!(unchosen.send_through, VpnSendThrough::All);
}

#[test]
fn the_greeting_says_what_vpn_support_this_agent_has() {
    let outdated = VpnSupport::HelperOutdated {
        helper: 1,
        agent: 2,
    };
    let crate::InternalServiceResponse::ServiceConnectionAccepted(greeting) =
        crate::ServiceConnectionAccepted::greeting(
            Uuid::nil(),
            false,
            false,
            false,
            false,
            false,
            Some(outdated),
        )
    else {
        panic!("the greeting is ServiceConnectionAccepted");
    };
    assert_eq!(greeting.vpn, Some(outdated));
    let mut json = serde_json::to_value(&greeting).unwrap();
    json.as_object_mut().unwrap().remove("vpn");
    let older: crate::ServiceConnectionAccepted = serde_json::from_value(json).unwrap();
    assert_eq!(older.vpn, None, "an agent that does not say has no VPN");
}

#[test]
fn an_action_is_a_session_request_and_round_trips() {
    for action in [
        VpnAction::Pause { seconds: 300 },
        VpnAction::Resume,
        VpnAction::ContinueDespiteOverlap,
        VpnAction::PrepareHelper,
        VpnAction::AgreeWorkspace,
        VpnAction::WithdrawWorkspace,
        VpnAction::AgreePerson {
            cid: 3,
            identity: "ab".into(),
            records: VpnRecords::Counts,
        },
        VpnAction::WithdrawPerson { cid: 3 },
        VpnAction::ChooseRecords {
            choice: VpnRecordsChoice::On,
            agree_to: Some(VpnRecordsAgreed { cid: 3, days: 30 }),
        },
        VpnAction::AgreeRecords(VpnRecordsAgreed { cid: 3, days: 30 }),
        VpnAction::AcknowledgeNewServer { cid: 5 },
    ] {
        let act = crate::InternalServiceRequest::VpnAct {
            request_id: Uuid::nil(),
            cid: 1,
            action,
        };
        let json = serde_json::to_string(&act).unwrap();
        let back: crate::InternalServiceRequest = serde_json::from_str(&json).unwrap();
        assert_eq!(back.session_cid(), Some(1));
        assert_eq!(serde_json::to_string(&back).unwrap(), json);
    }
}

#[test]
fn what_the_helper_could_not_put_back_round_trips() {
    for at in [
        crate::vpn::VpnStuck::Device,
        crate::vpn::VpnStuck::Route,
        crate::vpn::VpnStuck::Dns,
        crate::vpn::VpnStuck::Rules,
        crate::vpn::VpnStuck::Journal,
        crate::vpn::VpnStuck::Tool,
    ] {
        let support = VpnSupport::HelperRecoveryFailed { at };
        let json = serde_json::to_string(&support).unwrap();
        assert_eq!(serde_json::from_str::<VpnSupport>(&json).unwrap(), support);
        let reason = VpnFailureReason::HelperRecoveryFailed { at };
        let json = serde_json::to_string(&reason).unwrap();
        assert_eq!(
            serde_json::from_str::<VpnFailureReason>(&json).unwrap(),
            reason
        );
    }
}

#[test]
fn a_helper_another_account_holds_is_named_on_the_wire() {
    assert_eq!(
        serde_json::to_string(&VpnSupport::HelperInUse).unwrap(),
        "\"HelperInUse\""
    );
    assert_eq!(
        serde_json::to_string(&VpnFailureReason::HelperInUse).unwrap(),
        "\"HelperInUse\""
    );
}

/// Control: give `records` a default, and an offer that says nothing of them is saved.
#[test]
fn an_offer_says_what_it_keeps() {
    let offer = crate::VpnOffer::unchosen();
    let json = serde_json::to_string(&offer).unwrap();
    assert_eq!(
        serde_json::from_str::<crate::VpnOffer>(&json).unwrap(),
        offer
    );
    let without = json.replace(r#","records":{"on":false,"days":30,"most_mb":100}"#, "");
    assert_ne!(without, json);
    assert!(serde_json::from_str::<crate::VpnOffer>(&without).is_err());
}
