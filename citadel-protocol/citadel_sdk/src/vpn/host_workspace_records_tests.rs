//! The workspace's setting for records, at an exit that follows it and at one that does not.

use super::tests::{started_as, Client, Host};
use crate::vpn::exit_config::tests::a_role;
use crate::vpn::exit_config::{ExitRole, RecordsDefault};
use citadel_io::tokio;
use citadel_vpn::{CloseReason, Frame, Records, Standing};

fn a_role_by(default: RecordsDefault) -> ExitRole {
    let mut role = a_role();
    role.records.default = default;
    role
}

fn offered(host: &Host) -> bool {
    host.offer().unwrap().records.on
}

/// Control: change the offer alone, and the client hears nothing.
#[tokio::test]
async fn an_exit_that_follows_goes_by_it_at_once_and_from_its_next_start() {
    let host = Host::default();
    let role = a_role_by(RecordsDefault::Workspace);
    let (_egress, run) = started_as(&host, &role);
    assert!(host.follows_workspace() && !offered(&host));
    let mut client = Client::admitted(&host, 7, Standing::Served);
    assert!(matches!(client.asks().await, Frame::Grant(g) if g.records == Records::Counts));
    assert!(host.workspace_records(true) && offered(&host));
    assert!(!host.workspace_records(true), "nothing new");
    let closed = Frame::Close(CloseReason::RecordsChanged);
    assert_eq!(client.hears().await, closed);
    assert!(matches!(client.asks().await, Frame::Grant(g) if g.records != Records::Counts));

    host.stop().await;
    let _ended = run.await;
    assert!(!host.workspace_records(true) && !host.follows_workspace());
    let (_egress, _run) = started_as(&host, &role);
    assert!(offered(&host), "told while it was off");
}

/// Control: let every exit follow, and the operator's own word counts for nothing.
#[tokio::test]
async fn an_exit_with_its_own_setting_keeps_that() {
    for (own, on) in [(RecordsDefault::On, true), (RecordsDefault::Off, false)] {
        let host = Host::default();
        let (_egress, _run) = started_as(&host, &a_role_by(own));
        assert!(!host.workspace_records(!on) && !host.follows_workspace());
        assert_eq!(offered(&host), on);
    }
}
