use super::push_wake_keys::*;
use crate::kernel::push_targets::{PushRefused, PushTargetHost};
use crate::kernel::push_targets::{PushSubscriptionIn, PushTargetHostHandle};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::device_cert::RevocationList;
use citadel_user::device_cert::{DeviceCertificate, DeviceId};
use citadel_user::device_cert_wake::wake_key_digest;
use citadel_user::device_roster::PublishedRevocations;
use std::collections::BTreeSet;
use std::sync::Arc;
use std::sync::Mutex;

const PHONE: DeviceId = [0xab; 16];
const LAPTOP: DeviceId = [9; 16];
const WAKE_KEY: &[u8] = b"the phone's ML-KEM-768 wake public key";

struct Account {
    identity: AccountSigningKey,
    published: PublishedRevocations,
}

fn account(revoked: Vec<DeviceId>) -> Account {
    let identity = AccountSigningKey::from_seed([3; 32]);
    let list = RevocationList::issue(&identity, 1, revoked).expect("list");
    let published = PublishedRevocations {
        identity_key: identity.public_key(),
        list,
    };
    Account {
        identity,
        published,
    }
}

fn certificate(signer: &AccountSigningKey, device: DeviceId, wake: Option<&[u8]>) -> String {
    let device_key = AccountSigningKey::from_seed([5; 32]).public_key();
    let cert =
        DeviceCertificate::issue(signer, device, device_key, 1, 1, wake.map(wake_key_digest))
            .expect("certificate");
    URL_SAFE_NO_PAD.encode(bincode::serialize(&cert).expect("encodes"))
}

fn registration(device: DeviceId, cert: String, wake: &[u8]) -> PushSubscriptionIn {
    PushSubscriptionIn {
        device_id: hex::encode(device),
        endpoint: "https://push.example/1".to_string(),
        p256dh: "p".to_string(),
        auth: "a".to_string(),
        wake_key: URL_SAFE_NO_PAD.encode(wake),
        device_certificate: cert,
    }
}

fn refusal(sub: &PushSubscriptionIn, published: Option<&PublishedRevocations>) -> String {
    wake_key_vouched(sub, published).expect_err("refused")
}

#[test]
fn a_wake_key_the_identity_certified_for_this_device_is_accepted() {
    let a = account(vec![]);
    let sub = registration(
        PHONE,
        certificate(&a.identity, PHONE, Some(WAKE_KEY)),
        WAKE_KEY,
    );
    assert_eq!(wake_key_vouched(&sub, Some(&a.published)), Ok(()));
}

#[test]
fn an_uncertified_wake_key_is_refused() {
    let a = account(vec![]);
    let cert = certificate(&a.identity, PHONE, Some(WAKE_KEY));
    let sub = registration(PHONE, cert, b"a wake key someone else chose");
    assert!(refusal(&sub, Some(&a.published)).contains("another wake key"));
    let none = registration(PHONE, certificate(&a.identity, PHONE, None), WAKE_KEY);
    assert!(refusal(&none, Some(&a.published)).contains("no wake key"));
}

#[test]
fn a_certificate_from_another_identity_is_refused() {
    let a = account(vec![]);
    let stranger = AccountSigningKey::from_seed([4; 32]);
    let sub = registration(
        PHONE,
        certificate(&stranger, PHONE, Some(WAKE_KEY)),
        WAKE_KEY,
    );
    assert!(refusal(&sub, Some(&a.published)).contains("not valid"));
}

#[test]
fn another_devices_certificate_is_refused() {
    let a = account(vec![]);
    let sub = registration(
        PHONE,
        certificate(&a.identity, LAPTOP, Some(WAKE_KEY)),
        WAKE_KEY,
    );
    assert!(refusal(&sub, Some(&a.published)).contains("another device"));
}

#[test]
fn a_device_id_that_is_not_lowercase_hex_is_refused() {
    let a = account(vec![]);
    let mut sub = registration(
        PHONE,
        certificate(&a.identity, PHONE, Some(WAKE_KEY)),
        WAKE_KEY,
    );
    sub.device_id = sub.device_id.to_uppercase();
    assert!(refusal(&sub, Some(&a.published)).contains("device id"));
}

#[test]
fn a_revoked_device_is_refused() {
    let a = account(vec![PHONE]);
    let sub = registration(
        PHONE,
        certificate(&a.identity, PHONE, Some(WAKE_KEY)),
        WAKE_KEY,
    );
    assert!(refusal(&sub, Some(&a.published)).contains("revoked"));
}

#[test]
fn a_certificate_the_agent_encodes_is_read() {
    let a = account(vec![]);
    let device_key = AccountSigningKey::from_seed([5; 32]).public_key();
    let digest = Some(wake_key_digest(WAKE_KEY));
    let cert = DeviceCertificate::issue(&a.identity, PHONE, device_key, 1, 1, digest).unwrap();
    let agent_bytes = bincode2::serialize(&cert).expect("the agent's encoding");
    let sub = registration(PHONE, URL_SAFE_NO_PAD.encode(agent_bytes), WAKE_KEY);
    assert_eq!(wake_key_vouched(&sub, Some(&a.published)), Ok(()));
}

#[test]
fn an_account_with_no_published_identity_is_refused() {
    let a = account(vec![]);
    let sub = registration(
        PHONE,
        certificate(&a.identity, PHONE, Some(WAKE_KEY)),
        WAKE_KEY,
    );
    assert_eq!(refusal(&sub, None), NO_IDENTITY);
}

#[test]
fn a_certificate_that_is_not_one_is_refused() {
    let a = account(vec![]);
    let sub = registration(PHONE, URL_SAFE_NO_PAD.encode([1u8; 40]), WAKE_KEY);
    assert!(refusal(&sub, Some(&a.published)).contains("is not one"));
}

#[derive(Default)]
struct Targets(Mutex<BTreeSet<(String, String)>>);

#[async_trait::async_trait]
impl PushTargetHost for Targets {
    fn application_server_key(&self) -> String {
        "key".to_string()
    }
    async fn register(&self, user: &str, sub: &PushSubscriptionIn) -> Result<(), PushRefused> {
        let _ = self
            .0
            .lock()
            .unwrap()
            .insert((user.into(), sub.device_id.clone()));
        Ok(())
    }
    async fn unregister(&self, user: &str, device: &str) -> Result<(), PushRefused> {
        let _ = self.0.lock().unwrap().remove(&(user.into(), device.into()));
        Ok(())
    }
    async fn forget_member(&self, user: &str) -> Result<(), PushRefused> {
        self.0.lock().unwrap().retain(|(u, _)| u != user);
        Ok(())
    }
}

#[tokio::test]
async fn only_the_revoked_devices_targets_are_forgotten() {
    let targets = Arc::new(Targets::default());
    for (user, device) in [("alice", PHONE), ("alice", LAPTOP), ("bob", PHONE)] {
        let _ = targets
            .0
            .lock()
            .unwrap()
            .insert((user.into(), hex::encode(device)));
    }
    let host: PushTargetHostHandle = Some(targets.clone());
    assert!(forget_revoked(&host, "alice", &[PHONE]).await.is_empty());
    let held: Vec<_> = targets.0.lock().unwrap().iter().cloned().collect();
    assert_eq!(
        held,
        vec![
            ("alice".to_string(), hex::encode(LAPTOP)),
            ("bob".to_string(), hex::encode(PHONE)),
        ]
    );
}
