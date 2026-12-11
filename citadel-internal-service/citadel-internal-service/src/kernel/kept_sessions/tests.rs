use super::*;
use std::time::Duration;

/// A shelf whose writes of `stale` take a while, as a slow store's might.
#[derive(Default)]
struct SlowShelf(MemoryShelf);

#[async_trait]
impl SessionShelf for SlowShelf {
    async fn load_all(&self) -> Result<Vec<(u64, Zeroizing<Vec<u8>>)>, String> {
        self.0.load_all().await
    }
    async fn put(&self, cid: u64, record: Zeroizing<Vec<u8>>) -> Result<(), String> {
        if record.as_slice() == b"stale" {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        self.0.put(cid, record).await
    }
    async fn remove(&self, cid: u64) -> Result<(), String> {
        self.0.remove(cid).await
    }
}

async fn settled(shelf: &SlowShelf) -> Vec<(u64, Vec<u8>)> {
    tokio::time::sleep(Duration::from_millis(200)).await;
    let all = shelf.load_all().await.unwrap();
    all.into_iter().map(|(cid, r)| (cid, r.to_vec())).collect()
}

/// Control: apply each change on a task of its own, and the slow write of the stale record
/// lands after the removal asked after it, leaving a session on the shelf that has ended.
#[tokio::test(start_paused = true)]
async fn changes_reach_the_shelf_in_the_order_they_were_asked() {
    let shelf = Arc::new(SlowShelf::default());
    let kept = KeptSessions::start(shelf.clone());
    kept.change(Change::Put(1, Zeroizing::new(b"stale".to_vec())));
    kept.change(Change::Remove(1));
    kept.change(Change::Put(2, Zeroizing::new(b"stale".to_vec())));
    kept.change(Change::Remove(2));
    kept.change(Change::Put(2, Zeroizing::new(b"fresh".to_vec())));
    assert_eq!(settled(&shelf).await, vec![(2, b"fresh".to_vec())]);
}
