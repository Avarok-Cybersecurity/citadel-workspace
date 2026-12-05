//! A native server's mailbox rows, in its account backend under a namespace of their own
//! (`MailboxKv`): in memory, on the filesystem or in SQLite, as the server chose its backend.
//!
//! One key per row: `d/<cid>/<device>` a device, `l/<cid>/<device>` the last cursor its mailbox
//! handed out, `i/<cid>/<device>/<cursor>` an item; `<device>` is the device id in hex. A backend writes one key at a time, so an
//! operation's rows land in order and a crash can stop between two. Each such stop reads back
//! sound. An item written before its `l/` is restored, and restoring an item raises the box's
//! last cursor (`MailboxCore::restore`), so no cursor is handed out twice. A removal that
//! stopped part way leaves acked items, which are taken again (a receiver drops an envelope id
//! it has seen) until the next ack covers them.

use super::rows::{DeviceRow, ItemRow, MailboxRows, RowChange, Rows};
use citadel_multipath::path::DeviceKey;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};
use std::collections::BTreeMap;
use std::sync::Arc;

/// The keys and values of one namespace in a server's backend.
#[async_trait::async_trait]
pub trait MailboxKv: Send + Sync {
    async fn all(&self) -> Result<Vec<(String, Vec<u8>)>, String>;
    async fn put(&self, key: String, value: Vec<u8>) -> Result<(), String>;
    async fn remove(&self, key: String) -> Result<(), String>;
}

pub struct KvRows(pub Arc<dyn MailboxKv>);

fn dev_key(prefix: &str, dev: DeviceId) -> String {
    format!("{prefix}/{}/{}", dev.cid.0, hex::encode(dev.device))
}

fn item_key(dev: DeviceId, at: Cursor) -> String {
    format!("{}/{}", dev_key("i", dev), at.0)
}

fn unreadable(key: &str) -> String {
    format!("the saved mailbox row {key} is unreadable")
}

/// A device row: the user id's length (u32, big-endian), the user id, then the key.
fn device_value(user_id: &str, key: &[u8]) -> Vec<u8> {
    let len = u32::try_from(user_id.len()).expect("a user id is far below 4 GiB");
    [&len.to_be_bytes()[..], user_id.as_bytes(), key].concat()
}

fn read_device(key: &str, v: &[u8]) -> Result<(String, Vec<u8>), String> {
    let len = v.get(..4).ok_or_else(|| unreadable(key))?;
    let len = u32::from_be_bytes(len.try_into().expect("four bytes")) as usize;
    let user = v.get(4..4 + len).ok_or_else(|| unreadable(key))?;
    let user = String::from_utf8(user.to_vec()).map_err(|_| unreadable(key))?;
    Ok((user, v[4 + len..].to_vec()))
}

fn u64_value(n: u64) -> Vec<u8> {
    n.to_be_bytes().to_vec()
}

fn read_u64(key: &str, v: &[u8]) -> Result<u64, String> {
    let bytes: [u8; 8] = v
        .get(..8)
        .and_then(|b| b.try_into().ok())
        .ok_or_else(|| unreadable(key))?;
    Ok(u64::from_be_bytes(bytes))
}

/// An item row: its envelope id (16 bytes), its expiry (u64, big-endian), then the held item.
fn item_value(row: &ItemRow) -> Vec<u8> {
    [&row.id[..], &row.expires_at.0.to_be_bytes(), &row.held].concat()
}

fn read_item(key: &str, dev: DeviceId, at: Cursor, v: &[u8]) -> Result<ItemRow, String> {
    let id: [u8; 16] = v
        .get(..16)
        .and_then(|b| b.try_into().ok())
        .ok_or_else(|| unreadable(key))?;
    let expires_at = read_u64(key, v.get(16..).ok_or_else(|| unreadable(key))?)?;
    Ok(ItemRow {
        dev,
        at,
        id,
        held: v[24..].to_vec(),
        expires_at: Instant(expires_at),
    })
}

/// `key` split into its kind and numbers, or why it is not a mailbox key.
fn parse(key: &str) -> Result<(&str, DeviceId, Option<Cursor>), String> {
    let bad = || format!("{key} is not a mailbox key");
    let mut parts = key.split('/');
    let kind = parts.next().ok_or_else(bad)?;
    let number = |part: Option<&str>| -> Result<u64, String> {
        part.and_then(|n| n.parse().ok()).ok_or_else(bad)
    };
    let cid = Cid(number(parts.next())?);
    let device = parts
        .next()
        .and_then(|d| hex::decode(d).ok())
        .and_then(|d| <[u8; 16]>::try_from(d).ok())
        .ok_or_else(bad)?;
    let at = if kind == "i" {
        Some(Cursor(number(parts.next())?))
    } else {
        None
    };
    Ok((kind, DeviceId { cid, device }, at))
}

#[async_trait::async_trait]
impl MailboxRows for KvRows {
    async fn load(&self) -> Result<Rows, String> {
        let mut devices: BTreeMap<DeviceId, (String, Vec<u8>, Cursor)> = BTreeMap::new();
        let mut lasts: BTreeMap<DeviceId, Cursor> = BTreeMap::new();
        let mut items = Vec::new();
        for (key, value) in self.0.all().await? {
            match parse(&key)? {
                ("d", dev, None) => {
                    let (user, device_key) = read_device(&key, &value)?;
                    devices.insert(dev, (user, device_key, Cursor(0)));
                }
                ("l", dev, None) => {
                    lasts.insert(dev, Cursor(read_u64(&key, &value)?));
                }
                ("i", dev, Some(at)) => items.push(read_item(&key, dev, at, &value)?),
                _ => return Err(format!("{key} is not a mailbox key")),
            }
        }
        for (dev, last) in lasts {
            if let Some(entry) = devices.get_mut(&dev) {
                entry.2 = last;
            }
        }
        let devices = devices
            .into_iter()
            .map(|(dev, (user_id, key, last))| DeviceRow {
                dev,
                user_id,
                key: DeviceKey(key),
                last,
            })
            .collect();
        Ok(Rows { devices, items })
    }

    async fn apply(&self, changes: Vec<RowChange>) -> Result<(), String> {
        for change in changes {
            match change {
                RowChange::Device(row) => {
                    let value = device_value(&row.user_id, &row.key.0);
                    self.0.put(dev_key("d", row.dev), value).await?;
                    self.0
                        .put(dev_key("l", row.dev), u64_value(row.last.0))
                        .await?;
                }
                RowChange::Item(row) => {
                    self.0
                        .put(item_key(row.dev, row.at), item_value(&row))
                        .await?;
                }
                RowChange::Last { dev, at } => {
                    self.0.put(dev_key("l", dev), u64_value(at.0)).await?
                }
                RowChange::Remove { dev, at } => self.0.remove(item_key(dev, at)).await?,
                RowChange::Forget(dev) => {
                    self.0.remove(dev_key("d", dev)).await?;
                    self.0.remove(dev_key("l", dev)).await?;
                }
            }
        }
        Ok(())
    }
}
