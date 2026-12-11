//! One test server reached over either C2S route (R6, A4): its WebSocket, or its WebTransport
//! with the client's WebSocket URL closed, so that a session that works at all crossed the
//! route it was given.

mod kernels;
#[allow(unused_imports)]
pub use kernels::PairKernel;
use kernels::RemoteKernel;

use crate::mailbox_support::{path_of, ClientNode, Run, Session, PASSWORD};
use citadel_internal_service_test_common as common;
use citadel_multipath::{Cid, DeviceId};
use citadel_sdk::prelude::*;
use std::net::{SocketAddr, TcpListener, UdpSocket};
use std::time::Duration;
use tokio::sync::oneshot;

#[derive(Clone, Copy, Debug)]
pub enum Route {
    WebSocket,
    WebTransport,
}

/// Test values: a keep-alive well inside the idle timeout, and a head start longer than any
/// test, so a session given the WebTransport route is never one the WebSocket carried.
const TIMINGS: WebTransportTimings = WebTransportTimings {
    keep_alive: Duration::from_secs(1),
    max_idle: Duration::from_secs(10),
};
const HEAD_START: Duration = Duration::from_secs(600);

/// How a client reaches the server over one route.
#[derive(Clone)]
pub struct Dial {
    endpoint: WebSocketEndpoint,
    routes: Option<WebTransportRoutes>,
}

impl Dial {
    /// The WebSocket URL the server is known by.
    pub fn endpoint(&self) -> &WebSocketEndpoint {
        &self.endpoint
    }

    /// Where the client finds the server's WebTransport, if this route has it.
    pub fn routes(&self) -> Option<WebTransportRoutes> {
        self.routes.clone()
    }
}

/// A server listening on its WebSocket and on its WebTransport.
pub struct Listening {
    websocket: SocketAddr,
    webtransport: SocketAddr,
}

impl Listening {
    pub fn dial(&self, route: Route) -> Dial {
        match route {
            Route::WebSocket => Dial {
                endpoint: websocket_url(self.websocket.port()),
                routes: None,
            },
            Route::WebTransport => Dial {
                endpoint: websocket_url(closed_tcp_port()),
                routes: Some(routes_to(self.webtransport)),
            },
        }
    }
}

fn websocket_url(port: u16) -> WebSocketEndpoint {
    WebSocketEndpoint::parse(&format!("ws://127.0.0.1:{port}/a4")).expect("a WebSocket URL")
}

/// Every server this test dials is the one WebTransport address; the WebSocket URL it is known
/// by is closed.
fn routes_to(webtransport: SocketAddr) -> WebTransportRoutes {
    WebTransportRoutes::new(
        move |_: &WebSocketEndpoint| {
            WebTransportEndpoint::parse(&format!("https://{webtransport}/a4")).ok()
        },
        HEAD_START,
        TIMINGS,
    )
}

fn closed_tcp_port() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("a loopback port");
    listener.local_addr().expect("its address").port()
}

fn free_udp_port() -> u16 {
    let socket = UdpSocket::bind("127.0.0.1:0").expect("a loopback UDP port");
    socket.local_addr().expect("its address").port()
}

/// The server's WebTransport identity: a self-signed certificate for this run only.
fn listen(addr: SocketAddr) -> WebTransportListen {
    let cert = rcgen::generate_simple_self_signed(vec!["127.0.0.1".to_string()]).expect("cert");
    WebTransportListen {
        addr,
        certificate_chain_der: vec![cert.cert.der().to_vec()],
        private_key_pkcs8_der: cert.signing_key.serialize_der(),
        timings: TIMINGS,
    }
}

/// Runs `kernel` as a server with a WebSocket and a WebTransport listener beside its TCP one.
pub fn serve<K: NetKernel<StackedRatchet> + 'static>(kernel: K) -> Listening {
    let websocket = TcpListener::bind("127.0.0.1:0").expect("a WebSocket port");
    websocket.set_nonblocking(true).expect("nonblocking");
    let websocket_addr = websocket.local_addr().expect("its address");
    let webtransport = SocketAddr::from(([127, 0, 0, 1], free_udp_port()));
    let (server, _tcp) = common::server_test_node_skip_cert_verification(kernel, |builder| {
        let _ = builder
            .with_bound_websocket_listener(websocket)
            .with_webtransport_listener(listen(webtransport));
    });
    tokio::spawn(server);
    Listening {
        websocket: websocket_addr,
        webtransport,
    }
}

/// A signed-in session's channel, held open until `close` is sent.
pub struct Signed {
    pub device: DeviceId,
    pub channel: PeerChannel<StackedRatchet>,
    pub close: oneshot::Sender<()>,
    pub node: ClientNode,
}

impl Signed {
    pub fn into_session(self) -> Session {
        Session {
            path: path_of(self.channel),
            device: self.device,
            close: self.close,
            node: self.node,
        }
    }
}

/// Registers `user` (when `register`) and signs in over `dial`, as the agent does: by the
/// server's WebSocket URL, which the client's routes may answer over WebTransport.
pub async fn sign_in_over(dial: &Dial, run: &Run, user: &str, register: bool) -> Signed {
    let (hand_tx, hand_rx) = oneshot::channel();
    let (close, closed) = oneshot::channel::<()>();
    let (endpoint, name) = (dial.endpoint.clone(), user.to_string());
    let kernel = RemoteKernel::new(move |remote: NodeRemote<StackedRatchet>| async move {
        let signed = async {
            if register {
                remote
                    .register_to_endpoint(
                        endpoint,
                        name.as_str(),
                        name.as_str(),
                        PASSWORD,
                        default_session_security_settings(),
                        None,
                        common::TEST_SERVER_CERTIFICATE,
                    )
                    .await?;
            }
            let auth = AuthenticationRequest::credentialed(name, PASSWORD);
            remote
                .connect_with_defaults(auth, common::TEST_SERVER_CERTIFICATE)
                .await
        };
        let mut conn = match signed.await {
            Ok(conn) => conn,
            Err(err) => {
                let _ = hand_tx.send(Err(format!("{err:?}")));
                return Err(err);
            }
        };
        let channel = conn.take_channel().expect("channel");
        let _ = hand_tx.send(Ok((conn.cid, conn.device, channel)));
        let _ = closed.await;
        conn.disconnect().await?;
        conn.remote.shutdown_kernel().await
    });
    let node = run.client(kernel, user, dial.routes.clone());
    let (cid, device, channel) = match hand_rx.await.expect("the client node ran") {
        Ok(signed) => signed,
        Err(err) => panic!("{user} could not sign in: {err}"),
    };
    Signed {
        device: DeviceId {
            cid: Cid(cid),
            device,
        },
        channel,
        close,
        node,
    }
}
