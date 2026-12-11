//! One device mailbox, two readers: the account's windows (`MailboxTake`/`MailboxCommit`) and
//! the account's ILM, whose frames to the account's other devices ride the same mailbox
//! (kernel/ilm/own_mailbox.rs). Each reader is handed only its own items, and the mailbox is
//! committed past an item only once its reader kept it: a sender's items commit cumulatively,
//! so one reader's commit never lets go of the other's unread item. A wake (kernel/ilm/wake.rs)
//! has no reader: it is kept the moment it arrives. Pure.

use citadel_multipath::inbox::Received;
use citadel_multipath::messenger::Inbound;
use citadel_multipath::{DeviceId, Seq};
use std::collections::BTreeMap;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Reader {
    Windows,
    Ilm,
    Wake,
}

impl Reader {
    fn of(body: &[u8]) -> Self {
        if crate::kernel::ilm::is_ilm_frame(body) {
            Reader::Ilm
        } else if crate::kernel::ilm::is_wake_body(body) {
            Reader::Wake
        } else {
            Reader::Windows
        }
    }
}

#[derive(Default)]
pub(crate) struct Split {
    windows: Inbound,
    ilm: Vec<Received>,
    /// Wakes absorbed and not yet let go.
    wakes: Vec<(DeviceId, Seq)>,
    /// Every item handed in and not yet committed, by sender: whose it is, and whether kept.
    open: BTreeMap<DeviceId, BTreeMap<Seq, (Reader, bool)>>,
}

impl Split {
    /// What the messenger produced: each item to its reader; receipts are the windows'.
    pub(crate) fn absorb(&mut self, more: Inbound) {
        for item in more.received {
            let reader = Reader::of(&item.body);
            let open = self.open.entry(item.from).or_default();
            if open.insert(item.seq, (reader, false)).is_some() {
                continue;
            }
            match reader {
                Reader::Windows => self.windows.received.push(item),
                Reader::Ilm => self.ilm.push(item),
                Reader::Wake => self.wakes.push((item.from, item.seq)),
            }
        }
        self.windows.delivered.extend(more.delivered);
        self.windows.expired.extend(more.expired);
    }

    pub(crate) fn take_windows(&mut self) -> Inbound {
        std::mem::take(&mut self.windows)
    }

    pub(crate) fn take_ilm(&mut self) -> Vec<Received> {
        std::mem::take(&mut self.ilm)
    }

    /// The wakes absorbed since the last call, kept: what may now be committed (`kept`).
    pub(crate) fn keep_wakes(&mut self) -> Vec<Received> {
        let wakes = std::mem::take(&mut self.wakes);
        self.kept(Reader::Wake, &wakes)
    }

    /// `reader` kept its items through each seq given. Returns how far each sender may now be
    /// committed: through the last item with nothing unkept before it.
    pub(crate) fn kept(&mut self, reader: Reader, through: &[(DeviceId, Seq)]) -> Vec<Received> {
        let mut commit = Vec::new();
        for (from, seq) in through {
            let Some(open) = self.open.get_mut(from) else {
                continue;
            };
            for (_, (owner, kept)) in open.range_mut(..=*seq) {
                *kept |= *owner == reader;
            }
            let done: Vec<Seq> = open
                .iter()
                .take_while(|(_, (_, kept))| *kept)
                .map(|(seq, _)| *seq)
                .collect();
            if let Some(last) = done.last() {
                commit.push(Received {
                    from: *from,
                    id: citadel_multipath::MessageId([0; 16]),
                    seq: *last,
                    body: Vec::new(),
                });
            }
            for seq in done {
                open.remove(&seq);
            }
        }
        commit
    }
}

#[cfg(test)]
#[path = "split_tests.rs"]
mod tests;
