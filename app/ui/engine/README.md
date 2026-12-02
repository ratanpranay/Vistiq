# Engine

`vistiq_engine_bg.wasm` is built from PhotoCraft (https://github.com/storytold/photocraft),
MIT OR Apache-2.0, see LICENSE-MIT, LICENSE-APACHE and NOTICE. It reads and writes Photoshop
files with their layers. The bridge source is in tools/vistiq-engine (built inside PhotoCraft's
workspace as apps/vistiq-engine:
`cargo build --release -p vistiq-engine --target wasm32-unknown-unknown`, then
`wasm-bindgen --target no-modules --no-typescript`).
