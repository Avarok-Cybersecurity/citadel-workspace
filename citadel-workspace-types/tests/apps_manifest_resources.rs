//! Manifest format 2 lists every file with its digest, the entry module among them; format 1 lists
//! none. Each refusal beside the valid fixture it changes one thing of.

mod apps_fixture;

use apps_fixture::with;
use citadel_workspace_types::apps_manifest::ManifestRefusal as R;
use serde_json::{json, Value};

/// The fixture as format 2: its entry module and a font.
fn format_2(m: &mut Value) {
    m["format"] = json!(2);
    let entry = json!({ "path": "app.wasm", "sha256": m["artifact"]["sha256"], "bytes": m["artifact"]["bytes"], "kind": "module" });
    let font = json!({ "path": "fonts/a.woff2", "sha256": "ab".repeat(32), "bytes": 1024, "kind": "asset" });
    m["resources"] = json!([entry, font]);
}

fn refused_as_resources(change: impl Fn(&mut Value)) -> bool {
    matches!(
        with(|m| {
            format_2(m);
            change(m)
        }),
        Err(R::Resources(_))
    )
}

#[test]
fn a_format_2_manifest_listing_every_file_is_accepted() {
    assert!(with(format_2).is_ok());
    assert!(with(|_| {}).is_ok(), "format 1 without resources");
}

#[test]
fn the_formats_and_resources_go_together() {
    assert!(matches!(
        with(|m| {
            format_2(m);
            m["format"] = json!(1)
        }),
        Err(R::Resources(_))
    ));
    assert!(matches!(
        with(|m| m["format"] = json!(2)),
        Err(R::Resources(_))
    ));
    assert_eq!(with(|m| m["format"] = json!(3)).unwrap_err(), R::Format);
}

#[test]
fn the_entry_module_must_be_listed_as_a_module() {
    assert!(refused_as_resources(
        |m| m["resources"][0]["kind"] = json!("asset")
    ));
    assert!(refused_as_resources(
        |m| m["resources"][0]["sha256"] = json!("cd".repeat(32))
    ));
    assert!(refused_as_resources(|m| {
        m["resources"].as_array_mut().unwrap().remove(0);
    }));
}

#[test]
fn each_file_needs_a_plain_path_a_digest_and_a_size() {
    for path in ["", "/abs", "a//b", "../x", "./x", "a b"] {
        assert!(
            refused_as_resources(|m| m["resources"][1]["path"] = json!(path)),
            "{path:?}"
        );
    }
    assert!(
        refused_as_resources(|m| m["resources"][1]["path"] = json!("app.wasm")),
        "listed twice"
    );
    assert!(refused_as_resources(
        |m| m["resources"][1]["sha256"] = json!("AB".repeat(32))
    ));
    assert!(refused_as_resources(
        |m| m["resources"][1]["bytes"] = json!(0)
    ));
    assert!(refused_as_resources(
        |m| m["resources"][1]["bytes"] = json!(8 * 1024 * 1024 + 1)
    ));
    assert!(!refused_as_resources(
        |m| m["resources"][1]["bytes"] = json!(8 * 1024 * 1024)
    ));
}

#[test]
fn a_release_is_at_most_64_mib_in_all() {
    let files = |count: usize| {
        move |m: &mut Value| {
            let list = m["resources"].as_array_mut().unwrap();
            for i in 0..count {
                list.push(json!({ "path": format!("big/{i}"), "sha256": "ef".repeat(32), "bytes": 8 * 1024 * 1024, "kind": "asset" }));
            }
        }
    };
    assert!(refused_as_resources(files(8)));
    assert!(!refused_as_resources(files(7)));
}
