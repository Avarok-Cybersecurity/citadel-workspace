//! The sending half of a [`Volume`]: what waits to be said, at the topic's pace.

use super::exchange::Out;
use super::volume::{State, Volume};
use super::wire::{pack, Wire, OVERHEAD};
use crate::fs::Kv;
use crate::{MaybeSend, MaybeSync};
use citadel_app_sdk_types::{encode, Bytes};
use std::io::{ErrorKind, Result};

/// How a volume's messages leave: to every other member on the topic.
pub trait Link: MaybeSend + MaybeSync {
    /// Hands one message over. A refusal (the topic is closed, or its rate spent) keeps the
    /// message for the next tick.
    fn publish(&self, message: Vec<u8>) -> Result<()>;
}

/// Contents without a record this long after a window opened are a cut-off's. Another window's
/// may be slower: it writes them again if so, see [`crate::blob`].
const CLEAR_AFTER_MS: u32 = 60_000;

impl<K: Kv> Volume<K> {
    /// Time passed: sends what the topic's rate allows. Call it from the app's `frame`.
    pub async fn tick(&self, link: &impl Link, dt_ms: u32) -> Result<()> {
        {
            let mut state = self.state();
            let State { tree, exchange, .. } = &mut *state;
            exchange.tick(dt_ms, tree, self.limits.max_message_bytes);
            state.second_ms = state.second_ms.saturating_add(dt_ms);
            if state.second_ms >= 1000 {
                state.second_ms = 0;
                state.sent = 0;
            }
        }
        while let Some(next) = self.next() {
            let Some((message, then)) = self.message(&next).await? else {
                continue;
            };
            let refused = link.publish(message).is_err();
            let first = if refused { Some(next) } else { then };
            if let Some(first) = first {
                self.state().exchange.out.push_front(first);
            }
            if refused {
                break;
            }
        }
        self.clear(dt_ms).await
    }

    /// Removes what writes cut off before this window opened left behind.
    async fn clear(&self, dt_ms: u32) -> Result<()> {
        let unnamed = {
            let mut state = self.state();
            state.unnamed_ms = state.unnamed_ms.saturating_add(dt_ms);
            if state.unnamed_ms < CLEAR_AFTER_MS {
                return Ok(());
            }
            std::mem::take(&mut state.unnamed)
        };
        for id in unnamed {
            self.replica.clear(&id).await?;
        }
        Ok(())
    }

    fn next(&self) -> Option<Out> {
        let mut state = self.state();
        if state.sent >= self.limits.messages_per_s {
            return None;
        }
        let next = state.exchange.out.pop_front()?;
        state.sent += 1;
        Some(next)
    }

    /// The message, and what goes right after it. `None` when the version it was about has been
    /// replaced meanwhile.
    async fn message(&self, next: &Out) -> Result<Option<(Vec<u8>, Option<Out>)>> {
        let (id, part) = match next {
            Out::Say(message) => return Ok(Some((pack(message), None))),
            Out::Put(id) => (id, None),
            Out::Part { id, at } => (id, Some(*at)),
        };
        let Some(version) = self.state().tree.get(id).cloned() else {
            return Ok(None);
        };
        let contents = match self.replica.get_contents(&version).await {
            Err(e) if e.kind() == ErrorKind::InvalidData => return Ok(None),
            contents => contents?,
        };
        let room = self.limits.max_message_bytes - OVERHEAD;
        if let Some(at) = part {
            let end = contents.len().min(at + room);
            let then = (end < contents.len()).then_some(Out::Part { id: *id, at: end });
            let data = Bytes(contents[at.min(end)..end].to_vec());
            let at = at as u32;
            return Ok(Some((pack(&Wire::Part { id: *id, at, data }), then)));
        }
        let fits = encode(&version).len() + contents.len() <= room;
        let is_file = version.content().is_some();
        let then = (is_file && !fits).then_some(Out::Part { id: *id, at: 0 });
        let data = (is_file && fits).then_some(Bytes(contents));
        Ok(Some((pack(&Wire::Put { version, data }), then)))
    }
}
