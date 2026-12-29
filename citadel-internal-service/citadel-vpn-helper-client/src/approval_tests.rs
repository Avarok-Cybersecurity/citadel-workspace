//! A script of our own stands in for pkexec: the system's prompt cannot be answered by a test.
//! The real one is asked by `citadel-vpn-helper/tests/linux_package.rs`.

use std::path::PathBuf;
use std::process::Command;

use super::*;

struct Dir(PathBuf);

impl Dir {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("cvh-approval-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    /// Written by a program of its own: a process another test starts while this one has the
    /// script open for writing would hold it open too, and the system then won't run it.
    fn script(&self, body: &str) -> PathBuf {
        let path = self.0.join("pkexec");
        let write = r#"printf '#!/bin/sh\n%s\n' "$BODY" > "$0" && chmod 755 "$0""#;
        let mut sh = Command::new("sh");
        let written = sh.args(["-c", write]).arg(&path).env("BODY", body).status();
        assert!(written.unwrap().success());
        path
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn helper() -> PathBuf {
    std::env::current_exe().unwrap()
}

#[test]
fn only_a_granted_prompt_is_allowed() {
    let dir = Dir::new("outcome");
    let outcome = |code: i32| ask_with(&dir.script(&format!("exit {code}")), &helper());
    assert_eq!(outcome(0), Asked::Allowed);
    assert_eq!(outcome(126), Asked::NotAllowed);
    assert_eq!(outcome(127), Asked::NotAllowed);
    assert!(matches!(outcome(1), Asked::Failed(_)));
    let killed = ask_with(&dir.script("kill -9 $$"), &helper());
    assert!(matches!(killed, Asked::Failed(_)));
}

#[test]
fn it_asks_for_this_person_only_and_passes_nothing_on() {
    let dir = Dir::new("words");
    let heard = dir.0.join("heard");
    let body = format!(
        "echo \"$@\" > {0}; echo \"[$HOME$USER]\" >> {0}",
        heard.display()
    );
    assert_eq!(ask_with(&dir.script(&body), &helper()), Asked::Allowed);
    let uid = nix::unistd::getuid();
    assert_eq!(
        std::fs::read_to_string(heard).unwrap(),
        format!(
            "--disable-internal-agent {} authorize-user --uid {uid}\n[]\n",
            helper().display()
        )
    );
}

#[test]
fn a_computer_without_pkexec_says_so() {
    let dir = Dir::new("no-pkexec");
    let said = ask_with(&dir.0.join("none"), &helper());
    assert!(matches!(said, Asked::Failed(why) if why.contains("none")));
}
