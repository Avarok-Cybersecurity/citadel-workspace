use std::os::unix::net::{UnixListener, UnixStream};
use std::sync::{Arc, Mutex};

use citadel_sdk::vpn::citadel_vpn::{self, ClientChoices, Grant, IpNet, OnAgentGone, SendThrough};
use citadel_vpn_helper_client::fdpass::{read_frame, write_frame};
use citadel_vpn_helper_client::wire::{decode, encode, Request, Response};

use super::*;

/// This process's own settings are the machine's, so what would change them is written down here.
#[derive(Clone, Default)]
struct Told(Arc<Mutex<Vec<String>>>);

impl Told {
    fn is(&self, what: &str) {
        self.0.lock().unwrap().push(what.into());
    }
}

impl OwnConnections for Told {
    fn keep_outside(&self) -> Result<(), String> {
        self.is("outside");
        Ok(())
    }
    fn is_up(&self, device: &str, addresses: Vec<std::net::IpAddr>) {
        self.is(&format!("up {device} {addresses:?}"));
    }
    fn tunnel_refused(&self) {
        self.is("refused");
    }
    fn blocked(&self) {
        self.is("blocked");
    }
    fn let_go(&self) {
        self.is("let go");
    }
}

fn asked(agent: &UnixStream) -> Request {
    decode(&read_frame(agent).unwrap().0).unwrap()
}

/// A helper that greets, and gives each request after that the next of `answers`.
fn helper(name: &str, answers: Vec<Response>) -> (HelperSocket, Told) {
    helper_after(0, name, answers)
}

/// [`helper`], which first tells `busy` greetings that somebody else is asking it something.
fn helper_after(busy: usize, name: &str, answers: Vec<Response>) -> (HelperSocket, Told) {
    let file = format!("cis-own-{name}-{}.sock", std::process::id());
    let path = std::env::temp_dir().join(file);
    let _left = std::fs::remove_file(&path);
    let listener = UnixListener::bind(&path).unwrap();
    std::thread::spawn(move || {
        for _ in 0..busy {
            let (early, _) = listener.accept().unwrap();
            assert!(matches!(asked(&early), Request::Hello { .. }));
            write_frame(&early, &encode(&Response::Refused(Refusal::Busy)), None).unwrap();
        }
        let (agent, _) = listener.accept().unwrap();
        let Request::Hello { protocol } = asked(&agent) else {
            panic!("not a greeting");
        };
        let welcome = Response::Welcome {
            protocol,
            blocking: false,
            ended: None,
        };
        for answer in std::iter::once(welcome).chain(answers) {
            write_frame(&agent, &encode(&answer), None).unwrap();
            // The last one waits for the agent to go.
            if read_frame(&agent).is_err() {
                return;
            }
        }
    });
    let own = Told::default();
    let wait = Duration::from_secs(10);
    let boxed = Box::new(own.clone());
    let person = TurnedOnBy::Person;
    let helper = HelperSocket::new(path, wait, Performance::Balanced, boxed, person);
    (helper, own)
}

fn everything() -> Plan {
    let grant = Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: None,
        routes: vec![IpNet::new("0.0.0.0".parse().unwrap(), 0).unwrap()],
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

/// The agent's own lookups know that the machine is blocked, until nothing blocks it.
#[test]
fn a_block_is_told_to_the_agents_own_connections_until_it_is_gone() {
    let gone = Response::Refused(Refusal::NothingToHold);
    let (mut helper, own) = helper("block", vec![Response::Held, gone]);
    assert_eq!(helper.hold(), Ok(InPlace::Rules));
    assert_eq!(*own.0.lock().unwrap(), ["blocked"]);
    assert_eq!(helper.alive(), Ok(InPlace::Nothing));
    assert_eq!(*own.0.lock().unwrap(), ["blocked", "let go"]);
}

/// A tunnel that is refused may have been to replace a block, which is on again.
#[test]
fn a_refused_tunnel_lets_go_of_the_tunnel_only() {
    let refused = Response::Refused(Refusal::Failed { step: 0 });
    let (mut helper, own) = helper("refused", vec![refused]);
    let applied = helper.apply(&everything(), Vec::new());
    assert!(matches!(applied, Err(HelperFailure::Refused(_))));
    assert_eq!(*own.0.lock().unwrap(), ["outside", "refused"]);
}

/// Whoever asks the helper a question holds it for a moment: no tunnel fails to start for that.
#[test]
fn a_tunnel_starts_once_the_question_the_helper_was_busy_with_is_over() {
    let (mut helper, _own) = helper_after(2, "in-turn", vec![Response::Held]);
    assert_eq!(helper.hold(), Ok(InPlace::Rules));
}
