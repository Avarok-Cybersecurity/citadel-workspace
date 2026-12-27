use super::*;

fn peers(of: &[u64]) -> HashMap<u64, &'static str> {
    of.iter().map(|peer_cid| (*peer_cid, "entry")).collect()
}

#[test]
fn only_the_carried_contacts_are_set_aside() {
    let (mut listed, mut carried) = (peers(&[1, 2, 3]), HashMap::new());
    set_aside(&mut listed, &mut carried, |peer_cid| peer_cid != 2);
    assert_eq!(listed.keys().copied().collect::<Vec<_>>(), vec![2]);
    let mut aside: Vec<u64> = carried.keys().copied().collect();
    aside.sort_unstable();
    assert_eq!(aside, vec![1, 3]);
}

#[test]
fn a_contact_set_aside_is_listed_again_once() {
    let (mut listed, mut carried) = (HashMap::new(), peers(&[7]));
    assert!(list_again(&mut listed, &mut carried, 7));
    assert!(listed.contains_key(&7) && carried.is_empty());
    assert!(!list_again(&mut listed, &mut carried, 7));
}

#[test]
fn a_newer_connection_is_not_replaced_by_the_one_set_aside() {
    let mut listed: HashMap<u64, &str> = [(7, "newer")].into_iter().collect();
    let mut carried: HashMap<u64, &str> = [(7, "carried")].into_iter().collect();
    assert!(list_again(&mut listed, &mut carried, 7));
    assert_eq!(listed[&7], "newer");
    assert!(carried.is_empty());
}

#[test]
fn nothing_is_known_of_a_carried_link_while_the_sessions_link_is_not_up() {
    for parked in [true, false] {
        let asked = || panic!("the SDK is not asked while the session's link is down");
        assert_eq!(outcome(false, parked, asked), Carried::Parked);
    }
}

#[test]
fn a_parked_link_is_neither_listed_nor_ended() {
    let asked = || panic!("the SDK is not asked about a parked link");
    assert_eq!(outcome(true, true, asked), Carried::Parked);
}

#[test]
fn a_link_that_is_not_parked_is_listed_if_the_sdk_holds_it_and_ended_if_not() {
    assert_eq!(outcome(true, false, || Some(true)), Carried::Listed);
    assert_eq!(outcome(true, false, || Some(false)), Carried::Ended);
    assert_eq!(outcome(true, false, || None), Carried::Parked);
}
