// Dec 2026 (11th): a video still being made keeps its loading tile when you go to another project and back,
// and lands exactly where that tile was. Run: node tests/ui/video_switch.js
const path = require("path");
const { chromium } = require("playwright");
const { mock } = require("./mock");
let failed = 0;
function check(n, ok, d) { console.log((ok ? "ok    " : "FAIL  ") + n + (ok ? "" : "  -> " + d)); if (!ok) failed++; }
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript(mock(true));
  await p.goto("file:///" + path.resolve(__dirname, "../../app/ui/index.html")); await p.waitForTimeout(400);
  await p.evaluate(() => {
    const a = window.pywebview.api, boards = { A: { tiles: [{ id: "s1", kind: "image", path: "C:/a/shoe.png", name: "shoe.png", w: 1600, h: 1200, x: 0, y: 0 }],
      nodes: [{ id: "n1", kind: "animate", x: 500, y: 0, ins: ["s1"], aeng: "standard", dur: 5 }] }, B: { tiles: [] } };
    let cur = "A";
    a.studio_board_get = (pid) => { cur = pid || cur; return Promise.resolve(JSON.parse(JSON.stringify(boards[cur] || { tiles: [] }))); };
    a.studio_board_save = (x, pid) => { boards[pid || cur] = JSON.parse(JSON.stringify(x)); return Promise.resolve(true); };
    a.studio_video_info = () => Promise.resolve({ key: true, models: [{ id: "seedance", label: "Seedance 1.5 Fast", engine: "standard", end: true, res: ["720p"] }] });
    a.studio_animate = (j) => { window.__vid = j.id; return Promise.resolve({ ok: true }); };
  });
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(200);
  await p.evaluate(() => window.VSBoard.load("A", "Shoe", true)); await p.waitForTimeout(500);
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(300);
  // start the video from the Animate window
  await p.click(".b-node [data-nr]"); await p.waitForTimeout(300);
  await p.waitForTimeout(400);
  const vid = await p.evaluate(() => window.__vid);
  check("the video starts and its loading tile shows", !!vid && await p.evaluate(() => window.VSBoard._state().tiles.some((t) => t.vwait)), String(vid));
  const pos = await p.evaluate(() => { const t = window.VSBoard._state().tiles.find((t) => t.vwait); return [t.x, t.y]; });
  await p.evaluate((id) => window.VSBoard.animEvent({ id: id, state: "run", frac: 0.7, message: "Making the video" }), vid);
  // to another project and back while it's still going
  await p.evaluate(() => window.VSBoard.load("B", "Other", false)); await p.waitForTimeout(400);
  await p.evaluate((id) => window.VSBoard.animEvent({ id: id, state: "run", frac: 0.8, message: "Making the video" }), vid);
  await p.evaluate(() => window.VSBoard.load("A", "Shoe", false)); await p.waitForTimeout(400);
  const back = await p.evaluate(() => { const t = window.VSBoard._state().tiles.find((t) => t.vwait); return t ? [t.x, t.y, t.frac] : null; });
  check("back in the project, the loading tile is there, same place, further on", back && back[0] === pos[0] && back[1] === pos[1] && back[2] >= 0.8, JSON.stringify([pos, back]));
  // it finishes while you're in the other project: it lands where its tile was
  await p.evaluate(() => window.VSBoard.load("B", "Other", false)); await p.waitForTimeout(400);
  await p.evaluate((id) => window.VSBoard.animEvent({ id: id, state: "done", path: "C:/v/shoe.mp4", name: "shoe.mp4", w: 1600, h: 1200, duration: 5 }), vid);
  check("nothing lands in the wrong project", await p.evaluate(() => !window.VSBoard._state().tiles.some((t) => t.video)), "");
  await p.evaluate(() => window.VSBoard.load("A", "Shoe", false)); await p.waitForTimeout(500);
  const vt = await p.evaluate(() => { const t = window.VSBoard._state().tiles.find((t) => t.video); return t ? [t.x, t.y] : null; });
  check("the finished video is in its project, where its tile was", vt && vt[0] === pos[0] && vt[1] === pos[1], JSON.stringify([pos, vt]));
  check("no loading tile left behind", await p.evaluate(() => !window.VSBoard._state().tiles.some((t) => t.vwait)), "");
  check("no page errors", errs.length === 0, errs.join(" | "));
  await b.close();
  console.log(failed ? failed + " video test(s) failed" : "all video tests passed");
  process.exit(failed ? 1 : 0);
})();
