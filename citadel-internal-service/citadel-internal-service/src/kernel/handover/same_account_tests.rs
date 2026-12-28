use super::*;
use citadel_sdk::prelude::StackedRatchet;
use citadel_user::prelude::ConnectionInfo;
use std::collections::HashMap;

type R = StackedRatchet;
const CID: u64 = 7;

fn post_quantum(name: &str) -> DeclaredAuthenticationMode {
    DeclaredAuthenticationMode::PostQuantum {
        username: name.into(),
        full_name: name.into(),
        side: PqAuthSide::Client,
    }
}

async fn account(auth: DeclaredAuthenticationMode, addr: &str) -> Account<R> {
    let at = ConnectionInfo {
        addr: addr.parse().unwrap(),
    };
    Account::<R>::new_from_network_personal(CID, None, auth, at)
        .await
        .unwrap()
}

/// `account`'s record, after `change` in its byte map: the same account, with the same key.
fn record(account: &Account<R>, host: Option<&str>) -> Vec<u8> {
    let copy = account.generate_proper_bytes().unwrap();
    let copy = Account::<R>::deserialize_from_owned_vector(copy).unwrap();
    if let Some(host) = host {
        let entries = HashMap::from([("host".to_string(), host.as_bytes().to_vec())]);
        let _none = copy.write().byte_map.insert(
            0,
            HashMap::from([("_AGENT_SERVER_HOST".to_string(), entries)]),
        );
    }
    copy.generate_proper_bytes().unwrap()
}

fn same(own: &[u8], theirs: &[u8]) -> bool {
    same_account::<R>(own, theirs).unwrap()
}

const HERE: &str = "127.0.0.1:1";

#[tokio::test]
async fn another_signing_key_is_another_account() {
    let own = account(post_quantum("alice"), HERE).await;
    let forged = account(post_quantum("alice"), HERE).await;
    let host = Some("acme.example");
    assert!(same(&record(&own, host), &record(&own, host)));
    assert!(!same(&record(&own, host), &record(&forged, host)));
}

#[tokio::test]
async fn another_server_is_another_account() {
    let own = account(post_quantum("alice"), HERE).await;
    let here = record(&own, Some("acme.example"));
    assert!(!same(&here, &record(&own, Some("other.example"))));
    assert!(!same(&record(&own, None), &here), "a host of the sender's");
}

#[tokio::test]
async fn an_account_without_a_key_is_never_shown_to_be_the_same() {
    let server_side = Account::<R>::new(
        CID,
        false,
        ConnectionInfo {
            addr: HERE.parse().unwrap(),
        },
        post_quantum("alice"),
        None,
    );
    let keyless = server_side.await.unwrap();
    let own = account(post_quantum("alice"), HERE).await;
    assert!(!same(&record(&keyless, None), &record(&own, None)));
    assert!(!same(&record(&keyless, None), &record(&keyless, None)));
}

#[tokio::test]
async fn another_sign_in_is_another_account_but_for_the_move_to_post_quantum() {
    let own = account(post_quantum("alice"), HERE).await;
    let modes = [
        DeclaredAuthenticationMode::Transient {
            username: "alice".into(),
            full_name: "alice".into(),
        },
        post_quantum("alice"),
        post_quantum("bob"),
    ];
    let [transient, pq, renamed] = &modes;
    assert!(same_sign_in(&own.auth_store(), pq).unwrap());
    assert!(!same_sign_in(&own.auth_store(), transient).unwrap());
    assert!(!same_sign_in(pq, renamed).unwrap());
    let argon = argon("alice");
    assert!(same_sign_in(&argon, pq).unwrap());
    assert!(!same_sign_in(pq, &argon).unwrap());
}

fn argon(name: &str) -> DeclaredAuthenticationMode {
    use citadel_crypt::argon::argon_container::{ArgonSettings, ClientArgonContainer};
    DeclaredAuthenticationMode::Argon {
        username: name.into(),
        full_name: name.into(),
        argon: citadel_crypt::argon::argon_container::ArgonContainerType::Client(
            ClientArgonContainer::from(ArgonSettings::default()),
        ),
    }
}

/// `record` as one from before accounts had keys, which are the last thing in it.
fn without_its_key(record: &[u8]) -> Vec<u8> {
    let key = read::<R>(record).unwrap().p2p_signing_key();
    let key = key.serialize_to_vector().unwrap();
    let at = record.windows(key.len()).rposition(|part| part == key);
    let record = record[..at.unwrap()].to_vec();
    assert!(read::<R>(&record).unwrap().p2p_signing_key().is_none());
    record
}

#[tokio::test]
async fn only_one_whose_key_or_server_another_would_replace_is_another() {
    use LeaseHolder::{InPageAgent, InstalledAgent};
    const HERE: Option<&str> = Some("acme.example");
    let auth = || post_quantum("alice");
    let (one, two) = (
        account(auth(), "127.0.0.1:1").await,
        account(auth(), "127.0.0.1:1").await,
    );
    let (own, theirs) = (record(&one, HERE), record(&two, HERE));
    let none = without_its_key(&own);
    let elsewhere = record(&one, Some("other.example"));
    let (unnamed, unnamed_too) = (record(&one, None), record(&two, None));
    let unnamed_keyless = without_its_key(&unnamed);
    let (server, key) = (Some(Differs::Server), Some(Differs::Key));
    for (what, own, theirs, here, in_page) in [
        ("the same", &own, &own, None, None),
        ("another key", &own, &theirs, key, key),
        ("another server", &own, &elsewhere, server, server),
        (
            "its server is not named",
            &unnamed,
            &unnamed_too,
            server,
            server,
        ),
        ("the same key, and no name", &unnamed, &unnamed, None, None),
        ("no key here", &none, &own, None, None),
        (
            "no key and no name here",
            &unnamed_keyless,
            &unnamed,
            server,
            None,
        ),
        ("no key there", &own, &none, None, key),
        (
            "no key and no name there",
            &unnamed,
            &unnamed_keyless,
            None,
            server,
        ),
        ("no key at all", &none, &none, None, None),
    ] {
        for (me, wanted) in [(InstalledAgent, here), (InPageAgent, in_page)] {
            let how = differs::<R>(own, theirs, me).unwrap();
            assert_eq!(how, wanted, "{what}, {me:?}");
        }
    }
}
