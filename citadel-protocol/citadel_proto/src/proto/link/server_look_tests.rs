use super::*;

#[test]
fn looks_leave_half_of_the_resumes_a_minute_to_paths_that_drop() {
    let (reach, start) = (ServerReach::default(), Instant::now());
    for at in 0..LEAVES as u32 {
        assert!(reach.may_leave(start + Duration::from_secs(1) * at));
    }
    assert!(!reach.may_leave(start + Duration::from_secs(30)));
    assert!(reach.may_leave(start + PER), "the first is a minute old");
    assert!(!reach.may_leave(start + PER));
    let resumes = super::super::PRODUCTION_LINK_POLICY.resume;
    assert_eq!(resumes.per, PER);
    assert!(LEAVES * 2 <= resumes.burst as usize);
}

#[test]
fn one_look_is_taken_at_a_time_and_not_right_after_another() {
    let (reach, start) = (ServerReach::default(), Instant::now());
    assert!(reach.may_look(start));
    assert!(!reach.may_look(start + APART), "one is being taken");
    reach.looking.store(false, Ordering::Release);
    assert!(!reach.may_look(start + APART / 2));
    assert!(reach.may_look(start + APART));
}
