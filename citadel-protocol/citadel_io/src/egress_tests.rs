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
    made: Mutex<Vec<(i32, bool)>>,
}

impl Egress for Arc<Told> {
    fn making(&self, make: &mut dyn FnMut()) -> io::Result<()> {
        self.making.store(true, SeqCst);
        make();
        self.making.store(false, SeqCst);
        Ok(())
    }

    fn made(&self, socket: BorrowedFd<'_>, near: bool) -> io::Result<()> {
        self.made.lock().push((socket.as_raw_fd(), near));
        match self.refuses.load(SeqCst) {
            true => Err(io::ErrorKind::NetworkUnreachable.into()),
            false => Ok(()),
        }
    }

    fn restricted(&self) -> bool {
        self.on.load(SeqCst)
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
    assert_eq!(*told.made.lock(), [(socket.as_raw_fd(), false)]);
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
