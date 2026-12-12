// Dec 2026 (12th): a box selection moves and copies its tool windows too. Run: node tests/ui/group.js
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
  await p.evaluate(() => {
    const a = window.pywebview.api;
    window.__boards = { A: { tiles: [{ id: "s1", kind: "image", path: "C:/a/1.png", name: "1.png", w: 800, h: 600, x: 0, y: 0 },
      { id: "r1", kind: "result", from: "s1", via: "n1", path: "C:/a/2.png", name: "2.png", w: 800, h: 600, x: 700, y: 0 }],
      nodes: [{ id: "n1", kind: "refine", x: 320, y: 0, ins: ["s1"], text: "red @1 like @2" }] }, B: { tiles: [], nodes: [] } };
    a.studio_board_get = (id) => Promise.resolve(JSON.parse(JSON.stringify(window.__boards[id] || { tiles: [], nodes: [] })));
    a.studio_board_save = (bd, id) => { window.__boards[id] = JSON.parse(JSON.stringify(bd)); return Promise.resolve(true); };
    a.studio_clip_seq = () => Promise.resolve(0);
  });
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(200);
  await p.evaluate(() => window.VSBoard.load("A", "A", true)); await p.waitForTimeout(500);
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(300);
  check("only @1 (has a picture) is a tag; @2 (empty) stays plain text", await p.evaluate(() => { const b = [...document.querySelectorAll('.b-node[data-nid="n1"] .bn-hl b')].map((x) => x.textContent); return b.join() === "@1"; }),
    await p.evaluate(() => document.querySelector('.b-node[data-nid="n1"] .bn-hl').innerHTML));
  const cv = await p.evaluate(() => { const r = document.querySelector("#b-cv").getBoundingClientRect(); return [r.right - 10, r.bottom - 60]; });
  const box = await p.evaluate(() => { let x0 = 1e9, y0 = 1e9; document.querySelectorAll(".b-tile,.b-node").forEach((e) => { const r = e.getBoundingClientRect(); x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); }); return [x0 - 20, y0 - 20]; });
  await p.mouse.move(box[0], box[1]); await p.mouse.down(); await p.mouse.move(cv[0] - 50, cv[1] - 50, { steps: 6 }); await p.mouse.move(cv[0], cv[1], { steps: 3 }); await p.mouse.up(); await p.waitForTimeout(200);
  check("the box selects the pictures and the tool window", await p.evaluate(() => document.querySelector('.b-node[data-nid="n1"]').classList.contains("sel")), "");
  const t = await p.evaluate(() => { const r = document.querySelector('.b-tile[data-id="s1"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const n0 = await p.evaluate(() => document.querySelector('.b-node[data-nid="n1"]').getBoundingClientRect().left);
  await p.mouse.move(t[0], t[1]); await p.mouse.down(); await p.mouse.move(t[0] + 60, t[1] + 40, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(200);
  const n1 = await p.evaluate(() => document.querySelector('.b-node[data-nid="n1"]').getBoundingClientRect().left);
  check("dragging a picture moves the tool window with it", n1 - n0 > 20, n0 + " -> " + n1);
  const h = await p.evaluate(() => { const r = document.querySelector('.b-node[data-nid="n1"] .bn-h').getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; });
  const s0 = await p.evaluate(() => document.querySelector('.b-tile[data-id="s1"]').getBoundingClientRect().left);
  await p.mouse.move(h[0], h[1]); await p.mouse.down(); await p.mouse.move(h[0] + 50, h[1], { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(200);
  const s1 = await p.evaluate(() => document.querySelector('.b-tile[data-id="s1"]').getBoundingClientRect().left);
  check("dragging the tool window's title moves the pictures too", s1 - s0 > 20, s0 + " -> " + s1);
  await p.keyboard.press("Control+c"); await p.waitForTimeout(150);
  await p.evaluate(() => window.VSBoard.load("B", "B", true)); await p.waitForTimeout(400);
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(200);
  await p.mouse.move(cv[0] - 200, cv[1] - 200); await p.keyboard.press("Control+v"); await p.waitForTimeout(400);
  const bd = await p.evaluate(() => window.__boards.B);
  const nn = (bd.nodes || [])[0], src = bd.tiles.find((k) => k.name === "1.png"), res = bd.tiles.find((k) => k.name === "2.png");
  check("pasting in another project brings the tool window, linked to the copied picture", !!nn && nn.kind === "refine" && nn.text === "red @1 like @2" && nn.ins[0] === src.id && res.via === nn.id && nn.id !== "n1", JSON.stringify(bd).slice(0, 400));
  // Export to (right-click): back in A, copy to B; then New project moves them
  await p.evaluate(() => { window.__boards.B = { tiles: [], nodes: [] }; window.__projs = [{ id: "A", name: "A", count: 2 }, { id: "B", name: "Proj B", count: 0 }];
    const a = window.pywebview.api; a.studio_projects = () => Promise.resolve(window.__projs);
    a.studio_project_new = (nm) => { window.__projs.push({ id: "C", name: nm, count: 0 }); window.__boards.C = { tiles: [], nodes: [] }; return Promise.resolve({ id: "C", name: nm }); };
    a.studio_board_append = (pid, tiles, nodes) => { const b = window.__boards[pid]; b.tiles = b.tiles.concat(tiles); b.nodes = (b.nodes || []).concat(nodes || []); return Promise.resolve(true); }; });
  await p.evaluate(() => window.VSBoard.load("A", "A", true)); await p.waitForTimeout(400); await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(200);
  const box2 = await p.evaluate(() => { let x0 = 1e9, y0 = 1e9; document.querySelectorAll(".b-tile,.b-node").forEach((e) => { const r = e.getBoundingClientRect(); x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); }); return [x0 - 20, y0 - 20]; });
  await p.mouse.move(box2[0], box2[1]); await p.mouse.down(); await p.mouse.move(cv[0], cv[1], { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(200);
  const tc = await p.evaluate(() => { const r = document.querySelector('.b-tile[data-id="s1"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await p.mouse.click(tc[0], tc[1], { button: "right" }); await p.waitForTimeout(200);
  await p.click('#b-menu [data-g="exp"]'); await p.waitForTimeout(300);
  check("Export to lists the other projects and New project", await p.evaluate(() => /Proj B/.test(document.querySelector("#b-menu").textContent) && !!document.querySelector("#b-menu [data-xnew]")), await p.evaluate(() => document.querySelector("#b-menu").textContent));
  await p.screenshot({ path: "export_menu.png", clip: await p.evaluate(() => { const q = document.querySelector("#b-menu").getBoundingClientRect(); return { x: q.left - 10, y: q.top - 10, width: q.width + 20, height: q.height + 20 }; }) });
  await p.click('#b-menu [data-xp="B"]'); await p.waitForTimeout(300);
  check("a project gets a copy of the pictures and tool window; they stay here too", await p.evaluate(() => window.__boards.B.tiles.length === 2 && window.__boards.B.nodes.length === 1 && document.querySelectorAll(".b-tile[data-id]").length >= 2), await p.evaluate(() => JSON.stringify(window.__boards.B).slice(0, 200)));
  await p.mouse.click(tc[0], tc[1], { button: "right" }); await p.waitForTimeout(200);
  await p.click('#b-menu [data-g="exp"]'); await p.waitForTimeout(300);
  await p.click("#b-menu [data-xnew]"); await p.waitForTimeout(150);
  await p.fill("#b-menu [data-xname]", "Blue picks"); await p.click("#b-menu [data-xgo]"); await p.waitForTimeout(500);
  check("New project makes it and moves them there", await p.evaluate(() => window.__projs.some((q) => q.name === "Blue picks") && window.__boards.C.tiles.length === 2 && window.__boards.C.nodes.length === 1 && !document.querySelector('.b-tile[data-id="s1"]') && !document.querySelector('.b-node[data-nid="n1"]')), await p.evaluate(() => JSON.stringify(window.__boards.C).slice(0, 200)));
  check("zoom goes out further than 10%", await p.evaluate(() => { for (let i = 0; i < 40; i++) document.querySelector("#b-cv").dispatchEvent(new WheelEvent("wheel", { deltaY: 300, ctrlKey: true, clientX: 500, clientY: 400, bubbles: true, cancelable: true })); return parseInt(document.querySelector("#b-zoom").textContent) < 10; }), "");
  check("no page errors", errs.length === 0, errs.join(" | "));
  await b.close();
  console.log(failed ? failed + " group test(s) failed" : "all group tests passed");
  process.exit(failed ? 1 : 0);
})();
