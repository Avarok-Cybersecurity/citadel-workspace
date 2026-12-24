//! Writes the service worker's signed-notice fixture (tests/fixture_notices).

#[path = "../tests/fixture_notices/mod.rs"]
mod fixture_notices;

fn main() {
    std::fs::write(fixture_notices::FIXTURE, fixture_notices::fixture())
        .expect("write the fixture");
    println!("wrote {}", fixture_notices::FIXTURE);
}
