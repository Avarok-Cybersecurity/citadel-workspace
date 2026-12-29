use super::{AdvertisedListeners, ListenerAdvertError, MAX_ADVERTISED_LISTENERS};
use std::net::SocketAddr;

fn addrs(list: &[&str]) -> Vec<SocketAddr> {
    list.iter().map(|text| text.parse().unwrap()).collect()
}

#[test]
fn a_dual_stack_advertisement_is_kept_in_its_order() {
    let list = addrs(&["203.0.113.5:12349", "[2001:db8::5]:12349"]);
    let advert = AdvertisedListeners::new(list.clone()).unwrap();
    assert_eq!(advert.addrs(), list.as_slice());
}

#[test]
fn nothing_to_advertise_is_refused() {
    assert_eq!(
        AdvertisedListeners::new(Vec::new()),
        Err(ListenerAdvertError::Empty)
    );
}

#[test]
fn an_address_no_client_could_dial_is_refused() {
    for text in [
        "0.0.0.0:12349",
        "[::]:12349",
        "203.0.113.5:0",
        "224.0.0.1:12349",
        "[ff02::1]:12349",
        "255.255.255.255:12349",
        "[::ffff:0.0.0.0]:12349",
    ] {
        let addr: SocketAddr = text.parse().unwrap();
        assert_eq!(
            AdvertisedListeners::new(vec![addr]),
            Err(ListenerAdvertError::NotDialable(addr)),
            "{text}"
        );
    }
}

#[test]
fn a_repeated_address_is_refused() {
    let list = addrs(&["203.0.113.5:12349", "203.0.113.5:12349"]);
    assert_eq!(
        AdvertisedListeners::new(list.clone()),
        Err(ListenerAdvertError::Duplicate(list[0]))
    );
}

#[test]
fn more_than_the_bound_is_refused() {
    let list: Vec<SocketAddr> = (1..=MAX_ADVERTISED_LISTENERS as u16 + 1)
        .map(|port| SocketAddr::from(([203, 0, 113, 5], port)))
        .collect();
    assert_eq!(
        AdvertisedListeners::new(list),
        Err(ListenerAdvertError::TooMany(MAX_ADVERTISED_LISTENERS + 1))
    );
}

#[test]
fn what_is_read_off_the_wire_is_held_to_the_same_rules() {
    let good = addrs(&["[2001:db8::5]:12349"]);
    let bytes = bincode::serialize(&good).unwrap();
    let read: AdvertisedListeners = citadel_io::decode::deserialize(&bytes).unwrap();
    assert_eq!(read.addrs(), good.as_slice());

    let bad = bincode::serialize(&addrs(&["[::]:12349"])).unwrap();
    assert!(citadel_io::decode::deserialize::<AdvertisedListeners>(&bad).is_err());
}
