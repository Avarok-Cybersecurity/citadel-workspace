//! The agent's end over a socket, a helper of the test's own at the other: what it says in answer
//! is written before the ask, so that nothing waits for anything.

use std::net::Shutdown;
use std::os::fd::AsFd;

use citadel_vpn::{ExitRules, MasqueradePorts, VPN_MTU};

use super::*;
use crate::fdpass::{read_frame, write_frame};
use crate::wire::{decode, encode};

const WAIT: Duration = Duration::from_secs(5);

fn pair() -> (HelperClient, UnixStream) {
    let (agent, helper) = UnixStream::pair().unwrap();
    for end in [&agent, &helper] {
        end.set_read_timeout(Some(WAIT)).unwrap();
    }
    (HelperClient::over(agent), helper)
}

fn says(helper: &UnixStream, response: &Response) {
    write_frame(helper, &encode(response), None).unwrap();
}

fn hears(helper: &UnixStream) -> ShareAsk {
    let (body, fds) = read_frame(helper).unwrap();
    assert!(fds.is_empty());
    match decode(&body).unwrap() {
        Request::Share { protocol, ask } if protocol == HELPER_PROTOCOL => ask,
        other => panic!("{other:?}"),
    }
}

fn asked() -> ShareOn {
    ShareOn {
        mtu: VPN_MTU,
        rules: ExitRules {
            v4_pool: Some(IpNet::new("10.91.7.0".parse().unwrap(), 24).unwrap()),
            v6_prefix: None,
            resolvers: vec!["9.9.9.9".parse().unwrap()],
            block_private_destinations: true,
            block_outgoing_mail: true,
            blocked_ports: vec![],
            new_connections_per_second: 50,
            new_connections_per_second_total: 200,
            tracked_connections: 1000,
            tracked_connections_total: 4000,
            masquerade_ports: MasqueradePorts::Any,
        },
        own: vec![],
    }
}

/// An exit that is on, and the helper's end of its connection.
fn shared() -> (Shared, UnixStream) {
    let (client, helper) = pair();
    let on = Response::Share(ShareSays::On {
        device: "citlend0".into(),
    });
    let device = std::fs::File::open("/dev/null").unwrap();
    write_frame(&helper, &encode(&on), Some(device.as_fd())).unwrap();
    let (shared, _fd) = Shared::on_over(client, asked()).unwrap();
    assert_eq!(shared.device, "citlend0");
    assert_eq!(hears(&helper), ShareAsk::On(asked()));
    (shared, helper)
}

fn not(reason: CannotShare) -> Response {
    Response::Share(ShareSays::Not(reason))
}

#[test]
fn whether_the_line_can_be_lent_is_the_helpers_answer_or_why_there_is_none() {
    let refused = Response::Refused;
    for (said, heard) in [
        (Response::Share(ShareSays::Can), Ok(())),
        (
            not(CannotShare::FirewallForbids),
            Err(CannotShare::FirewallForbids),
        ),
        (
            Response::Update { helper: 5 },
            Err(CannotShare::NeedsUpdate),
        ),
        (
            refused(Refusal::NotAuthorised),
            Err(CannotShare::NotAllowed),
        ),
        (refused(Refusal::NotTheAgent), Err(NO_HELPER)),
        (Response::Stopped, Err(CannotShare::Failed)),
        (Response::Share(ShareSays::Off), Err(CannotShare::Failed)),
    ] {
        let (client, helper) = pair();
        says(&helper, &said);
        helper.shutdown(Shutdown::Write).unwrap();
        assert_eq!(can(client), heard, "{said:?}");
        assert_eq!(hears(&helper), ShareAsk::Can);
    }
    let (client, helper) = pair();
    helper.shutdown(Shutdown::Both).unwrap();
    let older = can(client);
    assert!(
        matches!(older, Err(CannotShare::NeedsUpdate | CannotShare::Failed)),
        "{older:?}"
    );
}

#[test]
fn an_exit_comes_with_its_device_or_not_at_all() {
    let (client, helper) = pair();
    says(
        &helper,
        &Response::Share(ShareSays::On {
            device: "citlend0".into(),
        }),
    );
    let without = Shared::on_over(client, asked()).unwrap_err();
    assert_eq!(without, CannotShare::Failed);
}

#[test]
fn an_exit_in_force_changes_its_networks_and_is_taken_down_by_a_word() {
    let (mut shared, helper) = shared();
    assert_eq!(shared.ended(), None);
    let own = vec![IpNet::host("203.0.113.7".parse().unwrap())];
    says(&helper, &Response::Share(ShareSays::Heard));
    shared.networks(own.clone()).unwrap();
    assert_eq!(hears(&helper), ShareAsk::Networks { own });
    says(&helper, &Response::Share(ShareSays::Off));
    shared.off().unwrap();
    assert_eq!(hears(&helper), ShareAsk::Off);
}

#[test]
fn why_an_exit_ended_is_heard_whenever_the_agent_looks() {
    let ended = |look: fn(&mut Shared) -> Option<CannotShare>, last: Option<CannotShare>| {
        let (mut shared, helper) = shared();
        if let Some(reason) = last {
            says(&helper, &not(reason));
        }
        helper.shutdown(Shutdown::Both).unwrap();
        look(&mut shared)
    };
    let looks: [fn(&mut Shared) -> Option<CannotShare>; 2] =
        [Shared::ended, |shared| shared.networks(vec![]).err()];
    for look in looks {
        let overlap = Some(CannotShare::Overlap);
        assert_eq!(ended(look, overlap), overlap);
        assert_eq!(ended(look, None), Some(CannotShare::HelperGone));
    }
}

/// While the helper owes an answer.
#[test]
fn an_exits_end_ends_it_while_a_call_on_it_waits() {
    let (mut shared, helper) = shared();
    let end = shared.end().unwrap();
    let call = std::thread::spawn(move || shared.networks(vec![]));
    assert_eq!(hears(&helper), ShareAsk::Networks { own: vec![] });
    let started = std::time::Instant::now();
    drop(end);
    let gone = read_frame(&helper).unwrap_err();
    assert_eq!(gone.kind(), ErrorKind::UnexpectedEof);
    assert_eq!(call.join().unwrap(), Err(CannotShare::HelperGone));
    assert!(started.elapsed() < WAIT / 2);
}

#[test]
fn a_socket_that_is_not_there_is_no_helper() {
    let nowhere = Path::new("/nonexistent/helper.sock");
    assert_eq!(can_share(nowhere, WAIT), Err(NO_HELPER));
}
