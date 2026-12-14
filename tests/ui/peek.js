// Dec 2026 (12th): Upscale's zoomed-in check on the board and in Focus view. Run: node tests/ui/peek.js
const path = require("path");
const { chromium } = require("playwright");
const { mock } = require("./mock");
let failed = 0;
function check(n, ok, d) { console.log((ok ? "ok    " : "FAIL  ") + n + (ok ? "" : "  -> " + d)); if (!ok) failed++; }
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2 });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript(mock(true));
  await p.goto("file:///" + path.resolve(__dirname, "../../app/ui/index.html")); await p.waitForTimeout(400);
  const fs0 = require("fs"), seat = fs0.existsSync("/tmp/seat.png") ? "data:image/png;base64," + fs0.readFileSync("/tmp/seat.png").toString("base64") : null;
  await p.evaluate((seat) => { window.__img = seat || (() => { const c = document.createElement("canvas"); c.width = 818; c.height = 450; const g = c.getContext("2d"); for (let i = 0; i < 40; i++) { g.fillStyle = "hsl(" + i * 9 + ",60%," + (30 + (i % 5) * 10) + "%)"; g.fillRect(0, i * 12, 818, 12); g.fillRect(i * 22, 0, 6, 450); } return c.toDataURL("image/png"); })(); }, seat);
  const ex = (f) => fs0.existsSync(f) ? "data:image/jpeg;base64," + fs0.readFileSync(f).toString("base64") : null;
  await p.evaluate(([b, a]) => { window.__lb = b; window.__la = a; }, [ex("/tmp/mk/lb.jpg"), ex("/tmp/mk/la.jpg")]);
  await p.evaluate(() => {
    const a = window.pywebview.api;
    a.studio_board_get = () => Promise.resolve({ tiles: [{ id: "s1", kind: "image", path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, x: 0, y: 0 },
      { id: "r1", kind: "result", from: "s1", via: "u1", path: "C:/a/seat_x2.png", name: "seat_x2.png", w: 3140, h: 3340, x: 1200, y: 0, info: { what: "Upscale" } }],
      nodes: [{ id: "u1", kind: "upscale", x: 600, y: 0, ins: ["s1"], scale: "2" }] });
    a.studio_board_save = () => Promise.resolve(true);
    a.studio_thumb = () => Promise.resolve(window.__img); a.studio_thumbs = (ps) => Promise.resolve(Object.fromEntries((ps || []).map((x) => [x, window.__img])));
    window.__reg = []; a.studio_upscale_peek = () => { window.__peeked = 1; return Promise.resolve({}); };
    a.studio_region = (pth, u0, v0, u1, v1, ow) => { window.__reg.push([pth, u0, v0, u1, v1]); return new Promise((r) => setTimeout(() => r({ src: /x2/.test(pth) ? (window.__la || window.__img) : (window.__lb || window.__img), u0, v0, u1, v1 }), 150)); };
  });
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(200);
  await p.evaluate(() => window.VSBoard.load("A", "Up", true)); await p.waitForTimeout(500);
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(600); await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(200);
  const N = '.b-node[data-nid="u1"]';
  check("the board's Upscale shows the picture, what it becomes and the note", await p.evaluate((N) => { const el = document.querySelector(N);
    return !!el.querySelector(".up-pv img") && /1570 × 1670 → 3140 × 3340/.test(el.textContent) && /double-click the new picture/.test(el.textContent); }, N), "");
  const r0 = await p.evaluate((N) => { const q = document.querySelector(N + " .up-pv img").getBoundingClientRect(); return [q.left, q.top, q.width, q.height]; }, N);
  await p.mouse.move(r0[0] + r0[2] * 0.3, r0[1] + r0[3] * 0.6); await p.mouse.move(r0[0] + r0[2] * 0.31, r0[1] + r0[3] * 0.6); await p.waitForTimeout(400);
  check("no glass on the tool's preview (nothing is upscaled yet), and nothing made in the background", await p.evaluate((N) => { const g = document.querySelector(N + " .up-glass"); return (!g || g.hidden) && !window.__peeked && !window.__reg.length; }, N), "");
  const T = '.b-tile[data-id="r1"]';
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(200);
  const r = await p.evaluate((T) => { const q = document.querySelector(T + " .b-pic img").getBoundingClientRect(); return [q.left, q.top, q.width, q.height]; }, T);
  await p.mouse.move(r[0] + r[2] * 0.3, r[1] + r[3] * 0.6); await p.mouse.move(r[0] + r[2] * 0.31, r[1] + r[3] * 0.6); await p.waitForTimeout(300);
  check("no live glass on the upscaled tile itself", await p.evaluate((T) => { const g = document.querySelector(T + " .up-glass"); return !g || g.hidden; }, T), "");
  await p.mouse.dblclick(r[0] + r[2] * 0.5, r[1] + r[3] * 0.5); await p.waitForTimeout(400);
  check("double-clicking the finished upscale opens the big look with Export", await p.evaluate(() => !!document.querySelector(".up-view") && /Export/.test(document.querySelector(".up-view").textContent) && window.VS.S.page === "board"), "");
  const q = await p.evaluate(() => { const e = document.querySelector(".up-view .uv-pic img").getBoundingClientRect(); return [e.left, e.top, e.width, e.height]; });
  await p.evaluate(() => { window.__reg = []; });
  await p.mouse.move(q[0] + q[2] * 0.3, q[1] + q[3] * 0.6); await p.mouse.move(q[0] + q[2] * 0.31, q[1] + q[3] * 0.6); await p.waitForTimeout(700);
  check("there the glass shows it up close (Upscaled), read from both files at that spot", await p.evaluate(() => { const g = document.querySelector(".up-view .up-glass"), k = window.__reg;
    return !!g && !g.hidden && /Upscaled/.test(g.textContent) && k.length >= 2 && k.some((x) => /x2/.test(x[0])) && k.some((x) => /seat\.png/.test(x[0])); }), await p.evaluate(() => JSON.stringify(window.__reg)));
  await p.mouse.down(); await p.waitForTimeout(80);
  check("holding the mouse down shows the original (Before)", await p.evaluate(() => /Before/.test(document.querySelector(".up-view .up-glass").textContent)), "");
  await p.mouse.up(); await p.waitForTimeout(80);
  check("letting go shows the upscaled one again", await p.evaluate(() => /Upscaled/.test(document.querySelector(".up-view .up-glass").textContent)), "");
  await p.mouse.move(q[0] + q[2] * 0.31, q[1] + q[3] * 0.6); await p.waitForTimeout(60); await p.screenshot({ path: "peek_board.png" });
  await p.keyboard.press("Escape"); await p.waitForTimeout(150);
  check("Esc closes it", await p.evaluate(() => !document.querySelector(".up-view")), "");
  // Focus view: a result upscaled there gets the same glass
  await p.evaluate(() => { window.VS.go("create"); const S = window.VS.S.create; S.source = "image"; window.VS.setImage(S, "src", { path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, preview: window.__img });
    S.results = [{ path: "C:/a/seat_x2.png", name: "seat_x2.png", w: 3140, h: 3340, preview: window.__img, upFrom: "C:/a/seat.png", meta: { kind: "upscale" } }]; S.sel = 0; window.__reg = []; window.VS.render(); });
  await p.waitForTimeout(400);
  await p.click("#vs-caret"); await p.waitForTimeout(150); await p.click('#vs-modes [data-m="upscale"]'); await p.waitForTimeout(200);
  check("Focus view's Upscale says to hover the new picture when done", /hover the new picture/.test(await p.textContent("#vs-mode")), "");
  const f = await p.evaluate(() => { const q = document.querySelector("#c-view .s-pane img:not(.s-sharp), #c-view .s-fit img").getBoundingClientRect(); return [q.left, q.top, q.width, q.height]; });
  await p.mouse.move(f[0] + f[2] * 0.5, f[1] + f[3] * 0.45); await p.mouse.move(f[0] + f[2] * 0.52, f[1] + f[3] * 0.45); await p.waitForTimeout(800);
  check("on the upscaled result in Focus the glass compares with the original", await p.evaluate(() => { const g = document.querySelector("#c-view .up-glass"); return !!g && !g.hidden && /Upscaled/.test(g.textContent) && window.__reg.filter((x) => x[3] - x[1] < 1).length === 2; }),
    await p.evaluate(() => { const g = document.querySelector("#c-view .up-glass"); return (g ? g.textContent : "no glass") + " " + JSON.stringify(window.__reg); }));
  await p.screenshot({ path: "peek_focus.png" });
  // Upscale in Focus starts straight away (no trip to the Upscale page)
  await p.evaluate(() => { const a = window.pywebview.api; window.__enq = 0; a.set_setting = () => Promise.resolve(true);
    window.VS.S.create.results = []; window.VS.S.create.sel = -1; a.studio_to_upscale = (pth) => Promise.resolve([{ id: "u9", path: pth, name: "seat.png", status: "queued" }]); a.enqueue = () => { window.__enq++; return Promise.resolve(true); };
    window.VS.S.engineSel = ""; window.VS.render(); });
  const n0 = await p.evaluate(() => window.VS.S.create.results.length);
  await p.click("#vs-mrun"); await p.waitForTimeout(300);
  await p.evaluate(() => window.vistiq.event("item", { id: "u9", path: "C:/a/seat.png", status: "running", stage: "Upscaling", progress: 0.4 })); await p.waitForTimeout(100);
  const mid = await p.evaluate(() => [window.VS.S.page, document.getElementById("c-meta").textContent, window.__enq]);
  await p.evaluate(() => window.vistiq.event("item", { id: "u9", path: "C:/a/seat.png", status: "done", out_path: "C:/a/seat_x2.png", out_w: 3140, out_h: 3340, out_preview: window.__img })); await p.waitForTimeout(200);
  check("Focus Upscale starts at once, stays in Focus, shows progress, and the result lands in the strip", mid[0] === "create" && /40%/.test(mid[1]) && mid[2] === 1 && await p.evaluate((n0) => window.VS.S.create.results.length === n0 + 1 && window.VS.S.page === "create", n0), JSON.stringify(mid));
  check("no page errors", errs.length === 0, errs.join(" | "));
  await b.close();
  console.log(failed ? failed + " upscale-check test(s) failed" : "all upscale-check tests passed");
  process.exit(failed ? 1 : 0);
})();
