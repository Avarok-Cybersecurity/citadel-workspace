use super::*;
use citadel_identity::Identity;
use citadel_sdk::prelude::AccountSigningKey;

/// What the port signs with is what `GetPeerIdentity` names as the account's own fingerprint:
/// one key, one fingerprint. That the SDK accepts the signature is proved end to end
/// (tests/every_account_signs_its_p2p_exchanges.rs).
/// Control: sign with another key in `KexIdentityPort::sign` → the end-to-end tests fail.
#[test]
fn the_account_key_signs_as_the_fingerprint_it_is_shown_by() {
    let key = AccountSigningKey::from_seed([5; 32]);
    let auth = KexAuth::sign_with(&key, None, b"body");
    assert_eq!(auth.identity_key, key.public_key());
    assert_eq!(
        grouped_fingerprint_of(&auth.identity_key),
        grouped_fingerprint_of(&key.public_key())
    );
    assert!(grouped_fingerprint_of(&auth.identity_key).is_some());
}

#[test]
fn a_signed_exchange_is_marked_with_the_peers_fingerprint_and_anything_else_is_not() {
    let pk = Identity::from_seed(&[6; 32]).pk().to_vec();
    let signed = PeerKexIdentity::Signed {
        identity_key: pk.clone(),
        device: None,
    };
    assert_eq!(
        mark(Some(&signed)),
        PeerIdentityMark::Verified {
            fingerprint: grouped_fingerprint_of(&pk).unwrap()
        }
    );
    assert_eq!(
        mark(Some(&PeerKexIdentity::Unsigned)),
        PeerIdentityMark::Unverified
    );
    assert_eq!(mark(None), PeerIdentityMark::Unverified);
}
