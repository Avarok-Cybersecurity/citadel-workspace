use crate::workspace_vpn::{
    VpnAdvertisePolicy, VpnServerRecords, WorkspaceVpnRequest, WorkspaceVpnResponse,
};
use crate::workspace_vpn_records::*;

fn start() -> VpnLendingStart {
    VpnLendingStart {
        to: VpnLendingStartTo::NobodyChosen,
        total_kbps: 50_000,
        per_person_kbps: 20_000,
        records_on: false,
        records_days: 30,
        records_most_mb: 100,
    }
}

/// Control: allow 0 days.
#[test]
fn a_lending_start_is_held_to_the_rules_of_an_offer() {
    assert_eq!(validate_vpn_lending_start(&start()), Ok(()));
    let refused = [
        VpnLendingStart {
            per_person_kbps: 0,
            ..start()
        },
        VpnLendingStart {
            per_person_kbps: 50_001,
            ..start()
        },
        VpnLendingStart {
            records_days: 0,
            ..start()
        },
        VpnLendingStart {
            records_days: 366,
            ..start()
        },
        VpnLendingStart {
            records_most_mb: 0,
            ..start()
        },
    ];
    for start in refused {
        assert!(validate_vpn_lending_start(&start).is_err(), "{start:?}");
    }
}

/// Control: leave `serde(rename)` on a field, or give one a default.
#[test]
fn the_records_requests_and_answers_are_what_the_page_reads() {
    let said = |request: &WorkspaceVpnRequest| serde_json::to_string(request).unwrap();
    assert_eq!(
        said(&WorkspaceVpnRequest::SetRecordsDefault { on: true }),
        r#"{"SetRecordsDefault":{"on":true}}"#
    );
    let set = said(&WorkspaceVpnRequest::SetLendingStart { start: start() });
    assert!(serde_json::from_str::<WorkspaceVpnRequest>(&set).is_ok());
    let without = set.replace(r#""records_days":30,"#, "");
    assert_ne!(without, set);
    assert!(serde_json::from_str::<WorkspaceVpnRequest>(&without).is_err());
    let answer = WorkspaceVpnResponse::Policy {
        policy: VpnAdvertisePolicy::unchosen(),
        candidates: vec![],
        hosted: false,
        own_turn: false,
        records_default: true,
        own_server: Some(VpnOwnServer {
            label: "Frankfurt".into(),
            keeps: VpnServerKeeps {
                by_default: VpnServerRecords::Connections { days: 30 },
                days: 30,
                follows_workspace: true,
                cannot_write: Some(VpnServerCannotWrite {
                    since_utc_ms: 7,
                    why: VpnServerCannotWriteWhy::Full { most_mb: 100 },
                    ended: 2,
                }),
            },
        }),
    };
    let json = serde_json::to_string(&answer).unwrap();
    let back: WorkspaceVpnResponse = serde_json::from_str(&json).unwrap();
    assert_eq!(serde_json::to_string(&back).unwrap(), json);
}
