//! A P2P QUIC connection bound to the pair's session.
//!
//! Each end of every attempt presents a fresh certificate ([`QuicIdentity`]): the listener as its
//! server certificate, the dialer as its client certificate. TLS checks only that the other end
//! holds the key of the certificate it presented; no CA can say whose it is. So once the
//! connection is up, both ends name the certificates they see — their own and the one presented to
//! them — over the pair's coordination stream, which is sealed under the peers' own session (the
//! server relays it and can neither read nor forge it). A connection terminated by anything in
//! between shows each end a certificate the other did not present; it is refused with
//! [`StageFailure::CertificateMismatch`] and dropped before it carries a packet, and the attempt
//! goes on to its next stage or the server relay. The same check holds WebRTC paths to their
//! DTLS certificates (`webrtc_path::proof`).
//!
//! A peer before [`QUIC_CERT_BINDING_SINCE`](crate::constants::QUIC_CERT_BINDING_SINCE) names
//! nothing: its connections are used as before and logged as transport-unbound. The version is
//! the one the peer's key exchange carries; the check becomes unconditional when the oldest
//! admitted version reaches the binding's.

use citadel_io::time::timeout;
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
use citadel_wire::quic::{peer_certificate_digest, QuicIdentity};
use citadel_wire::udp_traversal::webrtc_types::Fingerprints;
use netbeam::sync::network_endpoint::NetworkEndpoint;

use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::peer::coordination::QUIC_CERT_BINDING;
use crate::proto::peer::p2p_outcome::{StageError, StageFailure};
use crate::proto::peer::webrtc_path::proof::{PeerProof, Refused};
use netbeam::sync::wire::Topic;

/// What one end of one QUIC attempt presents, and what it holds the peer to.
pub(crate) struct QuicBinding {
    pub(crate) proof: PeerProof,
    pub(crate) identity: QuicIdentity,
}

/// How a confirmed connection is bound.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TransportBinding {
    /// Both ends confirmed the certificates each sees.
    Bound,
    /// The peer predates the binding: nothing ties the QUIC layer to the session.
    Unbound,
}

impl QuicBinding {
    /// A fresh identity for one attempt, held to `proof`.
    pub(crate) fn new(proof: PeerProof) -> Result<Self, StageError> {
        let identity = QuicIdentity::generate().map_err(|err| {
            StageError::new(
                StageFailure::HandshakeFailed,
                format!("no QUIC certificate: {err}"),
            )
        })?;
        Ok(Self { proof, identity })
    }

    /// Confirms `stream`'s connection with the peer over `app`. Both ends of the attempt run it
    /// once their connection is up; a refused connection must be dropped, not attached.
    pub(crate) async fn confirm(
        &self,
        app: &NetworkEndpoint,
        stream: &GenericNetworkStream,
    ) -> Result<TransportBinding, StageError> {
        self.confirm_on(app, QUIC_CERT_BINDING, stream).await
    }

    /// [`Self::confirm`] on `topic`, for a connection opened alongside a stage's own (a route
    /// through a volunteer), whose exchange must never cross the stage's.
    pub(crate) async fn confirm_on(
        &self,
        app: &NetworkEndpoint,
        topic: Topic,
        stream: &GenericNetworkStream,
    ) -> Result<TransportBinding, StageError> {
        if self.proof == PeerProof::PredatesCertificates {
            log::warn!(target: "citadel", "P2P QUIC connection is transport-unbound: the peer predates certificate binding, so only the session's encryption protects it");
            return Ok(TransportBinding::Unbound);
        }
        let seen = seen(self.identity.digest(), stream);
        let topic = app.on(topic);
        let peer = match timeout(P2P_STAGE_TIMEOUT, topic.sync_exchange_payload(seen)).await {
            Ok(Ok(peer)) => peer,
            Ok(Err(err)) => return Err(StageError::new(StageFailure::Signalling, err.to_string())),
            Err(_) => {
                return Err(StageError::new(
                    StageFailure::Timeout,
                    "the peer named no QUIC certificates",
                ))
            }
        };
        judge(seen, peer).map_err(|refused| {
            log::warn!(target: "citadel", "Refusing a P2P QUIC connection ({refused:?}): its ends do not see the same certificates");
            StageError::new(StageFailure::CertificateMismatch, format!("{refused:?}"))
        })?;
        Ok(TransportBinding::Bound)
    }
}

/// The certificates an end that presented `local` sees on `stream`'s connection: its own, and
/// the peer's.
pub(crate) fn seen(local: [u8; 32], stream: &GenericNetworkStream) -> Option<Fingerprints> {
    let conn = match stream {
        GenericNetworkStream::P2P(_, _, _, conn, _) => conn.as_ref(),
        _ => None,
    };
    conn.and_then(peer_certificate_digest)
        .map(|remote| Fingerprints { local, remote })
}

/// Whether what this end `seen` and what the `peer` saw describe one connection with nothing in
/// between. `None` is an end that was presented no certificate.
pub(crate) fn judge(seen: Option<Fingerprints>, peer: Option<Fingerprints>) -> Result<(), Refused> {
    let (Some(seen), Some(peer)) = (seen, peer) else {
        return Err(Refused::CertificatesMissing);
    };
    match seen.confirmed_by(&peer) {
        true => Ok(()),
        false => Err(Refused::CertificatesDiffer),
    }
}

#[cfg(test)]
#[path = "quic_binding_tests.rs"]
mod tests;
