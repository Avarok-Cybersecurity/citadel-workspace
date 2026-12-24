//! How much of a browser WebTransport datagram is trusted. Chromium states a `maxDatagramSize` of
//! 1,024, carries 1,200, and drops 1,250 and more without a word (plan 15 §15.5), so a larger
//! stated size is not believed. Firefox and WebKit are not measured yet.
#![cfg_attr(not(target_family = "wasm"), allow(dead_code))]

/// The most a browser datagram is trusted to carry, whatever the browser states.
pub const BROWSER_DATAGRAM_CEILING: usize = 1200;

/// The smaller of what the browser states and [`BROWSER_DATAGRAM_CEILING`]; `None` for none.
pub(crate) fn budget(stated: f64) -> Option<usize> {
    let stated = stated.max(0.0) as usize;
    (stated > 0).then(|| stated.min(BROWSER_DATAGRAM_CEILING))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_browsers_stated_size_is_trusted_only_up_to_the_ceiling() {
        assert_eq!(budget(1024.0), Some(1024));
        assert_eq!(budget(1413.0), Some(BROWSER_DATAGRAM_CEILING));
        assert_eq!(budget(0.0), None);
        assert_eq!(budget(-1.0), None);
    }
}
