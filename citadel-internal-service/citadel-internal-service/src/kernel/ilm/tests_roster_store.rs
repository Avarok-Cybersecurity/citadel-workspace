//! The rosters are written to the account's store only when they change.

use super::super::super::roster_io::Rosters;
use super::*;
use intersession_layer_messaging::DeviceDirectory;

fn roster_writes(io: &FakeAgent) -> usize {
    let writes = io.writes.lock();
    writes
        .iter()
        .filter(|k| k.starts_with("ilm_rosters"))
        .count()
}

/// ILM asks for each account's devices on every outbound cycle, and while an account has no
/// listing (its agent predates publishing at sign-in, or this agent has no messenger, or the
/// server no directory) each ask is a fetch that finds nothing. Control: in roster_io.rs `keep`,
/// store after every round (drop the `now == stored` check) → every ask writes the store.
#[tokio::test]
async fn rosters_are_written_only_when_they_change() {
    let alice = account(ALICE, BOB);
    let rosters = Rosters::start(ALICE, alice.io.clone(), Duration::from_secs(3600))
        .await
        .expect("starts");
    let ask = |times: usize| {
        let rosters = rosters.clone();
        async move {
            for _ in 0..times {
                let _ = rosters.devices_of(&BOB);
                citadel_io::time::sleep(Duration::from_millis(20)).await;
            }
        }
    };
    ask(10).await;
    let settled = roster_writes(&alice.io);
    assert!(settled > 0, "precondition: Bob's linked device was stored");

    ask(20).await;
    assert_eq!(
        roster_writes(&alice.io),
        settled,
        "written with nothing changed"
    );
}
