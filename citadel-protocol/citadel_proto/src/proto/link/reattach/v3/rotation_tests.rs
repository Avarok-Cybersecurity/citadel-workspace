//! A link's acknowledgement on the wire: its index, and the resumes its client names, in one
//! message.

use super::*;

fn naming(seeds: &[u8]) -> GivenUp {
    let mut given_up = GivenUp::default();
    seeds.iter().for_each(|seed| given_up.push([*seed; 32]));
    given_up
}

#[test]
fn an_acknowledgement_that_names_resumes_carries_its_index_and_the_list_in_its_body() {
    let named = naming(&[1, 2, 3]);
    let body = ack_naming(7, &named);
    assert_eq!(body.len(), 8 + 1 + 3 * 32);
    assert_eq!(ack_read(0, &body), Some((7, named)));
    assert_eq!(
        ack_read(99, &body),
        Some((7, named)),
        "its body gives the index"
    );
}

#[test]
fn an_acknowledgement_without_a_body_is_its_index_alone() {
    assert_eq!(ack_read(7, &[]), Some((7, GivenUp::default())));
    assert_eq!(ack_read(u128::from(u64::MAX) + 1, &[]), None);
}

#[test]
fn a_body_that_is_not_an_index_and_a_list_is_not_an_acknowledgement() {
    let body = ack_naming(7, &naming(&[1, 2]));
    assert_eq!(ack_read(0, &body[..7]), None, "no whole index");
    assert_eq!(ack_read(0, &body[..8]), None, "an index and no list");
    assert_eq!(ack_read(0, &body[..body.len() - 1]), None, "a short list");
    let mut nine = 7u64.to_be_bytes().to_vec();
    nine.push(9);
    nine.extend_from_slice(&[5; 9 * 32]);
    assert_eq!(ack_read(0, &nine), None, "nine named");
}
