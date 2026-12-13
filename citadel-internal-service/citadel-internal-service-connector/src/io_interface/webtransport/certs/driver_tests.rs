use super::super::schedule::PRODUCTION;
use super::super::store::MemoryCertStore;
use super::*;

const D: u64 = 24 * 3600;
const T0: u64 = 1_800_000_000;
const PORT: u16 = 22345;

fn started(store: &Arc<MemoryCertStore>, now: u64) -> (CertDriver, watch::Receiver<ServedCerts>) {
    CertDriver::start(store.clone(), PRODUCTION, PORT, now).unwrap()
}

#[test]
fn a_first_start_mints_serves_and_writes_the_link() {
    let store = Arc::new(MemoryCertStore::default());
    let (_driver, rx) = started(&store, T0);
    let served = rx.borrow().clone();
    assert_eq!(served.next, None);
    assert_eq!(served.served.minted_unix, T0);
    assert_eq!(
        store.link(),
        Some(format!("{PORT}.{}", hex(&served.served.hash())))
    );
    assert_eq!(store.load(Slot::Current).unwrap(), Some(served.served));
}

#[test]
fn rotation_announces_the_next_before_switching_to_it() {
    let store = Arc::new(MemoryCertStore::default());
    let (mut driver, mut rx) = started(&store, T0);
    let first = rx.borrow().served.hash();

    assert_eq!(driver.tick(T0 + 6 * D).unwrap(), Duration::from_secs(D));
    assert!(
        !rx.has_changed().unwrap(),
        "nothing changes before day seven"
    );

    driver.tick(T0 + 7 * D).unwrap();
    let announced = rx.borrow_and_update().clone();
    let next = announced
        .next
        .expect("the next hash is announced at day seven");
    assert_eq!(announced.hashes(), vec![first, next]);
    assert_eq!(announced.served.hash(), first, "still serving the first");
    assert!(store.load(Slot::Next).unwrap().is_some());

    driver.tick(T0 + 10 * D).unwrap();
    let switched = rx.borrow_and_update().clone();
    assert_eq!(
        switched.served.hash(),
        next,
        "serves exactly the hash it announced"
    );
    assert_eq!(switched.next, None);
    assert_eq!(store.link(), Some(format!("{PORT}.{}", hex(&next))));
    assert_eq!(store.load(Slot::Next).unwrap(), None);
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
        "same served certificate and same announced next"
    );
}

#[test]
fn a_damaged_current_falls_back_to_a_usable_next() {
    let store = Arc::new(MemoryCertStore::default());
    let next = StoredCert::mint(T0 + 7 * D).unwrap();
    store.save(Slot::Next, &next).unwrap();
    store
        .save(
            Slot::Current,
            &StoredCert {
                minted_unix: T0,
                cert_der: b"junk".to_vec(),
                key_der: vec![],
            },
        )
        .unwrap();
    let (_driver, rx) = started(&store, T0 + 8 * D);
    assert_eq!(rx.borrow().served, next);
}

#[test]
fn an_agent_off_past_expiry_mints_fresh() {
    let store = Arc::new(MemoryCertStore::default());
    let (driver, rx) = started(&store, T0);
    let old = rx.borrow().served.hash();
    drop(driver);
    let (_again, rx2) = started(&store, T0 + 20 * D);
    assert_ne!(rx2.borrow().served.hash(), old);
    assert_eq!(rx2.borrow().served.minted_unix, T0 + 20 * D);
}
