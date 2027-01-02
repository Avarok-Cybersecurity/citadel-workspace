//! Holds a member's app sessions to what their server allows now (kernel/apps/session/recheck.rs),
//! off the path that brought the news.

use crate::kernel::apps::net::grant_reader::{GrantReader, InstallsWatch};
use crate::kernel::apps::session::recheck;
use crate::kernel::membership::tell_windows;
use crate::kernel::server_link::ServerLinks;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::prelude::Ratchet;
use std::sync::Arc;

impl<T: IOInterface + Sync, R: Ratchet> InstallsWatch for CitadelWorkspaceService<T, R> {
    fn installs_changed(&self, cid: u64) {
        let Some(net) = self.apps.net.clone() else {
            return;
        };
        if !self.apps.sessions.rechecks.changed(cid) {
            return;
        }
        let this = self.clone();
        drop(crate::rt::spawn(async move {
            let link = ServerLinks::new(this.server_connection_map.clone());
            let (net, link) = (&net, &link);
            let ask =
                |install_id: String| async move { net.grants.ask(cid, &install_id, link).await };
            let tell =
                |state| tell_windows(&this, cid, InternalServiceResponse::AppSessionState(state));
            recheck::run(&this.apps.sessions, cid, ask, tell).await;
        }));
    }
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    pub(crate) fn grant_reader(&self) -> Option<GrantReader> {
        let net = self.apps.net.as_ref()?;
        Some(GrantReader::new(net.grants.clone(), Arc::new(self.clone())))
    }
}
