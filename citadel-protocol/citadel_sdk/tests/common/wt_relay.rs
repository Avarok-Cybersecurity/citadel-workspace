//! A UDP relay in front of a server's WebTransport listener, with a socket of its own toward the
//! server for each client flow, so one flow can be cut while the next one passes.
//! [`FlowRelay::sever`] silently drops every flow alive at the time, both ways, as a dead network
//! does: the QUIC connection on it hears nothing end.

use citadel_io::tokio::{self, net::UdpSocket};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

type Flows = Arc<Mutex<HashMap<SocketAddr, Flow>>>;

#[derive(Clone)]
struct Flow {
    back: Arc<UdpSocket>,
    dead: Arc<AtomicBool>,
}

#[derive(Clone)]
pub struct FlowRelay {
    pub addr: SocketAddr,
    flows: Flows,
}

impl FlowRelay {
    pub async fn start(to: SocketAddr) -> Self {
        let front = Arc::new(UdpSocket::bind("127.0.0.1:0").await.unwrap());
        let addr = front.local_addr().unwrap();
        let flows: Flows = Arc::default();
        let table = flows.clone();
        drop(tokio::spawn(async move {
            let mut buf = vec![0u8; 65536];
            while let Ok((n, from)) = front.recv_from(&mut buf).await {
                let flow = Self::flow(&table, &front, from, to).await;
                if !flow.dead.load(Ordering::SeqCst) {
                    let _ = flow.back.send(&buf[..n]).await;
                }
            }
        }));
        Self { addr, flows }
    }

    /// The flow for `from`, its return path spawned on first sight.
    async fn flow(table: &Flows, front: &Arc<UdpSocket>, from: SocketAddr, to: SocketAddr) -> Flow {
        if let Some(flow) = table.lock().unwrap().get(&from) {
            return flow.clone();
        }
        let back = Arc::new(UdpSocket::bind("127.0.0.1:0").await.unwrap());
        back.connect(to).await.unwrap();
        let flow = Flow {
            back: back.clone(),
            dead: Arc::default(),
        };
        table.lock().unwrap().insert(from, flow.clone());
        let (front, dead) = (front.clone(), flow.dead.clone());
        drop(tokio::spawn(async move {
            let mut buf = vec![0u8; 65536];
            while let Ok(n) = back.recv(&mut buf).await {
                if !dead.load(Ordering::SeqCst) {
                    let _ = front.send_to(&buf[..n], from).await;
                }
            }
        }));
        flow
    }

    /// Drops every flow alive now, both ways; flows that start later pass.
    pub fn sever(&self) {
        for flow in self.flows.lock().unwrap().values() {
            flow.dead.store(true, Ordering::SeqCst);
        }
    }

    pub fn flow_count(&self) -> usize {
        self.flows.lock().unwrap().len()
    }
}
