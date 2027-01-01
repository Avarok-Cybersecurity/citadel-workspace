//! `CanvasPixels`' check, over the corpus the page's own check is held to, and its wire.

use citadel_app_sdk_types::abi::{ABI_MINOR, ABI_MINOR_PIXELS};
use citadel_app_sdk_types::calls::pixels::PixelsSpent;
use citadel_app_sdk_types::calls::{
    CanvasPixelSize, CanvasPixels, HostFetchHop, HostFetchHopOpen, PixelPart,
};
use citadel_app_sdk_types::{decode, encode, Capability, Group, HostOp, Refused};
use serde_json::Value;

fn n(v: &Value) -> u32 {
    v.as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .expect("a u32")
}

fn part(v: &Value) -> PixelPart {
    PixelPart {
        at: n(&v[0]),
        len: n(&v[1]),
        row_bytes: n(&v[2]),
        x: n(&v[3]),
        y: n(&v[4]),
        width: n(&v[5]),
        height: n(&v[6]),
    }
}

#[test]
fn the_corpus_is_judged_as_it_says() {
    let corpus: Value = serde_json::from_str(include_str!("pixels-corpus.json")).unwrap();
    let canvas = (n(&corpus["canvas"][0]), n(&corpus["canvas"][1]));
    let cases = corpus["cases"].as_array().unwrap();
    assert!(cases.len() > 15);
    for case in cases {
        let spent = PixelsSpent {
            parts: case["spent"][0].as_u64().unwrap_or(0) as usize,
            area: case["spent"][1].as_u64().unwrap_or(0),
        };
        let parts = case["parts"].as_array().unwrap().iter().map(part).collect();
        let got = CanvasPixels { parts }
            .check(corpus["memory"].as_u64().unwrap(), canvas, spent)
            .map_err(|e| e.refusal());
        match (&case["want"], got) {
            (Value::String(why), Err(Refused::Policy(w) | Refused::Limit(w))) => {
                assert_eq!(&w, why, "{}", case["name"])
            }
            (want, Ok(s)) => assert_eq!(
                (Some(s.parts as u64), Some(s.area)),
                (want[0].as_u64(), want[1].as_u64()),
                "{}",
                case["name"]
            ),
            (want, got) => panic!("{}: wanted {want}, got {got:?}", case["name"]),
        }
    }
}

/// The pixels stay where they are: what crosses is their address.
#[test]
fn a_call_is_small_whatever_it_shows() {
    let call = CanvasPixels {
        parts: vec![PixelPart {
            at: 1 << 24,
            len: 7680 * 4320 * 4,
            row_bytes: 7680 * 4,
            x: 0,
            y: 0,
            width: 7680,
            height: 4320,
        }],
    };
    let bytes = encode(&call);
    assert!(bytes.len() < 128, "{}", bytes.len());
    assert_eq!(decode::<CanvasPixels>(&bytes), Ok(call));
}

#[test]
fn the_ops_are_numbered_and_granted() {
    assert_eq!(ABI_MINOR_PIXELS, 7);
    const { assert!(ABI_MINOR >= ABI_MINOR_PIXELS) };
    assert_eq!((CanvasPixels::GROUP, CanvasPixels::OP), (Group::Canvas, 4));
    assert_eq!(CanvasPixelSize::OP, 5);
    assert_eq!((HostFetchHop::GROUP, HostFetchHop::OP), (Group::Net, 6));
    assert_eq!(HostFetchHopOpen::OP, 7);
    assert_eq!(CanvasPixelSize {}.granted_by(), [Capability::Canvas]);
}
