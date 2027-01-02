//! An exit's record files in memory, on a disk a test breaks, and stops answering.

use super::connection_log::RecordFiles;
use std::collections::BTreeMap;
use std::io;
use std::sync::{Arc, Condvar, Mutex};

#[derive(Default)]
struct State {
    files: BTreeMap<u64, String>,
    broken: bool,
    hangs: bool,
    writes: usize,
}

#[derive(Clone, Default)]
pub(super) struct Disk(Arc<(Mutex<State>, Condvar)>);

impl Disk {
    fn answers<T>(&self, how: impl FnOnce(&mut State) -> T) -> io::Result<T> {
        let state = self.0 .0.lock().unwrap();
        let mut state = self.0 .1.wait_while(state, |state| state.hangs).unwrap();
        match state.broken {
            true => Err(io::Error::other("no space left")),
            false => Ok(how(&mut state)),
        }
    }

    pub(super) fn breaks(&self, broken: bool) {
        self.0 .0.lock().unwrap().broken = broken;
    }

    pub(super) fn hangs(&self, hangs: bool) {
        self.0 .0.lock().unwrap().hangs = hangs;
        self.0 .1.notify_all();
    }

    pub(super) fn put(&self, day: u64, text: &str) {
        let mut state = self.0 .0.lock().unwrap();
        state.files.entry(day).or_default().push_str(text);
    }

    pub(super) fn days(&self) -> Vec<u64> {
        self.0 .0.lock().unwrap().files.keys().copied().collect()
    }

    /// The lines of `day`'s file, none where there is no such file.
    pub(super) fn lines(&self, day: u64) -> Vec<String> {
        let state = self.0 .0.lock().unwrap();
        let text = state.files.get(&day).map(String::as_str);
        text.unwrap_or_default().lines().map(Into::into).collect()
    }

    /// How often something was written.
    pub(super) fn writes(&self) -> usize {
        self.0 .0.lock().unwrap().writes
    }
}

impl RecordFiles for Disk {
    fn days(&self) -> io::Result<Vec<u64>> {
        self.answers(|state| state.files.keys().copied().collect())
    }

    fn read(&self, day: u64, each: &mut dyn FnMut(&str)) -> io::Result<()> {
        self.answers(|state| state.files[&day].split_inclusive('\n').for_each(each))
    }

    fn append(&mut self, day: u64, text: &str) -> io::Result<()> {
        self.answers(|state| {
            state.files.entry(day).or_default().push_str(text);
            state.writes += 1;
        })
    }

    fn delete(&mut self, day: u64) -> io::Result<()> {
        self.answers(|state| drop(state.files.remove(&day)))
    }
}
