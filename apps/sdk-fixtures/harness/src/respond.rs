//! What the reference host answers for a call that is granted. Only the ports the fixtures need
//! exist; every other op is `unavailable`, which is distinct from `ungranted` on purpose.

use crate::state::State;
use citadel_app_sdk_types::calls::system::{LIMIT_RANDOM_BYTES, RANDOM_MAX_BYTES};
use citadel_app_sdk_types::calls::*;
use citadel_app_sdk_types::ops::{
    CanvasOps, EventsOps, FilesOps, IhttpOps, LogOps, NavigateOps, NetOps, StorageOps, SystemOps,
    TextOps, TopicOps, UiOps,
};
use citadel_app_sdk_types::{encode, Bytes, HostCall, HostReply, Refused};

/// The canvas, in CSS and in device pixels alike.
const CANVAS: (u32, u32) = (320, 200);

fn ok<T: serde::Serialize>(value: T) -> Vec<u8> {
    encode(&HostReply::Ok(value))
}

pub fn refused(r: Refused) -> Vec<u8> {
    encode(&HostReply::<()>::Refused(r))
}

pub fn respond(state: &mut State, call: &HostCall, memory_bytes: u64) -> Vec<u8> {
    if let (HostCall::Ihttp(op), Some(remote)) = (call, state.remote.as_mut()) {
        match op {
            IhttpOps::IhttpCall(c) => {
                remote.on_call(c, &mut state.inbound);
                return ok(());
            }
            IhttpOps::IhttpConsumed(c) => {
                remote.on_consumed(c, &mut state.inbound);
                return ok(());
            }
            IhttpOps::IhttpServe(_) | IhttpOps::IhttpRespond(_) => {}
        }
    }
    match call {
        HostCall::Log(LogOps::LogWrite(w)) => {
            state.log.push(w.message.clone());
            ok(())
        }
        HostCall::Canvas(CanvasOps::CanvasMeasure(_)) => ok(CanvasSize {
            width: CANVAS.0,
            height: CANVAS.1,
            dpr: 1.0,
        }),
        HostCall::Canvas(CanvasOps::CanvasPixelSize(_)) => ok(PixelSize {
            width: CANVAS.0,
            height: CANVAS.1,
            scale: 1.0,
        }),
        HostCall::Canvas(CanvasOps::CanvasPixels(p)) => {
            match p.check(memory_bytes, CANVAS, state.pixels) {
                Ok(spent) => {
                    state.pixels = spent;
                    ok(())
                }
                Err(e) => refused(e.refusal()),
            }
        }
        HostCall::Net(NetOps::HostFetchHop(h)) if state.web.is_some() => {
            match state.web.as_mut().map(|web| web.hop(&h.request.url)) {
                Some(Ok(page)) => ok(page),
                Some(Err(why)) => refused(why),
                None => unreachable!("checked above"),
            }
        }
        HostCall::Canvas(CanvasOps::CanvasDraw(_)) | HostCall::Events(EventsOps::Subscribe(_)) => {
            ok(())
        }
        HostCall::Events(EventsOps::RequestFrames(_)) | HostCall::Ui(UiOps::ShowToast(_)) => ok(()),
        // Internal links only: a path on this origin.
        HostCall::Navigate(NavigateOps::NavigateOpen(n))
            if n.href.starts_with('/') && !n.href.starts_with("//") =>
        {
            ok(())
        }
        HostCall::Navigate(_) => refused(Refused::Policy("not_an_internal_link".into())),
        HostCall::Files(FilesOps::FilesRead(r)) if r.len > state.limits.max_reply_bytes => {
            refused(Refused::Limit("read_len".into()))
        }
        HostCall::Storage(op) => storage(state, op),
        HostCall::Topic(op) => topic(state, op),
        HostCall::System(op) => system(op),
        HostCall::Conversation(_) => ok(()),
        HostCall::Text(op) => text(op),
        HostCall::Window(_) => ok(PeopleHere { people: vec![] }),
        HostCall::Files(FilesOps::FilesRead(r)) => ok(BytesValue {
            bytes: Bytes(vec![0; r.len as usize]),
        }),
        _ => refused(Refused::Unavailable("no port in the reference host".into())),
    }
}

/// A field nobody types in.
fn text(op: &TextOps) -> Vec<u8> {
    match op {
        TextOps::TextShow(_) => ok(TextShown {
            revision: 1,
            draft: None,
        }),
        TextOps::TextRead(_) => ok(TextValue {
            revision: 0,
            text: String::new(),
        }),
        TextOps::TextMark(_) | TextOps::TextHide(_) => ok(()),
    }
}

/// The time every run starts and stays at, so that a run's report is the same each time.
const NOW_MS: u64 = 1_798_000_000_000;

fn system(op: &SystemOps) -> Vec<u8> {
    match op {
        SystemOps::RandomBytes(r) if r.len == 0 || r.len > RANDOM_MAX_BYTES => {
            refused(Refused::Limit(LIMIT_RANDOM_BYTES.into()))
        }
        // Counting bytes: a reference run is repeatable, and nobody's keys come from one.
        SystemOps::RandomBytes(r) => ok(BytesValue {
            bytes: Bytes((0..r.len).map(|i| i as u8).collect()),
        }),
        SystemOps::ClockNow(_) => ok(UnixTime {
            unix_ms: NOW_MS,
            offset_min: 0,
        }),
    }
}

/// The agent's limit on one app's `storage.local`.
const LOCAL_BYTES: usize = 4 * 1024 * 1024;
const VALUE_BYTES: usize = 256 * 1024;

fn storage(state: &mut State, op: &StorageOps) -> Vec<u8> {
    let backend = match op {
        StorageOps::KvGet(c) => &c.backend,
        StorageOps::KvSet(c) => &c.backend,
        StorageOps::KvDelete(c) => &c.backend,
        StorageOps::KvList(c) => &c.backend,
        _ => return refused(Refused::Unavailable("no port in the reference host".into())),
    };
    let kv = match backend {
        KvBackend::User => &mut state.kv,
        KvBackend::Local => &mut state.local,
        _ => return refused(Refused::Unavailable("no port in the reference host".into())),
    };
    match op {
        StorageOps::KvGet(g) => ok(KvValue {
            value: kv.get(&g.key).cloned().map(Bytes),
        }),
        StorageOps::KvSet(s) if s.key.len() > 256 => refused(Refused::Limit("key".into())),
        StorageOps::KvSet(s) if s.value.0.len() > VALUE_BYTES => {
            refused(Refused::Limit("value".into()))
        }
        StorageOps::KvSet(s) => {
            let others = kv.iter().filter(|(k, _)| **k != s.key);
            let held: usize = others.map(|(k, v)| k.len() + v.len()).sum();
            if held + s.key.len() + s.value.0.len() > LOCAL_BYTES {
                return refused(Refused::Limit("quota".into()));
            }
            kv.insert(s.key.clone(), s.value.0.clone());
            ok(())
        }
        StorageOps::KvDelete(d) => {
            kv.remove(&d.key);
            ok(())
        }
        StorageOps::KvList(l) => {
            let after = |k: &&String| l.cursor.as_ref().is_none_or(|c| *k > c);
            let matching = kv.keys().filter(|k| k.starts_with(&l.prefix)).filter(after);
            let mut keys: Vec<String> = matching.take(101).cloned().collect();
            let more = keys.len() > 100;
            keys.truncate(100);
            let next = if more { keys.last().cloned() } else { None };
            ok(KvPage { keys, next })
        }
        _ => unreachable!("answered above"),
    }
}

fn topic(state: &mut State, op: &TopicOps) -> Vec<u8> {
    match op {
        TopicOps::TopicOpen(t) => ok(TopicOpened {
            name: t.name.clone(),
            members: vec![],
        }),
        TopicOps::TopicPublish(p) => {
            state.published.push((p.name.clone(), p.body.0.clone()));
            ok(())
        }
        TopicOps::TopicClose(_) => ok(()),
    }
}
