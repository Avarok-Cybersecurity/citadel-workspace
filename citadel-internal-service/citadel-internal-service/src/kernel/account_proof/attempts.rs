//! Wrong answers this agent judged by itself, counted for each account whatever connection they
//! came on. Where the server judges, it counts them itself; this is for when it cannot be asked.

use parking_lot::Mutex;
use std::collections::HashMap;

const MOST: usize = 5;
/// Short, since a program can use the attempts up for the person too.
const WITHIN_MS: u64 = 60_000;

#[derive(Default)]
pub(crate) struct Attempts(Mutex<HashMap<u64, Vec<u64>>>);

impl Attempts {
    /// Whether an answer for `cid` may be compared here now.
    pub(crate) fn may(&self, cid: u64, now_ms: u64) -> bool {
        let mut all = self.0.lock();
        let Some(wrong) = all.get_mut(&cid) else {
            return true;
        };
        wrong.retain(|at| now_ms.abs_diff(*at) < WITHIN_MS);
        wrong.len() < MOST
    }

    pub(crate) fn wrong(&self, cid: u64, now_ms: u64) {
        self.0.lock().entry(cid).or_default().push(now_ms);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn five_wrong_answers_a_minute_for_one_account_and_no_other() {
        let attempts = Attempts::default();
        for n in 0..5 {
            assert!(attempts.may(7, 1_000 + n));
            attempts.wrong(7, 1_000 + n);
        }
        assert!(!attempts.may(7, 2_000));
        assert!(attempts.may(8, 2_000));
        assert!(attempts.may(7, 1_000 + WITHIN_MS));
    }
}
