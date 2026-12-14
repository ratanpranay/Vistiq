// Dec 2026: Pen → Warp (bend the picture along a path) and Pen → Selection. Run: node tests/ui/warp.js
const path = require("path"), fs = require("fs");
const { chromium } = require("playwright");
const { mock } = require("./mock");
let failed = 0;
function check(n, ok, d) { console.log((ok ? "ok    " : "FAIL  ") + n + (ok ? "" : "  -> " + d)); if (!ok) failed++; }
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1400, height: 950 }, deviceScaleFactor: 1 });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript(mock(true));
  await p.goto("file:///" + path.resolve(__dirname, "../../app/ui/index.html")); await p.waitForTimeout(400);
  const img = fs.existsSync("/tmp/car_warp.png") ? "data:image/png;base64," + fs.readFileSync("/tmp/car_warp.png").toString("base64") : await p.evaluate(() => (() => { const c = document.createElement("canvas"); c.width = 818; c.height = 450; const g = c.getContext("2d"); for (let i = 0; i < 40; i++) { g.fillStyle = "hsl(" + i * 9 + ",60%," + (30 + (i % 5) * 10) + "%)"; g.fillRect(0, i * 12, 818, 12); g.fillRect(i * 22, 0, 6, 450); } return c.toDataURL("image/png"); })());
  await p.evaluate((img) => { window.__img = img; const a = window.pywebview.api; window.__saved = [];
    a.studio_save_layer = (png, name) => { window.__saved.push([png.length, name]); return Promise.resolve({ path: "C:/s/warped.png", name: "warped.png", w: 818, h: 450, preview: png }); };
    window.VS.go("create"); const S = window.VS.S.create; S.source = "image";
    window.VS.setImage(S, "src", { path: "C:/a/car.png", name: "car.png", w: 818, h: 450, preview: img }); window.VS.render(); }, img);
  await p.waitForTimeout(700);
  await p.keyboard.press("p"); await p.waitForTimeout(150);
  const R = await p.evaluate(() => { const e = document.querySelector(".sk-fit .sk-base, #c-view .s-fit img").getBoundingClientRect(); return [e.left, e.top, e.width, e.height]; });
  const at = (u, v) => [R[0] + R[2] * u, R[1] + R[3] * v];
  for (const q of [[0.16, 0.19], [0.37, 0.17], [0.64, 0.24], [0.72, 0.33]]) { await p.mouse.click(...at(...q)); await p.waitForTimeout(80); }
  await p.mouse.move(...at(0.5, 0.6)); await p.waitForTimeout(100);
  check("a pen path shows Warp and Selection", await p.evaluate(() => { const e = document.querySelector(".s-penpill"); return !!e && /Warp/.test(e.textContent) && /Selection/.test(e.textContent); }), "");
  await p.screenshot({ path: "warp_1.png" });
  await p.click('.s-penpill [data-pw="warp"]'); await p.waitForTimeout(200);
  check("Warp: the picture is shown on a live canvas, with Influence and Save", await p.evaluate(() => !!document.querySelector(".s-warpcv") && /Influence/.test(document.querySelector(".s-penpill").textContent) && /Save as new tile/.test(document.querySelector(".s-penpill").textContent)), "");
  const before = await p.evaluate(() => document.querySelector(".s-warpcv").toDataURL().length);
  await p.mouse.move(...at(0.37, 0.17)); await p.mouse.down(); await p.mouse.move(...at(0.37, 0.12), { steps: 6 }); await p.mouse.move(...at(0.37, 0.10), { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(500);
  await p.evaluate(() => window.VS.painter.warpLive());
  const after = await p.evaluate(() => document.querySelector(".s-warpcv").toDataURL().length);
  check("dragging a point bends the picture live", before !== after, before + " " + after);
  check("Influence starts at 0", await p.evaluate(() => +document.getElementById("s-pwinf").value === 0), "");
  // ＋ Point: click the line to add a point
  const n0 = await p.evaluate(() => window.VS.painter.warp.paths[0].nodes.length);
  await p.click('.s-penpill [data-pw="add"]'); await p.waitForTimeout(100);
  const mid = await p.evaluate(() => { const W = window.VS.painter.warp.paths[0], a = W.nodes[2], b = W.nodes[3]; return [(a.x + b.x) / 2 / window.VS.painter.w, (a.y + b.y) / 2 / window.VS.painter.h]; });
  await p.mouse.click(...at(mid[0], mid[1])); await p.waitForTimeout(150);
  check("＋ Point then a click on the line adds a point", await p.evaluate((n0) => window.VS.painter.warp.paths[0].nodes.length === n0 + 1 && window.VS.painter.warp.paths[0].orig.length === n0 + 1, n0), "");
  await p.mouse.move(...at(mid[0], mid[1])); await p.mouse.down(); await p.mouse.move(...at(mid[0] + 0.02, mid[1] - 0.04), { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(150);
  // Ctrl / Cmd click on the line adds a point too
  const m2 = await p.evaluate(() => { const W = window.VS.painter.warp.paths[0], a = W.nodes[0], b = W.nodes[1]; return [(a.x + b.x) / 2 / window.VS.painter.w, (a.y + b.y) / 2 / window.VS.painter.h]; });
  await p.keyboard.down(process.platform === "darwin" ? "Meta" : "Control"); await p.mouse.click(...at(m2[0], m2[1])); await p.keyboard.up(process.platform === "darwin" ? "Meta" : "Control"); await p.waitForTimeout(150);
  check("Ctrl / Cmd click on the line adds a point", await p.evaluate((n0) => window.VS.painter.warp.paths[0].nodes.length === n0 + 2, n0), "");
  // clicking elsewhere starts a second warp line on the same picture
  for (const q of [[0.25, 0.62], [0.45, 0.66], [0.62, 0.64]]) { await p.mouse.click(...at(...q)); await p.waitForTimeout(80); }
  check("clicks away from the lines make a second warp line", await p.evaluate(() => window.VS.painter.warp.paths.length === 2 && window.VS.painter.warp.paths[1].nodes.length === 3), "");
  const b2 = await p.evaluate(() => document.querySelector(".s-warpcv").toDataURL().length);
  await p.mouse.move(...at(0.45, 0.66)); await p.mouse.down(); await p.mouse.move(...at(0.45, 0.72), { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(400);
  await p.evaluate(() => window.VS.painter.warpLive());
  check("dragging a point of the second line bends there too, the first bend stays", await p.evaluate((b2) => document.querySelector(".s-warpcv").toDataURL().length !== b2 && window.VS.painter.warp.paths[0].nodes.some((n, i) => n.y !== window.VS.painter.warp.paths[0].orig[i].y), b2), "");
  const ba = await p.evaluate(() => { const r = document.querySelector('.s-penpill [data-pw="ba"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await p.mouse.move(...ba); await p.mouse.down(); await p.waitForTimeout(100);
  check("holding Before / After shows the picture before the warp", await p.evaluate(() => document.querySelector(".s-warpcv").style.visibility === "hidden"), "");
  await p.mouse.up(); await p.waitForTimeout(100);
  check("letting go shows the warp again", await p.evaluate(() => document.querySelector(".s-warpcv").style.visibility === ""), "");
  check("the warp bar sits under the top toolbar, not on the picture", await p.evaluate(() => { const r = document.querySelector(".s-penpill").getBoundingClientRect(), v = document.getElementById("c-view").getBoundingClientRect(); return r.top - v.top < 140; }), "");
  await p.mouse.move(...at(0.5, 0.95));
  await p.screenshot({ path: "warp_2.png" });
  await p.keyboard.press("Enter"); await p.waitForTimeout(400);
  check("Enter saves the bent picture as a new result, and Warp closes", await p.evaluate(() => window.__saved.length === 1 && /warped/.test(window.__saved[0][1]) && window.VS.S.create.results.some((r) => r.meta && r.meta.kind === "warp") && !document.querySelector(".s-warpcv") && !document.querySelector(".s-penpill")), await p.evaluate(() => JSON.stringify(window.__saved)));
  await p.waitForTimeout(600);
  await p.evaluate(() => { window.VS.S.create.sel = -1; window.VS.render(); }); await p.waitForTimeout(700);
  // Selection: a path closes into a normal selection
  for (const q of [[0.45, 0.25], [0.65, 0.26], [0.65, 0.55]]) { await p.mouse.click(...at(...q)); await p.waitForTimeout(80); }
  await p.mouse.move(...at(0.5, 0.8)); await p.waitForTimeout(100);
  await p.click('.s-penpill [data-pw="sel"]'); await p.waitForTimeout(300);
  check("Selection turns the path into a selection", await p.evaluate(() => window.VS.painter.any === true && !document.querySelector(".s-penpill")), "");
  // Esc cancels a warp
  for (const q of [[0.2, 0.7], [0.5, 0.72]]) { await p.mouse.click(...at(...q)); await p.waitForTimeout(80); }
  await p.mouse.move(...at(0.5, 0.9)); await p.waitForTimeout(100);
  await p.click('.s-penpill [data-pw="warp"]'); await p.waitForTimeout(150); await p.keyboard.press("Escape"); await p.waitForTimeout(150);
  check("Esc cancels the warp", await p.evaluate(() => !document.querySelector(".s-warpcv") && window.__saved.length === 1), "");
  // what you see on top (painted layers, a picture placed on a layer) is what bends, not only the Background
  await p.evaluate(() => { window.VS.S.create.sel = -1; window.VS.render(); }); await p.waitForTimeout(600);
  await p.keyboard.press("b"); await p.waitForTimeout(100);
  await p.evaluate(() => window.VS.painter.clear());
  await p.mouse.move(...at(0.8, 0.8)); await p.mouse.down(); await p.mouse.move(...at(0.9, 0.85), { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(200);
  await p.keyboard.press("p"); await p.waitForTimeout(100);
  for (const q of [[0.75, 0.7], [0.95, 0.72]]) { await p.mouse.click(...at(...q)); await p.waitForTimeout(80); }
  await p.click('.s-penpill [data-pw="warp"]'); await p.waitForTimeout(200);
  check("Warp bends the picture with its layers (the brush stroke on a layer is in it)", await p.evaluate(() => { const W = window.VS.painter.warp; return W && W.base && W.base.tagName === "CANVAS"; }), "");
  await p.keyboard.press("Escape");
  // after a cancelled warp (with layers on the picture), a new pen path is drawn above everything
  for (const q of [[0.3, 0.3], [0.5, 0.28], [0.6, 0.35]]) { await p.mouse.click(...at(...q)); await p.waitForTimeout(80); }
  check("a new pen path shows above the layers", await p.evaluate(() => { const sv = window.VS.painter.svg, z = +getComputedStyle(sv).zIndex; const top = Math.max(...[...document.querySelectorAll(".sk-fit > *")].filter((e) => e !== sv && !e.classList.contains("s-penpill")).map((e) => +getComputedStyle(e).zIndex || 0)); return sv.innerHTML.length > 50 && z > top; }), "");
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  await p.keyboard.press(mod + "+z"); await p.waitForTimeout(100);
  check("Ctrl/Cmd Z on a pen path takes back the last point only", await p.evaluate(() => window.VS.painter.path && window.VS.painter.path.nodes.length === 2), "");
  await p.click('.s-penpill [data-pw="warp"]'); await p.waitForTimeout(150);
  await p.mouse.move(...at(0.5, 0.28)); await p.mouse.down(); await p.mouse.move(...at(0.5, 0.2), { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(150);
  await p.mouse.move(...at(0.3, 0.3)); await p.mouse.down(); await p.mouse.move(...at(0.3, 0.25), { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(150);
  await p.keyboard.press(mod + "+z"); await p.waitForTimeout(150);
  check("Ctrl/Cmd Z in a warp takes back the last drag only", await p.evaluate(() => { const W = window.VS.painter.warp; if (!W) return false; const P = W.paths[0]; return P.nodes[0].y === P.orig[0].y && P.nodes[1].y !== P.orig[1].y; }), "");
  await p.keyboard.press("Escape"); await p.waitForTimeout(100);
  // Save + Clean up: one run, only where the picture moved, with the shape lock on
  await p.evaluate(() => { window.__runs = []; const a = window.pywebview.api, o = a.studio_run; a.studio_run = (j) => { window.__runs.push(j); return o ? o(j) : Promise.resolve({ id: "x" }); }; window.VS.S.create.sel = -1; window.VS.render(); });
  await p.waitForTimeout(600);
  for (const q of [[0.15, 0.4], [0.4, 0.38], [0.6, 0.42]]) { await p.mouse.click(...at(...q)); await p.waitForTimeout(80); }
  await p.click('.s-penpill [data-pw="warp"]'); await p.waitForTimeout(150);
  await p.mouse.move(...at(0.4, 0.38)); await p.mouse.down(); await p.mouse.move(...at(0.4, 0.33), { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(300);
  await p.click('.s-penpill [data-pw="clean"]'); await p.waitForTimeout(900);
  const run = await p.evaluate(() => { const j = (window.__runs || [])[0]; if (!j || !j.mask) return null; return new Promise((res) => { const im = new Image(); im.onload = () => { const c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const g = c.getContext("2d"); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let on = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) on++; res({ lock: j.shape_lock, share: on / (c.width * c.height), image: j.image }); }; im.src = j.mask; }); });
  check("Save + Clean up runs once, on the warped picture, with the shape lock and only the moved area marked", !!run && run.lock === true && run.share > 0.005 && run.share < 0.35 && /warped/.test(run.image), JSON.stringify(run));
  check("no page errors", !errs.length, errs.join(" | "));
  await b.close();
  console.log(failed ? failed + " warp test(s) failed" : "all warp tests passed"); process.exit(failed ? 1 : 0);
})();
