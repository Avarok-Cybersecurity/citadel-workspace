//! While the machine's traffic is in a tunnel, the listed STUN servers hear nothing from this
//! node; the workspace's own relays still say its address.
#![cfg(unix)]

use std::io;
use std::net::{IpAddr, SocketAddr};
use std::os::fd::BorrowedFd;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::time::Duration;

use citadel_io::egress::{self, Egress, Made, Side, Use};
use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
use citadel_wire::nat_identification::NatType;
use citadel_wire::stun_servers::StunServers;
use citadel_wire::udp_traversal::turn_relay::TurnServerCredential;
use stun::message::{Message, BINDING_SUCCESS};
use stun::xoraddr::XorMappedAddress;

static TUNNEL: AtomicBool = AtomicBool::new(false);

struct Way;

impl Egress for Way {
    fn side(&self, _what: Option<Use>) -> Side {
        Side::Outside
    }
    fn making(&self, _side: Side, make: &mut dyn FnMut()) -> io::Result<()> {
        make();
        Ok(())
    }
    fn made(&self, _: BorrowedFd<'_>, _: Made) -> io::Result<()> {
        Ok(())
    }
    fn restricted(&self) -> bool {
        TUNNEL.load(SeqCst)
    }
    fn hides_address_of(&self, _session_cid: u64) -> bool {
        false
    }
    fn offers(&self, _what: Option<Use>, _address: IpAddr) -> bool {
        true
    }
}

const LISTED: &str = "203.0.113.1:1111";
const OWN: &str = "203.0.113.2:2222";

/// Answers every binding request with `mapped`, and counts them.
async fn answering(mapped: &str) -> (String, tokio::sync::watch::Receiver<u32>) {
    let mapped: SocketAddr = mapped.parse().unwrap();
    let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let at = server.local_addr().unwrap().to_string();
    let (asked, count) = tokio::sync::watch::channel(0);
    tokio::task::spawn(async move {
        let mut buf = [0u8; 256];
        loop {
            let (len, from) = server.recv_from(&mut buf).await.unwrap();
            let mut request = Message::new();
            request.raw = buf[..len].to_vec();
            request.decode().unwrap();
            asked.send_modify(|n| *n += 1);
            let mut answer = Message::new();
            answer.transaction_id = request.transaction_id;
            let said = XorMappedAddress {
                ip: mapped.ip(),
                port: mapped.port(),
            };
            answer
                .build(&[Box::new(BINDING_SUCCESS), Box::new(said)])
                .unwrap();
            server.send_to(&answer.raw, from).await.unwrap();
        }
    });
    (at, count)
}

#[tokio::test]
async fn the_listed_servers_are_asked_only_while_nothing_is_in_the_way() {
    egress::install(Box::new(Way)).unwrap();
    let (mut listed, mut heard) = (Vec::new(), Vec::new());
    for _ in 0..3 {
        let (at, count) = answering(LISTED).await;
        listed.push(at);
        heard.push(count);
    }
    let (own, _) = answering(OWN).await;
    let relay =
        TurnServerCredential::new(&format!("turn:{own}?transport=udp"), "u", "c", None).unwrap();
    let alone = StunServers::new(listed).unwrap();
    let with_relay = alone.clone().with_own_relays(&[relay]);
    let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let seen = |servers: StunServers| {
        let socket = &socket;
        async move { NatType::get_reflexive_addr(socket, &servers).await }
    };
    let asked = |heard: &[tokio::sync::watch::Receiver<u32>]| -> u32 {
        heard.iter().map(|count| *count.borrow()).sum()
    };

    assert_eq!(seen(with_relay.clone()).await, LISTED.parse().ok());
    for count in &mut heard {
        count.wait_for(|n| *n == 1).await.unwrap();
    }

    TUNNEL.store(true, SeqCst);
    assert_eq!(seen(with_relay).await, OWN.parse().ok());
    assert_eq!(seen(alone.clone()).await, None);
    let named = NatType::identify_timeout(Duration::from_secs(2), &alone).await;
    assert!(
        named.is_err(),
        "no server may be asked for a mapping: {named:?}"
    );
    assert_eq!(
        asked(&heard),
        3,
        "a listed server was asked behind the tunnel"
    );
}
