//! One C2S session's keys for the reattach tests, and the merge's (`link::merge_tests`).

use super::tests::CID;
use citadel_crypt::endpoint_crypto_container::EndpointRatchetConstructor;
use citadel_crypt::prelude::ConstructorOpts;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::crypto::SecurityLevel;

type Constructor = <StackedRatchet as Ratchet>::Constructor;

/// One C2S session's keys: the client's end, which seals, and the server's, which opens.
pub(crate) fn session_keys() -> (StackedRatchet, StackedRatchet) {
    let opts = ConstructorOpts::new_vec_init(
        crate::proto::misc::session_security_settings::DEFAULT_SESSION_CRYPTO_PARAMS,
        SecurityLevel::Standard,
    );
    let psks: &[&[u8]] = &[b"session"];
    let mut client = Constructor::new_alice(opts.clone(), CID, 0).unwrap();
    let mut server = Constructor::new_bob(CID, opts, client.stage0_alice().unwrap(), psks).unwrap();
    client
        .stage1_alice(server.stage0_bob().unwrap(), psks)
        .unwrap();
    (client.finish().unwrap(), server.finish().unwrap())
}
