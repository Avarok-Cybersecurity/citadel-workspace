//! The conversation of `wire`, pure: what arrives and what the folder holds go in, messages to
//! send and finished versions come out.

use super::version::{Id, Tree, Version};
use super::wire::{haves, ids_per_message, Wire};
use crate::blob::sha;
use std::collections::{BTreeMap, VecDeque};

/// A version asked for and not here after this long is asked for again, of whoever has it.
const ASK_AGAIN_MS: u32 = 30_000;
/// After a change, the ids are said again within this long, which finds what a lost message lost.
const SAY_AGAIN_MS: u32 = 300_000;
const MAX_ARRIVING: usize = 64;
const MAX_ASKED: usize = 4096;
/// Answers waiting to be sent; past this, others' questions go unanswered until they ask again.
const MAX_ANSWERS: usize = 4096;

/// Something to send. A version is looked up when its turn comes, so one replaced while it
/// waited is not sent.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Out {
    Say(Wire),
    Put(Id),
    Part { id: Id, at: usize },
}

#[derive(Debug)]
struct Arriving {
    version: Version,
    contents: Vec<u8>,
    /// Pieces here, by where they start.
    pieces: BTreeMap<usize, usize>,
}

#[derive(Debug, Default)]
pub(crate) struct Exchange {
    pub out: VecDeque<Out>,
    asked: BTreeMap<Id, u32>,
    arriving: BTreeMap<Id, Arriving>,
    /// Since the first change after the last `Have`.
    unsaid_ms: Option<u32>,
}

/// A version whole, with its contents if it is a file.
pub(crate) type Finished = (Version, Option<Vec<u8>>);

pub(crate) struct Bounds {
    pub max_file_bytes: usize,
    pub max_total_bytes: usize,
    pub max_message_bytes: usize,
}

impl Exchange {
    /// On the topic, for the first time or again.
    pub fn greet(&mut self, tree: &Tree, max: usize) {
        *self = Exchange::default();
        self.have(tree, max);
    }

    fn have(&mut self, tree: &Tree, max: usize) {
        self.unsaid_ms = None;
        let mut ids: Vec<Id> = tree.all().map(|(id, _)| *id).collect();
        ids.sort();
        self.out.extend(haves(&ids, max).into_iter().map(Out::Say));
    }

    /// This member made a version.
    pub fn made(&mut self, id: Id) {
        self.unsaid_ms.get_or_insert(0);
        self.announce(id);
    }

    fn announce(&mut self, id: Id) {
        if !self.out.contains(&Out::Put(id)) {
            self.out.push_back(Out::Put(id));
        }
    }

    pub fn tick(&mut self, dt_ms: u32, tree: &Tree, max: usize) {
        for age in self.asked.values_mut() {
            *age = age.saturating_add(dt_ms);
        }
        let waited = self.asked.len();
        self.asked.retain(|_, age| *age < ASK_AGAIN_MS);
        let unsaid = self.unsaid_ms.map(|ms| ms.saturating_add(dt_ms));
        self.unsaid_ms = unsaid;
        if self.asked.len() < waited || unsaid.is_some_and(|ms| ms >= SAY_AGAIN_MS) {
            let asked = &self.asked;
            self.arriving.retain(|id, _| asked.contains_key(id));
            self.have(tree, max);
        }
    }

    pub fn hear(
        &mut self,
        me: &str,
        from: &str,
        message: Wire,
        tree: &Tree,
        bounds: &Bounds,
    ) -> Option<Finished> {
        match message {
            Wire::Have { first, last, ids } => {
                self.ask(from, &ids, tree, bounds);
                let theirs = |id: &Id| ids.contains(id) || *id < first || *id > last;
                let more = tree.all().map(|(id, _)| *id).filter(|id| !theirs(id));
                let more: Vec<Id> = more.collect();
                for ids in more.chunks(ids_per_message(bounds.max_message_bytes)) {
                    self.say(Wire::Offer { ids: ids.to_vec() });
                }
                None
            }
            Wire::Offer { ids } => {
                self.ask(from, &ids, tree, bounds);
                None
            }
            Wire::Want { of, ids } => {
                if of == me {
                    for id in ids.into_iter().filter(|id| tree.get(id).is_some()) {
                        self.announce(id);
                    }
                }
                None
            }
            Wire::Put { version, data } => self.put(version, data.map(|d| d.0), tree, bounds),
            Wire::Part { id, at, data } => self.part(id, at as usize, &data.0),
        }
    }

    fn say(&mut self, message: Wire) {
        let out = Out::Say(message);
        if self.out.len() < MAX_ANSWERS && !self.out.contains(&out) {
            self.out.push_back(out);
        }
    }

    fn ask(&mut self, of: &str, ids: &[Id], tree: &Tree, bounds: &Bounds) {
        let known = tree.known();
        let wanted = |id: &&Id| !known.contains(&id.trace()) && !self.asked.contains_key(id);
        let room = MAX_ASKED.saturating_sub(self.asked.len());
        let ids: Vec<Id> = ids.iter().filter(wanted).take(room).copied().collect();
        // The name takes room beside the ids.
        let per_message = ids_per_message(bounds.max_message_bytes - 128);
        for ids in ids.chunks(per_message) {
            self.asked.extend(ids.iter().map(|id| (*id, 0)));
            self.say(Wire::Want {
                of: of.into(),
                ids: ids.to_vec(),
            });
        }
    }

    fn put(
        &mut self,
        version: Version,
        data: Option<Vec<u8>>,
        tree: &Tree,
        bounds: &Bounds,
    ) -> Option<Finished> {
        let id = version.id();
        if !version.is_sound(bounds.max_file_bytes) || tree.knows(&version) {
            self.asked.remove(&id);
            return None;
        }
        let Some((hash, len)) = version.content() else {
            self.asked.remove(&id);
            return Some((version, None));
        };
        let contents = data.or_else(|| (len == 0).then(Vec::new));
        if let Some(contents) = contents {
            self.asked.remove(&id);
            return (contents.len() == len && sha(&contents) == hash)
                .then_some((version, Some(contents)));
        }
        let held: usize = self.arriving.values().map(|a| a.contents.len()).sum();
        let room = self.arriving.len() < MAX_ARRIVING && held + len <= bounds.max_total_bytes;
        if room || self.arriving.contains_key(&id) {
            self.asked.entry(id).or_insert(0);
            let arriving = Arriving {
                version,
                contents: vec![0; len],
                pieces: BTreeMap::new(),
            };
            self.arriving.entry(id).or_insert(arriving);
        }
        None
    }

    fn part(&mut self, id: Id, at: usize, data: &[u8]) -> Option<Finished> {
        let arriving = self.arriving.get_mut(&id)?;
        let end = at.checked_add(data.len())?;
        arriving.contents.get_mut(at..end)?.copy_from_slice(data);
        arriving.pieces.insert(at, end);
        self.asked.insert(id, 0);
        let covered = arriving
            .pieces
            .iter()
            .fold(0, |to, (at, end)| if *at <= to { to.max(*end) } else { to });
        if covered < arriving.contents.len() {
            return None;
        }
        self.asked.remove(&id);
        let done = self.arriving.remove(&id)?;
        let (hash, _) = done.version.content()?;
        (sha(&done.contents) == hash).then_some((done.version, Some(done.contents)))
    }
}
