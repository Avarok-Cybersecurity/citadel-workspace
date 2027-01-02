//! The account's choice about records and its agreements, as a window asks for them.

use super::test_support::{act, cx, get, on, refusal, set, view, SERVER};
use super::Context;
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::vpn::other_end::OWN_SERVER;
use crate::kernel::vpn::tunnel::ask::TunnelStatus;
use crate::kernel::vpn::workspace_servers::WorkspaceServers;
use citadel_internal_service_types::vpn::{
    VpnAction, VpnFailureReason, VpnRecords, VpnRecordsAgreed, VpnRecordsChoice, VpnServerChoice,
    VpnSettings, VpnState, VpnSupport,
};
use citadel_sdk::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_sdk::vpn::citadel_vpn::{Audience, RecordsOffer, ServerOffer, Serves, VPN_MTU};

fn office(on: bool, days: u16) -> WorkspaceServers {
    let own = ServerOffer {
        label: "the office".into(),
        region: None,
        serves: Serves::Internet,
        v4_pool: None,
        v6_prefix: None,
        resolvers: Vec::new(),
        mtu: VPN_MTU,
        records: RecordsOffer { on, days },
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Workspace,
    };
    WorkspaceServers {
        own: Some(own),
        list: None,
    }
}

fn with<'a>(store: &'a MemoryKv, office: &'a WorkspaceServers) -> Context<'a> {
    Context {
        workspace_servers: &[OWN_SERVER],
        advertised: office,
        server: Some(SERVER),
        ..cx(store, VpnSupport::Ready)
    }
}

fn in_use<'a>(store: &'a MemoryKv, office: &'a WorkspaceServers) -> Context<'a> {
    Context {
        tunnel: Some(TunnelStatus {
            state: VpnState::Connected,
            server: Some(OWN_SERVER),
            resolvers: Vec::new(),
            live: None,
            blocking: Some(false),
            kept: None,
        }),
        ..with(store, office)
    }
}

const fn of(days: u16) -> VpnRecordsAgreed {
    VpnRecordsAgreed {
        cid: OWN_SERVER,
        days,
    }
}

fn choose(choice: VpnRecordsChoice, agree_to: Option<VpnRecordsAgreed>) -> VpnAction {
    VpnAction::ChooseRecords { choice, agree_to }
}

/// Control: leave `records_agreed` out of `reachable`, and the VPN is saved on with a server no
/// tunnel would use.
#[tokio::test]
async fn a_server_that_records_is_turned_on_once_its_days_are_agreed_to() {
    let (store, records) = (MemoryKv::default(), office(true, 30));
    view(with(&store, &records), act(VpnAction::AgreeWorkspace)).await;
    let named = VpnSettings {
        server: VpnServerChoice::WorkspaceServer { cid: OWN_SERVER },
        ..on()
    };
    let due = VpnFailureReason::RecordsNotAgreed {
        cid: OWN_SERVER,
        days: 30,
    };
    for settings in [named.clone(), on()] {
        assert_eq!(refusal(with(&store, &records), set(settings)).await, due);
    }
    let other = act(VpnAction::AgreeRecords(of(7)));
    let changed = refusal(with(&store, &records), other).await;
    assert_eq!(changed, VpnFailureReason::OfferChanged, "not what it says");
    let agreed = view(with(&store, &records), act(VpnAction::AgreeRecords(of(30)))).await;
    assert_eq!(agreed.offered[0].records_due, None);
    for settings in [named, on()] {
        assert!(
            view(with(&store, &records), set(settings))
                .await
                .settings
                .enabled
        );
    }
}

/// Control: save the choice before the server in use is asked for.
#[tokio::test]
async fn a_choice_the_server_in_use_would_record_by_is_saved_only_with_the_agreement() {
    let (store, quiet) = (MemoryKv::default(), office(false, 30));
    let on = |agree_to| act(choose(VpnRecordsChoice::On, agree_to));
    let refused = refusal(in_use(&store, &quiet), on(None)).await;
    let due = VpnFailureReason::RecordsNotAgreed {
        cid: OWN_SERVER,
        days: 30,
    };
    assert_eq!(refused, due);
    let before = view(in_use(&store, &quiet), get()).await;
    assert_eq!(before.records.choice, VpnRecordsChoice::ServerSetting);

    let chosen = view(in_use(&store, &quiet), on(Some(of(30)))).await;
    assert_eq!(chosen.records.choice, VpnRecordsChoice::On);
    let row = &chosen.offered[0];
    assert_eq!(row.records, VpnRecords::Connections { days: 30 });
    assert!(!row.states.on, "its own setting is shown as it is");

    let off = act(choose(VpnRecordsChoice::Off, None));
    let off = view(in_use(&store, &quiet), off).await;
    assert_eq!(off.offered[0].records, VpnRecords::Counts);
    let again = refusal(in_use(&store, &quiet), on(None)).await;
    assert_eq!(again, due, "off took the agreement back");
}

/// Control: save the choice with the settings.
#[tokio::test]
async fn saving_the_other_settings_changes_neither_the_choice_nor_an_agreement() {
    let (store, records) = (MemoryKv::default(), office(true, 30));
    view(with(&store, &records), act(VpnAction::AgreeWorkspace)).await;
    let off = act(choose(VpnRecordsChoice::Off, None));
    view(with(&store, &records), off).await;
    let saved = view(with(&store, &records), set(on())).await;
    assert_eq!(saved.records.choice, VpnRecordsChoice::Off);
}
