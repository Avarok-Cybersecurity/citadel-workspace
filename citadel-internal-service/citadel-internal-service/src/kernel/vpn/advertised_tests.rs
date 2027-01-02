use citadel_identity::{server_id, ServerKey, SEED_LEN};
use citadel_sdk::citadel_negotiation::{Hello, SettingId};
use citadel_sdk::vpn::citadel_vpn::{
    AdvertisedEntry, AdvertisedList, RecordsOffer, SignedAdvertisedList, VpnHelloBody,
};

use super::*;
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::vpn::consents::{agree_workspace, Consents};

const NOW: u64 = 1_800_000_000_000;

fn key(seed: u8) -> ServerKey {
    ServerKey::from_seed(&[seed; SEED_LEN])
}

fn list(workspace: [u8; 32], serial: u64, cids: &[u64]) -> AdvertisedList {
    let entries = cids
        .iter()
        .map(|cid| AdvertisedEntry {
            cid: *cid,
            label: format!("server {cid}"),
            region: None,
            roles: 4,
            identity_fingerprint: [*cid as u8; 32],
            offer_digest: [0; 32],
            records: RecordsOffer { on: true, days: 30 },
        })
        .collect();
    AdvertisedList {
        workspace,
        serial,
        issued_ms: NOW,
        expires_ms: NOW + 1000,
        entries,
    }
}

/// A key trusted whatever the server sent with the list.
fn under(key: &ServerKey) -> impl Fn(Option<&[u8]>) -> Result<MlDsa65Pk, NotAccepted> {
    let pk = key.public_key().clone();
    move |_| Ok(pk.clone())
}

fn hello_with(list: &AdvertisedList, by: &ServerKey) -> Hello {
    let list_bytes = list.encode();
    let signature = by.sign_vpn_list(&list_bytes);
    let body = VpnHelloBody {
        offer: None,
        advertised: Some(SignedAdvertisedList {
            list_bytes,
            signature,
        }),
        account: None,
        server: None,
        server_key: None,
        workspace_records: None,
    };
    Hello::new(1, Vec::new()).with_body(SettingId::VPN, body.encode())
}

#[test]
fn a_list_signed_by_the_pinned_key_for_this_workspace_is_accepted() {
    let server = key(1);
    let workspace = server_id(server.public_key());
    let sent = list(workspace, 7, &[5, 6]);
    let got = check(
        &hello_with(&sent, &server),
        under(&server),
        Some(workspace),
        Some(7),
        NOW,
    );
    assert_eq!(got, Ok(Some(sent)));
}

#[test]
fn every_failed_check_offers_nothing() {
    let server = key(1);
    let workspace = server_id(server.public_key());
    let forged = hello_with(&list(workspace, 7, &[5]), &key(2));
    assert!(matches!(
        check(&forged, under(&server), Some(workspace), None, NOW),
        Err(NotAccepted::Refused(_))
    ));
    let replay = hello_with(&list(workspace, 6, &[5]), &server);
    assert!(matches!(
        check(&replay, under(&server), Some(workspace), Some(7), NOW),
        Err(NotAccepted::Refused(_))
    ));
    let expired = hello_with(&list(workspace, 8, &[5]), &server);
    assert!(matches!(
        check(&expired, under(&server), Some(workspace), None, NOW + 1000),
        Err(NotAccepted::Refused(_))
    ));
    let elsewhere = hello_with(&list([9; 32], 8, &[5]), &server);
    assert!(matches!(
        check(&elsewhere, under(&server), Some(workspace), None, NOW),
        Err(NotAccepted::Refused(_))
    ));
    let good = hello_with(&list(workspace, 8, &[5]), &server);
    assert_eq!(
        check(
            &good,
            |_| Err(NotAccepted::NoPinHere),
            Some(workspace),
            None,
            NOW
        ),
        Err(NotAccepted::NoPinHere)
    );
    assert_eq!(
        check(&good, under(&server), None, None, NOW),
        Err(NotAccepted::NoWorkspace)
    );
}

#[test]
fn a_hello_without_a_list_offers_nothing_and_is_no_error() {
    let server = key(1);
    let plain = Hello::new(1, Vec::new());
    assert_eq!(check(&plain, under(&server), None, None, NOW), Ok(None));
}

#[test]
fn rows_follow_the_admins_order_and_mark_servers_added_after_the_agreement() {
    let sent = list([1; 32], 7, &[6, 5]);
    let agreed = agree_workspace(Consents::default(), "srv", &[5]);
    let rows = offered(&sent, &agreed, Some("srv"));
    let summary: Vec<(u64, bool)> = rows.iter().map(|r| (r.cid, r.new_since_agreed)).collect();
    assert_eq!(summary, vec![(6, true), (5, false)]);
    assert_eq!(rows[0].records, VpnRecords::Connections { days: 30 });
    assert_eq!(rows[0].source, VpnServerSource::Workspace);
    assert!(rows.iter().all(|r| r.online && !r.agreed));
    let not_agreed = offered(&sent, &Consents::default(), Some("srv"));
    assert!(not_agreed.iter().all(|r| !r.new_since_agreed));
}

#[tokio::test]
async fn the_last_serial_is_kept_per_workspace_and_an_unreadable_record_is_an_error() {
    let store = MemoryKv::default();
    assert!(serials(&store).await.unwrap().is_empty());
    accepted(&store, "a", 7).await.unwrap();
    accepted(&store, "b", 3).await.unwrap();
    assert_eq!(serials(&store).await.unwrap().get("a"), Some(&7));
    store.set(SERIALS_KEY, b"not json".to_vec()).await.unwrap();
    assert!(serials(&store).await.is_err());
}

/// Agreement is to the advertised server, not to its place in the latest list: one that drops
/// out (offline) and comes back is not new to an account that agreed to it.
#[test]
fn a_server_that_drops_out_and_returns_is_not_new() {
    let agreed = agree_workspace(Consents::default(), "srv", &[5]);
    let without = offered(&list([1; 32], 7, &[6]), &agreed, Some("srv"));
    assert_eq!(without.iter().map(|r| r.cid).collect::<Vec<_>>(), vec![6]);
    let back = offered(&list([1; 32], 8, &[5, 6]), &agreed, Some("srv"));
    let summary: Vec<(u64, bool)> = back.iter().map(|r| (r.cid, r.new_since_agreed)).collect();
    assert_eq!(summary, vec![(5, false), (6, true)]);
}

/// The server this device took lists from is the account's server; one it only agreed to counts
/// until the first list. Agreeing to another does not make that one known.
#[test]
fn a_server_is_known_by_the_lists_taken_from_it_then_by_the_agreement() {
    let none = Serials::new();
    let listed = Serials::from([("a".to_string(), 7)]);
    let of = |server: &str| agree_workspace(Consents::default(), server, &[5]);
    assert!(!another_server_before(&none, &Consents::default(), "a"));
    assert!(!another_server_before(&none, &of("a"), "a"));
    assert!(another_server_before(&none, &of("a"), "b"));
    assert!(!another_server_before(&listed, &Consents::default(), "a"));
    assert!(another_server_before(&listed, &Consents::default(), "b"));
    assert!(another_server_before(&listed, &of("b"), "b"));
}
