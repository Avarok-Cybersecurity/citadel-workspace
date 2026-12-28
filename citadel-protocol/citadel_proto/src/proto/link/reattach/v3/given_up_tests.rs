use super::*;

fn digest(seed: u8) -> FrameDigest {
    [seed; 32]
}

fn list(seeds: std::ops::RangeInclusive<u8>) -> GivenUp {
    let mut list = GivenUp::default();
    seeds.for_each(|seed| list.push(digest(seed)));
    list
}

#[test]
fn an_empty_list_adds_nothing_to_a_frame() {
    assert!(GivenUp::default().encoded().is_empty());
    assert_eq!(GivenUp::decode(&[]).unwrap(), GivenUp::default());
}

#[test]
fn a_list_reads_back_as_it_was_written() {
    for last in 1..=8 {
        let named = list(1..=last);
        let bytes = named.encoded();
        assert_eq!(bytes.len(), 1 + usize::from(last) * 32);
        assert_eq!(bytes[0], last);
        assert_eq!(GivenUp::decode(&bytes).unwrap(), named);
    }
}

#[test]
fn a_ninth_digest_takes_the_place_of_the_oldest() {
    let named = list(1..=9);
    let kept: Vec<_> = (2..=9).map(digest).collect();
    assert_eq!(named.digests(), kept.as_slice());
    assert_eq!(named, list(2..=9), "what is left equals a list made of it");
}

#[test]
fn a_list_of_nine_is_refused() {
    let mut bytes = vec![9u8];
    bytes.extend_from_slice(&[7u8; 9 * 32]);
    assert!(GivenUp::decode(&bytes).is_err());
}

#[test]
fn a_list_whose_length_is_not_its_counts_is_refused() {
    let whole = list(1..=3).encoded();
    assert!(GivenUp::decode(&whole[..whole.len() - 1]).is_err(), "short");
    let mut long = whole.clone();
    long.push(0);
    assert!(GivenUp::decode(&long).is_err(), "long");
    let mut miscounted = whole;
    miscounted[0] = 2;
    assert!(GivenUp::decode(&miscounted).is_err(), "a lower count");
    assert!(GivenUp::decode(&[0]).is_err(), "a count of none");
}

#[test]
fn a_list_is_printed_without_its_digests() {
    let printed = format!("{:?}", list(1..=2));
    assert_eq!(printed, "GivenUp(2 named)");
}

#[test]
fn only_a_peer_from_the_release_that_reads_a_list_is_sent_one() {
    use crate::constants::GIVEN_UP_SINCE;
    use embedded_semver::Semver;
    let version = |(major, minor, patch): (u8, u8, u8)| {
        Semver::new(major as _, minor as _, patch as _)
            .to_u32()
            .ok()
    };
    let (major, minor, patch) = GIVEN_UP_SINCE;
    assert!(named_to(version(GIVEN_UP_SINCE)));
    assert!(named_to(version((major, minor, patch + 1))));
    assert!(!named_to(version((major, minor, patch - 1))));
    assert!(!named_to(None), "a peer whose version is unknown");
}
