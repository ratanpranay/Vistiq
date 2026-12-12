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
  await p.evaluate(() => {
    const a = window.pywebview.api;
    a.studio_board_get = () => Promise.resolve({ tiles: [{ id: "s1", kind: "image", path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, x: 0, y: 0 }], nodes: [{ id: "u1", kind: "upscale", x: 600, y: 0, ins: ["s1"], scale: "2" }] });
    a.studio_board_save = () => Promise.resolve(true);
    a.studio_thumb = () => Promise.resolve(window.__img); a.studio_thumbs = (ps) => Promise.resolve(Object.fromEntries((ps || []).map((x) => [x, window.__img])));
    a.studio_upscale_peek = (pth, u, v, sc) => { window.__peek = [pth, u, v, sc]; return new Promise((r) => setTimeout(() => r({ before: window.__img, after: window.__img, scale: sc === "4" ? 4 : 2 }), 200)); };
  });
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(200);
  await p.evaluate(() => window.VSBoard.load("A", "Up", true)); await p.waitForTimeout(500);
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(600); await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(200);
  const N = '.b-node[data-nid="u1"]';
  check("the board's Upscale shows the whole picture, what it becomes and the note", await p.evaluate((N) => { const el = document.querySelector(N);
    return !!el.querySelector(".up-pv img") && /1570 × 1670 → 3140 × 3340/.test(el.textContent) && /Click the picture to see a zoomed-in detail/.test(el.textContent) && !el.querySelector(".up-ba"); }, N), "");
  const r = await p.evaluate((N) => { const q = document.querySelector(N + " .up-pv img").getBoundingClientRect(); return [q.left, q.top, q.width, q.height]; }, N);
  await p.mouse.move(r[0] + r[2] * 0.3, r[1] + r[3] * 0.6); await p.waitForTimeout(100);
  check("hovering shows the magnifier", await p.evaluate((N) => getComputedStyle(document.querySelector(N + " .up-lens")).opacity === "1", N), "");
  await p.mouse.click(r[0] + r[2] * 0.3, r[1] + r[3] * 0.6); await p.waitForTimeout(80);
  check("a click asks for that spot (Local) and shows it's working", await p.evaluate((N) => { const k = window.__peek; return k[0] === "C:/a/seat.png" && Math.abs(k[1] - 0.3) < 0.03 && Math.abs(k[2] - 0.6) < 0.03 && k[3] === "2" && !!document.querySelector(N + " .up-wait"); }, N), await p.evaluate(() => JSON.stringify(window.__peek)));
  await p.waitForTimeout(400);
  check("then Now and After 2× side by side", await p.evaluate((N) => { const f = document.querySelectorAll(N + " .up-ba figcaption"); return f.length === 2 && f[0].textContent === "Now" && f[1].textContent === "After 2×"; }, N), "");
  await p.click(N + ' [data-nu="4"]'); await p.waitForTimeout(500);
  check("picking 4× makes the same spot again at 4×", await p.evaluate((N) => window.__peek[3] === "4" && document.querySelectorAll(N + " .up-ba figcaption")[1].textContent === "After 4×", N), "");
  await p.screenshot({ path: "peek_board.png", clip: await p.evaluate((N) => { const q = document.querySelector(N).getBoundingClientRect(); return { x: q.left - 6, y: q.top - 6, width: q.width + 12, height: q.height + 12 }; }, N) });
  // Focus view
  await p.evaluate(() => { window.VS.go("create"); const S = window.VS.S.create; S.source = "image"; window.VS.setImage(S, "src", { path: "C:/a/seat.png", name: "seat.png", w: 1570, h: 1670, preview: window.__img }); window.VS.render(); });
  await p.waitForTimeout(400);
  await p.click("#vs-caret"); await p.waitForTimeout(150); await p.click('#vs-modes [data-m="upscale"]'); await p.waitForTimeout(200);
  check("Focus view's Upscale says to click the canvas", /Click the canvas to see a zoomed-in detail/.test(await p.textContent("#vs-mode")), "");
  const f = await p.evaluate(() => { const q = document.querySelector("#c-view .s-fit").getBoundingClientRect(); return [q.left, q.top, q.width, q.height]; });
  await p.mouse.click(f[0] + f[2] * 0.5, f[1] + f[3] * 0.4); await p.waitForTimeout(500);
  check("clicking the canvas shows that spot, Now and After", await p.evaluate(() => { const k = window.__peek; return Math.abs(k[1] - 0.5) < 0.03 && Math.abs(k[2] - 0.4) < 0.03 && document.querySelectorAll("#vs-mode .up-ba figcaption").length === 2; }), await p.evaluate(() => JSON.stringify(window.__peek)));
  await p.screenshot({ path: "peek_focus.png", clip: await p.evaluate(() => { const q = document.querySelector("#p-create .s-rail").getBoundingClientRect(); return { x: q.left, y: q.top, width: q.width, height: Math.min(q.height, 1000 - q.top) }; }) });
  check("no page errors", errs.length === 0, errs.join(" | "));
  await b.close();
  console.log(failed ? failed + " upscale-check test(s) failed" : "all upscale-check tests passed");
  process.exit(failed ? 1 : 0);
})();
