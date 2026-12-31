//! Every first-party app's committed manifest (apps/first-party/<app>/manifest.json) is one the
//! kernel parses, and the Calendar's is what provisioning installs it as (Calendar design §3.2):
//! the glue ABI, a node tab, installed once for the whole workspace, opening .ics files.

use citadel_workspace_types::apps::ScopeKind;
use citadel_workspace_types::apps_manifest::{AppManifest, AppSurface, ABI_FIRST_PARTY_GLUE};
use citadel_workspace_types::apps_opens::FileOpens;
use std::path::{Path, PathBuf};

fn first_party_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../apps/first-party")
}

fn manifest(app: &str) -> AppManifest {
    let path = first_party_dir().join(app).join("manifest.json");
    let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    AppManifest::from_bytes(&bytes).unwrap_or_else(|why| panic!("{app}: {why}"))
}

fn apps() -> Vec<String> {
    let mut apps: Vec<String> = std::fs::read_dir(first_party_dir())
        .expect("apps/first-party")
        .filter_map(Result::ok)
        .filter(|e| e.path().join("manifest.json").is_file())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    apps.sort();
    apps
}

#[test]
fn every_committed_first_party_manifest_parses() {
    let apps = apps();
    assert_eq!(
        apps,
        ["calendar", "compute-pool", "notepad", "synchronized-work"]
    );
    for app in &apps {
        manifest(app);
    }
}

/// The text after `key` and up to `end`, in a file of the repository.
fn stated(path: &str, key: &str, end: char) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(path);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let (_, rest) = text.split_once(key).unwrap_or_else(|| panic!("no {key}"));
    rest.split(end).next().expect("a value").to_owned()
}

/// Whether the workspace's own pages are served from `host`: the origins the released agent is
/// built with, and the hosted server's.
fn serves_pages(host: &str) -> bool {
    let plist = |key: &str| {
        let key = format!("<key>{key}</key>\n\t<string>");
        stated("apps/macos-agent/Info.plist", &key, '<')
    };
    let hosted = stated(
        "deploy/tenant-worker/wrangler.toml",
        "\nPUBLIC_ORIGIN = \"",
        '"',
    );
    [plist("CitadelWorkspaceOrigin"), hosted]
        .iter()
        .any(|origin| origin.strip_prefix("https://") == Some(host))
        || host.ends_with(&plist("CitadelTenantHostSuffix"))
}

/// The agent refuses an app's request to the host its page is served from, whatever the install
/// was granted (citadel-app-net-policy, `DenyReason::PageOrigin`), so a manifest naming one asks
/// for something that never works.
#[test]
fn no_first_party_app_asks_for_a_host_the_workspace_is_served_from() {
    assert!(serves_pages("work.avarok.net") && serves_pages("a.work.avarok.net"));
    assert!(!serves_pages("synchronized.work"));
    for app in apps() {
        for asked in manifest(&app).capabilities {
            let hosts = asked.hosts.unwrap_or_default();
            let pages: Vec<String> = hosts.into_iter().filter(|h| serves_pages(h)).collect();
            assert!(pages.is_empty(), "{app}: {:?} names {pages:?}", asked.cap);
        }
    }
}

#[test]
fn the_calendar_is_a_glue_app_tab_installed_for_the_workspace() {
    let calendar = manifest("calendar");
    assert_eq!(calendar.id, "net.avarok.calendar");
    assert_eq!(calendar.sdk.abi, ABI_FIRST_PARTY_GLUE);
    assert_eq!(calendar.surfaces, [AppSurface::NodeTab]);
    // Provisioned for the workspace; a member may also add it to one page, for themselves, or
    // to a group or direct chat.
    assert_eq!(
        calendar.scopes,
        [
            ScopeKind::Workspace,
            ScopeKind::Node,
            ScopeKind::SelfOnly,
            ScopeKind::GroupChat,
            ScopeKind::PeerChat
        ]
    );
    assert_eq!(
        calendar.opens,
        Some(FileOpens {
            extensions: vec!["ics".into()],
            surface: AppSurface::NodeTab,
            max_bytes: 1024 * 1024,
        })
    );
}
