use craft_psd::abr::{AbrSample, LegacyBrush, LegacyTip, write_v12};
fn main() {
    let (w, h) = (48u32, 48u32);
    let mut data = vec![0u8; (w * h) as usize];
    for y in 0..h { for x in 0..w {
        let (dx, dy) = (x as f32 - 24.0, y as f32 - 24.0); let a = dy.atan2(dx); let r = (dx * dx + dy * dy).sqrt();
        let edge = 10.0 + 12.0 * (5.0 * a).cos().abs(); if r < edge { data[(y * w + x) as usize] = ((1.0 - r / edge) * 400.0).min(255.0) as u8; }
    } }
    let star = AbrSample { id: String::new(), width: w, height: h, depth: 8, data };
    let bytes = write_v12(2, &[
        LegacyBrush { name: "Star".into(), spacing: 60, anti_alias: true, tip: LegacyTip::Sampled(star) },
        LegacyBrush { name: "Round 9".into(), spacing: 10, anti_alias: true, tip: LegacyTip::Computed { diameter: 9, hardness: 100, angle: 0, roundness: 100 } },
    ], true).unwrap();
    std::fs::write("/tmp/test.abr", bytes).unwrap();
}
