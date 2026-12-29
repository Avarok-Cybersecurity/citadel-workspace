//! Lending through a socket: the wire at the agent's end, the real lender over a recorded machine
//! at the helper's.

use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::time::Instant;

use citadel_vpn::IpNet;
use citadel_vpn_helper_client::fdpass::read_frame;
use citadel_vpn_helper_client::wire::decode;

use super::*;
use crate::core::route::Row;
use crate::core::share::tests::on;
use crate::core::share::EXIT_DEVICE;
use crate::fake_share::FakeShare;

const WAIT: Duration = Duration::from_secs(5);

struct Rig {
    ground: FakeShare,
    lending: Lending,
}

fn caller() -> (UnixStream, Caller) {
    let (agent, sock) = UnixStream::pair().unwrap();
    for end in [&agent, &sock] {
        end.set_read_timeout(Some(WAIT)).unwrap();
    }
    let caller = Caller {
        sock,
        person: 1000,
        who: "an agent".into(),
        greeted: false,
        heard: Instant::now(),
    };
    (agent, caller)
}

fn say(agent: &UnixStream, ask: ShareAsk) {
    let protocol = HELPER_PROTOCOL;
    write_frame(agent, &encode(&Request::Share { protocol, ask }), None).unwrap();
}

fn heard(agent: &UnixStream) -> (Response, Vec<OwnedFd>) {
    let (body, fds) = read_frame(agent).unwrap();
    (decode(&body).unwrap(), fds)
}

fn not(why: CannotShare) -> Response {
    Response::Share(ShareSays::Not(why))
}

impl Rig {
    fn new() -> Self {
        let ground = FakeShare::new();
        let lender = Lender::start(ground.clone(), ground.clone());
        let lending = Lending::new(Box::new(lender));
        Self { ground, lending }
    }

    /// `ask` as a connection's first word: its answer, and the connection if it is given back.
    fn first(&mut self, ask: ShareAsk) -> (UnixStream, Option<Caller>, Response, Vec<OwnedFd>) {
        let (agent, mut caller) = caller();
        say(&agent, ask);
        let Request::Share { protocol, ask } = caller.read().unwrap() else {
            panic!("another request");
        };
        let nobody = ClientHas::default();
        let back = self.lending.asked(caller, protocol, ask, &nobody);
        let (response, fds) = heard(&agent);
        (agent, back, response, fds)
    }

    fn lent(&mut self) -> UnixStream {
        let (agent, back, response, fds) = self.first(ShareAsk::On(on()));
        let device = EXIT_DEVICE.to_owned();
        assert_eq!(response, Response::Share(ShareSays::On { device }));
        assert!(back.is_none() && fds.len() == 1 && self.lending.socket().is_some());
        assert!(self.up());
        agent
    }

    fn hear(&mut self) {
        self.lending.hear(&ClientHas::default());
    }

    fn up(&self) -> bool {
        self.ground.with(|g| g.there.contains("device"))
    }

    fn down(&self) -> bool {
        self.lending.socket().is_none() && self.ground.snapshot() == Default::default()
    }
}

#[test]
fn asking_whether_it_can_changes_nothing_and_keeps_the_connection() {
    let mut rig = Rig::new();
    let (_agent, back, response, _) = rig.first(ShareAsk::Can);
    assert_eq!(response, Response::Share(ShareSays::Can));
    assert!(back.is_some() && rig.down());
    rig.ground.with(|g| g.forbids = true);
    let (_agent, _, response, _) = rig.first(ShareAsk::Can);
    assert_eq!(response, not(CannotShare::FirewallForbids));
}

#[test]
fn an_agent_of_another_version_is_told_to_update() {
    let mut rig = Rig::new();
    let (agent, caller) = caller();
    let on = ShareAsk::On(on());
    let back = rig.lending.asked(caller, 3, on, &ClientHas::default());
    let helper = HELPER_PROTOCOL;
    assert_eq!(heard(&agent).0, Response::Update { helper });
    assert!(back.is_some() && rig.down());
}

/// What ends the holder's connection ends the exit: its close, words that are no request, a
/// request an exit does not take, half a sentence.
#[test]
fn an_exit_ends_with_the_connection_that_holds_it_however_that_ends() {
    let ends: [fn(&UnixStream); 4] = [
        |agent| agent.shutdown(Shutdown::Both).unwrap(),
        |agent| write_frame(agent, &[0, 0, 0, 1, 255], None).unwrap(),
        |agent| write_frame(agent, &encode(&Request::Alive), None).unwrap(),
        |agent| write_frame(agent, &[0, 0], None).unwrap(),
    ];
    for (which, end) in ends.into_iter().enumerate() {
        let mut rig = Rig::new();
        let agent = rig.lent();
        end(&agent);
        let started = Instant::now();
        rig.hear();
        assert!(rig.down(), "end {which}");
        assert!(started.elapsed() < WAIT / 2, "end {which} held the loop up");
    }
}

/// The agent went before it had the device: nothing stays that nobody holds.
#[test]
fn an_exit_whose_agent_is_gone_before_it_heard_is_taken_down() {
    let mut rig = Rig::new();
    let (agent, caller) = caller();
    agent.shutdown(Shutdown::Both).unwrap();
    drop(agent);
    let on = ShareAsk::On(on());
    let back = rig
        .lending
        .asked(caller, HELPER_PROTOCOL, on, &ClientHas::default());
    assert!(back.is_none() && rig.down());
}

#[test]
fn another_connection_neither_changes_nor_ends_nor_doubles_an_exit() {
    let mut rig = Rig::new();
    let holder = rig.lent();
    let before = rig.ground.snapshot();
    let own = vec![];
    for (ask, why) in [
        (ShareAsk::On(on()), CannotShare::AlreadyShared),
        (ShareAsk::Can, CannotShare::AlreadyShared),
        (ShareAsk::Networks { own }, CannotShare::Failed),
        (ShareAsk::Off, CannotShare::Failed),
    ] {
        assert_eq!(rig.first(ask).2, not(why));
        assert_eq!(rig.ground.snapshot(), before);
    }
    say(&holder, ShareAsk::On(on()));
    rig.hear();
    assert_eq!(heard(&holder).0, not(CannotShare::AlreadyShared));
    say(&holder, ShareAsk::Off);
    rig.hear();
    assert_eq!(heard(&holder).0, Response::Share(ShareSays::Off));
    assert!(rig.down());
}

#[test]
fn the_holder_names_its_networks_and_too_many_end_the_exit() {
    let mut rig = Rig::new();
    let holder = rig.lent();
    let net = |i: u8| IpNet::host(std::net::Ipv4Addr::new(198, 51, 100, i).into());
    say(&holder, ShareAsk::Networks { own: vec![net(9)] });
    rig.hear();
    assert_eq!(heard(&holder).0, Response::Share(ShareSays::Heard));
    let table = rig.ground.with(|g| g.table.clone()).unwrap();
    assert!(table.contains("198.51.100.9/32"), "{table}");
    let own = (0..100).map(net).collect();
    say(&holder, ShareAsk::Networks { own });
    rig.hear();
    assert!(matches!(
        heard(&holder).0,
        Response::Share(ShareSays::Not(CannotShare::Refused(_)))
    ));
    assert!(rig.down());
}

#[test]
fn the_holder_is_told_why_its_exit_ended() {
    let mut rig = Rig::new();
    let holder = rig.lent();
    rig.lending.tick(&ClientHas::default());
    assert!(rig.up() && rig.lending.socket().is_some(), "both stay");
    let taken = Row {
        net: on().rules.v4_pool.unwrap(),
        dev: "eth1".into(),
    };
    rig.ground.with(|g| g.rows.push(taken));
    rig.lending.tick(&ClientHas::default());
    assert_eq!(heard(&holder).0, not(CannotShare::Overlap));
    assert!(rig.down());
}
