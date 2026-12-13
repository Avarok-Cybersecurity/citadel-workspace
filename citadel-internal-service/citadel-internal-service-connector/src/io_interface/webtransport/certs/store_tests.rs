use super::*;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("citadel-wt-store-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    dir
}

#[test]
fn a_saved_certificate_loads_back_identically() {
    let dir = temp_dir("roundtrip");
    let store = FsCertStore::open(dir.join("loopback-wt")).unwrap();
    let cert = StoredCert::mint(1_800_000_000).unwrap();
    assert_eq!(store.load(Slot::Current).unwrap(), None);
    store.save(Slot::Current, &cert).unwrap();
    assert_eq!(store.load(Slot::Current).unwrap(), Some(cert.clone()));
    assert_eq!(store.load(Slot::Next).unwrap(), None);
    store.clear(Slot::Current).unwrap();
    store.clear(Slot::Current).unwrap();
    assert_eq!(store.load(Slot::Current).unwrap(), None);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn keys_and_link_are_private_to_the_user() {
    use std::os::unix::fs::PermissionsExt;
    let dir = temp_dir("modes");
    let wt = dir.join("loopback-wt");
    fs::create_dir_all(&wt).unwrap();
    fs::set_permissions(&wt, fs::Permissions::from_mode(0o755)).unwrap();
    let store = FsCertStore::open(&wt).unwrap();
    store
        .save(Slot::Next, &StoredCert::mint(1_800_000_000).unwrap())
        .unwrap();
    store.write_link("22345.abcd").unwrap();
    let mode = |p: PathBuf| fs::metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!(
        mode(wt.clone()),
        0o700,
        "an existing directory is tightened"
    );
    assert_eq!(mode(wt.join("next.pem")), 0o600);
    assert_eq!(mode(wt.join("link")), 0o600);
    assert_eq!(fs::read_to_string(wt.join("link")).unwrap(), "22345.abcd\n");
    assert!(fs::read_dir(&wt).unwrap().all(|e| !e
        .unwrap()
        .file_name()
        .to_string_lossy()
        .ends_with(".tmp")));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_damaged_file_is_an_error_not_an_empty_slot() {
    let dir = temp_dir("damaged");
    let store = FsCertStore::open(&dir).unwrap();
    fs::write(dir.join("current.pem"), "not a certificate").unwrap();
    assert!(store.load(Slot::Current).is_err());
    let cert = StoredCert::mint(1_800_000_000).unwrap();
    let without_key: String = encode(&cert)
        .unwrap()
        .split("-----BEGIN PRIVATE KEY-----")
        .next()
        .unwrap()
        .to_string();
    fs::write(dir.join("current.pem"), without_key).unwrap();
    assert!(store.load(Slot::Current).is_err());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn the_memory_store_keeps_slots_apart() {
    let store = MemoryCertStore::default();
    let (a, b) = (
        StoredCert::mint(1_800_000_001).unwrap(),
        StoredCert::mint(1_800_000_002).unwrap(),
    );
    store.save(Slot::Current, &a).unwrap();
    store.save(Slot::Next, &b).unwrap();
    assert_eq!(store.load(Slot::Current).unwrap(), Some(a));
    assert_eq!(store.load(Slot::Next).unwrap(), Some(b));
    store.write_link("1.x").unwrap();
    assert_eq!(store.link().as_deref(), Some("1.x"));
}
