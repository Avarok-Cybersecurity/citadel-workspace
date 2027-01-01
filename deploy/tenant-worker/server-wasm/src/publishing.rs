//! Published pages as the Durable Object puts them up (kernel `deployment::DeployIo`).
//!
//! The kernel has already admitted the caller and checked the page when it asks. The object acts
//! for its OWN workspace (control/publishing/host.mjs): nothing on this side names one. Its
//! methods ride on the sign-in host object, as the billing portal's do (see `billing`).

use crate::host_promise::{parse, HostPromise};
use crate::sign_in::{DurableObjectSignIn, SignInHost};
use citadel_sdk::prelude::async_trait;
use citadel_workspace_server_kernel::kernel::deployment::{DeployIo, DeployUnavailable, Placement};
use citadel_workspace_types::public_path::PublicPath;
use citadel_workspace_types::publishing::PublishAddresses;
use serde::Deserialize;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(method, catch, js_name = publishedAddresses)]
    fn published_addresses(this: &SignInHost, path: &str) -> Result<Option<String>, JsValue>;

    #[wasm_bindgen(method, catch, js_name = publishPlace)]
    fn publish_place(
        this: &SignInHost,
        path: &str,
        placement_json: &str,
    ) -> Result<js_sys::Promise, JsValue>;

    #[wasm_bindgen(method, catch, js_name = publishedRelease)]
    fn published_release(this: &SignInHost, path: &str) -> Result<js_sys::Promise, JsValue>;

    #[wasm_bindgen(method, catch, js_name = publishRemove)]
    fn publish_remove(this: &SignInHost, path: &str) -> Result<js_sys::Promise, JsValue>;
}

/// What `publishedRelease` resolves to.
#[derive(Deserialize)]
struct Placed {
    release: Option<String>,
}

async fn done(called: Result<js_sys::Promise, JsValue>) -> Result<JsValue, DeployUnavailable> {
    let promise = HostPromise::from_call(called).map_err(DeployUnavailable)?;
    promise
        .await
        .map_err(|e| DeployUnavailable(format!("{e:?}")))
}

#[async_trait]
impl DeployIo for DurableObjectSignIn {
    fn addresses(&self, path: &PublicPath) -> Result<Option<PublishAddresses>, DeployUnavailable> {
        let answer = self
            .0
            .published_addresses(&path.to_string())
            .map_err(|e| DeployUnavailable(format!("{e:?}")))?;
        answer
            .map(|json| {
                serde_json::from_str(&json)
                    .map_err(|e| DeployUnavailable(format!("malformed addresses: {e}")))
            })
            .transpose()
    }

    async fn place(&self, path: &PublicPath, placed: &Placement) -> Result<(), DeployUnavailable> {
        let json = serde_json::to_string(placed).map_err(|e| DeployUnavailable(e.to_string()))?;
        done(self.0.publish_place(&path.to_string(), &json)).await?;
        Ok(())
    }

    async fn placed(&self, path: &PublicPath) -> Result<Option<String>, DeployUnavailable> {
        let value = done(self.0.published_release(&path.to_string())).await?;
        let placed = parse::<Placed>(&value).map_err(DeployUnavailable)?;
        Ok(placed.release)
    }

    async fn remove(&self, path: &PublicPath) -> Result<(), DeployUnavailable> {
        done(self.0.publish_remove(&path.to_string())).await?;
        Ok(())
    }
}
