//! The exit's egress against a fake kernel: what is set, in what order, what is refused, and that
//! every value comes back exactly. The fake holds values and records writes; it decides nothing.

use crate::egress::*;
use crate::fake_kernel::{rules, FakeKernel, Log};
use crate::guard::OsGuard;
use citadel_vpn::OwnNetworks;

use citadel_vpn::{forwarding_plan, Family, Sysctl, V6Probe};

fn entries(log: &Log) -> Vec<String> {
    log.lock().unwrap().clone()
}

fn own() -> OwnNetworks {
    OwnNetworks::default()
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
    assert!(add_egress(&mut guard, &rules(false), own(), ("citun0", "eth0"), k).is_err());
    let want = ["check", "remove"];
    assert_eq!(entries(&log), want, "no switch is on without the table");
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
    let _watch = add_egress(&mut guard, &rules(false), own(), ("citun0", "eth0"), k).unwrap();
    drop(guard);
    assert!(!entries(&log).iter().any(|e| e.starts_with("eth0")));
}

#[test]
fn v6_uses_the_per_device_switch_where_the_kernel_has_one() {
    let log = Log::default();
    let mut k = FakeKernel::new(log.clone());
    k.force_forwarding = true;
    let values = k.values.clone();
    let mut guard = OsGuard::new();
    let _watch = add_egress(&mut guard, &rules(true), own(), ("citun0", "eth0"), k).unwrap();
    let e = entries(&log);
    assert!(e.contains(&"citun0 force_forwarding=1".into()));
    assert!(e.contains(&"eth0 force_forwarding=1".into()));
    drop(guard);
    assert!(
        values.lock().unwrap().values().all(|v| *v == 0),
        "every switch is back as it was"
    );
}

#[test]
fn v6_rides_the_host_wide_switch_set_up_turned_on_and_never_writes_it() {
    let log = Log::default();
    let k = FakeKernel::new(log.clone());
    let values = k.values.clone();
    values.lock().unwrap().insert(Sysctl::AllForwardingV6, 1);
    let mut guard = OsGuard::new();
    let watch = add_egress(&mut guard, &rules(true), own(), ("citun0", "eth0"), k).unwrap();
    assert!(!entries(&log)
        .iter()
        .any(|e| e.contains("V6 forwarding=") || e.contains("force")));
    watch.check().unwrap();
    values.lock().unwrap().insert(Sysctl::AllForwardingV6, 0);
    assert!(matches!(
        watch.check(),
        Err(EgressError::ForwardingReset(Sysctl::AllForwardingV6))
    ));
    drop(guard);
    assert_eq!(
        values.lock().unwrap()[&Sysctl::AllForwardingV6],
        0,
        "the exit did not touch it"
    );
}

#[test]
fn v6_where_the_kernel_will_not_forward_refuses_to_start_and_changes_nothing() {
    let log = Log::default();
    let mut guard = OsGuard::new();
    let k = FakeKernel::new(log.clone());
    let err = add_egress(&mut guard, &rules(true), own(), ("citun0", "eth0"), k)
        .err()
        .unwrap();
    assert!(matches!(err, EgressError::V6NotForwarded));
    let text = err.to_string();
    for needle in ["force_forwarding", "all.forwarding", "accept_ra"] {
        assert!(text.contains(needle), "{needle} missing from: {text}");
    }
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
    let watch = add_egress(&mut guard, &rules(false), own(), ("citun0", "eth0"), k).unwrap();
    assert!(watch.check().is_ok());
    values.lock().unwrap().insert(v4("eth0"), 0);
    match watch.check() {
        Err(EgressError::ForwardingReset(s)) => assert_eq!(s, v4("eth0")),
        other => panic!("expected a reset, got {other:?}"),
    }
}

#[test]
fn a_running_exit_never_plans_a_host_wide_write() {
    for (force_forwarding, all_forwarding) in [(true, true), (true, false), (false, true)] {
        let probe = V6Probe {
            force_forwarding,
            all_forwarding,
        };
        let plan = forwarding_plan(&rules(true), "citun0", "eth0", probe, true).unwrap();
        assert!(
            plan.set.iter().all(|s| s.sysctl.per_device()),
            "{probe:?}: {plan:?}"
        );
    }
}

/// The table stays, and what its limits have counted with it: only its sets are refilled, and
/// only when the networks are others.
#[test]
fn networks_the_machine_joins_are_blocked_without_a_new_table() {
    let log = Log::default();
    let k = FakeKernel::new(log.clone());
    let mut guard = OsGuard::new();
    let mut watch = add_egress(&mut guard, &rules(false), own(), ("citun0", "eth0"), k).unwrap();
    let before = entries(&log).len();
    watch.follow(own()).unwrap();
    assert_eq!(entries(&log).len(), before, "nothing changed");
    let net = citadel_vpn::IpNet::new("2003:e1:1::".parse().unwrap(), 64).unwrap();
    let joined = OwnNetworks::new(&[net]);
    watch.follow(joined.clone()).unwrap();
    watch.follow(joined.clone()).unwrap();
    assert_eq!(entries(&log)[before..], [joined.refill()]);
}

#[test]
fn an_uplink_with_a_new_router_and_a_rule_somebody_removed_are_put_right() {
    let log = Log::default();
    let k = FakeKernel::new(log.clone());
    let (router, there) = (k.router.clone(), k.there.clone());
    let mut guard = OsGuard::new();
    let mut watch = add_egress(&mut guard, &rules(false), own(), ("citun0", "eth0"), k).unwrap();
    let before = entries(&log).len();
    *router.lock().unwrap() = "192.0.2.9".into();
    there.lock().unwrap().1 = false;
    watch.follow(own()).unwrap();
    watch.follow(own()).unwrap();
    assert_eq!(
        entries(&log)[before..],
        ["V4 routes by eth0 [192.0.2.9]", "V4 rule citun0"]
    );
}

#[test]
fn a_table_removed_behind_the_exit_ends_it() {
    let k = FakeKernel::new(Log::default());
    let there = k.there.clone();
    let mut guard = OsGuard::new();
    let watch = add_egress(&mut guard, &rules(false), own(), ("citun0", "eth0"), k).unwrap();
    assert!(watch.check().is_ok());
    there.lock().unwrap().0 = false;
    assert!(matches!(watch.check(), Err(EgressError::TableGone)));
}

/// As a container engine does when it starts: the switch, and with it every device's, is on.
#[test]
fn a_host_that_begins_to_forward_for_all_keeps_its_exit_and_its_own_forwarding() {
    let k = FakeKernel::new(Log::default());
    let (values, table) = (k.values.clone(), k.table.clone());
    let mut guard = OsGuard::new();
    let mut watch = add_egress(&mut guard, &rules(false), own(), ("citun0", "eth0"), k).unwrap();
    let for_others = "iifname \"eth0\" oifname != \"citun0\" meta nfproto ipv4 drop";
    assert!(table.lock().unwrap().contains(for_others));
    values.lock().unwrap().insert(Sysctl::AllForwardingV4, 1);
    watch.check().unwrap();
    watch.follow(own()).unwrap();
    watch.check().unwrap();
    let now = table.lock().unwrap().clone();
    assert!(!now.contains(for_others), "others are the host's: {now}");
    assert!(now.contains("iifname \"citun0\" drop"), "{now}");
    drop(guard);
    let kept = values.lock().unwrap()[&v4("eth0")];
    assert_eq!(kept, 1, "whoever switched the host over keeps it");
}

/// `force_forwarding` adds to the host-wide switch: a machine that routes IPv6 goes on doing so.
#[test]
fn a_router_of_ipv6_stays_one_beside_the_exits_own_switch() {
    for (routes, closed) in [(0, true), (1, false)] {
        let mut k = FakeKernel::new(Log::default());
        k.force_forwarding = true;
        k.values
            .lock()
            .unwrap()
            .insert(Sysctl::AllForwardingV6, routes);
        let table = k.table.clone();
        let mut guard = OsGuard::new();
        let _watch = add_egress(&mut guard, &rules(true), own(), ("citun0", "eth0"), k).unwrap();
        let for_others = "iifname \"eth0\" oifname != \"citun0\" meta nfproto ipv6 drop";
        assert_eq!(table.lock().unwrap().contains(for_others), closed);
    }
}

/// Answers to clients come from addresses the machine's own tunnel is the way to.
#[test]
fn a_strict_reverse_path_check_is_loosened_on_the_uplink_and_put_back() {
    let k = FakeKernel::new(Log::default());
    let values = k.values.clone();
    let strict = Sysctl::ReversePathV4 {
        device: "eth0".into(),
    };
    values.lock().unwrap().insert(Sysctl::AllReversePathV4, 1);
    let mut guard = OsGuard::new();
    let _watch = add_egress(&mut guard, &rules(false), own(), ("citun0", "eth0"), k).unwrap();
    assert_eq!(values.lock().unwrap()[&strict], 2);
    drop(guard);
    assert_eq!(values.lock().unwrap()[&strict], 0);
}
