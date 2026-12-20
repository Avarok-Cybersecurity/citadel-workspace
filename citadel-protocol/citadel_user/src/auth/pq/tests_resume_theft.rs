//! What a detected theft takes from one device (reattach v3, Q10): that device's resume credential
//! stops working, or, if it held none, its next sign-in must offer the account's factors. Every
//! other device's credential and sign-in stand, and an account written before the list reads.

use super::client::ClientLogin;
use super::resume::{StolenDevices, TheftRevocation};
use super::server::{build_device_challenge, build_resume_challenge, AccountAuth};
use super::tests::{register, CID};
use super::tests_resume::{issued, presented, resuming, start_with, DAY, HOUR_S, NOW};
use crate::device_roster::tests::ek;
use citadel_io::{tokio, ErrorCode};

/// Control: drop the `credential_revoked` check from `check` → the stolen credential resumes.
#[tokio::test]
async fn a_stolen_devices_credential_is_refused_and_no_other() {
    let record = register("pw").await;
    let (stolen_device, other_device) = (issued(&record, HOUR_S), issued(&record, HOUR_S));
    let fpr = presented(&stolen_device).device_ek.fingerprint();
    let mut stolen = StolenDevices::default();
    stolen.apply(TheftRevocation::Credential(fpr));
    let answer = |credential| {
        let account = AccountAuth::PostQuantum(&record);
        build_resume_challenge(
            &resuming(DAY),
            CID,
            account,
            &stolen,
            &start_with(credential),
            NOW + 1,
        )
        .err()
        .map(|err| err.code)
    };
    assert_eq!(
        answer(presented(&stolen_device)),
        Some(ErrorCode::ResumeCredentialRevoked)
    );
    assert_eq!(answer(presented(&other_device)), None);
}

/// Control: drop the `requires_full_factors` check from `build_device_challenge` → the marked
/// device signs in by key alone.
#[tokio::test]
async fn a_device_marked_after_theft_needs_its_factors_until_it_offers_them() {
    let record = register("pw").await;
    let (marked, other, key) = ([1u8; 16], [2u8; 16], ek(3));
    let (start, _) = ClientLogin::start("alice", None, None).unwrap();
    let mut stolen = StolenDevices::default();
    stolen.apply(TheftRevocation::FullFactors(marked));
    let device = |stolen: &StolenDevices, id| {
        let account = AccountAuth::PostQuantum(&record);
        build_device_challenge(account, stolen, &id, Some(&key), &start)
            .err()
            .map(|err| err.code)
    };
    assert_eq!(
        device(&stolen, marked),
        Some(ErrorCode::DeviceSignInNeedsMoreFactors)
    );
    assert_eq!(device(&stolen, other), None);
    stolen.signed_in_with_factors(&marked);
    assert_eq!(
        device(&stolen, marked),
        None,
        "cleared by a sign-in with the factors"
    );
}

/// Control: map no decode error to "none" in `StolenSlot::deserialize` → an account written
/// before the list no longer loads; serialize nothing → the list does not survive storage.
#[test]
fn the_list_survives_storage_and_an_older_account_still_loads() {
    use crate::serialization::SyncIO;
    use citadel_crypt::ratchets::stacked::StackedRatchet;
    type Account = crate::client_account::ClientNetworkAccount<StackedRatchet, StackedRatchet>;
    let fixture: &[u8] = include_bytes!("../../../tests/fixtures/cnac-before-signing-key.bin");
    let older = Account::deserialize_from_vector(fixture).expect("an older account loads");
    assert_eq!(older.stolen_devices(), StolenDevices::default());
    older.record_theft(TheftRevocation::FullFactors([9; 16]));
    let stored = older.serialize_to_vector().unwrap();
    let back = Account::deserialize_from_vector(&stored).unwrap();
    assert!(back.stolen_devices().requires_full_factors(&[9; 16]));
}
