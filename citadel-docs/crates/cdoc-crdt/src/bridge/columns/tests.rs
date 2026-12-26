//! Column keys sort where they are made.

use super::*;

fn key(s: &str) -> ColumnKey {
    ColumnKey(s.to_owned())
}

#[test]
fn a_key_between_two_sorts_between_them() {
    let writer = Id::new(crate::id::ClientId(7), 3);
    for (l, r) in [("81", "91"), ("81", "8100001"), ("f1", "f11"), ("01", "11")] {
        let m = ColumnKey::between(Some(&key(l)), Some(&key(r)), writer);
        assert!(key(l) < m && m < key(r), "{l} < {m:?} < {r}");
    }
    let last = ColumnKey::between(Some(&key("ff1")), None, writer);
    assert!(key("ff1") < last);
    let first = ColumnKey::between(None, Some(&key("001")), writer);
    assert!(first < key("001"));
}

#[test]
fn initial_keys_sort_in_column_order() {
    let keys = ColumnKey::initial(40);
    assert!(keys.windows(2).all(|w| w[0] < w[1]));
}
