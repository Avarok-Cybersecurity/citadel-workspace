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
        consents: VpnConsents {
            workspaces: vec![[7; 32]],
            people: vec![42],
        },
    }
}

#[test]
fn the_view_round_trips_as_the_page_reads_it() {
    let view = VpnView {
        cid: 9,
        request_id: Some(Uuid::nil()),
        settings: settings(),
        status: VpnStatus {
            state: VpnState::Reconnecting {
                attempt: 3,
                next_try_ms: 8000,
            },
            server: Some(5),
            relay: None,
            rtt_ms: None,
            sent_bps: 0,
            received_bps: 0,
            resolvers: vec!["9.9.9.9".parse().unwrap()],
        },
        support: VpnSupport::NeedsHelper,
        offered: vec![VpnOfferedServer {
            cid: 5,
            label: "Frankfurt".into(),
            region: None,
            source: VpnServerSource::Workspace,
            records: VpnRecords::Connections { days: 30 },
            online: true,
        }],
    };
    let json = serde_json::to_string(&view).unwrap();
    assert_eq!(serde_json::from_str::<VpnView>(&json).unwrap(), view);
}

#[test]
fn requests_and_failures_round_trip() {
    let set = SetVpnSettings {
        cid: 1,
        request_id: Uuid::nil(),
        settings: settings(),
    };
    let json = serde_json::to_string(&set).unwrap();
    assert_eq!(serde_json::from_str::<SetVpnSettings>(&json).unwrap(), set);
    let failure = VpnFailure {
        cid: 1,
        request_id: None,
        reason: VpnFailureReason::OnElsewhere { cid: 2 },
    };
    let json = serde_json::to_string(&failure).unwrap();
    assert_eq!(serde_json::from_str::<VpnFailure>(&json).unwrap(), failure);
}
