// Screen tests for the live 3D layer in Focus view (Dec 2026). Run: node tests/ui/three.js
const path = require("path"), fs = require("fs");
const { chromium } = require("playwright");
const { mock, img } = require("./mock");
const PAGE = "file:///" + path.resolve(__dirname, "../../app/ui/index.html").replace(/\\/g, "/");
const FIX = path.join(__dirname, "fixtures");
let failed = 0;
function check(name, ok, detail) { console.log((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  -> " + detail)); if (!ok) failed++; }

async function focus(browser, file) {
  const page = await browser.newPage({ viewport: { width: +(process.env.VW || 1440), height: +(process.env.VH || 900) } });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(mock(true));
  await page.goto(PAGE); await page.waitForTimeout(400);
  const b64 = fs.readFileSync(path.join(FIX, file)).toString("base64");
  // a plain 1600x900 background picture
  const bg = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 1600; c.height = 900; const g = c.getContext("2d"); g.fillStyle = "#eceef2"; g.fillRect(0, 0, 1600, 900); return c.toDataURL("image/png"); });
  await page.evaluate(([b64, file, bg]) => {
    const api = window.pywebview.api;
    api.studio_thumb = () => Promise.resolve(bg);
    api.studio_image = (p) => Promise.resolve({ path: p, name: "scene.png", w: 1600, h: 900, preview: bg });
    api.studio_model_pick = () => Promise.resolve({ path: "C:/m/" + file, name: file });
    const bin = atob(b64);       // in pieces, like the app (offset, size) → { b64, total }
    window.__reads = 0;
    api.studio_model_read = (q, off, size) => { window.__reads++; if (off == null) return Promise.resolve(b64);
      return new Promise((ok) => setTimeout(() => ok({ b64: btoa(bin.slice(off, off + size)), total: bin.length }), 5)); };
    window.__l3 = []; const lb = () => { if (window.VSBoard && !window.VSBoard.__w) { const o = window.VSBoard.loading3d; window.VSBoard.loading3d = (p, f) => { window.__l3.push(f); o(p, f); }; window.VSBoard.__w = 1; } }; lb(); setTimeout(lb, 300);
    api.studio_doc_save = (p, d) => { window.__saved = d; return Promise.resolve(true); };
    api.studio_doc_get = () => Promise.resolve(null);
  }, [b64, file, bg]);
  await page.evaluate(() => window.VS.go("create")); await page.waitForTimeout(150);
  await page.evaluate((bg) => window.vistiq.event("studio-dropped", { target: "create", images: [{ path: "C:/a/scene.png", name: "scene.png", w: 1600, h: 900, preview: bg }] }), bg);
  await page.waitForTimeout(600);
  page.errors = errors;
  return page;
}
const S = (p, f) => p.evaluate(f);

(async () => {
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"] });
  for (const file of ["car.obj", "cube.glb"]) {
    const p = await focus(browser, file);
    check(file + ": Focus view has the picture", await S(p, () => !!document.querySelector("#c-view .sk-base")), "");
    await p.click('#p-create .vs-tabs [data-t="layers"]'); await p.click('#sk-panel [data-a="add3d"]'); await p.waitForTimeout(2500);
    const st = await S(p, () => { const s = window.VSSketch._state(), d = s.doc, L = d.layers.find((x) => x.three);
      if (!L) return null; const x = L.canvas.getContext("2d").getImageData(0, 0, L.canvas.width, L.canvas.height).data; let n = 0; for (let i = 3; i < x.length; i += 400) if (x[i] > 10) n++;
      return { id: L.id, active: d.active === L.id, painted: n, m: !!(window.VS3L._m[L.id] || {}).ready, err: (window.VS3L._m[L.id] || {}).err || "" }; });
    check(file + ": a 3D layer is added and picked", st && st.active, JSON.stringify(st));
    check(file + ": the model is drawn into the layer", st && st.m && st.painted > 20, JSON.stringify(st) + " " + p.errors.join(" | "));
    check(file + ": the board hears how far loading is, then that it's done", await S(p, () => window.__l3.length > 1 && window.__l3[window.__l3.length - 1] === null), JSON.stringify(await S(p, () => window.__l3)));
    check(file + ": the 3D controls show (hint, height, lens bar, Add)", await S(p, () => { const u = document.querySelector("#c-view .v3"); return !!u && !u.hidden && !!u.querySelector(".v3-hint") && !!u.querySelector('[data-v3="h"]') && !!u.querySelector('[data-v3="lens"]') && !!u.querySelector(".v3-add"); }), "");
    if (file === "car.obj") await p.screenshot({ path: process.env.SHOT3 || "/tmp/v3_1.png" });
    // middle-drag turns it
    const yaw0 = await S(p, () => { const L = window.VSSketch._state().doc.layers.find((x) => x.three); return window.VS3L._m[L.id].st.yaw; });
    const box = await p.evaluate(() => { const r = document.querySelector("#c-view .s-fit").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await p.mouse.move(box[0], box[1]); await p.mouse.down({ button: "middle" }); await p.mouse.move(box[0] + 200, box[1] + 30, { steps: 5 }); await p.mouse.up({ button: "middle" }); await p.waitForTimeout(200);
    const yaw1 = await S(p, () => { const L = window.VSSketch._state().doc.layers.find((x) => x.three); return window.VS3L._m[L.id].st.yaw; });
    check(file + ": middle-drag turns the model", Math.abs(yaw1 - yaw0) > 30, yaw0 + " -> " + yaw1);
    const z0 = await S(p, () => window.VS.Zoom ? 0 : 0);
    // trackpad: two-finger swipe turns it, pinch (Ctrl + wheel) zooms it, the canvas stays
    const yawT = await S(p, () => { const L = window.VSSketch._state().doc.layers.find((x) => x.three); return window.VS3L._m[L.id].st; });
    await p.mouse.move(box[0], box[1]); await p.mouse.wheel(40, 0); await p.waitForTimeout(80);
    await p.keyboard.down("Control"); await p.mouse.wheel(0, -30); await p.keyboard.up("Control"); await p.waitForTimeout(80);
    const yawT2 = await S(p, () => { const L = window.VSSketch._state().doc.layers.find((x) => x.three); return window.VS3L._m[L.id].st; });
    check(file + ": trackpad swipe turns the model, pinch zooms it", yawT2.yaw !== yawT.yaw && yawT2.zoom < yawT.zoom, JSON.stringify([yawT, yawT2]));
    // height slider
    await S(p, () => { const h = document.querySelector('#c-view [data-v3="h"]'); h.value = 50; h.dispatchEvent(new Event("input", { bubbles: true })); });
    check(file + ": the Height slider moves the camera up", await S(p, () => { const L = window.VSSketch._state().doc.layers.find((x) => x.three); return window.VS3L._m[L.id].st.pitch === 50; }), "");
    await S(p, () => { const h = document.querySelector('#c-view [data-v3="lens"]'); h.value = 1; h.dispatchEvent(new Event("input", { bubbles: true })); });
    check(file + ": the Lens slider goes to 135 mm", await S(p, () => /135 mm/.test(document.querySelector('#c-view [data-v3="mm"]').textContent)), "");
    // look: wireframe
    await p.click('#c-view [data-v3="look"]'); await p.waitForTimeout(100);
    await p.click('.it[data-p="wire"]').catch(() => {}); await p.waitForTimeout(150);
    check(file + ": the look menu switches to Wireframe", await S(p, () => /Wireframe/.test(document.querySelector("#c-view .v3-look").textContent)), "");
    await p.click('#c-view [data-v3="reset"]'); await p.waitForTimeout(100);
    check(file + ": Reset view puts the camera back", await S(p, () => { const L = window.VSSketch._state().doc.layers.find((x) => x.three), s = window.VS3L._m[L.id].st; return s.yaw === 35 && s.pitch === 12 && s.lens === 50; }), "");
    // + Add: a new layer on top, picked; the 3D controls hide
    await p.click("#c-view .v3-add"); await p.waitForTimeout(500);
    const after = await S(p, () => { const d = window.VSSketch._state().doc, top = d.layers[d.layers.length - 1]; return { name: top.name, active: d.active === top.id, three: !!top.three, ui: document.querySelector("#c-view .v3").hidden }; });
    check(file + ": + Add puts the view on a new layer on top", /^View 1/.test(after.name) && after.active && !after.three && after.ui, JSON.stringify(after));
    // hide View 1, pick the 3D layer again: the controls come back
    await S(p, () => { const d = window.VSSketch._state().doc, top = d.layers[d.layers.length - 1]; document.querySelector('#sk-panel [data-l="' + top.id + '"] [data-a="eye"]').click(); });
    await S(p, () => { const L = window.VSSketch._state().doc.layers.find((x) => x.three); document.querySelector('#sk-panel [data-l="' + L.id + '"] .n').click(); });
    await p.waitForTimeout(150);
    check(file + ": hide the view, pick the 3D layer: it can be turned again", await S(p, () => !document.querySelector("#c-view .v3").hidden), "");
    // painting on the 3D layer is refused (it would be redrawn)
    await S(p, () => window.VSSketch.setTool("brush"));
    await p.mouse.move(box[0] - 100, box[1]); await p.mouse.down(); await p.mouse.move(box[0] - 50, box[1] + 10); await p.mouse.up(); await p.waitForTimeout(150);
    check(file + ": a brush stroke on the 3D layer is refused with a hint", await S(p, () => /3D layer/.test((document.querySelector(".s-toast") || {}).textContent || "")), "");
    // kept: the layers file carries the model and its camera
    await p.waitForTimeout(1500);
    check(file + ": the 3D layer is kept with its model and camera", await S(p, () => { const L = (window.__saved || { layers: [] }).layers.find((x) => x.three); return !!L && /C:\/m\//.test(L.three.model) && !!L.three.cam; }), JSON.stringify(await S(p, () => (window.__saved || {}).layers)));
    if (file === "car.obj") await p.screenshot({ path: process.env.SHOT3B || "/tmp/v3_2.png" });
    check(file + ": no page errors", p.errors.length === 0, p.errors.join(" | "));
    await p.close();
  }
  // A 3D file dropped in Focus view: a new 3D layer there. A .blend without Blender: a clear message.
  {
    const p = await focus(browser, "cube.glb");
    await p.evaluate(() => window.vistiq.event("studio-model", { path: "C:/m/cube.glb", name: "cube.glb" })); await p.waitForTimeout(2000);
    check("a 3D file dropped in Focus view becomes a 3D layer", await S(p, () => { const L = window.VSSketch._state().doc.layers.find((x) => x.three); return !!L && !!(window.VS3L._m[L.id] || {}).ready; }), p.errors.join(" | "));
    await p.evaluate(() => window.vistiq.event("studio-model", { error: "Opening .blend files needs Blender on this computer.", name: "x.blend" })); await p.waitForTimeout(100);
    check("a .blend without Blender says what to do", await S(p, () => /needs Blender/.test((document.querySelector(".s-toast") || {}).textContent || "")), "");
    await p.evaluate(() => { window.__picked = 0; window.pywebview.api.studio_model_pick = () => { window.__picked++; return Promise.resolve(null); }; });
    await p.evaluate(() => { const b = [...document.querySelectorAll("#vs-top [data-menu]")].find((x) => /File/.test(x.textContent)); if (b) b.click(); }); await p.waitForTimeout(100);
    await p.evaluate(() => { const it = [...document.querySelectorAll("#vs-dd [data-a], #vs-dd button")].find((x) => /Import 3D model/.test(x.textContent)); if (it) it.click(); }); await p.waitForTimeout(100);
    check("File > Import 3D model… in Focus view picks a model for a 3D layer", await S(p, () => window.__picked === 1), "");
    check("no page errors (drop in Focus / File menu)", p.errors.length === 0, p.errors.join(" | "));
    await p.close();
  }
  // A 3D file dropped on the board comes back as a picture whose layers file has the 3D layer: it opens by itself.
  {
    const p = await focus(browser, "car.obj");
    await p.evaluate(() => {
      window.pywebview.api.studio_doc_get = (path) => Promise.resolve(/car · 3D/.test(path) ? { w: 1600, h: 900, active: "L3d1",
        layers: [{ id: "base", kind: "base", name: "Background", visible: true, opacity: 1, blend: "normal" },
                 { id: "L3d1", kind: "paint", name: "3D · car.obj", visible: true, opacity: 1, blend: "normal", three: { model: "C:/m/car.obj", name: "car.obj", cam: { yaw: 120, pitch: 20, lens: 35, zoom: 1, px: 0, py: 0, pz: 0, look: "clay" } } }] } : null);
    });
    const bg = await p.evaluate(() => document.querySelector("#c-view .sk-base").getAttribute("src"));
    await p.evaluate((bg) => window.vistiq.event("studio-dropped", { target: "create", images: [{ path: "C:/s/car · 3D.png", name: "car · 3D.png", w: 1600, h: 900, preview: bg }] }), bg);
    await p.waitForTimeout(3000);
    const st = await S(p, () => { const d = window.VSSketch._state().doc, L = d.layers.find((x) => x.three), m = L && window.VS3L._m[L.id];
      return L ? { active: d.active === L.id, ready: !!(m && m.ready), yaw: m && m.st.yaw, lens: m && m.st.lens, ui: !document.querySelector("#c-view .v3").hidden } : null; });
    check("a saved 3D picture reopens with its model, camera and controls", st && st.active && st.ready && st.yaw === 120 && st.lens === 35 && st.ui, JSON.stringify(st) + " " + p.errors.join(" | "));
    // turning the model doesn't move the canvas
    const z0 = await p.evaluate(() => document.querySelector("#c-view .s-fit").getBoundingClientRect().left);
    const box = await p.evaluate(() => { const r = document.querySelector("#c-view .s-fit").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await p.mouse.move(box[0], box[1]); await p.mouse.down({ button: "middle" }); await p.mouse.move(box[0] + 150, box[1] + 60, { steps: 6 }); await p.mouse.up({ button: "middle" });
    await p.keyboard.down("Alt"); await p.mouse.move(box[0], box[1]); await p.mouse.down(); await p.mouse.move(box[0] - 120, box[1], { steps: 5 }); await p.mouse.up(); await p.keyboard.up("Alt");
    await p.mouse.wheel(0, 300); await p.waitForTimeout(200);
    const z1 = await p.evaluate(() => document.querySelector("#c-view .s-fit").getBoundingClientRect().left);
    check("rotating / zooming the model leaves the canvas where it is", Math.abs(z1 - z0) < 1, z0 + " -> " + z1);
    check("Alt + drag also turns it (Mac trackpad)", await S(p, () => { const L = window.VSSketch._state().doc.layers.find((x) => x.three); return Math.abs(window.VS3L._m[L.id].st.yaw - 120) > 5; }), "");
    // another picture without 3D: the controls go away
    await p.evaluate((bg) => window.vistiq.event("studio-dropped", { target: "create", images: [{ path: "C:/a/plain.png", name: "plain.png", w: 1600, h: 900, preview: bg }] }), bg);
    await p.waitForTimeout(600);
    check("a picture without 3D shows no 3D controls", await S(p, () => { const u = document.querySelector("#c-view .v3"); return !u || u.hidden; }), "");
    // the canvas pans with the middle button again there
    const zb = await p.evaluate(() => document.querySelector("#c-view .s-fit").getBoundingClientRect().left);
    await p.mouse.move(box[0], box[1]); await p.mouse.down({ button: "middle" }); await p.mouse.move(box[0] + 80, box[1], { steps: 4 }); await p.mouse.up({ button: "middle" }); await p.waitForTimeout(100);
    const z2 = await p.evaluate(() => document.querySelector("#c-view .s-fit").getBoundingClientRect().left);
    check("without 3D, middle-drag pans the canvas as before", Math.abs(z2 - zb - 80) < 3, zb + " -> " + z2);
    check("no page errors (reopen / switch)", p.errors.length === 0, p.errors.join(" | "));
    await p.close();
  }
  await browser.close();
  console.log(failed ? failed + " 3D test(s) failed" : "all 3D tests passed");
  process.exit(failed ? 1 : 0);
})();
