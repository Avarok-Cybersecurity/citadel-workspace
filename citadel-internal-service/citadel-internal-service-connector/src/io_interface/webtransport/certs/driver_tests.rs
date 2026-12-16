use super::super::schedule::PRODUCTION;
use super::super::store::MemoryCertStore;
use super::*;

const D: u64 = 24 * 3600;
const H: u64 = 3600;
const T0: u64 = 1_800_000_000;
const PORT: u16 = 22345;

fn started(store: &Arc<MemoryCertStore>, now: u64) -> (CertDriver, watch::Receiver<ServedCerts>) {
    CertDriver::start(store.clone(), PRODUCTION, PORT, now).unwrap()
}

#[test]
fn a_first_start_mints_a_pair_serves_the_first_and_writes_the_link() {
    let store = Arc::new(MemoryCertStore::default());
    let (_driver, rx) = started(&store, T0);
    let served = rx.borrow().clone();
    assert_eq!(served.served.starts_unix, T0);
    let next = store
        .load(Slot::Next)
        .unwrap()
        .expect("a successor from the start");
    assert_eq!(
        next.starts_unix,
        T0 + 10 * D,
        "the successor starts at the switch"
    );
    assert_eq!(served.next, next.hash());
    assert_eq!(
        store.link(),
        Some(format!("{PORT}.{}", hex(&served.served.hash())))
    );
    assert_eq!(store.load(Slot::Current).unwrap(), Some(served.served));
}

#[test]
fn a_switch_serves_the_announced_successor_and_announces_the_next_at_once() {
    let store = Arc::new(MemoryCertStore::default());
    let (mut driver, mut rx) = started(&store, T0);
    let first = rx.borrow_and_update().clone();

    assert_eq!(driver.tick(T0 + 9 * D).unwrap(), Duration::from_secs(D));
    assert!(!rx.has_changed().unwrap(), "nothing changes before day ten");

    driver.tick(T0 + 10 * D).unwrap();
    let switched = rx.borrow_and_update().clone();
    assert_eq!(
        switched.served.hash(),
        first.next,
        "serves exactly the hash it announced"
    );
    assert_ne!(
        switched.next, first.next,
        "and a new successor is announced with it"
    );
    let after = store.load(Slot::Next).unwrap().unwrap();
    assert_eq!(after.starts_unix, T0 + 20 * D);
    assert_eq!(store.link(), Some(format!("{PORT}.{}", hex(&first.next))));
}

#[test]
fn a_page_nine_days_stale_holds_a_hash_the_agent_serves() {
    // The real certificates, hour by hour over six rotations: a page that stored the announced
    // pair at any hour can still connect nine days later without having connected in between.
    let store = Arc::new(MemoryCertStore::default());
    let (mut driver, rx) = started(&store, T0);
    let mut seen: Vec<(u64, ServedCerts)> = Vec::new();
    let mut now = T0;
    while now < T0 + 60 * D {
        driver.tick(now).unwrap();
        seen.push((now, rx.borrow().clone()));
        now += H;
    }
    let nine = (9 * D / H) as usize;
    for (i, (at, stored)) in seen.iter().enumerate().take(seen.len() - nine) {
        let served = seen[i + nine].1.served.hash();
        assert!(
            stored.hashes().contains(&served),
            "a page that last connected at {at} cannot connect nine days later"
        );
    }
}

#[test]
fn a_restart_serves_what_was_kept() {
    let store = Arc::new(MemoryCertStore::default());
    let (mut driver, rx) = started(&store, T0);
    driver.tick(T0 + 8 * D).unwrap();
    let before = rx.borrow().clone();
    drop(driver);
    let (_again, rx2) = started(&store, T0 + 9 * D);
    assert_eq!(
        *rx2.borrow(),
        before,
        "same served certificate and same announced successor"
    );
}

#[test]
fn a_damaged_current_falls_back_to_a_servable_successor() {
    let store = Arc::new(MemoryCertStore::default());
    let next = StoredCert::mint(T0 + 10 * D).unwrap();
    store.save(Slot::Next, &next).unwrap();
    store
        .save(
            Slot::Current,
            &StoredCert {
                starts_unix: T0,
                cert_der: b"junk".to_vec(),
                key_der: vec![],
            },
        )
        .unwrap();
    let (_driver, rx) = started(&store, T0 + 10 * D);
    assert_eq!(rx.borrow().served, next);
}

#[test]
fn an_agent_off_past_expiry_mints_fresh() {
    let store = Arc::new(MemoryCertStore::default());
    let (driver, rx) = started(&store, T0);
    let old = rx.borrow().clone();
    drop(driver);
    let (_again, rx2) = started(&store, T0 + 30 * D);
    assert!(!old.hashes().contains(&rx2.borrow().served.hash()));
    assert_eq!(rx2.borrow().served.starts_unix, T0 + 30 * D);
}

#[test]
fn prepared_certificates_write_no_link_until_the_listener_has_a_port() {
    let store = Arc::new(MemoryCertStore::default());
    let (prepared, rx) = CertDriver::prepare(store.clone(), PRODUCTION, T0).unwrap();
    assert_eq!(store.link(), None, "no port yet, so no link");
    let _driver = prepared.listening_on(42345).unwrap();
    assert_eq!(
        store.link(),
        Some(format!("42345.{}", hex(&rx.borrow().served.hash())))
    );
}
