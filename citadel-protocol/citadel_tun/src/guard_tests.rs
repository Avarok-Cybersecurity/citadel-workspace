//! The guard's undo order, and the refusal of a table that is not the renderer's, against the fake
//! kernel of `egress_tests`.

use crate::egress::*;
use crate::fake_kernel::{rules, FakeKernel, Log};
use crate::guard::OsGuard;
use citadel_vpn::{ruleset, OwnNetworks};

/// A guard holding a device whose closing is recorded, as `get_from_os()` leaves it.
fn device_guard(log: &Log) -> OsGuard {
    let mut guard = OsGuard::new();
    let log = log.clone();
    guard.push("device", move || {
        log.lock().unwrap().push("close device".into());
        Ok(())
    });
    guard
}

#[test]
fn the_egress_comes_off_newest_first_and_the_device_closes_last() {
    let log = Log::default();
    let mut guard = device_guard(&log);
    let _watch = add_egress(
        &mut guard,
        &rules(false),
        OwnNetworks::default(),
        ("citun0", "eth0"),
        FakeKernel::new(log.clone()),
    )
    .unwrap();
    assert_eq!(guard.pending(), ["exit egress", "device"]);
    drop(guard);
    assert_eq!(
        log.lock().unwrap().clone(),
        [
            "check",
            "install",
            "V4 routes by eth0 [192.0.2.1]",
            "V4 rule citun0",
            "citun0 V4 forwarding=1",
            "eth0 V4 forwarding=1",
            "eth0 V4 forwarding=0",
            "citun0 V4 forwarding=0",
            "V4 no rule citun0",
            "V4 no routes",
            "remove",
            "close device",
        ]
    );
}

#[test]
fn a_failing_undo_does_not_stop_the_ones_after_it() {
    let log = Log::default();
    let mut guard = device_guard(&log);
    guard.push("broken", || Err(std::io::Error::other("gone")));
    drop(guard);
    assert_eq!(log.lock().unwrap().clone(), ["close device"]);
}

#[test]
fn the_rendered_table_passes_the_vet() {
    for v6 in [false, true] {
        let t = ruleset(&rules(v6), &OwnNetworks::default(), "citun0", "eth0").unwrap();
        vet_table(&t).unwrap();
    }
}

#[test]
fn a_malformed_table_never_reaches_the_firewall() {
    let good = ruleset(&rules(false), &OwnNetworks::default(), "citun0", "eth0").unwrap();
    let cases = [
        "flush ruleset\n".to_string(),
        good.replace("table inet citadel_vpn", "table inet filter"),
        format!("{good}table inet other {{\n}}\n"),
        format!("{good}flush ruleset\n"),
        good.replacen('}', "", 1),
        good.replace("\"eth0\"", "\"eth0\" include \"/etc/x\""),
        good.replace("\"eth0\"", "\"ETH 0\""),
        good.replace("drop", "drop # \u{7}"),
        good.replace("  chain input", "  define x = 1\n  chain input"),
    ];
    for bad in cases {
        let log = Log::default();
        let mut k = FakeKernel::new(log.clone());
        let err = apply_table(&mut k, &bad).err();
        assert!(
            matches!(err, Some(EgressError::Malformed(_))),
            "accepted:\n{bad}"
        );
        assert!(log.lock().unwrap().is_empty(), "the firewall saw:\n{bad}");
    }
    let log = Log::default();
    apply_table(&mut FakeKernel::new(log.clone()), &good).unwrap();
    assert_eq!(log.lock().unwrap().clone(), ["check", "install"]);
}
