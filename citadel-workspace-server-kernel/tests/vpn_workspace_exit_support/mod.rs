//! The workspace-exit end-to-end test's pieces: the agents' start-up files (the renderer's own
//! sample), the exit's egress in memory, and the member's side of the tunnel as frames.
#![allow(dead_code)]

pub mod admin;
pub mod member_machine;
pub mod not_saved;
pub mod outage;
pub mod person;

use citadel_internal_service::vpn_startup::{
    parse, ExitEgress, ExitRole, ReadyExit, Role, Then, UnattendedVpn,
};
use citadel_internal_service_test_common::stored_agent::StoredAgent;
use citadel_sdk::prelude::SecBuffer;
use citadel_sdk::vpn::citadel_vpn::{CloseReason, Frame};
use citadel_sdk::vpn::{exec, Packet, Serve, ThisMachine, VpnPacketSink, VpnPacketSource};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::{SinkExt, StreamExt};
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// The exit's start-up file as deploy/turn/render-vpn-proof.mjs writes it for a workspace audience.
const EXIT_SAMPLE: &str =
    include_str!("../../../deploy/turn/test/vpn-proof-startup-exit-workspace.toml");

pub fn password(username: &str) -> SecBuffer {
    SecBuffer::from(format!("secret of {username}").into_bytes())
}

/// The rendered exit file, signing `username` in at `server`, restating every `restate` seconds
/// (a verdict good for two), its traffic leaving by `egress`.
pub fn exit_file(
    server: SocketAddr,
    username: &str,
    restate: u64,
    egress: MemoryEgress,
) -> UnattendedVpn {
    let text = EXIT_SAMPLE
        .replace("proof.staging.example.net:12349", &server.to_string())
        .replace("vpnproof-turn1", username)
        .replace(
            "restate_every_secs = 300",
            &format!("restate_every_secs = {restate}"),
        );
    let startup = parse(&text).expect("the rendered exit file parses");
    assert!(matches!(startup.role, Role::Exit(_)));
    UnattendedVpn {
        startup,
        password: password(username),
        egress: Arc::new(egress),
        then: Then::Run,
        ended: Arc::new(|_| {}),
    }
}

/// The exit's egress with its device and firewall replaced by memory (both are the root jobs'):
/// what the exit sends out arrives in [`MemoryEgress::sent`]. Everything before them is the
/// shipped exit.
#[derive(Clone, Default)]
pub struct MemoryEgress {
    out: Arc<Mutex<Option<UnboundedSender<Packet>>>>,
    sent: Arc<Mutex<Option<UnboundedReceiver<Packet>>>>,
    /// What comes back from the internet: nothing, held open so the egress never ends.
    back: Arc<Mutex<Vec<UnboundedSender<io::Result<Packet>>>>>,
}

struct Served<A, B>(A, B);

impl<A: citadel_sdk::vpn::PacketSink, B: citadel_sdk::vpn::PacketSource> Serve for Served<A, B> {
    type Requests = A;
    type Responses = B;
    fn split(self) -> (A, B) {
        (self.0, self.1)
    }
}

impl ExitEgress for MemoryEgress {
    fn ready(&self, exit: &ExitRole) -> Result<ReadyExit, String> {
        let (out, sent) = unbounded();
        *self.out.lock().expect("out") = Some(out.clone());
        *self.sent.lock().expect("sent") = Some(sent);
        let (back, responses) = unbounded();
        self.back.lock().expect("back").push(back);
        let requests = out.sink_map_err(io::Error::other);
        let exit = exit.clone();
        Ok(Box::new(move |audience, recording, clients| {
            let setup = exit.setup(
                audience,
                Duration::from_secs(5),
                recording,
                Box::new(ThisMachine {
                    seen_as: Arc::new(Vec::new),
                }),
            );
            Box::pin(async move {
                let serve = Served(requests, responses);
                Ok(exec(clients, serve, setup.policy, setup.recording).await)
            })
        }))
    }
}

impl MemoryEgress {
    /// The next packet the exit sent out.
    pub async fn next_sent(&self) -> Packet {
        let mut sent = self
            .sent
            .lock()
            .expect("sent")
            .take()
            .expect("the exit is ready");
        let packet = sent.next().await.expect("the egress is open");
        *self.sent.lock().expect("sent") = Some(sent);
        packet
    }
}

/// The session `username` holds on `service`, once it does.
pub fn cid_of(service: &StoredAgent, username: &str) -> Option<u64> {
    let sessions = service.server_connection_map.read();
    sessions
        .iter()
        .find(|(_, conn)| conn.username == username)
        .map(|(cid, _)| *cid)
}

/// The VPN ends session `me` holds to `peer`, once it does.
pub async fn ends_to(
    service: &StoredAgent,
    me: &str,
    peer: u64,
) -> (VpnPacketSource, VpnPacketSink) {
    loop {
        if let Some(mine) = cid_of(service, me) {
            if let Some(pair) = service.take_vpn_datagrams_of(mine, peer) {
                return pair;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// `username`'s session on `service`, waited for.
pub async fn session_of(service: &StoredAgent, username: &str) -> u64 {
    loop {
        if let Some(cid) = cid_of(service, username) {
            return cid;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Why the exit closed the tunnel: the next close frame, skipping every other. `None` when the
/// connection's VPN ends end first.
pub async fn closed(source: &mut VpnPacketSource) -> Option<CloseReason> {
    while let Some(packet) = source.next().await {
        let Ok(packet) = packet else { return None };
        if let Ok(Frame::Close(reason)) = Frame::decode(packet.0.freeze()) {
            return Some(reason);
        }
    }
    None
}

/// A UDP packet from `src` to 1.1.1.1:443, as a frame the member sends.
pub fn udp_from(src: Ipv4Addr) -> Packet {
    let p = udp_packet(src);
    let frame = Frame::Packet(Packet(p.as_slice().into()).0.freeze()).encode();
    Packet(frame.as_ref().into())
}

/// A UDP packet from `src` to 1.1.1.1:443, as an application on the member's machine sends it.
pub fn udp_packet(src: Ipv4Addr) -> Vec<u8> {
    let mut p = vec![0u8; 32];
    p[0] = 0x45;
    p[2..4].copy_from_slice(&32u16.to_be_bytes());
    p[8] = 64;
    p[9] = 17;
    p[12..16].copy_from_slice(&src.octets());
    p[16..20].copy_from_slice(&[1, 1, 1, 1]);
    p[20..22].copy_from_slice(&40000u16.to_be_bytes());
    p[22..24].copy_from_slice(&443u16.to_be_bytes());
    p[24..26].copy_from_slice(&12u16.to_be_bytes());
    p[28..32].copy_from_slice(b"ping");
    p
}
