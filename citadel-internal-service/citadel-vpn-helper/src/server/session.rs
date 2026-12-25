//! The service loop: one thread owns the engine. It waits on the listener and the agent's
//! connection together, watches the default route, and ends a hold when its time is up.

use std::io;
use std::os::fd::AsFd;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::time::{Duration, Instant};

use citadel_vpn_helper_client::fdpass::{read_frame, write_frame};
use citadel_vpn_helper_client::wire::{
    decode, encode, Notice, Refusal, Request, Response, HELPER_PROTOCOL,
};
use nix::poll::{poll, PollFd, PollFlags, PollTimeout};

use crate::core::route::Gateways;
use crate::engine::Engine;
use crate::os::journal_file::FileJournal;
use crate::ports::{JournalStore, Os};
use crate::server::{listen, now, peer};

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

pub fn serve(socket: &Path, journal_dir: &Path, callers: &Path) -> io::Result<()> {
    // launchd has no StateDirectory: the helper makes its own, root's alone.
    std::os::unix::fs::DirBuilderExt::mode(std::fs::DirBuilder::new().recursive(true), 0o700)
        .create(journal_dir)?;
    let mut engine = Engine::new(machine()?, FileJournal::open(journal_dir)?);
    if let Some(left) = engine.recover(now())? {
        log::info!("VPN helper: holding the rules for {}s more", left.as_secs());
    }
    let listener = listen::listener(socket)?;
    log::info!("VPN helper: listening");
    run(&mut engine, &listener, callers)
}

fn send(
    sock: &UnixStream,
    r: &Response,
    fd: Option<std::os::fd::BorrowedFd<'_>>,
) -> io::Result<()> {
    write_frame(sock, &encode(r), fd)
}

fn run<O, J>(engine: &mut Engine<O, J>, listener: &UnixListener, callers: &Path) -> io::Result<()>
where
    O: Os<Handover = std::os::fd::OwnedFd>,
    J: JournalStore,
{
    let mut agent: Option<Agent> = None;
    let mut gateways: Gateways = engine.gateways().unwrap_or_default();
    let mut watched = Instant::now();
    loop {
        let (new, readable) = {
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
            let admitted = peer::load(callers).and_then(|c| peer::admitted(&sock, &c));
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
            if handle(engine, a).is_err() {
                agent = None;
                if let Some(left) = engine.agent_gone(now())? {
                    log::info!(
                        "VPN helper: the agent went; holding for {}s",
                        left.as_secs()
                    );
                }
            }
        }
        if watched.elapsed() >= WATCH_EVERY {
            watched = Instant::now();
            let _ = engine.tick(now())?;
            if let Ok(g) = engine.gateways() {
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
fn handle<O, J>(engine: &mut Engine<O, J>, a: &mut Agent) -> io::Result<()>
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
    let refuse = |sock: &UnixStream, r| send(sock, &Response::Refused(r), None);
    match (request, a.greeted) {
        (Request::Hello { protocol }, false) if protocol == HELPER_PROTOCOL => {
            a.greeted = true;
            send(&a.sock, &Response::Welcome { protocol }, None)
        }
        (Request::Hello { .. }, false) => {
            send(
                &a.sock,
                &Response::Update {
                    helper: HELPER_PROTOCOL,
                },
                None,
            )?;
            Err(io::Error::other("another version"))
        }
        (_, false) | (Request::Hello { .. }, true) => refuse(&a.sock, Refusal::NotGreeted),
        (Request::Apply(apply), true) => match engine.apply(apply) {
            Ok(up) => send(
                &a.sock,
                &Response::Applied { device: up.device },
                Some(up.handover.as_fd()),
            ),
            Err(r) => refuse(&a.sock, r),
        },
        (Request::Stop, true) => match engine.stop() {
            Ok(()) => send(&a.sock, &Response::Stopped, None),
            Err(e) => {
                log::error!("VPN helper: stopping failed: {e}");
                refuse(&a.sock, Refusal::Failed { step: 0 })
            }
        },
    }
}
