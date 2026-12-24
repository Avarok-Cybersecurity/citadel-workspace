//! The exit's egress against a fake kernel: what is set, in what order, what is refused, and that
//! every value comes back exactly. The fake holds values and records writes; it decides nothing.

use crate::egress::*;
use crate::fake_kernel::{label, rules, FakeKernel, Log};
use crate::guard::OsGuard;
use crate::sysctl::Sysctl;

fn entries(log: &Log) -> Vec<String> {
    log.lock().unwrap().clone()
}

fn v4(device: &str) -> Sysctl {
    Sysctl::Forwarding {
        family: Family::V4,
        device: device.into(),
    }
}

#[test]
fn a_failed_install_leaves_every_switch_as_it_was() {
    let log = Log::default();
    let mut k = FakeKernel::new(log.clone());
    k.fail_install = true;
    let mut guard = OsGuard::new();
    assert!(add_egress(&mut guard, &rules(false), "citun0", "eth0", k).is_err());
    let want = [
        "citun0 V4 forwarding=1",
        "eth0 V4 forwarding=1",
        "check",
        "eth0 V4 forwarding=0",
        "citun0 V4 forwarding=0",
    ];
    assert_eq!(entries(&log), want);
    assert!(
        guard.pending().is_empty(),
        "nothing is left for the guard to undo"
    );
}

#[test]
fn a_switch_that_was_already_on_is_left_on() {
    let log = Log::default();
    let k = FakeKernel::new(log.clone());
    k.values.lock().unwrap().insert(v4("eth0"), 1);
    let mut guard = OsGuard::new();
    let _watch = add_egress(&mut guard, &rules(false), "citun0", "eth0", k).unwrap();
    drop(guard);
    assert!(!entries(&log).iter().any(|e| e.starts_with("eth0")));
}

#[test]
fn v6_uses_the_per_device_switch_where_the_kernel_has_one() {
    let log = Log::default();
    let mut k = FakeKernel::new(log.clone());
    k.v6.force_forwarding = true;
    let mut guard = OsGuard::new();
    let _watch = add_egress(&mut guard, &rules(true), "citun0", "eth0", k).unwrap();
    let e = entries(&log);
    assert!(
        e.contains(&"citun0 force_forwarding=1".into())
            && e.contains(&"eth0 force_forwarding=1".into())
    );
    assert!(
        !e.iter().any(|x| x.starts_with("all")),
        "nothing host-wide: {e:?}"
    );
}

#[test]
fn v6_without_per_device_forwarding_goes_host_wide_and_every_value_comes_back_exactly() {
    let log = Log::default();
    let k = FakeKernel::new(log.clone());
    let values = k.values.clone();
    {
        let mut v = values.lock().unwrap();
        v.insert(
            Sysctl::AcceptRa {
                device: "eth0".into(),
            },
            1,
        );
        v.insert(
            Sysctl::Forwarding {
                family: Family::V6,
                device: "lo".into(),
            },
            1,
        );
    }
    let before = values.lock().unwrap().clone();
    let mut guard = OsGuard::new();
    let _watch = add_egress(&mut guard, &rules(true), "citun0", "eth0", k).unwrap();
    {
        let v = values.lock().unwrap();
        assert_eq!(
            v[&Sysctl::AcceptRa {
                device: "eth0".into()
            }],
            2,
            "advertisements still accepted"
        );
        assert_eq!(v[&Sysctl::AllForwardingV6], 1);
        let e = entries(&log);
        let ra = e.iter().position(|x| x == "eth0 accept_ra=2").unwrap();
        let all = e.iter().position(|x| x == "all V6 forwarding=1").unwrap();
        assert!(
            ra < all,
            "accept_ra is raised before forwarding goes host-wide: {e:?}"
        );
    }
    drop(guard);
    let after = values.lock().unwrap().clone();
    for (sysctl, was) in &before {
        assert_eq!(
            after.get(sysctl).copied().unwrap_or(0),
            *was,
            "{}",
            label(sysctl)
        );
    }
    for (sysctl, now) in &after {
        assert_eq!(
            before.get(sysctl).copied().unwrap_or(0),
            *now,
            "{}",
            label(sysctl)
        );
    }
}

#[test]
fn an_uplink_that_takes_no_advertisements_is_not_made_to() {
    let log = Log::default();
    let mut guard = OsGuard::new();
    let _watch = add_egress(
        &mut guard,
        &rules(true),
        "citun0",
        "eth0",
        FakeKernel::new(log.clone()),
    )
    .unwrap();
    assert!(!entries(&log).iter().any(|e| e.contains("accept_ra")));
}

#[test]
fn v6_on_a_host_without_ipv6_refuses_to_start_and_changes_nothing() {
    let log = Log::default();
    let mut k = FakeKernel::new(log.clone());
    k.v6.available = false;
    let mut guard = OsGuard::new();
    let err = add_egress(&mut guard, &rules(true), "citun0", "eth0", k)
        .err()
        .unwrap();
    assert!(matches!(err, EgressError::V6NotForwarded));
    assert!(err.to_string().contains("/proc/sys/net/ipv6"));
    assert!(
        entries(&log).is_empty(),
        "nothing was changed before refusing"
    );
}

#[test]
fn the_watch_sees_a_forwarding_switch_reset_behind_its_back() {
    let k = FakeKernel::new(Log::default());
    let values = k.values.clone();
    let mut guard = OsGuard::new();
    let watch = add_egress(&mut guard, &rules(false), "citun0", "eth0", k).unwrap();
    assert!(watch.check().is_ok());
    values.lock().unwrap().insert(v4("eth0"), 0);
    match watch.check() {
        Err(EgressError::ForwardingReset(s)) => assert_eq!(s, v4("eth0")),
        other => panic!("expected a reset, got {other:?}"),
    }
}
