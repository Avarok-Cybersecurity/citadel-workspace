use std::time::Duration;

use super::*;
use crate::proto::{PathClass, PathClasses};

fn table() -> TunnelTable {
    TunnelTable::new(&VolunteerRelayConfig::CONSERVATIVE, Duration::ZERO)
}

fn classes() -> PathClasses {
    PathClasses::of(&[PathClass::Control, PathClass::Msg])
}

#[test]
fn a_reserved_end_is_never_handed_out() {
    let mut t = table();
    assert!(t.reserve(TunnelEnd { peer: 1, tid: 1 }));
    let (_, a, c) = t.open(1, 2, classes(), Duration::ZERO).unwrap();
    assert_ne!(a, TunnelEnd { peer: 1, tid: 1 });
    assert_eq!((a.peer, c.peer), (1, 2));
}

#[test]
fn an_end_the_table_forwards_on_cannot_be_reserved() {
    let mut t = table();
    let (_, a, _) = t.open(1, 2, classes(), Duration::ZERO).unwrap();
    assert!(!t.reserve(a));
    assert!(!t.is_reserved(a));
}

#[test]
fn an_end_is_reserved_once_until_released() {
    let mut t = table();
    let end = TunnelEnd { peer: 4, tid: 9 };
    assert!(t.reserve(end));
    assert!(!t.reserve(end), "already held");
    t.release(end);
    assert!(!t.is_reserved(end));
    assert!(t.reserve(end));
}
