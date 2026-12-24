//! Racing a server's WebTransport route against its WebSocket, as part 5.4 of the R6 plan says
//! (and, through [`head_start_race`], IPv6 against IPv4):
//! WebTransport first; the WebSocket when WebTransport fails, or when it has not connected
//! within its head start; the first to connect wins and the other is dropped, which cancels it.
//!
//! "Connected" is the transport's own handshake: for WebTransport, TLS verified for the URL's
//! host and the session's CONNECT answered, which a captive portal cannot fake.
//!
//! Pure over the two dials: the platform supplies them, so the same race runs natively and in a
//! browser, and its tests run in-process.

use std::future::Future;
use std::io;
use std::pin::pin;
use std::time::Duration;

use futures::future::{select, Either};

/// Which route a connection took.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Route {
    WebTransport,
    WebSocket,
}

/// Runs the race. `websocket` is only called if WebTransport fails or outlasts `head_start`.
pub(crate) async fn race<S, WtDial, WsDial, MkWs>(
    webtransport: WtDial,
    websocket: MkWs,
    head_start: Duration,
) -> io::Result<(S, Route)>
where
    WtDial: Future<Output = io::Result<S>>,
    WsDial: Future<Output = io::Result<S>>,
    MkWs: FnOnce() -> WsDial,
{
    match head_start_race(webtransport, websocket, head_start).await {
        Ok((stream, Leg::First)) => Ok((stream, Route::WebTransport)),
        Ok((stream, Leg::Second)) => Ok((stream, Route::WebSocket)),
        Err((wt_error, ws_error)) => Err(both_failed(&wt_error, &ws_error)),
    }
}

/// Which of a head-start race's two dials connected.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Leg {
    First,
    Second,
}

/// `first` with a head start of `head_start` over `second`, which is only called if `first`
/// fails or outlasts it; the first to connect wins and the other is dropped, which cancels it.
/// Both errors when neither connects. The shape of every race here: WebTransport against the
/// WebSocket, IPv6 against IPv4 (`family_race`).
pub(crate) async fn head_start_race<S, First, Second, MkSecond>(
    first: First,
    second: MkSecond,
    head_start: Duration,
) -> Result<(S, Leg), (io::Error, io::Error)>
where
    First: Future<Output = io::Result<S>>,
    Second: Future<Output = io::Result<S>>,
    MkSecond: FnOnce() -> Second,
{
    let mut first = pin!(first);
    let head_start = pin!(citadel_io::time::sleep(head_start));
    let first_error = match select(first.as_mut(), head_start).await {
        Either::Left((Ok(stream), _)) => return Ok((stream, Leg::First)),
        Either::Left((Err(err), _)) => err,
        Either::Right(((), _)) => {
            let second = pin!(second());
            return match select(first, second).await {
                Either::Left((Ok(stream), _)) => Ok((stream, Leg::First)),
                Either::Right((Ok(stream), _)) => Ok((stream, Leg::Second)),
                Either::Left((Err(first_error), second)) => second
                    .await
                    .map(|stream| (stream, Leg::Second))
                    .map_err(|second_error| (first_error, second_error)),
                Either::Right((Err(second_error), first)) => first
                    .await
                    .map(|stream| (stream, Leg::First))
                    .map_err(|first_error| (first_error, second_error)),
            };
        }
    };
    second()
        .await
        .map(|stream| (stream, Leg::Second))
        .map_err(|second_error| (first_error, second_error))
}

fn both_failed(webtransport: &io::Error, websocket: &io::Error) -> io::Error {
    io::Error::new(
        websocket.kind(),
        format!("WebTransport failed ({webtransport}) and so did the WebSocket ({websocket})"),
    )
}
