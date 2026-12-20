use std::time::Duration;

use super::delayed::DelayedSends;
use citadel_types::proto::volunteer::{Outbound, VolunteerControl};

const MS: fn(u64) -> Duration = Duration::from_millis;

fn out(req_id: u64, delay: Duration) -> Outbound {
    Outbound {
        to: 1,
        msg: VolunteerControl::Unavailable { req_id },
        delay,
    }
}

#[test]
fn an_undelayed_message_goes_at_once_and_a_delayed_one_waits_its_time() {
    let mut d = DelayedSends::default();
    let now = d.take(vec![out(1, Duration::ZERO), out(2, MS(400))], MS(100));
    assert_eq!(now, [out(1, Duration::ZERO)]);
    assert_eq!(d.next_due(), Some(MS(500)));
    assert!(d.due(MS(499)).is_empty());
    assert_eq!(d.due(MS(500)), [out(2, MS(400))]);
    assert_eq!(d.next_due(), None);
}

#[test]
fn held_messages_leave_in_the_order_they_fall_due() {
    let mut d = DelayedSends::default();
    d.take(
        vec![out(1, MS(900)), out(2, MS(300)), out(3, MS(600))],
        MS(0),
    );
    let ids: Vec<_> = d
        .due(MS(1000))
        .into_iter()
        .map(|o| match o.msg {
            VolunteerControl::Unavailable { req_id } => req_id,
            _ => unreachable!(),
        })
        .collect();
    assert_eq!(ids, [2, 3, 1]);
}
