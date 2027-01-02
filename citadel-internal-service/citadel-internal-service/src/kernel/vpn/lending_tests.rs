//! An exit on a helper's device, through the SDK's real host: the helper's end of the socket is the
//! test's, and its device one end of a socket pair.

use std::os::fd::AsFd;
use std::os::unix::net::{UnixDatagram, UnixListener, UnixStream};

use citadel_sdk::vpn::citadel_vpn::IpNet;
#[cfg(not(target_os = "linux"))]
use citadel_sdk::vpn::{
    citadel_vpn::{Audience, CloseReason},
    ConnectionFiles, ExitHost,
};
use citadel_vpn_helper_client::fdpass::{read_frame, write_frame};
use citadel_vpn_helper_client::wire::{decode, encode, Request, Response};
use citadel_vpn_helper_client::{ShareAsk, ShareSays};

use super::*;
use crate::kernel::vpn::startup::parse;

const EXIT: &str = include_str!("../../../../../deploy/turn/test/vpn-proof-startup-exit.toml");
const SOON: Duration = Duration::from_secs(5);

fn role() -> ExitRole {
    let role = parse(EXIT).unwrap().exit.unwrap();
    ExitRole {
        machine: None,
        ..role
    }
}

/// A machine whose networks the test sets.
#[derive(Clone, Default)]
struct Nets(std::sync::Arc<Mutex<Vec<IpNet>>>);

impl MachineNetworks for Nets {
    fn own(&self) -> io::Result<OwnNetworks> {
        Ok(OwnNetworks::new(&self.0.lock()))
    }
}

struct Helper {
    socket: PathBuf,
    listener: UnixListener,
}

impl Helper {
    fn new(name: &str) -> Self {
        let file = format!("cis-lend-{name}-{}.sock", std::process::id());
        let socket = std::env::temp_dir().join(file);
        let _left = std::fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket).unwrap();
        Self { socket, listener }
    }

    /// The next caller's first word is answered with `says`, and `device` with it.
    async fn answers(
        &self,
        says: ShareSays,
        device: Option<UnixDatagram>,
    ) -> (UnixStream, ShareAsk) {
        let listener = self.listener.try_clone().unwrap();
        let answer = move || {
            let (agent, _) = listener.accept().unwrap();
            agent.set_read_timeout(Some(SOON)).unwrap();
            let ask = asks(&agent).expect("it asks");
            let fd = device.as_ref().map(|d| d.as_fd());
            write_frame(&agent, &encode(&Response::Share(says)), fd).unwrap();
            (agent, ask)
        };
        tokio::task::spawn_blocking(answer).await.unwrap()
    }

    /// The exit of `role` opened, with the helper's end of its connection and of its device.
    async fn opens(&self, own: &Nets) -> (HelperExit, UnixStream, UnixDatagram, ShareAsk) {
        let (agents, helpers) = UnixDatagram::pair().unwrap();
        // macOS may shut a Unix socket for good that is only on its way in a message, so this
        // end is kept until the agent has its own. A real device is no Unix socket.
        let _until_it_arrived = agents.try_clone().unwrap();
        let device = "citlend0".into();
        let role = role();
        let (exit, (agent, asked)) = tokio::join!(
            HelperExit::open(Some(self.socket.clone()), &role, own),
            self.answers(ShareSays::On { device }, Some(agents)),
        );
        (exit.unwrap(), agent, helpers, asked)
    }
}

impl Drop for Helper {
    fn drop(&mut self) {
        let _gone = std::fs::remove_file(&self.socket);
    }
}

/// What the agent asks next; `None` once it ended the connection.
fn asks(agent: &UnixStream) -> Option<ShareAsk> {
    match read_frame(agent) {
        Ok((body, _)) => match decode(&body).unwrap() {
            Request::Share { ask, .. } => Some(ask),
            other => panic!("{other:?}"),
        },
        Err(end) if end.kind() == io::ErrorKind::UnexpectedEof => None,
        Err(why) => panic!("{why}"),
    }
}

#[cfg(not(target_os = "linux"))]
fn says(agent: &UnixStream, says: ShareSays) {
    write_frame(agent, &encode(&Response::Share(says)), None).unwrap();
}

#[cfg(not(target_os = "linux"))]
fn files() -> Box<ConnectionFiles> {
    Box::new(ConnectionFiles::in_folder(None))
}

/// Not on Linux, where only a TUN device is adopted and opening one needs root.
#[cfg(not(target_os = "linux"))]
#[tokio::test(flavor = "multi_thread")]
async fn an_exit_is_open_before_it_is_offered_and_ends_with_the_helpers_reason() {
    let helper = Helper::new("ends");
    let own = Nets::default();
    let seen_at = IpNet::host("203.0.113.7".parse().unwrap());
    own.0.lock().push(seen_at);
    let (exit, agent, _device, asked) = helper.opens(&own).await;
    let on = ShareOn {
        mtu: VPN_MTU,
        rules: role().rules,
        own: vec![seen_at],
    };
    assert_eq!(asked, ShareAsk::On(on));
    let host = ExitHost::<()>::default();
    let runs = host
        .start(
            &role(),
            Audience::Named,
            &exit,
            Box::new(own.clone()),
            files(),
        )
        .unwrap();
    let runs = tokio::spawn(runs);
    assert!(host.offer().is_some());
    // The next look finds another address of the computer's.
    let moved = IpNet::host("203.0.113.9".parse().unwrap());
    *own.0.lock() = vec![moved];
    let end = tokio::task::spawn_blocking(move || {
        agent.set_read_timeout(Some(SOON * 3)).unwrap();
        assert_eq!(asks(&agent), Some(ShareAsk::Networks { own: vec![moved] }));
        says(&agent, ShareSays::Not(CannotShare::FirewallForbids));
        agent
    });
    let ended = tokio::time::timeout(SOON * 4, runs).await.unwrap();
    let ended = ended.unwrap().unwrap();
    let why = why_it_ended(&ended);
    assert_eq!(why, Some(CannotShare::FirewallForbids), "{ended:?}");
    assert_eq!(host.offer(), None);
    drop(end.await.unwrap());
}

/// Turned off, or never started: the helper hears it at once.
/// Not on Linux, where only a TUN device is adopted and opening one needs root.
#[cfg(not(target_os = "linux"))]
#[tokio::test(flavor = "multi_thread")]
async fn letting_go_of_an_exit_ends_the_helpers() {
    let helper = Helper::new("off");
    let own = Nets::default();
    let hears_the_end =
        |agent: UnixStream| tokio::task::spawn_blocking(move || assert_eq!(asks(&agent), None));
    let (exit, agent, _device, _) = helper.opens(&own).await;
    drop(exit);
    hears_the_end(agent).await.unwrap();

    let (exit, agent, _device, _) = helper.opens(&own).await;
    let host = ExitHost::<()>::default();
    let start = || {
        host.start(
            &role(),
            Audience::Named,
            &exit,
            Box::new(own.clone()),
            files(),
        )
    };
    let runs = tokio::spawn(start().unwrap());
    host.stop().await;
    let ended = runs.await.unwrap().unwrap();
    assert!(
        matches!(ended, Ended::Closed(CloseReason::NoLongerOffered)),
        "{ended:?}"
    );
    assert_eq!(why_it_ended(&ended), None);
    hears_the_end(agent).await.unwrap();
    assert!(start().is_err(), "an exit is for one start");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_exit_is_not_started_with_other_rules_than_the_helper_has() {
    let helper = Helper::new("rules");
    let (exit, _agent, _device, _) = helper.opens(&Nets::default()).await;
    let mut other = role();
    other.rules.block_outgoing_mail = false;
    assert!(exit.ready(&other).is_err());
    assert!(exit.ready(&role()).is_ok());
}

#[tokio::test(flavor = "multi_thread")]
async fn whether_the_line_can_be_lent_is_asked_of_the_helper() {
    let helper = Helper::new("can");
    let socket = || Some(helper.socket.clone());
    let not = |why| ShareSays::Not(why);
    let (can, _) = tokio::join!(
        super::super::can_share(socket()),
        helper.answers(ShareSays::Can, None)
    );
    assert_eq!(can, Ok(()));
    let forbids = CannotShare::FirewallForbids;
    let (can, _) = tokio::join!(
        super::super::can_share(socket()),
        helper.answers(not(forbids), None)
    );
    assert_eq!(can, Err(forbids));
    let none = super::super::can_share(None).await;
    assert_eq!(none, Err(CannotShare::NotOnThisSystem));
}

#[test]
fn only_an_end_by_the_helper_has_its_reason() {
    let by_the_helper = Ended::Io(super::ended(CannotShare::NoUplink));
    assert_eq!(why_it_ended(&by_the_helper), Some(CannotShare::NoUplink));
    let by_the_device = Ended::Io(io::ErrorKind::UnexpectedEof.into());
    assert_eq!(why_it_ended(&by_the_device), None);
    assert_eq!(why_it_ended(&Ended::OsEnded), None);
}
