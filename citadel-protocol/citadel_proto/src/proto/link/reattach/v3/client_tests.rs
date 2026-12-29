//! What moves the client's chain, pure: only the answer to the last resume it sent, and only from
//! the link that resume answered.
//!
//! Control: compare neither the attempt nor the index in `answered`: the first two fail.

use super::super::admission_fixture::{frame, link};
use super::super::transcript::generate;
use super::*;

fn client() -> ClientResume {
    let scheme = ResumeSigScheme::FnDsa512Pornin03;
    let (_, signing) = generate(scheme).unwrap();
    ClientResume::new(ResponderId::new([1; 32]), (link(0), 10), scheme, signing)
}

/// Two resumes over link 0, both answered: whichever answer is read first, the client ends on the
/// link the later one made, which is the one the server commits.
#[test]
fn only_the_last_resumes_answer_moves_the_chain() {
    let (first, last) = (frame(0, 1, 10).binding, frame(0, 2, 10).binding);
    for order in [[first, last], [last, first]] {
        let mut client = client();
        let _ = client.ask(ResumeMode::Migrate, || 1);
        let asked = client.ask(ResumeMode::Redial, || 2);
        assert_eq!((asked.0, asked.1), (2, 0));
        for b in order {
            let moved = client.advance(&b, link(10 + b.attempt as u8));
            assert_eq!(moved, b.attempt == 2);
        }
        assert_eq!(client.n, 1);
        assert_eq!(client.link.0, link(12).0);
    }
}

#[test]
fn an_answer_to_a_link_the_chain_left_moves_nothing() {
    let mut client = client();
    let _ = client.ask(ResumeMode::Migrate, || 1);
    client.follow(1, link(1), 10);
    let _ = client.ask(ResumeMode::Redial, || 2);
    assert!(client.answered(&frame(0, 2, 10).binding).is_none());
    assert!(!client.advance(&frame(0, 2, 10).binding, link(9)));
    assert_eq!((client.n, client.link.0), (1, link(1).0));
}

#[test]
fn a_redial_is_waited_for_until_its_answer_or_a_reattach() {
    let mut client = client();
    let _ = client.ask(ResumeMode::Migrate, || 1);
    assert!(!client.redialling());
    let _ = client.ask(ResumeMode::Redial, || 2);
    assert!(client.redialling());
    assert!(client.advance(&frame(0, 2, 10).binding, link(1)));
    assert!(!client.redialling());
    let _ = client.ask(ResumeMode::Redial, || 3);
    client.reattached();
    assert!(!client.redialling());
}

fn rotated(n: u64) -> DeferredLink {
    let (r, version) = ([3; 32], 1);
    DeferredLink { n, r, version }
}

/// Controls: return the deferred link whatever is waited for (the first fails); keep it in
/// `follow` (the last fails).
#[test]
fn a_link_kept_during_a_redial_waits_for_its_end_and_goes_with_its_answer() {
    let mut client = client();
    client.deferred = Some(rotated(1));
    let _ = client.ask(ResumeMode::Redial, || 1);
    assert!(client.take_deferred().is_none(), "the heal is waited for");
    client.reattached();
    assert_eq!(client.take_deferred().map(|kept| kept.n), Some(1));

    client.deferred = Some(rotated(1));
    let _ = client.ask(ResumeMode::Redial, || 2);
    assert!(client.advance(&frame(0, 2, 10).binding, link(1)));
    assert!(client.take_deferred().is_none(), "the heal moved past it");
}

/// Every resume made over the client's link is named by the next one over it, oldest first.
#[test]
fn the_resumes_made_over_a_link_are_named_by_the_next_one_over_it() {
    let mut client = client();
    assert_eq!(client.made_over(0), Some(GivenUp::default()));
    client.made([1; 32]);
    client.made([2; 32]);
    let named = client.made_over(0).expect("the client's own link");
    assert_eq!(named.digests(), &[[1; 32], [2; 32]]);
    assert_eq!(client.made_over(1), None, "a link it does not hold");
}

/// A rotation's link may be acknowledged to nobody, so resumes over it name what was made over
/// the links before it, oldest first, until a resume is answered.
#[test]
fn what_was_made_before_a_rotation_is_named_over_its_link_until_a_resume_is_answered() {
    let mut client = client();
    client.made([1; 32]);
    client.rotated(1, link(1), 10);
    assert_eq!(client.made_over(0), None, "the link it left");
    client.made([2; 32]);
    client.rotated(2, link(2), 10);
    client.made([3; 32]);
    let named = client.made_over(2).expect("the client's own link");
    assert_eq!(named.digests(), &[[1; 32], [2; 32], [3; 32]]);
    let _ = client.ask(ResumeMode::Redial, || 1);
    assert!(client.advance(&frame(2, 1, 10).binding, link(3)));
    assert_eq!(client.made_over(3), Some(GivenUp::default()));
}

#[test]
fn an_answered_resume_empties_what_is_named() {
    let mut client = client();
    let b = frame(0, 1, 10).binding;
    let _ = client.ask(ResumeMode::Redial, || 1);
    client.made([1; 32]);
    assert!(client.advance(&b, link(1)));
    assert_eq!(client.made_over(1), Some(GivenUp::default()));
}

#[test]
fn an_answer_that_moves_nothing_keeps_what_is_named() {
    let mut client = client();
    let _ = client.ask(ResumeMode::Migrate, || 1);
    client.made([1; 32]);
    let _ = client.ask(ResumeMode::Redial, || 2);
    client.made([2; 32]);
    assert!(!client.advance(&frame(0, 1, 10).binding, link(1)));
    let named = client.made_over(0).expect("the chain did not move");
    assert_eq!(named.digests().len(), 2);
}

/// A rekey's link is derived under the version the rekey brings, which the session may not use
/// yet; an answer's link under the version its resume was sealed under.
#[test]
fn a_resume_is_sealed_under_no_version_before_its_links() {
    let mut client = client();
    assert_eq!((client.seals_under(9), client.seals_under(11)), (10, 11));
    client.rotated(1, link(1), 12);
    assert_eq!(client.seals_under(11), 12);
    let _ = client.ask(ResumeMode::Redial, || 1);
    assert!(client.advance(&frame(1, 1, 13).binding, link(2)));
    assert_eq!((client.seals_under(12), client.seals_under(14)), (13, 14));
}
