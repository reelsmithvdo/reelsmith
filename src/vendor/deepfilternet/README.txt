DeepFilterNet 3 for Reelsmith's Noise Reduction ▸ "AI voice cleanup — High quality" (worklet src/js/worklets/dfn.js).
Downloaded by the editor only when someone picks High quality; runs on the user's device.

- DeepFilterNet3_onnx.tar.gz.bin = models/DeepFilterNet3_onnx.tar.gz from https://github.com/Rikorose/DeepFilterNet
  (renamed so no server treats it as a gzip-encoded response).
- df.js + df_bg.wasm = libDF (the official DeepFilterNet engine, MIT OR Apache-2.0) built for the browser without the
  embedded model, from commit 7b14b895fe7fc42cab72b4a4c1e49c982bd6404b (2026-11-06):
    git clone https://github.com/Rikorose/DeepFilterNet && cd DeepFilterNet
    # libDF/Cargo.toml: remove "default-model" from the `wasm` feature list
    rustup target add wasm32-unknown-unknown
    CARGO_PROFILE_RELEASE_OPT_LEVEL=3 CARGO_PROFILE_RELEASE_LTO=true CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
    CARGO_PROFILE_RELEASE_STRIP=true CARGO_PROFILE_RELEASE_PANIC=abort RUSTFLAGS="-C target-feature=+simd128" \
      cargo build -p deep_filter --lib --release --target wasm32-unknown-unknown --no-default-features --features wasm
    cargo install wasm-bindgen-cli --version 0.2.92 --locked   # must match wasm-bindgen in Cargo.lock
    wasm-bindgen --target web --no-typescript --out-dir out target/wasm32-unknown-unknown/release/df.wasm
- Measured (Chrome, M-series Mac): ~25× faster than real time per channel, df_create ~250 ms, delay 1440 samples.
- Licences: LICENSE-MIT.txt, LICENSE-APACHE.txt (libDF and the DeepFilterNet model).
