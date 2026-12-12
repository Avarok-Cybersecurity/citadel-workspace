//! An agent stopped at any write while it takes an account's record: the hand-over is made again,
//! and then every message still to be sent is there, once. The store is a stand-in that stops at a
//! chosen write; the SDK's own cannot.

use super::tests::{said, what, ALICE};
use super::*;
use std::sync::Mutex;

#[derive(Default)]
struct Stops {
    account: Mutex<Rows>,
    aside: Mutex<Option<Vec<u8>>>,
    writes_left: Mutex<usize>,
}

impl Stops {
    fn writes(&self) -> Result<(), Refusal> {
        let mut left = self.writes_left.lock().unwrap();
        *left = left.checked_sub(1).ok_or(store_error("stopped"))?;
        Ok(())
    }
}

#[async_trait]
impl AccountValues for Stops {
    async fn rows(&self, _cid: u64) -> Result<Rows, Refusal> {
        Ok(self.account.lock().unwrap().clone())
    }
    async fn put(&self, _cid: u64, key: &str, row: Vec<u8>) -> Result<(), Refusal> {
        self.writes()?;
        let _before = self.account.lock().unwrap().insert(key.to_string(), row);
        Ok(())
    }
    async fn adopt(&self, record: Vec<u8>) -> Result<u64, Refusal> {
        self.writes()?;
        *self.account.lock().unwrap() = bincode2::deserialize(&record).unwrap();
        Ok(ALICE)
    }
    async fn set_aside(&self, _cid: u64) -> Result<Option<Vec<u8>>, Refusal> {
        Ok(self.aside.lock().unwrap().clone())
    }
    async fn put_aside(&self, _cid: u64, rows: Option<Vec<u8>>) -> Result<(), Refusal> {
        self.writes()?;
        *self.aside.lock().unwrap() = rows;
        Ok(())
    }
}

#[tokio::test]
async fn what_was_still_to_be_sent_survives_a_stop_at_any_write() {
    let record = Rows::from([said(1, b"known"), said(2, b"the browser's")]);
    let record = bincode2::serialize(&record).unwrap();
    let mut stops = 0;
    loop {
        let store = Stops::default();
        *store.account.lock().unwrap() =
            Rows::from([said(1, b"known"), said(2, b"mine"), said(3, b"mine too")]);
        *store.writes_left.lock().unwrap() = stops;
        let whole = adopt_keeping_unsent(&store, ALICE, record.clone()).await;

        *store.writes_left.lock().unwrap() = usize::MAX;
        adopt_keeping_unsent(&store, ALICE, record.clone())
            .await
            .unwrap();

        let rows = store.account.lock().unwrap().clone();
        let mut said: Vec<_> = rows.values().map(|row| what(row)).collect();
        said.sort_unstable();
        let mut texts: Vec<_> = said.iter().map(|(_, text)| text.clone()).collect();
        assert!(
            texts.iter().position(|t| t == b"mine") < texts.iter().position(|t| t == b"mine too"),
            "out of order after {stops} writes: {said:?}"
        );
        texts.sort();
        assert_eq!(
            texts,
            [&b"known"[..], b"mine", b"mine too", b"the browser's"],
            "after {stops} writes"
        );
        assert_eq!(*store.aside.lock().unwrap(), None);
        if whole.is_ok() {
            break;
        }
        stops += 1;
    }
    assert!(stops >= 4, "each write was a stop once");
}
