//! The service loop: one thread owns the engine. It waits on the listener and the agent's
//! connection together, watches the default route, puts back what a silent agent left without the
//! kill switch, and tries an unfinished restore again on schedule. Nothing a restore does ends this loop.

use std::io;
use std::num::NonZeroU64;
use std::os::fd::AsFd;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::time::{Duration, Instant};

use citadel_vpn_helper_client::wire::{Notice, Request};
use nix::errno::Errno;
use nix::poll::{poll, PollFd, PollFlags, PollTimeout};

use crate::engine::Engine;
use crate::os::journal_file::FileJournal;
use crate::os::watch::Watch;
use crate::ports::{JournalStore, Os};
use crate::server::beside::Beside;
use crate::server::caller::{how, newcomer, Admit, Caller};
use crate::server::ear::Ear;
use crate::server::hangup::hung_up;
use crate::server::lending::{Lending, Lends};
use crate::server::{listen, now, peer, stop_file};
use crate::service::Service;
use crate::service_time::Gone;

/// Between two looks at the clock: an agent's silence, a restore to try again.
const TICK_EVERY: Duration = Duration::from_secs(2);
/// The least time between two looks: a link that comes up says so many times.
const LOOK_APART: Duration = Duration::from_millis(250);
const AFTER_A_FAILURE: Duration = Duration::from_millis(100);

#[cfg(target_os = "linux")]
fn machine(callers: &Path) -> io::Result<crate::os::linux::LinuxOs> {
    let group = peer::load(callers).and_then(|c| super::peer_linux::agent_group(&c));
    let group = group.unwrap_or_else(|e| {
        log::error!("VPN helper: the agent's group is not known, so its own connections are not let out: {e}");
        None
    });
    crate::os::linux::LinuxOs::new(group)
}

#[cfg(target_os = "macos")]
fn machine(_callers: &Path) -> io::Result<crate::os::macos::MacOs> {
    crate::os::macos::MacOs::new()
}

#[cfg(target_os = "linux")]
fn lends(journal_dir: &Path) -> io::Result<Box<dyn Lends>> {
    use crate::os::{journal_file::ShareFile, linux_share::LinuxShare};
    let lender = crate::lender::Lender::start(LinuxShare::new()?, ShareFile::open(journal_dir)?);
    Ok(Box::new(lender))
}

#[cfg(target_os = "macos")]
fn lends(_journal_dir: &Path) -> io::Result<Box<dyn Lends>> {
    Ok(Box::new(super::lending::NotHere))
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
    let engine = Engine::new(machine(callers)?, FileJournal::open(journal_dir)?);
    // Recovery first (12.3); a failure is kept and reported to the agent, not fatal.
    let mut service = Service::start(engine, recovery_retry, now());
    let mut lending = Lending::new(lends(journal_dir)?);
    let listener = listen::listener(socket)?;
    log::info!("VPN helper: listening");
    let admit = |sock: &UnixStream| peer::ruling(sock, &peer::load(callers)?);
    run(&mut service, &mut lending, &listener, &admit, journal_dir)
}

pub(crate) fn run<O, J>(
    service: &mut Service<O, J>,
    lending: &mut Lending,
    listener: &UnixListener,
    admit: Admit<'_>,
    journal_dir: &Path,
) -> io::Result<()>
where
    O: Os<Handover = std::os::fd::OwnedFd>,
    J: JournalStore,
{
    let mut agent: Option<Caller> = None;
    let mut beside = Beside::default();
    let mut ear = Ear::new(Watch::new);
    let (mut looked, mut ticked, mut told) = (Instant::now(), Instant::now(), false);
    let mut lent = Instant::now();
    loop {
        let (new, mut readable, network, spoke, holder) = {
            let mut fds = vec![PollFd::new(listener.as_fd(), PollFlags::POLLIN)];
            fds.extend(
                agent
                    .iter()
                    .map(|a| PollFd::new(a.sock.as_fd(), PollFlags::POLLIN)),
            );
            fds.extend(
                ear.watch()
                    .map(|w| PollFd::new(w.as_fd(), PollFlags::POLLIN)),
            );
            let others = fds.len();
            fds.extend(lending.socket().map(|s| PollFd::new(s, PollFlags::POLLIN)));
            let first_beside = fds.len();
            fds.extend(beside.sockets().map(|s| PollFd::new(s, PollFlags::POLLIN)));
            match poll(
                &mut fds,
                PollTimeout::from(if told { 250u16 } else { 1000 }),
            ) {
                Ok(_) | Err(Errno::EINTR) => {}
                Err(e) => return Err(e.into()),
            }
            let ready = |f: &PollFd<'_>| f.revents().is_some_and(|r| !r.is_empty());
            (
                ready(&fds[0]),
                agent.is_some() && ready(&fds[1]),
                ear.watch().is_some() && ready(&fds[others - 1]),
                fds[first_beside..].iter().map(ready).collect::<Vec<_>>(),
                first_beside > others && ready(&fds[others]),
            )
        };
        let (mut arrived, mut returned) = (None, None);
        if new {
            let caller = newcomer(listener, admit);
            // The agent's end is what made it readable: read here, it is not read again below.
            if agent.as_ref().is_some_and(|a| hung_up(&a.sock)) {
                agent = None;
                readable = false;
                service.agent_gone(Gone::Closed);
            }
            match (caller, &agent) {
                (Ok(Some(new)), None) => agent = Some(new),
                (Ok(Some(new)), Some(_)) => arrived = Some(new),
                (Ok(None), _) => {}
                (Err(e), _) => {
                    log::error!("VPN helper: a caller could not be checked: {e}");
                    // What is wrong may last (no descriptors left): never in a tight loop.
                    std::thread::sleep(AFTER_A_FAILURE);
                }
            }
        }
        if readable {
            let mut a = agent.take().expect("polled");
            match a.read() {
                Ok(Request::Share { protocol, ask }) if !a.greeted => {
                    service.asked_by(Some(a.person));
                    if let Some(a) = lending.asked(a, protocol, ask, &service.has()) {
                        returned = Some(a);
                    }
                }
                Ok(request) => {
                    if let Request::Apply(apply) = &request {
                        lending.make_way(&apply.plan);
                    }
                    match a.asks(request, service) {
                        Ok(_) => agent = Some(a),
                        Err(e) => service.agent_gone(how(&e)),
                    }
                }
                Err(e) => service.agent_gone(how(&e)),
            }
        }
        if holder {
            lending.hear(&service.has());
        }
        beside.hear(&spoke, service, &mut agent, lending);
        for new in arrived.into_iter().chain(returned) {
            beside.add(new);
        }
        if network {
            let heard = ear.heard();
            told |= heard;
            if heard && lent.elapsed() >= LOOK_APART {
                lent = Instant::now();
                lending.tick(&service.has());
            }
        }
        if ticked.elapsed() >= TICK_EVERY {
            ticked = Instant::now();
            let silent = agent.as_ref().map(|a| a.heard.elapsed());
            service.tick(now());
            if silent.is_some_and(|silent| service.heard_nothing(silent, now())) {
                if let Some(a) = &agent {
                    a.tell_end(service);
                }
            }
            lending.tick(&service.has());
            ear.mend();
            service.asked_by(Some(0)); // Only root can leave that word.
            if stop_file::asked(journal_dir) && service.stop_outside(now()).is_ok() {
                log::warn!("VPN helper: an administrator turned the VPN off");
                if let Some(a) = agent.take() {
                    a.tell_end(service);
                }
                stop_file::done(journal_dir);
            }
        }
        let listening = agent.as_ref().filter(|a| a.greeted);
        let Some(every) = service.look_every(listening.is_some()) else {
            told = false;
            continue;
        };
        if looked.elapsed() >= every || (told && looked.elapsed() >= LOOK_APART) {
            (looked, told) = (Instant::now(), false);
            if service.look() {
                if let Some(a) = listening {
                    a.tell(Notice::DefaultRouteChanged);
                }
            }
        }
    }
}
