//! What ends a line a person lends, and what brings it back (docs/plans/vpn/07-exit.md §7.14), as
//! the lender's windows and the member who uses it are told: the production server as its own
//! process and two real agents, the lender's line in memory.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`).
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service_test_common::stored_agent::register_from_store;
use citadel_internal_service_types::vpn::{VpnState, VpnStopReason};
use citadel_internal_service_types::vpn_offer::{
    VpnCannotLend, VpnOfferEnd, VpnOfferRefusal, VpnOfferState, VpnOfferedTo,
};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_proto::test_hooks::server_announces;
use common::production_server::{sign_in_dir, test_identity_toml};
use common::production_server_process::ServerProcess;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::time::timeout;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::lender::{lender, sets, Listens};
use vpn_workspace_exit_support::member_machine::{helper, Watch};
use vpn_workspace_exit_support::person::{nobody_signed_in, signs_in, Person};
use vpn_workspace_exit_support::{password, MemoryEgress};

struct Place {
    server: ServerProcess,
    stores: tempfile::TempDir,
    _data: tempfile::TempDir,
}

impl Place {
    async fn of(names: &[&str]) -> Self {
        citadel_logging::setup_log();
        let binary = Path::new(env!("CARGO_BIN_EXE_citadel-workspace-server-kernel"));
        let identity = test_identity_toml(&sign_in_dir());
        let data = tempfile::tempdir().unwrap();
        let server = ServerProcess::start_kept(binary, data.path(), "", &identity);
        let stores = tempfile::tempdir().unwrap();
        for name in names {
            register_from_store(&stores.path().join(name), server.addr, name, password(name))
                .await
                .unwrap();
        }
        Self {
            server,
            stores,
            _data: data,
        }
    }

    fn store(&self, name: &str) -> PathBuf {
        self.stores.path().join(name)
    }

    async fn lender(&self, name: &str) -> Person {
        let line = MemoryEgress::default();
        lender(&self.store(name), self.server.addr, name, &line).await
    }
}

/// Each asks for the other: both are contacts without a click.
async fn are_contacts(one: &Person, other: &Person) {
    let met = async {
        tokio::join!(
            one.agent.connect_to_person(one.cid, other.cid),
            other.agent.connect_to_person(other.cid, one.cid),
        )
    };
    timeout(WITHIN, met).await.expect("contacts");
}

fn is(state: VpnState) -> impl Fn(&[VpnState]) -> bool {
    move |seen| seen.last() == Some(&state)
}

const NO_LONGER: VpnState = VpnState::Stopped(VpnStopReason::NoLongerOffered);

/// Controls: `Lent::end` notes the state after the exit is gone, and its task tells the windows
/// -> the second window reads `On` of a line that is off; `respond` tells no other window -> it
/// hears of no list; `again` returns at once -> nothing is lent after the restart;
/// `machine::slept` never returns -> no end; `turn_off` is left out of the sign-out -> the member
/// stays connected; `people::offering` fills no names -> the member is offered nothing once their
/// connection had dropped.
#[tokio::test(flavor = "multi_thread")]
async fn a_lent_line_comes_back_with_its_agent_and_ends_with_sleep_and_sign_out() {
    const LENDER: &str = common::test_user!("lene7v");
    const MEMBER: &str = common::test_user!("meme7v");
    let place = Place::of(&[LENDER, MEMBER]).await;
    let machine = helper();
    let mut lends = place.lender(LENDER).await;
    let mut member = nobody_signed_in(&place.store(MEMBER), machine.socket.clone()).await;
    signs_in(&mut member, place.server.addr, MEMBER).await;
    let mut other = Listens::beside(&lends, LENDER).await;
    let (everybody, on, off) = (
        || VpnOfferedTo::Everybody,
        VpnOfferState::On,
        VpnOfferState::Off,
    );

    // Whichever window set it, the others are told: on, only the list changed, and off.
    let list = VpnOfferedTo::Chosen {
        people: vec![member.cid],
        rooms: vec!["a-room".into()],
    };
    for (enabled, to, state) in [
        (true, everybody(), on),
        (true, list.clone(), on),
        (false, list, off),
    ] {
        let answered = sets(&mut lends, enabled, to).await.expect("set");
        assert_eq!(answered.state, state);
        let told = other.told().await;
        assert_eq!((told.state, &told.offer), (state, &answered.offer));
        assert_eq!(told.request_id, None);
    }

    sets(&mut lends, true, everybody()).await.expect("lent");
    are_contacts(&lends, &member).await;
    let watch = Watch::start(member.agent.clone(), member.cid, machine.machine.clone());
    let uses = member
        .agent
        .turn_vpn_on_through_person(member.cid, lends.cid);
    timeout(WITHIN, uses).await.expect("offered");
    watch.until(0, WITHIN, is(VpnState::Connected)).await;

    // Its agent ends and starts again: lent again with nobody asking, and used again.
    lends.leaves().await;
    let mut lends = place.lender(LENDER).await;
    let mut other = Listens::beside(&lends, LENDER).await;
    let opened = machine.machine.opened();
    are_contacts(&lends, &member).await;
    machine.runs_anew(&member.agent, member.cid, opened).await;

    lends.agent.vpn_sleeps(Duration::from_secs(90));
    let because = VpnOfferEnd::ComputerSlept;
    let ended = other.told_other_than(on).await;
    assert_eq!(ended.state, VpnOfferState::Ended { because });
    assert!(ended.offer.enabled, "what was chosen stays");
    watch.until(0, WITHIN, is(NO_LONGER)).await;

    sets(&mut lends, true, everybody())
        .await
        .expect("lent again");
    assert_eq!(other.told().await.state, on);
    member.agent.turn_vpn_off(member.cid).await;
    let uses = member
        .agent
        .turn_vpn_on_through_person(member.cid, lends.cid);
    timeout(WITHIN, uses).await.expect("offered again");
    watch.until(0, WITHIN, is(VpnState::Connected)).await;
    lends.asks(InternalServiceRequest::Disconnect {
        request_id: uuid::Uuid::new_v4(),
        cid: lends.cid,
    });
    watch.until(0, WITHIN, is(NO_LONGER)).await;
    let signed_out = |answer| matches!(answer, InternalServiceResponse::DisconnectNotification(gone) if gone.peer_cid.is_none());
    lends
        .answer(|answer| signed_out(answer).then_some(()))
        .await;
}

/// Nobody could be confirmed there, so nobody would ever be served: refused with the reason.
///
/// Control: `machine::confirms` says yes to every server -> it is lent, to nobody.
#[tokio::test(flavor = "multi_thread")]
async fn a_server_that_confirms_nobody_is_said_to_be_too_old() {
    const LENDER: &str = common::test_user!("leng7x");
    let place = Place::of(&[LENDER]).await;
    server_announces(place.server.addr, (0, 12, 21));
    let mut lends = place.lender(LENDER).await;
    let too_old = VpnCannotLend::WorkspaceTooOld;
    let no = sets(&mut lends, true, VpnOfferedTo::Everybody).await;
    let no = no.expect_err("nobody can be confirmed");
    assert_eq!(no.reason, VpnOfferRefusal::CannotLend(too_old));
    let off = sets(&mut lends, false, VpnOfferedTo::Everybody).await;
    let off = off.expect("turning it off needs no server");
    assert_eq!(off.cannot_lend, Some(too_old));
}
