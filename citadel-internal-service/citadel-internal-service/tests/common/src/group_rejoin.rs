//! Signing a group member out and back in, and what it must see when it returns.

use crate::group::{recv_until, send_group_message, GROUP_MESSAGE_ARRIVES};
use citadel_internal_service_types::{
    GroupMessageNotification, InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::prelude::{GroupDelivery, MessageGroupKey};
use std::error::Error;
use std::net::SocketAddr;
use std::time::Duration;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use uuid::Uuid;

/// Ends a session, as a user signing out does.
pub async fn sign_out(
    tx: &UnboundedSender<InternalServiceRequest>,
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
) -> Result<(), Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    tx.send(InternalServiceRequest::Disconnect { request_id, cid })?;
    let ended = recv_until(rx, "Disconnect answer", |r| {
        is_sign_out_answer(r, cid, request_id)
    })
    .await;
    assert!(
        signed_out(&ended, cid, request_id),
        "could not end the session: {ended:?}"
    );
    Ok(())
}

/// The agent's answer to this session's own `Disconnect`, sent once the SDK has let the session
/// go. A peer's sign-out reaches the same stream as a `DisconnectNotification` naming that peer,
/// and taking it for the answer signs back in while the session is still closing.
pub fn is_sign_out_answer(r: &InternalServiceResponse, cid: u64, request_id: Uuid) -> bool {
    match r {
        InternalServiceResponse::DisconnectFailure(f) => f.request_id == Some(request_id),
        other => signed_out(other, cid, request_id),
    }
}

/// The agent saying this session's own `Disconnect` went through: this cid, no peer, this
/// request. A `DisconnectNotification` is also how a session hears that a peer left, that a link
/// was lost, and that another window signed out, so a wait that takes the variant alone ends on
/// the first of those (ci/check-test-waits-read-whose-notification.mjs refuses one).
pub fn signed_out(r: &InternalServiceResponse, cid: u64, request_id: Uuid) -> bool {
    matches!(r, InternalServiceResponse::DisconnectNotification(n)
        if n.cid == cid && n.peer_cid.is_none() && n.request_id == Some(request_id))
}

/// Signs `username` in again on a new localhost connection, to `server` (the address the
/// account was registered to); it must come back as `cid`. The stream it returns starts with
/// what the agent sent before the answer: a restored group and its held messages may be there.
pub async fn sign_in_again(
    service_addr: SocketAddr,
    server: SocketAddr,
    username: &str,
    password: &[u8],
    cid: u64,
) -> Result<
    (
        UnboundedSender<InternalServiceRequest>,
        UnboundedReceiver<InternalServiceResponse>,
    ),
    Box<dyn Error>,
> {
    let (new_tx, new_rx) = crate::open_localhost_connection(service_addr).await?;
    let connect_id = Uuid::new_v4();
    new_tx.send(InternalServiceRequest::Connect {
        resume_lifetime_s: None,
        username: username.to_string(),
        server_address: server.to_string(),
        password: Some(password.to_vec().into()),
        security_key: false,
        recovery_phrase: None,
        connect_mode: citadel_sdk::prelude::ConnectMode::Standard { force_login: false },
        udp_mode: Default::default(),
        keep_alive_timeout: None,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        request_id: connect_id,
        server_password: None,
        admission_token: None,
    })?;
    let (connected, new_rx) = answer_and_the_rest(new_rx, "Connect answer", |r| match r {
        InternalServiceResponse::ConnectSuccess(s) => s.request_id == Some(connect_id),
        InternalServiceResponse::ConnectFailure(f) => f.request_id == Some(connect_id),
        InternalServiceResponse::SessionAlreadyActive(a) => a.request_id == Some(connect_id),
        _ => false,
    })
    .await;
    let InternalServiceResponse::ConnectSuccess(success) = connected else {
        panic!("could not sign in again: {connected:?}");
    };
    assert_eq!(success.cid, cid, "a CID is permanent per account");
    Ok((new_tx, new_rx))
}

/// The answer `is_answer` picks from `rx`, and a stream of everything else: what came before the
/// answer, then what follows it.
pub(crate) async fn answer_and_the_rest(
    mut rx: UnboundedReceiver<InternalServiceResponse>,
    what: &str,
    is_answer: impl Fn(&InternalServiceResponse) -> bool,
) -> (
    InternalServiceResponse,
    UnboundedReceiver<InternalServiceResponse>,
) {
    let (tx, rest) = unbounded_channel();
    let answer = recv_until(&mut rx, what, |r| {
        let found = is_answer(r);
        if !found {
            let _ = tx.send(r.clone());
        }
        found
    })
    .await;
    drop(tokio::spawn(async move {
        while let Some(next) = tokio::select! {
            () = tx.closed() => None,
            next = rx.recv() => next,
        } {
            let _ = tx.send(next);
        }
    }));
    (answer, rest)
}

/// The unsolicited `GroupChannelCreateSuccess` the SDK's rejoin or re-founding opens.
pub fn rejoined(r: &InternalServiceResponse, cid: u64, group_key: MessageGroupKey) -> bool {
    matches!(
        r,
        InternalServiceResponse::GroupChannelCreateSuccess(s)
            if s.cid == cid && s.group_key == group_key && s.request_id.is_none()
    )
}

/// Sends `{prefix}-N` every half second until one reaches `rx`, for up to
/// `GROUP_MESSAGE_ARRIVES`: after a re-founding, the member is moved to the new tree
/// only once its rejoin completes, so the first sends can precede it.
pub async fn send_until_received(
    tx: &UnboundedSender<InternalServiceRequest>,
    cid: u64,
    group_key: MessageGroupKey,
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    prefix: &str,
) -> Option<GroupMessageNotification> {
    let wanted = format!("{prefix}-");
    tokio::time::timeout(GROUP_MESSAGE_ARRIVES, async {
        let mut ticker = tokio::time::interval(Duration::from_millis(500));
        let mut n = 0u32;
        loop {
            tokio::select! {
                _ = ticker.tick() => {
                    send_group_message(tx, cid, group_key, format!("{wanted}{n}").as_bytes());
                    n += 1;
                }
                received = rx.recv() => match received {
                    Some(InternalServiceResponse::GroupMessageNotification(m))
                        if AsRef::<[u8]>::as_ref(&m.message).starts_with(wanted.as_bytes()) =>
                    {
                        return m;
                    }
                    Some(_) => {}
                    None => std::future::pending::<()>().await,
                },
            }
        }
    })
    .await
    .ok()
}

/// Sends `{prefix}-N` until the server reports one held for `away` (`stored`), and returns that
/// message. Each report must name the send it answers. Sends until one is held: a sign-out is answered before the server has ended the session, so the first sends
/// can still be delivered to it live.
pub async fn send_until_held_for(
    tx: &UnboundedSender<InternalServiceRequest>,
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
    group_key: MessageGroupKey,
    away: u64,
    prefix: &str,
) -> Vec<u8> {
    for n in 0..20u32 {
        let text = format!("{prefix}-{n}").into_bytes();
        let request_id = Uuid::new_v4();
        tx.send(InternalServiceRequest::GroupMessage {
            cid,
            message: text.clone(),
            group_key,
            request_id,
        })
        .expect("service channel open");
        // Reports of earlier sends may still be queued; this one names its own.
        let report = recv_until(rx, "the delivery report of this send", |r| {
            matches!(r, InternalServiceResponse::GroupMessageResponse(report)
                if report.request_id == Some(request_id))
        })
        .await;
        let InternalServiceResponse::GroupMessageResponse(report) = report else {
            unreachable!()
        };
        match report.delivery {
            GroupDelivery::Relayed { stored, .. } if stored == [away] => return text,
            GroupDelivery::Relayed { delivered, .. } if delivered == [away] => {
                tokio::time::sleep(Duration::from_millis(250)).await
            }
            other => panic!("{prefix}-{n} was neither held for {away} nor sent to it: {other:?}"),
        }
    }
    panic!("the server never held a message for {away}: it still counts it as signed in")
}

#[cfg(test)]
#[path = "group_rejoin_tests.rs"]
mod tests;
