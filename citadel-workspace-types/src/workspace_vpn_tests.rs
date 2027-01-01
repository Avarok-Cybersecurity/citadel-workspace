use crate::workspace_vpn::*;
use crate::workspace_vpn_records::VpnServerKeeps;

fn candidate(cid: u64) -> VpnServerCandidate {
    VpnServerCandidate {
        cid,
        label: format!("node {cid}"),
        operator: "alice".into(),
        region: None,
        keeps: VpnServerKeeps {
            by_default: VpnServerRecords::Counts,
            days: 30,
            follows_workspace: false,
            cannot_write: None,
        },
        online: true,
    }
}

fn policy(advertised: &[u64]) -> VpnAdvertisePolicy {
    VpnAdvertisePolicy {
        advertised: advertised.to_vec(),
        ..VpnAdvertisePolicy::unchosen()
    }
}

#[test]
fn a_workspace_that_never_chose_advertises_nothing_and_keeps_the_relays_closed() {
    let unchosen = VpnAdvertisePolicy::unchosen();
    assert!(unchosen.advertised.is_empty());
    assert!(!unchosen.allow_citadel_relays);
}

#[test]
fn only_known_vpn_servers_may_be_advertised_once_each() {
    let known = [candidate(1), candidate(2)];
    assert_eq!(validate_vpn_policy(&policy(&[2, 1]), &known), Ok(()));
    assert!(validate_vpn_policy(&policy(&[3]), &known)
        .unwrap_err()
        .contains("not a VPN server"));
    assert!(validate_vpn_policy(&policy(&[1, 1]), &known)
        .unwrap_err()
        .contains("twice"));
    let many: Vec<_> = (0..=MAX_ADVERTISED_VPN_SERVERS as u64)
        .map(candidate)
        .collect();
    let all: Vec<_> = many.iter().map(|c| c.cid).collect();
    assert!(validate_vpn_policy(&policy(&all), &many)
        .unwrap_err()
        .contains("at most"));
}

#[test]
fn rows_put_the_advertised_first_in_the_admins_order() {
    let rows = vpn_candidate_rows(
        &policy(&[3, 1]),
        vec![candidate(1), candidate(2), candidate(3), candidate(4)],
    );
    let order: Vec<_> = rows.iter().map(|c| c.cid).collect();
    assert_eq!(order, vec![3, 1, 2, 4]);
}
