//! The service loop: one thread owns the engine. It waits on the listener and the agent's
//! connection together, watches the default route, ends a hold when its time is up, and tries an
//! unfinished restore again on schedule. Nothing a restore does ends this loop.

use std::io;
use std::num::NonZeroU64;
use std::os::fd::AsFd;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::time::{Duration, Instant};

use citadel_vpn_helper_client::fdpass::{read_frame, write_frame};
use citadel_vpn_helper_client::wire::{decode, encode, Notice, Refusal, Request, Response};
use nix::poll::{poll, PollFd, PollFlags, PollTimeout};

use crate::core::route::Gateways;
use crate::engine::Engine;
use crate::os::journal_file::FileJournal;
use crate::ports::{JournalStore, Os};
use crate::server::hangup::hung_up;
use crate::server::{listen, now, peer};
use crate::service::Service;

const WATCH_EVERY: Duration = Duration::from_secs(2);
const ANSWER_WITHIN: Duration = Duration::from_secs(10);

struct Agent {
    sock: UnixStream,
    greeted: bool,
}

#[cfg(target_os = "linux")]
fn machine() -> io::Result<crate::os::linux::LinuxOs> {
    crate::os::linux::LinuxOs::new()
}

#[cfg(target_os = "macos")]
fn machine() -> io::Result<crate::os::macos::MacOs> {
    crate::os::macos::MacOs::new()
}

pub fn serve(
    socket: &Path,
    journal_dir: &Path,
    callers: &Path,
    recovery_retry: NonZeroU64,
) -> io::Result<()> {
    // launchd has no StateDirectory: the helper makes its own, root's alone.
    std::os::unix::fs::DirBuilderExt::mode(std::fs::DirBuilder::new().recursive(true), 0o700)
        .create(journal_dir)?;
    let engine = Engine::new(machine()?, FileJournal::open(journal_dir)?);
    // Recovery first (12.3); a failure is kept and reported to the agent, not fatal.
    let mut service = Service::start(engine, recovery_retry, now());
    let listener = listen::listener(socket)?;
    log::info!("VPN helper: listening");
    let admit = |sock: &UnixStream| peer::load(callers).and_then(|c| peer::admitted(sock, &c));
    run(&mut service, &listener, &admit)
}

/// Whether a connection is the installed agent, checked before a byte is read.
pub(crate) type Admit<'a> = &'a dyn Fn(&UnixStream) -> io::Result<bool>;

fn send(
    sock: &UnixStream,
    r: &Response,
    fd: Option<std::os::fd::BorrowedFd<'_>>,
) -> io::Result<()> {
    write_frame(sock, &encode(r), fd)
}

pub(crate) fn run<O, J>(
    service: &mut Service<O, J>,
    listener: &UnixListener,
    admit: Admit<'_>,
) -> io::Result<()>
where
    O: Os<Handover = std::os::fd::OwnedFd>,
    J: JournalStore,
{
    let mut agent: Option<Agent> = None;
    let mut gateways: Gateways = service.engine.gateways().unwrap_or_default();
    let mut watched = Instant::now();
    loop {
        let (new, mut readable) = {
            let mut fds = vec![PollFd::new(listener.as_fd(), PollFlags::POLLIN)];
            if let Some(a) = &agent {
                fds.push(PollFd::new(a.sock.as_fd(), PollFlags::POLLIN));
            }
            poll(&mut fds, PollTimeout::from(1000u16)).map_err(io::Error::from)?;
            let ready = |f: &PollFd<'_>| f.revents().is_some_and(|r| !r.is_empty());
            (ready(&fds[0]), fds.get(1).is_some_and(ready))
        };
        if new {
            let (sock, _) = listener.accept()?;
            // Its end is what made it readable: read here, it is not read again below.
            if agent.as_ref().is_some_and(|a| hung_up(&a.sock)) {
                agent = None;
                readable = false;
                service.agent_gone(now());
            }
            let admitted = admit(&sock);
            match (admitted, &agent) {
                (Ok(true), None) => {
                    sock.set_read_timeout(Some(ANSWER_WITHIN))?;
                    sock.set_write_timeout(Some(ANSWER_WITHIN))?;
                    agent = Some(Agent {
                        sock,
                        greeted: false,
                    });
                }
                (Ok(true), Some(_)) => {
                    let _ = send(&sock, &Response::Refused(Refusal::Busy), None);
                }
                (Ok(false), _) => {
                    log::info!("VPN helper: refused a caller that is not the installed agent")
                }
                (Err(e), _) => log::error!("VPN helper: caller check failed: {e}"),
            }
        }
        if readable {
            let a = agent.as_mut().expect("polled");
            if handle(service, a).is_err() {
                agent = None;
                service.agent_gone(now());
            }
        }
        if watched.elapsed() >= WATCH_EVERY {
            watched = Instant::now();
            service.tick(now());
            if let Ok(g) = service.engine.gateways() {
                if g != gateways {
                    gateways = g;
                    if let Some(a) = agent.as_ref().filter(|a| a.greeted) {
                        let _ = send(
                            &a.sock,
                            &Response::Notice(Notice::DefaultRouteChanged),
                            None,
                        );
                    }
                }
            }
        }
    }
}

/// One request. An error ends the agent's connection.
fn handle<O, J>(service: &mut Service<O, J>, a: &mut Agent) -> io::Result<()>
where
    O: Os<Handover = std::os::fd::OwnedFd>,
    J: JournalStore,
{
    let (body, fds) = read_frame(&a.sock)?;
    if !fds.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "the agent sends no descriptors",
        ));
    }
    let request: Request =
        decode(&body).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, format!("{e:?}")))?;
    let answer = service.handle(request, a.greeted, now());
    a.greeted = answer.greeted;
    send(
        &a.sock,
        &answer.response,
        answer.handover.as_ref().map(|h| h.as_fd()),
    )
}
