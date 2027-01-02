//! What the tray's tests share: a view, and rows of its servers.

use citadel_internal_service_types::vpn::{
    VpnOfferedServer, VpnRecords, VpnServerSource, VpnState, VpnStatus,
};
use citadel_internal_service_types::{VpnSettings, VpnSupport, VpnView};

pub(super) fn view(offered: Vec<VpnOfferedServer>) -> VpnView {
    VpnView {
        records: citadel_internal_service_types::vpn::VpnMyRecords {
            choice: citadel_internal_service_types::vpn::VpnRecordsChoice::ServerSetting,
            kept: None,
            waiting: false,
        },
        cid: 3,
        request_id: None,
        settings: VpnSettings::unchosen(),
        status: VpnStatus {
            state: VpnState::Off,
            server: None,
            resolvers: Vec::new(),
            live: None,
            blocking: Some(false),
        },
        support: VpnSupport::Ready,
        offered,
        workspace_agreed: false,
        families: None,
        turn_off_command: None,
        may_come_back: false,
        own_traffic: None,
    }
}

pub(super) fn workspace(cid: u64) -> VpnOfferedServer {
    VpnOfferedServer {
        cid,
        label: format!("Server {cid}"),
        region: None,
        source: VpnServerSource::Workspace,
        records: VpnRecords::Counts,
        states: citadel_internal_service_types::vpn::VpnRecordsStated {
            on: false,
            days: 30,
        },
        records_due: None,
        identity: None,
        online: true,
        agreed: false,
        new_since_agreed: false,
    }
}

pub(super) fn person(cid: u64, agreed: bool) -> VpnOfferedServer {
    VpnOfferedServer {
        source: VpnServerSource::Person,
        identity: Some("proved".into()),
        agreed,
        ..workspace(cid)
    }
}
