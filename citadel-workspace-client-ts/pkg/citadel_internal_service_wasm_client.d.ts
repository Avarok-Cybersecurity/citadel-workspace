/* tslint:disable */
/* eslint-disable */

export function close_connection(): Promise<void>;

export function get_version(): string;

export function init(ws_url: string): Promise<void>;

/**
 * As `init`, over a port the page hands in rather than a socket this client opens: how the
 * in-page agent's Worker is reached (typescript-client `WorkerAgentTransport`).
 */
export function init_with_port(port: any): Promise<void>;

export function is_initialized(): boolean;

export function main(): void;

export function next_message(): Promise<any>;

export function restart(ws_url: string): Promise<void>;

/**
 * As `restart`, over a port.
 */
export function restart_with_port(port: any): Promise<void>;

export function send_direct_to_internal_service(message: any): Promise<void>;

/**
 * Send one encoded media frame to a peer.
 *
 * A dedicated binding rather than send_direct_to_internal_service, purely for
 * the hot path: frames arrive 30-60 times a second per track, and routing each
 * through a JsValue and serde-wasm-bindgen would deserialize a whole request
 * object — payload included — per frame. This takes the bytes directly and
 * builds the request in Rust.
 *
 * `repeat` says the page handles `MediaFramesDroppedNotification` and `MediaRateNotification`, and whether this peer's link
 * loses datagrams, so that audio is to be sent twice.
 *
 * Fire-and-forget by design. There is no ack to wait for; a frame that cannot
 * be queued is a frame worth dropping, because by the time a retry arrived it
 * would be too late to play.
 */
export function send_media_frame(local_cid_str: string, peer_cid_str: string, track: number, kind: number, timestamp: number, flags: number, payload: Uint8Array, repeat?: boolean | null): void;

/**
 * The identity of the wire types this client was built from. The page compares
 * it with the agent's greeting (`types_hash`) and says when they are out of step.
 */
export function types_hash(): string;

/**
 * True only for a valid signature. `signature` is the `app.mldsa.sig` bytes (its hex decoded);
 * the digests are lowercase hex sha256. Anything malformed is false, never an exception.
 */
export function verify_app_signature(public_key_hex: string, app_id: string, version: string, manifest_sha256_hex: string, wasm_sha256_hex: string, signature: Uint8Array): boolean;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly verify_app_signature: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number) => number;
    readonly close_connection: () => any;
    readonly get_version: () => [number, number];
    readonly init: (a: number, b: number) => any;
    readonly init_with_port: (a: any) => any;
    readonly is_initialized: () => number;
    readonly main: () => void;
    readonly next_message: () => any;
    readonly restart: (a: number, b: number) => any;
    readonly restart_with_port: (a: any) => any;
    readonly send_direct_to_internal_service: (a: any) => any;
    readonly send_media_frame: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => [number, number];
    readonly types_hash: () => [number, number];
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut__wasm_bindgen_cc237382cae7951a___JsValue____Output_______: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut_____Output_______: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut__alloc_98d089680bbbc9df___string__String____Output_______: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut__web_sys_bbe101c49023962b___features__gen_MessageEvent__MessageEvent____Output_______: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___alloc_98d089680bbbc9df___string__String_____: (a: number, b: number, c: number, d: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___wasm_bindgen_cc237382cae7951a___JsValue__wasm_bindgen_cc237382cae7951a___JsValue_____: (a: number, b: number, c: any, d: any) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___wasm_bindgen_cc237382cae7951a___JsValue_____: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___web_sys_bbe101c49023962b___features__gen_CloseEvent__CloseEvent_____: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___web_sys_bbe101c49023962b___features__gen_MessageEvent__MessageEvent_____: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke______: (a: number, b: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
