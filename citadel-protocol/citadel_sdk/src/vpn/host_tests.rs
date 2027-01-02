//! A node's exit over an egress in memory: clients through the real `open`, the real `exec`.

use super::*;
use crate::vpn::exec_tests::Egress;
use crate::vpn::exit_config::tests::a_role;
use crate::vpn::exit_config::ExitRole;
use crate::vpn::mem::{framed, sink, source, unframe, v4, Stuck, ASK};
use crate::vpn::{exec, Ended, ExitEgress, ReadyExit, ThisMachine};
use citadel_io::tokio;
use citadel_vpn::{Audience, CloseReason, Frame, Packet, RefuseReason};
use futures::channel::mpsc::UnboundedReceiver;
use futures::StreamExt;
use std::io;
use std::time::Duration;

const SITE: [u8; 4] = [93, 184, 216, 34];
const SOON: Duration = Duration::from_secs(5);

/// An egress whose packets come out of `went`.
#[derive(Default)]
pub(super) struct Memory {
    went: Mutex<Option<UnboundedReceiver<Packet>>>,
}

impl ExitEgress for Memory {
    fn ready(&self, exit: &ExitRole) -> Result<ReadyExit, String> {
        let (requests, went) = sink(usize::MAX);
        *self.went.lock() = Some(went);
        let exit = exit.clone();
        Ok(Box::new(move |run| {
            let (setup, clients) = exit.setup(run);
            Box::pin(async move {
                let (_respond, responses) = source();
                let egress = Egress(requests, responses);
                Ok(exec(clients, egress, setup.policy, setup.recording).await)
            })
        }))
    }
}

fn files() -> Box<dyn crate::vpn::RecordFiles> {
    Box::new(crate::vpn::mem_disk::Disk::default())
}

pub(super) type Host = ExitHost<&'static str>;
pub(super) type Run = tokio::task::JoinHandle<io::Result<Ended>>;

fn started(host: &Host) -> (Memory, Run) {
    started_with(host, files())
}

pub(super) fn started_as(host: &Host, role: &ExitRole) -> (Memory, Run) {
    starts(host, role, files())
}

fn started_with(host: &Host, files: Box<dyn crate::vpn::RecordFiles>) -> (Memory, Run) {
    starts(host, &a_role(), files)
}

fn starts(host: &Host, role: &ExitRole, files: Box<dyn crate::vpn::RecordFiles>) -> (Memory, Run) {
    let egress = Memory::default();
    let own = Box::new(ThisMachine);
    let exit = host
        .start(role, Audience::Workspace, &egress, own, files)
        .expect("it starts");
    (egress, tokio::spawn(exit))
}

/// A client's side of one admitted connection.
pub(super) struct Client {
    says: UnboundedSender<io::Result<Packet>>,
    hears: UnboundedReceiver<Packet>,
    _admitted: ExitAdmitted<&'static str>,
}

impl Client {
    pub(super) fn admitted(host: &Host, cid: u64, standing: Standing) -> Self {
        let (says, from) = source();
        let (to, hears) = sink(1200);
        let _admitted = host.admit(cid, "someone", standing, Box::new(from), Box::new(to));
        Self {
            says,
            hears,
            _admitted,
        }
    }

    fn say(&self, frame: Frame) {
        self.says.unbounded_send(framed(&frame)).unwrap();
    }

    pub(super) async fn hears(&mut self) -> Frame {
        let heard = tokio::time::timeout(SOON, self.hears.next()).await;
        unframe(heard.expect("nothing was said").expect("the line ended"))
    }

    pub(super) async fn asks(&mut self) -> Frame {
        self.say(Frame::Ask(ASK));
        self.hears().await
    }
}

fn address(granted: Frame) -> [u8; 4] {
    match granted {
        Frame::Grant(grant) => grant.v4.unwrap().0.octets(),
        other => panic!("not granted: {other:?}"),
    }
}

#[tokio::test]
async fn one_that_is_served_goes_out_and_one_that_is_not_hears_why() {
    let host = Host::default();
    let (egress, _run) = started(&host);
    let mut chosen = Client::admitted(&host, 7, Standing::Served);
    let mut other = Client::admitted(&host, 8, Standing::NotForYou);
    let mut unknown = Client::admitted(&host, 9, Standing::CouldNotCheck);
    let me = address(chosen.asks().await);
    chosen.say(Frame::Packet(v4(me, SITE, 60).0.freeze()));
    let mut went = egress.went.lock().take().unwrap();
    assert_eq!(went.next().await.unwrap(), v4(me, SITE, 60));
    let refused = |why| Frame::Refuse(why);
    assert_eq!(other.asks().await, refused(RefuseReason::NotForYou));
    assert_eq!(unknown.asks().await, refused(RefuseReason::CouldNotCheck));
    assert_eq!([7, 8, 9].map(|cid| host.serves(cid)), [true, false, false]);
}

/// Everyone's standing changes together: one whose connection takes nothing delays no other.
#[tokio::test]
async fn a_change_reaches_each_client_while_another_cannot_be_told() {
    let host = Host::default();
    let (_egress, _run) = started(&host);
    let (_says, from) = source();
    let _stuck = host.admit(
        1,
        "stuck",
        Standing::Served,
        Box::new(from),
        Box::new(Stuck),
    );
    let mut lost = Client::admitted(&host, 7, Standing::Served);
    let mut gained = Client::admitted(&host, 8, Standing::NotForYou);
    let _address = address(lost.asks().await);

    let now = [(1, false), (7, false), (8, true)].map(|(cid, served)| match served {
        true => (cid, Standing::Served),
        false => (cid, Standing::NotForYou),
    });
    let change = host.set(now);
    let hear = async {
        assert_eq!(lost.hears().await, Frame::Close(CloseReason::NotForYou));
        let _address = address(gained.asks().await);
        let refused = Frame::Refuse(RefuseReason::NotForYou);
        assert_eq!(
            lost.asks().await,
            refused,
            "it is answered, not left asking"
        );
    };
    let within = tokio::time::timeout(Duration::from_secs(1), hear);
    let ((), heard) = futures::future::join(change, within).await;
    heard.expect("the stuck one was waited for");
    assert!(!host.serves(7) && host.serves(8));
}

#[tokio::test]
async fn turned_off_every_stream_ends_and_turned_on_again_they_are_served() {
    let host = Host::default();
    let mut client = Client::admitted(&host, 7, Standing::Served);
    assert_eq!(host.offer(), None);
    let (_egress, run) = started(&host);
    assert_eq!(host.offer().unwrap().audience, Audience::Workspace);
    let _address = address(client.asks().await);

    host.stop().await;

    assert_eq!(
        client.hears().await,
        Frame::Close(CloseReason::NoLongerOffered)
    );
    let ended = tokio::time::timeout(SOON, run).await.unwrap().unwrap();
    assert!(matches!(
        ended,
        Ok(Ended::Closed(CloseReason::NoLongerOffered))
    ));
    assert_eq!((host.offer(), host.serves(7)), (None, false));

    let (_egress, _run) = started(&host);
    let _address = address(client.asks().await);
}

#[tokio::test]
async fn an_exit_runs_once_and_offers_nothing_once_it_ended() {
    let host = Host::default();
    let (egress, run) = started(&host);
    let own = Box::new(ThisMachine);
    let twice = host.start(&a_role(), Audience::Workspace, &egress, own, files());
    assert!(twice.is_err());
    assert!(host.offer().is_some(), "the first runs on");
    run.abort();
    let _aborted = run.await;
    assert_eq!(host.offer(), None);
}

/// On a real disk. Control: leave out the wait for the last write, or hand the host other files.
#[cfg(unix)]
#[tokio::test]
async fn a_member_that_asked_to_be_recorded_is_in_the_days_file_once_the_exit_stopped() {
    let name = format!("citadel-host-records-{}", std::process::id());
    let folder = std::env::temp_dir().join(name);
    let host = Host::default();
    let files = crate::vpn::ConnectionFiles::in_folder(Some(folder.clone()));
    let (egress, run) = started_with(&host, Box::new(files));
    let mut member = Client::admitted(&host, 7, Standing::Served);
    let on = citadel_vpn::Ask {
        records: citadel_vpn::RecordsChoice::On,
        ..ASK
    };
    // An exit that has not looked at its files yet says nothing.
    let granted = loop {
        member.say(Frame::Ask(on));
        let answer = tokio::time::timeout(SOON / 25, member.hears.next()).await;
        if let Ok(answer) = answer {
            break unframe(answer.unwrap());
        }
    };
    let me = address(granted);
    member.say(Frame::Packet(v4(me, SITE, 60).0.freeze()));
    let mut went = egress.went.lock().take().unwrap();
    let _ = went.next().await.unwrap();
    host.stop().await;
    let _ended = run.await.unwrap().unwrap();
    let days = std::fs::read_dir(&folder).unwrap();
    let paths: Vec<_> = days.map(|day| day.unwrap().path()).collect();
    let text = std::fs::read_to_string(&paths[0]).unwrap();
    std::fs::remove_dir_all(&folder).unwrap();
    assert_eq!((paths.len(), text.lines().count()), (1, 3), "{text}");
    let recorded = text.lines().last().unwrap();
    assert!(recorded.contains("\t7\t") && recorded.contains("93.184.216.34"));
}
