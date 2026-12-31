//! Control: return `OlderNode::Other` always, and both tests of an older node here go red.

use super::*;

/// The refusal a node that admits nothing before `oldest` answers `refused` with, as the other
/// node reads it back.
fn refusal(refused: (u8, u8, u8), oldest: (u8, u8, u8)) -> NetworkError {
    let written = |v: (u8, u8, u8)| format!("{}.{}.{}", v.0, v.1, v.2);
    let sent = error!(
        ErrorCode::ProtocolVersionUnsupported,
        written(refused),
        written(oldest)
    );
    NetworkError::from_wire(sent.code_u16(), sent.into_string())
}

#[test]
fn a_node_this_one_refused_as_too_old_is_the_older() {
    let old = Semver::new(0, 12, 4).to_u32().unwrap();
    let refused = check_peer_protocol_version(old).unwrap_err();
    assert_eq!(older_node(&refused), Some(OlderNode::Other));
}

#[test]
fn a_node_this_one_refused_as_of_a_later_release_is_the_newer() {
    let later = Semver::new(0, 13, 0).to_u32().unwrap();
    let refused = check_peer_protocol_version(later).unwrap_err();
    assert_eq!(older_node(&refused), Some(OlderNode::This));
}

#[test]
fn refused_by_the_other_node_this_one_is_older_only_below_what_it_admits() {
    let own = (0, 12, 20);
    let too_old = refusal(own, (0, 12, 30));
    assert_eq!(older_than(own, &too_old), Some(OlderNode::This));
    let of_a_later_release = refusal((0, 13, 1), (0, 12, 18));
    assert_eq!(
        older_than((0, 13, 1), &of_a_later_release),
        Some(OlderNode::Other)
    );
}

#[test]
fn any_other_error_names_neither() {
    assert_eq!(older_node(&error!(ErrorCode::Generic, "0.12.4")), None);
}
