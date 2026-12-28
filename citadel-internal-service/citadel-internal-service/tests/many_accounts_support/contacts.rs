//! Two accounts on one page become contacts and open their chat.

use super::Tested;
use crate::common::pq_window::Window;
use citadel_internal_service_types::{
    InternalServiceRequest as Request, InternalServiceResponse as Response,
};
use citadel_sdk::prelude::*;
use std::collections::HashSet;
use uuid::Uuid;

/// Reads until `wanted` says yes.
async fn until(page: &mut Window, what: &str, wanted: impl Fn(&Response) -> bool) -> Tested {
    loop {
        let response = page.next().await.map_err(|e| format!("{what}: {e}"))?;
        if wanted(&response) {
            return Ok(());
        }
    }
}

/// Both accounts are on `page`, so it sees each side's half.
pub async fn make_contacts(page: &mut Window, a: u64, b: u64) -> Tested {
    let register = |cid, peer_cid| Request::PeerRegister {
        request_id: Uuid::new_v4(),
        cid,
        peer_cid,
        session_security_settings: default_session_security_settings(),
        connect_after_register: false,
        peer_session_password: None,
    };
    page.send(register(a, b)).await?;
    until(
        page,
        "the contact request",
        |r| matches!(r, Response::PeerRegisterNotification(n) if (n.cid, n.peer_cid) == (b, a)),
    )
    .await?;
    page.send(register(b, a)).await?;
    // Each side is told on its own, in either order.
    let mut waiting = HashSet::from([(a, b), (b, a)]);
    while !waiting.is_empty() {
        let next = page.next().await;
        if let Response::PeerRegisterSuccess(n) =
            next.map_err(|e| format!("the new contact: {e}"))?
        {
            let told = (n.cid, n.peer_cid);
            assert!(
                waiting.remove(&told),
                "{told:?} is told twice, or was not asked for"
            );
        }
    }
    Ok(())
}

pub async fn open_chat(page: &mut Window, a: u64, b: u64) -> Tested {
    let connect = |cid, peer_cid| Request::PeerConnect {
        request_id: Uuid::new_v4(),
        cid,
        peer_cid,
        udp_mode: Default::default(),
        session_security_settings: default_session_security_settings(),
        peer_session_password: None,
        turn: None,
    };
    page.send(connect(a, b)).await?;
    let (mut asked, mut open) = (false, HashSet::from([a, b]));
    while !open.is_empty() {
        match page.next().await? {
            Response::PeerConnectNotification(n) if (n.cid, n.peer_cid) == (b, a) => {
                if !n.answered_by_agent && !asked {
                    asked = true;
                    page.send(connect(b, a)).await?;
                }
            }
            Response::PeerConnectSuccess(n) if n.cid == a || n.cid == b => {
                open.remove(&n.cid);
            }
            Response::PeerConnectFailure(e) => return Err(format!("{e:?}").into()),
            _ => {}
        }
    }
    Ok(())
}
