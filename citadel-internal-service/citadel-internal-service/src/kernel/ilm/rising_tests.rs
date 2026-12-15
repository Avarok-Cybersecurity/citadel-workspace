//! The raising of stored counters (rising.rs), and the exclusion an import of the account's whole
//! record takes against it (handover/ports.rs), over a store whose writes can be held in flight.

use super::*;
use crate::kernel::ilm::MailboxCopy;
use citadel_internal_service_connector::messenger::PeerAddress;
use citadel_internal_service_types::{
    LocalDBGetKVFailure, LocalDBGetKVSuccess, LocalDBSetKVSuccess, MessageNotification,
    KEY_NOT_FOUND,
};
use citadel_user::device_cert::DeviceId;
use futures::future::BoxFuture;
use std::time::Duration;
use tokio::sync::watch;

/// Distinct from every other test's account: the lock is per account, process-wide.
const ACCOUNT: u64 = 0xA11CE;
const PEER: PeerAddress = PeerAddress::first_device(7);

type Values = Arc<Mutex<HashMap<String, Vec<u8>>>>;

/// A store whose writes wait while `held` is true: a write under way.
struct Store {
    values: Values,
    held: watch::Sender<bool>,
}

fn next_ids(peers: &[(PeerAddress, u64)]) -> Vec<u8> {
    let map: HashMap<PeerAddress, u64> = peers.iter().copied().collect();
    bincode2::serialize(&map).expect("encode")
}

fn read(values: &Values) -> HashMap<PeerAddress, u64> {
    let bytes = values.lock().get(&key()).cloned().expect("stored");
    bincode2::deserialize(&bytes).expect("decode")
}

fn key() -> String {
    stored_key("next_unique_id", ACCOUNT)
}

fn write(peers: &[(PeerAddress, u64)]) -> InternalServiceRequest {
    InternalServiceRequest::LocalDBSetKV {
        request_id: Uuid::new_v4(),
        cid: ACCOUNT,
        peer_cid: None,
        key: key(),
        value: next_ids(peers),
    }
}

impl HostIo for Store {
    fn local_db(
        &self,
        request: InternalServiceRequest,
    ) -> BoxFuture<'static, InternalServiceResponse> {
        let (values, mut held) = (self.values.clone(), self.held.subscribe());
        Box::pin(async move {
            match request {
                InternalServiceRequest::LocalDBGetKV {
                    request_id,
                    cid,
                    peer_cid,
                    key,
                } => match values.lock().get(&key).cloned() {
                    Some(value) => {
                        InternalServiceResponse::LocalDBGetKVSuccess(LocalDBGetKVSuccess {
                            cid,
                            peer_cid,
                            key,
                            value,
                            request_id: Some(request_id),
                        })
                    }
                    None => InternalServiceResponse::LocalDBGetKVFailure(LocalDBGetKVFailure {
                        cid,
                        peer_cid,
                        message: KEY_NOT_FOUND.to_string(),
                        request_id: Some(request_id),
                    }),
                },
                InternalServiceRequest::LocalDBSetKV {
                    request_id,
                    cid,
                    peer_cid,
                    key,
                    value,
                } => {
                    held.wait_for(|held| !held)
                        .await
                        .expect("the store is open");
                    values.lock().insert(key.clone(), value);
                    InternalServiceResponse::LocalDBSetKVSuccess(LocalDBSetKVSuccess {
                        cid,
                        peer_cid,
                        key,
                        request_id: Some(request_id),
                    })
                }
                other => panic!("not a counter request: {other:?}"),
            }
        })
    }
    fn send_frame(&self, _: InternalServiceRequest) -> BoxFuture<'static, Result<(), String>> {
        unreachable!()
    }
    fn set_aside(&self, _: u64, _: intersession_layer_messaging::QueueKind, _: Option<u64>) {
        unreachable!()
    }
    fn connected_peers(&self, _: u64) -> Vec<(u64, DeviceId)> {
        unreachable!()
    }
    fn deliver(&self, _: u64, _: MessageNotification) -> BoxFuture<'static, bool> {
        unreachable!()
    }
    fn acknowledged(
        &self,
        _: u64,
        _: u64,
        _: Vec<String>,
    ) -> BoxFuture<'static, Result<(), String>> {
        unreachable!()
    }
    fn admitted_devices(
        &self,
        _: u64,
        _: u64,
    ) -> BoxFuture<'static, Result<Vec<DeviceId>, String>> {
        unreachable!()
    }
    fn revoked_devices(&self, _: u64, _: u64) -> Vec<DeviceId> {
        unreachable!()
    }
    fn own_device(&self, _: u64) -> DeviceId {
        unreachable!()
    }
    fn mailbox_deposit(
        &self,
        _: u64,
        _: u64,
        _: Vec<u8>,
        _: Option<u64>,
    ) -> BoxFuture<'static, Result<(), String>> {
        unreachable!()
    }
    fn held_by_server(&self, _: u64, _: u64, _: Vec<String>) {
        unreachable!()
    }
    fn is_peer(&self, _: u64, _: u64) -> BoxFuture<'static, Result<bool, String>> {
        unreachable!()
    }
    fn mailbox_take(&self, _: u64) -> BoxFuture<'static, Result<Vec<MailboxCopy>, String>> {
        unreachable!()
    }
    fn mailbox_commit(
        &self,
        _: u64,
        _: Vec<(u64, DeviceId, u64)>,
    ) -> BoxFuture<'static, Result<(), String>> {
        unreachable!()
    }
    fn deliver_own_copy(&self, _: u64, _: MessageNotification) -> BoxFuture<'static, bool> {
        unreachable!()
    }
}

fn store(peers: &[(PeerAddress, u64)]) -> (Arc<Store>, Values) {
    let values: Values = Arc::default();
    values.lock().insert(key(), next_ids(peers));
    let (held, _) = watch::channel(false);
    (
        Arc::new(Store {
            values: values.clone(),
            held,
        }),
        values,
    )
}

/// The installed agent's ILM stops with next id 5 and its save is still under way when the
/// browser's record, next id 9, is imported. The save lands first and the import after it: what
/// the next start reads is 9, so 5 to 8, which the browser used, are never given out again.
#[tokio::test]
async fn an_import_waits_for_a_counter_write_under_way() {
    let (io, values) = store(&[(PEER, 5)]);
    io.held.send_replace(true);
    let save = tokio::spawn(answer(io.clone(), ACCOUNT, write(&[(PEER, 5)])));
    tokio::time::sleep(Duration::from_millis(100)).await;

    let imported = values.clone();
    let import = tokio::spawn(exclusive(ACCOUNT, async move {
        imported.lock().insert(key(), next_ids(&[(PEER, 9)]));
    }));
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        !import.is_finished(),
        "the import ran while a save was under way"
    );

    io.held.send_replace(false);
    save.await.expect("joined").expect("saved");
    import.await.expect("imported");
    assert_eq!(read(&values)[&PEER], 9);
}

/// Per peer the larger stays, and a peer the write leaves out is kept.
#[tokio::test]
async fn a_write_raises_and_keeps_every_peer() {
    let other = PeerAddress::first_device(8);
    let third = PeerAddress::first_device(9);
    let (io, values) = store(&[(PEER, 9), (other, 3)]);
    answer(io, ACCOUNT, write(&[(PEER, 5), (third, 1)]))
        .await
        .expect("saved");
    let stored = read(&values);
    assert_eq!((stored[&PEER], stored[&other], stored[&third]), (9, 3, 1));
}
