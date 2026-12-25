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
    ClientResume::new(ResponderId::new([1; 32]), link(0), scheme, signing)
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
    client.follow(1, link(1));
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
