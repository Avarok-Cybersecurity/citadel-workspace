use super::super::consents::{acknowledge, agree_workspace};
use super::*;
use citadel_sdk::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_sdk::vpn::citadel_vpn::{Audience, Records, RecordsOffer, Serves, VPN_MTU};

const SRV: &str = "srv";

fn office() -> ServerOffer {
    ServerOffer {
        label: "the office".into(),
        region: Some("Bern".into()),
        serves: Serves::Internet,
        v4_pool: None,
        v6_prefix: None,
        resolvers: Vec::new(),
        mtu: VPN_MTU,
        records: RecordsOffer { on: true, days: 7 },
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Workspace,
    }
}

fn frankfurt() -> AdvertisedList {
    AdvertisedList {
        workspace: [1; 32],
        serial: 1,
        issued_ms: 0,
        expires_ms: 1,
        entries: vec![AdvertisedEntry {
            cid: 5,
            label: "Frankfurt".into(),
            region: None,
            roles: 4,
            identity_fingerprint: [5; 32],
            offer_digest: [0; 32],
            records: RecordsOffer { on: false, days: 7 },
        }],
    }
}

fn both() -> WorkspaceServers {
    WorkspaceServers {
        own: Some(office()),
        list: Some(frankfurt()),
    }
}

/// Control: leave the own server out of `rows`, and no window can choose it.
#[test]
fn the_workspaces_own_server_is_a_row_of_its_workspace_before_the_listed_ones() {
    let rows = both().rows(&Consents::default(), Some(SRV));
    let named: Vec<(u64, &str)> = rows.iter().map(|r| (r.cid, r.label.as_str())).collect();
    assert_eq!(named, [(OWN_SERVER, "the office"), (5, "Frankfurt")]);
    let own = &rows[0];
    assert_eq!(own.source, VpnServerSource::Workspace);
    assert_eq!(own.region.as_deref(), Some("Bern"));
    assert_eq!(own.records, records(Records::Connections { days: 7 }));
    assert_eq!((own.states.on, own.records_due), (true, Some(7)));
    assert_eq!(both().cids(), [OWN_SERVER, 5]);
    assert!(WorkspaceServers::default().cids().is_empty());
}

/// One that becomes an exit after the account agreed is new, like any the admin adds.
#[test]
fn a_workspaces_own_server_added_after_the_agreement_waits_for_it() {
    let agreed = agree_workspace(Consents::default(), SRV, &[5]);
    let new = |consents: &Consents| both().rows(consents, Some(SRV))[0].new_since_agreed;
    assert!(new(&agreed));
    assert!(!new(&acknowledge(agreed, SRV, OWN_SERVER).unwrap()));
    let whole = agree_workspace(Consents::default(), SRV, &both().cids());
    assert!(!new(&whole));
}
