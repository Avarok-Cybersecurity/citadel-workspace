//! Takes the frames the account's other devices deposited for this one and feeds them to its
//! ILM (own_mailbox.rs). Ends with the ILM.

use super::own_mailbox::{commit_through, decode};
use super::roster_io::Rosters;
use super::HostIo;
use citadel_internal_service_connector::messenger::wire::{self, ArrivedOver};
use citadel_internal_service_connector::messenger::{PeerAddress, WrappedMessage};
use citadel_internal_service_types::MessageNotification;
use citadel_sdk::logging::{debug, warn};
use intersession_layer_messaging::InboundFrame;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::UnboundedSender;

pub(super) async fn run(
    local: PeerAddress,
    every: Duration,
    io: Arc<dyn HostIo>,
    rosters: Arc<Rosters>,
    inbound: UnboundedSender<InboundFrame<WrappedMessage>>,
) {
    let cid = local.cid;
    let mut every = citadel_io::time::interval(every);
    loop {
        let _ = every.tick().await;
        if inbound.is_closed() {
            return;
        }
        // An account with no other device has nothing in its mailbox from one.
        if rosters.own_devices().is_empty() {
            continue;
        }
        let items = match io.mailbox_take(cid).await {
            Ok(items) => items,
            Err(e) => {
                debug!(target: "citadel", "[ILM-OWN] {cid}: the mailbox was not read: {e}");
                continue;
            }
        };
        // A device of the account this one does not list yet reached it: it has just enrolled.
        let listed = rosters.own_devices();
        if items.iter().any(|item| {
            item.from_cid == cid && !listed.contains(&PeerAddress::new(cid, item.from_device))
        }) {
            rosters.changed(cid);
        }
        for item in items.iter().filter(|item| item.from_cid == cid) {
            let Some(own) = decode(&item.body) else {
                continue;
            };
            if own.to != local.device {
                continue;
            }
            let notification = MessageNotification {
                message: own.frame,
                cid,
                peer_cid: own.about.unwrap_or(cid),
                request_id: None,
            };
            match wire::decode_notification(&notification.message) {
                Ok(decoded) => {
                    let over = ArrivedOver {
                        sender_device: item.from_device,
                        local,
                    };
                    if inbound
                        .send(wire::into_inbound_frame(decoded, notification, over))
                        .is_err()
                    {
                        return;
                    }
                }
                Err(_) => {
                    warn!(target: "citadel", "[ILM-OWN] {cid}: an unreadable frame from another device; dropped")
                }
            }
        }
        let through = commit_through(&items);
        if through.is_empty() {
            continue;
        }
        if let Err(e) = io.mailbox_commit(cid, through).await {
            warn!(target: "citadel", "[ILM-OWN] {cid}: the mailbox was not committed: {e}; taken again");
        }
    }
}
