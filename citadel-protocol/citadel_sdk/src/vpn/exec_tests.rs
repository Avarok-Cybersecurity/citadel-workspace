//! The exit against a real client pipeline, both in memory: `open` and `read` on one side,
//! `exec` on the other, and an egress that answers every request from its destination.

use super::mem::{sink, source, v4, wishes, MemSink, Source};
use super::{exec, open, read, ClientStream, Ended, ExecPolicy};
use citadel_io::tokio;
use citadel_types::proto::volunteer::{Bound, ResourceLimit};
use citadel_vpn::{Audience, IpNet, Packet, RecordsOffer, ServerOffer, Serves, Standing, VPN_MTU};
use futures::channel::mpsc::{unbounded, UnboundedReceiver};
use futures::StreamExt;

pub(super) fn offer() -> ServerOffer {
    ServerOffer {
        label: "test exit".into(),
        region: None,
        serves: Serves::Internet,
        v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 16).unwrap()),
        v6_prefix: None,
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        mtu: VPN_MTU,
        records: RecordsOffer { on: false, days: 9 },
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Workspace,
    }
}

/// An egress whose requests come out of the returned receiver, and whose responses the test
/// feeds.
pub(super) struct Egress(pub(super) MemSink, pub(super) Source);

impl citadel_vpn::Serve for Egress {
    type Requests = MemSink;
    type Responses = Source;
    fn split(self) -> (MemSink, Source) {
        (self.0, self.1)
    }
}

const SITE: [u8; 4] = [93, 184, 216, 34];

#[tokio::test]
async fn a_client_opens_sends_and_hears_back_and_spoofing_never_reaches_the_egress() {
    let (to_exit_tx, exit_in) = unbounded::<Packet>();
    let (exit_out, from_exit) = unbounded::<Packet>();
    let (requests, mut egress_saw): (MemSink, UnboundedReceiver<Packet>) = sink(usize::MAX);
    let (respond, responses) = source();
    let (join, clients) = unbounded();
    let client_sink = MemSink {
        tx: exit_out,
        budget: Ok(1200),
    };
    join.unbounded_send(ClientStream {
        cid: 7,
        standing: Standing::Served,
        source: exit_in.map(Ok),
        sink: client_sink,
    })
    .unwrap();
    let policy = ExecPolicy {
        offer: offer(),
        block_internal: true,
        open: Default::default(),
        records_by_default: Box::pin(futures::stream::pending()),
    };
    let _exit = tokio::spawn(exec(
        clients,
        Egress(requests, responses),
        policy,
        super::exec_records_tests::recording(0).0,
    ));

    // The client's ends: what the exit sends arrives as its source.
    let client_source = from_exit.map(Ok);
    let client_to_exit = MemSink {
        tx: to_exit_tx.clone(),
        budget: Ok(1200),
    };
    let mut citadel = (client_source, client_to_exit);
    let grant = open(&mut citadel, wishes()).await.unwrap();
    let (me, _) = grant.v4.unwrap();
    let me = me.octets();

    let (os_in, os_source) = source();
    let (os_sink, mut to_os) = sink(usize::MAX);
    let run = tokio::spawn(read((os_source, os_sink), citadel, wishes(), grant));
    os_in.unbounded_send(Ok(v4(me, SITE, 1280))).unwrap();
    assert_eq!(egress_saw.next().await.unwrap(), v4(me, SITE, 1280));

    // Spoofed straight onto the stream, past the client's own check: the exit drops it.
    let spoofed = citadel_vpn::Frame::Packet(v4([10, 77, 0, 99], SITE, 60).0.freeze());
    to_exit_tx
        .unbounded_send(super::mem::framed(&spoofed).unwrap())
        .unwrap();
    os_in.unbounded_send(Ok(v4(me, [1, 1, 1, 1], 60))).unwrap();
    assert_eq!(
        egress_saw.next().await.unwrap(),
        v4(me, [1, 1, 1, 1], 60),
        "the spoofed one never came"
    );

    respond.unbounded_send(Ok(v4(SITE, me, 1280))).unwrap();
    assert_eq!(to_os.next().await.unwrap(), v4(SITE, me, 1280));
    drop(os_in);
    assert!(matches!(run.await.unwrap(), Ended::OsEnded));
}
