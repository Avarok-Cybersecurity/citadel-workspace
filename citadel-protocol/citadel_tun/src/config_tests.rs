//! Profile selection and packet framing: pure, so they run on any machine.

use crate::batch::*;
use crate::config::*;
use bytes::BytesMut;
use citadel_vpn::Packet;

use ConfigError as E;
use Obtained::*;
use Offload::{Off, On};
use Performance::*;
use Platform::*;

#[test]
fn the_provisional_defaults_are_the_plans() {
    assert_eq!(provisional_defaults(NodeKind::Client), (Balanced, Off));
    assert_eq!(
        provisional_defaults(NodeKind::LinuxExit),
        (MaxThroughput, On)
    );
}

#[test]
fn every_profile_runs_without_offload_everywhere() {
    for platform in [Linux, Other] {
        for obtained in [Adopted, Configured] {
            for profile in [Balanced, MaxThroughput] {
                let d = driver(MIN_MTU, profile, Off, obtained, platform).unwrap();
                assert_eq!(
                    d,
                    Driver {
                        profile,
                        offload: false
                    }
                );
            }
        }
    }
}

#[test]
fn offload_needs_linux_and_a_device_opened_here() {
    for profile in [Balanced, MaxThroughput] {
        for obtained in [Configured, Attached] {
            let d = driver(1280, profile, On, obtained, Linux).unwrap();
            assert_eq!(
                d,
                Driver {
                    profile,
                    offload: true
                }
            );
        }
        assert_eq!(
            driver(1280, profile, On, Adopted, Linux),
            Err(E::OffloadNeedsOpenedDevice)
        );
        assert_eq!(
            driver(1280, profile, On, Configured, Other),
            Err(E::OffloadUnsupported)
        );
        assert_eq!(
            driver(1280, profile, On, Adopted, Other),
            Err(E::OffloadUnsupported)
        );
    }
}

#[test]
fn attaching_to_a_helpers_device_is_linux_only() {
    assert_eq!(
        driver(1280, Balanced, Off, Attached, Other),
        Err(E::AttachNeedsLinux)
    );
    assert!(driver(1280, Balanced, Off, Attached, Linux).is_ok());
}

#[test]
fn an_mtu_below_the_ipv6_minimum_is_refused() {
    assert_eq!(
        driver(1279, Balanced, Off, Adopted, Linux),
        Err(E::Mtu(1279))
    );
    assert!(driver(1500, Balanced, Off, Adopted, Linux).is_ok());
}

#[test]
fn device_names_are_safe_to_write_into_a_rule() {
    assert!(check_name("citun0", Linux).is_ok());
    assert!(check_name("utun7", Other).is_ok());
    for bad in [
        "",
        "Citun0",
        "eth0\"; flush ruleset",
        "../../etc",
        "sixteen-chars-xx",
        "tun0",
    ] {
        let platform = if bad == "tun0" { Other } else { Linux };
        assert_eq!(check_name(bad, platform), Err(E::DeviceName(bad.into())));
    }
}

#[test]
fn a_plain_read_is_split_off_without_copying_and_eof_is_the_end() {
    let mut buf = BytesMut::new();
    ready_read(&mut buf, 1284);
    assert_eq!(buf.len(), 1284);
    buf[..3].copy_from_slice(&[0x45, 1, 2]);
    let p = take_read(&mut buf, 3).unwrap();
    assert_eq!(&p.0[..], &[0x45, 1, 2]);
    assert!(buf.is_empty());
    ready_read(&mut buf, 1284);
    assert_eq!(buf.len(), 1284, "the buffer is ready again after a split");
    assert_eq!(take_read(&mut buf, 0), None);
}

#[test]
fn an_offloaded_read_yields_each_non_empty_segment_once() {
    let mut b = RecvBatch::new(1280);
    assert_eq!((b.bufs.len(), b.original.len()), (BATCH, HEADROOM + 65535));
    for (i, len) in [(0usize, 1280usize), (1, 0), (2, 40)] {
        b.bufs[i][..len].fill(i as u8 + 1);
        b.sizes[i] = len;
    }
    b.sizes[3] = 99; // beyond n: not part of this read
    let got: Vec<Packet> = b.packets(3).collect();
    assert_eq!(got.len(), 2);
    assert_eq!(got[0].0.len(), 1280);
    assert!(got[0].0.iter().all(|x| *x == 1));
    assert_eq!(&got[1].0[..], &[3u8; 40][..]);
}

#[test]
fn a_written_packet_sits_behind_room_for_the_virtio_header() {
    let mut s = SendBatch::with_capacity(BATCH);
    s.push(&Packet(BytesMut::from(&[0x45u8, 9, 9][..])));
    assert_eq!(&s.bufs[0][..HEADROOM], &[0u8; HEADROOM]);
    assert_eq!(&s.bufs[0][HEADROOM..], &[0x45, 9, 9]);
    while !s.is_full() {
        s.push(&Packet(BytesMut::from(&[0x60u8][..])));
    }
    assert_eq!(s.len(), BATCH);
    s.clear();
    assert!(s.is_empty());
}
