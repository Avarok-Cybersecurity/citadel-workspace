//! The example of the SDK's `fs` and `lattice`, `../shared-tasks`: the committed module of two
//! members, each in a host of their own, with the topic between them.

use app_fixture_harness::host::{Instance, Limits};
use app_fixture_harness::{context, wasm};
use citadel_app_abi_inspect::inspect;
use citadel_app_sdk_types::calls::{Caller, TopicEvent, Via};
use citadel_app_sdk_types::{AppEvent, Bytes, Capability, CloseReason};
use std::collections::BTreeMap;

const GRANTED: [Capability; 4] = [
    Capability::StorageLocal,
    Capability::GroupTopicSubscribe,
    Capability::GroupTopicPublish,
    Capability::Log,
];

struct Member {
    name: &'static str,
    app: Instance,
}

fn open(
    name: &'static str,
    kept: BTreeMap<String, Vec<u8>>,
    granted: &[Capability],
    calls_per_frame: Option<u32>,
) -> Member {
    let bytes = wasm("shared-tasks");
    let initial = inspect(&bytes).unwrap().memory().unwrap().initial_pages as u32;
    let limits = Limits {
        max_memory_pages: 1024,
        max_request_bytes: 1 << 20,
        max_reply_bytes: 1 << 20,
        // The page's compute budget is 2 s a call; an interpreter's step is not worth more.
        fuel_per_call: 400_000_000,
        close_grace_fuel: 40_000_000,
        ihttp_remote: None,
        calls_per_frame,
    };
    let mut app = Instance::new(&bytes, initial, granted, limits);
    app.seed_local_kv(kept);
    let mut ctx = context(granted, 500);
    ctx.acting_username = name.into();
    assert_eq!(app.init(&ctx), Ok(0), "{:?}", app.state().log);
    app.pump().unwrap();
    app.start().unwrap();
    app.pump().unwrap();
    Member { name, app }
}

impl Member {
    fn ask(&mut self, line: &str) -> String {
        let id = line.to_string();
        self.app.event(&AppEvent::UiAction { id }).unwrap();
        self.app.pump().unwrap();
        self.said(line.split(' ').next().unwrap())
    }

    fn said(&self, what: &str) -> String {
        self.app.report().remove(what).unwrap_or_default()
    }

    fn frame(&mut self, dt_ms: i32) {
        self.app.frame(dt_ms).unwrap();
        self.app.pump().unwrap();
    }
}

fn talk(a: &mut Member, b: &mut Member, seconds: usize) {
    for _ in 0..seconds {
        pass(a, b);
        pass(b, a);
    }
}

fn pass(from: &mut Member, to: &mut Member) {
    from.frame(1000);
    for (name, body) in from.app.take_published() {
        let from = Caller {
            username: from.name.into(),
            cid: 1,
            app_id: "net.avarok.fixture".into(),
            install_id: "install-1".into(),
            via: Via::Group,
        };
        let body = Bytes(body);
        let event = TopicEvent::Message { from, body };
        to.app.event(&AppEvent::Topic { name, event }).unwrap();
        to.app.pump().unwrap();
    }
}

const PARSER: &str = r#"{"title":"Write the parser","blocks":["test"],"like":[1,0,0]}"#;
const TEST: &str = r#"{"title":"Test the parser","blocks":["shed"],"like":[0.9,0.1,0]}"#;
const SHED: &str = r#"{"title":"Paint the shed","like":[0,0,1]}"#;

#[test]
fn members_share_files_and_each_ask_an_index_of_their_own() {
    let mut ann = open("ann", BTreeMap::new(), &GRANTED, None);
    let mut bob = open("bob", BTreeMap::new(), &GRANTED, None);
    assert_eq!(ann.said("open"), "ok");
    assert_eq!(ann.ask(&format!("add shed {SHED}")), "shed");
    assert_eq!(ann.ask(&format!("add test {TEST}")), "test");
    assert_eq!(ann.ask(&format!("add parser {PARSER}")), "parser");
    assert_eq!(ann.ask("ls"), "parser.json,shed.json,test.json");
    talk(&mut ann, &mut bob, 5);

    assert_eq!(bob.ask("ls"), "parser.json,shed.json,test.json");
    assert_eq!(bob.ask("read shed"), SHED);
    for member in [&mut ann, &mut bob] {
        assert_eq!(
            member.ask("blocked"),
            "Paint the shed,Test the parser",
            "{}",
            member.name
        );
        assert_eq!(member.ask("word shed"), "Paint the shed");
        assert_eq!(
            member.ask("near parser"),
            "Write the parser,Test the parser"
        );
        assert_eq!(member.ask("chain parser"), "Test the parser,Paint the shed");
    }

    // What was made is on the machine, for the next run.
    let kept = bob.app.local_kv();
    bob.app.close(CloseReason::HostShutdown).unwrap();
    let mut again = open("bob", kept, &GRANTED, None);
    assert_eq!(again.ask("blocked"), "Paint the shed,Test the parser");
    assert_eq!(again.ask("read test"), TEST);
}

#[test]
fn changes_made_offline_meet_without_losing_either() {
    let mut ann = open("ann", BTreeMap::new(), &GRANTED, None);
    let mut bob = open("bob", BTreeMap::new(), &GRANTED, None);
    ann.ask(&format!("add shed {SHED}"));
    bob.ask(&format!("add shed {TEST}"));
    talk(&mut ann, &mut bob, 5);
    let names = ann.ask("ls");
    assert_eq!(bob.ask("ls"), names);
    assert!(
        names.contains("shed.json") && names.contains("shed (conflict from "),
        "{names}"
    );
}

#[test]
fn a_private_file_is_private_and_no_path_leads_out() {
    let mut ann = open("ann", BTreeMap::new(), &GRANTED, None);
    let mut bob = open("bob", BTreeMap::new(), &GRANTED, None);
    assert_eq!(ann.ask("private mine"), "ann: mine");
    talk(&mut ann, &mut bob, 5);
    assert!(!bob.app.local_kv().keys().any(|k| k.contains("mine")));
    for path in ["../notes/mine.txt", "/etc/passwd", "notes/../../x"] {
        let answer = ann.ask(&format!("escape {path}"));
        assert!(answer.starts_with("failed: "), "{answer}");
    }
    assert!(ann.ask("escape notes/none.txt").contains("no such file"));
}

#[test]
fn without_the_grant_it_says_so() {
    let mut ann = open("ann", BTreeMap::new(), &[Capability::Log], None);
    assert_eq!(ann.said("open"), "failed: not granted");
    assert_eq!(ann.ask("ls"), "not open yet");
}

#[test]
fn a_spent_call_rate_slows_it_and_breaks_nothing() {
    let mut ann = open("ann", BTreeMap::new(), &GRANTED, Some(3));
    for _ in 0..200 {
        ann.frame(16);
    }
    assert_eq!(ann.said("open"), "ok");
    ann.ask(&format!("add shed {SHED}"));
    for _ in 0..100 {
        ann.frame(16);
    }
    assert_eq!(ann.said("add"), "shed");
    assert_eq!(ann.ask("word shed"), "Paint the shed");
}

/// On wasm32 the database puts itself in a snapshot every so many writes and empties its log.
#[test]
fn many_writes_stay_small_and_are_all_there_at_the_next_run() {
    let mut ann = open("ann", BTreeMap::new(), &GRANTED, None);
    for n in 0..70 {
        let task = format!(r#"{{"title":"Task word{n}","like":[1,{n},0]}}"#);
        assert_eq!(ann.ask(&format!("add t{n} {task}")), format!("t{n}"));
    }
    let kept = ann.app.local_kv();
    let of = |prefix: &str| -> usize {
        let index = kept.iter().filter(|(k, _)| k.starts_with(prefix));
        index.map(|(k, v)| k.len() + v.len()).sum()
    };
    let (index, folder) = (of("fs/") + of("fc/"), of("sh/"));
    println!("70 tasks: the index is {index} bytes, the shared folder {folder}");
    assert!(
        index < 256 * 1024 && folder < 128 * 1024,
        "{index} {folder}"
    );
    let mut again = open("ann", kept, &GRANTED, None);
    for n in [0, 63, 64, 69] {
        assert_eq!(again.ask(&format!("word word{n}")), format!("Task word{n}"));
    }
}
