//! Real sockets of this user, asked of the real system. Another user's cannot be made here:
//! the two-user run does that.

use super::check::effective_user;
use super::*;
use citadel_io::tokio;
use std::net::{Ipv4Addr, Ipv6Addr, TcpListener, TcpStream, UdpSocket};
use std::process::{Command, Stdio};

/// A program being started holds copies of this process's sockets for a moment, and counts as
/// holding them: the one test that starts a program runs while no other test here does.
static STARTS_A_PROGRAM: tokio::sync::RwLock<()> = tokio::sync::RwLock::const_new(());

fn check() -> OwnerCheck {
    OwnerCheck::same_user_in_tests().unwrap()
}

/// A TCP connection to a listener on `at`, dialled as `dialled`: client, the agent's end, and
/// what the agent would ask.
fn connected(at: IpAddr, dialled: IpAddr) -> (TcpStream, TcpStream, Connection) {
    let listener = TcpListener::bind((at, 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let client = TcpStream::connect((dialled, port)).unwrap();
    let (agents_end, from) = listener.accept().unwrap();
    let asked = Connection::new(Protocol::Tcp, from, agents_end.local_addr().unwrap());
    (client, agents_end, asked)
}

const V4: IpAddr = IpAddr::V4(Ipv4Addr::LOCALHOST);
const V6: IpAddr = IpAddr::V6(Ipv6Addr::LOCALHOST);

#[tokio::test]
async fn this_users_tcp_connections_go_on() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let mapped = IpAddr::V6(Ipv4Addr::LOCALHOST.to_ipv6_mapped());
    for (at, dialled) in [(V4, V4), (V6, V6), (V4, mapped)] {
        let (_client, _end, asked) = connected(at, dialled);
        assert_eq!(check().admit(asked).await, Ok(()), "{dialled} to {at}");
    }
}

/// The caller has gone and the agent still holds its own end, which has the same two addresses.
#[tokio::test]
async fn a_caller_that_closed_is_refused_while_the_agents_end_is_open() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let (client, _end, asked) = connected(V4, V4);
    drop(client);
    assert_eq!(check().admit(asked).await, Err(Refusal::NotFound));
}

/// Real connections of this user, asked about by an agent of root and of a user running nothing.
#[tokio::test]
async fn an_agent_of_another_user_refuses_this_users_connections() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let (_client, _end, tcp) = connected(V4, V4);
    let (client, agent, udp) = udp();
    client.connect(agent.local_addr().unwrap()).unwrap();
    let me = effective_user();
    for asked in [tcp, udp] {
        assert_eq!(check().admit(asked).await, Ok(()), "the control: {asked:?}");
        for user in [0, 4_000_000].into_iter().filter(|user| *user != me) {
            let theirs = OwnerCheck::of_user_in_tests(user).unwrap();
            let refusal = theirs.admit(asked).await.unwrap_err();
            // Linux names the owner. macOS lists that user's own sockets, and this is not one.
            let expected = match refusal {
                Refusal::OtherUser(owner) => cfg!(target_os = "linux") && owner == me,
                Refusal::NotFound => cfg!(target_os = "macos"),
                Refusal::LookupFailed(_) => cfg!(target_os = "macos") && user != 0,
                _ => false,
            };
            assert!(expected, "an agent of {user}: {refusal:?}");
        }
    }
}

#[tokio::test]
async fn an_address_nobody_connected_from_is_refused() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let (_client, _end, asked) = connected(V4, V4);
    let elsewhere = Connection {
        client: Endpoint::new(V4, 1),
        ..asked
    };
    let expected = if cfg!(target_os = "linux") {
        // The agent's end does not exist here either, which Linux reads as having no such query.
        let why = "the kernel's tcp_diag module is missing";
        Refusal::LookupFailed(LookupError::Unavailable(why.into()))
    } else {
        Refusal::NotFound
    };
    assert_eq!(check().admit(elsewhere).await, Err(expected));
}

#[tokio::test]
async fn many_at_once_each_get_their_own_answer() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let check = check();
    let open: Vec<_> = (0..50).map(|_| connected(V4, V4)).collect();
    let answers = open.iter().map(|(_, _, asked)| check.admit(*asked));
    let answers = futures::future::join_all(answers).await;
    assert!(answers.iter().all(Result::is_ok), "{answers:?}");
}

fn udp() -> (UdpSocket, UdpSocket, Connection) {
    let agent = UdpSocket::bind((V4, 0)).unwrap();
    let client = UdpSocket::bind((V4, 0)).unwrap();
    let to = agent.local_addr().unwrap();
    let asked = Connection::new(Protocol::Udp, client.local_addr().unwrap(), to);
    (client, agent, asked)
}

#[tokio::test]
async fn a_connected_udp_socket_goes_on() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let (client, agent, asked) = udp();
    client.connect(agent.local_addr().unwrap()).unwrap();
    assert_eq!(check().admit(asked).await, Ok(()));
    drop(client);
    assert_eq!(check().admit(asked).await, Err(Refusal::NotFound));
}

/// As Firefox holds its port.
#[tokio::test]
async fn an_unconnected_udp_socket_goes_on() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let (_client, _agent, asked) = udp();
    assert_eq!(check().admit(asked).await, Ok(()));
}

#[cfg(target_os = "macos")]
#[path = "by_port_tests.rs"]
mod by_port;

/// Another process of this user, as a browser is.
#[tokio::test]
async fn another_program_of_this_user_goes_on() {
    let _alone = STARTS_A_PROGRAM.write().await;
    let listener = TcpListener::bind((V4, 0)).unwrap();
    let agent = listener.local_addr().unwrap();
    let mut program = Command::new("nc")
        .args(["127.0.0.1", &agent.port().to_string()])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .expect("nc, on every macOS and on the Linux runners");
    let (_end, from) = listener.accept().unwrap();
    let asked = Connection::new(Protocol::Tcp, from, agent);
    let admitted = OwnerCheck::same_user().unwrap().admit(asked).await;
    program.kill().unwrap();
    program.wait().unwrap();
    assert_eq!(admitted, Ok(()));
}

/// The agent is this user's too, so its own sockets are left out of the search altogether.
#[cfg(target_os = "macos")]
#[tokio::test]
async fn the_agents_own_process_is_not_searched() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let (_client, _end, asked) = connected(V4, V4);
    let agent = OwnerCheck::same_user().unwrap();
    assert_eq!(agent.admit(asked).await, Err(Refusal::NotFound));
}

/// `--ignored --nocapture`: what a lookup costs with thousands of sockets open.
#[tokio::test]
#[ignore = "a measurement"]
async fn cost_with_thousands_of_sockets() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let check = check();
    for thousands in [0, 1, 2, 4] {
        let open: Vec<_> = (0..thousands * 500).map(|_| connected(V4, V4)).collect();
        let (_client, _end, asked) = connected(V4, V4);
        let mut took: Vec<_> = Vec::new();
        for _ in 0..50 {
            let start = std::time::Instant::now();
            check.admit(asked).await.unwrap();
            took.push(start.elapsed());
        }
        took.sort();
        println!(
            "{} sockets: median {:?}, worst {:?}",
            open.len() * 2,
            took[25],
            took[49]
        );
    }
}
