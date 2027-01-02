use std::net::Ipv6Addr;

use crate::flow::{flow, Flow, Way};
use crate::ip::{v4_packet, v6_packet};

const OWN: [u8; 4] = [10, 77, 0, 2];
const FAR: [u8; 4] = [198, 51, 100, 7];

fn ports(from: u16, to: u16) -> Vec<u8> {
    [from.to_be_bytes(), to.to_be_bytes()].concat()
}

fn v4(protocol: u8, rest: &[u8]) -> Vec<u8> {
    let mut p = v4_packet(OWN, FAR, 20);
    p[9] = protocol;
    p.extend_from_slice(rest);
    p
}

fn v6(first: u8, rest: &[u8]) -> Vec<u8> {
    let far: Ipv6Addr = "2001:db8::7".parse().unwrap();
    let mut p = v6_packet("fd00:77::2".parse().unwrap(), far);
    p[6] = first;
    p.extend_from_slice(rest);
    p
}

fn read(p: &[u8]) -> (u8, u16, u16) {
    let f = flow(p, Way::FromMember).unwrap();
    (f.protocol, f.own_port, f.port)
}

#[test]
fn both_directions_are_one_connection() {
    let out = v4(6, &ports(50_000, 443));
    let mut back = v4_packet(FAR, OWN, 20);
    back[9] = 6;
    back.extend(ports(443, 50_000));
    let expected = Flow {
        protocol: 6,
        own: OWN.into(),
        own_port: 50_000,
        destination: FAR.into(),
        port: 443,
    };
    assert_eq!(flow(&out, Way::FromMember), Some(expected));
    assert_eq!(flow(&back, Way::ToMember), Some(expected));
}

#[test]
fn ports_are_read_behind_options_and_extension_headers() {
    let mut options = v4_packet(OWN, FAR, 24);
    options[0] = 0x46;
    options[9] = 17;
    options.extend(ports(5_000, 53));
    assert_eq!(read(&options), (17, 5_000, 53));

    // Hop-by-hop of 8 bytes, destination options of 16, authentication of 16, a first fragment.
    let mut chain = vec![60, 0, 0, 0, 0, 0, 0, 0];
    chain.extend([51, 1].into_iter().chain([0; 14]));
    chain.extend([44, 2].into_iter().chain([0; 14]));
    chain.extend([6, 0, 0, 1, 0, 0, 0, 0]);
    chain.extend(ports(50_000, 443));
    assert_eq!(read(&v6(0, &chain)), (6, 50_000, 443));
}

#[test]
fn what_has_no_ports_or_hides_them_is_port_zero() {
    assert_eq!(read(&v4(1, &ports(8, 9))), (1, 0, 0), "ICMP");
    assert_eq!(read(&v4(6, &[1])), (6, 0, 0), "cut short");
    let mut later = v4(17, &ports(1, 2));
    later[7] = 1;
    assert_eq!(read(&later), (17, 0, 0), "a later fragment");
    let mut later = vec![17, 0, 0, 8, 0, 0, 0, 0];
    later.extend(ports(1, 2));
    assert_eq!(read(&v6(44, &later)), (17, 0, 0), "a later IPv6 fragment");
}

#[test]
fn no_chain_of_headers_reads_past_the_packet() {
    for len in 0..64 {
        for first in [0u8, 6, 43, 44, 51, 60, 135] {
            for byte in [0u8, 1, 44, 51, 60, 255] {
                let _ = flow(&v6(first, &vec![byte; len]), Way::FromMember).unwrap();
            }
        }
        let _ = flow(&vec![0x4f; len], Way::FromMember);
    }
    assert_eq!(flow(&[], Way::FromMember), None);
}
