//! Of the hosts an app names, a person is handed those they are allowed: by their own agent and
//! through the workspace server alike, whatever the page asks for.

use super::test_policy::*;
use crate::kernel::apps::egress::ServerEgress;
use crate::kernel::apps::egress_tests::{answer, RecordingHost};
use crate::kernel::apps::kernel_call_tests::fetch;
use crate::kernel::apps::test_manifests::*;
use crate::kernel::apps::test_runtime::{ask_on, call, API_HOST};
use crate::kernel::apps::test_support::Kernel;
use citadel_app_sdk_types::calls::HttpResponse;
use citadel_app_sdk_types::HostReply;
use citadel_workspace_types::app_policy::PolicyEffect::Block;
use citadel_workspace_types::app_policy::SetupChoice;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use serde_json::json;
use std::sync::Arc;

const OTHER_HOST: &str = "other.acme.example";

/// An app naming two hosts, each for the agent and for the server, in a workspace that keeps
/// what it uses. The server's network is the recording host, the one thing the tests replace:
/// there is no reaching a real one from here.
async fn two_hosts() -> (Kernel, String, Arc<RecordingHost>) {
    let mut kernel = workspace_serving(module()).await;
    let mut host = RecordingHost::default();
    let address = vec!["93.184.216.34".parse().expect("ip")];
    host.names.insert(API_HOST.into(), address);
    let url = format!("https://{API_HOST}:443/v1");
    host.answers.insert(url, answer(200, None, b"ok"));
    let host = Arc::new(host);
    let deployment = citadel_app_net_policy::Deployment {
        page_origin_host: "acme.work.example".to_string(),
    };
    kernel.set_server_egress(Some(Arc::new(ServerEgress::new(host.clone(), deployment))));
    let hosts = json!([API_HOST, OTHER_HOST]);
    let spec = Spec {
        capabilities: json!([
            { "cap": "canvas", "why": "Draws", "optional": false },
            { "cap": "net.host", "why": "Syncs", "optional": true, "hosts": hosts },
            { "cap": "net.server", "why": "Syncs", "optional": true, "hosts": hosts },
        ]),
        ..Spec::new("1.0.0")
    };
    let caps = [
        Capability::Canvas,
        Capability::NetHost,
        Capability::NetServer,
    ];
    let installed = try_install(&kernel, "boss", &spec, InstallScope::Workspace, &caps).await;
    let AppsResponse::Installed { install } = installed else {
        panic!("{installed:?}")
    };
    set_up(&kernel, "boss", SetupChoice::MostApps, true).await;
    (kernel, install.id, host)
}

async fn agent_hosts(kernel: &Kernel, who: &str, id: &str) -> Vec<String> {
    let request = AppsRequest::HostNetGrant {
        install_id: id.to_string(),
        tag: 1,
    };
    match ask_on(kernel, who, Some(1), request).await {
        AppsResponse::HostNetGrant { grant, .. } => grant.map(|g| g.hosts).unwrap_or_default(),
        other => panic!("{other:?}"),
    }
}

async fn fetches(kernel: &Kernel, who: &str, id: &str) -> bool {
    let reply: HostReply<HttpResponse> = call(kernel, who, id, &fetch()).await;
    matches!(reply, HostReply::Ok(_))
}

/// One port of a host listed without one is enough to withhold it: it would be reached there.
#[tokio::test]
async fn a_blocked_host_is_withheld_and_the_other_is_not() {
    let (kernel, id, host) = two_hosts().await;
    assert_eq!(
        agent_hosts(&kernel, "alice", &id).await,
        [API_HOST, OTHER_HOST]
    );
    assert!(fetches(&kernel, "alice", &id).await);
    let blocked = [
        format!("net.host:{API_HOST}:8443"),
        format!("net.server:{API_HOST}:8443"),
    ];
    let blocked: Vec<&str> = blocked.iter().map(String::as_str).collect();
    let block = change(member("alice"), vec![rule(Block, &blocked)]);
    assert_eq!(saved(&edit(&kernel, "boss", block).await), Some(2));
    assert_eq!(agent_hosts(&kernel, "alice", &id).await, [OTHER_HOST]);
    assert!(!fetches(&kernel, "alice", &id).await);
    assert_eq!(host.exchanged.lock().len(), 1, "nothing more went out");
    assert_eq!(
        agent_hosts(&kernel, "bob", &id).await,
        [API_HOST, OTHER_HOST]
    );
    assert!(fetches(&kernel, "bob", &id).await);
}
