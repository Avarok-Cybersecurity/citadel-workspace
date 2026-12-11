//! An envelope opens only on the device it was sealed to, only with the header it was sealed
//! under, and only when its sender is a device its account certified and did not revoke; a
//! recipient key the server substituted is never sealed to.

use super::*;
use citadel_multipath::wire::Kind;
use citadel_multipath::{MessageId, Seq};
use std::collections::BTreeMap;

pub(super) const ALICE: Cid = Cid(1);
pub(super) const BOB: Cid = Cid(2);
pub(super) const LAPTOP: [u8; 16] = [0; 16];
pub(super) const PHONE: [u8; 16] = [7; 16];

pub(super) fn identity(cid: Cid) -> AccountSigningKey {
    AccountSigningKey::from_seed([cid.0 as u8; 32])
}

pub(super) fn device_key(device: DeviceId) -> AccountSigningKey {
    AccountSigningKey::from_seed([device.cid.0 as u8 + device.device[0] + 100; 32])
}

pub(super) fn dev(cid: Cid, device: [u8; 16]) -> DeviceId {
    DeviceId { cid, device }
}

#[derive(Clone, Default)]
pub(super) struct Pinned(pub(super) BTreeMap<Cid, (Vec<u8>, Option<RevocationList>)>);

impl KnownIdentities for Pinned {
    fn identity(&self, cid: Cid) -> Option<(Vec<u8>, Option<RevocationList>)> {
        self.0.get(&cid).cloned()
    }
    fn observe(&mut self, cid: Cid, list: &RevocationList) {
        if let Some(held) = self.0.get_mut(&cid) {
            held.1 = Some(list.clone());
        }
    }
}

pub(super) fn pinned() -> Pinned {
    Pinned(
        [ALICE, BOB]
            .into_iter()
            .map(|c| (c, (identity(c).public_key(), None)))
            .collect(),
    )
}

pub(super) struct Counter(u8);

impl SealRandomness for Counter {
    fn seal_random(&mut self) -> [u8; SEAL_RANDOM_LEN] {
        self.0 = self.0.wrapping_add(1);
        [self.0; SEAL_RANDOM_LEN]
    }
}

pub(super) fn certificate(device: DeviceId) -> DeviceCertificate {
    let key = device_key(device).public_key();
    DeviceCertificate::issue(&identity(device.cid), device.device, key, 1, 0, None).unwrap()
}

/// A device's crypto, and the mailbox key it publishes.
pub(super) fn device(
    at: DeviceId,
    identities: Pinned,
) -> (SealedDeviceCrypto<Pinned, Counter>, DeviceKey) {
    let (public, secret) = citadel_kem_seal::keypair([at.device[0] ^ at.cid.0 as u8; 64]);
    let published = PublishedMailboxKey::sign(
        &device_key(at),
        &identity(at.cid).public_key(),
        certificate(at),
        public,
    );
    let crypto = SealedDeviceCrypto {
        device: at,
        mailbox_secret: secret,
        signing_key: device_key(at),
        certificate: certificate(at),
        identities,
        randomness: Counter(at.device[0]),
    };
    (crypto, DeviceKey(published.to_bytes().unwrap()))
}

fn header(from: DeviceId, to: DeviceId) -> Header {
    Header {
        id: MessageId([4; 16]),
        from_device: from,
        to_device: to,
        seq: Seq(1),
        kind: Kind::Data,
        ttl: None,
    }
}

#[test]
fn bobs_device_opens_what_alice_sealed_to_it_and_nothing_shows_in_the_clear() {
    let (mut alice, _) = device(dev(ALICE, LAPTOP), pinned());
    let (mut bob, bob_key) = device(dev(BOB, PHONE), pinned());
    let env = alice
        .seal_for(&bob_key, header(alice.device, bob.device), b"hello bob")
        .unwrap();
    assert!(!env.ct.windows(9).any(|w| w == b"hello bob"));
    assert_eq!(bob.open(&env).unwrap(), b"hello bob");
}

/// Control: skip `published.verify` in `recipient_key` → the substituted key is sealed to.
#[test]
fn a_recipient_key_the_server_substituted_is_never_sealed_to() {
    let (mut alice, _) = device(dev(ALICE, LAPTOP), pinned());
    let (mallory, _) = device(dev(BOB, PHONE), Pinned::default());
    let (public, _) = citadel_kem_seal::keypair([99; 64]);
    let stranger = AccountSigningKey::from_seed([66; 32]);
    let cert =
        DeviceCertificate::issue(&stranger, PHONE, stranger.public_key(), 1, 0, None).unwrap();
    let forged = PublishedMailboxKey::sign(&stranger, &stranger.public_key(), cert, public);
    let forged = DeviceKey(forged.to_bytes().unwrap());
    let to = header(alice.device, mallory.device);
    assert_eq!(
        alice.seal_for(&forged, to, b"x").unwrap_err(),
        CryptoError::Rejected
    );
    let _ = mallory.device();
}

/// Control: bind `b""` instead of `header.aad()` in `seal_for` and `open` → the moved seq opens.
#[test]
fn a_header_changed_in_transit_is_rejected() {
    let (mut alice, _) = device(dev(ALICE, LAPTOP), pinned());
    let (mut bob, bob_key) = device(dev(BOB, PHONE), pinned());
    let mut env = alice
        .seal_for(&bob_key, header(alice.device, bob.device), b"m")
        .unwrap();
    env.header.seq = Seq(2);
    assert_eq!(bob.open(&env).unwrap_err(), CryptoError::Rejected);
}

#[test]
fn another_device_of_the_same_account_cannot_open_it() {
    let (mut alice, _) = device(dev(ALICE, LAPTOP), pinned());
    let (bob, bob_key) = device(dev(BOB, PHONE), pinned());
    let (mut laptop, _) = device(dev(BOB, LAPTOP), pinned());
    let mut env = alice
        .seal_for(&bob_key, header(alice.device, bob.device), b"m")
        .unwrap();
    env.header.to_device = laptop.device;
    assert_eq!(laptop.open(&env).unwrap_err(), CryptoError::Rejected);
}

/// Control: drop the `revoked` term in `check_sender` → the revoked sender's message opens.
#[test]
fn a_revoked_or_unknown_sender_is_rejected() {
    let (mut alice, _) = device(dev(ALICE, LAPTOP), pinned());
    let (bob, bob_key) = device(dev(BOB, PHONE), pinned());
    let env = alice
        .seal_for(&bob_key, header(alice.device, bob.device), b"m")
        .unwrap();
    let mut revoking = pinned();
    let list = RevocationList::issue(&identity(ALICE), 1, vec![LAPTOP]).unwrap();
    revoking
        .0
        .insert(ALICE, (identity(ALICE).public_key(), Some(list)));
    let (mut bob_after, _) = device(dev(BOB, PHONE), revoking);
    assert_eq!(bob_after.open(&env).unwrap_err(), CryptoError::Rejected);
    let mut strangers = pinned();
    strangers.0.remove(&ALICE);
    let (mut bob_unaware, _) = device(dev(BOB, PHONE), strangers);
    assert_eq!(bob_unaware.open(&env).unwrap_err(), CryptoError::Rejected);
}

/// A device cannot speak as another device of its account: its certificate names itself, and
/// the header must, even when it signs the relabelled header itself.
/// Control: drop the `cert.device_id != from.device` term → the relabelled envelope opens.
#[test]
fn an_envelope_relabelled_to_another_sender_is_rejected() {
    let (mut phone, _) = device(dev(ALICE, PHONE), pinned());
    let (mut bob, bob_key) = device(dev(BOB, PHONE), pinned());
    assert_eq!(
        phone
            .seal_for(&bob_key, header(dev(ALICE, LAPTOP), bob.device), b"m")
            .unwrap_err(),
        CryptoError::Rejected,
        "a device seals only as itself"
    );
    let relabelled = header(dev(ALICE, LAPTOP), bob.device);
    let bound = relabelled.aad();
    let item = SignedItem {
        certificate: certificate(phone.device),
        signature: device_key(phone.device).sign(&signed_body(&bound, b"m")),
        plain: b"m".to_vec(),
    };
    let inner = item.serialize_to_vector().unwrap();
    let ct = MAILBOX_ITEM
        .seal(&bob_published_key(&bob_key), &inner, &bound, [9; 32])
        .unwrap();
    let env = SealedEnvelope {
        header: relabelled,
        ct,
    };
    assert_eq!(bob.open(&env).unwrap_err(), CryptoError::Rejected);
}

fn bob_published_key(key: &DeviceKey) -> Vec<u8> {
    PublishedMailboxKey::from_bytes(&key.0).unwrap().mailbox_key
}
