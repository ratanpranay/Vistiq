// Dec 2026 (12th): Variations · Form mixer (3 faders, 5 steps, pairs) and Colour roles. Run: node tests/ui/vary.js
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
    const a = window.pywebview.api, boards = { A: { tiles: [{ id: "s1", kind: "image", path: "C:/a/seat.png", name: "seat.png", w: 1600, h: 1200, x: 0, y: 0 },
      { id: "s2", kind: "image", path: "C:/a/ref.png", name: "ref.png", w: 1600, h: 1200, x: 0, y: 700 }],
      nodes: [{ id: "n1", kind: "variations", x: 560, y: -40, ins: ["s1"], vars: 4 }] } };
    a.studio_board_get = () => Promise.resolve(JSON.parse(JSON.stringify(boards.A)));
    a.studio_board_save = (x) => { boards.A = JSON.parse(JSON.stringify(x)); return Promise.resolve(true); };
    a.studio_image = (pth) => Promise.resolve({ path: pth, name: "seat.png", w: 1600, h: 1200, preview: window.__img });
    a.studio_run = (j) => { window.__job = j; return Promise.resolve("j1"); };
    window.__custom = { pairs: [[], [], []], pals: [] };
    a.studio_custom_get = () => Promise.resolve(JSON.parse(JSON.stringify(window.__custom)));
    a.studio_custom_set = (v) => { window.__custom = JSON.parse(JSON.stringify(v)); return Promise.resolve(true); };
    const S = window.VS.S; S.status = Object.assign(S.status || {}, { local_ready: true, online: { on: true, has_key: true, limit: 10, usage: { n: 0, usd: 0 },
      engines: { standard: { label: "Standard", usd: { "1K": 0.03, "2K": 0.05 }, credits: { "1K": 1, "2K": 1.5 } }, pro: { label: "Pro", usd: { "1K": 0.13, "2K": 0.13 }, credits: { "1K": 4, "2K": 4 } } } } });
  });
  await p.evaluate(() => window.VS.go("board")); await p.waitForTimeout(200);
  await p.evaluate(() => window.VSBoard.load("A", "Seat", true)); await p.waitForTimeout(500);
  await p.evaluate(() => window.VSBoard.render()); await p.waitForTimeout(300);
  const N = '.b-node[data-nid="n1"]';
  check("Variations opens on Form with three faders named Expression · Surface · Detail", await p.evaluate((N) => { const el = document.querySelector(N);
    return el.querySelectorAll(".vf-tr").length === 3 && [...el.querySelectorAll(".vf-nm b")].map((x) => x.textContent).join() === "Expression,Surface,Detail"; }, N), "");
  check("no Local engine for Variations (online only)", await p.evaluate((N) => !document.querySelector(N + ' [data-neng=""]') && !!document.querySelector(N + ' [data-neng="standard"].on'), N), "");
  // drag the Expression fader to the top step (+2), click the Detail fader one step below middle (-1)
  const tr = async (i) => p.evaluate(([N, i]) => { const r = document.querySelectorAll(N + " .vf-tr")[i].getBoundingClientRect(); return [r.left + r.width / 2, r.top, r.height]; }, [N, i]);
  let t0 = await tr(0); await p.mouse.move(t0[0], t0[1] + t0[2] * 0.5); await p.mouse.down(); await p.mouse.move(t0[0], t0[1] - 5, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(100);
  let t2 = await tr(2); await p.mouse.click(t2[0], t2[1] + t2[2] * 0.75); await p.waitForTimeout(100);
  // a redraw in the middle of a drag (a run finishing) must not drop the knob to the bottom
  t0 = await tr(0); await p.mouse.move(t0[0], t0[1] + t0[2] * 0.5); await p.mouse.down(); await p.evaluate(() => { window.VSBoard.render(); });
  await p.mouse.move(t0[0], t0[1] + 2, { steps: 4 }); await p.evaluate(() => { window.VSBoard.render(); }); await p.mouse.move(t0[0], t0[1] - 4, { steps: 2 }); await p.mouse.up(); await p.waitForTimeout(100);
  check("faders snap to 5 steps: Expression +2, Detail -1", await p.evaluate(() => JSON.stringify(window.VSBoard._state().nodes[0].fx)) === "[2,0,-1]", await p.evaluate(() => JSON.stringify(window.VSBoard._state().nodes[0].fx)));
  check("the purple line says what will be made, in plain words", /much more dynamic, simpler version of this design/.test(await p.textContent(N + " .vf-rec")), await p.textContent(N + " .vf-rec"));
  // pick another pair for Surface, push it one step up
  check("only the top word has a dropdown", await p.evaluate((N) => document.querySelectorAll(N + " button[data-vfo]").length === 3 && document.querySelectorAll(N + " .vf-kw.plain").length === 3, N), "");
  await p.click(N + ' [data-vfo="1"]'); await p.waitForTimeout(100); await p.click(N + ' [data-vfpick="1:3"]'); await p.waitForTimeout(100);
  check("an end word picks a pair: Surface is now Geometric ↕ Organic", await p.evaluate((N) => { const k = document.querySelectorAll(N + " .vf")[1].querySelectorAll(".vf-kw"); return k[0].textContent.startsWith("Geometric") && k[1].textContent.startsWith("Organic"); }, N), "");
  // through Vistiq's own dropdown, as a person does it: click the end word, pick a pair
  await p.click(N + ' [data-vfo="2"]'); await p.waitForTimeout(150);
  await p.click(N + ' [data-vfpick="2:1"]'); await p.waitForTimeout(150);
  check("picking a pair from Vistiq's dropdown changes the words at once (Detail → Dense ↕ Airy)", await p.evaluate((N) => { const k = document.querySelectorAll(N + " .vf")[2].querySelectorAll(".vf-kw"); return k[0].textContent.startsWith("Dense") && k[1].textContent.startsWith("Airy"); }, N),
    await p.evaluate((N) => [...document.querySelectorAll(N + " .vf")[2].querySelectorAll(".vf-kw")].map((x) => x.textContent.slice(0, 12)).join("|"), N));
  // your own pair: saved for every project, can be deleted with ×
  await p.click(N + ' [data-vfo="2"]'); await p.waitForTimeout(150); await p.click(N + ' [data-vfnew="2"]'); await p.waitForTimeout(100);
  await p.fill(N + ' [data-vfa="0"]', "Busy"); await p.fill(N + ' [data-vfa="1"]', "Calm"); await p.click(N + ' [data-vfsave="2"]'); await p.waitForTimeout(150);
  check("your own pair is used and saved for every project", await p.evaluate((N) => { const k = document.querySelectorAll(N + " .vf")[2].querySelectorAll(".vf-kw"); return k[0].textContent === "Busy" && k[1].textContent === "Calm" && JSON.stringify(window.__custom.pairs[2]) === '[["Busy","Calm"]]'; }, N),
    await p.evaluate(() => JSON.stringify(window.__custom)));
  await p.click(N + ' [data-vfo="2"]'); await p.waitForTimeout(150);
  await p.screenshot({ path: "vary_pairs.png", clip: await p.evaluate((N) => { const r = document.querySelector(N).getBoundingClientRect(); return { x: r.left - 8, y: r.top - 8, width: r.width + 16, height: Math.min(r.height + 16, 800) }; }, N) });
  check("it shows under Your pairs with ×", await p.evaluate((N) => /Busy ↕ Calm/.test(document.querySelector(N + " .vf-list").textContent) && !!document.querySelector(N + ' [data-vfdel="2:0"]'), N), "");
  await p.click(N + ' [data-vfdel="2:0"]'); await p.waitForTimeout(150);
  check("× deletes it", await p.evaluate(() => window.__custom.pairs[2].length === 0), await p.evaluate(() => JSON.stringify(window.__custom)));
  await p.click(N + ' [data-vfpick="2:0"]'); await p.waitForTimeout(150);
  let t1 = await tr(1); await p.mouse.click(t1[0], t1[1] + t1[2] * 0.25); await p.waitForTimeout(100);
  await p.screenshot({ path: "vary_form.png", clip: await p.evaluate((N) => { const r = document.querySelector(N).getBoundingClientRect(); return { x: r.left - 8, y: r.top - 8, width: r.width + 16, height: r.height + 16 }; }, N) });
  await p.click(N + " [data-nr]"); await p.waitForTimeout(400);
  const j = await p.evaluate(() => window.__job);
  check("Generate sends 4 different instructions, all about 'this design', online", !!j && j.vary_texts && j.vary_texts.length === 4 && new Set(j.vary_texts).size === 4 &&
    j.vary_texts.every((t) => /this design/.test(t) && !/seat/i.test(t)) && /much more dynamic, more geometric, simpler/.test(j.vary_texts[0]) && j.engine === "standard", JSON.stringify(j && j.vary_texts));
  await p.evaluate(() => { const st = window.VSBoard._state(), n = st.nodes[0]; st.tiles.push({ id: "r1", kind: "result", path: "C:/a/out.png", name: "out.png", w: 1600, h: 1200, x: 900, y: 0, from: "s1", via: "n1",
    info: { what: "Variations", eng: "standard", text: "Form · " + "a much more dynamic version of this design" } }); window.VSBoard.render(); });
  // Colour
  await p.click(N + ' [data-vm="colour"]'); await p.waitForTimeout(100);
  check("Colour shows a palette, 4 roles and a 70·20·10 balance", await p.evaluate((N) => { const el = document.querySelector(N);
    return el.querySelectorAll(".vc-role").length === 4 && [...el.querySelectorAll(".vc-bar div")].map((d) => d.textContent).join() === "70,20,10" && /Harbour Dusk/.test(el.querySelector(".vc-pal").textContent); }, N), "");
  await p.click(N + " [data-vcpo]"); await p.waitForTimeout(100);
  check("the palette list shows every preset with its colours", await p.evaluate((N) => { const b = document.querySelectorAll(N + " .vc-list [data-vcpick]"); return b.length >= 10 && b[0].querySelectorAll(".vc-sw i").length === 4; }, N), "");
  await p.screenshot({ path: "vary_pal.png", clip: await p.evaluate((N) => { const r = document.querySelector(N).getBoundingClientRect(); return { x: r.left - 8, y: r.top - 8, width: r.width + 16, height: Math.min(r.height + 16, 900) }; }, N) });
  await p.click(N + ' [data-vcpick="5"]'); await p.waitForTimeout(100);
  check("picking one applies at once and closes the list", await p.evaluate((N) => /Racing Red/.test(document.querySelector(N + " .vc-pbtn").textContent) && !document.querySelector(N + " .vc-list"), N), "");
  await p.click(N + " [data-vcpo]"); await p.waitForTimeout(100); await p.click(N + " [data-vcnew]"); await p.waitForTimeout(100);
  const shotList = async (nm) => p.screenshot({ path: nm, clip: await p.evaluate((N) => { const r = document.querySelector(N + " .vl-mk").getBoundingClientRect(); return { x: r.left - 10, y: r.top - 70, width: r.width + 20, height: r.height + 80 }; }, N) });
  check("Create your own palette: 4 colour boxes, then OK", await p.evaluate((N) => document.querySelectorAll(N + " .vl-swb input[type=color]").length === 4 && !!document.querySelector(N + " [data-vcnext]"), N), "");
  await p.locator(N + ' [data-vcnc="1"]').fill("#2e7d4f"); await p.waitForTimeout(80);
  await shotList("mkpal_1.png");
  await p.click(N + " [data-vcnext]"); await p.waitForTimeout(100);
  await p.fill(N + " [data-vcnm]", "Forest Copper"); await shotList("mkpal_2.png");
  await p.click(N + " [data-vcsave]"); await p.waitForTimeout(150);
  check("OK, name it, OK: saved with the picked colours (kept for every project)", await p.evaluate((N) => /Forest Copper/.test(document.querySelector(N + " .vc-pbtn").textContent) && window.__custom.pals[0][0] === "Forest Copper" && window.__custom.pals[0][1][0] === "#b3121b" && window.__custom.pals[0][1][1] === "#2e7d4f", N), await p.evaluate(() => JSON.stringify(window.__custom.pals)));
  await p.click(N + " [data-vcpo]"); await p.waitForTimeout(100); await p.click(N + ' [data-vcren="0"]'); await p.waitForTimeout(100);
  await p.fill(N + " [data-vcrn]", "Copper Night"); await p.click(N + ' [data-vcrsave="0"]'); await p.waitForTimeout(150);
  check("✎ renames it", await p.evaluate(() => window.__custom.pals[0][0] === "Copper Night"), await p.evaluate(() => JSON.stringify(window.__custom.pals)));
  await p.screenshot({ path: "vary_mypal.png", clip: await p.evaluate((N) => { const r = document.querySelector(N).getBoundingClientRect(); return { x: r.left - 8, y: r.top - 8, width: r.width + 16, height: Math.min(r.height + 16, 700) }; }, N) });
  await p.click(N + ' [data-vcdel="0"]'); await p.waitForTimeout(150);
  check("× deletes it", await p.evaluate(() => window.__custom.pals.length === 0), "");
  await p.click(N + ' [data-vcpick="5"]'); await p.waitForTimeout(100);
  await p.click(N + ' [data-vcsplit="two"]'); await p.waitForTimeout(100);
  await p.click(N + " [data-vcglow]"); await p.waitForTimeout(100);
  await p.click(N + ' [data-vcfin="gloss"]'); await p.waitForTimeout(100);
  // drag the first divider to about 60
  const bar = await p.evaluate((N) => { const r = document.querySelector(N + " .vc-bar").getBoundingClientRect(), d = document.querySelector(N + ' [data-vcdiv="0"]').getBoundingClientRect(); return [r.left, r.width, d.left + d.width / 2, d.top + d.height / 2]; }, N);
  await p.mouse.move(bar[2], bar[3]); await p.mouse.down(); await p.mouse.move(bar[0] + bar[1] * 0.6, bar[3], { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(100);
  check("dragging a divider changes the balance (adds up to 100)", await p.evaluate(() => { const s = window.VSBoard._state().nodes[0].csplit; return s[0] === 60 && s[0] + s[1] + s[2] === 100; }), await p.evaluate(() => JSON.stringify(window.VSBoard._state().nodes[0].csplit)));
  // swap primary and accent by dragging
  await p.dragAndDrop(N + ' [data-vcr="0"]', N + ' [data-vcr="2"]'); await p.waitForTimeout(100);
  check("dragging a swatch onto another swaps their roles", await p.evaluate(() => { const c = window.VSBoard._state().nodes[0].ccol; return !!c && c[0] === "#d9d9d9" && c[2] === "#b3121b"; }), await p.evaluate(() => JSON.stringify(window.VSBoard._state().nodes[0].ccol)));
  await p.screenshot({ path: "vary_colour.png", clip: await p.evaluate((N) => { const r = document.querySelector(N).getBoundingClientRect(); return { x: r.left - 8, y: r.top - 8, width: r.width + 16, height: r.height + 16 }; }, N) });
  await p.evaluate(() => { window.__job = null; });
  await p.click(N + " [data-nr]"); await p.waitForTimeout(6800);      // (online runs start a few seconds apart)
  const jc = await p.evaluate(() => window.__job);
  check("Colour sends the roles with colour names, amounts, glow and finish", !!jc && /Recolour this design only/.test(jc.vary_texts[0]) && /about 60%/.test(jc.vary_texts[0]) && /\(#d9d9d9\)/.test(jc.vary_texts[0]) &&
    /glow/.test(jc.vary_texts[0]) && /Gloss finish/.test(jc.vary_texts[0]) && new Set(jc.vary_texts).size === jc.vary_texts.length, JSON.stringify(jc && jc.vary_texts && jc.vary_texts[0]));
  // take colours from a second picture
  await p.evaluate(() => { const n = window.VSBoard._state().nodes[0]; n.ins = ["s1", "s2"]; window.VSBoard.render(); }); await p.waitForTimeout(200);
  check("with a second picture connected, '⌖ Take colours from @2' shows", !!(await p.$(N + " [data-vcfrom]")), "");
  // Focus view: the same Variations panel under the button's ▾
  await p.evaluate(() => { window.VS.go("create"); const S = window.VS.S.create; S.source = "image"; window.VS.setImage(S, "src", { path: "C:/a/seat.png", name: "seat.png", w: 1600, h: 1200, preview: window.__img }); window.VS.render(); });
  await p.waitForTimeout(400);
  await p.click("#vs-caret"); await p.waitForTimeout(150); await p.click('#vs-modes [data-m="vary"]'); await p.waitForTimeout(200);
  check("Focus view has Variations with the same mixer", await p.evaluate(() => document.querySelectorAll("#vs-mode .vs-vary .vf-tr").length === 3 && document.getElementById("vs-mrun").textContent === "Generate"), await p.evaluate(() => document.querySelectorAll("#vs-mode .vs-vary .vf-tr").length + "|" + document.getElementById("vs-mrun").textContent));
  const ft = await p.evaluate(() => { const r = document.querySelectorAll("#vs-mode .vf-tr")[1].getBoundingClientRect(); return [r.left + r.width / 2, r.top, r.height]; });
  await p.mouse.click(ft[0], ft[1] + 2); await p.waitForTimeout(150);
  check("its fader works (Surface to the top)", /much sharper/.test(await p.textContent("#vs-mode .vf-rec")), await p.textContent("#vs-mode .vf-rec"));
  await p.click('#vs-mode [data-vm="colour"]'); await p.waitForTimeout(150);
  check("and the same Colour roles", await p.evaluate(() => document.querySelectorAll("#vs-mode .vc-role").length === 4), "");
  if (process.env.ENGSHOT) { await p.evaluate(() => { const S = window.VS.S, o = S.status.online || (S.status.online = {}); o.on = true; o.models = ["nb", "seedream"]; o.default_model = "nb"; S.status.local_ready = true; S.engineSel = "standard"; window.VS.render(); }); await p.waitForTimeout(300);
    for (const [nm, e] of [["eng_std", "standard"], ["eng_local", ""]]) { await p.evaluate((e) => { window.VS.S.engineSel = e; window.VS.render(); }, e); await p.waitForTimeout(250);
      await p.screenshot({ path: nm + ".png", clip: await p.evaluate(() => { const r = document.querySelector("#p-create .s-rail-foot").getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }) }); } }
  await p.screenshot({ path: "vary_focus.png", clip: await p.evaluate(() => { const r = document.querySelector("#p-create .s-rail").getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, 1000) }; }) });
  await p.evaluate(() => { window.__fjob = null; window.VS.S.engineSel = "standard"; window.VS.S.status.create_ready = true; const o = window.VS.job; window.VS.job = function (id, x) { window.__fjob = x; }; });
  await p.click("#vs-mrun"); await p.waitForTimeout(150);
  check("Generate in Focus view sends the same written instructions", await p.evaluate(() => { const j = window.__fjob; return !!j && j.vary_texts.length === 2 && /Recolour this design only/.test(j.vary_texts[0]); }), await p.evaluate(() => JSON.stringify(window.__fjob)));
  check("no page errors", errs.length === 0, errs.join(" | "));
  await b.close();
  console.log(failed ? failed + " variations test(s) failed" : "all variations tests passed");
  process.exit(failed ? 1 : 0);
})();
