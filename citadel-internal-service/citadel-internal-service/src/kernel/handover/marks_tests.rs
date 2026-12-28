use super::*;

const ALICE: u64 = 7;

fn session(one: u8) -> Mark {
    Mark::Session([one; 32])
}

#[test]
fn many_sessions_of_one_number_push_no_other_mark_out() {
    let mut book = Book::default();
    let kept = [(ALICE, Mark::Account), (8, Mark::Account), (8, session(1))];
    for mark in kept {
        book.remember(mark);
    }
    for made_up in 0..=255 {
        book.remember((ALICE, session(made_up)));
    }
    assert!(kept.iter().all(|mark| book.marks.contains(mark)));
    let sessions = book.marks.iter().filter(|one| one.0 == ALICE).count() - 1;
    assert_eq!(sessions, SESSIONS_AT_MOST);
    assert!(book.marks.contains(&(ALICE, session(255))), "the latest");
}

#[test]
fn many_numbers_push_out_the_sessions_first() {
    let mut book = Book::default();
    book.remember((ALICE, Mark::Account));
    for cid in 100..200 {
        for one in 0..SESSIONS_AT_MOST as u8 {
            book.remember((cid, session(one)));
        }
    }
    assert_eq!(book.marks.len(), AT_MOST);
    assert!(book.marks.contains(&(ALICE, Mark::Account)));
}
