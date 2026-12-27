#![allow(dead_code)]
use citadel_app_data::fs::{Kv, KvPage, MemKv};
use citadel_app_data::shared::{Event, Limits, Link, Volume};
use std::io::{Error, ErrorKind, Result};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

pub const LIMITS: Limits = Limits::for_topic(16_384, 4);

/// Runs a test once per kind of folder; `root` is where in it the test may work.
#[macro_export]
macro_rules! on_every_folder {
    ($name:ident, |$fs:ident, $root:ident| $body:block) => {
        mod $name {
            use super::*;
            use citadel_app_data::fs::{Disk, KvFs, MemKv};
            use citadel_app_data::shared::Volume;

            #[tokio::test]
            async fn private() {
                let ($fs, $root) = (KvFs::new(MemKv::default()), PathBuf::new());
                $body
            }

            #[tokio::test]
            async fn shared() {
                let volume = Volume::open(MemKv::default(), "team", "ann", support::LIMITS).await;
                let ($fs, $root) = (volume.unwrap(), PathBuf::new());
                $body
            }

            #[tokio::test]
            async fn disk() {
                let dir = tempfile::tempdir().unwrap();
                let ($fs, $root) = (Disk, dir.path().to_path_buf());
                $body
            }
        }
    };
}

pub fn refused<T>(result: Result<T>, kind: ErrorKind) {
    match result {
        Ok(_) => panic!("expected {kind:?}, and it was done"),
        Err(e) => assert_eq!(e.kind(), kind, "{e}"),
    }
}

/// A store that stops working after a number of writes, as a program cut off does.
#[derive(Clone)]
pub struct CutOff {
    pub kv: MemKv,
    left: Arc<AtomicUsize>,
}

impl CutOff {
    pub fn after(kv: &MemKv, writes: usize) -> CutOff {
        CutOff {
            kv: kv.clone(),
            left: Arc::new(AtomicUsize::new(writes)),
        }
    }

    fn write(&self) -> Result<()> {
        let one_less = |left: usize| left.checked_sub(1);
        let left = self
            .left
            .try_update(Ordering::SeqCst, Ordering::SeqCst, one_less);
        left.map(|_| ()).map_err(|_| Error::other("cut off"))
    }
}

impl Kv for CutOff {
    async fn get(&self, key: &str) -> Result<Option<Vec<u8>>> {
        self.kv.get(key).await
    }
    async fn set(&self, key: &str, value: Vec<u8>) -> Result<()> {
        self.write()?;
        self.kv.set(key, value).await
    }
    async fn delete(&self, key: &str) -> Result<()> {
        self.write()?;
        self.kv.delete(key).await
    }
    async fn list(&self, prefix: &str, cursor: Option<String>) -> Result<KvPage> {
        self.kv.list(prefix, cursor).await
    }
}

/// A topic: what one member publishes, every other member who is on it hears.
#[derive(Clone, Default)]
pub struct Outbox(pub Arc<Mutex<Vec<Vec<u8>>>>);

impl Link for Outbox {
    fn publish(&self, message: Vec<u8>) -> Result<()> {
        assert!(
            message.len() <= LIMITS.max_message_bytes,
            "{} bytes",
            message.len()
        );
        self.0.lock().unwrap().push(message);
        Ok(())
    }
}

pub struct Member {
    pub name: &'static str,
    pub kv: MemKv,
    pub files: Volume<MemKv>,
    pub events: Vec<Event>,
}

pub async fn member(name: &'static str) -> Member {
    let kv = MemKv::default();
    let files = Volume::open(kv.clone(), "team", name, LIMITS)
        .await
        .unwrap();
    Member {
        name,
        kv,
        files,
        events: Vec::new(),
    }
}

/// Lets the members talk, a second at a time, for at most `seconds`; answers how many it took.
pub async fn talk(members: &mut [&mut Member], seconds: usize) -> usize {
    for second in 0..seconds {
        let mut quiet = true;
        for from in 0..members.len() {
            let outbox = Outbox::default();
            members[from].files.tick(&outbox, 1000).await.unwrap();
            let sent = std::mem::take(&mut *outbox.0.lock().unwrap());
            assert!(sent.len() <= LIMITS.messages_per_s as usize);
            quiet &= sent.is_empty();
            let name = members[from].name;
            for (to, member) in members.iter_mut().enumerate() {
                for message in sent.iter().filter(|_| to != from) {
                    let events = member.files.receive(name, message).await.unwrap();
                    member.events.extend(events);
                }
            }
        }
        if quiet {
            return second;
        }
    }
    seconds
}
