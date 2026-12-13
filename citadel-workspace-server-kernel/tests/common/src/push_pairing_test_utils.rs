//! Pairing a device as the pages do it, through the agents' requests: the page moves each blob
//! through the drop box (here a map), and the person confirms the six digits. Also signing out
//! and in, since an account has one live session at a time.

use crate::push_agents_test_utils::{expect, End, PASSWORD};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use citadel_internal_service_test_common as agents;
use citadel_internal_service_types::{
    InternalServiceRequest as Req, InternalServiceResponse as Res,
};
use citadel_sdk::prelude::{default_session_security_settings, ConnectMode};
use std::collections::HashMap;
use std::error::Error;
use std::sync::Mutex;
use uuid::Uuid;

pub type Answer<T> = Result<Result<T, String>, Box<dyn Error>>;

/// An ML-KEM-768 public key's length; the agent refuses a wake key of any other.
pub fn wake_key(byte: u8) -> Vec<u8> {
    vec![byte; 1184]
}

pub fn b64(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// The drop box: write-once slots by (offer digest, slot), the first read taking the blob.
#[derive(Default)]
pub struct DropBox(Mutex<HashMap<(String, &'static str), String>>);

impl DropBox {
    fn moved(&self, digest: &str, slot: &'static str, blob: String) -> String {
        let key = (digest.to_string(), slot);
        assert!(
            self.0.lock().unwrap().insert(key.clone(), blob).is_none(),
            "written once"
        );
        self.0
            .lock()
            .unwrap()
            .remove(&key)
            .expect("the slot was written")
    }
}

/// Sends a device request and waits for its answer: what `pick` takes, or the refusal.
pub async fn device_ask<T>(
    end: &mut End,
    request_id: Uuid,
    request: Req,
    mut pick: impl FnMut(Res) -> Option<T>,
) -> Answer<T> {
    agents::send(&mut end.sink, request).await?;
    expect(&mut end.stream, |r| match r {
        Res::DevicePairingFailure(f) if f.request_id == Some(request_id) => Some(Err(f.message)),
        Res::AccountDevicesFailure(f) if f.request_id == Some(request_id) => Some(Err(f.message)),
        other => pick(other).map(Ok),
    })
    .await
}

/// Pairs `joiner` with `primary`'s account, the joiner offering `wake` as its wake key, and
/// signs the joiner in with the grant. The account has one live session, so the primary signs
/// out before the joiner signs in. Returns the joined device's id.
pub async fn pair(primary: &mut End, joiner: &mut End, wake: Option<&[u8]>) -> Answer<String> {
    let drop_box = DropBox::default();
    let id = Uuid::new_v4();
    let begin = Req::DeviceJoinBegin {
        request_id: id,
        label: "phone".into(),
        tenant_origin: "https://acme.example".into(),
        wake_key_b64: wake.map(b64),
        sign_in_window: None,
    };
    let offer = device_ask(joiner, id, begin, |r| match r {
        Res::DeviceJoinOffer(o) => Some(o),
        _ => None,
    })
    .await??;
    let offer_b64 = drop_box.moved(&offer.digest_hex, "offer", offer.offer_b64.clone());
    let id = Uuid::new_v4();
    let approve = Req::DeviceApproveBegin {
        request_id: id,
        cid: primary.cid,
        qr_text: offer.qr_text.clone(),
        offer_b64,
        handover: false,
    };
    let answer = device_ask(primary, id, approve, |r| match r {
        Res::DeviceApproveShortCode(c) => Some(c),
        _ => None,
    })
    .await??;
    let hello_b64 = drop_box.moved(&offer.digest_hex, "hello", answer.hello_b64.clone());
    let id = Uuid::new_v4();
    let hello = Req::DeviceJoinHello {
        request_id: id,
        pairing_id: offer.pairing_id,
        hello_b64,
    };
    let seen = device_ask(joiner, id, hello, |r| match r {
        Res::DeviceJoinShortCode(c) => Some(c.short_code),
        _ => None,
    })
    .await??;
    assert_eq!(
        seen, answer.short_code,
        "both devices show the same six digits"
    );
    let id = Uuid::new_v4();
    let confirm = Req::DeviceJoinConfirm {
        request_id: id,
        pairing_id: offer.pairing_id,
        codes_match: true,
    };
    device_ask(joiner, id, confirm, |r| {
        matches!(r, Res::DeviceJoinConfirmed(_)).then_some(())
    })
    .await??;
    let id = Uuid::new_v4();
    let confirm = Req::DeviceApproveConfirm {
        request_id: id,
        cid: primary.cid,
        pairing_id: answer.pairing_id,
        codes_match: true,
    };
    let granted = match device_ask(primary, id, confirm, |r| match r {
        Res::DeviceApproveGrant(g) => Some(g),
        _ => None,
    })
    .await?
    {
        Ok(granted) => granted,
        Err(why) => return Ok(Err(why)),
    };
    sign_out(primary).await?;
    let grant_b64 = drop_box.moved(&offer.digest_hex, "grant", granted.grant_b64);
    let id = Uuid::new_v4();
    let grant = Req::DeviceJoinGrant {
        request_id: id,
        pairing_id: offer.pairing_id,
        grant_b64,
        session_security_settings: default_session_security_settings(),
        server_password: None,
    };
    device_ask(joiner, id, grant, |r| {
        matches!(r, Res::DeviceJoined(_)).then_some(())
    })
    .await??;
    joiner.cid = signed_in(joiner, id).await??;
    Ok(Ok(granted.device_id_hex))
}

async fn signed_in(end: &mut End, request_id: Uuid) -> Answer<u64> {
    expect(&mut end.stream, |r| match r {
        Res::ConnectSuccess(s) if s.request_id == Some(request_id) => Some(Ok(s.cid)),
        Res::ConnectFailure(f) if f.request_id == Some(request_id) => Some(Err(f.message)),
        _ => None,
    })
    .await
}

pub async fn sign_out(end: &mut End) -> Result<(), Box<dyn Error>> {
    agents::send(
        &mut end.sink,
        Req::Disconnect {
            request_id: Uuid::new_v4(),
            cid: end.cid,
        },
    )
    .await?;
    expect(&mut end.stream, |r| {
        matches!(r, Res::DisconnectNotification(_)).then_some(())
    })
    .await
}

/// Signs `username` in again on this device, with its password.
pub async fn sign_in(end: &mut End, server: &str, username: &str) -> Answer<()> {
    let request_id = Uuid::new_v4();
    let connect = Req::Connect {
        resume_lifetime_s: None,
        request_id,
        username: username.to_string(),
        server_address: server.to_string(),
        password: Some(PASSWORD.as_bytes().to_vec().into()),
        security_key: false,
        recovery_phrase: None,
        connect_mode: ConnectMode::Standard { force_login: false },
        udp_mode: Default::default(),
        keep_alive_timeout: None,
        session_security_settings: default_session_security_settings(),
        server_password: None,
        admission_token: None,
    };
    agents::send(&mut end.sink, connect).await?;
    Ok(signed_in(end, request_id).await?.map(|cid| end.cid = cid))
}
