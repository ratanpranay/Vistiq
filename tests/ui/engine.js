// PhotoCraft engine check: write a layered PSD (a group too), read it back. Run: node tests/ui/engine.js
const fs = require("fs"), path = require("path");
const dir = path.resolve(__dirname, "../../app/ui/engine");
eval(fs.readFileSync(path.join(dir, "vistiq_engine.js"), "utf8") + "\n;globalThis.__wb = wasm_bindgen;");
(async () => {
  await __wb({ module_or_path: fs.readFileSync(path.join(dir, "vistiq_engine_bg.wasm")) });
  const w = 64, h = 48, px = (r, g, b, a) => { const u = new Uint8Array(w * h * 4); for (let i = 0; i < u.length; i += 4) { u[i] = r; u[i + 1] = g; u[i + 2] = b; u[i + 3] = a; } return u; };
  const p = new __wb.Psd(); p.begin(w, h);
  p.add("Background", px(255, 255, 255, 255), 1, true, "normal", "");
  p.add("Red", px(255, 0, 0, 128), 0.5, true, "multiply", "Car");
  p.add("Hidden", px(0, 0, 255, 255), 1, false, "normal", "");
  const bytes = p.save("psd");
  const q = new __wb.Psd(), info = JSON.parse(q.open("t.psd", bytes));
  const got = info.layers.map((l) => [l.name, l.kind, l.group, l.visible, l.blend, Math.round(l.opacity * 100)].join(":")).join(" ");
  const want = "Background:Pixel::true:normal:100 Car:Group::true:normal:100 Red:Pixel:Car:true:multiply:50 Hidden:Pixel::false:normal:100";
  const red = q.layer_rgba(2);
  const ok = got === want && info.w === w && red[0] === 255 && red[3] > 100;
  console.log((ok ? "ok    " : "FAIL  ") + "PSD with layers and a group round-trips" + (ok ? "" : "  -> " + got + " | " + red.slice(0, 4)));
  const ab = new __wb.Abr(), ai = JSON.parse(ab.open("stars", fs.readFileSync(path.join(__dirname, "fixtures/stars.abr"))));
  const tip = ab.tip(0), ok2 = ai.presets.length === 2 && ai.presets[0].name === "Star" && ai.presets[0].tipW === 48 && tip.length === 48 * 48 && tip[24 * 48 + 24] > 200;
  console.log((ok2 ? "ok    " : "FAIL  ") + "Photoshop brushes (.abr) import with their tips" + (ok2 ? "" : "  -> " + JSON.stringify(ai.presets)));
  process.exit(ok && ok2 ? 0 : 1);
})().catch((e) => { console.log("FAIL  engine: " + e); process.exit(1); });
