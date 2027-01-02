//! An exit on an egress somebody else holds: the clients are served while the holder is asked, and
//! what it finds ends the exit.

use super::*;
use crate::vpn::exec_tests::{offer, Egress};
use crate::vpn::exit_config::tests::a_role;
use crate::vpn::mem::{framed, sink, source, unframe, v4, MemSink, Source, ASK};
use crate::vpn::ThisMachine;
use citadel_io::tokio::{self, sync::mpsc};
use citadel_vpn::{Frame, Standing};
use futures::StreamExt;

const SOON: Duration = Duration::from_secs(5);

/// Says each look, and what it is told of the machine; `gone` is found at that look.
struct Holder {
    looks: mpsc::UnboundedSender<OwnNetworks>,
    gone: bool,
}

impl ExitHold for Holder {
    fn look(&mut self, own: Option<OwnNetworks>) -> BoxFuture<'_, io::Result<()>> {
        Box::pin(async move {
            self.looks.send(own.expect("readable")).unwrap();
            match self.gone {
                true => Err(io::Error::other("the helper went")),
                false => futures::future::pending().await,
            }
        })
    }
}

fn setup() -> ExitSetup {
    ExitSetup {
        rules: a_role().rules,
        mtu: citadel_vpn::VPN_MTU,
        profile: Performance::Balanced,
        policy: ExecPolicy {
            offer: offer(),
            block_internal: true,
            open: Default::default(),
            records_by_default: Box::pin(futures::stream::pending()),
        },
        recording: crate::vpn::exec_records_tests::recording(0).0,
        own: Box::new(ThisMachine),
    }
}

#[tokio::test]
async fn clients_are_served_while_the_holder_takes_its_time() {
    let (looks, mut looked) = mpsc::unbounded_channel();
    let (requests, mut went) = sink(usize::MAX);
    let (_respond, responses) = source();
    let (says, from) = source();
    let (to, mut hears) = sink(1200);
    let client = ClientStream {
        cid: 7,
        standing: Standing::Served,
        source: from,
        sink: to,
    };
    let clients = futures::stream::iter([client]).chain(futures::stream::pending());
    let hold = Holder { looks, gone: false };
    let egress = Egress(requests, responses);
    let exit = tokio::spawn(serve_held(setup(), egress, hold, clients));
    let own = tokio::time::timeout(SOON, looked.recv()).await.unwrap();
    assert_eq!(own.unwrap(), ThisMachine.own().unwrap());
    says.unbounded_send(framed(&Frame::Ask(ASK))).unwrap();
    let granted = tokio::time::timeout(SOON, hears.next()).await.unwrap();
    let Frame::Grant(grant) = unframe(granted.unwrap()) else {
        panic!("not granted");
    };
    let packet = v4(grant.v4.unwrap().0.octets(), [93, 184, 216, 34], 60);
    says.unbounded_send(framed(&Frame::Packet(packet.0.clone().freeze())))
        .unwrap();
    let out = tokio::time::timeout(SOON, went.next()).await.unwrap();
    assert_eq!(out.unwrap(), packet);
    assert!(!exit.is_finished());
    exit.abort();
}

#[tokio::test]
async fn an_egress_its_holder_finds_gone_ends_the_exit() {
    let (looks, _looked) = mpsc::unbounded_channel();
    let (requests, _went) = sink(usize::MAX);
    let (_respond, responses) = source();
    let clients = futures::stream::pending::<ClientStream<Source, MemSink>>();
    let hold = Holder { looks, gone: true };
    let ended = serve_held(setup(), Egress(requests, responses), hold, clients);
    let ended = tokio::time::timeout(SOON, ended).await.unwrap();
    assert!(
        matches!(&ended, Ended::Io(why) if why.to_string() == "the helper went"),
        "{ended:?}"
    );
}
