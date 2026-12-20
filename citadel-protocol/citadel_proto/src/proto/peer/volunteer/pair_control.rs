//! A pair's control stream: where the serve loop sends the peer its control frames and reads the
//! peer's. A managed pair's is its coordination endpoint's [`VOLUNTEER_CONTROL`] topic; the loop
//! only sees this, so it runs the same over any stream that carries the frames in order.
//!
//! [`VOLUNTEER_CONTROL`]: super::wire::VOLUNTEER_CONTROL

use citadel_link::Fut;
use netbeam::multiplex::OwnedMultiplexedSubscription;
use netbeam::reliable_conn::ReliableOrderedStreamToTarget;
use netbeam::sync::SymmetricConvID;

pub(crate) trait PairControl {
    /// Sends `frame` to the peer; false once the stream can carry no more.
    fn send<'a>(&'a self, frame: &'a [u8]) -> Fut<'a, bool>;
    /// The peer's next frame; `None` once the stream has ended.
    fn recv(&self) -> Fut<'_, Option<Vec<u8>>>;
}

/// A coordination endpoint's topic, as `NetworkEndpoint::initiate_subscription` opens it.
impl PairControl for OwnedMultiplexedSubscription<SymmetricConvID> {
    fn send<'a>(&'a self, frame: &'a [u8]) -> Fut<'a, bool> {
        Box::pin(async move { self.send_to_peer(frame).await.is_ok() })
    }

    fn recv(&self) -> Fut<'_, Option<Vec<u8>>> {
        Box::pin(async move {
            ReliableOrderedStreamToTarget::recv(self)
                .await
                .ok()
                .map(|frame| frame.to_vec())
        })
    }
}
