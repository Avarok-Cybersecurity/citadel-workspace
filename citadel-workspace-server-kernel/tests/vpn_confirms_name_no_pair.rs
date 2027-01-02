//! Who uses whose computer is in no log line and no admin's answer (docs/plans/vpn/07-exit.md
//! §7.10). A file of its own: it reads everything this process logs.
//!
//! Control: log the asked computers beside the asking account in `issuer/lane.rs` → red.
#![cfg(feature = "vpn")]

mod vpn_confirms;

use citadel_logging::tracing::field::{Field, Visit};
use citadel_logging::tracing::span::{Attributes, Id, Record};
use citadel_logging::tracing::{Event, Metadata, Subscriber};
use citadel_sdk::vpn::citadel_vpn::Word;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_types::workspace_vpn::WorkspaceVpnRequest;
use citadel_workspace_types::WorkspaceProtocolRequest;
use common::roles_fixture::GUEST_ROLE_ID;
use std::fmt::Write as _;
use std::sync::{Arc, Mutex};
use vpn_confirms::*;

/// Every event, at every level, one line each.
#[derive(Clone, Default)]
struct Lines(Arc<Mutex<Vec<String>>>);

struct Line(String);

impl Visit for Line {
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        let _ = write!(self.0, " {field}={value:?}");
    }
}

impl Subscriber for Lines {
    fn enabled(&self, _: &Metadata<'_>) -> bool {
        true
    }
    fn new_span(&self, _: &Attributes<'_>) -> Id {
        Id::from_u64(1)
    }
    fn record(&self, _: &Id, _: &Record<'_>) {}
    fn record_follows_from(&self, _: &Id, _: &Id) {}
    fn event(&self, event: &Event<'_>) {
        let mut line = Line(event.metadata().target().to_string());
        event.record(&mut line);
        self.0.lock().expect("lines").push(line.0);
    }
    fn enter(&self, _: &Id) {}
    fn exit(&self, _: &Id) {}
}

fn names((cid, user): (u64, &str), text: &str) -> bool {
    text.contains(&cid.to_string()) || text.contains(user)
}

#[tokio::test(start_paused = true)]
async fn no_log_or_admin_answer_names_a_pair() {
    let lines = Lines::default();
    citadel_logging::tracing::subscriber::set_global_default(lines.clone()).expect("the only one");
    let kernel = workspace().await;
    let room = office(&kernel, "Finance").await;
    joins(&kernel, MIA.1, &room).await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[&room]).await;
    let mia = connect(&kernel, MIA, 2);
    mia.asks_for(&[NODE.0]).await;
    node.until_told(MIA.0, IN_A_ROOM).await;

    let policy = WorkspaceProtocolRequest::WorkspaceVpn(WorkspaceVpnRequest::GetPolicy);
    let answer = process_command_with_user(kernel.as_ref(), &policy, ADMIN).await;
    let answer = format!("{answer:?}");
    assert!(
        names(NODE, &answer),
        "the admin is told who offers: {answer}"
    );
    assert!(!names(MIA, &answer), "{answer}");
    assert!(!answer.contains(&room), "{answer}");

    let many: Vec<u64> = (0..300).map(|n| NODE.0 + n).collect();
    mia.asks_for(&many).await;
    set_role(&kernel, MIA.1, GUEST_ROLE_ID).await;
    node.until_told(MIA.0, Word::No).await;
    mia.drops().await;
    settled().await;
    let lines = lines.0.lock().expect("lines").clone();
    assert!(lines.iter().any(|line| line.contains("[WorkspaceVpn]")));
    let both = |line: &&String| names(NODE, line) && names(MIA, line);
    let of_vpn = lines.iter().filter(|line| line.contains("WorkspaceVpn"));
    let told: Vec<&String> = of_vpn
        .filter(|line| both(line) || line.contains(&room))
        .collect();
    assert!(told.is_empty(), "{told:#?}");
    let pairs: Vec<&String> = lines.iter().filter(both).collect();
    assert!(pairs.is_empty(), "{pairs:#?}");
}
