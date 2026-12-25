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
            },
            VpnSupport::Ready,
        ),
    ];
    for (status, expected) in cases {
        assert_eq!(
            helper(status),
            Reading {
                support: expected,
                held: false
            }
        );
    }
}

#[test]
fn a_hold_in_force_reads_as_blocked() {
    let held = helper(HelperStatus::Ready {
        hold_left_secs: Some(120),
    });
    assert_eq!((held.support, held.held), (VpnSupport::Ready, true));
}

#[test]
fn a_restore_that_could_not_finish_names_where_to_look() {
    for (at, page) in [
        (Stuck::Device, VpnStuck::Settings),
        (Stuck::Journal, VpnStuck::Settings),
        (Stuck::Tool, VpnStuck::Settings),
        (Stuck::Route, VpnStuck::Route),
        (Stuck::Dns, VpnStuck::Dns),
        (Stuck::Rules, VpnStuck::Rules),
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
    assert_eq!(helper(HelperStatus::Busy).support, VpnSupport::NeedsHelper);
}
