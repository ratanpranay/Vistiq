// Mac (WebKit) check, Dec 2026: pictures on the board must never paint over the top bar
// (← Projects, the board name, the Photoshop pill) or the tool bar. Hit-testing can't see this
// bug (WebKit paints composited layers above higher z-index siblings), so the pixels are read.
// Run on the Mac runner: npx playwright install webkit && node tests/ui/webkit_top.js
const zlib = require("zlib");
const { webkit, chromium } = require("playwright");
const { mock } = require("./mock");
const path = require("path");
const PAGE = "file:///" + path.resolve(__dirname, "../../app/ui/index.html").replace(/\\/g, "/");

function decode(buf) {           // a PNG from Playwright: 8-bit RGB(A), not interlaced
  let i = 8, w = 0, h = 0, ct = 0, idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i), type = buf.toString("ascii", i + 4, i + 8), d = buf.slice(i + 8, i + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; }
    if (type === "IDAT") idat.push(d);
    i += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), out = Buffer.alloc(w * h * bpp), st = w * bpp;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)], line = raw.slice(y * (st + 1) + 1, (y + 1) * (st + 1));
    for (let x = 0; x < st; x++) {
      const a = x >= bpp ? out[y * st + x - bpp] : 0, b = y ? out[(y - 1) * st + x] : 0, c = x >= bpp && y ? out[(y - 1) * st + x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * st + x] = v & 255;
    }
  }
  return { w, h, bpp, px: (x, y) => { const o = (y * w + x) * bpp; return [out[o], out[o + 1], out[o + 2]]; } };
}

(async () => {
  const kind = process.env.ENGINE === "chromium" ? chromium : webkit;
  const browser = await kind.launch();
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(mock(true));
  await p.goto(PAGE); await p.waitForTimeout(500);
  // a pure red picture, so any of it over the bars shows
  const red = await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 1600; c.height = 900; const g = c.getContext("2d"); g.fillStyle = "#ff0000"; g.fillRect(0, 0, 1600, 900); return c.toDataURL("image/png"); });
  await p.evaluate((red) => {
    const a = window.pywebview.api; window.__board = { tiles: [] };
    a.studio_board_get = () => Promise.resolve(window.__board); a.studio_board_save = (x) => { window.__board = x; return Promise.resolve(true); };
    a.studio_projects = () => Promise.resolve([{ id: "myboard", name: "Portfolio", created: 1, edited: 2, count: 0, covers: [] }]);
    a.studio_thumb = () => Promise.resolve(red);
  }, red);
  await p.evaluate(() => window.VS.go("projects")); await p.waitForTimeout(300);
  await p.dblclick('#pj-grid [data-pid="myboard"]'); await p.waitForTimeout(400);
  await p.evaluate((red) => window.vistiq.event("studio-dropped", { target: "board", images: [
    { path: "C:/a/1.png", name: "1.png", w: 1600, h: 900, preview: red }, { path: "C:/a/2.png", name: "2.png", w: 1600, h: 900, preview: red }] }), red);
  await p.waitForTimeout(500);
  // pictures slid up under the bars, and the board moved (as when you pan): the case that broke
  await p.evaluate(() => { const s = window.VSBoard._state(); s.tiles.forEach((t, i) => { t.x = 40 + i * 520; t.y = 0; }); s.view.x = 0; s.view.y = -80; s.view.z = 1; window.VSBoard.render(); });
  // then line the first picture up under the left of the bars, the second under the middle
  await p.evaluate(() => { const s = window.VSBoard._state(), els = document.querySelectorAll(".b-tile"), r = els[0].getBoundingClientRect();
    s.view.x += 70 - r.left; s.view.y += 20 - r.top; s.tiles[1].x = s.tiles[0].x + (r.width + 20) / s.view.z; window.VSBoard.render(); });
  await p.waitForTimeout(200);
  await p.mouse.move(640, 500); await p.mouse.down({ button: "middle" }); await p.mouse.move(650, 495, { steps: 3 }); await p.mouse.up({ button: "middle" });
  await p.waitForTimeout(400);
  const spots = await p.evaluate(() => [".b-back", ".b-title", ".b-pswrap", ".b-bar"].map((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [s, Math.round(r.left + Math.min(20, r.width / 2)), Math.round(r.top + r.height / 2), r.width > 0]; }).filter(Boolean));
  const shot = decode(await p.screenshot());
  let bad = [];
  spots.forEach(([s, x, y, vis]) => { if (!vis) return; const [r, g, b] = shot.px(x, y); if (r > 200 && g < 60 && b < 60) bad.push(s + " @" + x + "," + y); });
  await p.screenshot({ path: process.env.SHOT || "webkit_top.png" });
  // Focus view, zoomed far in: the picture must stay out of the right panel (AI / Layers)
  await p.evaluate((red) => { window.VS.go("create"); window.vistiq.event("studio-dropped", { target: "create", images: [{ path: "C:/a/1.png", name: "1.png", w: 1600, h: 900, preview: red }] }); }, red);
  await p.waitForTimeout(700);
  const vb = await p.evaluate(() => { const r = document.getElementById("c-view").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await p.mouse.move(vb[0], vb[1]);
  for (let i = 0; i < 14; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(30); }
  await p.waitForTimeout(400);
  const rail = await p.evaluate(() => { const r = document.querySelector(".s-rail").getBoundingClientRect(); return [[Math.round(r.left + 30), Math.round(r.top + 200)], [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)], [Math.round(r.left + 12), Math.round(r.bottom - 60)]]; });
  const shot2 = decode(await p.screenshot());
  rail.forEach(([x, y]) => { const [r, g, b] = shot2.px(x, y); if (r > 200 && g < 60 && b < 60) bad.push("right panel @" + x + "," + y); });
  await p.screenshot({ path: (process.env.SHOT || "webkit_top.png").replace(".png", "_focus.png") });
  console.log((bad.length ? "FAIL  " : "ok    ") + "board pictures stay under the bars, and a zoomed picture stays out of the right panel (" + (process.env.ENGINE || "webkit") + ")" + (bad.length ? "  -> " + bad.join(", ") : ""));
  await browser.close();
  process.exit(bad.length ? 1 : 0);
})();
