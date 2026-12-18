// Dec 2026 (18th): Compare and the Space preview (side by side / pile), stacks open on double-click,
// and they show the picture as it is now (its layers), not the bare original. Run: node tests/ui/look.js
const path = require("path");
const { chromium } = require("playwright");
const { mock } = require("./mock");
let failed = 0;
function check(n, ok, d) { console.log((ok ? "ok    " : "FAIL  ") + n + (ok ? "" : "  -> " + d)); if (!ok) failed++; }
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript(mock(true));
  await p.goto("file:///" + path.resolve(__dirname, "../../app/ui/index.html")); await p.waitForTimeout(400);
  await p.evaluate(() => {
    const a = window.pywebview.api; window.__shown = [];
    const T = (id, x, y) => ({ id, kind: "image", path: "C:/a/" + id + ".png", name: id + ".png", w: 800, h: 600, x, y });
    window.__boards = { A: { tiles: [T("a", 0, 0), T("b", 700, 0), T("c", 1400, 0), Object.assign(T("s", 0, 800), { stack: ["s2"] }), Object.assign(T("s2", 0, 800), { inStack: "s" })], nodes: [] } };
    a.studio_board_get = (id) => Promise.resolve(JSON.parse(JSON.stringify(window.__boards[id] || { tiles: [], nodes: [] })));
    a.studio_board_save = (bd, id) => { window.__boards[id] = JSON.parse(JSON.stringify(bd)); return Promise.resolve(true); };
    const im = (h) => { const c = document.createElement("canvas"); c.width = 800; c.height = 600; const g = c.getContext("2d"); g.fillStyle = "hsl(" + h + ",45%,55%)"; g.fillRect(0, 0, 800, 600); g.fillStyle = "#fff"; g.font = "bold 120px sans-serif"; g.fillText(h, 280, 340); return c.toDataURL(); };
    a.studio_thumb = (pth) => Promise.resolve(im(("abcs2".indexOf(pth.slice(5, 6)) + 1) * 60));
    a.studio_image_shown = (pth) => { window.__shown.push(pth); return a.studio_thumb(pth).then((d) => ({ path: pth, w: 800, h: 600, preview: d })); };
  });
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(200);
  await p.evaluate(() => window.VSBoard.load("A", "A", true)); await p.waitForTimeout(500);
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(300);
  const c = (id) => p.evaluate((id) => { const r = document.querySelector('.b-tile[data-id="' + id + '"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, id);
  const A = await c("a"), B2 = await c("b");
  await p.mouse.click(...A); await p.keyboard.down("Shift"); await p.mouse.click(...B2); await p.keyboard.up("Shift"); await p.waitForTimeout(150);
  await p.keyboard.press("Space"); await p.waitForTimeout(300);
  check("a tap of Space opens the picked pictures (side by side)", await p.evaluate(() => document.querySelectorAll("#b-compare figure").length === 2), "");
  check("…showing them as they are now (with their layers)", await p.evaluate(() => window.__shown.length >= 2), await p.evaluate(() => JSON.stringify(window.__shown)));
  await p.click('#b-compare [data-look="pile"]'); await p.waitForTimeout(300);
  await p.screenshot({ path: "look_pile.png" });
  check("Pile switches to the card pile", await p.evaluate(() => !document.getElementById("b-compare") && document.querySelectorAll("#b-deck .bd-card").length === 2 && !!document.querySelector('#b-deck [data-look="pile"].on')), "");
  await p.keyboard.press("Space"); await p.waitForTimeout(250);
  check("Space closes it again", await p.evaluate(() => !document.getElementById("b-deck") && !document.getElementById("b-compare")), "");
  await p.keyboard.press("Space"); await p.waitForTimeout(250);
  check("the last choice (pile) is kept", await p.evaluate(() => !!document.getElementById("b-deck")), "");
  await p.keyboard.press("Escape"); await p.waitForTimeout(150);
  // many pictures: 4 in a row, then the next row, scrolling
  await p.evaluate(() => { const T = window.VSBoard.B().tiles; for (let i = 0; i < 9; i++) T.push({ id: "m" + i, kind: "image", path: "C:/a/m" + i + ".png", name: "a very long picture name number " + i + " 2K_create_v1_NanoBanana3Lite.png", w: 800, h: 600, x: 2200 + i * 700, y: 0 }); });
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(300);
  await p.evaluate(() => { localStorage.setItem("vs.look", "side"); });
  await p.evaluate(() => { const ids = ["a", "b", "c"].concat([...Array(9).keys()].map((i) => "m" + i)); window.__lookIds = ids; });
  await p.evaluate(() => window.VSBoard.look && window.VSBoard.look(window.__lookIds.map((i) => window.VSBoard.B().tiles.find((t) => t.id === i))));
  await p.waitForTimeout(400);
  await p.screenshot({ path: "look_grid.png" });
  check("12 pictures: 4 in a row, 3 rows, captions don't spill", await p.evaluate(() => { const f = [...document.querySelectorAll("#b-compare figure")]; if (f.length !== 12) return false; const tops = [...new Set(f.map((x) => Math.round(x.getBoundingClientRect().top)))]; return tops.length === 3 && f.every((x) => x.querySelector("figcaption").scrollWidth <= x.getBoundingClientRect().width + 2); }), await p.evaluate(() => document.querySelectorAll("#b-compare figure").length));
  await p.keyboard.press("Escape"); await p.waitForTimeout(150);
  const S = await c("s");
  await p.mouse.click(...S); await p.waitForTimeout(400);
  check("one click on a stack just picks it", await p.evaluate(() => !document.getElementById("b-deck")), "");
  await p.mouse.dblclick(...S); await p.waitForTimeout(400);
  check("a double-click opens the stack", await p.evaluate(() => document.querySelectorAll("#b-deck .bd-card").length === 2), "");
  await p.keyboard.press("Escape"); await p.waitForTimeout(150);
  await p.mouse.click(...S, { button: "right" }); await p.waitForTimeout(200);
  await p.screenshot({ path: "look_stackmenu.png", clip: await p.evaluate(() => { const r = document.getElementById("b-menu").getBoundingClientRect(); return { x: Math.max(0, r.left - 300), y: Math.max(0, r.top - 40), width: r.width + 340, height: r.height + 60 }; }) });
  check("right-click on a stack shows only stack options", await p.evaluate(() => { const t = document.getElementById("b-menu").textContent; return /Open stack/.test(t) && /Unstack/.test(t) && /Download all \(2\)/.test(t) && !/Refine|Relight|Upscale|Use as reference|Show in folder/.test(t); }), await p.evaluate(() => document.getElementById("b-menu").textContent));
  check("no page errors", !errs.length, errs.join(" | "));
  await b.close();
  console.log(failed ? failed + " look test(s) failed" : "all look tests passed"); process.exit(failed ? 1 : 0);
})();
