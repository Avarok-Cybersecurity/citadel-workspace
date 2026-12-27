//! The world the fake ports share with the test (fake.rs says why these exist): the machine and
//! the journal outlive a "killed" helper, and the test sets where the next change fails or dies.

use std::cell::{Cell, RefCell};
use std::io;
use std::rc::Rc;

use crate::fake::Machine;

/// Shared between the fake ports and the test, so a "killed" helper's machine outlives it.
#[derive(Clone, Default)]
pub struct World {
    pub machine: Rc<RefCell<Machine>>,
    pub journal: Rc<RefCell<Option<Vec<u8>>>>,
    /// What the helper remembers beside it.
    pub record: Rc<RefCell<Option<Vec<u8>>>>,
    /// Mutations left before the process is killed (a panic the test catches).
    pub budget: Rc<Cell<Option<usize>>>,
    pub events: Rc<RefCell<Vec<String>>>,
    /// The routes the network gave the machine: not the helper's, so not in the snapshot.
    pub outside: Rc<RefCell<Vec<crate::core::route::Row>>>,
    /// Whether the default route has gone to another link.
    pub moved: Rc<Cell<bool>>,
    /// How often the machine was asked anything: each is a program started.
    pub asked: Rc<Cell<usize>>,
    pub fail_on: Rc<RefCell<Option<&'static str>>>,
}

impl World {
    pub fn new() -> Self {
        let w = Self::default();
        *w.machine.borrow_mut() = Machine::booted();
        w
    }

    pub(crate) fn ask(&self) {
        self.asked.set(self.asked.get() + 1);
    }

    pub(crate) fn spend(&self, what: String) -> io::Result<()> {
        if let Some(n) = self.budget.get() {
            if n == 0 {
                panic!("killed before {what}");
            }
            self.budget.set(Some(n - 1));
        }
        self.fails(&what)?;
        self.events.borrow_mut().push(what);
        Ok(())
    }

    /// Whether the test has `what` fail now.
    pub(crate) fn fails(&self, what: &str) -> io::Result<()> {
        // `a|b` fails either; `norun:` fails as a tool that could not be started.
        let fail = self.fail_on.borrow().and_then(|f| {
            f.split('|')
                .map(|p| p.strip_prefix("norun:").map_or((false, p), |p| (true, p)))
                .find(|(_, p)| what.starts_with(p))
        });
        match fail {
            Some((true, _)) => Err(crate::ports::did_not_run(what, io::ErrorKind::NotFound)),
            Some((false, _)) => Err(io::Error::other(format!("{what} failed"))),
            None => Ok(()),
        }
    }
}
