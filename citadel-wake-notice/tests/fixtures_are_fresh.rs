//! The service worker's signed-notice fixture is what the codec signs today
//! (`cargo run --example notice_fixtures` rewrites it).

mod fixture_notices;

#[test]
fn the_service_workers_fixture_is_fresh() {
    let committed =
        std::fs::read_to_string(fixture_notices::FIXTURE).expect("the fixture is committed");
    assert!(
        committed == fixture_notices::fixture(),
        "stale: run `cargo run -p citadel-wake-notice --example notice_fixtures`"
    );
}
