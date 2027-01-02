//! Write a Citadel app: implement [`App`], name it in [`export_app!`], build for
//! `wasm32-unknown-unknown`, and link it the ABI's way (`.cargo/config.toml`):
//!
//! ```text
//! [target.wasm32-unknown-unknown]
//! rustflags = [
//!     "-C", "link-arg=--import-memory=citadel_app_abi_1,memory",
//!     "-C", "link-arg=--no-check-features",
//!     "-C", "link-arg=--features=mutable-globals,sign-ext,nontrapping-fptoint,multivalue,reference-types",
//! ]
//! ```
//!
//! The memory is imported so the host sets its hard maximum. The features line keeps wasm-ld
//! from adding a start function to zero `.bss` in the imported memory (it writes `.bss` as data
//! instead); a module with a start function is refused.
//!
//! The module then reaches nothing but its host, through the groups in [`types::Group`].
//! `canvas`, `log` and `system` answer at once (`Result<_, Refused>`); every other call answers a
//! [`Pending`], because a browser worker cannot block on a port: attach [`Pending::then`] (it
//! runs with the app once the reply is in) or keep it and take it on `AppEvent::ReplyReady`.
//! A refusal, `ungranted` included, is ready at once ([`Pending::take_ready`]). A panic is
//! logged through the `log` group and traps: nothing unwinds across the boundary.
#[cfg(not(any(target_arch = "wasm32", test)))]
compile_error!("citadel-app-sdk builds for wasm32-unknown-unknown only (cargo build --target wasm32-unknown-unknown)");

mod abi;
#[cfg(target_arch = "wasm32")]
mod api;
#[cfg(target_arch = "wasm32")]
mod ffi;
pub mod ihttp;
mod life;
mod pending;
mod route;
#[doc(hidden)]
pub mod rt;
pub mod session;
mod stop;
pub mod topic;

#[cfg(target_arch = "wasm32")]
pub use api::*;
pub use citadel_app_sdk_types as types;
pub use citadel_app_sdk_types::{AppContext, AppEvent, CloseReason, Refused, SuspendReason};
#[cfg(target_arch = "wasm32")]
pub use ffi::{call, call_now};
pub use pending::Pending;
pub use stop::StopError;
pub use types::{Kept, Suspension};

/// Why `init` did not start the app: the code `app_init` answers. 0 and 1 are the ABI's own
/// (`OK`, `BAD_CONTEXT`) and are answered as [`InitFailure::DECLINED`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InitFailure(pub i32);

impl InitFailure {
    pub const DECLINED: InitFailure = InitFailure(types::abi::InitResult::Declined.code());
    /// What the app kept is not something this release reads. The host goes on keeping it, and
    /// offers the person a copy.
    pub const CANNOT_READ: InitFailure = InitFailure(types::abi::InitResult::CannotRead.code());
}

/// How long a closing app has: the install's `close_grace_ms` (`AppContext::close_grace_ms`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CloseContext {
    /// From the moment `app_close` is called until the host ends the instance, whether or not
    /// `close` returned and its replies arrived. A bound on cleanup, not a timeout to retry in.
    pub grace_ms: u32,
}

/// An app. One instance per `app_init`; the host calls it from one thread, never re-entrantly.
///
/// Its life is [`types::lifecycle`]'s state machine: `init` -> started by `AppEvent::Init` ->
/// `suspend`/`resume` while its surface is out of sight -> `close`, exactly once. Every method
/// is required except `frame` and what suspension needs, so an app states what each step means.
pub trait App: Sized + 'static {
    /// Make the app's state. Its canvas is not there yet: a picture drawn or put here reaches nobody,
    /// so draw the first one on `AppEvent::Init`.
    fn init(ctx: AppContext) -> Result<Self, InitFailure>;
    /// The start of an app the person resumes: in place of `init`, with what it handed over in
    /// [`App::suspension_state`] or last gave [`suspension::keep`]. An app that keeps nothing is
    /// never started so.
    fn start_from(_ctx: AppContext, _suspension: Suspension) -> Result<Self, InitFailure> {
        Err(InitFailure::CANNOT_READ)
    }
    fn event(&mut self, event: AppEvent);
    /// One animation frame (`app_frame`, or `AppEvent::Frame`), only while running.
    fn frame(&mut self, _dt_ms: u32) {}
    /// The surface is out of sight: no frames or input arrive until [`App::resume`]. Replies,
    /// storage changes and internal-HTTP frames still do.
    fn suspend(&mut self, reason: SuspendReason);
    fn resume(&mut self);
    /// The person closes the window: whether the app can go with nothing lost. Asked once what
    /// they typed has been read. `Err`, like no answer in time, counts as no.
    fn can_cleanly_stop(&self) -> Result<bool, StopError> {
        Ok(true)
    }
    /// What the person reads of the suspended app: one line, plain text ("3 lines not saved").
    /// Asked only of an app that cannot stop cleanly.
    fn get_suspension_tooltip(&self) -> String {
        String::new()
    }
    /// What to start from again; asked only of an app that cannot stop cleanly. Without it the
    /// host falls back to what [`suspension::keep`] was last given.
    fn suspension_state(&mut self) -> Result<Kept, StopError> {
        Err(StopError("the app keeps no state".into()))
    }
    /// The graceful end, called once. Persist what must survive through `storage`, `text`
    /// or `files` (with `log`, the only groups a closing app may call); attach `Pending::then` to the writes, and
    /// the host delivers their replies before it ends the instance, within `ctx.grace_ms`.
    /// Nothing of the app runs after that.
    fn close(&mut self, ctx: &CloseContext, reason: CloseReason);
}

/// Export `app_alloc`, `app_free`, `app_init`, `app_event`, `app_frame`, `app_stop` and `app_close` for
/// `$app`: an app built with it cannot lack the close path the ABI requires.
#[macro_export]
macro_rules! export_app {
    ($app:ty) => {
        static __CITADEL_APP: $crate::rt::Slot<$app> = $crate::rt::Slot::new();

        #[no_mangle]
        pub extern "C" fn app_alloc(len: i32) -> i32 {
            $crate::rt::wasm_alloc(len)
        }

        /// # Safety
        /// `ptr`/`len` are what `app_alloc` returned and was asked for.
        #[no_mangle]
        pub unsafe extern "C" fn app_free(ptr: i32, len: i32) {
            unsafe { $crate::rt::wasm_free(ptr, len) }
        }

        /// # Safety
        /// `ptr..ptr+len` is a live `app_alloc` buffer.
        #[no_mangle]
        pub unsafe extern "C" fn app_init(ptr: i32, len: i32) -> i32 {
            unsafe { $crate::rt::wasm_init(&__CITADEL_APP, ptr, len) }
        }

        /// # Safety
        /// `ptr..ptr+len` is a live `app_alloc` buffer.
        #[no_mangle]
        pub unsafe extern "C" fn app_event(ptr: i32, len: i32) {
            unsafe { $crate::rt::wasm_event(&__CITADEL_APP, ptr, len) }
        }

        #[no_mangle]
        pub extern "C" fn app_frame(dt_ms: i32) {
            $crate::rt::wasm_frame(&__CITADEL_APP, dt_ms)
        }

        #[no_mangle]
        pub extern "C" fn app_stop() -> i32 {
            $crate::rt::wasm_stop(&__CITADEL_APP)
        }

        #[no_mangle]
        pub extern "C" fn app_close(reason: i32) -> i32 {
            $crate::rt::wasm_close(&__CITADEL_APP, reason)
        }
    };
}

// Last in the file: a line added above moves the panic locations in every app's module.
#[cfg(all(feature = "fs", target_arch = "wasm32"))]
pub mod fs;
/// LatticeDB (graph, vectors, text) over the folders of [`fs`]; see [`lattice::Db`].
#[cfg(all(feature = "lattice", target_arch = "wasm32"))]
pub use citadel_app_data::lattice;
/// The rectangles [`pixels::put`] takes.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
#[path = "pixels.rs"]
mod pixel_parts;
#[cfg(feature = "fs")]
pub mod task;
