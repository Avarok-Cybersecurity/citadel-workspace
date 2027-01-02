use super::test_support::{act, cx, get, on, refusal, set, view};
use super::Context;
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::vpn::people::{PersonOffer, Terms};
use citadel_internal_service_types::vpn::{
    VpnAction, VpnFailureReason, VpnRecords, VpnServerChoice, VpnSettings, VpnSupport,
};
use citadel_sdk::vpn::citadel_vpn::RecordsOffer;

const SAM: u64 = 9;

fn sam(identity: &str, on: bool) -> [PersonOffer; 1] {
    [PersonOffer {
        cid: SAM,
        name: "sam".into(),
        terms: Terms {
            identity: identity.into(),
        },
        states: RecordsOffer { on, days: 30 },
    }]
}

fn with<'a>(store: &'a MemoryKv, people: &'a [PersonOffer]) -> Context<'a> {
    Context {
        people,
        ..cx(store, VpnSupport::Ready)
    }
}

fn through_sam() -> VpnSettings {
    VpnSettings {
        server: VpnServerChoice::Person { cid: SAM },
        ..on()
    }
}

/// Control: have `act` agree to whoever is named -> the first refusal is a view.
#[tokio::test]
async fn a_person_is_used_only_as_agreed_to_and_agreed_to_only_while_offering() {
    let store = MemoryKv::default();
    let agree = || {
        act(VpnAction::AgreePerson {
            cid: SAM,
            identity: "ab".into(),
            records: VpnRecords::Counts,
        })
    };
    let not_offered = refusal(with(&store, &[]), agree()).await;
    assert_eq!(not_offered, VpnFailureReason::NotOffered);

    let counts = sam("ab", false);
    let before = refusal(with(&store, &counts), set(through_sam())).await;
    assert_eq!(before, VpnFailureReason::NoConsent);
    let agreed = view(with(&store, &counts), agree()).await;
    let row = agreed.offered.iter().find(|row| row.cid == SAM);
    assert!(row.is_some_and(|row| row.agreed));
    let saved = view(with(&store, &counts), set(through_sam()))
        .await
        .settings;
    assert_eq!(saved, through_sam());

    let due = VpnFailureReason::RecordsNotAgreed { cid: SAM, days: 30 };
    for (worse, why) in [
        (sam("cd", false), VpnFailureReason::NoConsent),
        (sam("ab", true), due),
    ] {
        let refused = refusal(with(&store, &worse), set(through_sam())).await;
        assert_eq!(refused, why);
        // The page showed the row from before.
        let agreed = refusal(with(&store, &worse), agree()).await;
        assert_eq!(agreed, VpnFailureReason::OfferChanged);
        let row = view(with(&store, &worse), get()).await.offered.remove(0);
        assert!(!row.agreed || row.records_due == Some(30), "{worse:?}");
    }
    let keeps = sam("ab", true);
    let agree = act(VpnAction::AgreePerson {
        cid: SAM,
        identity: "ab".into(),
        records: VpnRecords::Connections { days: 30 },
    });
    let agreed = view(with(&store, &keeps), agree).await;
    assert_eq!(agreed.offered[0].records_due, None);
    view(with(&store, &keeps), set(through_sam())).await;
}
