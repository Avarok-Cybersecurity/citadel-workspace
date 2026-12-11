//! The live sessions of the SDK-level server under test, by device.

use citadel_multipath::server::Router;
use citadel_multipath::{Cid, DeviceId};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;

#[derive(Clone, Default)]
pub struct Sessions(pub Arc<Mutex<HashMap<DeviceId, mpsc::UnboundedSender<Vec<u8>>>>>);

impl Router for Sessions {
    fn online(&self, device: DeviceId) -> bool {
        self.0.lock().unwrap().contains_key(&device)
    }

    fn forward(&self, device: DeviceId, frame: Vec<u8>) -> bool {
        let live = self.0.lock().unwrap();
        live.get(&device).is_some_and(|tx| tx.send(frame).is_ok())
    }

    /// Each session here is a bare server path, with no C2S demux to take listing notices off
    /// its stream: the workspace server kernel's tests cover who is told.
    fn watch(&self, _: DeviceId, _: Cid) {}

    fn watchers(&self, _: Cid) -> Vec<DeviceId> {
        Vec::new()
    }
}
