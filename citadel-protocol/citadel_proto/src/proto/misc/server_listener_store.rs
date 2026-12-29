//! Where a client account remembers the addresses its server last advertised
//! (`proto::listener_advert`), so the next sign-in's first dial races them beside the address the
//! account was made with (plan 18.3). Kept under the server endpoint's key in the account's own
//! byte map, beside its URLs, so it travels with the account and the CNAC's form is untouched.
//! Each sign-in replaces it with what the server says then: a server that stopped advertising, or
//! one older than the advertisement, leaves nothing kept.

use super::server_endpoint_store::{KEY, SELF_PEER_CID};
use crate::error::NetworkError;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::AdvertisedListeners;
use citadel_user::account_manager::AccountManager;
use citadel_user::serialization::SyncIO;
use std::net::SocketAddr;

const SUB_KEY: &str = "listeners";

/// Keeps `advertised` as account `cid`'s server's listeners; `None` forgets any kept.
pub(crate) async fn remember<R: Ratchet>(
    account_manager: &AccountManager<R, R>,
    cid: u64,
    advertised: Option<&AdvertisedListeners>,
) -> Result<(), NetworkError> {
    let persistence = account_manager.get_persistence_handler();
    let done = match advertised {
        Some(advertised) => {
            persistence
                .store_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY, encode(advertised)?)
                .await
        }
        None => {
            persistence
                .remove_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY)
                .await
        }
    };
    done.map(|_previous| ())
        .map_err(|err| NetworkError::generic(err.into_string()))
}

/// The listeners account `cid`'s server last advertised; empty when it advertised none.
pub(crate) async fn load<R: Ratchet>(
    account_manager: &AccountManager<R, R>,
    cid: u64,
) -> Result<Vec<SocketAddr>, NetworkError> {
    let stored = account_manager
        .get_persistence_handler()
        .get_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY)
        .await
        .map_err(|err| NetworkError::generic(err.into_string()))?;
    match stored {
        None => Ok(Vec::new()),
        Some(bytes) => decode(&bytes).map(|advert| advert.addrs().to_vec()),
    }
}

fn encode(advertised: &AdvertisedListeners) -> Result<Vec<u8>, NetworkError> {
    advertised
        .serialize_to_vector()
        .map_err(|err| NetworkError::generic(err.into_string()))
}

/// A kept list that no longer reads, or no longer keeps the advertisement's rules, is an error
/// by name: the account's record was written by something else.
fn decode(bytes: &[u8]) -> Result<AdvertisedListeners, NetworkError> {
    AdvertisedListeners::deserialize_from_vector(bytes).map_err(|err| {
        NetworkError::generic(format!(
            "the server's kept listener addresses do not read: {err}"
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::{decode, encode};
    use citadel_types::proto::AdvertisedListeners;

    #[test]
    fn a_kept_list_reads_back_as_it_was_kept() {
        let advert = AdvertisedListeners::new(vec![
            "203.0.113.5:12349".parse().unwrap(),
            "[2001:db8::5]:12349".parse().unwrap(),
        ])
        .unwrap();
        assert_eq!(decode(&encode(&advert).unwrap()).unwrap(), advert);
    }

    #[test]
    fn a_kept_list_that_breaks_the_rules_is_refused_by_name() {
        use citadel_user::serialization::SyncIO;
        let bad = vec!["[::]:1".parse::<std::net::SocketAddr>().unwrap()]
            .serialize_to_vector()
            .unwrap();
        let err = decode(&bad).unwrap_err();
        assert!(err.to_string().contains("kept listener addresses"), "{err}");
    }
}
