use crate::tls_provider::install;
use rustls::crypto::{ring, CryptoProvider};

fn names(p: &CryptoProvider) -> Vec<rustls::NamedGroup> {
    p.kx_groups.iter().map(|g| g.name()).collect()
}

#[test]
fn the_installed_default_is_ring_and_a_builder_no_longer_has_to_guess() {
    install().expect("installs");
    install().expect("installing again is not an error");
    let installed = CryptoProvider::get_default().expect("a default is installed");
    assert_eq!(names(installed), names(&ring::default_provider()));
    // The call that panicked in the server image when two providers were compiled in.
    let _ = rustls::ServerConfig::builder();
}
