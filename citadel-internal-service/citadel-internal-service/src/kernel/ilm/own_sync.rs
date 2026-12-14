//! Takes the frames deposited in this device's mailbox and feeds them to its ILM: the account's
//! other devices' (own_mailbox.rs), and its peers', which the server held while no live link
//! reached this device (peer_mailbox.rs). Ends with the ILM.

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
        // A peer list that could not be read decides nothing: the round is left uncommitted and
        // its items are taken again. Frames already passed on arrive twice, which ILM ignores.
        let mut unsure = false;
        for item in &items {
            let Some(own) = decode(&item.body) else {
                continue;
            };
            if own.to != local.device {
                continue;
            }
            let peer_cid = if item.from_cid == cid {
                own.about.unwrap_or(cid)
            } else {
                match io.is_peer(cid, item.from_cid).await {
                    Ok(true) => {
                        // Its device answers over the server too, until a link reaches it.
                        if !rosters.listed(&PeerAddress::new(item.from_cid, item.from_device)) {
                            rosters.changed(item.from_cid);
                        }
                        item.from_cid
                    }
                    Ok(false) => {
                        warn!(target: "citadel", "[ILM-OWN] {cid}: a frame from {}, not a peer, in the mailbox; dropped", item.from_cid);
                        continue;
                    }
                    Err(e) => {
                        debug!(target: "citadel", "[ILM-OWN] {cid}: {e}; {}'s deposit is taken again", item.from_cid);
                        unsure = true;
                        continue;
                    }
                }
            };
            let notification = MessageNotification {
                message: own.frame,
                cid,
                peer_cid,
                request_id: None,
            };
            match wire::decode_notification(&notification.message) {
                Ok(decoded) => {
                    let over = ArrivedOver {
                        sender_device: item.from_device,
                        local,
                    };
                    let frame = wire::into_inbound_frame(decoded, notification, over);
                    // The depositor is who the server says it is: a frame naming another sender is not taken.
                    if frame.payload.source_id().cid != item.from_cid {
                        warn!(target: "citadel", "[ILM-OWN] {cid}: a frame deposited by {} names another sender; dropped", item.from_cid);
                        continue;
                    }
                    if inbound.send(frame).is_err() {
                        return;
                    }
                }
                Err(_) => {
                    warn!(target: "citadel", "[ILM-OWN] {cid}: an unreadable frame from {}; dropped", item.from_cid)
                }
            }
        }
        let through = commit_through(&items);
        if unsure || through.is_empty() {
            continue;
        }
        if let Err(e) = io.mailbox_commit(cid, through).await {
            warn!(target: "citadel", "[ILM-OWN] {cid}: the mailbox was not committed: {e}; taken again");
        }
    }
}
