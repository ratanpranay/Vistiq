// Dec 2026 (12th): pictures of every tool on the board and in Focus view, side by side. Run: node tests/ui/shots_tools.js OUTDIR
const path = require("path"), fs = require("fs");
const { chromium } = require("playwright");
const { mock } = require("./mock");
const OUT = process.argv[2] || ".";
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 2 });
  const img = "data:image/png;base64," + fs.readFileSync("/tmp/seat.png").toString("base64"), img2 = "data:image/png;base64," + fs.readFileSync("/tmp/shoe.png").toString("base64");
  await p.addInitScript(mock(true));
  await p.goto("file:///" + path.resolve(__dirname, "../../app/ui/index.html")); await p.waitForTimeout(400);
  await p.evaluate(([img, img2]) => {
    window.__img = img;
    const a = window.pywebview.api;
    const kinds = [["refine", {}], ["relight", { light: "golden" }], ["variations", { vars: 4, fx: [1, 2, -1] }], ["variations", { vars: 4, vm: "colour" }], ["3d", {}], ["upscale", { scale: "2x" }]];
    const tiles = [{ id: "s1", kind: "image", path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, x: -900, y: 0 }, { id: "s2", kind: "image", path: "C:/a/shoe.png", name: "shoe.png", w: 1954, h: 1304, x: -900, y: 1000 }];
    const nodes = kinds.map((k, i) => Object.assign({ id: "n" + i, kind: k[0], x: i * 340, y: 0, ins: k[1].mix ? ["s1", "s2"] : ["s1"], vars: 1, text: k[0] === "refine" && !k[1].mix ? "tan leather seats" : "" }, k[1]));
    a.studio_board_get = () => Promise.resolve({ tiles, nodes });
    a.studio_board_save = () => Promise.resolve(true);
    a.studio_thumb = (pth) => Promise.resolve(/shoe/.test(pth) ? img2 : img);
    const S = window.VS.S; S.status = Object.assign(S.status || {}, { local_ready: true, online: { on: true, has_key: true, limit: 10, usage: { n: 0, usd: 0 },
      engines: { standard: { label: "Standard", usd: { "1K": 0.03, "2K": 0.05 }, credits: { "1K": 0.9, "2K": 1.8 } }, pro: { label: "Pro", usd: { "1K": 0.13, "2K": 0.13 }, credits: { "1K": 4.5, "2K": 4.5 } } } } });
  }, [img, img2]);
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(200);
  await p.evaluate(() => window.VSBoard.load("A", "Tools", true)); await p.waitForTimeout(600);
  await p.evaluate(() => { window.VSBoard.render(); }); await p.waitForTimeout(500);
  const names = ["refine", "relight", "variations_form", "variations_colour", "3d", "upscale"];
  for (let i = 0; i < names.length; i++) {
    await p.evaluate((i) => { const el = document.querySelector('.b-node[data-nid="n' + i + '"]'); const st = window.VSBoard._state(); window.VSBoard.focusNode ? window.VSBoard.focusNode("n" + i) : null; el.scrollIntoView(); }, i);
    // centre the node in view
    await p.evaluate((i) => { const v = window.VSBoard._state().view || {}; }, i);
    const box = await p.evaluate((i) => { const r = document.querySelector('.b-node[data-nid="n' + i + '"]').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }, i);
    if (box.x < 0 || box.x + box.width > 1600) { await p.evaluate((dx) => { const st = window.VSBoard._state(); if (window.VSBoard.pan) window.VSBoard.pan(dx, 0); }, 400 - box.x); }
    const bb = await p.evaluate((i) => { const r = document.querySelector('.b-node[data-nid="n' + i + '"]').getBoundingClientRect(); return { x: r.left - 6, y: r.top - 6, width: r.width + 12, height: r.height + 12 }; }, i);
    await p.screenshot({ path: OUT + "/board_" + names[i] + ".png", clip: bb });
  }
  // Focus view
  await p.evaluate(() => { window.VS.go("create"); const S = window.VS.S.create; S.source = "image"; window.VS.setImage(S, "src", { path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, preview: window.__img }); window.VS.render(); });
  await p.waitForTimeout(500);
  const modes = [["refine", "refine"], ["relight", "relight"], ["vary", "variations_form"], ["vary", "variations_colour"], ["3d", "3d"], ["upscale", "upscale"]];
  for (const [m, nm] of modes) {
    await p.click("#vs-caret"); await p.waitForTimeout(150); await p.click('#vs-modes [data-m="' + m + '"]'); await p.waitForTimeout(250);
    if (nm === "variations_form") { await p.click('#vs-mode [data-vm="form"]').catch(() => {}); await p.waitForTimeout(150); }
    if (nm === "variations_colour") { await p.click('#vs-mode [data-vm="colour"]').catch(() => {}); await p.waitForTimeout(150); }
    if (m === "refine") await p.fill("#c-text", "tan leather seats");
    if (m === "mix") await p.fill("#c-text", "Keep @1. Take the materials & colours of @2.");
    const r = await p.evaluate(() => { const r = document.querySelector("#p-create .s-rail").getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, 1100 - r.top) }; });
    await p.screenshot({ path: OUT + "/focus_" + nm + ".png", clip: r });
  }
  // the tool lists: board (right-click a picture) and Focus view (the button's ▾)
  await p.click("#vs-caret"); await p.waitForTimeout(200);
  const mm = await p.evaluate(() => { const r = document.getElementById("vs-modes").getBoundingClientRect(); return { x: r.left - 8, y: r.top - 8, width: r.width + 16, height: r.height + 16 }; });
  await p.screenshot({ path: OUT + "/focus_menu.png", clip: mm });
  await p.keyboard.press("Escape"); await p.mouse.click(700, 500);
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(400);
  await p.evaluate(() => { const n = window.VSBoard._state().nodes[0]; n.kind = "pick"; });
  await p.click('.b-node[data-nid="n0"] [data-nback]').catch(() => {}); await p.waitForTimeout(400);
  const bm = await p.evaluate(() => { const m = document.getElementById("b-acts"); if (!m || m.hidden || !m.offsetHeight) return null; const r = m.getBoundingClientRect(); return { x: r.left - 8, y: r.top - 8, width: r.width + 16, height: r.height + 16 }; });
  if (bm) await p.screenshot({ path: OUT + "/board_menu.png", clip: bm });
  await b.close();
})();
