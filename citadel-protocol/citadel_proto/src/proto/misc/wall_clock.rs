//! The device's clock, as the type credentials state their expiry in. `std`'s own is not
//! implemented in a browser.

pub(crate) fn wall_clock() -> std::time::SystemTime {
    use citadel_io::time::{SystemTime, UNIX_EPOCH};
    let since = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("the device's clock reads after 1970");
    std::time::UNIX_EPOCH + since
}
