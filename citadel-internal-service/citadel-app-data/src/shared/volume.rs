//! A shared folder: this member's copy, and its conversation with the others'.

use super::exchange::{Bounds, Exchange, Finished};
use super::limits::Limits;
use super::replica::Replica;
use super::version::{Id, Tree, Version};
use super::view::{view, Shown};
use super::wire::{unpack, MIN_MESSAGE_BYTES};
use crate::fs::Kv;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Error, ErrorKind, Result};
use std::sync::{Arc, Mutex, MutexGuard};

/// What someone else did, once it is in this copy.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    /// A file or directory is new or has new contents.
    Changed {
        path: String,
        by: String,
    },
    Removed {
        path: String,
    },
    /// The copy has no room for `path`, which other members have.
    NoRoom {
        path: String,
    },
}

pub(super) struct State {
    pub tree: Tree,
    pub exchange: Exchange,
    /// Messages this second, and how much of it is over.
    pub sent: u32,
    pub second_ms: u32,
    /// Contents that had no record when this window opened, and how long ago that was.
    pub unnamed: Vec<String>,
    pub unnamed_ms: u32,
}

/// A shared folder; cloning it names the same copy. See the [module](super).
#[derive(Clone)]
pub struct Volume<K> {
    pub(super) replica: Replica<K>,
    state: Arc<Mutex<State>>,
    /// Changes are made one after the other: each replaces what the one before it made.
    pub(super) turn: Arc<tokio::sync::Mutex<()>>,
    pub(super) me: String,
    pub(super) limits: Limits,
}

impl<K: Kv> Volume<K> {
    /// This member's copy of the folder `name`. `me` is the name the topic gives this member's
    /// messages: `AppContext::acting_username`.
    pub async fn open(kv: K, name: &str, me: &str, limits: Limits) -> Result<Volume<K>> {
        if limits.max_message_bytes < MIN_MESSAGE_BYTES || limits.messages_per_s == 0 {
            let why = "a shared folder needs a topic with messages of 5120 bytes or more";
            return Err(Error::new(ErrorKind::InvalidInput, why));
        }
        let named = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.');
        if name.is_empty() || name.len() > 64 || !name.chars().all(named) {
            let why = "a shared folder's name is 1 to 64 letters, digits, '-', '_' and '.'";
            return Err(Error::new(ErrorKind::InvalidInput, why));
        }
        let replica = Replica::new(kv, name);
        let mut tree = Tree::default();
        let found = replica.read_into(&tree).await?;
        for version in &found {
            tree.insert(version.clone());
        }
        // Only what a version in the store has replaced goes now.
        let standing: BTreeSet<Id> = tree.all().map(|(id, _)| *id).collect();
        for old in found.iter().filter(|v| !standing.contains(&v.id())) {
            replica.remove(old).await?;
        }
        let unnamed = replica.unnamed().await?;
        let mut exchange = Exchange::default();
        exchange.greet(&tree, limits.max_message_bytes);
        let state = State {
            tree,
            exchange,
            sent: 0,
            second_ms: 0,
            unnamed,
            unnamed_ms: 0,
        };
        Ok(Volume {
            replica,
            state: Arc::new(Mutex::new(state)),
            turn: Arc::default(),
            me: me.into(),
            limits,
        })
    }

    pub(super) fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|held| held.into_inner())
    }

    /// On the topic again after having been off it: says what this copy has.
    pub fn reconnected(&self) {
        let mut state = self.state();
        let State { tree, exchange, .. } = &mut *state;
        exchange.greet(tree, self.limits.max_message_bytes);
    }

    /// Whether everything this member did has been handed to the topic.
    pub fn is_idle(&self) -> bool {
        self.state().exchange.out.is_empty()
    }

    /// Another window of this member's may have written to the copy (`StorageChanged` for the
    /// store it is in): takes that in.
    pub async fn refresh(&self) -> Result<Vec<Event>> {
        let tree = self.state().tree.clone();
        let found = self.replica.read_into(&tree).await?;
        let mut state = self.state();
        let before = view(&state.tree);
        for version in found {
            state.tree.insert(version);
        }
        Ok(difference(&before, &state.tree))
    }

    /// A message from member `from`, as the host names them. What is not a volume's message, or
    /// not a sound one, changes nothing.
    pub async fn receive(&self, from: &str, message: &[u8]) -> Result<Vec<Event>> {
        let Some(message) = unpack(message) else {
            return Ok(Vec::new());
        };
        let bounds = Bounds {
            max_file_bytes: self.limits.max_file_bytes,
            max_total_bytes: self.limits.max_total_bytes,
            max_message_bytes: self.limits.max_message_bytes,
        };
        let finished = {
            let mut state = self.state();
            let State { tree, exchange, .. } = &mut *state;
            exchange.hear(&self.me, from, message, tree, &bounds)
        };
        match finished {
            Some(finished) => self.take_in(finished).await,
            None => Ok(Vec::new()),
        }
    }

    async fn take_in(&self, (version, contents): Finished) -> Result<Vec<Event>> {
        let _turn = self.turn.lock().await;
        let path = version.path.clone();
        match self.keep(version, contents.as_deref()).await {
            Err(e) if e.kind() == ErrorKind::StorageFull => Ok(vec![Event::NoRoom { path }]),
            events => events,
        }
    }

    /// Adds a version to the copy, whole or not at all.
    pub(super) async fn keep(
        &self,
        version: Version,
        contents: Option<&[u8]>,
    ) -> Result<Vec<Event>> {
        if self.state().tree.knows(&version) {
            return Ok(Vec::new());
        }
        self.check_room(&version)?;
        self.replica.add(&version, contents).await?;
        let (replaced, events) = {
            let mut state = self.state();
            let before = view(&state.tree);
            let replaced = state.tree.insert(version);
            (replaced, difference(&before, &state.tree))
        };
        for old in replaced.unwrap_or_default() {
            self.replica.remove(&old).await?;
        }
        Ok(events)
    }

    fn check_room(&self, version: &Version) -> Result<()> {
        let state = self.state();
        let mut after = state.tree.clone();
        after.insert(version.clone());
        // A change that frees room is let through a folder that is over its limit.
        let more = |now: usize, then: usize, max: usize| then > max && then > now;
        if more(
            state.tree.content_bytes(),
            after.content_bytes(),
            self.limits.max_total_bytes,
        ) || more(state.tree.count(), after.count(), self.limits.max_entries)
        {
            return Err(Error::new(
                ErrorKind::StorageFull,
                "the shared folder is full",
            ));
        }
        Ok(())
    }

    /// Tells the others of what this member made.
    pub(super) fn made(&self, ids: Vec<Id>) {
        let mut state = self.state();
        for id in ids {
            state.exchange.made(id);
        }
    }
}

fn difference(before: &BTreeMap<String, Shown>, tree: &Tree) -> Vec<Event> {
    let after = view(tree);
    let author = |path: &str, shown: &Shown| match shown {
        Shown::File(id) => tree.get(id).map(|v| v.author.clone()),
        Shown::Dir => tree.at(path).next().map(|(_, v)| v.author.clone()),
    };
    let changed = after
        .iter()
        .filter(|(path, shown)| before.get(*path) != Some(shown));
    let changed = changed.map(|(path, shown)| Event::Changed {
        path: path.clone(),
        by: author(path, shown).unwrap_or_default(),
    });
    let gone = before.keys().filter(|path| !after.contains_key(*path));
    changed
        .chain(gone.map(|path| Event::Removed { path: path.clone() }))
        .collect()
}
