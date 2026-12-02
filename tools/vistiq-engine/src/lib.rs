//! Vistiq Studio's bridge to PhotoCraft (MIT / Apache-2.0): open a PSD (or any picture) as layers,
//! and write Vistiq's layers back out as a layered PSD.
use photocraft_doc::{BlendMode, ColorMode, Document, Layer, PixelFormat, SampleType, Surface};
use photocraft_geom::{Rect, Size};
use serde_json::json;
use wasm_bindgen::prelude::*;

fn err<E: std::fmt::Display>(e: E) -> JsValue { JsValue::from_str(&e.to_string()) }
fn blend_name(b: BlendMode) -> &'static str {
    match b { BlendMode::Multiply => "multiply", BlendMode::Screen => "screen", BlendMode::Overlay => "overlay",
        BlendMode::Darken => "darken", BlendMode::Lighten => "lighten", BlendMode::SoftLight => "soft-light",
        BlendMode::HardLight => "hard-light", BlendMode::ColorDodge => "color-dodge", BlendMode::ColorBurn => "color-burn", _ => "normal" }
}
fn blend_of(s: &str) -> BlendMode {
    match s { "multiply" => BlendMode::Multiply, "screen" => BlendMode::Screen, "overlay" => BlendMode::Overlay,
        "darken" => BlendMode::Darken, "lighten" => BlendMode::Lighten, "soft-light" => BlendMode::SoftLight,
        "hard-light" => BlendMode::HardLight, "color-dodge" => BlendMode::ColorDodge, "color-burn" => BlendMode::ColorBurn, _ => BlendMode::Normal }
}

#[wasm_bindgen]
pub struct Psd { doc: Option<Document>, groups: Vec<(String, usize)> }

#[wasm_bindgen]
impl Psd {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Psd { Psd { doc: None, groups: Vec::new() } }

    /// Opens a PSD (or PNG/JPEG/...). Returns {w, h, layers:[{i, name, visible, opacity, blend, group, depth, kind}]} bottom-to-top.
    pub fn open(&mut self, name: &str, bytes: &[u8]) -> Result<String, JsValue> {
        let r = photocraft_io::import(name, bytes).map_err(err)?;
        self.doc = Some(r.document);
        self.layers()
    }
    pub fn layers(&self) -> Result<String, JsValue> {
        let d = self.doc.as_ref().ok_or_else(|| err("no document"))?;
        let mut parents: Vec<String> = Vec::new();
        let list: Vec<_> = d.walk().into_iter().enumerate().map(|(i, (_p, depth, l))| {
            parents.truncate(depth);
            let group = parents.last().cloned().unwrap_or_default();
            if l.is_group() { parents.push(l.name.clone()); }
            json!({ "i": i, "name": l.name, "visible": l.visible, "opacity": l.opacity, "blend": blend_name(l.blend),
                    "group": group, "depth": depth, "kind": l.content.kind_name() })
        }).collect();
        Ok(json!({ "w": d.size.width, "h": d.size.height, "layers": list, "warnings": photocraft_io::open_warnings(d) }).to_string())
    }
    /// One layer alone, as straight RGBA the size of the document.
    pub fn layer_rgba(&self, i: usize) -> Result<Vec<u8>, JsValue> {
        let d = self.doc.as_ref().ok_or_else(|| err("no document"))?;
        let w = d.walk(); let (_, _, l) = w.get(i).ok_or_else(|| err("no such layer"))?;
        let mut one: Layer = (*l).clone(); one.visible = true; one.opacity = 1.0; one.blend = BlendMode::Normal;
        Ok(photocraft_compose::render_layer_in(d, &one, d.bounds()).to_rgba8().pixels)
    }
    /// The whole picture flattened, straight RGBA.
    pub fn composite_rgba(&self) -> Result<Vec<u8>, JsValue> {
        let d = self.doc.as_ref().ok_or_else(|| err("no document"))?;
        Ok(photocraft_compose::render(d, d.bounds()).to_rgba8().pixels)
    }

    /// Writing: begin(w, h), add(name, rgba, opacity, visible, blend, group) bottom-to-top, then save(ext).
    pub fn begin(&mut self, w: u32, h: u32) {
        self.doc = Some(Document::new("Vistiq", Size::new(w, h), ColorMode::Rgb, SampleType::U8));
        self.groups.clear();
    }
    pub fn add(&mut self, name: &str, rgba: &[u8], opacity: f32, visible: bool, blend: &str, group: &str) -> Result<(), JsValue> {
        let d = self.doc.as_mut().ok_or_else(|| err("call begin first"))?;
        let r = Rect::from_xywh(0, 0, d.size.width, d.size.height);
        let mut l = Layer::new(name, photocraft_doc::LayerContent::Raster(Surface::from_interleaved(PixelFormat::RGBA8, r, rgba)));
        l.opacity = opacity; l.visible = visible; l.blend = blend_of(blend);
        if group.is_empty() { d.layers.push(l); return Ok(()); }
        let at = match self.groups.iter().find(|g| g.0 == group) { Some(g) => g.1, None => {
            d.layers.push(Layer::group(group, Vec::new())); let at = d.layers.len() - 1; self.groups.push((group.to_string(), at)); at } };
        d.layers[at].children_mut().ok_or_else(|| err("not a group"))?.push(l);
        Ok(())
    }
    pub fn save(&self, ext: &str) -> Result<Vec<u8>, JsValue> {
        let d = self.doc.as_ref().ok_or_else(|| err("no document"))?;
        photocraft_io::export(d, ext, &photocraft_io::ExportOptions::default()).map(|r| r.bytes).map_err(err)
    }
}

/// Photoshop brushes (.abr): each preset's name, size, spacing and (for sampled tips) its tip picture.
#[wasm_bindgen]
pub struct Abr { presets: Vec<photocraft_paint::BrushPreset> }

#[wasm_bindgen]
impl Abr {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Abr { Abr { presets: Vec::new() } }
    pub fn open(&mut self, name: &str, bytes: &[u8]) -> Result<String, JsValue> {
        let r = photocraft_io::abr_map::read_abr(bytes, name).map_err(err)?;
        self.presets = r.presets;
        let list: Vec<_> = self.presets.iter().enumerate().map(|(i, p)| {
            let b = &p.brush;
            let (tw, th) = match &*b.tip { photocraft_paint::TipShape::Sampled(t) => (t.width, t.height), _ => (0, 0) };
            json!({ "i": i, "name": p.name, "size": b.size, "spacing": b.spacing, "hardness": b.hardness, "angle": b.angle, "roundness": b.roundness,
                    "tipW": tw, "tipH": th, "folder": p.folder })
        }).collect();
        Ok(json!({ "version": r.version, "presets": list, "warnings": r.warnings }).to_string())
    }
    /// The tip as 8-bit coverage (tipW × tipH), empty for round tips.
    pub fn tip(&self, i: usize) -> Vec<u8> {
        match self.presets.get(i).map(|p| &*p.brush.tip) {
            Some(photocraft_paint::TipShape::Sampled(t)) => t.data.iter().map(|v| (v >> 8) as u8).collect(),
            _ => Vec::new(),
        }
    }
}
