//! How fast one account may ask, and how often each limit was met: counted, naming nobody.

use citadel_io::time::Instant;
use std::collections::HashMap;
use std::time::Duration;

/// The computers one account may newly ask for in a [`WINDOW`]. A person changes servers a few
/// times a minute at most.
pub(super) const NEW_IN_WINDOW: u32 = 30;
pub(super) const WINDOW: Duration = Duration::from_secs(60);

/// How often the counts are said, at most.
const SAID_EVERY: Duration = Duration::from_secs(600);

/// Which limit was met.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Over {
    /// An account asks for more computers than it may.
    Account,
    /// More accounts ask for one computer than it may be told of.
    Computer,
    /// An account asks for new computers too fast.
    Rate,
}

#[derive(Debug, Default)]
pub(super) struct Rate {
    /// By account: when its window began, and what it asked for since.
    windows: HashMap<u64, (Instant, u32)>,
}

impl Rate {
    pub(super) fn takes(&mut self, cid: u64, now: Instant) -> bool {
        let (began, asked) = self.windows.entry(cid).or_insert((now, 0));
        if now.duration_since(*began) >= WINDOW {
            (*began, *asked) = (now, 0);
        }
        let takes = *asked < NEW_IN_WINDOW;
        *asked += u32::from(takes);
        takes
    }

    pub(super) fn forget_old(&mut self, now: Instant) {
        let open = |began: Instant| now.duration_since(began) < WINDOW;
        self.windows.retain(|_, (began, _)| open(*began));
    }
}

#[derive(Debug, Default)]
pub(super) struct Counted {
    account: u64,
    computer: u64,
    rate: u64,
    /// The total when it was last said, and when that was.
    said: Option<(u64, Instant)>,
}

impl Counted {
    pub(super) fn count(&mut self, over: Over) {
        let count = match over {
            Over::Account => &mut self.account,
            Over::Computer => &mut self.computer,
            Over::Rate => &mut self.rate,
        };
        *count = count.saturating_add(1);
    }

    pub(super) fn due(&mut self, now: Instant) -> Option<String> {
        let total = self.account + self.computer + self.rate;
        let news = match self.said {
            Some((said, at)) => total != said && now.duration_since(at) >= SAID_EVERY,
            None => total > 0,
        };
        news.then(|| {
            self.said = Some((total, now));
            format!(
                "asks for a VPN confirmation over a limit since the start: {} for too many servers, {} for a server too many ask for, {} too fast",
                self.account, self.computer, self.rate
            )
        })
    }
}
