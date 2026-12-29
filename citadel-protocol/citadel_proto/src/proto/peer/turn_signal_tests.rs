use super::*;
use crate::constants::PROTOCOL_VERSION;
use async_trait::async_trait;
use bytes::Bytes;
use citadel_io::tokio;
use std::collections::VecDeque;
use std::sync::Mutex;

/// A stream that reads back what was sent on it.
#[derive(Default)]
struct Loop(Mutex<VecDeque<Vec<u8>>>);

#[async_trait]
impl ReliableOrderedStreamToTarget for Loop {
    async fn send_to_peer(&self, input: &[u8]) -> io::Result<()> {
        self.0.lock().unwrap().push_back(input.to_vec());
        Ok(())
    }

    async fn recv(&self) -> io::Result<Bytes> {
        let frame = self.0.lock().unwrap().pop_front();
        frame
            .map(Bytes::from)
            .ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "nothing sent"))
    }
}

/// The enum every end before `RELAY_CLASS_SINCE` decodes, as it was.
#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
enum Older {
    Offer {
        relayed: SocketAddr,
        nonce: [u8; 16],
    },
    Unavailable(String),
    DialerReady {
        candidates: Vec<IpAddr>,
    },
    PermissionsReady,
    ProbeAcked,
    ListenerReady,
    DialerRelayed {
        relayed: SocketAddr,
    },
}

const AT: SocketAddr = SocketAddr::new(IpAddr::V4(std::net::Ipv4Addr::new(192, 0, 2, 7)), 3478);
const NONCE: [u8; 16] = [9; 16];

fn below_the_gate() -> Option<u32> {
    use embedded_semver::prelude::*;
    let (major, minor, patch) = RELAY_CLASS_SINCE;
    Some(
        Semver::new(major as _, minor as _, (patch - 1) as _)
            .to_u32()
            .unwrap(),
    )
}

fn offer(relay: Option<RelayClass>) -> RelaySignal {
    RelaySignal::Offer {
        relayed: AT,
        nonce: NONCE,
        relay,
    }
}

#[tokio::test]
async fn a_peer_at_the_gate_hears_whose_relay_each_allocation_is_on() {
    let wire = Loop::default();
    let signals = Signals::new(&wire, Some(*PROTOCOL_VERSION));
    for relay in [RelayClass::Ours, RelayClass::ThirdParty] {
        signals.send(offer(Some(relay))).await.unwrap();
        assert_eq!(signals.recv().await.unwrap(), offer(Some(relay)));
        let dialer = RelaySignal::DialerRelayed {
            relayed: AT,
            relay: Some(relay),
        };
        signals
            .send(RelaySignal::DialerRelayed {
                relayed: AT,
                relay: Some(relay),
            })
            .await
            .unwrap();
        assert_eq!(signals.recv().await.unwrap(), dialer);
    }
}

/// An older peer is sent only what it decodes, so the stage still runs with it; what it
/// allocates counts as nobody's, which is what an end reading its forms records.
#[tokio::test]
async fn an_older_peer_is_sent_the_forms_it_knows_and_says_nothing() {
    let wire = Loop::default();
    let to_older = Signals::new(&wire, below_the_gate());
    to_older.send(offer(Some(RelayClass::Ours))).await.unwrap();
    let decoded: Older = wire.recv_serialized().await.unwrap();
    assert_eq!(
        decoded,
        Older::Offer {
            relayed: AT,
            nonce: NONCE
        }
    );
    to_older
        .send(RelaySignal::DialerRelayed {
            relayed: AT,
            relay: Some(RelayClass::Ours),
        })
        .await
        .unwrap();
    let decoded: Older = wire.recv_serialized().await.unwrap();
    assert_eq!(decoded, Older::DialerRelayed { relayed: AT });

    wire.send_serialized(Older::Offer {
        relayed: AT,
        nonce: NONCE,
    })
    .await
    .unwrap();
    assert_eq!(to_older.recv().await.unwrap(), offer(None), "said nothing");
}

/// The forms every end reads keep their tags: an older end decodes them unchanged.
#[tokio::test]
async fn the_forms_every_end_reads_keep_their_bytes() {
    let wire = Loop::default();
    let signals = Signals::new(&wire, Some(*PROTOCOL_VERSION));
    let pairs = [
        (
            offer(None),
            Older::Offer {
                relayed: AT,
                nonce: NONCE,
            },
        ),
        (
            RelaySignal::Unavailable("none".into()),
            Older::Unavailable("none".into()),
        ),
        (
            RelaySignal::DialerReady {
                candidates: vec![AT.ip()],
            },
            Older::DialerReady {
                candidates: vec![AT.ip()],
            },
        ),
        (RelaySignal::PermissionsReady, Older::PermissionsReady),
        (RelaySignal::ProbeAcked, Older::ProbeAcked),
        (RelaySignal::ListenerReady, Older::ListenerReady),
        (
            RelaySignal::DialerRelayed {
                relayed: AT,
                relay: None,
            },
            Older::DialerRelayed { relayed: AT },
        ),
    ];
    for (signal, older) in pairs {
        signals.send(signal).await.unwrap();
        let decoded: Older = wire.recv_serialized().await.unwrap();
        assert_eq!(decoded, older);
    }
}
