//! SPIKE: the host side of a Rune-rendered render zone. Never wired into the production app.

pub mod view;

#[cfg(target_arch = "wasm32")]
mod web;
