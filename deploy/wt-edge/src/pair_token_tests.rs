use super::*;

const SECRET: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const RELAY: &str = "turn1";
const PAIR: [u8; 16] = [7; 16];
const TAG: [u8; 12] = [9; 12];
const NOW: u64 = 1_800_000_000;

struct Fields {
    version: u8,
    side: u8,
    expires: u64,
    rate: u32,
}

const GOOD: Fields = Fields {
    version: VERSION,
    side: 0,
    expires: NOW + 60,
    rate: 250_000,
};

fn body(f: &Fields) -> Vec<u8> {
    let mut body = vec![f.version];
    body.extend_from_slice(&PAIR);
    body.push(f.side);
    body.extend_from_slice(&f.expires.to_be_bytes());
    body.extend_from_slice(&TAG);
    body.extend_from_slice(&f.rate.to_be_bytes());
    body
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// What the Worker does: the body, then its MAC for `relay`, as hex.
fn mint(secret: &str, relay: &str, f: &Fields) -> String {
    let mut bytes = body(f);
    let tag = sign(&key(secret), relay, &bytes);
    bytes.extend_from_slice(&tag);
    hex(&bytes)
}

fn check(token: &str) -> Result<Claim, Invalid> {
    verify(token, RELAY, &[key(SECRET)], NOW)
}

#[test]
fn a_fresh_token_names_its_pair_side_tag_and_rate() {
    for (side, want) in [(0, Side::A), (1, Side::B)] {
        let claim = check(&mint(SECRET, RELAY, &Fields { side, ..GOOD })).unwrap();
        let expected = Claim {
            pair: PAIR,
            side: want,
            tag: TAG,
            bytes_per_second: 250_000,
        };
        assert_eq!(claim, expected);
    }
    assert_eq!(Side::A.other(), Side::B);
}

#[test]
fn another_relays_secret_or_id_or_a_changed_byte_is_forged() {
    let other = SECRET.replace('0', "1");
    assert_eq!(check(&mint(&other, RELAY, &GOOD)), Err(Invalid::Forged));
    assert_eq!(check(&mint(SECRET, "turn2", &GOOD)), Err(Invalid::Forged));
    let token = mint(SECRET, RELAY, &GOOD);
    // The last hex digit of the pair id, the tag, the rate, then the MAC.
    for at in [2 * 17 - 1, 2 * 38 - 1, 2 * 42 - 1, HEX_LEN - 1] {
        let mut t = token.clone().into_bytes();
        t[at] = if t[at] == b'0' { b'1' } else { b'0' };
        let t = String::from_utf8(t).unwrap();
        assert_eq!(check(&t), Err(Invalid::Forged), "digit {at}");
    }
}

#[test]
fn during_a_rotation_either_secret_is_accepted() {
    let previous = SECRET.replace('0', "1");
    let keys = [key(SECRET), key(&previous)];
    for secret in [SECRET, previous.as_str()] {
        assert!(verify(&mint(secret, RELAY, &GOOD), RELAY, &keys, NOW).is_ok());
    }
    assert_eq!(
        verify(&mint(SECRET, RELAY, &GOOD), RELAY, &[], NOW),
        Err(Invalid::Forged)
    );
}

#[test]
fn the_edge_secret_itself_is_not_the_key() {
    let mut bytes = body(&GOOD);
    let raw = hmac::Key::new(hmac::HMAC_SHA256, SECRET.as_bytes());
    let tag = sign(&raw, RELAY, &bytes);
    bytes.extend_from_slice(&tag);
    assert_eq!(check(&hex(&bytes)), Err(Invalid::Forged));
}

#[test]
fn an_expired_token_is_refused_at_its_second() {
    assert!(check(&mint(
        SECRET,
        RELAY,
        &Fields {
            expires: NOW + 1,
            ..GOOD
        }
    ))
    .is_ok());
    let at_expiry = mint(
        SECRET,
        RELAY,
        &Fields {
            expires: NOW,
            ..GOOD
        },
    );
    assert_eq!(check(&at_expiry), Err(Invalid::Expired));
}

#[test]
fn a_malformed_token_is_refused() {
    let good = mint(SECRET, RELAY, &GOOD);
    for bad in [
        String::new(),
        good[..HEX_LEN - 2].to_string(),
        format!("{good}00"),
        good.to_uppercase(),
        good.replacen(&good[..2], "zz", 1),
        mint(
            SECRET,
            RELAY,
            &Fields {
                version: VERSION + 1,
                ..GOOD
            },
        ),
        mint(SECRET, RELAY, &Fields { side: 2, ..GOOD }),
        mint(SECRET, RELAY, &Fields { rate: 0, ..GOOD }),
    ] {
        assert_eq!(check(&bad), Err(Invalid::Malformed), "{bad}");
    }
}

/// A flat JSON object's value for `name`, unquoted: enough for the fixture, which is ours.
fn field<'a>(json: &'a str, name: &str) -> &'a str {
    let at = json
        .find(&format!("\"{name}\":"))
        .unwrap_or_else(|| panic!("{name}"));
    let rest = json[at + name.len() + 3..].trim_start();
    let end = rest.find([',', '\n', '}']).unwrap();
    rest[..end].trim().trim_matches('"')
}

/// The vector the Worker's minter must reproduce byte for byte, made outside this code.
#[test]
fn the_shared_fixture_verifies_and_says_what_it_was_made_from() {
    let json = include_str!("../tests/fixtures/pair-token.json");
    let now: u64 = field(json, "now").parse().unwrap();
    let keys = [key(field(json, "edge_secret"))];
    let claim = verify(field(json, "token"), field(json, "relay_id"), &keys, now).unwrap();
    assert_eq!(hex(&claim.pair), field(json, "pair"));
    assert_eq!(hex(&claim.tag), field(json, "tag"));
    assert_eq!(claim.side, Side::B);
    assert_eq!(field(json, "side"), "1");
    assert_eq!(
        claim.bytes_per_second.to_string(),
        field(json, "bytes_per_second")
    );
}
