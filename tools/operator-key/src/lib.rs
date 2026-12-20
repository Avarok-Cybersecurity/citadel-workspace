//! `operator-key`: the owner's operator key file and its public half
//! (`docs/plans/operator-dashboard/PLAN.md`). The command line only; main.rs does the I/O.

use std::path::PathBuf;

pub const USAGE: &str = "usage:
  operator-key keygen --private-key <file>   make a new key (never over an existing file);
                                             print its PUBLIC key
  operator-key public --private-key <file>   print an existing key's PUBLIC key

The public key is 3904 hex characters on stdout, for CITADEL_OPERATOR_MLDSA_PUBLIC_KEY.
The private key is never printed.";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Keygen { private_key: PathBuf },
    Public { private_key: PathBuf },
}

/// `args` (after the program name) as a command, or why not.
pub fn parse(args: &[String]) -> Result<Command, String> {
    let [command, flag, path] = args else {
        return Err("expected a command and --private-key <file>".to_string());
    };
    if flag != "--private-key" || path.is_empty() || path.starts_with("--") {
        return Err(format!("{command} takes --private-key <file>"));
    }
    let private_key = PathBuf::from(path);
    match command.as_str() {
        "keygen" => Ok(Command::Keygen { private_key }),
        "public" => Ok(Command::Public { private_key }),
        other => Err(format!("no command {other:?}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn both_commands_take_the_key_file() {
        assert_eq!(
            parse(&args(&["keygen", "--private-key", "/k"])),
            Ok(Command::Keygen {
                private_key: "/k".into()
            })
        );
        assert_eq!(
            parse(&args(&["public", "--private-key", "/k"])),
            Ok(Command::Public {
                private_key: "/k".into()
            })
        );
    }

    #[test]
    fn anything_else_is_refused() {
        for bad in [
            &["keygen"][..],
            &["keygen", "/k"],
            &["keygen", "--private-key"],
            &["keygen", "--private-key", "--public"],
            &["sign", "--private-key", "/k"],
            &["keygen", "--private-key", "/k", "extra"],
        ] {
            assert!(parse(&args(bad)).is_err(), "{bad:?}");
        }
    }
}
