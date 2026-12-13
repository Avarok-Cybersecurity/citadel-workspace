//! Devices that fell behind: their stream reached its cap while they were away, so messages to
//! their account went on to the account's other devices without them. Pure; fanout_ilm.rs and
//! fanout_behind.rs do the reading, writing and sending.
//!
//! A device that is behind gets no new copy in its stream, so the stream never has a hole in the
//! middle: it holds what was queued before it filled, in order. What it missed is owed to it by
//! the record's serial, newest `cap` kept (the fan-out record keeps those messages for it), and
//! counted as lost beyond that. When its stream has emptied (it came back and took everything
//! queued), what is owed is queued after it, oldest first, and the device is no longer behind.
//!
//! Held in memory and restored from the fan-out record, not stored beside it: the record
//! (fanout_stored.rs) keeps each copy's device whole, so what a device is owed is exactly the
//! records it lacks, and `owe_what_is_lacking` reads that back on load (fanout_behind.rs). A
//! second stored copy could only disagree with the record after a crash between two writes.
//! What is not restored is `lost`, which only a log line reports.

/// What one device missed.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Gap {
    /// Serials of fan-out records it is owed, oldest first.
    pub owed: Vec<u64>,
    /// Messages it missed that were not kept for it: more than `cap` went by while it was away.
    pub lost: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BehindBook<P> {
    pub devices: Vec<(P, Gap)>,
}

impl<P> Default for BehindBook<P> {
    fn default() -> Self {
        Self {
            devices: Vec::new(),
        }
    }
}

impl<P: Copy + Eq> BehindBook<P> {
    pub fn is_behind(&self, device: &P) -> bool {
        self.gap(device).is_some()
    }

    pub fn gap(&self, device: &P) -> Option<&Gap> {
        self.devices
            .iter()
            .find(|(d, _)| d == device)
            .map(|(_, g)| g)
    }

    /// `device` missed record `serial`. Keeps the newest `cap` owed; the oldest beyond is lost.
    pub fn missed(&mut self, device: P, serial: u64, cap: usize) {
        let gap = match self.devices.iter().position(|(d, _)| *d == device) {
            Some(at) => &mut self.devices[at].1,
            None => {
                self.devices.push((device, Gap::default()));
                &mut self.devices.last_mut().expect("just pushed").1
            }
        };
        gap.owed.push(serial);
        while gap.owed.len() > cap {
            gap.owed.remove(0);
            gap.lost += 1;
        }
    }

    /// Whether any device is still owed record `serial`: the record is kept until it is not.
    pub fn owes(&self, serial: u64) -> bool {
        self.devices.iter().any(|(_, g)| g.owed.contains(&serial))
    }

    /// `serial` was queued for `device` again: no longer owed.
    pub fn repaid(&mut self, device: &P, serial: u64) {
        if let Some((_, gap)) = self.devices.iter_mut().find(|(d, _)| d == device) {
            gap.owed.retain(|s| *s != serial);
        }
    }

    /// `device` is caught up, or gone from its account: forgotten. Returns what it had.
    pub fn forget(&mut self, device: &P) -> Option<Gap> {
        let at = self.devices.iter().position(|(d, _)| d == device)?;
        Some(self.devices.remove(at).1)
    }

    pub fn behind(&self) -> Vec<P> {
        self.devices.iter().map(|(d, _)| *d).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_newest_are_kept_and_the_rest_counted_lost() {
        let mut book = BehindBook::<u8>::default();
        for serial in 0..5 {
            book.missed(7, serial, 3);
        }
        assert_eq!(
            book.gap(&7),
            Some(&Gap {
                owed: vec![2, 3, 4],
                lost: 2
            })
        );
        assert!(book.owes(2) && !book.owes(1));
    }

    #[test]
    fn repaid_and_forgotten_devices_owe_nothing() {
        let mut book = BehindBook::<u8>::default();
        book.missed(7, 0, 3);
        book.missed(7, 1, 3);
        book.repaid(&7, 0);
        assert!(!book.owes(0) && book.owes(1));
        assert_eq!(book.forget(&7).map(|g| g.owed), Some(vec![1]));
        assert!(!book.is_behind(&7) && !book.owes(1));
    }
}
