//! What a relay can and cannot do to the stage order a key exchange asks for. The keys are real
//! ML-DSA-65 keys, the transfers real KEM transfers, and every signature is checked for real.

use super::*;
use crate::proto::peer::kex_auth::{stage0_digest, transcript_body, verify, KexAuth, KexStage};
use crate::proto::peer::p2p_seal_binding::P2pSealContext;
use crate::proto::remote::Ticket;
use citadel_crypt::endpoint_crypto_container::EndpointRatchetConstructor;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_crypt::ratchets::Ratchet;
use citadel_pqcrypto::constructor_opts::ConstructorOpts;
use citadel_types::crypto::{EncryptionAlgorithm, KemAlgorithm, SecurityLevel};
use citadel_types::proto::{RankedPath, StageOrder, UdpMode};
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::serialization::SyncIO;
use embedded_semver::prelude::*;

type R = StackedRatchet;
const CONNECTION: Ticket = Ticket(7);
const ALICE: u64 = 10;
const BOB: u64 = 20;
const PSKS: &[&[u8]] = &[b"psk"];

fn version(patch: usize) -> u32 {
    Semver::new(0, 12, patch).to_u32().unwrap()
}

fn opts() -> Vec<ConstructorOpts> {
    ConstructorOpts::new_vec_init(
        EncryptionAlgorithm::AES_GCM_256 + KemAlgorithm::MlKem768Fips203,
        SecurityLevel::Standard,
    )
}

fn kem_transfer() -> Vec<u8> {
    let alice = <R as Ratchet>::Constructor::new_alice(opts(), ALICE, 0).unwrap();
    alice.stage0_alice().unwrap().serialize_to_vector().unwrap()
}

/// Alice's Stage0 transfer as a node of `patch` writes it, asking for `orders` when it asks.
fn stage0(patch: usize, orders: Option<StageOrders>) -> Vec<u8> {
    let transfer = match orders {
        Some(orders) => append(kem_transfer(), orders),
        None => kem_transfer(),
    };
    kex_version::append(transfer, version(patch))
}

fn transcript(transfer: &[u8]) -> Vec<u8> {
    let settings = crate::prelude::SessionSecuritySettingsBuilder::default()
        .build()
        .unwrap();
    let stage0 = stage0_digest(transfer, settings, UdpMode::Disabled, CONNECTION).unwrap();
    let context = P2pSealContext {
        initiator: ALICE,
        responder: BOB,
        connection: CONNECTION,
    };
    transcript_body(&context, &KexStage::Initiator { stage0 })
}

fn alice_signs(transfer: &[u8]) -> KexAuth {
    KexAuth::sign_with(
        &AccountSigningKey::from_seed([1; 32]),
        None,
        &transcript(transfer),
    )
}

/// Bob's reading of a Stage0 Alice signed as `signed` and the relay passed on as `relayed`.
fn bob_reads(auth: &KexAuth, relayed: &[u8], patch: usize) -> Result<Option<StageOrders>, String> {
    verify(auth, &transcript(relayed)).map_err(|err| format!("signature: {err}"))?;
    let identity = PeerKexIdentity::Signed {
        identity_key: auth.identity_key.clone(),
        device: None,
    };
    peer_orders(relayed, version(patch), &identity)
}

const MEDIA_RELAY_FIRST: StageOrders = StageOrders {
    reliable: StageOrder::DirectFirst,
    unreliable: StageOrder::RelayFirst,
};

#[test]
fn a_request_altered_or_stripped_beneath_a_signed_stage_is_refused() {
    let transfer = stage0(14, Some(MEDIA_RELAY_FIRST));
    let auth = alice_signs(&transfer);
    assert_eq!(
        bob_reads(&auth, &transfer, 14),
        Ok(Some(MEDIA_RELAY_FIRST)),
        "the control: relayed as signed"
    );
    // The request's bits sit just before the version trailer.
    let mut altered = transfer.clone();
    let bits = altered.len() - (16 + 4) - 1;
    altered[bits] ^= 0b10;
    let refused = bob_reads(&auth, &altered, 14);
    assert!(
        refused.as_ref().is_err_and(|e| e.starts_with("signature:")),
        "{refused:?}"
    );
    let stripped = kex_version::append(kem_transfer(), version(14));
    let refused = bob_reads(&auth, &stripped, 14);
    assert!(
        refused.as_ref().is_err_and(|e| e.starts_with("signature:")),
        "{refused:?}"
    );
}

#[test]
fn a_signed_current_stage_must_name_a_request() {
    let transfer = stage0(14, None);
    let auth = alice_signs(&transfer);
    let refused = bob_reads(&auth, &transfer, 14);
    assert!(
        refused
            .as_ref()
            .is_err_and(|e| e.contains("names no stage order")),
        "{refused:?}"
    );
}

#[test]
fn a_peer_from_before_keeps_the_stamped_order() {
    let transfer = stage0(13, None);
    let auth = alice_signs(&transfer);
    let theirs = bob_reads(&auth, &transfer, 13);
    assert_eq!(theirs, Ok(None));
    assert_eq!(agreed(&PathRanking::OWNER_DEFAULT, true, None), None);
}

#[test]
fn an_unsigned_request_is_ignored_on_both_ends() {
    let transfer = stage0(14, Some(MEDIA_RELAY_FIRST));
    let theirs = peer_orders(&transfer, version(14), &PeerKexIdentity::Unsigned);
    assert_eq!(theirs, Ok(None));
    // An end that signed nothing runs nothing it was sent, signed or not.
    assert_eq!(
        agreed(&PathRanking::OWNER_DEFAULT, false, Some(MEDIA_RELAY_FIRST)),
        None
    );
    // Control: both signed, both asked (this end ranks a relay above direct for media).
    use RankedPath::*;
    let media_relay_first = PathRanking::new(
        PathRanking::OWNER_DEFAULT.order(citadel_types::proto::TrafficClass::Reliable),
        &[OwnedRelay, Direct, Volunteer, CloudflareTurn, ServerRelay],
    )
    .unwrap();
    assert_eq!(
        agreed(&media_relay_first, true, Some(MEDIA_RELAY_FIRST)),
        Some(MEDIA_RELAY_FIRST)
    );
}

#[test]
fn an_end_that_asks_direct_first_for_media_keeps_media_direct_first() {
    use RankedPath::*;
    let order = [Direct, Volunteer, OwnedRelay, CloudflareTurn, ServerRelay];
    let direct_first = PathRanking::new(&order, &order).unwrap();
    let run = agreed(&direct_first, true, Some(MEDIA_RELAY_FIRST)).unwrap();
    assert_eq!(
        run.of(citadel_types::proto::TrafficClass::Unreliable),
        StageOrder::DirectFirst
    );
}

#[test]
fn a_node_from_before_completes_the_exchange_over_both_trailers() {
    let mut alice = <R as Ratchet>::Constructor::new_alice(opts(), ALICE, 0).unwrap();
    let raw = alice.stage0_alice().unwrap().serialize_to_vector().unwrap();
    let stage0 = with_signed_terms(raw, &PathRanking::OWNER_DEFAULT);
    // A 0.12.13 node takes the version off and decodes the rest, the request included.
    let before = kex_version::split(&stage0).0;
    let decoded = SyncIO::deserialize_from_vector(before).expect("trailing bytes are ignored");
    let mut bob = <R as Ratchet>::Constructor::new_bob(BOB, opts(), decoded, PSKS).unwrap();
    let stage1 = with_signed_terms(
        bob.stage0_bob().unwrap().serialize_to_vector().unwrap(),
        &PathRanking::OWNER_DEFAULT,
    );
    alice
        .stage1_alice(SyncIO::deserialize_from_vector(kem(&stage1)).unwrap(), PSKS)
        .unwrap();
    assert!(alice.finish().is_some() && bob.finish().is_some());
}
