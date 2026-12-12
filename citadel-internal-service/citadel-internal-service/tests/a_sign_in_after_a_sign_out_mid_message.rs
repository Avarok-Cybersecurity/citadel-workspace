//! Signing out while messages are still arriving, then signing in again in the same agent.
//!
//! The account's ILM stops with the session, and may be in the middle of a write to the account.
//! That write's turn has to come back: while it does not, nothing more is kept for the account,
//! and a sign-in that looks fine neither stores nor sends anything.

use crate::reconnect::connect;
use crate::supervised::{delivered_to, interest, peer_register, spawn_agent, Window};
use crate::support::{expect, open, register, temp_store, username};

use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_connector::messenger::wire::{decode_notification, DecodeError};
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, SecurityLevel,
};
use citadel_sdk::prelude::StackedRatchet;
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

/// Each signs out a little later into the burst than the one before.
const ROUNDS: u32 = 6;
const BURST: usize = 8;
const KEPT_WITHIN: Duration = Duration::from_secs(15);

async fn hears_from(window: &mut Window, peer: u64) -> Result<(), Box<dyn Error>> {
    let wanted = interest(window.cid, peer, Uuid::new_v4());
    common::send(&mut window.sink, wanted).await
}

/// Signs out, and counts what the window was shown meanwhile that only an ILM should read.
async fn signs_out(window: &mut Window) -> Result<usize, Box<dyn Error>> {
    let (request_id, cid) = (Uuid::new_v4(), window.cid);
    let request = InternalServiceRequest::Disconnect { request_id, cid };
    common::send(&mut window.sink, request).await?;
    let mut frames = 0;
    expect(&mut window.stream, |r| {
        if let InternalServiceResponse::MessageNotification(n) = &r {
            let decoded = decode_notification(&n.message);
            frames += usize::from(!matches!(decoded, Err(DecodeError::NotAFrame(_))));
        }
        (r.request_id() == Some(&request_id)).then_some(())
    })
    .await?;
    Ok(frames)
}

/// The account still takes a write: what a frozen store never answers.
async fn keeps(window: &mut Window, round: u32) -> Result<(), Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::LocalDBSetKV {
        request_id,
        cid: window.cid,
        peer_cid: None,
        key: "signed_in_again".to_string(),
        value: round.to_be_bytes().to_vec(),
    };
    common::send(&mut window.sink, request).await?;
    let kept = expect(&mut window.stream, |r| match r {
        InternalServiceResponse::LocalDBSetKVSuccess(s) if s.request_id == Some(request_id) => {
            Some(())
        }
        _ => None,
    });
    tokio::time::timeout(KEPT_WITHIN, kept)
        .await
        .map_err(|_| format!("round {round}: the account's store never answered"))?
}

#[tokio::test(flavor = "multi_thread")]
async fn an_account_signed_out_mid_message_keeps_and_sends_again() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, server_addr) = common::server_info_skip_cert_verification::<StackedRatchet>();
    tokio::spawn(server);
    let server_addr = server_addr.to_string();
    let (a_agent, _a_node) = spawn_agent(&temp_store(), Some(AGENT_SUPERVISOR)).await?;
    let (b_agent, _b_node) = spawn_agent(&temp_store(), Some(AGENT_SUPERVISOR)).await?;
    let (mut a, mut b) = (open(a_agent).await?, open(b_agent).await?);
    let alice = username();
    let cid_a = register(&mut a.0, &mut a.1, &server_addr, &alice).await??;
    let cid_b = register(&mut b.0, &mut b.1, &server_addr, &username()).await??;
    peer_register(&mut a, cid_a, &mut b, cid_b).await?;
    let window = |(sink, stream), cid| Window { sink, stream, cid };
    let (mut a, mut b) = (window(a, cid_a), window(b, cid_b));

    for round in 0..ROUNDS {
        hears_from(&mut a, cid_b).await?;
        hears_from(&mut b, cid_a).await?;
        delivered_to(&mut a, cid_b, &format!("round {round}")).await?;
        for n in 0..BURST {
            let request = InternalServiceRequest::SendReliable {
                request_id: Uuid::new_v4(),
                cid: cid_b,
                peer_cid: cid_a,
                message: format!("{round}.{n}").into_bytes(),
                security_level: SecurityLevel::Standard,
                compression_hint: None,
            };
            common::send(&mut b.sink, request).await?;
        }
        tokio::time::sleep(Duration::from_millis(u64::from(round) * 40)).await;
        assert_eq!(signs_out(&mut a).await?, 0, "round {round}: frames shown");
        let signed_in = connect(&mut a.sink, &mut a.stream, &server_addr, &alice).await?;
        assert!(
            matches!(signed_in, InternalServiceResponse::ConnectSuccess(ref s) if s.cid == cid_a),
            "{signed_in:?}"
        );
        keeps(&mut a, round).await?;
    }
    hears_from(&mut a, cid_b).await?;
    delivered_to(&mut a, cid_b, "still here").await
}
