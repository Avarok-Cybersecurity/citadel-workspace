use super::super::startup::ClientRole;
use super::super::tunnel::core::TurnedOnBy;
use super::*;
use citadel_internal_service_types::vpn::{VpnPath, VpnProfile, VpnRecordsChoice};
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, OnAgentGone, SendThrough};

/// Control: swap the two and a person's tunnel comes back by itself, and an unwatched machine's
/// never does.
#[test]
fn only_a_start_up_client_is_turned_on_by_its_file() {
    let client = ClientRole {
        exit: "exit".into(),
        choices: ClientChoices {
            send_through: SendThrough::All,
            local_network: true,
            on_agent_gone: OnAgentGone::Hold,
            accept_overlap: false,
        },
        include_citadel: false,
        records: VpnRecordsChoice::ServerSetting,
        records_days_agreed: 0,
        profile: VpnProfile::Balanced,
        path: VpnPath::Automatic,
        helper_socket: "/unused".into(),
    };
    assert_eq!(turned_on_by(Some(&client)), TurnedOnBy::StartUpFile);
    assert_eq!(turned_on_by(None), TurnedOnBy::Person);
}
