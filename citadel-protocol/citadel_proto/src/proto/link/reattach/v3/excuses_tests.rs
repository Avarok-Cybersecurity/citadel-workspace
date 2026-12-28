use super::*;

fn digest(seed: u16) -> FrameDigest {
    let mut digest = [0u8; 32];
    digest[..2].copy_from_slice(&seed.to_be_bytes());
    digest
}

#[test]
fn a_frame_is_known_while_its_version_is_held_and_gone_after() {
    let mut known = Known::default();
    assert_eq!(known.add(digest(1), 10, None), 0);
    assert_eq!(known.add(digest(2), 11, None), 0);
    known.keep_held(10, 12);
    assert!(known.holds(&digest(1)) && known.holds(&digest(2)));
    known.keep_held(11, 12);
    assert!(!known.holds(&digest(1)), "version 10 is no longer held");
    assert!(known.holds(&digest(2)));
    assert_eq!(known.len(), 1);
}

#[test]
fn a_frame_sealed_under_the_version_being_moved_to_is_kept() {
    let mut known = Known::default();
    let _ = known.add(digest(1), 13, None);
    known.keep_held(10, 12);
    assert!(known.holds(&digest(1)), "one past the latest");
    let _ = known.add(digest(2), 14, None);
    known.keep_held(10, 12);
    assert!(!known.holds(&digest(2)), "two past the latest");
}

#[test]
fn versions_that_wrapped_are_still_told_apart() {
    let mut known = Known::default();
    let _ = known.add(digest(1), u32::MAX, None);
    let _ = known.add(digest(2), 1, None);
    let _ = known.add(digest(3), u32::MAX - 1, None);
    known.keep_held(u32::MAX, 1);
    assert!(known.holds(&digest(1)) && known.holds(&digest(2)));
    assert!(!known.holds(&digest(3)), "before the oldest held");
}

#[test]
fn past_its_bound_the_oldest_goes_and_is_counted() {
    let mut known = Known::default();
    let went: u64 = (0..MAX_GIVEN_UP_KEPT as u16)
        .map(|seed| known.add(digest(seed), 10, Some(MAX_GIVEN_UP_KEPT)))
        .sum();
    assert_eq!((went, known.len()), (0, MAX_GIVEN_UP_KEPT));
    assert_eq!(known.add(digest(1_000), 10, Some(MAX_GIVEN_UP_KEPT)), 1);
    assert_eq!(known.len(), MAX_GIVEN_UP_KEPT);
    assert!(!known.holds(&digest(0)), "the oldest went");
    assert!(known.holds(&digest(1)) && known.holds(&digest(1_000)));
}

#[test]
fn a_frame_added_twice_is_kept_once() {
    let mut known = Known::default();
    let _ = known.add(digest(1), 10, Some(2));
    let _ = known.add(digest(1), 10, Some(2));
    let _ = known.add(digest(2), 10, Some(2));
    assert_eq!(known.len(), 2);
    assert!(known.holds(&digest(1)));
}

#[test]
fn without_a_bound_nothing_goes() {
    let mut known = Known::default();
    let went: u64 = (0..1_000)
        .map(|seed| known.add(digest(seed), 10, None))
        .sum();
    assert_eq!((went, known.len()), (0, 1_000));
}
