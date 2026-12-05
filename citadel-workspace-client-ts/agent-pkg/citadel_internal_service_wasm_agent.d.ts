/* tslint:disable */
/* eslint-disable */

/**
 * Take over the worker's messages, replaying `early` (posted while the module loaded).
 */
export function attach(early: Array<any>): void;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly attach: (a: any) => void;
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut__wasm_bindgen_cc237382cae7951a___JsValue____Output___js_sys_4da435622df03257___Promise__: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut__web_sys_1521d3684b621e4b___features__gen_MessageEvent__MessageEvent____Output_______: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut__web_sys_1521d3684b621e4b___features__gen_Event__Event____Output_______: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut__wasm_bindgen_cc237382cae7951a___JsValue____Output_______: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut_____Output_______: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___closure__destroy___dyn_core_d941ad8722425d2e___ops__function__FnMut_____Output________1_: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___wasm_bindgen_cc237382cae7951a___JsValue__wasm_bindgen_cc237382cae7951a___JsValue_____: (a: number, b: number, c: any, d: any) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___wasm_bindgen_cc237382cae7951a___JsValue__js_sys_4da435622df03257___Promise_: (a: number, b: number, c: any) => any;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___web_sys_1521d3684b621e4b___features__gen_MessageEvent__MessageEvent_____: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___web_sys_1521d3684b621e4b___features__gen_Event__Event_____: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke___wasm_bindgen_cc237382cae7951a___JsValue_____: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke______: (a: number, b: number) => void;
    readonly wasm_bindgen_cc237382cae7951a___convert__closures_____invoke_______1_: (a: number, b: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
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
