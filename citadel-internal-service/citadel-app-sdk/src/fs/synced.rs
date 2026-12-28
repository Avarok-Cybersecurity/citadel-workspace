//! A shared folder on one of the app's topics.

use super::host_kv::{io_error, HostKv};
use crate::topic::{self, Topic, TopicEvent};
use crate::{task, AppContext, Refused};
use citadel_app_data::shared::{Event, Limits, Link, Volume};
use citadel_app_sdk_types::calls::StorageBackend;
use std::any::Any;
use std::cell::{Cell, RefCell};
use std::ops::Deref;
use std::rc::Rc;

/// Frames are gathered to this long before a folder looks for something to send.
const TICK_MS: u32 = 100;
/// A topic that could not be opened is tried again after this long.
const REOPEN_MS: u32 = 30_000;

/// Whether the folder is exchanging with other members.
#[derive(Clone, Debug, PartialEq)]
pub enum Status {
    Connecting,
    Connected,
    /// Reads and writes work and are sent later; the host's last answer about the topic.
    Offline(Refused),
}

type Hear = Rc<dyn Fn(&mut dyn Any, Event)>;

struct Folder {
    volume: Volume<HostKv>,
    name: String,
    hear: Hear,
    connect: fn(&Rc<Folder>),
    topic: RefCell<Option<Topic>>,
    status: RefCell<Status>,
    /// Time not yet told to the volume, and whether it is being told.
    owed_ms: Cell<u32>,
    ticking: Cell<bool>,
    /// Another window of this member's wrote to the copy.
    stale: Cell<bool>,
    offline_ms: Cell<u32>,
}

thread_local! {
    static OPEN: RefCell<Vec<Rc<Folder>>> = const { RefCell::new(Vec::new()) };
}

/// A shared folder: a [`Volume`], with its [`Filesystem`](super::Filesystem) functions, that the
/// SDK keeps talking on its topic. Dropping it keeps it syncing; [`Shared::close`] ends that.
#[derive(Clone)]
pub struct Shared(Rc<Folder>);

impl Deref for Shared {
    type Target = Volume<HostKv>;

    fn deref(&self) -> &Volume<HostKv> {
        &self.0.volume
    }
}

impl Shared {
    pub fn status(&self) -> Status {
        self.0.status.borrow().clone()
    }

    /// Off the topic. The copy stays on this machine and syncs when the folder is opened again.
    pub fn close(self) {
        OPEN.with(|o| o.borrow_mut().retain(|f| !Rc::ptr_eq(f, &self.0)));
        if let Some(topic) = self.0.topic.take() {
            topic.close();
        }
    }
}

/// The folder the members on the app's topic `topic` share, one per topic. It opens from this
/// machine's copy, online or not; `on_change` hears what the others do. `limits` are what the
/// manifest declares for topics: `Limits::for_topic(max_msg_bytes, max_msgs_per_s)`.
///
/// It sends as time passes, so the app has to ask for frames (`events::request_frames`): without
/// them, and while the app is suspended, it receives and does not send.
pub async fn shared<A: 'static>(
    ctx: &AppContext,
    topic: &str,
    limits: Limits,
    on_change: impl Fn(&mut A, Event) + 'static,
) -> std::io::Result<Shared> {
    let me = ctx.acting_username.clone();
    let volume = Volume::open(HostKv::local(), topic, &me, limits).await?;
    let hear: Hear = Rc::new(move |app, event| {
        let app = app
            .downcast_mut::<A>()
            .expect("fs::shared names the app's own type");
        on_change(app, event)
    });
    let folder = Rc::new(Folder {
        volume,
        name: topic.into(),
        hear,
        connect: connect::<A>,
        topic: RefCell::new(None),
        status: RefCell::new(Status::Connecting),
        owed_ms: Cell::new(0),
        ticking: Cell::new(false),
        stale: Cell::new(false),
        offline_ms: Cell::new(0),
    });
    OPEN.with(|o| o.borrow_mut().push(folder.clone()));
    (folder.connect)(&folder);
    Ok(Shared(folder))
}

fn is_open(folder: &Rc<Folder>) -> bool {
    OPEN.with(|o| o.borrow().iter().any(|f| Rc::ptr_eq(f, folder)))
}

fn connect<A: 'static>(folder: &Rc<Folder>) {
    folder.status.replace(Status::Connecting);
    folder.offline_ms.set(0);
    let hearing = folder.clone();
    let opened = topic::open::<A>(&folder.name, move |_, event| {
        if let TopicEvent::Message { from, body } = event {
            task::spawn(receive(hearing.clone(), from.username, body.0));
        }
    });
    let folder = folder.clone();
    task::spawn(async move {
        match opened.await {
            Ok(topic) if is_open(&folder) => {
                folder.topic.replace(Some(topic));
                folder.volume.reconnected();
                folder.status.replace(Status::Connected);
            }
            Ok(topic) => topic.close(),
            Err(refused) => {
                folder.status.replace(Status::Offline(refused));
            }
        }
    });
}

async fn receive(folder: Rc<Folder>, from: String, message: Vec<u8>) {
    let events = folder.volume.receive(&from, &message).await;
    tell(&folder, events);
}

fn tell(folder: &Rc<Folder>, events: std::io::Result<Vec<Event>>) {
    match events {
        Ok(events) => {
            for event in events {
                let hear = folder.hear.clone();
                task::with_app(move |app| hear(app, event));
            }
        }
        Err(e) => crate::pending::note(format!("shared folder {}: {e}", folder.name)),
    }
}

struct OnTopic<'a>(&'a Folder);

impl Link for OnTopic<'_> {
    fn publish(&self, message: Vec<u8>) -> std::io::Result<()> {
        match &*self.0.topic.borrow() {
            Some(topic) => topic.publish(&message).map_err(io_error),
            None => Err(std::io::ErrorKind::NotConnected.into()),
        }
    }
}

/// A frame of `dt_ms`: each folder says what its topic has room for.
pub(crate) fn tick(dt_ms: u32) {
    for folder in OPEN.with(|o| o.borrow().clone()) {
        let owed = folder.owed_ms.get().saturating_add(dt_ms);
        folder.owed_ms.set(owed);
        if owed < TICK_MS || folder.ticking.replace(true) {
            continue;
        }
        folder.owed_ms.set(0);
        task::spawn(async move {
            if folder.stale.take() {
                let events = folder.volume.refresh().await;
                tell(&folder, events);
            }
            if folder.topic.borrow().is_some() {
                let sent = folder.volume.tick(&OnTopic(&folder), owed).await;
                tell(&folder, sent.map(|()| Vec::new()));
            } else {
                wait_to_reopen(&folder, owed);
            }
            folder.ticking.set(false);
        });
    }
}

fn wait_to_reopen(folder: &Rc<Folder>, owed: u32) {
    let may_change = matches!(
        &*folder.status.borrow(),
        Status::Offline(refused) if !matches!(refused, Refused::Ungranted | Refused::Policy(_))
    );
    let waited = folder.offline_ms.get().saturating_add(owed);
    folder.offline_ms.set(waited);
    if may_change && waited >= REOPEN_MS {
        (folder.connect)(folder);
    }
}

/// The host says `key` changed: perhaps another window of this member's wrote to a copy.
pub(crate) fn storage_changed(backend: &StorageBackend, key: &str) {
    if *backend != StorageBackend::Local {
        return;
    }
    for folder in OPEN.with(|o| o.borrow().clone()) {
        if key.starts_with(&format!("sh/{}/v/", folder.name)) {
            folder.stale.set(true);
        }
    }
}
