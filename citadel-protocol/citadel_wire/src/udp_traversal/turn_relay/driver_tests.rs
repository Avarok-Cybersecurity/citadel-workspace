//! When an allocation's renewal says it is going away.

use super::*;
use crate::udp_traversal::turn_relay::codec::{
    build, parse, CLASS_SUCCESS_RESPONSE, METHOD_REFRESH,
};

fn refreshed(granted: Option<Duration>) -> io::Result<Message> {
    let attrs: Vec<Attr> = granted.into_iter().map(Attr::Lifetime).collect();
    let built = build(
        METHOD_REFRESH,
        CLASS_SUCCESS_RESPONSE,
        TransactionId::new(),
        &attrs,
        None,
        false,
    )
    .unwrap();
    Ok(parse(&built.raw).unwrap())
}

const ASKED: Duration = Duration::from_secs(600);

#[test]
fn a_refused_or_zero_lifetime_refresh_means_the_allocation_is_going_away() {
    assert!(renewal_failing(&Err(io::Error::other("438")), ASKED));
    assert!(renewal_failing(&refreshed(Some(Duration::ZERO)), ASKED));
    // Granted less than reaches the next renewal (one every half lifetime): it would lapse.
    assert!(renewal_failing(
        &refreshed(Some(Duration::from_secs(300))),
        ASKED
    ));
}

#[test]
fn a_full_refresh_keeps_the_allocation() {
    assert!(!renewal_failing(&refreshed(Some(ASKED)), ASKED));
    assert!(!renewal_failing(
        &refreshed(Some(Duration::from_secs(301))),
        ASKED
    ));
    // A success without a lifetime is the server keeping what was asked.
    assert!(!renewal_failing(&refreshed(None), ASKED));
}
