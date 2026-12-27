use std::sync::Arc;

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_internal_service_types::InternalServiceResponse;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
use uuid::Uuid;

use super::*;
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::session_route::Clients;
use crate::kernel::vpn::store::{self, Known};

fn hub() -> (NoticeHub, Clients) {
    let clients: Clients = Arc::default();
    (NoticeHub::new(None, clients.clone(), vec![]), clients)
}

fn app(hub: &NoticeHub, clients: &Clients) -> UnboundedReceiver<InternalServiceResponse> {
    let (tx, rx) = unbounded_channel();
    let id = Uuid::new_v4();
    clients.write().insert(id, tx);
    hub.subscribe(id);
    rx
}

fn end() -> (About, VpnStopReason) {
    (About::nobody(), VpnStopReason::AgentSilent)
}

fn heard(app: &mut UnboundedReceiver<InternalServiceResponse>) -> usize {
    std::iter::from_fn(|| app.try_recv().ok()).count()
}

/// Control: send it to nobody and count it as told, and the app that comes later never shows it.
#[test]
fn an_end_with_no_listener_is_told_to_the_first_that_comes_and_once() {
    let (hub, clients) = hub();
    let untold = Untold::default();
    assert!(!untold.tell(&hub, Some(7), end()));
    assert!(untold.waits_for(7) && !untold.waits_for(8));
    assert_eq!(untold.listener_came(&hub, None), None, "nobody came");

    let mut first = app(&hub, &clients);
    assert_eq!(untold.listener_came(&hub, None), Some(7));
    let mut second = app(&hub, &clients);
    assert_eq!(untold.listener_came(&hub, None), None);
    assert_eq!((heard(&mut first), heard(&mut second)), (1, 0));
}

#[test]
fn a_listener_that_is_there_is_told_at_once() {
    let (hub, clients) = hub();
    let mut app = app(&hub, &clients);
    let untold = Untold::default();
    assert!(untold.tell(&hub, Some(7), end()));
    assert!(!untold.waits_for(7));
    assert_eq!(untold.listener_came(&hub, None), None);
    assert_eq!(heard(&mut app), 1);
}

/// Control: drop it, and the person never learns of the time without protection.
#[test]
fn one_told_after_the_tunnel_is_back_says_so_and_once() {
    let (hub, clients) = hub();
    let untold = Untold::default();
    untold.tell(&hub, None, end());
    assert!(untold.waits_for(7), "its number came after it");
    let mut app = app(&hub, &clients);
    let again = Some(Again::Tunnel);
    assert_eq!(untold.listener_came(&hub, again), Some(7));
    assert_eq!(untold.listener_came(&hub, again), None);
    let Ok(InternalServiceResponse::NativeNotice(told)) = app.try_recv() else {
        panic!("not told");
    };
    let (about, why) = end();
    assert_eq!(told.body, about.notice_of_then(why, Again::Tunnel).body);
    assert_eq!(heard(&mut app), 0);
}

/// The agent ends and starts again before a listener comes, and a new tunnel is up by then.
/// Control: keep it in memory alone, and nobody learns of it.
#[tokio::test]
async fn what_waits_outlasts_a_restart() {
    let agent = MemoryKv::default();
    let (hub, clients) = hub();
    let before = Untold::default();
    before.tell(&hub, Some(7), end());
    store::keep_untold(&agent, &before.waiting().unwrap())
        .await
        .unwrap();

    let after = Untold::default();
    after.waits_on(store::untold(&agent).await.unwrap().unwrap());
    let mut app = app(&hub, &clients);
    assert_eq!(after.listener_came(&hub, Some(Again::Tunnel)), Some(7));
    assert_eq!(heard(&mut app), 1);
    let known = Known {
        tunnel: 7,
        turned_off: false,
    };
    store::know(&agent, known, false).await.unwrap();
    assert_eq!(store::untold(&agent).await, Ok(None), "told, so over");
}
