use super::*;

const NATIVE: DirectTransports = DirectTransports::ALL;
const BROWSER: DirectTransports = DirectTransports::WEBRTC;
/// What a QUIC peer of this version proves; the transport carries it through unchanged.
const Q: PeerProof = PeerProof::Certificates;
const QUIC: PathTransport = PathTransport::Quic { proof: Q };

fn webrtc(proof: PeerProof, files_on_relay: bool) -> PathTransport {
    PathTransport::WebRtc {
        proof,
        files_on_relay,
    }
}

#[test]
fn both_ends_choose_the_same_transport() {
    for (a, b, expected) in [
        (NATIVE, NATIVE, QUIC),
        (NATIVE, BROWSER, webrtc(PeerProof::Certificates, true)),
        (BROWSER, BROWSER, webrtc(PeerProof::Certificates, false)),
        (DirectTransports::QUIC, BROWSER, PathTransport::Nothing),
    ] {
        assert_eq!(choose(a, Some(b), Q), expected, "{a:?} with {b:?}");
        assert_eq!(choose(b, Some(a), Q), expected, "{b:?} with {a:?}");
    }
}

#[test]
fn a_peer_that_predates_the_exchange_is_met_as_before() {
    assert_eq!(choose(NATIVE, None, Q), QUIC);
    assert_eq!(
        choose(BROWSER, None, Q),
        webrtc(PeerProof::PredatesCertificates, false)
    );
}

#[test]
fn a_transport_this_version_does_not_know_is_ignored() {
    let newer = DirectTransports(u8::MAX);
    assert_eq!(choose(NATIVE, Some(newer), Q), QUIC);
}

#[test]
fn a_quic_peer_proves_its_certificates_from_the_binding_release_on() {
    use crate::constants::QUIC_CERT_BINDING_SINCE;
    use embedded_semver::prelude::*;
    let version = |(major, minor, patch): (u8, u8, u8)| {
        Semver::new(major as _, minor as _, patch as _)
            .to_u32()
            .ok()
    };
    let (major, minor, patch) = QUIC_CERT_BINDING_SINCE;
    assert_eq!(
        quic_proof(version((major, minor, patch))),
        PeerProof::Certificates
    );
    assert_eq!(
        quic_proof(Some(*crate::constants::PROTOCOL_VERSION)),
        PeerProof::Certificates
    );
    assert_eq!(
        quic_proof(version((major, minor, patch - 1))),
        PeerProof::PredatesCertificates
    );
    assert_eq!(quic_proof(None), PeerProof::PredatesCertificates);
    let old = PeerProof::PredatesCertificates;
    assert_eq!(
        choose(NATIVE, None, old),
        PathTransport::Quic { proof: old }
    );
}
