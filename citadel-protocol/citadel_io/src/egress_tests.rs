use std::os::fd::AsRawFd;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::Arc;

use super::*;
use crate::tokio;

/// A program's own way out that writes down what it was asked.
#[derive(Default)]
struct Told {
    making: AtomicBool,
    on: AtomicBool,
    refuses: AtomicBool,
    through: AtomicBool,
    made: Mutex<Vec<(i32, Made)>>,
}

impl Egress for Arc<Told> {
    fn side(&self, _what: Option<Use>) -> Side {
        match self.through.load(SeqCst) {
            true => Side::Through,
            false => Side::Outside,
        }
    }

    fn making(&self, _side: Side, make: &mut dyn FnMut()) -> io::Result<()> {
        self.making.store(true, SeqCst);
        make();
        self.making.store(false, SeqCst);
        Ok(())
    }

    fn made(&self, socket: BorrowedFd<'_>, made: Made) -> io::Result<()> {
        self.made.lock().push((socket.as_raw_fd(), made));
        match self.refuses.load(SeqCst) {
            true => Err(io::ErrorKind::NetworkUnreachable.into()),
            false => Ok(()),
        }
    }

    fn restricted(&self) -> bool {
        self.on.load(SeqCst)
    }
    fn hides_address_of(&self, _session_cid: u64) -> bool {
        self.on.load(SeqCst)
    }
    fn offers(&self, what: Option<Use>, _address: IpAddr) -> bool {
        self.side(what) == Side::Outside
    }
}

fn told() -> (Arc<Told>, Door) {
    let told = Arc::new(Told::default());
    (told.clone(), Door::new(Some(Box::new(told))))
}

fn at(a: &str) -> SocketAddr {
    a.parse().unwrap()
}

type Answer = io::Result<std::vec::IntoIter<SocketAddr>>;

async fn says(all: &[&str]) -> Answer {
    Ok(all.iter().map(|a| at(a)).collect::<Vec<_>>().into_iter())
}

async fn silent() -> Answer {
    std::future::pending().await
}

#[test]
fn a_socket_is_made_and_shown_to_the_programs_own_way_out() {
    let (told, door) = told();
    let made = door.make(false, || {
        assert!(told.making.load(SeqCst));
        std::net::UdpSocket::bind("127.0.0.1:0")
    });
    let socket = made.unwrap();
    assert!(!told.making.load(SeqCst));
    let ordinary = Made {
        what: None,
        side: Side::Outside,
        near: false,
    };
    assert_eq!(*told.made.lock(), [(socket.as_raw_fd(), ordinary)]);
}

/// Never an ordinary socket in place of one that could not be kept outside.
#[test]
fn a_socket_the_way_out_refuses_is_not_given() {
    let (told, door) = told();
    told.refuses.store(true, SeqCst);
    let made = door.make(false, || std::net::UdpSocket::bind("127.0.0.1:0"));
    assert_eq!(made.unwrap_err().kind(), io::ErrorKind::NetworkUnreachable);
}

#[test]
fn only_this_computers_own_addresses_are_near() {
    for near in [
        "127.0.0.1:1",
        "127.9.9.9:1",
        "[::1]:1",
        "[::ffff:127.0.0.1]:1",
    ] {
        assert!(is_near(&at(near)), "{near}");
    }
    for far in ["0.0.0.0:0", "[::]:0", "192.168.1.2:1", "[fe80::1]:1"] {
        assert!(!is_near(&at(far)), "{far}");
    }
}

#[tokio::test]
async fn with_nothing_installed_a_connection_is_an_ordinary_one() {
    let door = Door::new(None);
    assert!(!door.restricted());
    let first = door.look_up("a:1".into(), says(&["192.0.2.1:1"])).await;
    assert_eq!(first.unwrap(), [at("192.0.2.1:1")]);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let to = listener.local_addr().unwrap();
    let (out, into) = tokio::join!(connect(to), listener.accept());
    assert_eq!(out.unwrap().local_addr().unwrap(), into.unwrap().1);
    assert!(
        bind_udp(at("127.0.0.1:0"))
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
            > 0
    );
}

#[tokio::test]
async fn in_the_tunnel_a_name_means_what_it_meant_outside_it() {
    let (told, door) = told();
    let look = |answer| door.look_up("server:443".into(), answer);
    assert_eq!(
        look(says(&["192.0.2.1:443"])).await.unwrap(),
        [at("192.0.2.1:443")]
    );
    told.on.store(true, SeqCst);

    let both = door
        .look_up(
            "server:443".into(),
            says(&["10.0.0.1:443", "192.0.2.1:443"]),
        )
        .await;
    assert_eq!(both.unwrap(), [at("192.0.2.1:443"), at("10.0.0.1:443")]);
    let nobody = door.look_up("server:443".into(), silent()).await;
    assert_eq!(
        nobody.unwrap(),
        [at("192.0.2.1:443")],
        "and the tunnel's answer was not kept"
    );

    let new = door.look_up("other:1".into(), says(&["10.0.0.2:1"])).await;
    assert_eq!(new.unwrap(), [at("10.0.0.2:1")], "all there is to go by");
}

async fn fails() -> Answer {
    Err(io::ErrorKind::HostUnreachable.into())
}

/// What an earlier run saved is all a program that starts behind a block has to go by.
#[tokio::test]
async fn a_name_from_an_earlier_run_is_found_when_nobody_answers_for_it() {
    let (_told, door) = told();
    door.remember("server:443", vec![at("192.0.2.1:443")]);
    let down = door.look_up("server:443".into(), fails()).await.unwrap();
    assert_eq!(down, [at("192.0.2.1:443")]);
    let live = door.look_up("server:443".into(), says(&["192.0.2.9:443"]));
    let live = live.await.unwrap();
    assert_eq!(live, [at("192.0.2.9:443")], "an answer is enough by itself");

    let other = door.look_up("other:443".into(), fails()).await;
    assert!(other.is_err(), "nothing was saved for it");
}

#[tokio::test]
async fn behind_a_block_the_saved_address_comes_first_and_then_the_answer() {
    const SOON: Duration = Duration::from_secs(5);
    let (told, door) = told();
    told.on.store(true, SeqCst);
    door.remember("server:443", vec![at("192.0.2.1:443")]);
    let quiet = tokio::time::timeout(SOON, door.look_up("server:443".into(), silent()));
    let quiet = quiet.await.expect("it waits for nobody").unwrap();
    assert_eq!(quiet, [at("192.0.2.1:443")]);
    let up = door
        .look_up("server:443".into(), says(&["192.0.2.9:443"]))
        .await;
    assert_eq!(up.unwrap(), [at("192.0.2.1:443"), at("192.0.2.9:443")]);
}

/// Only what this run learned with nothing in the way is worth saving.
#[tokio::test]
async fn an_answer_given_in_the_tunnel_or_as_it_came_up_is_not_one_to_save() {
    let (told, door) = told();
    door.remember("server:443", vec![at("192.0.2.1:443")]);
    assert_eq!(door.outside("server:443"), None, "it is saved already");

    let coming_up = async {
        told.on.store(true, SeqCst);
        says(&["10.0.0.1:443"]).await
    };
    let _ = door.look_up("server:443".into(), coming_up).await.unwrap();
    assert_eq!(door.outside("server:443"), None, "as it came up");
    let _ = door
        .look_up("server:443".into(), says(&["10.0.0.1:443"]))
        .await;
    assert_eq!(door.outside("server:443"), None, "in it");

    told.on.store(false, SeqCst);
    let _ = door
        .look_up("server:443".into(), says(&["192.0.2.9:443"]))
        .await;
    assert_eq!(door.outside("server:443"), Some(vec![at("192.0.2.9:443")]));
}

#[tokio::test]
async fn what_is_asked_about_this_network_ends_when_a_tunnel_or_a_block_begins() {
    const SOON: Duration = Duration::from_secs(5);
    let (told, door) = told();
    assert_eq!(door.while_outside(async { 7 }).await, Some(7));

    let (asking, asked) = tokio::sync::oneshot::channel::<()>();
    let coming_up = door.while_outside(async {
        let _asking = asking;
        told.on.store(true, SeqCst);
        std::future::pending::<()>().await
    });
    let ended = tokio::time::timeout(SOON, coming_up).await;
    assert_eq!(ended.expect("it does not wait for the answer"), None);
    assert!(asked.await.is_err(), "and the question is dropped");

    told.on.store(false, SeqCst);
    let late = door.while_outside(async { told.on.store(true, SeqCst) });
    assert_eq!(late.await, None, "an answer given as it came up");
    let never = door.while_outside(async { panic!("nothing is asked") });
    assert_eq!(never.await, None::<()>, "while it is on");
}

#[path = "egress_side_tests.rs"]
mod side_tests;
