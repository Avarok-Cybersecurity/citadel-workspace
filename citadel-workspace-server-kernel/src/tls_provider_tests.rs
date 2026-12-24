use crate::tls_provider::install;
use citadel_wire::pq_tls::{group_names, third_party};
use rustls::crypto::CryptoProvider;
use rustls::NamedGroup;

/// Control: install `rustls::crypto::aws_lc_rs::default_provider()` instead → the groups differ.
#[test]
fn the_installed_default_is_post_quantum_first_and_a_builder_no_longer_has_to_guess() {
    install().expect("installs");
    install().expect("installing again is not an error");
    let installed = CryptoProvider::get_default().expect("a default is installed");
    assert_eq!(group_names(installed), group_names(&third_party()));
    assert_eq!(group_names(installed)[0], NamedGroup::X25519MLKEM768);
    // The call that panicked in the server image when two providers were compiled in.
    let _ = rustls::ServerConfig::builder();
}
