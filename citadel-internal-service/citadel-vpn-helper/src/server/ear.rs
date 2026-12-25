//! The OS's word that the network changed, kept through its failures: a socket that breaks is
//! closed and opened again at the next regular look. It must never end the service: a restart
//! would open the network of a tunnel that restores.

use std::io;

use crate::os::watch::Watch;

/// What an ear listens to.
pub trait Tells {
    fn changed(&self) -> io::Result<bool>;
}

impl Tells for Watch {
    fn changed(&self) -> io::Result<bool> {
        Watch::changed(self)
    }
}

pub struct Ear<W: Tells, F: FnMut() -> io::Result<W>> {
    open: F,
    watch: Option<W>,
}

impl<W: Tells, F: FnMut() -> io::Result<W>> Ear<W, F> {
    pub fn new(open: F) -> Self {
        let mut ear = Self { open, watch: None };
        ear.mend();
        ear
    }

    pub fn watch(&self) -> Option<&W> {
        self.watch.as_ref()
    }

    /// Whether the network changed. Unknown is yes: a broken socket may have lost the word.
    pub fn heard(&mut self) -> bool {
        match self.watch.as_ref().map(W::changed) {
            None => false,
            Some(Ok(changed)) => changed,
            Some(Err(e)) => {
                log::error!(
                    "VPN helper: hearing of network changes failed, looking regularly: {e}"
                );
                self.watch = None;
                true
            }
        }
    }

    /// Opens the socket again if it broke. What changed meanwhile is the regular look's to see.
    pub fn mend(&mut self) {
        if self.watch.is_none() {
            match (self.open)() {
                Ok(w) => self.watch = Some(w),
                Err(e) => log::error!("VPN helper: no word of network changes: {e}"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::collections::VecDeque;

    struct Says(RefCell<VecDeque<io::Result<bool>>>);

    impl Tells for Says {
        fn changed(&self) -> io::Result<bool> {
            self.0.borrow_mut().pop_front().unwrap_or(Ok(false))
        }
    }

    #[test]
    fn a_socket_that_breaks_is_said_once_and_opened_again() {
        let opened = Cell::new(0);
        let mut ear = Ear::new(|| {
            opened.set(opened.get() + 1);
            let broken = Err(io::Error::other("gone"));
            let all = [Ok(false), Ok(true), broken, Ok(true)];
            Ok(Says(RefCell::new(all.into())))
        });
        assert!(!ear.heard());
        assert!(ear.heard());
        assert!(ear.heard(), "what it lost may have been a change");
        assert!(ear.watch().is_none() && !ear.heard(), "nothing to wait on");
        ear.mend();
        assert!(ear.watch().is_some());
        ear.mend();
        assert_eq!(opened.get(), 2, "opened again, and once");
    }

    #[test]
    fn a_socket_that_cannot_be_opened_is_tried_again_later() {
        let mut left = 2;
        let mut ear = Ear::new(|| {
            left -= 1;
            match left {
                0 => Ok(Says(RefCell::default())),
                _ => Err(io::Error::other("no")),
            }
        });
        assert!(ear.watch().is_none() && !ear.heard());
        ear.mend();
        assert!(ear.watch().is_some());
    }
}
