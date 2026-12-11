//! A server configured with 16 KiB keys takes the largest key a device publishes, and refuses one
//! byte over its bound, typed, without taking the link down.

use super::server_path_tests::{connect, dev, local, service, MAX_KEY_BYTES};
use super::C2sError;
use citadel_multipath::path::DeviceKey;
use citadel_multipath::server::Refusal;

/// The size `mailbox_key` measures for an ML-KEM-768 key under a wake-vouching certificate.
const LARGEST_PUBLISHED_KEY: usize = 9851;

/// Control: set the service's `max_key_bytes` to 9850 → the real-sized key is refused.
#[tokio::test]
async fn a_real_published_key_is_taken_and_one_byte_over_the_bound_is_refused() {
    assert_eq!(
        MAX_KEY_BYTES, 16_384,
        "the bound every server is configured with"
    );
    local(async {
        let server = service(100);
        let mut bob = connect(&server, dev(2));
        bob.publish(DeviceKey(vec![2; LARGEST_PUBLISHED_KEY]))
            .await
            .expect("a real key fits");
        bob.publish(DeviceKey(vec![2; MAX_KEY_BYTES as usize]))
            .await
            .expect("the bound itself fits");
        let over = bob
            .publish(DeviceKey(vec![2; MAX_KEY_BYTES as usize + 1]))
            .await
            .expect_err("one byte over");
        let refusal = Refusal::KeyTooLarge { max: MAX_KEY_BYTES };
        assert_eq!(over, C2sError::Refused(refusal));
    })
    .await
}
