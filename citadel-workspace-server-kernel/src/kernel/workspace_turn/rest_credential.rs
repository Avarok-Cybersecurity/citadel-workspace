//! TURN REST credentials (draft-uberti-behave-turn-rest-00, coturn's `use-auth-secret`): the
//! username is `<expiry unix seconds>:<member id>` and the password is
//! `base64(HMAC-SHA1(shared secret, username))`. The TURN server recomputes the MAC from its copy
//! of the secret and refuses a username whose expiry has passed, so a removed member's last
//! credential stops working at its expiry without the secret ever leaving this server.
//!
//! Why SHA-1: the scheme fixes it, and every TURN server that implements it checks exactly this
//! MAC; any other hash would be refused by the server the admin runs. It is a MAC keyed by a
//! secret of at least 16 characters, not a signature or a collision-resistant digest: HMAC's
//! security rests on the PRF property of the compression function, which SHA-1's collision
//! attacks do not break, and the credential lives at most a day.

use base64::Engine;
use hmac::{Hmac, Mac};
use sha1::Sha1;

/// A derived pair, valid until `expires_at` (unix seconds).
#[derive(Clone, PartialEq, Eq)]
pub struct RestCredential {
    pub username: String,
    pub credential: String,
    pub expires_at: u64,
}

pub fn derive(secret: &[u8], member_id: &str, now_s: u64, lifetime_s: u32) -> RestCredential {
    let expires_at = now_s.saturating_add(u64::from(lifetime_s));
    let username = format!("{expires_at}:{member_id}");
    let mut mac = <Hmac<Sha1> as Mac>::new_from_slice(secret)
        .unwrap_or_else(|_| unreachable!("HMAC accepts every key length"));
    mac.update(username.as_bytes());
    let credential = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
    RestCredential {
        username,
        credential,
        expires_at,
    }
}

#[cfg(test)]
mod tests {
    use super::derive;

    /// The vector is what coturn's documented recipe gives, computed outside this code:
    /// `printf '%s' "1433895918:alice" | openssl dgst -sha1 -hmac "north-star-shared-secret" -binary | base64`.
    #[test]
    fn the_credential_is_the_one_coturn_computes() {
        let pair = derive(b"north-star-shared-secret", "alice", 1_433_895_318, 600);
        assert_eq!(pair.username, "1433895918:alice");
        assert_eq!(pair.credential, "9pmoqMcEtyOg8XyOTroEg52Rkl4=");
        assert_eq!(pair.expires_at, 1_433_895_918);
    }

    /// RFC 2202 test case 2, so the MAC is HMAC-SHA1 itself and not merely self-consistent.
    #[test]
    fn the_mac_is_rfc_2202_hmac_sha1() {
        use hmac::{Hmac, Mac};
        let mut mac = <Hmac<sha1::Sha1> as Mac>::new_from_slice(b"Jefe").unwrap();
        mac.update(b"what do ya want for nothing?");
        assert_eq!(
            hex::encode(mac.finalize().into_bytes()),
            "effcdf6ae5eb2fa2d27416d5f184df9c259a7c79"
        );
    }

    #[test]
    fn each_member_and_expiry_gets_its_own_credential() {
        let a = derive(b"north-star-shared-secret", "alice", 1_000, 600);
        let b = derive(b"north-star-shared-secret", "bob", 1_000, 600);
        let later = derive(b"north-star-shared-secret", "alice", 2_000, 600);
        assert_ne!(a.credential, b.credential);
        assert_ne!(a.credential, later.credential);
    }
}
