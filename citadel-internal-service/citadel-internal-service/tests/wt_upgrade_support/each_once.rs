//! The upgrade test's echo check: every message sent came back exactly once.
//!
//! Compared as multisets. The agent runs each request as its own task, so it does not keep
//! order across separate requests; applications get order from ILM, which numbers messages
//! before they reach the agent and delivers them by number (inbound.rs). ILM's tests and the
//! protocol's migrate tests cover order; this check covers loss and repeats.

/// Panics unless the echoes in `heard` starting with `tag` are exactly `sent`, in any order.
pub fn assert_each_once(tag: &str, heard: &[Vec<u8>], sent: &[Vec<u8>]) {
    let mut mine: Vec<&Vec<u8>> = heard
        .iter()
        .filter(|m| m.starts_with(tag.as_bytes()))
        .collect();
    let mut expected: Vec<&Vec<u8>> = sent.iter().collect();
    mine.sort();
    expected.sort();
    assert_eq!(mine, expected, "echoes lost or repeated");
}

#[cfg(test)]
mod tests {
    use super::assert_each_once;

    fn named(tag: &str, ids: &[usize]) -> Vec<Vec<u8>> {
        ids.iter()
            .map(|i| format!("{tag}{i}").into_bytes())
            .collect()
    }

    #[test]
    fn echoes_swapped_and_mixed_with_others_pass() {
        let mut heard = named("t", &[1, 0, 2]);
        heard.push(b"other".to_vec());
        assert_each_once("t", &heard, &named("t", &[0, 1, 2]));
    }

    #[test]
    #[should_panic(expected = "echoes lost or repeated")]
    fn a_lost_echo_fails() {
        assert_each_once("t", &named("t", &[0, 2]), &named("t", &[0, 1, 2]));
    }

    #[test]
    #[should_panic(expected = "echoes lost or repeated")]
    fn a_repeated_echo_fails() {
        assert_each_once("t", &named("t", &[0, 1, 1, 2]), &named("t", &[0, 1, 2]));
    }
}
