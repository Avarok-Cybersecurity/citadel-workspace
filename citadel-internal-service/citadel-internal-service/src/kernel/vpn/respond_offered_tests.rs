//! The rows a view offers come from the workspace's list as the agent accepted it.

use super::*;
use crate::kernel::vpn::workspace_servers::WorkspaceServers;

#[tokio::test]
async fn the_accepted_list_is_what_the_view_offers() {
    use citadel_sdk::vpn::citadel_vpn::{AdvertisedEntry, AdvertisedList, RecordsOffer};
    let entry = AdvertisedEntry {
        cid: 5,
        label: "Frankfurt".into(),
        region: None,
        roles: 4,
        identity_fingerprint: [5; 32],
        offer_digest: [0; 32],
        records: RecordsOffer {
            on: false,
            days: 30,
        },
    };
    let (workspace, serial, issued_ms, expires_ms) = ([1; 32], 1, 0, 1);
    let list = AdvertisedList {
        workspace,
        serial,
        issued_ms,
        expires_ms,
        entries: vec![entry],
    };
    let store = MemoryKv::default();
    assert!(view(cx(&store, VpnSupport::Ready), get())
        .await
        .offered
        .is_empty());
    let with_list = Context {
        advertised: &WorkspaceServers {
            own: None,
            list: Some(list),
        },
        ..cx(&store, VpnSupport::Ready)
    };
    let offered = view(with_list, get()).await.offered;
    assert_eq!(offered.iter().map(|o| o.cid).collect::<Vec<_>>(), vec![5]);
}
