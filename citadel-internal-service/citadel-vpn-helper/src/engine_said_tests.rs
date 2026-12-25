//! What the log says when traffic is let out with nobody asking (06 §6.5): an agent that crashed
//! cannot say it, so the helper must, and only when it is so.

use std::cell::RefCell;
use std::sync::Once;

use citadel_vpn::OnAgentGone;

use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, World};
use crate::test_plan::{apply, plan_with};

thread_local! {
    static SAID: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// Keeps each thread's own lines, so tests beside this one are not heard.
struct Keeps;

impl log::Log for Keeps {
    fn enabled(&self, _: &log::Metadata<'_>) -> bool {
        true
    }
    fn log(&self, record: &log::Record<'_>) {
        if record.level() <= log::Level::Warn {
            SAID.with(|s| s.borrow_mut().push(record.args().to_string()));
        }
    }
    fn flush(&self) {}
}

fn engine(world: &World) -> Engine<FakeOs, FakeJournal> {
    Engine::new(FakeOs::new(world), FakeJournal(world.clone()))
}

/// The lines that say traffic leaves outside, of what `ends` did to a tunnel that was up.
fn said(gone: OnAgentGone, ends: impl FnOnce(&World, Engine<FakeOs, FakeJournal>)) -> usize {
    static LISTEN: Once = Once::new();
    LISTEN.call_once(|| {
        log::set_logger(&Keeps).expect("no other logger in these tests");
        log::set_max_level(log::LevelFilter::Trace);
    });
    let world = World::new();
    let mut e = engine(&world);
    drop(e.apply(apply(plan_with(gone, false))).unwrap());
    SAID.with(|s| s.borrow_mut().clear());
    ends(&world, e);
    let outside = "traffic now leaves outside the VPN";
    SAID.with(|s| s.borrow().iter().filter(|l| l.contains(outside)).count())
}

#[test]
fn letting_traffic_out_unasked_is_said_once() {
    use OnAgentGone::{Hold, Restore};
    let went = said(Restore, |_, mut e| {
        e.agent_gone(1000).unwrap();
    });
    assert_eq!(went, 1, "the agent went");
    let restarted = said(Restore, |w, _| {
        engine(w).recover(1000).unwrap();
    });
    assert_eq!(restarted, 1, "the helper went with it, and is back");
    let time_up = said(Hold, |_, mut e| {
        e.agent_gone(1000).unwrap();
        e.tick(1300).unwrap();
        e.tick(1301).unwrap();
    });
    assert_eq!(time_up, 1, "the block's time is up");
    let while_down = said(Hold, |w, mut e| {
        e.agent_gone(1000).unwrap();
        engine(w).recover(1300).unwrap();
    });
    assert_eq!(while_down, 1, "its time ran out while the helper was down");
}

#[test]
fn a_block_and_an_off_the_person_asked_for_say_nothing_of_it() {
    use OnAgentGone::{Hold, Restore};
    let blocks = said(Hold, |w, mut e| {
        e.agent_gone(1000).unwrap();
        e.tick(1200).unwrap();
        engine(w).recover(1200).unwrap();
    });
    assert_eq!(blocks, 0, "still blocked");
    for gone in [Hold, Restore] {
        let off = said(gone, |_, mut e| e.stop().unwrap());
        assert_eq!(off, 0, "turned off");
    }
}
