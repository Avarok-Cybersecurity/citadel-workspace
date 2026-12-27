//! What the helper says by itself, on its connection or in the greeting of the next one: which end
//! it told of, and whether that is this tunnel's.

use citadel_vpn_helper_client::wire::{Ended, Why};
use citadel_vpn_helper_client::Notice;

use super::super::core::{Because, TurnedOnBy};
use super::super::machine::unix_ms;
use super::super::ports::{HelperFailure, News};
use super::HelperSocket;

impl HelperSocket {
    /// Keeps what the helper said by itself for [`Helper::news`]. A connection that cannot be
    /// read has ended, which `is_open` says.
    pub(super) fn read_news(&mut self) {
        let mut ended = Vec::new();
        if let Some(client) = &mut self.client {
            while let Ok(Some(notice)) = client.take_notice() {
                match notice {
                    Notice::DefaultRouteChanged => {}
                    Notice::Ended(end) => ended.push(end),
                }
            }
        }
        for end in ended {
            self.hear(end);
        }
    }

    /// Whether an end the helper greets with is this tunnel's: what the connection before never
    /// heard, a turn-off during a pause too. One from before it had anything there was heard as it
    /// started (`vpn::ended`).
    pub(super) fn concerns(&self, end: &Ended) -> bool {
        self.turned_off_since(end) || self.applied
    }

    /// Whether `end` is a turn-off by hand from after this tunnel was turned on, whatever it has
    /// applied by then: a person may have turned the VPN on after an earlier one. Where a start-up
    /// file did, only the command that turns it on again ends a turn-off, so each counts. The
    /// helper counts by the same clock in whole seconds: a turn-off in the same second counts.
    fn turned_off_since(&self, end: &Ended) -> bool {
        let on_for = (unix_ms() / 1_000).saturating_sub(self.turned_on_ms / 1_000);
        let since =
            self.turned_on_by == TurnedOnBy::StartUpFile || u64::from(end.secs_ago) <= on_for;
        end.why == Why::TurnedOff && since
    }

    /// An end of a tunnel this one has replaced is not this one's, unless the person turned the
    /// VPN off as it was replaced.
    pub(super) fn hear(&mut self, end: Ended) {
        if self.tunnel.is_some_and(|mine| mine != end.tunnel) && !self.turned_off_since(&end) {
            return;
        }
        self.end = Some(end.tunnel);
        self.said = Some(match end.why {
            Why::TurnedOff => News::TurnedOff(end.tunnel),
            Why::WorkspaceAway => News::Ended(end.tunnel, Because::WorkspaceAway),
            Why::AgentSilent | Why::AgentGone => News::Ended(end.tunnel, Because::AgentSilent),
            Why::Unread => News::Ended(end.tunnel, Because::Unread),
        });
        self.nothing_left();
    }

    /// The helper said that nothing of a tunnel's is left.
    pub(super) fn nothing_left(&mut self) {
        self.applied = false;
        self.own.let_go();
    }

    /// Whether the helper has something to tell first: nothing is asked of it for a tunnel or a
    /// block that is over.
    pub(super) fn news_first(&mut self) -> Result<(), HelperFailure> {
        self.read_news();
        match self.said {
            Some(_) => Err(HelperFailure::NotReached(
                "it has news to tell first".into(),
            )),
            None => Ok(()),
        }
    }
}

#[cfg(test)]
#[path = "helper_news_tests.rs"]
mod tests;
