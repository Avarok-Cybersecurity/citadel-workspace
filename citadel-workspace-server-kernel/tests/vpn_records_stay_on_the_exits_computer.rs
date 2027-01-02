//! Connection records stay on the computer that runs the VPN server (docs/plans/vpn/
//! 19-connection-records.md §19.7): the workspace's own server, and a person who lends their line.
//! Each keeps them in its own folder, and nothing else this process sent, logged, answered or
//! stored tells of one. Everything is real but the exit's device and firewall.
//!
//! Telemetry and a bug report have no other source than these: the agent's telemetry is its log lines,
//! and a page knows what its window was told.
//!
//! What is sent is read where the SDK seals it, so it holds whoever it is for. Everybody but the
//! lender's server runs in this process, so the count of each side's messages is whole.
//!
//! Control: in the SDK's `vpn/connection_log.rs` log a record as it is written, or have the agent
//! or the server send one -> both tests name where it was heard.
#![cfg(all(feature = "vpn", unix))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service_test_common::stored_agent::register_from_store;
use citadel_internal_service_types::vpn_offer::{VpnOffer, VpnOfferedTo};
use citadel_internal_service_types::VpnLendRecords;
use citadel_sdk::vpn::citadel_vpn::{
    Ask as Asked, CloseReason, Frame, Grant, Records, RecordsChoice, RefuseReason, Want, Wish,
};
use citadel_sdk::vpn::{open, Ended, Packet, VpnPacketSink, VpnPacketSource, Wishes};
use common::production_server::{sign_in_dir, test_identity_toml};
use common::production_server_process::ServerProcess;
use futures::SinkExt;
use std::net::Ipv4Addr;
use std::path::Path;
use std::sync::LazyLock;
use std::time::Duration;
use tokio::time::timeout;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::admin::{ask, Ask};
use vpn_workspace_exit_support::kept::*;
use vpn_workspace_exit_support::lender::{lender, sets_offer, Listens};
use vpn_workspace_exit_support::own_server::{own_server_on, OWN_SERVER};
use vpn_workspace_exit_support::person::{are_contacts, nobody_signed_in, signs_in};
use vpn_workspace_exit_support::*;

static EARS: LazyLock<Ears> = LazyLock::new(Ears::open);
const KEPT: Records = Records::Connections { days: 30 };
/// For what the records' writing would set going.
const SETTLES: Duration = Duration::from_secs(3);

const fn connection(last: u8, protocol: u8, packets: usize) -> Connection {
    Connection {
        to: Ipv4Addr::new(151, 101, 77, last),
        port: 47_000 + last as u16,
        protocol,
        packets,
    }
}

type Ends = (VpnPacketSource, VpnPacketSink);

/// A member who follows the server's setting and agreed to 30 days.
async fn opens(ends: &mut Ends) -> Grant {
    let ask = Asked {
        want: Want::Everything,
        records: RecordsChoice::ServerSetting,
        round: 0,
    };
    let wish = Wish {
        ask,
        agreed: Some(30),
    };
    let granted = async {
        loop {
            match open(ends, Wishes::always(wish)).await {
                Ok(grant) => return grant,
                // The workspace server has not confirmed the member to a lender yet.
                Err(Ended::Refused(RefuseReason::CouldNotCheck)) => {}
                Err(other) => panic!("not granted: {other:?}"),
            }
        }
    };
    timeout(WITHIN, granted).await.expect("granted in time")
}

async fn makes(ends: &mut Ends, one: &Connection, src: Ipv4Addr, egress: &MemoryEgress) {
    for _ in 0..one.packets {
        ends.1.send(one.frame(src)).await.unwrap();
        let out = timeout(WITHIN, egress.next_sent()).await.expect("sent out");
        assert_eq!(out.0[16..20], one.to.octets());
    }
}

async fn stops(ends: &mut Ends) {
    let stop = Frame::Close(CloseReason::Stopped).encode();
    ends.1.send(Packet(stop.as_ref().into())).await.unwrap();
}

/// `made` are the records in `folder`, of `member`, and no other.
async fn are_in(folder: &Path, made: &[Connection], member: u64) {
    let text = timeout(WITHIN, day_file(folder, made.len()))
        .await
        .expect("the records are in the exit's folder");
    assert_eq!(text.lines().count(), 2 + made.len(), "{text}");
    for one in made {
        assert!(text.contains(&one.record(member)), "{text}");
    }
    tokio::time::sleep(SETTLES).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_workspaces_own_server_keeps_its_records_to_itself() {
    const ADMIN: &str = common::test_user!("olive1k");
    const MEMBER: &str = common::test_user!("mia1k");
    let ears = &*EARS;
    let (data, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let server = own_server_on(ADMIN, data.path()).await;
    register_from_store(store.path(), server.addr, MEMBER, password(MEMBER))
        .await
        .unwrap();
    let mut person = nobody_signed_in(store.path(), store.path().join("no-helper.sock")).await;
    signs_in(&mut person, server.addr, MEMBER).await;
    let ends = ends_to(&person.agent, MEMBER, OWN_SERVER);
    let mut ends = timeout(WITHIN, ends).await.expect("the datagrams");

    // Off until an admin turns it on; then the member is closed, and asks again.
    let before = connection(1, 17, 113);
    let grant = opens(&mut ends).await;
    assert_eq!(grant.records, Records::Counts);
    let (src, _) = grant.v4.unwrap();
    makes(&mut ends, &before, src, &server.egress).await;
    ask(&server.admin, Ask::Records(true)).await;
    let why = timeout(WITHIN, closed(&mut ends.0)).await.expect("closed");
    assert_eq!(why, Some(CloseReason::RecordsChanged));
    assert_eq!(opens(&mut ends).await.records, KEPT);
    let recorded = [connection(2, 17, 127), connection(3, 6, 131)];
    for one in &recorded {
        makes(&mut ends, one, src, &server.egress).await;
    }
    stops(&mut ends).await;

    let folder = kept_by_server(data.path());
    are_in(&folder, &recorded, person.cid).await;
    assert!(ears.sent(b"SetRecordsDefault") > 0 && ears.logged("connection records"));
    let window = person.heard();
    for one in [&before, &recorded[0], &recorded[1]] {
        ears.heard_nothing_of(one, src);
        one.is_not_in(window.as_bytes(), "what a window was told");
        assert!(files_tell_nothing_of(one, data.path(), &folder) > 0);
        assert!(files_tell_nothing_of(one, store.path(), &folder) > 0);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_person_who_lends_their_line_keeps_its_records_to_themselves() {
    const LENDER: &str = common::test_user!("lena1k");
    const MEMBER: &str = common::test_user!("max1k");
    let ears = &*EARS;
    let binary = Path::new(env!("CARGO_BIN_EXE_citadel-workspace-server-kernel"));
    let identity = test_identity_toml(&sign_in_dir());
    let (data, stores) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let server = ServerProcess::start_kept(binary, data.path(), "", &identity);
    let store = |name: &str| stores.path().join(name);
    for name in [LENDER, MEMBER] {
        register_from_store(&store(name), server.addr, name, password(name))
            .await
            .unwrap();
    }
    let line = MemoryEgress::default();
    let mut lends = lender(&store(LENDER), server.addr, LENDER, &line).await;
    let mut other = Listens::beside(&lends, LENDER).await;
    let offer = VpnOffer {
        enabled: true,
        to: VpnOfferedTo::Everybody,
        records: VpnLendRecords {
            on: true,
            ..VpnOffer::unchosen().records
        },
        ..VpnOffer::unchosen()
    };
    let view = sets_offer(&mut lends, offer.clone()).await.expect("lent");
    assert_eq!(view.offer, offer);
    let socket = stores.path().join("no-helper.sock");
    let mut member = nobody_signed_in(&store(MEMBER), socket).await;
    signs_in(&mut member, server.addr, MEMBER).await;
    are_contacts(&lends, &member).await;
    member.agent.confirmed_to_person(member.cid, lends.cid);
    let ends = ends_to(&member.agent, MEMBER, lends.cid);
    let mut ends = timeout(WITHIN, ends).await.expect("reached the lender");

    let grant = opens(&mut ends).await;
    assert_eq!(grant.records, KEPT);
    let (src, _) = grant.v4.unwrap();
    let recorded = [connection(4, 17, 137), connection(5, 6, 139)];
    for one in &recorded {
        makes(&mut ends, one, src, &line).await;
    }
    stops(&mut ends).await;

    let folder = kept_by(&store(LENDER), lends.cid);
    are_in(&folder, &recorded, member.cid).await;
    let windows = [lends.heard(), other.heard(), member.heard()];
    assert!(windows[..2].iter().all(|heard| heard.contains("VpnOffer")));
    for one in &recorded {
        ears.heard_nothing_of(one, src);
        for heard in &windows {
            one.is_not_in(heard.as_bytes(), "what a window was told");
        }
        assert!(files_tell_nothing_of(one, stores.path(), &folder) > 0);
        assert!(files_tell_nothing_of(one, data.path(), &folder) > 0);
    }
}
