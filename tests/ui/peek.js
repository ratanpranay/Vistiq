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
  if (seat) await p.evaluate((seat) => { window.__img = seat; }, seat);
  const ex = (f) => fs0.existsSync(f) ? "data:image/jpeg;base64," + fs0.readFileSync(f).toString("base64") : null;
  await p.evaluate(([b, a]) => { window.__lb = b; window.__la = a; }, [ex("/tmp/mk/lb.jpg"), ex("/tmp/mk/la.jpg")]);
  await p.evaluate(() => {
    const a = window.pywebview.api;
    a.studio_board_get = () => Promise.resolve({ tiles: [{ id: "s1", kind: "image", path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, x: 0, y: 0 }], nodes: [{ id: "u1", kind: "upscale", x: 600, y: 0, ins: ["s1"], scale: "2" }] });
    a.studio_board_save = () => Promise.resolve(true);
    a.studio_thumb = () => Promise.resolve(window.__img); a.studio_thumbs = (ps) => Promise.resolve(Object.fromEntries((ps || []).map((x) => [x, window.__img])));
    a.studio_upscale_peek = (pth, u, v, sc) => { window.__peek = [pth, u, v, sc]; return new Promise((r) => setTimeout(() => r({ before: window.__lb || window.__img, after: window.__la || window.__img, scale: sc === "4" ? 4 : 2 }), 200)); };
  });
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(200);
  await p.evaluate(() => window.VSBoard.load("A", "Up", true)); await p.waitForTimeout(500);
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(600); await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(200);
  const N = '.b-node[data-nid="u1"]';
  check("the board's Upscale shows the whole picture, what it becomes and the note", await p.evaluate((N) => { const el = document.querySelector(N);
    return !!el.querySelector(".up-pv img") && /1570 × 1670 → 3140 × 3340/.test(el.textContent) && /Hover the picture to see it upscaled/.test(el.textContent); }, N), "");
  const r = await p.evaluate((N) => { const q = document.querySelector(N + " .up-pv img").getBoundingClientRect(); return [q.left, q.top, q.width, q.height]; }, N);
  await p.mouse.move(r[0] + r[2] * 0.3, r[1] + r[3] * 0.6); await p.mouse.move(r[0] + r[2] * 0.31, r[1] + r[3] * 0.6); await p.waitForTimeout(120);
  check("hovering shows the glass, enlarged while the upscaled spot is made", await p.evaluate((N) => { const g = document.querySelector(N + " .up-glass"); return !!g && !g.hidden && /Making 2×/.test(g.textContent); }, N), await p.evaluate((N) => { const g = document.querySelector(N + " .up-glass"); return g ? g.outerHTML.slice(0, 200) : "none"; }, N));
  await p.waitForTimeout(700);
  check("then the glass shows the upscaled spot (After 2×), asked for that spot only", await p.evaluate((N) => { const g = document.querySelector(N + " .up-glass"), k = window.__peek;
    return /After 2×/.test(g.textContent) && Math.abs(k[1] - 0.3) < 0.05 && Math.abs(k[2] - 0.6) < 0.05 && k[3] === "2"; }, N), await p.evaluate(() => JSON.stringify(window.__peek)));
  await p.mouse.down(); await p.waitForTimeout(80);
  check("holding the mouse down shows the old one (Now)", await p.evaluate((N) => /Now/.test(document.querySelector(N + " .up-glass").textContent), N), "");
  await p.mouse.up(); await p.waitForTimeout(80);
  check("letting go shows the upscaled one again", await p.evaluate((N) => /After 2×/.test(document.querySelector(N + " .up-glass").textContent), N), "");
  await p.screenshot({ path: "peek_board.png", clip: await p.evaluate((N) => { const q = document.querySelector(N).getBoundingClientRect(); return { x: q.left - 6, y: q.top - 6, width: q.width + 12, height: q.height + 12 }; }, N) });
  // Focus view
  await p.evaluate(() => { window.VS.go("create"); const S = window.VS.S.create; S.source = "image"; window.VS.setImage(S, "src", { path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, preview: window.__img }); window.VS.render(); });
  await p.waitForTimeout(400);
  await p.click("#vs-caret"); await p.waitForTimeout(150); await p.click('#vs-modes [data-m="upscale"]'); await p.waitForTimeout(200);
  check("Focus view's Upscale says to hover the canvas", /Hover the canvas to see it upscaled/.test(await p.textContent("#vs-mode")), "");
  const f = await p.evaluate(() => { const q = document.querySelector("#c-view .s-fit img").getBoundingClientRect(); return [q.left, q.top, q.width, q.height]; });
  await p.evaluate(() => { window.__peek = null; });
  await p.mouse.move(f[0] + f[2] * 0.5, f[1] + f[3] * 0.45); await p.mouse.move(f[0] + f[2] * 0.52, f[1] + f[3] * 0.45); await p.waitForTimeout(800);
  check("on the canvas the same glass shows the upscaled spot", await p.evaluate(() => { const g = document.querySelector("#c-view .up-glass"); return !!g && !g.hidden && /After 2×/.test(g.textContent) && !!window.__peek; }),
    await p.evaluate(() => { const g = document.querySelector("#c-view .up-glass"); return (g ? g.textContent : "no glass") + " " + JSON.stringify(window.__peek); }));
  await p.screenshot({ path: "peek_focus.png" });
  // Upscale in Focus starts straight away (no trip to the Upscale page)
  await p.evaluate(() => { const a = window.pywebview.api; window.__enq = 0; a.set_setting = () => Promise.resolve(true);
    a.studio_to_upscale = (pth) => Promise.resolve([{ id: "u9", path: pth, status: "queued" }]); a.enqueue = () => { window.__enq++; return Promise.resolve(true); };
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
