//! The fake journal file, beside the fake machine (fake.rs says why these exist).

use std::io;

use crate::core::journal::Journal;
use crate::core::record::Record;
use crate::fake::World;
use crate::ports::JournalStore;

pub struct FakeJournal(pub World);

impl JournalStore for FakeJournal {
    fn load(&mut self) -> io::Result<Option<Vec<u8>>> {
        Ok(self.0.journal.borrow().clone())
    }

    fn save(&mut self, journal: &Journal) -> io::Result<()> {
        self.0
            .spend(format!("save begun={} {:?}", journal.begun, journal.state))?;
        *self.0.journal.borrow_mut() = Some(journal.encode());
        Ok(())
    }

    fn clear(&mut self) -> io::Result<()> {
        self.0.spend("clear".into())?;
        *self.0.journal.borrow_mut() = None;
        Ok(())
    }

    fn record(&mut self) -> io::Result<Option<Vec<u8>>> {
        Ok(self.0.record.borrow().clone())
    }

    fn keep(&mut self, record: &Record) -> io::Result<()> {
        self.0.fails("keep")?;
        *self.0.record.borrow_mut() = Some(record.encode());
        Ok(())
    }
}
