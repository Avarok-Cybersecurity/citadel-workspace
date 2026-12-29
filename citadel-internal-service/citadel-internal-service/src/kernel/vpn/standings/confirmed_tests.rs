use super::*;

#[path = "confirmed_rooms_tests.rs"]
mod by_room;

const MIN: Duration = Duration::from_secs(60);
const PEER: u64 = 7;
const YES: Word = Word::Yes { in_rooms: false };
const IN_ROOM: Word = Word::Yes { in_rooms: true };

/// `minutes` after a fixed moment, by both clocks.
struct Clock(At);

impl Clock {
    fn new() -> Self {
        Self(At::now())
    }
    fn at(&self, after: Duration) -> At {
        At {
            awake: self.0.awake + after,
            wall: self.0.wall + after,
        }
    }
}

fn says(heard: u64, words: &[(u64, Word)]) -> ServerSays {
    ServerSays {
        entitled: Default::default(),
        heard,
        confirmed: words.iter().copied().collect(),
    }
}

fn rooms(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(|name| name.to_string()).collect()
}

fn to_workspace() -> Confirmed {
    let mut all = Confirmed::default();
    all.offer_to(OfferedTo::Workspace, BTreeSet::new());
    all
}

#[test]
fn an_account_that_arrives_waits_a_few_seconds_for_the_servers_word() {
    let clock = Clock::new();
    let mut all = to_workspace();
    let start = clock.at(Duration::ZERO);
    assert_eq!(all.standing(PEER, start), Some(Standing::CouldNotCheck));
    all.arrived(PEER, start);
    assert_eq!(all.standing(PEER, clock.at(FIRST_WORD_WAITS / 2)), None);
    let over = clock.at(FIRST_WORD_WAITS);
    assert_eq!(all.standing(PEER, over), Some(Standing::CouldNotCheck));
}

/// Nobody is served on a list of this computer's own: each needs the server's yes besides.
#[test]
fn a_yes_counts_with_whom_the_exit_is_offered_to() {
    let clock = Clock::new();
    let now = clock.at(Duration::ZERO);
    let chosen = |people: &[u64]| OfferedTo::Chosen(people.iter().copied().collect());
    for (offered, word, stands) in [
        (OfferedTo::Workspace, YES, Standing::Served),
        (OfferedTo::Workspace, Word::No, Standing::NotForYou),
        (chosen(&[PEER]), YES, Standing::Served),
        (chosen(&[PEER]), Word::No, Standing::NotForYou),
        (chosen(&[]), YES, Standing::NotForYou),
        (chosen(&[]), IN_ROOM, Standing::Served),
        (OfferedTo::default(), YES, Standing::NotForYou),
    ] {
        let mut all = Confirmed::default();
        all.offer_to(offered.clone(), rooms(&["r"]));
        let round = all.asking(now);
        all.heard(&says(round, &[(PEER, word)]), now);
        assert_eq!(
            all.standing(PEER, now),
            Some(stands),
            "{offered:?} {word:?}"
        );
    }
    let mut named = Confirmed::default();
    named.offer_to(chosen(&[PEER]), BTreeSet::new());
    assert_eq!(named.standing(PEER, now), Some(Standing::CouldNotCheck));
}

/// The word is as old as the question it answers, however late the answer came.
#[test]
fn a_yes_is_good_ten_minutes_from_when_it_was_asked_for() {
    let clock = Clock::new();
    let mut all = to_workspace();
    let round = all.asking(clock.at(Duration::ZERO));
    all.heard(&says(round, &[(PEER, YES)]), clock.at(3 * MIN));
    let last = clock.at(WORD_GOOD_FOR - Duration::from_millis(1));
    assert_eq!(all.standing(PEER, last), Some(Standing::Served));
    assert_eq!(all.told(), [PEER].into());
    assert_eq!(all.next_to_run_out(last), Some(Duration::from_millis(1)));
    let over = clock.at(WORD_GOOD_FOR);
    assert_eq!(all.standing(PEER, over), Some(Standing::CouldNotCheck));
    assert_eq!(all.told(), [PEER].into(), "it may be served again");
}

/// Every reconnect asks anew; without an answer that names the account its word ages on. A
/// server that restarted knows of nobody and names none.
#[test]
fn outages_do_not_add_up() {
    let clock = Clock::new();
    let mut all = to_workspace();
    let round = all.asking(clock.at(Duration::ZERO));
    all.heard(&says(round, &[(PEER, YES)]), clock.at(Duration::ZERO));
    for minute in 1..10 {
        let now = clock.at(minute * MIN);
        let round = all.asking(now);
        if minute % 2 == 0 {
            all.heard(&says(round, &[]), now);
        }
        assert_eq!(all.standing(PEER, now), Some(Standing::Served), "{minute}");
    }
    let over = clock.at(10 * MIN);
    assert_eq!(all.standing(PEER, over), Some(Standing::CouldNotCheck));
    let round = all.asking(over);
    all.heard(&says(round, &[(PEER, YES)]), over);
    assert_eq!(all.standing(PEER, over), Some(Standing::Served));
}

#[test]
fn a_no_ends_at_once_whatever_it_answers() {
    let clock = Clock::new();
    let now = clock.at(Duration::ZERO);
    let mut all = to_workspace();
    let round = all.asking(now);
    all.heard(&says(round, &[(PEER, YES)]), now);
    all.heard(&says(99, &[(PEER, Word::No)]), now);
    assert_eq!(all.standing(PEER, now), Some(Standing::NotForYou));
    all.heard(&says(99, &[(PEER, YES)]), now);
    let undated = all.standing(PEER, now);
    assert_eq!(undated, Some(Standing::NotForYou), "a yes nobody can date");
}

/// The server's words come another way than the member's packets do. One that turned its VPN off
/// and on is served as its new ask is on its way; one that asks no more is served no more.
#[test]
fn a_withdrawn_account_is_served_until_a_new_yes_cannot_be_on_its_way() {
    let clock = Clock::new();
    let start = clock.at(Duration::ZERO);
    let mut all = to_workspace();
    all.arrived(PEER, start);
    let round = all.asking(start);
    all.heard(&says(round, &[(PEER, YES)]), start);
    let off = clock.at(MIN);
    all.heard(&says(round, &[(PEER, Word::Withdrawn)]), off);
    assert_eq!(all.standing(PEER, off), Some(Standing::Served));
    assert_eq!(all.told(), [PEER].into());
    assert_eq!(all.next_to_run_out(off), Some(FIRST_WORD_WAITS));

    // The server says it with every answer: that does not put the end off.
    let later = clock.at(MIN + FIRST_WORD_WAITS / 2);
    all.heard(&says(round, &[(PEER, Word::Withdrawn)]), later);
    let over = clock.at(MIN + FIRST_WORD_WAITS);
    assert_eq!(all.standing(PEER, over), Some(Standing::CouldNotCheck));
    assert_eq!(all.told(), [PEER].into(), "it may ask again");
    assert_eq!(all.next_to_run_out(over), None);
    all.left(PEER);
    all.arrived(PEER, over);
    assert_eq!(all.standing(PEER, over), None, "it may ask as it arrives");

    let round = all.asking(over);
    all.heard(&says(round, &[(PEER, YES)]), over);
    let long_after = clock.at(3 * MIN);
    assert_eq!(all.standing(PEER, long_after), Some(Standing::Served));
}

#[test]
fn a_withdrawal_gives_nobody_what_the_servers_word_did_not() {
    let clock = Clock::new();
    let now = clock.at(Duration::ZERO);
    for before in [None, Some(Word::No)] {
        let mut all = to_workspace();
        let round = all.asking(now);
        let words: Vec<_> = before.map(|word| (PEER, word)).into_iter().collect();
        all.heard(&says(round, &words), now);
        all.heard(&says(round, &[(PEER, Word::Withdrawn)]), now);
        assert_eq!(all.standing(PEER, now), Some(Standing::CouldNotCheck));
        all.arrived(PEER, now);
        assert_eq!(all.standing(PEER, now), None, "its word may be on its way");
    }
    let mut all = to_workspace();
    let round = all.asking(now);
    all.heard(&says(round, &[(PEER, YES)]), now);
    let last = clock.at(WORD_GOOD_FOR - Duration::from_millis(1));
    all.heard(&says(round, &[(PEER, Word::Withdrawn)]), last);
    let over = clock.at(WORD_GOOD_FOR);
    assert_eq!(all.standing(PEER, over), Some(Standing::CouldNotCheck));
    all.heard(&says(round, &[(PEER, Word::No)]), last);
    assert_eq!(all.standing(PEER, last), Some(Standing::NotForYou));
}

/// A computer that slept, and one whose clock was set back: neither keeps a word longer.
#[test]
fn the_ten_minutes_hold_whichever_clock_stands_still() {
    let start = At::now();
    let mut all = to_workspace();
    let round = all.asking(start);
    all.heard(&says(round, &[(PEER, YES)]), start);
    let slept = At {
        wall: start.wall + WORD_GOOD_FOR,
        ..start
    };
    let set_back = At {
        awake: start.awake + WORD_GOOD_FOR,
        wall: start.wall - 60 * MIN,
    };
    for now in [slept, set_back] {
        let stands = all.standing(PEER, now);
        assert_eq!(stands, Some(Standing::CouldNotCheck), "{now:?}");
    }
}

/// A chosen person hears of the offer before asking to be confirmed, and is not served by it.
#[test]
fn a_chosen_person_is_told_of_the_offer_until_the_server_says_no() {
    let now = At::now();
    let mut chosen = Confirmed::default();
    chosen.offer_to(OfferedTo::Chosen([PEER].into()), BTreeSet::new());
    assert_eq!(chosen.told(), [PEER].into());
    assert_ne!(chosen.standing(PEER, now), Some(Standing::Served));
    let round = chosen.asking(now);
    chosen.heard(&says(round, &[(PEER, Word::No)]), now);
    assert!(chosen.told().is_empty());
    let mut all = Confirmed::default();
    all.offer_to(OfferedTo::Workspace, BTreeSet::new());
    assert!(all.told().is_empty(), "nobody is named");
}
