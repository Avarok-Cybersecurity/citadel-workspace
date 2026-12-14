//! The double's side of the agent's I/O (`HostIo`): the store, the wire to the other account,
//! deliveries and the mailbox, as tests.rs's `FakeAgent` holds them.

use super::*;

impl HostIo for FakeAgent {
    fn local_db(
        &self,
        request: InternalServiceRequest,
    ) -> BoxFuture<'static, InternalServiceResponse> {
        if self.store_hangs.load(Ordering::SeqCst) {
            return Box::pin(std::future::pending());
        }
        let answer = self.answer(request);
        Box::pin(async move { answer })
    }

    fn send_frame(
        &self,
        request: InternalServiceRequest,
    ) -> BoxFuture<'static, Result<(), String>> {
        let InternalServiceRequest::Message {
            message,
            cid,
            peer_cid,
            ..
        } = request
        else {
            panic!("an ILM frame is always a Message")
        };
        assert_eq!(cid, self.cid, "a frame left under the wrong account");
        assert_eq!(peer_cid, Some(self.peer), "a frame left for the wrong peer");
        // What the peer's agent read stream produces from these bytes.
        let arrived = MessageNotification {
            message,
            cid: self.peer,
            peer_cid: self.cid,
            request_id: None,
        };
        let peer = self.peer_registry.lock().upgrade();
        Box::pin(async move {
            if let Some(registry) = peer {
                // A frame for an unhosted account is the raw path's; none here.
                assert!(
                    registry.feed(arrived).is_ok(),
                    "the peer did not take an ILM frame"
                );
            }
            Ok(())
        })
    }

    fn connected_peers(&self, _cid: u64) -> Vec<(u64, DeviceId)> {
        if !self.linked.load(Ordering::SeqCst) {
            return Vec::new();
        }
        vec![(self.peer, *self.peer_device.lock())]
    }

    fn deliver(&self, cid: u64, notification: MessageNotification) -> BoxFuture<'static, bool> {
        assert_eq!(cid, self.cid);
        if let Some(store) = self.conversations.lock().clone() {
            return Box::pin(async move { store.0.delivered(&store.1, notification).await });
        }
        let taken =
            self.accepts.load(Ordering::SeqCst) && self.delivered.send(notification).is_ok();
        Box::pin(async move { taken })
    }

    fn acknowledged(
        &self,
        cid: u64,
        peer_cid: u64,
        message_ids: Vec<String>,
    ) -> BoxFuture<'static, Result<(), String>> {
        assert_eq!(cid, self.cid);
        let taken = self.acked.send((peer_cid, message_ids)).is_ok();
        Box::pin(async move { taken.then_some(()).ok_or_else(|| "nobody listening".into()) })
    }

    /// What the account's server lists (tests_mailbox.rs `listing`).
    fn admitted_devices(
        &self,
        cid: u64,
        of: u64,
    ) -> BoxFuture<'static, Result<Vec<DeviceId>, String>> {
        let listed = self.mailbox.listing(cid, of, self.device);
        Box::pin(async move { listed.ok_or_else(|| "no listing".to_string()) })
    }

    fn own_device(&self, _: u64) -> DeviceId {
        self.device
    }

    fn mailbox_deposit(
        &self,
        cid: u64,
        to: u64,
        body: Vec<u8>,
        ttl_ms: Option<u64>,
    ) -> BoxFuture<'static, Result<(), String>> {
        if to == self.peer {
            if let Some(theirs) = self.peer_mailbox.lock().upgrade() {
                theirs.deposit_from(cid, self.device, body.clone());
            }
        }
        self.mailbox.deposit_for(cid, to, self.device, body, ttl_ms);
        Box::pin(async { Ok(()) })
    }

    fn held_by_server(&self, cid: u64, peer_cid: u64, message_ids: Vec<String>) {
        assert_eq!(cid, self.cid);
        self.held.lock().push((peer_cid, message_ids));
    }

    fn is_peer(&self, _: u64, peer: u64) -> BoxFuture<'static, Result<bool, String>> {
        let answer = if self.peer_list_fails.swap(false, Ordering::SeqCst) {
            Err("the peer list was not read".to_string())
        } else {
            Ok(peer == self.peer)
        };
        Box::pin(async move { answer })
    }

    fn mailbox_take(&self, _: u64) -> BoxFuture<'static, Result<Vec<MailboxCopy>, String>> {
        let taken = self.mailbox.take(self.device);
        Box::pin(async move { Ok(taken) })
    }

    fn mailbox_commit(
        &self,
        _: u64,
        through: Vec<(u64, DeviceId, u64)>,
    ) -> BoxFuture<'static, Result<(), String>> {
        self.mailbox.commit(self.device, &through);
        Box::pin(async { Ok(()) })
    }

    fn deliver_own_copy(
        &self,
        cid: u64,
        notification: MessageNotification,
    ) -> BoxFuture<'static, bool> {
        assert_eq!(cid, self.cid);
        let taken = self.own_copies.send(notification).is_ok();
        Box::pin(async move { taken })
    }

    fn revoked_devices(&self, _: u64, _: u64) -> Vec<DeviceId> {
        Vec::new()
    }

    fn set_aside(&self, cid: u64, queue: QueueKind, peer_cid: Option<u64>) {
        assert_eq!(cid, self.cid);
        self.set_aside.lock().push((queue, peer_cid));
    }
}
