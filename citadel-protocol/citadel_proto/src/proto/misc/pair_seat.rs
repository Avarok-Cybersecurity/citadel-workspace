//! Opening a datagram pair seat (native): the WebTransport session to the seat's URL, then the
//! full-size proof. The URL holds the seat's token, a credential: it is never logged, never in an
//! error, never in a `Debug`.

use super::native_io::NativeClientConfig;
use super::native_wt_connect::{session_at, Tls};
use super::udp_internal_interface::PairDatagrams;
use crate::proto::session_migrate::WebTransportPathTrust;
use citadel_io::{WebTransportEndpoint, WebTransportTimings};
use std::time::Duration;

/// One seat as the workspace server granted it.
#[derive(Clone)]
pub struct PairSeat {
    url: WebTransportEndpoint,
    /// What the edge's certificate must be.
    pub trust: WebTransportPathTrust,
    pub timings: WebTransportTimings,
}

impl std::fmt::Debug for PairSeat {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PairSeat")
            .field("host", &self.url.host())
            .field("trust", &self.trust)
            .finish_non_exhaustive()
    }
}

impl PairSeat {
    /// `url` is the grant's `https://<relay>/p/<token>`. A malformed one is refused without
    /// saying what it was.
    pub fn new(
        url: &str,
        trust: WebTransportPathTrust,
        timings: WebTransportTimings,
    ) -> Result<Self, PairOpenError> {
        let url = WebTransportEndpoint::parse(url).map_err(|_| PairOpenError::BadUrl)?;
        Ok(Self {
            url,
            trust,
            timings,
        })
    }
}

/// Why a seat could not be taken.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PairOpenError {
    BadUrl,
    /// The edge refused the session or could not be reached; the reason names no URL.
    Unreachable(String),
    /// The session opened, but takes no datagrams of the full budget.
    NoDatagrams,
    /// The partner did not answer a full-size ask within the proof's deadline.
    Unproven,
}

/// The most a session may take to open before the seat counts as unreachable.
pub const PAIR_OPEN_TIMEOUT: Duration = Duration::from_secs(10);

/// Opens `seat` and proves it. `client_config` verifies a WebPKI edge as the node verifies its
/// servers; a seat pinned by hash ignores it.
pub async fn open_pair_seat(
    seat: &PairSeat,
    client_config: &NativeClientConfig,
) -> Result<PairDatagrams, PairOpenError> {
    let socket = connect_pair_seat(seat, client_config).await?;
    if socket.prove().await {
        Ok(socket)
    } else {
        socket.close();
        Err(PairOpenError::Unproven)
    }
}

/// The seat's session, not yet proven.
pub(crate) async fn connect_pair_seat(
    seat: &PairSeat,
    client_config: &NativeClientConfig,
) -> Result<PairDatagrams, PairOpenError> {
    let tls = match &seat.trust {
        WebTransportPathTrust::WebPki => Tls::Custom(client_config),
        WebTransportPathTrust::CertificateHashes(hashes) => Tls::Pinned(hashes),
    };
    let opened =
        citadel_io::time::timeout(PAIR_OPEN_TIMEOUT, session_at(&seat.url, tls, seat.timings))
            .await
            .map_err(|_| PairOpenError::Unreachable("timed out".into()))?
            .map_err(|err| PairOpenError::Unreachable(err.to_string()))?;
    let (connection, client, local_addr) = opened;
    let budget = crate::proto::peer::datagram_pair::probe::PAIR_DATAGRAM_BUDGET;
    if connection
        .max_datagram_size()
        .is_none_or(|max| max < budget)
    {
        connection.close(0u32.into(), b"");
        return Err(PairOpenError::NoDatagrams);
    }
    Ok(PairDatagrams::new(connection, client, local_addr))
}

#[cfg(test)]
#[path = "pair_seat_tests.rs"]
mod tests;
