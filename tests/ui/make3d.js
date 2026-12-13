// Dec 2026 (13th): Make 3D on the board and in Focus view. Run: node tests/ui/make3d.js
const path = require("path"), fs = require("fs");
const { chromium } = require("playwright");
const { mock } = require("./mock");
let failed = 0;
function check(n, ok, d) { console.log((ok ? "ok    " : "FAIL  ") + n + (ok ? "" : "  -> " + d)); if (!ok) failed++; }
const IMG = fs.existsSync("/tmp/seat.png") ? "data:image/png;base64," + fs.readFileSync("/tmp/seat.png").toString("base64") : null;
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript(mock(true));
  await p.goto("file:///" + path.resolve(__dirname, "../../app/ui/index.html")); await p.waitForTimeout(400);
  await p.evaluate((IMG) => {
    const a = window.pywebview.api; if (IMG) window.__img = IMG;
    a.studio_board_get = () => Promise.resolve({ view: { x: 40, y: 60, z: 0.9 }, tiles: [{ id: "s1", kind: "image", path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, x: 0, y: 0 }],
      nodes: [{ id: "m1", kind: "make3d", x: 380, y: 0, ins: ["s1"], from: "s1" }] });
    a.studio_board_save = () => Promise.resolve(true);
    a.studio_thumb = () => Promise.resolve(window.__img); a.studio_thumbs = (ps) => Promise.resolve(Object.fromEntries((ps || []).map((x) => [x, window.__img])));
    a.studio_pick = () => Promise.resolve({ path: "C:/a/side.png", name: "side.png", w: 800, h: 600, preview: window.__img });
    a.studio_paste = () => Promise.resolve({ path: "C:/a/back.png", name: "back.png", w: 800, h: 600, preview: window.__img });
    window.__jobs = []; a.studio_make3d = (j) => { window.__jobs.push(j); return Promise.resolve({ id: j.id }); };
    const S = window.VS.S; S.status = S.status || {}; S.status.online = Object.assign({ on: true, has_mu: true, engines: { standard: { label: "Standard", credits: { "1K": 1, "2K": 1.5 }, usd: { "1K": 0.03, "2K": 0.05 } }, pro: { label: "Pro", credits: { "1K": 4, "2K": 4 }, usd: { "1K": 0.13, "2K": 0.13 } } } }, S.status.online || {}, { has_mu: true, on: true });
  }, IMG);
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(200);
  await p.evaluate(() => window.VSBoard.load("A", "3D", true)); await p.waitForTimeout(500);
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(500);
  const N = '.b-node[data-nid="m1"]';
  check("Make 3D window: the connected picture is Front, Standard with 1 view, Presentation Mode picked", await p.evaluate((N) => { const el = document.querySelector(N);
    return /Make 3D/.test(el.querySelector(".bn-h").textContent) && el.querySelector('[data-m3v="front"]').classList.contains("f") && /Standard/.test(el.querySelector(".m3-badge").textContent) && /1 view/.test(el.querySelector(".m3-badge").textContent) &&
      el.querySelector('.m3-g.on[data-m3g="present"]') && /Presentation Mode/.test(el.textContent) && /Standard · Tripo 3D/.test(el.textContent); }, N), "");
  await p.screenshot({ path: "m3_board1.png", clip: await p.evaluate((N) => { const r = document.querySelector(N).getBoundingClientRect(); return { x: r.left - 400, y: r.top - 10, width: r.width + 420, height: r.height + 20 }; }, N) });
  check("Standard greys out Right, Back and Left (it uses only Front)", await p.evaluate((N) => document.querySelectorAll(N + " .m3-off").length === 3, N), "");
  await p.click(N + ' [data-m3pro]'); await p.waitForTimeout(100);
  check("clicking a grey view switches to Pro", await p.evaluate((N) => /Pro/.test(document.querySelector(N + " .m3-badge").textContent) && !document.querySelector(N + " .m3-off"), N), "");
  await p.click(N + ' [data-m3v="right"]'); await p.waitForTimeout(100);
  check("clicking an empty view offers the board, the computer and paste", await p.evaluate((N) => { const m = document.querySelector(N + " .m3-menu"); return !!m && /Pick a tile on the board/.test(m.textContent) && /From computer/.test(m.textContent) && /Paste/.test(m.textContent); }, N), "");
  await p.click(N + ' [data-m3s="file"]'); await p.waitForTimeout(200);
  await p.click(N + ' [data-m3v="back"]'); await p.waitForTimeout(100); await p.click(N + ' [data-m3s="paste"]'); await p.waitForTimeout(200);
  check("from computer and paste fill Right and Back; with 3 views it uses Pro", await p.evaluate((N) => { const el = document.querySelector(N);
    return el.querySelector('[data-m3v="right"]').classList.contains("f") && el.querySelector('[data-m3v="back"]').classList.contains("f") && /Pro/.test(el.querySelector(".m3-badge").textContent) && /3 views/.test(el.textContent) && /Pro · Meshy 6/.test(el.textContent); }, N), "");
  await p.click(N + ' [data-m3x="back"]'); await p.waitForTimeout(100);
  check("the × removes a picture", await p.evaluate((N) => !document.querySelector(N + ' [data-m3v="back"]').classList.contains("f") && !document.querySelector(N + " .m3-menu"), N), "");
  await p.click(N + ' [data-m3v="back"]'); await p.waitForTimeout(100); await p.click(N + ' [data-m3s="paste"]'); await p.waitForTimeout(200);
  await p.click(N + " [data-m3e]"); await p.waitForTimeout(100);
  check("the ▾ beside the engine lists Standard and Pro with credits", await p.evaluate((N) => { const m = document.querySelector(N + " .m3-emenu"); return !!m && /Standard/.test(m.textContent) && /Pro/.test(m.textContent) && /cr/.test(m.textContent); }, N), "");
  await p.screenshot({ path: "m3_board2.png", clip: await p.evaluate((N) => { const r = document.querySelector(N).getBoundingClientRect(); return { x: r.left - 10, y: r.top - 10, width: r.width + 20, height: r.height + 60 }; }, N) });
  await p.click(N + ' [data-m3eng="pro"]'); await p.waitForTimeout(80);
  await p.click(N + ' [data-m3g="edit"]'); await p.waitForTimeout(80); await p.click(N + " [data-m3f]"); await p.waitForTimeout(80); await p.click(N + ' [data-m3k="texture:4k"]'); await p.waitForTimeout(80);
  check("Edit sets quads; Fine-tune changes the texture; the cost line follows", await p.evaluate((N) => /Edit: 50k faces, quads, 4K texture/.test(document.querySelector(N).textContent), N), await p.evaluate((N) => document.querySelector(N + " .bn-est").textContent, N));
  await p.screenshot({ path: "m3_board3.png", clip: await p.evaluate((N) => { const r = document.querySelector(N).getBoundingClientRect(); return { x: r.left - 10, y: r.top - 10, width: r.width + 20, height: r.height + 20 }; }, N) });
  // pick a tile on the board for Left
  await p.click(N + ' [data-m3v="left"]'); await p.waitForTimeout(80); await p.click(N + ' [data-m3s="board"]'); await p.waitForTimeout(80);
  const t1 = await p.evaluate(() => { const r = document.querySelector('.b-tile[data-id="s1"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await p.mouse.click(t1[0], t1[1]); await p.waitForTimeout(150);
  check("Pick a tile on the board: the next picture clicked fills Left", await p.evaluate((N) => document.querySelector(N + ' [data-m3v="left"]').classList.contains("f"), N), "");
  await p.click(N + " [data-nr]"); await p.waitForTimeout(200);
  const j = await p.evaluate(() => window.__jobs[0]);
  check("Make 3D model sends the 4 views, Edit, the texture and Pro", !!j && j.views.front === "C:/a/seat.png" && j.views.right === "C:/a/side.png" && j.views.back === "C:/a/back.png" && j.views.left === "C:/a/seat.png" && j.goal === "edit" && j.fine.texture === "4k" && j.engine === "pro", JSON.stringify(j));
  await p.evaluate((id) => window.vistiq.event("make3d", { id: id, state: "running", stage: "Making the 3D model · Meshy 6", frac: 0.4 }), j.id); await p.waitForTimeout(150);
  check("a placeholder with a turning 3D mark waits where the model will land", await p.evaluate(() => { const g = document.querySelector('.b-ghost.b-m3g[data-gn="m1"]'); return !!g && !!g.querySelector(".m3-spin") && /Making 3D · Pro/.test(g.textContent) && /40%/.test(g.textContent); }),
    await p.evaluate(() => (document.querySelector('.b-ghost[data-gn="m1"]') || {}).outerHTML || "none"));
  await p.screenshot({ path: "m3_ghost.png", clip: await p.evaluate(() => { const r = document.querySelector('.b-ghost[data-gn="m1"]').getBoundingClientRect(); return { x: r.left - 10, y: r.top - 10, width: r.width + 20, height: r.height + 20 }; }) });
  check("progress shows in the window", await p.evaluate((N) => /Making the 3D model/.test(document.querySelector(N).textContent), N), "");
  await p.evaluate((id) => window.vistiq.event("make3d", { id: id, state: "done", frac: 1, model: "C:/m/seat · 3D.glb", image: { path: "C:/m/seat · 3D.png", name: "seat · 3D.png", w: 1920, h: 1080, preview: window.__img } }), j.id);
  await p.waitForTimeout(300);
  check("the model lands as a new tile at the end of the line", await p.evaluate(() => window.VSBoard._state().tiles.some((t) => t.path === "C:/m/seat · 3D.png" && t.via === "m1" && t.model === "C:/m/seat · 3D.glb")), "");
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(200);
  const rt = await p.evaluate(() => { const t = window.VSBoard._state().tiles.find((k) => k.model); const r = document.querySelector('.b-tile[data-id="' + t.id + '"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await p.mouse.click(rt[0], rt[1], { button: "right" }); await p.waitForTimeout(150);
  await p.hover("#b-menu .b-msubh"); await p.waitForTimeout(150);
  check("right-click the model: Export 3D model › shows GLB, FBX, OBJ, IGES on hover, with the week notice", await p.evaluate(() => { const f = document.querySelector("#b-menu .b-mfly"); const t = f.textContent; return getComputedStyle(f).display === "block" && /GLB/.test(t) && /FBX/.test(t) && /OBJ/.test(t) && /IGES \(mesh\)/.test(t) && /a week/.test(t) && !/Download|Refine|Upscale|Save a copy|Show in folder/.test(document.getElementById("b-menu").textContent); }), "");
  await p.screenshot({ path: "m3_menu.png", clip: await p.evaluate(() => { const r = document.getElementById("b-menu").getBoundingClientRect(); return { x: Math.max(0, r.left - 250), y: r.top - 10, width: r.width + 520, height: r.height + 20 }; }) });
  await p.keyboard.press("Escape");
  check("the model tile carries a 3D mark, like the ▶ on videos", await p.evaluate(() => { const t = window.VSBoard._state().tiles.find((k) => k.model); return !!document.querySelector('.b-tile[data-id="' + t.id + '"] .b-3d'); }), "");
  await p.screenshot({ path: "m3_tile.png", clip: await p.evaluate(() => { const t = window.VSBoard._state().tiles.find((k) => k.model); const r = document.querySelector('.b-tile[data-id="' + t.id + '"]').getBoundingClientRect(); return { x: r.left - 10, y: r.top - 10, width: r.width + 20, height: r.height + 60 }; }) });
  await p.screenshot({ path: "m3_board4.png", clip: await p.evaluate(() => { const r = document.querySelector('.b-node[data-nid="m1"]').getBoundingClientRect(); return { x: r.left - 400, y: r.top - 10, width: r.width + 900, height: r.height + 20 }; }) });
  // Focus view
  await p.evaluate(() => { window.VS.go("create"); const S = window.VS.S.create; S.source = "image"; window.VS.setImage(S, "src", { path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, preview: window.__img }); S.results = []; S.sel = -1; window.VS.render(); });
  await p.waitForTimeout(400);
  await p.click("#vs-caret"); await p.waitForTimeout(150);
  check("Focus ▾ lists New View and Make 3D", await p.evaluate(() => /New View/.test(document.getElementById("vs-modes").textContent) && /Make 3D/.test(document.getElementById("vs-modes").textContent)), "");
  await p.click('#vs-modes [data-m="make3d"]'); await p.waitForTimeout(250);
  check("Focus shows the same Make 3D panel, this picture as Front, and the cost line", await p.evaluate(() => { const m = document.querySelector("#vs-mode .vs-m3"); return !!m && m.querySelector('[data-m3v="front"].f') && /Make 3D model/.test(document.getElementById("vs-mrun").textContent) && /Tripo 3D|Meshy 6/.test(document.getElementById("c-meta").textContent); }),
    await p.evaluate(() => document.getElementById("c-meta").textContent));
  await p.screenshot({ path: "m3_focus.png" });
  await p.click("#vs-mrun"); await p.waitForTimeout(200);
  const j2 = await p.evaluate(() => window.__jobs[1]);
  await p.evaluate((id) => window.vistiq.event("make3d", { id: id, state: "done", frac: 1, model: "C:/m/s2.glb", image: { path: "C:/m/s2 · 3D.png", name: "s2 · 3D.png", w: 1920, h: 1080, preview: window.__img } }), j2 && j2.id); await p.waitForTimeout(250);
  check("on the new model Focus offers Export as GLB, FBX, OBJ, IGES (mesh)", await p.evaluate(() => /IGES \(mesh\)/.test((document.querySelector("#vs-mode .m3-exp") || {}).textContent || "")), "");
  check("Make 3D in Focus: no Photoshop button", await p.evaluate(() => { const b = document.getElementById("c-tops"); return !b || !b.offsetParent; }), "");
  await p.click('#p-create .s-rail-foot [data-ra="export"]'); await p.waitForTimeout(150);
  check("Export there offers GLB, FBX, OBJ and IGES for the model", await p.evaluate(() => { const m = document.getElementById("vs-m3exp"); return !!m && m.querySelectorAll("[data-m3fmt]").length === 4 && /IGES/.test(m.textContent) && !/Upscale/.test(m.textContent); }), "");
  await p.screenshot({ path: "m3_export.png", clip: await p.evaluate(() => { const r = document.getElementById("vs-m3exp").getBoundingClientRect(); const f = document.querySelector("#p-create .s-rail").getBoundingClientRect(); return { x: f.left, y: r.top - 20, width: f.width, height: window.innerHeight - r.top + 20 }; }) });
  check("in Focus the model lands in the strip", !!j2 && await p.evaluate(() => window.VS.S.create.results.some((r) => r.path === "C:/m/s2 · 3D.png")), JSON.stringify(j2));
  check("no page errors", errs.length === 0, errs.join(" | "));
  await b.close();
  console.log(failed ? failed + " make-3D test(s) failed" : "all make-3D tests passed");
  process.exit(failed ? 1 : 0);
})();
