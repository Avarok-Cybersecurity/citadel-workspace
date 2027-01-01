//! A second caller of the service while an agent is connected (feature `fake-os`): it may turn the
//! VPN off, whatever the first one does, and is told `Busy` for anything else.
#![cfg(all(unix, feature = "fake-os"))]

use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

use citadel_vpn::{ClientChoices, Grant, IpNet, OnAgentGone, SendThrough};
use citadel_vpn_helper::server::fake_os::{serve, FakeMachine};
use citadel_vpn_helper_client::{
    allow_on, connect_in_turn, end_heard, keep_off, HelperClient, HelperError, Notice, Refusal, Why,
};

const WAIT: Duration = Duration::from_secs(10);

struct Helper {
    dir: PathBuf,
    machine: FakeMachine,
}

impl Drop for Helper {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn helper(name: &str) -> Helper {
    let dir = std::env::temp_dir().join(format!("cvh-beside-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    for part in ["run", "journal"] {
        let mut private = std::fs::DirBuilder::new();
        private.recursive(true).mode(0o700);
        private.create(dir.join(part)).unwrap();
    }
    let machine = FakeMachine::default();
    let (at, served) = (dir.clone(), machine.clone());
    std::thread::spawn(move || serve(&at.join("run/s"), &at.join("journal"), &served));
    Helper { dir, machine }
}

impl Helper {
    fn socket(&self) -> PathBuf {
        self.dir.join("run/s")
    }

    /// An agent that blocks and then says nothing more.
    fn blocked(&self) -> HelperClient {
        let mut agent = connect(&self.socket());
        let carrier = "203.0.113.7".parse().unwrap();
        drop(agent.apply(7, &plan(), vec![carrier]).unwrap());
        agent.hold().unwrap();
        assert!(self.machine.recorded().rules.is_some());
        agent
    }
}

fn connect(socket: &Path) -> HelperClient {
    (0..100)
        .find_map(|_| {
            HelperClient::connect(socket, WAIT).ok().or_else(|| {
                std::thread::sleep(Duration::from_millis(50));
                None
            })
        })
        .expect("the helper answers")
}

fn plan() -> citadel_vpn::Plan {
    let everything = IpNet::new("0.0.0.0".parse().unwrap(), 0).unwrap();
    let grant = Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: None,
        routes: vec![everything],
        resolvers: vec!["10.77.0.1".parse().unwrap()],
        mtu: citadel_vpn::VPN_MTU,
        round: 0,
        records: citadel_vpn::Records::Counts,
    };
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: false,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    };
    citadel_vpn::plan(&grant, &choices, &[]).unwrap()
}

#[test]
fn a_person_turns_it_off_beside_an_agent_that_says_nothing_and_that_agent_hears_of_it() {
    let helper = helper("off");
    let mut agent = helper.blocked();
    assert_eq!(agent.take_notice().unwrap(), None);
    HelperClient::stop_any_version(&helper.socket(), WAIT).unwrap();
    assert_eq!(helper.machine.recorded().rules, None);
    let Notice::Ended(ended) = agent.next_notice().unwrap() else {
        panic!("another notice");
    };
    assert_eq!((ended.tunnel, ended.why), (7, Why::TurnedOff));
    assert!(agent.next_notice().is_err(), "its connection is closed");
    // An agent that did not read it hears it when it is back, until it says so.
    let back = connect(&helper.socket());
    assert!(!back.found_a_block());
    assert_eq!(back.ended().unwrap().why, Why::TurnedOff);
    drop(back);
    end_heard(&helper.socket(), WAIT, 7).unwrap();
    assert_eq!(connect(&helper.socket()).ended(), None);
}

/// With an agent connected and with none.
#[test]
fn it_can_be_allowed_on_again_beside_an_agent() {
    for connected in [true, false] {
        let helper = helper(if connected { "on" } else { "on-alone" });
        drop(helper.blocked());
        HelperClient::stop_any_version(&helper.socket(), WAIT).unwrap();
        let agent = connected.then(|| connect(&helper.socket()));
        allow_on(&helper.socket(), WAIT).unwrap();
        drop(agent);
        assert_eq!(connect(&helper.socket()).ended(), None);
    }
}

/// Control for the test above: only `Stop` is taken beside an agent.
#[test]
fn anything_else_beside_an_agent_is_busy_and_changes_nothing() {
    let helper = helper("busy");
    let mut agent = helper.blocked();
    let before = helper.machine.recorded();
    let second = HelperClient::connect(&helper.socket(), WAIT);
    assert!(
        matches!(second, Err(HelperError::Refused(Refusal::Busy))),
        "{second:?}"
    );
    assert_eq!(helper.machine.recorded(), before);
    agent.alive().unwrap();
}

/// Whoever asks the helper a question is its agent for a moment. A tunnel that starts just then
/// waits for that to end; behind an agent that stays it is told so.
#[test]
fn a_tunnel_waits_for_a_question_to_end_and_not_for_an_agent_that_stays() {
    let helper = helper("in-turn");
    let question = connect(&helper.socket());
    let ends = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(200));
        drop(question);
    });
    let mut agent = connect_in_turn(&helper.socket(), WAIT, WAIT).unwrap();
    ends.join().unwrap();
    let carrier = "203.0.113.7".parse().unwrap();
    drop(agent.apply(7, &plan(), vec![carrier]).unwrap());
    let second = connect_in_turn(&helper.socket(), WAIT, Duration::from_millis(200));
    assert!(
        matches!(second, Err(HelperError::Refused(Refusal::Busy))),
        "{second:?}"
    );
    agent.alive().unwrap();
}

/// One that connects and says nothing does not stand in the way of the one that asks.
#[test]
fn a_silent_caller_does_not_hold_up_the_one_that_turns_it_off() {
    let helper = helper("queue");
    let _agent = helper.blocked();
    let silent: Vec<_> = (0..3)
        .map(|_| std::os::unix::net::UnixStream::connect(helper.socket()).unwrap())
        .collect();
    HelperClient::stop_any_version(&helper.socket(), WAIT).unwrap();
    assert_eq!(helper.machine.recorded().rules, None);
    drop(silent);
}

/// The file the helper writes the note through cannot be made: the VPN is off, and the answer says a
/// restart would not know. Asked beside an agent that is connected.
#[test]
fn a_note_that_cannot_be_written_is_said_not_to_be_on_disk_until_it_is() {
    let helper = helper("note");
    let (agent, socket) = (helper.blocked(), helper.socket());
    let refused = keep_off(&socket, WAIT);
    assert!(
        matches!(refused, Err(HelperError::Refused(Refusal::StillOn))),
        "{refused:?}"
    );
    let in_its_place = helper.dir.join("journal/record.tmp");
    std::fs::create_dir(&in_its_place).unwrap();
    HelperClient::stop_any_version(&socket, WAIT).unwrap();
    assert_eq!(helper.machine.recorded().rules, None);
    drop(agent);
    assert!(!keep_off(&socket, WAIT).unwrap());
    let back = connect(&socket);
    let ended = back.ended().unwrap();
    assert_eq!((ended.why, ended.on_disk), (Why::TurnedOff, false));
    std::fs::remove_dir(&in_its_place).unwrap();
    assert!(keep_off(&socket, WAIT).unwrap());
    drop(back);
    assert!(connect(&socket).ended().unwrap().on_disk);
}
