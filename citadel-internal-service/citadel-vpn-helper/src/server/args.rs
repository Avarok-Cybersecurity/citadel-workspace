//! The command line: every path and period named, no defaults (the launchd plist and the systemd
//! unit name them; a person never starts the helper by hand).

use std::num::NonZeroU64;
use std::path::PathBuf;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Command {
    Serve {
        socket: PathBuf,
        journal_dir: PathBuf,
        callers: PathBuf,
        /// How often an unfinished restore is tried again, in seconds.
        recovery_retry: NonZeroU64,
    },
    /// An administrator's way to turn the VPN off without the socket: whatever is connected to it
    /// has no say.
    Stop { journal_dir: PathBuf },
    /// What the package's removal runs, once the service is stopped for good: whatever a VPN or a
    /// lent line left on this computer is undone here, or the removal is refused.
    PutBack { journal_dir: PathBuf },
    /// Linux, through pkexec: adds the user polkit authorised to the callers file, the one path
    /// not named here: whoever asks for the approval writes this command line.
    AuthorizeUser { uid: u32 },
}

pub fn parse(args: &[String]) -> Result<Command, String> {
    let (verb, rest) = args
        .split_first()
        .ok_or("usage: citadel-vpn-helper serve|stop|put-back|authorize-user ...")?;
    let mut flags = std::collections::BTreeMap::new();
    let mut it = rest.iter();
    while let Some(flag) = it.next() {
        let value = it.next().ok_or_else(|| format!("{flag} needs a value"))?;
        if flags.insert(flag.as_str(), value.as_str()).is_some() {
            return Err(format!("{flag} given twice"));
        }
    }
    let mut take = |name: &str| {
        flags
            .remove(name)
            .ok_or_else(|| format!("{verb} needs {name}"))
    };
    let path = |v: &str| {
        let p = PathBuf::from(v);
        p.is_absolute()
            .then_some(p)
            .ok_or_else(|| format!("{v} is not an absolute path"))
    };
    let command = match verb.as_str() {
        "serve" => Command::Serve {
            socket: path(take("--socket")?)?,
            journal_dir: path(take("--journal-dir")?)?,
            callers: path(take("--callers")?)?,
            recovery_retry: take("--recovery-retry-secs")?
                .parse()
                .map_err(|_| "--recovery-retry-secs is a whole number of seconds, at least 1")?,
        },
        "stop" => Command::Stop {
            journal_dir: path(take("--journal-dir")?)?,
        },
        "put-back" => Command::PutBack {
            journal_dir: path(take("--journal-dir")?)?,
        },
        "authorize-user" => Command::AuthorizeUser {
            uid: take("--uid")?.parse().map_err(|_| "--uid is a number")?,
        },
        other => return Err(format!("unknown command {other}")),
    };
    match flags.keys().next() {
        Some(extra) => Err(format!("unknown flag {extra}")),
        None => Ok(command),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(s: &str) -> Vec<String> {
        s.split_whitespace().map(str::to_owned).collect()
    }

    #[test]
    fn every_path_and_the_retry_period_are_required() {
        let ok = parse(&args(
            "serve --socket /run/h.sock --journal-dir /var/lib/h --callers /etc/h/callers \
             --recovery-retry-secs 30",
        ));
        assert!(
            matches!(ok, Ok(Command::Serve { recovery_retry, .. }) if recovery_retry.get() == 30)
        );
        assert_eq!(
            parse(&args("stop --journal-dir /var/lib/h")),
            Ok(Command::Stop {
                journal_dir: "/var/lib/h".into()
            })
        );
        assert_eq!(
            parse(&args("put-back --journal-dir /var/lib/h")),
            Ok(Command::PutBack {
                journal_dir: "/var/lib/h".into()
            })
        );
        assert_eq!(
            parse(&args("authorize-user --uid 1000")),
            Ok(Command::AuthorizeUser { uid: 1000 })
        );
        for bad in [
            "",
            "serve --socket /run/h.sock --journal-dir /var/lib/h --callers /etc/h/callers",
            "serve --socket /a --journal-dir /b --callers /c --recovery-retry-secs 0",
            "serve --socket /a --journal-dir /b --callers /c --recovery-retry-secs -5",
            "serve --socket /a --journal-dir /b --callers /c --recovery-retry-secs soon",
            "serve --socket /run/h.sock --journal-dir /var/lib/h",
            "serve --socket h.sock --journal-dir /var/lib/h --callers /etc/c",
            "serve --socket /a --journal-dir /b --callers /c --extra /d",
            "serve --socket /a --socket /b --journal-dir /b --callers /c",
            "authorize-user --uid me",
            "authorize-user --callers /etc/c --uid 1000",
            "stop",
            "stop --journal-dir h",
            "put-back",
            "run",
        ] {
            assert!(parse(&args(bad)).is_err(), "{bad}");
        }
    }
}
