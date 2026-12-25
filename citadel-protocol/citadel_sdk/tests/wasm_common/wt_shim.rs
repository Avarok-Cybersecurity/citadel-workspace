//! A shim on the page's WebTransport datagram duplex, for the browser probe
//! (wasm_wt_datagram_probe.rs): what the duplex looks like to the SDK for one test.

use wasm_bindgen::JsValue;

/// What the page's datagram duplex is made to look like for one test.
#[derive(Clone, Copy)]
pub enum Shim {
    None,
    /// `createWritable()` present, counting its calls.
    CountCreateWritable,
    /// `createWritable` absent: only `writable`.
    NoCreateWritable,
    /// Every write of the full budget's size or more is dropped, as a path with a small MTU does.
    DropFullSize,
}

// The count is reset only when a shim is installed: removing one (mode `none`) keeps it for the
// test to read afterwards.
const SHIM: &str = r#"
const desc = globalThis.__cwDatagrams ??
    Object.getOwnPropertyDescriptor(WebTransport.prototype, 'datagrams');
globalThis.__cwDatagrams = desc;
if (mode === 'none') {
  Object.defineProperty(WebTransport.prototype, 'datagrams', desc);
  return;
}
globalThis.__cwCreated = 0;
Object.defineProperty(WebTransport.prototype, 'datagrams', { configurable: true, get() {
  const duplex = desc.get.call(this);
  if (duplex.__cwShimmed) return duplex;
  duplex.__cwShimmed = true;
  const proto = Object.getPrototypeOf(duplex);
  const base = () => typeof proto.createWritable === 'function'
    ? proto.createWritable.call(duplex)
    : Object.getOwnPropertyDescriptor(proto, 'writable').get.call(duplex);
  const set = (name, value) => Object.defineProperty(duplex, name, { configurable: true, value });
  if (mode === 'count') set('createWritable', () => { globalThis.__cwCreated += 1; return base(); });
  if (mode === 'absent') { const w = base(); set('createWritable', undefined); set('writable', w); }
  if (mode === 'drop') {
    const inner = base().getWriter();
    set('createWritable', undefined);
    set('writable', new WritableStream({ write(c) { if (c.byteLength < 1200) return inner.write(c); } }));
  }
  return duplex;
}});
"#;

/// Installs `shim` on every WebTransport session the page opens from now on.
pub fn install(shim: Shim) {
    let mode = match shim {
        Shim::None => "none",
        Shim::CountCreateWritable => "count",
        Shim::NoCreateWritable => "absent",
        Shim::DropFullSize => "drop",
    };
    js_sys::Function::new_with_args("mode", SHIM)
        .call1(&JsValue::NULL, &mode.into())
        .expect("the shim installs");
}

/// How often the SDK called the counting shim's `createWritable()` since it was installed.
pub fn create_writable_calls() -> f64 {
    js_sys::Reflect::get(&js_sys::global(), &"__cwCreated".into())
        .ok()
        .and_then(|calls| calls.as_f64())
        .expect("a counting shim was installed")
}
