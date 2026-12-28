//! The query's bytes against `linux/inet_diag.h`, built here field by field.

use super::*;

fn endpoint(addr: &str) -> Endpoint {
    addr.parse::<std::net::SocketAddr>().unwrap().into()
}

pub(crate) struct Told {
    pub family: u8,
    pub state: u8,
    pub local: ([u8; 16], u16),
    pub remote: ([u8; 16], u16),
    pub owner: u32,
    pub inode: u32,
}

pub(crate) fn v4(octets: [u8; 4]) -> [u8; 16] {
    address(IpAddr::from(octets))
}

pub(crate) fn told(owner: u32, inode: u32) -> Told {
    Told {
        family: AF_INET,
        state: TCP_ESTABLISHED,
        local: (v4([127, 0, 0, 1]), 50_001),
        remote: (v4([127, 0, 0, 1]), 40_123),
        owner,
        inode,
    }
}

pub(crate) fn message(kind: u16, flags: u16, seq: u32, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend(((HEADER + body.len()) as u32).to_ne_bytes());
    out.extend(kind.to_ne_bytes());
    out.extend(flags.to_ne_bytes());
    out.extend(seq.to_ne_bytes());
    out.extend([0; 4]);
    out.extend(body);
    out
}

pub(crate) fn socket(seq: u32, told: &Told) -> Vec<u8> {
    let mut body = vec![told.family, told.state, 0, 0];
    body.extend(told.local.1.to_be_bytes());
    body.extend(told.remote.1.to_be_bytes());
    body.extend(told.local.0);
    body.extend(told.remote.0);
    body.extend([0; 12]); // interface, cookie
    body.extend([0; 12]); // expires, queues
    body.extend(told.owner.to_ne_bytes());
    body.extend(told.inode.to_ne_bytes());
    message(SOCK_DIAG_BY_FAMILY, 0, seq, &body)
}

pub(crate) fn error(seq: u32, errno: i32) -> Vec<u8> {
    message(NLMSG_ERROR, 0, seq, &(-errno).to_ne_bytes())
}

pub(crate) fn done(seq: u32) -> Vec<u8> {
    message(NLMSG_DONE, 0, seq, &[0; 4])
}

fn read(datagram: &[u8]) -> Result<(Reply, Vec<SocketRow>), Answered> {
    let mut rows = Vec::new();
    read_reply(datagram, 9, Protocol::Tcp, &mut rows).map(|reply| (reply, rows))
}

#[test]
fn a_single_query_names_both_ends() {
    let asked = tcp_request(endpoint("127.0.0.1:50001"), endpoint("127.0.0.1:40123"), 9);
    assert_eq!(asked.len(), 72);
    assert_eq!(asked[..4], 72u32.to_ne_bytes());
    assert_eq!(
        asked[6..8],
        NLM_F_REQUEST.to_ne_bytes(),
        "one socket, not a list"
    );
    assert_eq!(asked[16..18], [AF_INET, 6]);
    assert_eq!(
        asked[24..28],
        [0xc3, 0x51, 0x9c, 0xbb],
        "ports, in network order"
    );
    assert_eq!(asked[28..32], [127, 0, 0, 1]);
    assert_eq!(asked[44..48], [127, 0, 0, 1]);
}

#[test]
fn a_udp_list_is_filtered_by_the_local_port_alone() {
    let asked = udp_request(Family::V6, 50_001, 9);
    assert_eq!(asked[6..8], (NLM_F_REQUEST | NLM_F_DUMP).to_ne_bytes());
    assert_eq!(asked[16..18], [AF_INET6, 17]);
    assert_eq!(asked[24..28], [0xc3, 0x51, 0, 0]);
    assert_eq!(asked[28..60], [0; 32]);
}

#[test]
fn rows_carry_the_owner_and_fold_mapped_addresses() {
    let mapped = std::net::Ipv4Addr::LOCALHOST.to_ipv6_mapped().octets();
    let mut second = told(1001, 78);
    (second.family, second.local.0, second.remote.0) = (AF_INET6, mapped, mapped);
    let mut datagram = socket(9, &told(1000, 77));
    datagram.extend(socket(9, &second));
    let (reply, rows) = read(&datagram).unwrap();
    assert_eq!(reply, Reply::More);
    assert_eq!(
        rows.iter().map(|r| r.owner).collect::<Vec<_>>(),
        [1000, 1001]
    );
    for row in rows {
        assert_eq!(row.local, endpoint("127.0.0.1:50001"));
        assert_eq!(row.remote, endpoint("127.0.0.1:40123"));
        assert!(row.established);
    }
}

/// A closed socket is listed as user 0's with no inode: it must not read as root's.
#[test]
fn a_socket_nobody_holds_is_no_row() {
    assert_eq!(read(&socket(9, &told(0, 0))).unwrap().1, []);
    assert_eq!(read(&socket(9, &told(0, 5))).unwrap().1.len(), 1);
}

#[test]
fn an_owner_the_system_cannot_name_is_an_error() {
    let unnamed = read(&socket(9, &told(NOBODY_IN_PARTICULAR, 5)));
    assert!(matches!(
        unnamed,
        Err(Answered::Error(LookupError::Failed(_)))
    ));
}

#[test]
fn a_list_that_changed_is_an_error_and_not_a_short_list() {
    let interrupted = message(NLMSG_DONE, NLM_F_DUMP_INTR, 9, &[0; 4]);
    assert_eq!(
        read(&interrupted),
        Err(Answered::Error(LookupError::Changing))
    );
}

#[test]
fn no_datagram_can_make_it_read_past_the_end() {
    let whole = socket(9, &told(1000, 77));
    for cut in 1..whole.len() {
        assert!(read(&whole[..cut]).is_err(), "{cut} bytes");
    }
    for len in [0u32, 1, 15, 16, u32::MAX] {
        let mut lying = whole.clone();
        lying[..4].copy_from_slice(&len.to_ne_bytes());
        assert!(read(&lying).is_err(), "a length of {len}");
    }
    assert!(
        read(&socket(8, &told(1000, 77))).is_err(),
        "another query's answer"
    );
}
