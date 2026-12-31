use citadel_identity::{ServerKey, SEED_LEN};

use super::*;

const PLAIN: Unpinned = Unpinned {
    plain_name: true,
    signed_up_here: false,
    server_certified: true,
    another_server_before: false,
};

fn key(seed: u8) -> MlDsa65Pk {
    ServerKey::from_seed(&[seed; SEED_LEN]).public_key().clone()
}

/// `trusted` for an account without a pin, of a server naming `named`'s digest and carrying
/// `carried`.
fn unpinned(
    with: Unpinned,
    carried: &MlDsa65Pk,
    named: &MlDsa65Pk,
) -> Result<MlDsa65Pk, NotAccepted> {
    let bytes = carried.as_bytes().as_slice();
    trusted(&Pinned::None, with, Some(bytes), Some(server_id(named)))
}

#[test]
fn without_a_pin_the_carried_key_is_taken_when_it_is_the_one_the_sign_in_named() {
    assert_eq!(unpinned(PLAIN, &key(1), &key(1)), Ok(key(1)));
    assert_eq!(
        unpinned(PLAIN, &key(1), &key(2)),
        Err(NotAccepted::ServerKeyChanged)
    );
}

/// The id is compared whole: one that differs in its last byte alone is another server's.
#[test]
fn an_id_that_differs_in_one_byte_is_not_the_keys() {
    let mut named = server_id(&key(1));
    named[31] ^= 1;
    let carried = key(1);
    let got = trusted(&Pinned::None, PLAIN, Some(carried.as_bytes()), Some(named));
    assert_eq!(got, Err(NotAccepted::ServerKeyChanged));
}

#[test]
fn a_server_that_carries_no_key_or_named_no_id_is_too_old() {
    let carried = key(1);
    let named = Some(server_id(&carried));
    assert_eq!(
        trusted(&Pinned::None, PLAIN, None, named),
        Err(NotAccepted::ServerTooOld)
    );
    assert_eq!(
        trusted(&Pinned::None, PLAIN, Some(carried.as_bytes()), None),
        Err(NotAccepted::ServerTooOld)
    );
}

#[test]
fn bytes_that_are_no_key_are_refused() {
    let got = trusted(&Pinned::None, PLAIN, Some(&[7; 40]), Some([0; 32]));
    assert!(matches!(got, Err(NotAccepted::Refused(_))), "{got:?}");
}

#[test]
fn a_server_with_another_id_than_before_is_never_taken_up() {
    let changed = Unpinned {
        another_server_before: true,
        ..PLAIN
    };
    assert_eq!(
        unpinned(changed, &key(1), &key(1)),
        Err(NotAccepted::ServerKeyChanged)
    );
}

/// `handle@domain` may be an identity account whose pin is on another device: only one signed up
/// on this device by a plain sign-up goes on without a pin.
#[test]
fn an_identity_style_name_needs_the_sign_up_to_have_been_here() {
    let elsewhere = Unpinned {
        plain_name: false,
        ..PLAIN
    };
    assert_eq!(
        unpinned(elsewhere, &key(1), &key(1)),
        Err(NotAccepted::NoPinHere)
    );
    let here = Unpinned {
        signed_up_here: true,
        ..elsewhere
    };
    assert_eq!(unpinned(here, &key(1), &key(1)), Ok(key(1)));
}

#[test]
fn a_server_whose_certificate_nobody_checked_does_not_name_its_own_key() {
    let uncertified = Unpinned {
        server_certified: false,
        ..PLAIN
    };
    assert_eq!(
        unpinned(uncertified, &key(1), &key(1)),
        Err(NotAccepted::UncertifiedServer)
    );
}

/// A pin decides alone, whatever the server carries or names, and a damaged or unproved one is
/// not "no pin".
#[test]
fn a_pin_is_never_set_aside_for_the_carried_key() {
    let pin = Pinned::Key(key(1));
    let (same, other) = (key(1), key(2));
    let of = |pinned: &Pinned, carried: Option<&MlDsa65Pk>| {
        let named = Some(server_id(&key(2)));
        trusted(
            pinned,
            PLAIN,
            carried.map(|k| k.as_bytes().as_slice()),
            named,
        )
    };
    assert_eq!(of(&pin, None), Ok(key(1)));
    assert_eq!(of(&pin, Some(&same)), Ok(key(1)));
    assert_eq!(of(&pin, Some(&other)), Err(NotAccepted::ServerKeyChanged));
    assert_eq!(
        of(&Pinned::Unreadable, Some(&other)),
        Err(NotAccepted::PinUnreadable)
    );
    assert_eq!(
        of(&Pinned::FingerprintOnly, Some(&other)),
        Err(NotAccepted::PinUnproved)
    );
}

/// What the workspace's server says of itself is taken where its list would be: from the server the
/// account pinned, or, without a pin, from one whose word at sign-in is taken.
///
/// Control: leave the pin's digest out, and a server under another key offers itself as the exit.
#[test]
fn a_servers_own_offer_is_taken_only_from_the_accounts_server() {
    let named = |seed| Some(server_id(&key(seed)));
    let pinned = Pinned::Key(key(1));
    let changed = Err(NotAccepted::ServerKeyChanged);
    assert_eq!(is_the_accounts(&pinned, PLAIN, named(1)), Ok(()));
    assert_eq!(is_the_accounts(&pinned, PLAIN, named(2)), changed);
    let too_old = Err(NotAccepted::ServerTooOld);
    assert_eq!(is_the_accounts(&pinned, PLAIN, None), too_old);
    let without = |with, session| is_the_accounts(&Pinned::None, with, session);
    assert_eq!(without(PLAIN, named(2)), Ok(()));
    assert_eq!(without(PLAIN, None), too_old);
    let another = Unpinned {
        another_server_before: true,
        ..PLAIN
    };
    assert_eq!(without(another, named(2)), changed);
    let uncertified = Unpinned {
        server_certified: false,
        ..PLAIN
    };
    let refused = Err(NotAccepted::UncertifiedServer);
    assert_eq!(without(uncertified, named(2)), refused);
    for (pin, why) in [
        (Pinned::Unreadable, NotAccepted::PinUnreadable),
        (Pinned::FingerprintOnly, NotAccepted::PinUnproved),
    ] {
        assert_eq!(is_the_accounts(&pin, PLAIN, named(1)), Err(why));
    }
}
