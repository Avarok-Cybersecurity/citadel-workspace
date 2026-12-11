//! The live sessions of the server under test in server_path_tests.rs.

use citadel_multipath::server::Router;
use citadel_multipath::{Cid, DeviceId};
use futures::channel::mpsc::UnboundedSender;
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

/// Live sessions: the server-side sender of each connected device's channel.
#[derive(Clone, Default)]
pub(crate) struct Sessions(pub(crate) Rc<RefCell<BTreeMap<DeviceId, UnboundedSender<Vec<u8>>>>>);

impl Router for Sessions {
    fn online(&self, device: DeviceId) -> bool {
        self.0.borrow().contains_key(&device)
    }

    fn forward(&self, device: DeviceId, frame: Vec<u8>) -> bool {
        self.0
            .borrow()
            .get(&device)
            .is_some_and(|tx| tx.unbounded_send(frame).is_ok())
    }

    /// These links carry server frames only: the C2S demux, which takes listing notices off the
    /// stream before a path reads it, is not in them.
    fn watch(&self, _: DeviceId, _: Cid) {}

    fn watchers(&self, _: Cid) -> Vec<DeviceId> {
        Vec::new()
    }
}
