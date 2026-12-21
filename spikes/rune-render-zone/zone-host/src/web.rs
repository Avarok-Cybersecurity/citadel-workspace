//! The page-facing exports. JS hands over the guest's frame bytes untouched; Rust caps, decodes
//! and validates them ([`ui_tree::Tree`]) before Rune sees anything.

use crate::view::{view, Sink, State};
use rune::{AppHandle, AppSpec, CpuFirst};
use std::cell::RefCell;
use std::rc::Rc;
use ui_tree::{encode, Tree};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Zone {
    handle: AppHandle<State>,
    island: Option<rune::web::IslandHandle>,
    tree: RefCell<Tree>,
}

fn js_err(e: impl core::fmt::Debug) -> JsValue {
    JsValue::from_str(&format!("{e:?}"))
}

/// Mounts a zone on `<canvas id=canvas_id>`. `on_action(bytes)` receives each CBOR `UiAction`;
/// `on_frame(elements)` runs after every drawn frame (the harness times the first one).
/// `cpu_only` must be decided by the page (no usable WebGPU adapter): an embedded Rune island
/// only reaches its CPU renderer through `CpuFirst::Only`; any other mode is GPU-first with no
/// fallback, and shows an error overlay where WebGPU is missing.
#[wasm_bindgen]
pub fn mount_zone(
    canvas_id: &str,
    size_w: f32,
    size_h: f32,
    cpu_only: bool,
    on_action: js_sys::Function,
    on_frame: js_sys::Function,
) -> Result<Zone, JsValue> {
    let sink: Sink = Rc::new(move |a| {
        if let Some(bytes) = encode(a) {
            let arr = js_sys::Uint8Array::from(bytes.as_slice());
            on_action.call1(&JsValue::NULL, &arr).ok();
        }
    });
    let app = AppSpec::without_init("Render zone", (size_w, size_h), view)
        .with_state(State::new(sink))
        .canvas_id(canvas_id)
        .cpu_first(if cpu_only {
            CpuFirst::Only
        } else {
            CpuFirst::Off
        })
        .on_frame_drawn(move |rt| {
            on_frame
                .call1(&JsValue::NULL, &JsValue::from(rt.elements().len() as u32))
                .ok();
        });
    let (handle, island) = rune::web::mount_island(canvas_id, app).map_err(js_err)?;
    Ok(Zone {
        handle,
        island: Some(island),
        tree: RefCell::new(Tree::default()),
    })
}

#[wasm_bindgen]
impl Zone {
    /// Applies one guest frame. Refused frames change nothing and return the reason.
    pub fn apply(&self, bytes: &[u8]) -> Result<u32, JsValue> {
        let mut tree = self.tree.borrow_mut();
        let seq = tree.apply_bytes(bytes).map_err(js_err)?;
        let root = tree.root().cloned().map(std::sync::Arc::new);
        self.handle.update(move |s, _tx| {
            s.root = root;
            s.seq = seq;
        });
        Ok(seq)
    }

    pub fn unmount(&mut self) {
        if let Some(island) = self.island.take() {
            island.unmount();
        }
    }
}
