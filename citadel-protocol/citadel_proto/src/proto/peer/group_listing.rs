//! Which of an account's groups the server names to another account.

use crate::proto::peer::peer_layer::CitadelNodePeerLayer;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::{GroupType, MessageGroupKey};

impl<R: Ratchet> CitadelNodePeerLayer<R> {
    /// The groups `owner` owns, as `asker` may see them: its own and its contacts' all, anyone
    /// else's those that are Public or that it is in or waiting to enter.
    pub async fn groups_shown_to(
        &self,
        asker: u64,
        owner: u64,
        contacts: bool,
    ) -> Vec<MessageGroupKey> {
        let all = asker == owner || contacts;
        let this = self.inner.read().await;
        let groups = this.message_groups.iter().flat_map(|(creator, groups)| {
            groups.iter().map(|(mgid, group)| {
                (
                    MessageGroupKey {
                        cid: *creator,
                        mgid: *mgid,
                    },
                    group,
                )
            })
        });
        groups
            .filter(|(_, group)| group.owner == owner)
            .filter(|(_, group)| {
                all || group.options.group_type == GroupType::Public
                    || group.concurrent_peers.contains_key(&asker)
                    || group.pending_peers.contains_key(&asker)
            })
            .map(|(key, _)| key)
            .collect()
    }
}
