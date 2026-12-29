use super::*;

fn helper(status: HelperStatus) -> Reading {
    read(DeviceSource::Helper, false, || status)
}

#[test]
fn a_page_has_no_device_and_never_asks_the_helper() {
    let asked = std::cell::Cell::new(false);
    let answer = read(DeviceSource::None, false, || {
        asked.set(true);
        HelperStatus::Missing
    });
    assert_eq!(answer.support, VpnSupport::NoDevice);
    assert!(!asked.get());
}

#[test]
fn the_helpers_answer_decides_a_native_agents_support() {
    let cases = [
        (HelperStatus::Missing, VpnSupport::NeedsHelper),
        (HelperStatus::NotTheAgent, VpnSupport::NeedsPackage),
        (
            HelperStatus::NeedsUpdate {
                helper: 1,
                agent: 2,
            },
            VpnSupport::HelperOutdated {
                helper: 1,
                agent: 2,
            },
        ),
        (
            HelperStatus::Ready {
                hold_left_secs: None,
                ended: None,
            },
            VpnSupport::Ready,
        ),
    ];
    for (status, expected) in cases {
        assert_eq!(
            helper(status),
            Reading {
                support: expected,
                held: false,
                ended: None,
                approval_helps: false,
                unfit: None,
            }
        );
    }
}

#[test]
fn a_hold_in_force_reads_as_blocked() {
    let held = helper(HelperStatus::Ready {
        hold_left_secs: Some(120),
        ended: None,
    });
    assert_eq!((held.support, held.held), (VpnSupport::Ready, true));
}

#[test]
fn a_restore_that_could_not_finish_names_where_to_look() {
    for (at, page) in [
        (Stuck::Device, VpnStuck::Device),
        (Stuck::Route, VpnStuck::Route),
        (Stuck::Dns, VpnStuck::Dns),
        (Stuck::Rules, VpnStuck::Rules),
        (Stuck::Journal, VpnStuck::Journal),
        (Stuck::Tool, VpnStuck::Tool),
    ] {
        let reading = helper(HelperStatus::RecoveryFailed { at });
        assert_eq!(
            reading.support,
            VpnSupport::HelperRecoveryFailed { at: page }
        );
    }
}

#[test]
fn a_busy_helper_is_ready_only_for_the_tunnel_holding_it() {
    assert_eq!(
        read(DeviceSource::Helper, true, || HelperStatus::Busy).support,
        VpnSupport::Ready
    );
    assert_eq!(helper(HelperStatus::Busy).support, VpnSupport::HelperInUse);
}

#[test]
fn approval_helps_only_a_person_the_helper_turned_away() {
    let turned_away = helper(HelperStatus::NotAuthorised);
    assert_eq!(turned_away.support, VpnSupport::NeedsHelper);
    assert!(turned_away.approval_helps);
}
