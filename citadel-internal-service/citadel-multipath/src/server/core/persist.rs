//! What a persistent store needs beyond the rules: the cursor a box last
//! handed out, and a box rebuilt from what was saved.

use super::MailboxCore;
use crate::ids::{Cursor, DeviceId, Instant};
use crate::path::{DeviceKey, Held};
use alloc::vec::Vec;

impl MailboxCore {
    /// The last cursor handed out to `dev`, for a store that persists it.
    pub fn last(&self, dev: DeviceId) -> Option<Cursor> {
        self.boxes.get(&dev).map(|b| Cursor(b.last))
    }

    /// Rebuilds a device's box as a persistent store saved it: its key and
    /// last cursor, then each item it still holds. A restore is not a
    /// deposit: the items were admitted when they were deposited, so no quota
    /// is checked, and a store whose quota was since lowered holds them until
    /// they are acked or expire.
    pub fn restore(
        &mut self,
        dev: DeviceId,
        key: DeviceKey,
        last: Cursor,
        items: Vec<(Cursor, Held, Instant)>,
    ) {
        self.publish(dev, key);
        let b = self.boxes.get_mut(&dev).expect("published above");
        b.last = b.last.max(last.0);
        for (cursor, held, expires_at) in items {
            self.insert(dev, cursor, held, expires_at);
        }
    }
}

impl MailboxCore {
    /// Drops `dev`'s box and every item in it: the device was revoked. A deposit to it is then
    /// refused as `UnknownDevice`. Returns the cursors removed, so a persistent store deletes
    /// exactly those rows, then the device's own. A revoked device id is never enrolled again,
    /// so a later box under it would be a new device's, and its cursors start afresh.
    pub fn revoke(&mut self, dev: DeviceId) -> Vec<Cursor> {
        let Some(b) = self.boxes.get(&dev) else {
            return Vec::new();
        };
        let gone: Vec<Cursor> = b.items.keys().copied().collect();
        for cursor in &gone {
            self.remove(dev, *cursor);
        }
        self.boxes.remove(&dev);
        gone
    }
}
