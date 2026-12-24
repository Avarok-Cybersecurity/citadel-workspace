//! The command line: every path named, no defaults (the launchd plist and the systemd unit name
//! them; a person never starts the helper by hand).

use std::path::PathBuf;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Command {
    Serve {
        socket: PathBuf,
        journal_dir: PathBuf,
        callers: PathBuf,
    },
    /// Linux, through pkexec: adds the user polkit authorised to the callers file.
    AuthorizeUser { callers: PathBuf, uid: u32 },
}

pub fn parse(args: &[String]) -> Result<Command, String> {
    let (verb, rest) = args
        .split_first()
        .ok_or("usage: citadel-vpn-helper serve|authorize-user ...")?;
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
        },
        "authorize-user" => Command::AuthorizeUser {
            callers: path(take("--callers")?)?,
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
    fn every_path_is_required_and_absolute() {
        let ok = parse(&args(
            "serve --socket /run/h.sock --journal-dir /var/lib/h --callers /etc/h/callers",
        ));
        assert!(matches!(ok, Ok(Command::Serve { .. })));
        for bad in [
            "",
            "serve --socket /run/h.sock --journal-dir /var/lib/h",
            "serve --socket h.sock --journal-dir /var/lib/h --callers /etc/c",
            "serve --socket /a --journal-dir /b --callers /c --extra /d",
            "serve --socket /a --socket /b --journal-dir /b --callers /c",
            "authorize-user --callers /etc/c --uid me",
            "run",
        ] {
            assert!(parse(&args(bad)).is_err(), "{bad}");
        }
    }
}
