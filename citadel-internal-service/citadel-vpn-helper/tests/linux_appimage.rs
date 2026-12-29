//! An agent that an ordinary user runs from a real mounted AppImage (06 §6.1): the helper refuses
//! it, and says so. Run by the `vpn_helper_root` CI job, which brings the tools.
#![cfg(target_os = "linux")]

mod common;

use citadel_vpn_helper_client::{status, HelperStatus};

use common::agent::*;
use common::service::*;
use common::*;

#[test]
#[ignore]
fn child() {
    if std::env::var("CVH_ROLE").is_ok() {
        citadel_vpn_helper_client::agent_group::put_down().unwrap();
        let said = match status(&socket(), WAIT) {
            HelperStatus::Ready { .. } => "answered".to_owned(),
            other => format!("{other:?}"),
        };
        println!("CVH {said}");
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
fn an_agent_in_an_appimage_is_refused_as_not_the_installed_one() {
    install();
    let image = app_image();
    setup();
    let helper = Helper::start(&callers(USER));
    // The AppImage carries this very program: only how it was installed is different.
    assert_eq!(said(&words(USER, AGENT, "ask")), ["answered"]);
    assert_eq!(
        said(&format!("cd /tmp; {}", words(USER, &image, "ask"))),
        ["NotTheAgent"]
    );
    let log = helper.log();
    assert!(
        log.contains("it was not started as the installed agent"),
        "{log}"
    );
    drop(helper);

    // A file that lists the program by its digest admits nobody, the installed agent included.
    let digest = sh(&format!(
        "openssl dgst -sha3-256 -r {PLAIN} | cut -d' ' -f1"
    ));
    let listed = format!("{}linux_agent_sha3_256={digest}", callers(USER));
    let helper = Helper::start(&listed);
    assert_eq!(said(&words(USER, AGENT, "ask")), ["Missing"]);
    assert_eq!(
        said(&format!("cd /tmp; {}", words(USER, &image, "ask"))),
        ["Missing"]
    );
    drop(helper);
    teardown();
}
