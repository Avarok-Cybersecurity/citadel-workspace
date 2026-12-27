//! One admitted connection: what it asks is read, done and answered here.

use std::io;
use std::os::fd::AsFd;
use std::os::unix::net::{UnixListener, UnixStream};
use std::time::{Duration, Instant};

use citadel_vpn_helper_client::fdpass::{read_frame, write_frame};
use citadel_vpn_helper_client::wire::{decode, encode, Notice, Request, Response};

use crate::ports::{JournalStore, Os};
use crate::server::{now, peer};
use crate::service::Service;
use crate::service_time::Gone;

pub(crate) const ANSWER_WITHIN: Duration = Duration::from_secs(10);

/// What a connection's caller is, ruled on before a byte is read.
pub(crate) type Admit<'a> = &'a dyn Fn(&UnixStream) -> io::Result<peer::Ruling>;

pub(crate) struct Caller {
    pub sock: UnixStream,
    /// The user it runs as.
    pub person: u32,
    /// Escaped, for the log.
    pub who: String,
    pub greeted: bool,
    /// Its last word, or its arrival. An `Instant`: the time a machine sleeps is no silence.
    pub heard: Instant,
}

fn send(
    sock: &UnixStream,
    r: &Response,
    fd: Option<std::os::fd::BorrowedFd<'_>>,
) -> io::Result<()> {
    write_frame(sock, &encode(r), fd)
}

/// The next caller, if it is the installed agent. A caller that is not is told at most why
/// and closed; nothing it sends is read.
pub(crate) fn newcomer(listener: &UnixListener, admit: Admit<'_>) -> io::Result<Option<Caller>> {
    let (sock, _) = listener.accept()?;
    let ruling = admit(&sock)?;
    if let Some((why, told)) = ruling.refused {
        log::warn!("VPN helper: refused {}: {why}", ruling.who);
        if let Some(told) = told {
            sock.set_write_timeout(Some(ANSWER_WITHIN))?;
            let _ = send(&sock, &Response::Refused(told), None);
        }
        return Ok(None);
    }
    log::info!("VPN helper: admitted {}", ruling.who);
    sock.set_read_timeout(Some(ANSWER_WITHIN))?;
    sock.set_write_timeout(Some(ANSWER_WITHIN))?;
    Ok(Some(Caller {
        sock,
        person: ruling.person,
        who: ruling.who,
        greeted: false,
        heard: Instant::now(),
    }))
}

/// How a connection whose request failed with `e` ended.
pub(crate) fn how(e: &io::Error) -> Gone {
    match e.kind() {
        io::ErrorKind::InvalidData => Gone::Unreadable,
        _ => Gone::Closed,
    }
}

impl Caller {
    /// An end that cannot be told waits for the next greeting.
    pub fn tell(&self, notice: Notice) {
        if !self.greeted {
            return;
        }
        if let Err(e) = self.answer(&Response::Notice(notice)) {
            log::warn!("VPN helper: {} could not be told {notice:?}: {e}", self.who);
        }
    }

    pub fn tell_end<O: Os, J: JournalStore>(&self, service: &mut Service<O, J>) {
        if let Some(ended) = service.untold(Some(self.person), now()) {
            self.tell(Notice::Ended(ended));
        }
    }

    pub fn answer(&self, response: &Response) -> io::Result<()> {
        send(&self.sock, response, None)
    }

    /// The request that waits. An error ends the connection.
    pub fn read(&mut self) -> io::Result<Request> {
        let (body, fds) = read_frame(&self.sock)?;
        let unreadable = |why: String| io::Error::new(io::ErrorKind::InvalidData, why);
        if !fds.is_empty() {
            return Err(unreadable("the agent sends no descriptors".into()));
        }
        let request = decode(&body).map_err(|e| unreadable(format!("{e:?}")))?;
        self.heard = Instant::now();
        Ok(request)
    }

    pub fn handle<O, J>(&mut self, service: &mut Service<O, J>) -> io::Result<bool>
    where
        O: Os<Handover = std::os::fd::OwnedFd>,
        J: JournalStore,
    {
        let request = self.read()?;
        self.asks(request, service)
    }

    /// One request; whether it turned the VPN off. An error ends the connection.
    pub fn asks<O, J>(&mut self, request: Request, service: &mut Service<O, J>) -> io::Result<bool>
    where
        O: Os<Handover = std::os::fd::OwnedFd>,
        J: JournalStore,
    {
        service.asked_by(Some(self.person));
        let answer = service.handle(request, self.greeted, now());
        self.greeted = answer.greeted;
        let off = answer.response == Response::Stopped;
        if off {
            log::warn!("VPN helper: turned off by {} at {}", self.who, now());
        }
        let fd = answer.handover.as_ref().map(|h| h.as_fd());
        let sent = send(&self.sock, &answer.response, fd);
        // Off is off, also for a caller that did not wait to hear it.
        sent.map(|()| off)
            .or_else(|e| if off { Ok(true) } else { Err(e) })
    }
}
