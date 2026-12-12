//! The pairwise `sub` (contract formats §7): one member reads as a different, stable id to each
//! app, so two apps of a workspace cannot join their users by it.

use crate::codec::{base64url_encode, hmac_sha3_256, put_str16};
use crate::server::ServerKey;

pub const SUBJECT_KEY_LABEL: &[u8] = b"pq-oauth-sub-key-v1";
pub const SUBJECT_DOMAIN: &[u8] = b"pq-oauth-sub-v1";

impl ServerKey {
    /// `sub` for `user_id` as app `client_id` sees them; `None` for a name a u16 cannot count.
    pub fn pairwise_subject(&self, user_id: &str, client_id: &str) -> Option<String> {
        let mut body = Vec::with_capacity(4 + user_id.len() + client_id.len());
        put_str16(&mut body, user_id).ok()?;
        put_str16(&mut body, client_id).ok()?;
        let mac = hmac_sha3_256(&self.subject_key[..], &[SUBJECT_DOMAIN, &[0], &body]);
        Some(base64url_encode(&mac))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_subject_is_stable_per_app_and_differs_across_apps_and_servers() {
        let key = ServerKey::from_seed(&[3u8; 32]);
        let a = key
            .pairwise_subject("alice", "cwa_aaaaaaaaaaaaaaaaaaaaaa")
            .unwrap();
        assert_eq!(
            a,
            key.pairwise_subject("alice", "cwa_aaaaaaaaaaaaaaaaaaaaaa")
                .unwrap()
        );
        assert_ne!(
            a,
            key.pairwise_subject("alice", "cwa_bbbbbbbbbbbbbbbbbbbbbb")
                .unwrap()
        );
        assert_ne!(
            a,
            key.pairwise_subject("bob", "cwa_aaaaaaaaaaaaaaaaaaaaaa")
                .unwrap()
        );
        let other = ServerKey::from_seed(&[4u8; 32]);
        assert_ne!(
            a,
            other
                .pairwise_subject("alice", "cwa_aaaaaaaaaaaaaaaaaaaaaa")
                .unwrap()
        );
    }

    #[test]
    fn length_prefixes_keep_the_fields_apart() {
        let key = ServerKey::from_seed(&[3u8; 32]);
        assert_ne!(
            key.pairwise_subject("ab", "c"),
            key.pairwise_subject("a", "bc")
        );
    }
}
