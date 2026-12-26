//! What a relay can and cannot do to the protocol version a key exchange announces. The keys are
//! real ML-DSA-65 keys, the transfers real KEM transfers, and every signature is checked for real.

use super::*;
use crate::proto::peer::kex_auth::{stage0_digest, transcript_body, verify, KexAuth, KexStage};
use crate::proto::peer::p2p_seal_binding::P2pSealContext;
use crate::proto::peer::webrtc_path::proof::PeerProof;
use crate::proto::peer::webrtc_path::transports::quic_proof;
use crate::proto::remote::Ticket;
use citadel_crypt::endpoint_crypto_container::EndpointRatchetConstructor;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_crypt::ratchets::Ratchet;
use citadel_pqcrypto::constructor_opts::ConstructorOpts;
use citadel_types::crypto::{EncryptionAlgorithm, KemAlgorithm, SecurityLevel};
use citadel_types::proto::{SessionSecuritySettings, UdpMode};
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::serialization::SyncIO;

type R = StackedRatchet;
const PSKS: &[&[u8]] = &[b"psk"];
const CONNECTION: Ticket = Ticket(7);
const ALICE: u64 = 10;
const BOB: u64 = 20;

/// Alice's signature over `body`, by her identity key.
fn alice_signs(body: &[u8]) -> KexAuth {
    KexAuth::sign_with(&AccountSigningKey::from_seed([1; 32]), None, body)
}

fn version(patch: usize) -> u32 {
    Semver::new(0, 12, patch).to_u32().unwrap()
}

fn settings() -> SessionSecuritySettings {
    crate::prelude::SessionSecuritySettingsBuilder::default()
        .build()
        .unwrap()
}

fn context() -> P2pSealContext {
    P2pSealContext {
        initiator: ALICE,
        responder: BOB,
        connection: CONNECTION,
    }
}

fn opts() -> Vec<ConstructorOpts> {
    ConstructorOpts::new_vec_init(
        EncryptionAlgorithm::AES_GCM_256 + KemAlgorithm::MlKem768Fips203,
        SecurityLevel::Standard,
    )
}

/// Alice's Stage0 transfer, as a node of `patch` writes it.
fn stage0_transfer(patch: usize) -> Vec<u8> {
    let alice = <R as Ratchet>::Constructor::new_alice(opts(), ALICE, 0).unwrap();
    let transfer = alice.stage0_alice().unwrap().serialize_to_vector().unwrap();
    match patch >= 13 {
        true => append(transfer, version(patch)),
        false => transfer,
    }
}

/// Alice's signature over her Stage0, as Bob checks it.
fn transcript(transfer: &[u8]) -> Vec<u8> {
    let stage0 = stage0_digest(transfer, settings(), UdpMode::Disabled, CONNECTION).unwrap();
    transcript_body(&context(), &KexStage::Initiator { stage0 })
}

/// Bob's reading of a Stage0 that Alice signed and the relay may have altered: `Ok` with the
/// version he holds her to.
fn bob_reads(signed: (&KexAuth, &[u8]), relayed: (&[u8], u32)) -> Result<u32, String> {
    verify(signed.0, &transcript(relayed.0)).map_err(|err| format!("signature: {err}"))?;
    let identity = PeerKexIdentity::Signed {
        identity_key: signed.0.identity_key.clone(),
        device: None,
    };
    authenticated(relayed.1, relayed.0, &identity)
}

#[test]
fn a_version_rewritten_beneath_a_signed_stage_is_refused() {
    let transfer = stage0_transfer(13);
    let auth = alice_signs(&transcript(&transfer));
    assert_eq!(
        bob_reads((&auth, &transfer), (&transfer, version(13))),
        Ok(version(13)),
        "the control: relayed as signed"
    );
    let downgraded = bob_reads((&auth, &transfer), (&transfer, version(12)));
    assert!(
        downgraded
            .as_ref()
            .is_err_and(|e| e.contains("names protocol version 0.12.13")),
        "{downgraded:?}"
    );
    let stripped = &transfer[..transfer.len() - TRAILER_LEN];
    let unsigned_claim = bob_reads((&auth, &transfer), (stripped, version(12)));
    assert!(
        unsigned_claim
            .as_ref()
            .is_err_and(|e| e.starts_with("signature:")),
        "a version taken out of the signed transfer breaks the signature: {unsigned_claim:?}"
    );
}

#[test]
fn a_peer_from_before_is_held_to_nothing_it_did_not_sign() {
    let transfer = stage0_transfer(12);
    let auth = alice_signs(&transcript(&transfer));
    let old = bob_reads((&auth, &transfer), (&transfer, version(12)));
    assert_eq!(old, Ok(version(12)));
    assert_eq!(quic_proof(old.ok()), PeerProof::PredatesCertificates);
    let upgraded = bob_reads((&auth, &transfer), (&transfer, version(13)));
    assert!(
        upgraded
            .as_ref()
            .is_err_and(|e| e.contains("names no version")),
        "a peer claimed at the binding release must have signed it: {upgraded:?}"
    );
}

#[test]
fn an_unsigned_stage_is_taken_at_its_word_unless_it_contradicts_itself() {
    let unsigned = PeerKexIdentity::Unsigned;
    let current = stage0_transfer(13);
    let old = stage0_transfer(12);
    assert_eq!(authenticated(version(12), &old, &unsigned), Ok(version(12)));
    assert_eq!(authenticated(version(13), &old, &unsigned), Ok(version(13)));
    assert_eq!(
        authenticated(version(13), &current, &unsigned),
        Ok(version(13))
    );
    assert!(authenticated(version(12), &current, &unsigned).is_err());
}

#[test]
fn a_node_from_before_completes_the_exchange_over_a_versioned_transfer() {
    let mut alice = <R as Ratchet>::Constructor::new_alice(opts(), ALICE, 0).unwrap();
    let stage0 = with_signed_version(alice.stage0_alice().unwrap().serialize_to_vector().unwrap());
    // What a node from before does with it: decode the whole transfer.
    let decoded = SyncIO::deserialize_from_vector(&stage0).expect("trailing bytes are ignored");
    let mut bob = <R as Ratchet>::Constructor::new_bob(BOB, opts(), decoded, PSKS).unwrap();
    let stage1 = with_signed_version(bob.stage0_bob().unwrap().serialize_to_vector().unwrap());
    let decoded = SyncIO::deserialize_from_vector(split(&stage1).0).expect("the KEM part");
    alice.stage1_alice(decoded, PSKS).unwrap();
    assert!(alice.finish().is_some() && bob.finish().is_some());
    assert_eq!(split(&stage1).1, Some(*PROTOCOL_VERSION));
}

#[test]
fn only_the_marker_names_a_version() {
    assert_eq!(split(b"short"), (&b"short"[..], None));
    let mut transfer = append(b"kem".to_vec(), version(13));
    assert_eq!(split(&transfer), (&b"kem"[..], Some(version(13))));
    transfer[3] ^= 1;
    assert_eq!(split(&transfer).1, None);
}
