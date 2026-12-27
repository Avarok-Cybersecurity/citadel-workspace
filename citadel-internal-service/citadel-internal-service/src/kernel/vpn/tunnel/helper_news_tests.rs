use std::os::unix::net::UnixListener;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use citadel_sdk::vpn::os::Performance;
use citadel_vpn_helper_client::fdpass::{read_frame, write_frame};
use citadel_vpn_helper_client::wire::{decode, encode, Request, Response, Workspace};

use super::super::super::ports::Helper;
use super::*;
use crate::kernel::vpn::own_connections::OwnConnections;

/// This process's own settings are the machine's, so what would change them is counted here.
struct LetGo(Arc<AtomicUsize>);

impl OwnConnections for LetGo {
    fn keep_outside(&self) -> Result<(), String> {
        Ok(())
    }
    fn let_go(&self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

fn end(tunnel: u64) -> Ended {
    Ended {
        tunnel,
        why: Why::WorkspaceAway,
        secs_ago: 0,
    }
}

/// Control: hear an end whatever its number, and the block of the plan in force is given up.
#[test]
fn an_end_of_an_older_plan_leaves_the_one_in_force_alone() {
    let let_go = Arc::new(AtomicUsize::new(0));
    let own = Box::new(LetGo(let_go.clone()));
    let nowhere = "/nonexistent/helper.sock".into();
    let mut helper = HelperSocket::new(
        nowhere,
        Duration::from_secs(1),
        Performance::Balanced,
        own,
        TurnedOnBy::Person,
    );
    (helper.tunnel, helper.applied) = (Some(8), true);

    helper.hear(end(7));
    assert!(helper.news_first().is_ok() && helper.applied);
    assert_eq!((helper.end, let_go.load(Ordering::SeqCst)), (None, 0));

    helper.hear(end(8));
    assert!(helper.news_first().is_err() && !helper.applied);
    assert_eq!((helper.end, let_go.load(Ordering::SeqCst)), (Some(8), 1));
    let told = Some(News::Ended(8, Because::WorkspaceAway));
    assert_eq!(helper.news(), told);
}

/// A pause has nothing in force, so the turn-off meanwhile is first heard in the greeting of the
/// connection the resume opens. Control: listen only while something is applied, and the tunnel
/// the person turned off is made again.
#[test]
fn a_turn_off_during_a_pause_is_heard_before_anything_is_made() {
    let path = std::env::temp_dir().join(format!("cis-paused-{}.sock", std::process::id()));
    let _left = std::fs::remove_file(&path);
    let listener = UnixListener::bind(&path).unwrap();
    let there = std::thread::spawn(move || {
        let (agent, _) = listener.accept().unwrap();
        let (hello, _) = read_frame(&agent).unwrap();
        let Ok(Request::Hello { protocol }) = decode(&hello) else {
            panic!("not a greeting");
        };
        let ended = Ended {
            why: Why::TurnedOff,
            ..end(8)
        };
        let welcome = Response::Welcome {
            protocol,
            hold_left_secs: None,
            ended: Some(ended),
        };
        write_frame(&agent, &encode(&welcome), None).unwrap();
        read_frame(&agent).is_err()
    });
    let own = Box::new(LetGo(Arc::default()));
    let wait = Duration::from_secs(10);
    let mut helper = HelperSocket::new(path, wait, Performance::Balanced, own, TurnedOnBy::Person);
    (helper.tunnel, helper.applied) = (Some(8), false);

    let workspace = Workspace::There;
    assert!(helper.hold(workspace).is_err());
    assert_eq!(helper.news(), Some(News::TurnedOff(8)));
    drop(helper);
    assert!(there.join().unwrap(), "nothing was asked of the helper");
}

/// Controls: ask for a plan of this tunnel's own, and one that only took over the block of an
/// earlier agent does not hear that the person turned it off; ask a start-up file's tunnel for
/// anything, and it is made again against the person's word.
#[test]
fn a_turn_off_in_a_greeting_counts_for_a_block_taken_over_and_always_for_a_start_up_file() {
    let concerns = |by, applied, why| {
        let own = Box::new(LetGo(Arc::default()));
        let nowhere = "/nonexistent/helper.sock".into();
        let wait = Duration::from_secs(1);
        let mut helper = HelperSocket::new(nowhere, wait, Performance::Balanced, own, by);
        helper.applied = applied;
        let secs_ago = 60;
        helper.concerns(&Ended {
            why,
            secs_ago,
            ..end(8)
        })
    };
    use TurnedOnBy::{Person, StartUpFile};
    assert!(concerns(Person, true, Why::TurnedOff));
    assert!(concerns(StartUpFile, false, Why::TurnedOff));
    assert!(concerns(Person, true, Why::AgentSilent));
    // An end by time never keeps a machine without its VPN.
    assert!(!concerns(StartUpFile, false, Why::AgentSilent));
}

/// The tunnel is still looking for its exit and has asked nothing of the helper. Controls: hear
/// only what a plan of its own was in force for, and the VPN comes on after the person turned it
/// off; hear one from before they turned it on too, and it never comes on.
#[test]
fn a_turn_off_counts_from_the_moment_the_vpn_was_turned_on_whatever_was_applied() {
    let own = Box::new(LetGo(Arc::default()));
    let nowhere = "/nonexistent/helper.sock".into();
    let wait = Duration::from_secs(1);
    let person = TurnedOnBy::Person;
    let mut helper = HelperSocket::new(nowhere, wait, Performance::Balanced, own, person);
    let off = |secs_ago| Ended {
        why: Why::TurnedOff,
        secs_ago,
        ..end(8)
    };
    assert!(!helper.concerns(&off(60)), "they turned it on since");
    assert!(helper.concerns(&off(0)));
    // The turn-off was of the plan before, and this tunnel's went over right behind it.
    helper.tunnel = Some(9);
    assert!(helper.concerns(&off(0)));
    helper.hear(off(0));
    assert_eq!(helper.news(), Some(News::TurnedOff(8)));
}

/// Off, on again, and the helper tells the old turn-off once more, as it does until it hears that
/// it is saved. Controls: keep the time of the first turn-on, or hear whatever its last plan was
/// ended by, and the VPN goes off by itself;
/// count whole seconds of the time between, and a turn-off right after a turn-on is lost.
#[test]
fn a_turn_off_from_before_the_vpn_was_turned_on_again_is_over() {
    let own = Box::new(LetGo(Arc::default()));
    let nowhere = "/nonexistent/helper.sock".into();
    let wait = Duration::from_secs(1);
    let person = TurnedOnBy::Person;
    let mut helper = HelperSocket::new(nowhere, wait, Performance::Balanced, own, person);
    let now = unix_ms();
    let off = Ended {
        why: Why::TurnedOff,
        secs_ago: 60,
        ..end(8)
    };
    helper.turned_on(now - 100_000);
    assert!(helper.concerns(&off));
    helper.turned_on(now - 10_000);
    helper.tunnel = Some(8);
    assert!(!helper.concerns(&off), "its own plan's, and over");
    helper.tunnel = Some(9);
    helper.hear(off);
    assert_eq!(helper.news(), None, "the tunnel turned on since goes on");
    // Turned on late in a second and off in the next one.
    helper.turned_on((now / 1_000 - 60) * 1_000 + 999);
    assert!(helper.concerns(&off));
}
