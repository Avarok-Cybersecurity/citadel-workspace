//! When the window is told what the link takes of the picture.

use std::time::Duration;
use web_time::Instant;

/// A smaller picture is wanted soon, a larger one is not.
const LESS_EVERY: Duration = Duration::from_millis(200);
const EVERY: Duration = Duration::from_secs(2);
/// Less than this share of what was last said is worth saying at once.
const LESS: f64 = 0.9;

#[derive(Default)]
pub struct WindowRate(Option<(Instant, u32)>);

impl WindowRate {
    /// `rate`, if it is time to say it.
    pub fn due(&mut self, now: Instant, rate: u32) -> Option<u32> {
        if let Some((at, last)) = self.0 {
            let every = match f64::from(rate) < f64::from(last) * LESS {
                true => LESS_EVERY,
                false => EVERY,
            };
            if now.duration_since(at) < every {
                return None;
            }
        }
        self.0 = Some((now, rate));
        Some(rate)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn less_is_said_soon_and_anything_else_now_and_then() {
        let start = Instant::now();
        let ms = |ms| start + Duration::from_millis(ms);
        let mut rate = WindowRate::default();
        assert_eq!(rate.due(ms(0), 500), Some(500));
        assert_eq!(rate.due(ms(100), 300), None);
        assert_eq!(rate.due(ms(200), 300), Some(300));
        assert_eq!(rate.due(ms(1_000), 900), None);
        assert_eq!(rate.due(ms(1_000), 290), None);
        assert_eq!(rate.due(ms(2_200), 900), Some(900));
        assert_eq!(rate.due(ms(4_200), 900), Some(900));
    }
}
