//! An account's agreements to records, held to what its servers state now: a server that keeps
//! fewer days, or nothing, needs the account again for more (docs/plans/vpn/19 §19.4).

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::RecordsOffer;

use super::consents::{self, Consents};
use super::store::StoreError;
use super::usable::offer_in;
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::CitadelWorkspaceService;

/// Called once account `cid` heard what a server states.
pub(crate) async fn follow<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    // Nobody is there to agree again: the start-up file's most days stay what they are.
    let file = this.vpn_startup.as_deref();
    if file.is_some_and(|file| file.startup.client.is_some()) {
        return;
    }
    let stated: Vec<(u64, RecordsOffer)> = {
        let sessions = this.server_connection_map.read();
        let Some(conn) = sessions.get(&cid) else {
            return;
        };
        let heard = conn.hellos.peers_heard();
        let peers = heard.filter_map(|(peer, heard)| Some((peer, offer_in(heard.hello?)?.records)));
        conn.vpn_servers.stated().chain(peers).collect()
    };
    let account = HostKv::account(this.host_io(), cid);
    let _alone = this.vpn_block.consenting.lock().await;
    let saved: Result<(), StoreError> = async {
        let consents = consents::load(&account).await?;
        let records = consents.records.clone().follow(stated);
        if records == consents.records {
            return Ok(());
        }
        consents::save(
            &account,
            &Consents {
                records,
                ..consents
            },
        )
        .await?;
        this.vpn_block.people.read(cid, &account).await;
        Ok(())
    }
    .await;
    if let Err(why) = saved {
        log::error!(target: "citadel", "[VPN] {cid}'s agreements to records do not follow what its servers state now: {why:?}");
    }
}
