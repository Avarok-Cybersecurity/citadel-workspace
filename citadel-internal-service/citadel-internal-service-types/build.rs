#[path = "build_types_hash.rs"]
mod build_types_hash;

fn main() {
    build_types_hash::emit();
    #[cfg(feature = "typescript")]
    typescript_export_dir();
}

#[cfg(feature = "typescript")]
fn typescript_export_dir() {
    let typescript_types_path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../typescript-client/src/types");
    std::fs::create_dir_all(&typescript_types_path).unwrap();

    // Set TS_RS_EXPORT_DIR environment variable for ts-rs at compile time
    println!(
        "cargo:rustc-env=TS_RS_EXPORT_DIR={}",
        typescript_types_path.display()
    );
    // After the main crate is built, automatically run the TypeScript generation
    // This ensures all types are exported with proper imports
    println!("cargo:warning=To complete TypeScript type generation, run: TS_RS_EXPORT_DIR={} cargo run --example generate_ts_types --features typescript", typescript_types_path.display());

    // Tell Cargo to re-run this build script when these files change
    println!("cargo:rerun-if-changed=src/lib.rs");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=examples/generate_ts_types.rs");
}
