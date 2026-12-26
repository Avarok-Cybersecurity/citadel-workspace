//! What root can learn of an agent that an ordinary user runs from a real mounted AppImage
//! (06 §6.1). The helper must refuse it by name; the rest is printed, not judged: it decides how
//! an AppImage can be supported. Run by the `vpn_helper_root` CI job, which brings the tools.
#![cfg(target_os = "linux")]

mod common;

use std::os::unix::fs::MetadataExt;

use citadel_vpn_helper::core::calling::digest;
use citadel_vpn_helper_client::{status, HelperStatus};

use common::agent::*;
use common::service::*;
use common::*;

#[test]
#[ignore]
fn child() {
    if std::env::var("CVH_ROLE").is_ok() {
        println!("CVH {}", std::process::id());
        let answered = matches!(status(&socket(), WAIT), HelperStatus::Ready { .. });
        println!("CVH {}", if answered { "answered" } else { "refused" });
        let _ = std::io::stdin().read_line(&mut String::new());
    }
}

fn app_image() -> String {
    let tool = std::env::var("APPIMAGETOOL").expect("APPIMAGETOOL");
    let runtime = std::env::var("APPIMAGE_RUNTIME").expect("APPIMAGE_RUNTIME");
    let dir = format!("{DIR}/App.AppDir");
    let out = format!("{DIR}/agent.AppImage");
    sh(&format!(
        "rm -rf {dir} && mkdir -p {dir} && cp {PLAIN} {dir}/AppRun && touch {dir}/agent.png && \
         printf '[Desktop Entry]\\nType=Application\\nName=agent\\nExec=AppRun\\nIcon=agent\\nCategories=Network;\\n' > {dir}/agent.desktop && \
         ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 {tool} --no-appstream --runtime-file {runtime} {dir} {out} >&2 && chmod 0755 {out}"
    ));
    out
}

#[test]
#[ignore]
fn an_agent_on_an_appimages_mount_is_refused_by_name() {
    install();
    let image = app_image();
    setup();
    // Its own digest is listed: only where it runs from is wrong.
    let bytes = std::fs::File::open(PLAIN).unwrap();
    let listed = digest(bytes, u64::MAX).unwrap().unwrap();
    let hex: String = listed.iter().map(|b| format!("{b:02x}")).collect();
    let helper = Helper::start(&format!("linux_user={USER}\nlinux_agent_sha3_256={hex}\n"));

    let mut c = driven(&format!("cd /tmp; exec {}", words(USER, &image, "ask")));
    let pid = c.line();
    let answer = c.line();
    let exe = format!("/proc/{pid}/exe");
    println!("told: link {:?}", std::fs::read_link(&exe));
    println!(
        "told: mounted as {}",
        sh(&format!(
            "grep -i fuse /proc/{pid}/mountinfo || echo 'no FUSE mount'"
        ))
    );
    match std::fs::metadata(&exe) {
        Ok(m) => println!("told: root sees device {} inode {}", m.dev(), m.ino()),
        Err(e) => println!("told: root cannot see its identity: {e}"),
    }
    match std::fs::File::open(&exe).and_then(|f| digest(f, u64::MAX)) {
        Ok(d) => println!(
            "told: root reads it, the listed digest: {}",
            d == Some(listed)
        ),
        Err(e) => println!("told: root cannot read it: {e}"),
    }
    let log = helper.log();
    println!("told: {log}");
    c.say("");
    assert_eq!(answer, "refused");
    assert!(log.contains("AppImage's mount, which cannot be verified"));
    teardown();
}
