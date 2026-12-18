/* Vistiq Studio — the board: one infinite canvas where everything lives.
   The Live tile (Photoshop / Affinity) is always there; pasted, dropped or
   added images become tiles; results added from the Focus view sit next to
   what they were made from, joined by a line. Double-click opens Focus view,
   right-click gives the actions, Organize lays it all out in creation order. */
(function () {
  "use strict";
  var W = 300;                       // tile width on the board, in board units
  var GAP_X = 90, GAP_Y = 46;
  var B = { tiles: [], view: { x: 60, y: 90, z: 0.8 } }, thumbs = {}, root, world, svgEl, menu, loaded = false, saveT = 0;
  var P = { id: "myboard", name: "My board" };     // the project this board belongs to

  function VS() { return window.VS; }
  function api() { return VS().api(); }
  function esc(t) { return VS().esc(t); }
  function call(name) {
    var a = api(), args = [].slice.call(arguments, 1);
    return a && a[name] ? a[name].apply(a, args) : Promise.resolve(null);
  }
  function uid() { return "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function byId(id) { for (var i = 0; i < B.tiles.length; i++) if (B.tiles[i].id === id) return B.tiles[i]; return null; }
  function live() { return byId("live"); }
  var PH = Math.round(W * 9 / 16);       // every tile's picture box: the same size, whatever the shape
  // A tile takes its picture's shape (Nov 2026): landscape keeps the width, portrait keeps a taller box.
  function shape(t) {
    if (!t || !t.w || !t.h || t.frame || (t.kind !== "image" && t.kind !== "result" && t.kind !== "upload")) return [W, PH];   // 3D frames keep their grid
    var r = t.h / t.w;
    if (r <= 1) return [W, Math.round((W - 12) * Math.max(r, 0.35))];
    var ph = Math.round(W * 1.25);
    return [Math.max(190, Math.round(ph / r) + 12), ph];
  }
  function tileW(t) { return shape(t)[0]; }
  function tileH(t) { return shape(t)[1] + 30; }

  function save() {
    clearTimeout(saveT);
    var pid = P.id, b = B;
    saveT = setTimeout(function () {
      saveT = 0;
      call("studio_board_save", Object.assign({}, b, { tiles: b.tiles.filter(function (k) { return k.kind !== "upload"; }) }), pid);
    }, 400);
  }

  function ensureLive() {
    if (!live()) B.tiles.unshift({ id: "live", kind: "live", x: 0, y: 0, w: 16, h: 9, made: 0 });
  }

  // ---------------------------------------------------------------- build

  var padUntil = 0;
  function build(el) {
    root = el;
    root.innerHTML =
      '<div class="b-cv" id="b-cv"><div class="b-world" id="b-world"><svg class="b-links" id="b-links"></svg></div></div>' +
      '<div class="b-top"><button type="button" class="b-back" data-b="projects">← Projects</button><div class="b-title" id="b-title">My board</div>' +
      '<div class="b-pswrap"><div class="b-tabs"><button type="button" class="b-tab" data-b="pstab" title="Your open Photoshop or Affinity file, live, in this project">' +
      '<span class="m-ico ps">Ps</span><span>Photoshop / Affinity</span><i class="b-tdot" id="b-tdot"></i></button><span class="b-psact" id="b-psact"></span></div>' +
      '<div class="b-psmsg" id="b-psmsg" hidden></div><div class="b-livefloat" id="b-livefloat"></div></div></div>' +
      '<div class="b-bar"><button type="button" class="b-plus" data-b="plus" title="Add: blank canvas, image, paste, phone">' +
      '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button><span class="b-sep"></span>' +
      '<button type="button" data-b="fit">Fit</button><span class="b-zoom" id="b-zoom">80%</span></div>' +
      '<div class="b-hint" id="b-hint">Click + for a blank canvas, an image or your phone · paste with Ctrl V or drop images here. Double-click a tile to work on it, or drag its + out for Refine, Relight, Variations, New View, Make 3D and Upscale. Drag to select · hold Space or the middle button to pan.</div>' +
      '<div class="b-menu" id="b-menu" hidden></div><div class="b-group" id="b-group" hidden></div>' +
      '<div class="b-marq" id="b-marq" hidden></div><div class="b-acts" id="b-acts" hidden></div>';
    world = root.querySelector("#b-world"); svgEl = root.querySelector("#b-links"); menu = root.querySelector("#b-menu");
    wire();
    load(P.id, P.name, true);
  }

  // Open a project's board (saving the one that was open first).
  function load(pid, name, first) {
    if (!first && loaded && (pid || "myboard") === P.id) {        // already open: just the name may have changed
      P.name = name || P.name; if (root) root.querySelector("#b-title").textContent = P.name;
      if (VS() && VS().S) VS().S.project = { id: P.id, name: P.name };
      return Promise.resolve();
    }
    if (!first && saveT) { clearTimeout(saveT); saveT = 0; call("studio_board_save", B, P.id); }
    P = { id: pid || "myboard", name: name || P.name };
    if (VS() && VS().S) VS().S.project = { id: P.id, name: P.name };
    loaded = false; multi = []; lastHTML = null; B = { tiles: [], view: { x: 60, y: 90, z: 0.8 } };
    if (root) root.querySelector("#b-title").textContent = P.name;
    return call("studio_board_get", P.id).then(function (b) {
      B = b && b.tiles ? b : { tiles: [], view: { x: 60, y: 90, z: 0.8 } };
      // No more "3D" frame (confusing): its views stay where they are, as ordinary results.
      if (B.tiles.some(function (k) { return k.kind === "frame"; })) {
        B.tiles = B.tiles.filter(function (k) { return k.kind !== "frame"; });
        B.tiles.forEach(function (k) { delete k.frame; }); save();
      }
      if (!B.view) B.view = { x: 60, y: 90, z: 0.8 };
      (B.nodes || []).forEach(function (n) { n.busy = false; n.status = ""; n.job = null; });
      // Dec 2026: runs still going for this project find their (reloaded) tool windows again, so their
      // placeholders and progress show; results that came while the board was closed are put in place.
      RUNS.forEach(function (r) { if (r.pid === P.id) { r.n = nodeById(r.n.id) || r.n; if (r.t) r.t = byId(r.t.id) || r.t; } });
      ensureLive(); loaded = true; lastHTML = null;
      (LATE[P.id] || []).splice(0).forEach(function (x) { var nn = nodeById(x[0]); if (nn) { x[2].n = nn; nodeResult(nn, x[1], x[2]); } });
      // Dec 2026 (11th): videos still being made for this project get their loading tile back, in the same place;
      // ones that finished while you were in another project land where their tile was.
      Object.keys(VJOBS).forEach(function (id) {
        var v = VJOBS[id]; if (v.pid !== P.id) return;
        if (!byId(v.ph.id)) { B.tiles.push(v.ph); }
        if (v.done) { delete VJOBS[id]; ANIMS[id] = v.nid; ANIMS[id + "_tile"] = v.ph.id; animEvent(v.done); return; }
        if (!ANIMS[v.nid] || ANIMS[v.nid].job !== id) ANIMS[v.nid] = { state: "run", frac: v.ph.frac, message: "Making the video", job: id };
      });
      render(); checkMissing();
    });
  }
  // Dec 2026: pictures whose file was deleted or moved: marked on the board, with Find it / Remove.
  var missing = {};
  function checkMissing() {
    var paths = B.tiles.filter(function (t) { return t.path && t.kind !== "live" && !/^live:|^data:/.test(t.path); }).map(function (t) { return t.path; });
    if (!paths.length || !window.pywebview || !window.pywebview.api.studio_exists) return;
    call("studio_exists", paths).then(function (r) {
      if (!r) return; var m = {}, ch = false;
      paths.forEach(function (p, i) { if (r[i] === false) m[p] = 1; });
      Object.keys(m).concat(Object.keys(missing)).forEach(function (k) { if (!!m[k] !== !!missing[k]) ch = true; });
      missing = m; if (ch) { lastHTML = null; render(); }
    });
  }
  window.addEventListener("focus", function () { if (loaded) checkMissing(); });
  document.addEventListener("pointerdown", function (e) { if (e.target.closest && e.target.closest("[data-miss],#b-missbar")) e.stopPropagation(); }, true);
  function missingBar() {
    var n = B.tiles.filter(function (t) { return t.path && missing[t.path]; }).length, bar = root && root.querySelector("#b-missbar");
    if (!root) return;
    if (!bar) { bar = document.createElement("div"); bar.id = "b-missbar"; root.appendChild(bar);
      bar.addEventListener("click", function (e) { if (e.target.closest("[data-mb=rm]")) removeTiles(B.tiles.filter(function (t) { return t.path && missing[t.path]; })); else if (e.target.closest("[data-mb=x]")) { bar._closed = B.tiles.filter(function (t) { return t.path && missing[t.path]; }).length; bar.hidden = true; } }); }
    bar.hidden = !n || bar._closed === n;
    bar.innerHTML = n + " picture" + (n === 1 ? " is" : "s are") + ' missing (the file was moved or deleted) <button type="button" data-mb="rm">Remove ' + (n === 1 ? "it" : "them") + '</button><button type="button" data-mb="x" title="Hide">✕</button>';
  }
  function findIt(t) {
    call("studio_pick_path").then(function (p) {
      if (!p) return;
      call("studio_image", p).then(function (info) {
        if (!info) return; snap();
        var old = t.path; t.path = info.path; t.name = info.name; t.w = info.w; t.h = info.h; delete thumbs[old]; delete missing[old];
        lastHTML = null; save(); render(); VS().toast("Found: " + VS().short(info.name));
      });
    });
  }

  // ---------------------------------------------------------------- render

  function liveInfo() {
    var S = VS().S, src = S.create.liveSrc || (S.create.src && S.create.src.live ? S.create.src : null);
    return { on: !!(S.live && S.live.on && src), src: src, doc: S.live && S.live.doc, state: S.live && S.live.state, msg: S.live && S.live.msg };
  }

  // The Live tile (Nov 2026): hangs below the Photoshop bar ("always on top", pinned) or sits on the
  // board like any tile (unpinned); the bar's arrow folds it away. Only there while a file is linked.
  var psAsked = false;
  function livePinned() { return true; }      // always on top, below the bar (Nov 2026: no pin)
  function liveOpen() { return B.liveOpen !== false; }
  function liveInWorld() { return liveInfo().on && liveOpen() && !livePinned(); }
  function liveCard(t, sel, float) {
    var L = liveInfo();
    return '<div class="b-tile b-live on' + (float ? " b-float" : "") + sel + '" data-id="live"' +
      (float ? "" : ' style="left:' + t.x + "px;top:" + t.y + "px;width:" + W + 'px"') + ">" +
      '<div class="b-h"><span><i class="b-dot"></i>Live' + (L.doc ? " · " + esc(L.doc) : "") + "</span></div>" +
      '<div class="b-pic"><img src="' + L.src.preview + '" alt=""></div></div>';
  }
  function psBar() {
    if (!root) return;
    var L = liveInfo(), act = root.querySelector("#b-psact"), msg = root.querySelector("#b-psmsg"), fl = root.querySelector("#b-livefloat");
    if (!act) return;
    var a = L.on ? '<button type="button" class="b-fold' + (liveOpen() ? " open" : "") + '" data-b="livefold" title="' + (liveOpen() ? "Hide" : "Show") + ' the live file">' +
      '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>' :
      '<button type="button" class="b-psconnect" data-b="connect">Connect</button>';
    if (act.innerHTML !== a) act.innerHTML = a;
    if (L.on) psAsked = false;
    var m = !L.on && psAsked ? (L.msg || "Open the file you want to work on in Photoshop or Affinity") : "";
    msg.hidden = !m; if (msg.textContent !== m) msg.textContent = m;
    var f = L.on && liveOpen() && livePinned() ? liveCard(live(), B.sel === "live" ? " sel" : "", true) : "";
    if (fl.getAttribute("data-h") !== f) { fl.setAttribute("data-h", f); fl.innerHTML = f; }
  }

  // Several tiles picked together (Ctrl or Shift click, up to 4): numbered in the order picked.
  var multi = [];
  // Dec 2026 (11th): a tiny number on a tile = how many pictures were made from it (seen only above 100% zoom)
  var MADE = {}, madeQ = [], madeT = 0;
  function wantMade(p) {
    MADE[p] = 0; madeQ.push(p); clearTimeout(madeT);
    madeT = setTimeout(function () {
      var a = VS().api(), list = madeQ.splice(0); if (!a || !a.studio_result_counts) return;
      a.studio_result_counts(list).then(function (r) { var ch = false; Object.keys(r || {}).forEach(function (k) { if (r[k] && MADE[k] !== r[k]) { MADE[k] = r[k]; ch = true; } }); if (ch) { lastHTML = null; render(); } });
    }, 300);
  }
  function madeAgain() { Object.keys(MADE).forEach(function (k) { delete MADE[k]; }); lastHTML = null; render(); }
  function tileHTML(t) {
    if (t.inStack) return "";                  // Dec 2026: a picture inside a stack shows only through the stack
    if (t.kind === "frame") {
      var fb = frameBox(t);
      return '<div class="b-frame" data-fid="' + t.id + '" style="left:' + t.x + "px;top:" + t.y + "px;width:" + fb.w + "px;height:" + fb.h + 'px">' +
        '<div class="b-fh" data-fid="' + t.id + '">' + esc(t.title || "") + "</div></div>";
    }
    var mi = multi.indexOf(t.id), sel = (t.id === B.sel && !multi.length ? " sel" : "") + (mi >= 0 ? " msel" : "");
    var badge = mi >= 0 ? '<b class="b-no">' + (mi + 1) + "</b>" : "";

    if (t.vwait) {                           // a video being made: the start frame, dimmed, with its progress (Dec 2026)
      return '<div class="b-tile b-up b-vwait" data-up="' + t.id + '" style="left:' + t.x + "px;top:" + t.y + "px;width:" + tileW(t) + 'px">' +
        '<div class="b-h"><span>' + esc(t.name || "Video") + "</span><small>" + (t.failed ? "Failed" : "Making video · " + Math.round((t.frac || 0) * 100) + "%") + "</small></div>" +
        '<div class="b-pic" style="height:' + shape(t)[1] + 'px">' + (t.thumb ? '<img src="' + t.thumb + '" alt="" draggable="false">' : "") + '<span class="bv-spin"></span></div>' +
        '<div class="b-upbox"><div class="b-upbar"><i style="width:' + Math.round((t.frac || 0) * 100) + '%"></i></div></div></div>';
    }
    if (t.kind === "upload" && t.thumb) {   // Dec 2026: a dropped picture shows at once, a thin line while it's kept
      return '<div class="b-tile b-up b-upnow" data-up="' + t.id + '" style="left:' + t.x + "px;top:" + t.y + "px;width:" + tileW(t) + 'px">' +
        '<div class="b-h"><span>' + esc(VS().short(t.name || "Picture")) + "</span><small>" + (t.failed ? "Couldn't add" : t.w ? t.w + " × " + t.h : "") + "</small></div>" +
        '<div class="b-pic" style="height:' + shape(t)[1] + 'px"><img src="' + t.thumb + '" alt=""></div><i class="b-upline' + (t.failed ? " bad" : "") + '"></i></div>';
    }
    if (t.kind === "upload") {               // where a picture being added will appear
      var known = typeof t.frac === "number";
      return '<div class="b-tile b-up" data-up="' + t.id + '" style="left:' + t.x + "px;top:" + t.y + "px;width:" + W + 'px">' +
        '<div class="b-h"><span>' + esc(VS().short(t.name || "Picture")) + "</span><small>" + (t.failed ? "Couldn't add" : "Adding…") + "</small></div>" +
        '<div class="b-upbox"><div class="b-upbar' + (known ? "" : " creep") + (t.failed ? " bad" : "") + '"><i style="' + (known ? "width:" + Math.round(t.frac * 100) + "%" : "") + '"></i></div></div></div>';
    }
    var l3 = t.path && LOAD3D[t.path];
    if (l3 != null && t.kind !== "upload" && !t.video) {      // a 3D model still loading (also after you leave Focus view)
      var base3 = '<div class="b-l3d"><small>Loading 3D · ' + Math.round(l3 * 100) + '%</small><div class="b-upbar"><i style="width:' + Math.round(l3 * 100) + '%"></i></div></div>';
      t._l3 = base3;
    } else if (t._l3) delete t._l3;
    if (t.kind === "live") return liveInWorld() ? liveCard(t, sel, false) : "";   // or below the bar, or folded away
    var th = thumbs[t.path];
    if (th === undefined) { thumbs[t.path] = null; call("studio_thumb", t.path).then(function (d) { thumbs[t.path] = d || "missing"; render(); }); }
    if (th === "missing" && t.path) missing[t.path] = 1;
    var miss = t.path && missing[t.path] ? '<div class="b-miss"><b>File missing</b><small>It was moved or deleted</small><span><button type="button" data-miss="find" data-mid="' + t.id + '">Find it</button><button type="button" data-miss="rm" data-mid="' + t.id + '">Remove</button></span></div>' : "";
    var pic = th && th !== "missing" ? '<div class="b-pic"><img data-p="' + esc(t.path) + '" src="' + th + '" alt=""></div>' : '<div class="b-empty">' + (th === "missing" ? "File moved or deleted" : "") + "</div>";
    if (t.path && MADE[t.path] > 0) pic = pic.replace('<div class="b-pic">', '<div class="b-pic"><b class="b-made" title="' + MADE[t.path] + ' made from this in Focus view">' + MADE[t.path] + "</b>");
    else if (t.path && MADE[t.path] === undefined) wantMade(t.path);
    pic = pic.replace('class="b-pic"', 'class="b-pic" style="height:' + shape(t)[1] + 'px"').replace('class="b-empty"', 'class="b-empty" style="height:' + shape(t)[1] + 'px"');
    var dim = t.w ? '<i class="e-m">' + t.w + " × " + t.h + "</i>" : "";   // Dec 2026: the size shows when the tile is picked
    var inf = !t.info ? (dim ? '<div class="b-info">' + dim + "</div>" : "") : '<div class="b-info"><b>' + esc(t.info.what || "") + '</b><i class="e-' + esc(t.info.eng || "local") + '">' + esc({ standard: "Standard", pro: "Pro" }[t.info.eng] || "Local") + "</i>" + (t.info.model && !t.video ? '<i class="e-m">' + esc(t.info.model) + "</i>" : "") + dim +
      (t.info.text ? "<span>" + esc(t.info.text.length > 140 ? t.info.text.slice(0, 140) + "…" : t.info.text) + "</span>" : "") + "</div>";
    var stk = stackOf(t), ic = t.path && !t.video ? '<span class="b-ic"><button type="button" data-star="' + t.id + '" class="' + (t.star ? "on" : "") + '" title="Star">' + (t.star ? "★" : "☆") + '</button><button type="button" data-dl="' + t.id + '" title="Download">⤓</button></span>' : "";
    if (stk.length) pic = pic.replace('<img ', '<span class="b-stc">⧉ ' + (stk.length + 1) + "</span><img ");
    return '<div class="b-tile' + sel + (t.star ? " star" : "") + (stk.length ? " stack" : "") + '" data-id="' + t.id + '" style="left:' + t.x + "px;top:" + t.y + "px;width:" + tileW(t) + 'px">' +
      '<div class="b-h"><span>' + esc(stk.length ? (t.info && t.info.what ? t.info.what : VS().short(t.name || "")) + " · " + (stk.length + 1) + " pictures" : VS().short(t.name || "")) + "</span>" + (ic || "<small>" + (t.video ? "video" : "") + "</small>") + "</div>" + pic + (t._l3 || "") + (t.video ? '<span class="b-play" title="Double-click to play">▶</span>' : "") + (t.model || / · 3D( \d+)?\.png$/.test(t.path || "") ? '<span class="b-3d" title="3D model · double-click to turn it">3D</span>' : "") + miss + badge + inf +
      (t.path && !t.video ? '<button type="button" class="b-port" data-port="' + t.id + '" title="Drag out for Refine, Relight, Variations, New View, Make 3D, Upscale"><svg viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg></button>' : "") + "</div>";
  }

  function linksSVG() {
    var d = "";
    B.tiles.forEach(function (t) {
      // Dec 2026 (11th): no dashed lines from a picture to what was made from it, wherever it was made
      // (Focus view / Create results drew them again). Only tool windows have lines, to their pictures.
      return;
      if (t.via || t.inStack) return;      // pictures a tool window made: no line out of the window (Nov 30 2026: confusing once its inputs change)
      var p = t.from && byId(t.from); if (!p || (p.kind === "live" && !liveInWorld())) return;
      var x1 = p.x + tileW(p), y1 = p.y + tileH(p) / 2, x2 = t.x, y2 = t.y + tileH(t) / 2, mx = (x1 + x2) / 2;
      d += '<path d="M' + x1 + " " + y1 + " C" + mx + " " + y1 + "," + mx + " " + y2 + "," + x2 + " " + y2 + '"/>';
    });
    return d + nodeLinks() + (portDrag && portDrag.moved ? portDrag.path : "");
  }

  var lastHTML = null, portDrag = null;
  function render() {
    if (!root || !loaded) return;
    setTimeout(missingBar, 0);
    ensureLive();
    var h = B.tiles.map(tileHTML).join("");
    if (h !== lastHTML) {
      lastHTML = h;
      world.querySelectorAll(".b-tile,.b-frame").forEach(function (n) { n.remove(); });
      world.insertAdjacentHTML("beforeend", h);
    }
    renderNodes();
    svgEl.innerHTML = linksSVG();
    if (pendingShow && root.querySelector("#b-cv").getBoundingClientRect().width) { var ps = pendingShow; pendingShow = null; show(ps); }
    var L = liveInfo(), dot = root.querySelector("#b-tdot"); if (dot) dot.className = "b-tdot" + (L.on ? " on" : "");
    psBar();
    groupBar();
    applyView();
    root.querySelector("#b-hint").hidden = B.tiles.length > 1;
  }

  function groupBar() {
    var g = root.querySelector("#b-group");
    if (multi.length < 2) { g.hidden = true; return; }
    g.hidden = false;
    var few = multi.length <= 4, off = few ? "" : " disabled title=\"Up to 4 pictures\"";
    var h = "<b>" + multi.length + ' selected</b><button type="button" data-g="mix"' + off + '>✎ Refine together<small>Q · 1 main, others to take from</small></button>' +
      '<button type="button" data-g="compare"' + off + '>⇆ Compare</button><button type="button" data-g="remove" title="Remove from the board (Delete). The files stay.">Remove</button>' +
      '<button type="button" data-g="clear" title="Deselect (Esc)">×</button>';
    if (g.getAttribute("data-h") !== h) { g.innerHTML = h; g.setAttribute("data-h", h); }
  }
  function clearMulti() { if (multi.length) { multi = []; lastHTML = null; render(); } }
  function groupAction(a) {
    var tiles = multi.map(byId).filter(Boolean);
    if (a === "clear") { clearMulti(); return; }
    if (a === "remove") { removeTiles(tiles); return; }
    if (a === "stack") { makeStack(tiles); return; }
    if (a === "star") { var all = tiles.every(function (k) { return k.star; }); tiles.forEach(function (k) { k.star = !all; }); save(); lastHTML = null; render(); return; }
    if (a === "dl") { download(tiles); return; }
    if (a === "exp") { exportMenu(); return; }
    if (tiles.length > 4) { VS().toast("Up to 4 pictures for this"); return; }
    if (a === "compare") { look(tiles); return; }
    if (a === "mix" || a === "create") mixNode(tiles);
  }
  // ---------------------------------------------------------------- stacks, stars, downloads (Dec 2026)
  function stackOf(t) { return (t.stack || []).map(byId).filter(Boolean); }
  function makeStack(tiles) {
    tiles = tiles.filter(function (k) { return k.path && !k.video && k.kind !== "live"; });
    if (tiles.length < 2) { VS().toast("Pick 2 or more pictures to stack"); return; }
    snap();
    var top = tiles[0], rest = [];
    tiles.forEach(function (k) { k.pre = { x: k.x, y: k.y }; });     // where each was, for Unstack
    tiles.forEach(function (k) { if (k === top) return; rest.push(k.id); stackOf(k).forEach(function (m) { rest.push(m.id); }); k.stack = null; });
    top.stack = stackOf(top).map(function (m) { return m.id; }).concat(rest);
    top.stack.forEach(function (id) { var m = byId(id); if (m) m.inStack = top.id; });
    multi = []; B.sel = top.id; save(); lastHTML = null; render();
  }
  function unstack(t) {
    var ms = stackOf(t); if (!ms.length) return; snap();
    // Back where they were (rows of 4 as they came); if a spot is taken now, rows of 4 from the stack
    var all = [t].concat(ms), others = B.tiles.filter(function (k) { return !k.inStack && all.indexOf(k) < 0 && k.kind !== "frame" && k.kind !== "live"; });
    var free = function (x, y, k) { return !others.some(function (o) { return o.x < x + tileW(k) && x < o.x + tileW(o) && o.y < y + tileH(k) && y < o.y + tileH(o); }); };
    var ok = all.every(function (k) { return k.pre && free(k.pre.x, k.pre.y, k); });
    var w = tileW(t) + 30, h = Math.max.apply(null, all.map(function (k) { return tileH(k); })) + 60;
    all.forEach(function (m, i) {
      m.inStack = null;
      if (ok) { m.x = m.pre.x; m.y = m.pre.y; } else { m.x = t.x + (i % 4) * w; m.y = t.y + Math.floor(i / 4) * h; }
      m.pre = null;
    });
    t.stack = null; save(); lastHTML = null; render();
  }
  function download(tiles) {
    var ps = tiles.map(function (k) { return k.path; }).filter(Boolean); if (!ps.length) return;
    if (ps.length === 1) call("studio_save_copy", ps[0]).then(function (r) { if (r) VS().toast("Saved " + r); });
    else call("studio_save_copies", ps).then(function (r) { if (r) VS().toast("Saved " + r.n + " pictures in " + r.dir); });
  }
  // The stack opens as a big deck: pictures fill the screen, → / ← flip, double-click opens Focus, Esc or a click outside closes.
  var deck = null;
  function deckOpen(t, list0) {
    var list = list0 || [t].concat(stackOf(t)); deck = { top: t, list: list, i: 0, look: !!list0 };
    var el = document.createElement("div"); el.className = "b-deck"; el.id = "b-deck";
    document.body.appendChild(el); deckDraw();
    el.addEventListener("pointerdown", function (e) {
      var sg = e.target.closest("[data-look]"); if (sg) { var L0 = deck.list.slice(deck.i).concat(deck.list.slice(0, deck.i)); setLook(sg.getAttribute("data-look"), L0); return; }
      if (!e.target.closest(".bd-card,.bd-ic")) { deckClose(); return; }
      var st = e.target.closest("[data-dstar]"); if (st) { var k = deck.list[deck.i]; k.star = !k.star; save(); lastHTML = null; render(); deckDraw(); return; }
      if (e.target.closest("[data-ddl]")) { download([deck.list[deck.i]]); return; }
      if (e.target.closest(".bd-card.front")) deckGo(1);
    });
    el.addEventListener("dblclick", function (e) { if (e.target.closest(".bd-card")) { var k = deck.list[deck.i]; deckClose(); open(k); } });
  }
  function deckClose() { var el = document.getElementById("b-deck"); if (el) el.remove(); deck = null; }
  function deckGo(d) { if (!deck) return; deck.dir = d; deck.i = (deck.i + d + deck.list.length) % deck.list.length; deckDraw(); }
  function deckDraw() {
    var el = document.getElementById("b-deck"); if (!el || !deck) return;
    var n = deck.list.length, cw = Math.min(window.innerWidth * 0.78, (window.innerHeight - 150) * 1.6), h = "";
    for (var j = n - 1; j >= 0; j--) {
      var k = deck.list[(deck.i + j) % n], th = thumbs[k.path], ar = k.w && k.h ? k.h / k.w : 0.56, d = Math.min(j, 4);
      h += '<div class="bd-card' + (j === 0 ? " front" : "") + (k.star ? " star" : "") + '" style="width:' + cw + "px;height:" + Math.min(cw * ar, window.innerHeight - 150) + "px;transform:translate(-50%,-50%) translate(" + (-d * 34) + "px," + (-d * 14) + "px) rotate(" + (-d * 4) + "deg) scale(" + (1 - d * 0.03) + ");z-index:" + (50 - j) + ";opacity:" + (j > 4 ? 0 : 1) + '">' +
        (th && th !== "missing" ? '<img src="' + th + '" alt="" draggable="false" data-dp="' + esc(k.path) + '">' : "") + "</div>";
    }
    var c = deck.list[deck.i];
    h += '<div class="bd-ic"><button type="button" data-dstar class="' + (c.star ? "on" : "") + '" title="Star">' + (c.star ? "★" : "☆") + '</button><button type="button" data-ddl title="Download">⤓</button></div>' +
      '<div class="bd-cap">' + esc((c.info && c.info.what) || VS().short(c.name || "")) + " · " + (deck.i + 1) + " of " + n + '<small>← → to flip · double-click for Focus · Space or Esc to close</small></div>' +
      (deck.look && n > 1 ? lookSeg("pile") : "");
    el.innerHTML = h;
    var f = el.querySelector(".bd-card.front img");      // the full picture for the front card
    if (f) call("studio_image_shown", c.path).then(function (info) { if (info && info.preview && deck && deck.list[deck.i] === c) { var g = el.querySelector(".bd-card.front img"); if (g) g.src = info.preview; } });
    var fr = el.querySelector(".bd-card.front"); if (fr && deck.dir) { fr.classList.add(deck.dir > 0 ? "in-r" : "in-l"); deck.dir = 0; }
  }
  document.addEventListener("keydown", function (e) {
    if (!deck) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); deckClose(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); deckGo(1); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); deckGo(-1); }
  }, true);
  // Undo for removals (Ctrl/Cmd Z): the board as it was just before.
  var undoStack = [], redoStack = [];
  function cur() { return JSON.stringify({ tiles: B.tiles, nodes: B.nodes || [] }); }
  function snap() { undoStack.push(cur()); redoStack = []; if (undoStack.length > 30) undoStack.shift(); }
  function redo() {
    var u = redoStack.pop(); if (!u) { VS().toast("Nothing to redo"); return; }
    undoStack.push(cur()); var o = JSON.parse(u); B.tiles = o.tiles; B.nodes = o.nodes; multi = []; lastHTML = null; save(); render(); VS().toast("Redone");
  }
  function undo() {
    var u = undoStack.pop(); if (!u) { VS().toast("Nothing to undo"); return; }
    redoStack.push(cur());
    var o = JSON.parse(u); B.tiles = o.tiles; B.nodes = o.nodes; multi = []; lastHTML = null; save(); render(); VS().toast("Undone");
  }
  function removeTiles(tiles, noSnap) {
    var ids = tiles.filter(function (t) { return t.kind !== "live"; }).map(function (t) { return t.id; });
    if (!ids.length) return;
    if (!noSnap) snap();
    B.tiles.forEach(function (k) { if (ids.indexOf(k.from) >= 0) { var p = byId(k.from); k.from = p && p.from || null; } });
    B.tiles = B.tiles.filter(function (k) { return ids.indexOf(k.id) < 0; });
    multi = []; if (ids.indexOf(B.sel) >= 0) B.sel = null;
    lastHTML = null; save(); render();
    VS().toast((ids.length > 1 ? "Removed " + ids.length : "Removed") + " · Ctrl Z brings it back");
  }

  // ---------------------------------------------------------------- mix
  // Up to 4 pictures: one is the main one (worked on), the others give one thing each.
  // Mix (Dec 2026): a Refine window on the board with every picked picture wired in (@1 is worked on,
  // the others give materials, light…), so the lines show and it sits on the board like the other tools.
  function mixNode(tiles, x, y) {
    tiles = tiles.filter(function (t) { return t && t.path && t.kind !== "live"; }).slice(0, 4);
    if (!tiles.length) { VS().toast("Pick a picture to mix"); return null; }
    if (x == null) { x = -1e9; y = 1e9; tiles.forEach(function (t) { x = Math.max(x, t.x + tileW(t)); y = Math.min(y, t.y); }); x += 90; }
    var n = nodeOpen("refine", tiles[0], x, y);
    n.ins = tiles.map(function (t) { return t.id; }); n.from = n.ins[0]; n.mix = true;
    n.text = tiles.length < 2 ? "" : "Keep @1. Take " + (tiles.length > 2 ? "the materials & colours of @2 and the light of @3" : "the materials & colours of @2") + ".";
    multi = []; save(); lastHTML = null; render();
    return n;
  }
  function compare(tiles) {
    var old = document.getElementById("b-compare"); if (old) old.remove();
    var el = document.createElement("div"); el.id = "b-compare"; el.className = "b-compare";
    el.innerHTML = '<button type="button" class="x" title="Close (Esc)">×</button>' + (tiles.length > 1 ? lookSeg("side") : "") + '<div class="row">' + tiles.map(function (t, i) {
      var th = thumbs[t.path];
      return '<figure><img alt="" data-p="' + esc(t.path) + '" src="' + (th && th !== "missing" ? th : "") + '"><figcaption><b>' + (i + 1) + "</b><span title=\"" + esc(t.name || "") + "\">" + esc(VS().short(t.name || "")) + "</span></figcaption></figure>";
    }).join("") + "</div>";
    el.style.setProperty("--cols", Math.min(4, tiles.length)); if (tiles.length > 4) el.classList.add("many");
    document.body.appendChild(el);
    // Full pictures, not the board's small ones.
    tiles.forEach(function (t) { call("studio_image_shown", t.path).then(function (info) { var im = el.querySelector('img[data-p="' + CSS.escape(t.path) + '"]'); if (im && info && info.preview) im.src = info.preview; }); });
    el.addEventListener("click", function (e) { var sg = e.target.closest("[data-look]"); if (sg) { setLook(sg.getAttribute("data-look"), tiles); return; } if (e.target === el || e.target.closest(".x")) el.remove(); });
  }
  // Dec 2026: the picked pictures side by side or as a pile of cards; the last choice is kept
  function lookSeg(on) { return '<div class="b-lookseg"><button type="button" data-look="side" class="' + (on === "side" ? "on" : "") + '">▥ Side by side</button><button type="button" data-look="pile" class="' + (on === "pile" ? "on" : "") + '">❏ Pile</button></div>'; }
  function lookMode() { try { return localStorage.getItem("vs.look") || "side"; } catch (e) { return "side"; } }
  function closeLook() { var c = document.getElementById("b-compare"); if (c) c.remove(); if (deck) deckClose(); }
  function look(tiles, mode) { mode = mode || (tiles.length > 1 ? lookMode() : "pile"); closeLook(); if (mode === "pile") deckOpen(tiles[0], tiles); else compare(tiles); }
  function setLook(mode, tiles) { try { localStorage.setItem("vs.look", mode); } catch (e) {} look(tiles, mode); }
  // Dec 2026: where the world's 0,0 is on screen, measured from the world itself
  function org() { var cv = root.querySelector("#b-cv"), r = cv.getBoundingClientRect(), w = world, x = r.left, y = r.top;
    if (w && w.offsetParent) { var wr = w.getBoundingClientRect(), t = getComputedStyle(w).transform;
      var m = t && t !== "none" ? new DOMMatrixReadOnly(t) : null;
      // the world's own box (untransformed) starts at its offset inside the canvas
      x = r.left + w.offsetLeft + cv.clientLeft - cv.scrollLeft; y = r.top + w.offsetTop + cv.clientTop - cv.scrollTop; }
    return { left: x, top: y }; }
  function applyView() {
    var v = B.view;
    world.style.transform = "translate(" + v.x + "px," + v.y + "px) scale(" + v.z + ")";
    var cv = root.querySelector("#b-cv");
    cv.style.backgroundSize = (22 * v.z) + "px " + (22 * v.z) + "px";
    cv.style.backgroundPosition = v.x + "px " + v.y + "px";
    root.querySelector("#b-zoom").textContent = Math.round(v.z * 100) + "%";
    root.classList.toggle("b-zin", v.z > 1.001);
    if (menu && !menu.hidden && (menu.vx !== v.x || menu.vy !== v.y || menu.vz !== v.z)) menu.hidden = true;     // a right-click menu doesn't float off its picture
    if (acts && acts.x != null) {        // the tool list stays at the end of its line
      var ael = root.querySelector("#b-acts");
      if (ael && !ael.hidden) { ael.style.left = Math.round(v.x + acts.x * v.z) + "px"; ael.style.top = Math.round(v.y + acts.y * v.z - 20 * v.z) + "px"; ael.style.transform = "scale(" + Math.max(0.45, v.z) + ")"; }
    }
    // sharp zoom: tiles shown bigger than their small preview get the on-screen part from the full picture
    if (VS().sharpen) root.querySelectorAll(".b-pic > img[data-p]:not(.s-sharp)").forEach(function (im) { VS().sharpen(im.parentNode, im.getAttribute("data-p"), 0, 0, im, true); });
  }

  // ---------------------------------------------------------------- tiles

  function place(t, from, at) {     // at: a spot on the board (a drop) to start from
    // Freeform: a new picture goes into free space to the right of what's there (a result
    // next to what it was made from), loosely scattered rather than in a line or a column.
    var p = from && byId(from);
    var v = B.view, cv = root && root.querySelector("#b-cv"), r = cv ? cv.getBoundingClientRect() : { width: 1200, height: 800 };
    var vx0 = -v.x / v.z, vy0 = -v.y / v.z, vx1 = vx0 + r.width / v.z, vy1 = vy0 + r.height / v.z;
    var s = B.sel && byId(B.sel), lv = liveInWorld() && live(), minX = lv ? lv.x + W + GAP_X : -1e9;
    var tx, ty;
    if (at) { tx = Math.round(at.x - tileW(t) / 2); ty = Math.round(at.y - tileH(t) / 2); }
    else if (p) { tx = p.x + tileW(p) + GAP_X; ty = p.y; }
    else if (s && userSel && s !== t && s.kind !== "frame" && s.x < vx1 && s.x + tileW(s) > vx0 && s.y < vy1 && s.y + tileH(s) > vy0) { tx = s.x + tileW(s) + GAP_X; ty = s.y; }
    else { tx = Math.round((vx0 + vx1) / 2 - tileW(t) / 2); ty = Math.round((vy0 + vy1) / 2 - tileH(t) / 2); }   // where you look
    var sx = Math.max(W, tileW(t)) + GAP_X, sy = tileH(t) + GAP_Y, best = null;
    // Dec 2026: tool windows count too (their real size), so a new picture never lands under one
    var boxes = (B.nodes || []).map(function (n) { var el = root && root.querySelector('.b-node[data-nid="' + n.id + '"]'); return [n.x, n.y, el ? el.offsetWidth : NODE_W, el ? el.offsetHeight : 420]; });
    function free(x, y) {
      var w = tileW(t), h = tileH(t);
      return x >= minX && !B.tiles.some(function (k) { return k !== t && k.kind !== "frame" && k.x < x + w + 30 && k.x + tileW(k) + 30 > x && k.y < y + h + 30 && k.y + tileH(k) + 30 > y; }) &&
        !boxes.some(function (b) { return b[0] < x + w + 30 && b[0] + b[2] + 30 > x && b[1] < y + h + 30 && b[1] + b[3] + 30 > y; });
    }
    for (var rr = 0; rr < 30 && (!best || rr < 3); rr++) {      // weigh the nearby spots too, not just the first free one
      for (var i = -rr; i <= rr; i++) for (var j = -rr; j <= rr; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== rr) continue;
        var x = tx + i * sx, y = ty + j * sy;
        if (!free(x, y)) continue;
        // nearest free spot, a bit to the right rather than the left, picked loosely: scattered, not a line
        var d = at ? Math.hypot(i * sx, j * sy) + Math.random() * sx * 0.3      // a drop: simply the nearest free space
          : (p && i < 0 ? 1e6 : 0) + Math.abs(i) * sx * (i < 0 ? 1.6 : 0.8) + Math.abs(j) * sy * 1.3 + Math.random() * sx * 0.9;
        if (!best || d < best[2]) best = [x, y, d];
      }
    }
    t.x = best ? best[0] : tx; t.y = best ? best[1] : ty;
    // a little loose, like pictures put down by hand
    var jx = Math.round((Math.random() - 0.5) * 60), jy = Math.round((Math.random() - 0.5) * 70);
    if (free(t.x + jx, t.y + jy)) { t.x += jx; t.y += jy; }
  }
  // Keep a new picture in view.
  var pendingShow = null;
  function show(t) {
    var cv = root && root.querySelector("#b-cv"); if (!cv) return;
    var r = cv.getBoundingClientRect(), v = B.view, sx = t.x * v.z + v.x, sy = t.y * v.z + v.y;
    if (!r.width) { pendingShow = t; return; }          // the board isn't on screen: bring it into view when it is
    if (sx < 0 || sy < 64 || sx + tileW(t) * v.z > r.width || sy + tileH(t) * v.z > r.height) {      // 64: below the project bar
      v.x = r.width / 2 - (t.x + tileW(t) / 2) * v.z; v.y = r.height / 2 - (t.y + tileH(t) / 2) * v.z; applyView();
    }
  }

  // ---------------------------------------------------------------- the 3D frame
  // Views made in 3D gather in a frame named "3D", in rows, joined to their picture.
  var F3D = "f3d", FPAD = 40, FCOLS = 3;
  function frame3d() {
    var f = byId(F3D);
    if (!f) {
      var xs = B.tiles.map(function (k) { return k.x + tileW(k); }), ys = B.tiles.map(function (k) { return k.y; });
      f = { id: F3D, kind: "frame", title: "3D", x: (xs.length ? Math.max.apply(null, xs) : 0) + GAP_X * 2, y: ys.length ? Math.min.apply(null, ys) : 0 };
      B.tiles.push(f);
    }
    return f;
  }
  function frameBox(f) {
    var kids = B.tiles.filter(function (k) { return k.frame === f.id; });
    var n = Math.max(1, kids.length), cols = Math.min(FCOLS, n), rows = Math.ceil(n / FCOLS);
    return { w: FPAD * 2 + cols * W + (cols - 1) * GAP_X, h: FPAD + 34 + rows * tileH() + (rows - 1) * GAP_Y + FPAD };
  }

  function add(info, from) {
    if (!info) return null;
    var t = { id: uid(), kind: from ? "result" : "image", path: info.path, name: info.name, w: info.w, h: info.h,
              from: from || null, made: Date.now(), info: info.info || null };
    place(t, from);
    if (info.preview) thumbs[t.path] = info.preview;
    B.tiles.push(t);
    if (!from) { B.sel = t.id; save(); render(); show(t); }      // a picture you add is shown; a result made in the background doesn't move the view
    else { save(); render(); }
    return t;
  }

  function addImages(list) { (list || []).forEach(function (i) { add(i, null); }); }

  // ---------------------------------------------------------------- adding, with a placeholder
  // A picture being added shows at once as an outlined tile with a bar, where it will land;
  // when it is read, the real tile takes that same spot (Nov 2026).
  var ups = {}; var osDrop = null, dropAt = null;
  // dropped pictures: at the drop spot, or the nearest free space around it (no overlaps), loosely
  function placeDrop(t) {
    if (!dropAt || Date.now() - dropAt.at > 15000) { place(t, null); return; }
    place(t, null, dropAt);
  }
  // Pictures dropped from the computer: shown straight away from the browser's own copy.
  var early = [];
  document.addEventListener("drop", function (e) {
    if (!root || !VS() || VS().S.page !== "board" || !e.dataTransfer) return;
    // where it was dropped (Dec 2026: pictures used to land on the right whatever the spot)
    var v = B.view, rr = org();
    dropAt = { x: (e.clientX - rr.left - v.x) / v.z, y: (e.clientY - rr.top - v.y) / v.z, at: Date.now(), n: 0 };
    var fl = [].slice.call(e.dataTransfer.files || [], 0, 20);
    if (!fl.length) {        // Mac (Dec 2026): the app's window can hide the files from the page; show one loading tile per item anyway
      var nItems = Math.max(1, Math.min(20, (e.dataTransfer.items && e.dataTransfer.items.length) || 1));
      for (var q = 0; q < nItems; q++) (function () {
        var ta = { id: uid(), kind: "upload", name: "", made: Date.now(), early: true, anon: true };
        early.push(ta); placeDrop(ta); B.tiles.push(ta);
        setTimeout(function () { var i = early.indexOf(ta); if (i >= 0) { early.splice(i, 1); B.tiles = B.tiles.filter(function (k) { return k !== ta; }); render(); } }, 30000);
      })();
      render(); return;
    }
    fl.forEach(function (f) {
      if (/\.(glb|gltf|obj|fbx|stl|blend)$/i.test(f.name)) {      // Dec 2026: a 3D file: the loading tile shows at once, its bar follows the copy
        var t3 = { id: uid(), kind: "upload", name: f.name, made: Date.now(), early: true, frac: 0 };
        early.push(t3); placeDrop(t3); B.tiles.push(t3);
        setTimeout(function () { var i = early.indexOf(t3); if (i >= 0) { early.splice(i, 1); B.tiles = B.tiles.filter(function (k) { return k !== t3; }); render(); } }, 600000);
        return;
      }
      if (!(/^image\//.test(f.type) || /\.(png|jpe?g|webp|heic|tiff?|bmp|gif)$/i.test(f.name)) || /photoshop|psd/.test(f.type)) return;
      var t = { id: uid(), kind: "upload", name: f.name, made: Date.now(), early: true };
      early.push(t);
      placeDrop(t); B.tiles.push(t);           // Dec 2026: the loading tile shows at once, the picture fills in when read
      setTimeout(function () { var i = early.indexOf(t); if (i >= 0) { early.splice(i, 1); B.tiles = B.tiles.filter(function (k) { return k !== t; }); render(); } }, 30000);
      var url = URL.createObjectURL(f), im = new Image();
      im.onload = function () {
        var k = Math.min(1, 640 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        t.thumb = c.toDataURL("image/jpeg", 0.85); t.w = im.naturalWidth; t.h = im.naturalHeight;
        if (B.tiles.indexOf(t) < 0 && t.kind === "upload") { placeDrop(t); B.tiles.push(t); }
        render();
      };
      im.src = url;
    });
    render();
  }, true);
  function upStart(token, names) {
    names = names && names.length ? names : [""];
    if (ups[token]) return;
    ups[token] = names.map(function (n) {
      for (var j = 0; j < early.length; j++) if (early[j].name === n) { var e0 = early.splice(j, 1)[0]; if (B.tiles.indexOf(e0) < 0) { placeDrop(e0); B.tiles.push(e0); } return e0; }
      for (var j2 = 0; j2 < early.length; j2++) if (early[j2].anon || (n && early[j2].name && n.split(/[\\/]/).pop() === early[j2].name)) { var e1 = early.splice(j2, 1)[0]; e1.name = n; e1.anon = false; if (B.tiles.indexOf(e1) < 0) { placeDrop(e1); B.tiles.push(e1); } return e1; }
      var t = { id: uid(), kind: "upload", name: n, made: Date.now() };
      placeDrop(t); B.tiles.push(t);
      return t;
    });
    render();
  }
  function upProgress(token, frac) {
    (ups[token] || []).forEach(function (t) { t.frac = Math.max(0, Math.min(1, frac)); });
    render();
  }
  function upDone(token, infos) {
    var hold = ups[token] || []; delete ups[token];
    early.filter(function (k) { return k.anon; }).forEach(function (k) { early.splice(early.indexOf(k), 1); B.tiles = B.tiles.filter(function (x) { return x !== k; }); });
    infos = (infos || []).filter(Boolean);
    var dz = osDrop && osDrop.zone, dn = osDrop && Date.now() - osDrop.at < 8000 && nodeById(osDrop.nid); osDrop = null;
    var toIns = dn && MULTI[dn.kind] && dz === "ins" ? dn : null;      // dropped on Pictures: new tiles, connected as @n
    if (toIns) dn = null;
    if (dn && MULTI[dn.kind] && infos.length) {       // dropped on a tool window: references there, not new tiles
      B.tiles = B.tiles.filter(function (k) { return hold.indexOf(k) < 0; });
      infos.forEach(function (info) { addRefTo(dn, info, true); });
      VS().toast("Added as reference" + (infos.length > 1 ? "s" : "") + " · say what to take from it in the words"); render(); return;
    }
    var last = null;
    infos.forEach(function (info, i) {
      var ph = hold[i], t = { id: uid(), kind: "image", path: info.path, name: info.name, w: info.w, h: info.h, from: null, made: Date.now() };
      if (ph && ph.thumb) thumbs[t.path] = ph.thumb; else if (info.preview) thumbs[t.path] = info.preview;
      if (ph) { t.x = ph.x; t.y = ph.y; B.tiles[B.tiles.indexOf(ph)] = t; }
      else { place(t, null); B.tiles.push(t); }
      last = t;
    });
    hold.slice(infos.length).forEach(function (ph) { var k = B.tiles.indexOf(ph); if (k >= 0) B.tiles.splice(k, 1); });
    if (toIns) { infos.forEach(function (info, i) { var tk = B.tiles.filter(function (k) { return k.path === info.path; }).pop(); if (tk) connect(toIns, tk); }); }
    if (last) { B.sel = last.id; save(); }
    render();
    if (last && !toIns) show(last);
  }
  function upFail(token) {
    var hold = ups[token] || []; delete ups[token];
    hold.forEach(function (t) { t.failed = true; t.frac = 1; });
    render();
    setTimeout(function () { hold.forEach(function (ph) { var k = B.tiles.indexOf(ph); if (k >= 0) B.tiles.splice(k, 1); }); render(); }, 1600);
  }
  // From this page (Add, paste): the placeholder first, then read the picture.
  function addWith(getInfo, name) {
    var tok = "u" + uid();
    upStart(tok, [name || ""]);
    return Promise.resolve(getInfo()).then(function (i) { if (i) upDone(tok, [i]); else upDone(tok, []); return i; },
      function () { upFail(tok); });
  }

  function addResult(c, from) {
    if (!c || has(c.path)) return;
    add({ path: c.path, name: c.name, w: c.w, h: c.h, info: infoOf(c.meta) }, from && byId(from) ? from : null);
  }

  function has(path) { return B.tiles.some(function (t) { return t.path === path; }); }

  // Upscales started on the board stay on the board: the Upscale page doesn't list them (Dec 2026).
  var boardUps = {};
  function upNorm(x) { return String(x || "").replace(/\\/g, "/").toLowerCase(); }
  function open(t) {
    if (t && (t.video || /\.mp4$/i.test(t.path || ""))) { playVideo(t); return; }
    var V = VS(), S = V.S;
    // an upscaled picture opens with the before / after slider and the magnifier; Esc goes on to Create
    if (t.kind !== "live" && t.path && t.info && t.info.what === "Upscale" && window.VUpscale && window.VUpscale.select) {
      V.go("upscale");
      if (window.VUpscale.select(t.path)) { S.upLook = t; S.upBack = null; return; }
      S.upLook = null;
    }
    if (t.kind === "live") {
      // The Live page: only the live file, or the steps to connect (never the last picture you had open).
      V.useSource("live");
      S.boardFrom = "live"; V.go("create"); return;
    }
    call("studio_image", t.path).then(function (info) {
      if (!info) { V.toast("That file was moved or deleted."); return; }
      S.create.source = "image"; V.setImage(S.create, "src", info); S.boardFrom = t.id; V.go("create");
    });
  }

  // ---------------------------------------------------------------- tool windows (Nov 2026)
  // Drag the + out of a tile (or right-click it) and pick a tool: a small window opens next to the
  // tile, joined to it by a line, with only that tool's settings. Results land at the end of the line,
  // each with its own +, so the steps chain: photo → Refine → a result → 3D views.
  var NODE_W = 250;
  function nodeW(n) { return n && (n.kind === "animate" || n.kind === "variations" || n.kind === "make3d") ? 300 : NODE_W; }     // Dec 2026 (11th): the timeline needs room
  var TOOLS = [
    ["refine", "✎", "Refine", "words · more pictures", "change"], ["relight", "☀", "Relight", "", "change"],
    ["variations", "✦", "Variations", "new designs", "change"],
    ["3d", "⬡", "New View", "", "make"], ["make3d", "◆", "Make 3D", "a 3D model", "make"], ["animate", "▶", "Animate", "video", "make"], ["upscale", "↑", "Upscale", "", "make"],
    ["ps", "Ps", "Send to Photoshop", "", "do"], ["open", "⤢", "Open in Create", "", "do"]
  ];
  // Studio words these into interior or exterior lighting, a different light direction for each variation.
  var LIGHTS = [["studio", "Studio", "studio lighting"], ["airy", "Bright & airy", "bright and airy daylight"],
                ["golden", "Golden hour", "golden hour sunlight"], ["night", "Night", "night lighting"],
                ["sunset", "Sunset", "sunset light"], ["city", "Cityscape", "city lights at dusk"], ["juicy", "Make it juicy", "a juicy designer render"]];
  var VIEWS3 = [["front-left", "Front ¾ L"], ["front", "Front"], ["front-right", "Front ¾ R"], ["left", "Side L"],
                ["right", "Side R"], ["rear-left", "Rear ¾ L"], ["rear", "Rear"], ["rear-right", "Rear ¾ R"]];
  var ANG3 = { front: 90, "front-left": 135, left: 180, "rear-left": 225, rear: 270, "rear-right": 315, right: 0, "front-right": 45 };
  var UPS = [["2", "2×"], ["4", "4×"], ["max", "Max"]];
  function nodes() { if (!B.nodes) B.nodes = []; return B.nodes; }
  function nodeById(id) { return nodes().filter(function (n) { return n.id === id; })[0] || null; }
  function toolOf(k) { return TOOLS.filter(function (x) { return x[0] === k; })[0]; }
  var acts = null;      // the tool list: { from, x, y } (board units for where the window goes)

  function actsOpen(t, sx, sy, wx, wy) {
    var el = root.querySelector("#b-acts"), ps = VS().S.psOn;
    acts = { from: t.id, froms: multi.indexOf(t.id) >= 0 ? multi.slice(0, 4) : [t.id], x: wx, y: wy, q: "", at: Date.now() };
    var list = TOOLS.filter(function (x) { return x[0] !== "ps" || ps; });
    var grp = function (g, title) {
      var it = list.filter(function (x) { return x[4] === g; });
      return it.length ? '<div class="ba-g">' + title + "</div>" + it.map(function (x) {
        return '<button type="button" data-tool="' + x[0] + '"><span class="ba-ic">' + x[1] + "</span>" + x[2] + (x[3] ? "<small>" + x[3] + "</small>" : "") + "</button>";
      }).join("") : "";
    };
    el.innerHTML = grp("change", "Change it") + grp("make", "Make from it") + grp("do", "");
    el.hidden = false; svgEl.innerHTML = linksSVG();
    var r = root.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(sx - r.left, r.width - el.offsetWidth - 8)) + "px";
    el.style.top = Math.max(60, Math.min(sy - r.top - 20, r.height - el.offsetHeight - 8)) + "px";
    el.style.transform = "scale(" + Math.max(0.45, B.view ? B.view.z : 1) + ")";     // sized like the windows on the board (zoom with it)
  }
  function actsClose() { var had = acts && acts.x != null; acts = null; var el = root && root.querySelector("#b-acts"); if (el) el.hidden = true; if (had && svgEl) svgEl.innerHTML = linksSVG(); }
  function actsFilter(q) {
    var el = root.querySelector("#b-acts"), first = null, fr = el.querySelector("[data-tool=refine-text]");
    if (fr) fr.remove();
    el.querySelectorAll("[data-tool]").forEach(function (b) {
      var on = !q || b.textContent.toLowerCase().indexOf(q.toLowerCase()) >= 0; b.hidden = !on; if (on && !first) first = b;
    });
    el.querySelectorAll(".ba-g").forEach(function (g) {
      var n = g.nextElementSibling, any = false;
      while (n && !n.classList.contains("ba-g")) { if (!n.hidden) any = true; n = n.nextElementSibling; }
      g.hidden = !any;
    });
    if (!first && q && q.trim().length > 2) {     // words that aren't a tool's name: a Refine with them
      first = document.createElement("button"); first.type = "button"; first.setAttribute("data-tool", "refine-text");
      first.innerHTML = '<span class="ba-ic">✎</span>Refine: <small></small>'; first.querySelector("small").textContent = "“" + q.trim().slice(0, 40) + "”";
      el.appendChild(first);
    }
    return first;
  }
  function actsPick(kind) {
    var a = acts, qv = (root.querySelector("#ba-q") || {}).value || ""; actsClose();
    if (kind === "refine-text") { var tr = a && byId(a.from); if (!tr) return; var nr = nodeOpen("refine", tr, a.x, a.y); if (nr) { nr.text = qv.trim(); save(); renderNodes(); } return; }
    var t = a && byId(a.from); if (!t) return;
    if (kind === "ps") { VS().sendPS(t.path); return; }
    if (kind === "open") { open(t); return; }
    if (kind === "mix") { var mt = (a.froms || [t.id]).map(byId); mixNode(mt, a.x, a.y); return; }
    var n = nodeOpen(kind, t, a.x, a.y);
    // several selected pictures dragged out together all go in (@1, @2…), in the order they were picked
    var fr = (a.froms || []).filter(function (id) { var k = byId(id); return k && k.path; });
    if (n && MULTI[kind] && fr.length > 1) { n.ins = fr; n.from = fr[0]; save(); render(); }
  }

  function nodeOpen(kind, t, x, y) {
    if (x == null) { x = t.x + tileW(t) + 70; y = t.y; }
    var n = { id: "n" + uid(), kind: kind, from: t.id, x: Math.round(x), y: Math.round(y), text: "", vars: kind === "variations" ? 2 : 1,
              light: "golden", view: "front-left", height: "eye", scale: "2" };
    nodes().push(n); B.sel = null; save(); render();
    setTimeout(function () { var ta = root.querySelector('.b-node[data-nid="' + n.id + '"] textarea'); if (ta) ta.focus(); }, 30);
    return n;
  }
  function nodeClose(n) {
    RUNS = RUNS.filter(function (r) { return r.n !== n || r.state === "run"; });
    if (n.busy) { VS().toast("Still working: it closes when done"); render(); return; }
    snap();
    B.nodes = nodes().filter(function (k) { return k !== n; });
    B.tiles.forEach(function (k) { if (k.via === n.id) delete k.via; });
    save(); render();
  }

  // A tool window's pictures (Nov 29 2026): Refine, Relight and Variations take up to 4 (@1 is the one worked on,
  // @2–@4 are references); 3D and Upscale take one. Drag a tile's + onto a window to connect it.
  var MULTI = { refine: 1, relight: 1, variations: 1 };
  function insOf(n) {
    var a = (n.ins && n.ins.length ? n.ins : (n.from ? [n.from] : [])).filter(function (id) { return !!byId(id); });
    n.ins = a; n.from = a[0] || n.from || null;
    return a;
  }
  function connect(n, t) {
    if (!n || !t || !t.path) return;
    var a = insOf(n);
    if (n.kind === "animate") {
      if (a.indexOf(t.id) >= 0) return;
      // Dec 2026 (11th): Standard takes Start + End; Pro Start + keyframes + End (up to 10); references up to 5.
      // A new picture becomes the End (the old End moves in as a keyframe on Pro).
      var o = vopts(), refs = amode(n) === "refs", pro = n.aeng === "pro";
      var cap = refs ? (o.max_refs || 5) : (pro ? 10 : 2);
      snap();
      if (a.length < cap) n.ins = a.concat([t.id]);
      else if (!refs && !pro) n.ins = [a[0], t.id];
      else { VS().toast(refs ? "Five reference pictures at most: disconnect one first (×)" : "Ten frames at most: disconnect one first (×)"); return; }
      n.from = n.ins[0];
      if (!refs) kfSync(n);
      VS().toast(refs ? "Added as @" + n.ins.length : n.ins.length === 1 ? "Connected as the start frame" : pro && n.ins.length > 2 ? "Added as a keyframe" : "Connected as the end frame");
    }
    else if (!MULTI[n.kind]) { snap(); n.ins = [t.id]; n.from = t.id; }
    else if (a.indexOf(t.id) >= 0) { VS().toast("That picture is already in this window (@" + (a.indexOf(t.id) + 1) + ")"); return; }
    else if (a.length >= 4) { VS().toast("Four pictures at most: disconnect one first (×)"); return; }
    else { snap(); n.ins = a.concat([t.id]); n.from = n.ins[0]; VS().toast("Connected as @" + n.ins.length + " · use @" + n.ins.length + " in the words"); }
    B.selNode = n.id; save(); render();
  }
  function disconnect(n, id) {
    var a = insOf(n); if (a.indexOf(id) < 0) return;
    snap(); n.ins = a.filter(function (x) { return x !== id; }); n.from = n.ins[0] || null; save(); render();
  }
  // References from Assets, your computer or dropped from the board (Dec 2026): up to 4 more, @5–@8,
  // no line on the board. The words say what to take from each ("only the CMF of @5").
  function refsOf(n) { return (n.refs || []).filter(function (r) { return r && r.path; }); }
  function thumbOf(pa) {
    var th = thumbs[pa];
    if (th === undefined) { thumbs[pa] = null; call("studio_thumb", pa).then(function (d) { thumbs[pa] = d || "missing"; renderNodes(); }); }
    return th && th !== "missing" ? th : "";
  }
  function addRefTo(n, info, quiet) {
    if (!n || !info || !info.path || !MULTI[n.kind]) return false;
    var rs = refsOf(n);
    if (rs.some(function (r) { return r.path === info.path; })) { VS().toast("Already a reference here"); return false; }
    if (rs.length >= 4) { VS().toast("Four references at most: remove one first"); return false; }
    snap(); n.refs = rs.concat([{ path: info.path, name: info.name || info.path.split(/[\\/]/).pop() }]);
    if (info.preview || info.thumb) thumbs[info.path] = info.preview || info.thumb;
    save(); render();
    if (!quiet) VS().toast("Added as @" + (4 + n.refs.length) + " · say what to take from it, e.g. only the CMF of @" + (4 + n.refs.length));
    return true;
  }
  function refsHTML(n) {
    if (!MULTI[n.kind]) return "";
    var rs = refsOf(n);
    return '<div class="bn-refs" data-refs="' + n.id + '"><span class="bn-rl">References</span>' + rs.map(function (r, i) {
      var th = thumbOf(r.path);
      return '<span class="bn-in bn-ref" draggable="false" data-rix="' + i + '" title="' + VS().esc(r.name || "") + ' · type @' + (5 + i) + ' in the words"><span class="bn-inim"' + (th ? ' style="background-image:url(' + th + ')"' : "") + '></span><i>@' + (5 + i) + '</i><button type="button" data-nrx="' + i + '" title="Remove">×</button></span>';
    }).join("") + (rs.length < 4 ? '<button type="button" class="bn-inadd bn-radd" data-nradd title="Add a reference from Assets or your computer (or drop a picture from the board here)">+</button>' : "") + "</div>";
  }
  // The + under References: Assets (your folders) or a file from your computer.
  var rp = null;
  function refPickClose() { if (rp) { rp.el.remove(); rp = null; } }
  function refPick(n, anchor, cat) {
    refPickClose();
    var V = VS(), S = V.S, A = S.assets;
    var el = document.createElement("div"); el.className = "b-menu bn-rp";
    var r = anchor.getBoundingClientRect(), rr = root.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(r.left - rr.left - 8, rr.width - 440)) + "px"; el.style.top = Math.min(r.bottom - rr.top + 8, rr.height - 380) + "px";
    root.appendChild(el); rp = { el: el, n: n, cat: cat || "" };
    var paint = function () {
      if (!rp) return;
      A = S.assets;
      var cats = ((A && A.cats) || []).filter(function (c) { return c.items.length; });
      var cur = rp.cat && cats.some(function (c) { return c.name === rp.cat; }) ? rp.cat : "";
      var items = [].concat.apply([], cats.filter(function (c) { return !cur || c.name === cur; }).map(function (c) { return c.items; }));
      var miss = items.filter(function (i) { return !i.thumb; }).slice(0, 12).map(function (i) { return i.path; });
      if (miss.length && !rp.loading) { rp.loading = true; call("studio_thumbs", miss).then(function (got) { rp && (rp.loading = false); items.forEach(function (i) { if (got && got[i.path]) i.thumb = got[i.path]; }); paint(); }); }
      el.innerHTML = '<div class="rp-h"><b>Add a reference · @' + (5 + refsOf(n).length) + '</b><button type="button" class="rp-x" data-rpx>×</button></div>' +
        '<div class="rp-tabs"><span class="on">Assets</span><button type="button" data-rpfile>From your computer…</button><button type="button" data-rppaste>Paste from clipboard</button></div>' +
        (cats.length ? '<div class="rp-cats"><button type="button" data-rpc=""' + (cur ? "" : ' class="on"') + ">All</button>" + cats.map(function (c) {
          return '<button type="button" data-rpc="' + V.esc(c.name) + '"' + (cur === c.name ? ' class="on"' : "") + ">" + V.esc(c.name) + " <small>" + c.items.length + "</small></button>"; }).join("") + "</div>" +
          '<div class="rp-grid">' + items.slice(0, 60).map(function (i) { return '<button type="button" class="rp-pic" data-rpp="' + V.esc(i.path) + '" title="' + V.esc(i.name || "") + '"' + (i.thumb ? ' style="background-image:url(' + i.thumb + ')"' : "") + "></button>"; }).join("") + "</div>"
          : '<div class="rp-none">' + (A ? "Your Assets folder is empty: add folders and pictures in Assets." : "Loading your Assets…") + "</div>") +
        '<div class="rp-foot">Or drop a picture from the board onto References · a picture on the board connects with its + (as @1–@4)</div>';
    };
    paint();
    if (!A && V.api() && V.api().studio_assets) V.api().studio_assets().then(function (a) { S.assets = a || { cats: [], prompts: [] }; paint(); });
    el.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
    el.addEventListener("click", function (e) {
      e.stopPropagation();
      if (e.target.closest("[data-rpx]")) { refPickClose(); return; }
      var c = e.target.closest("[data-rpc]"); if (c) { rp.cat = c.getAttribute("data-rpc"); paint(); return; }
      if (e.target.closest("[data-rpfile]")) { var nn = rp.n; refPickClose(); call("studio_pick_path").then(function (pa) { if (pa) call("studio_image", pa).then(function (info) { addRefTo(nn, info || { path: pa }); }); }); return; }
      if (e.target.closest("[data-rppaste]")) { var np = rp.n; refPickClose(); call("studio_paste").then(function (info) { if (info) addRefTo(np, info); else V.toast("Nothing to paste: copy a picture first."); }); return; }
      var pp = e.target.closest("[data-rpp]");
      if (pp) {
        var pa = pp.getAttribute("data-rpp"), it = [].concat.apply([], ((S.assets && S.assets.cats) || []).map(function (c) { return c.items; })).filter(function (i) { return i.path === pa; })[0] || { path: pa };
        var nn2 = rp.n; refPickClose(); addRefTo(nn2, { path: pa, name: it.name, thumb: it.thumb });
      }
    });
  }
  function insHTML(n) {
    if (!MULTI[n.kind]) return "";
    var a = insOf(n);
    return '<div class="bn-ins"><span class="bn-rl">Pictures</span>' + a.map(function (id, i) {
      var t = byId(id), th = t && thumbs[t.path];
      return '<span class="bn-in' + (i ? "" : " main") + '" draggable="false" data-inid="' + id + '" title="Drag to change the order · ' + (i ? "Reference" : "The picture worked on") + ' · type @' + (i + 1) + ' in the words"><span class="bn-inim"' + (th && th !== "missing" ? ' style="background-image:url(' + th + ')"' : "") + '></span><i>@' + (i + 1) + '</i><button type="button" data-nin="' + id + '" title="Disconnect">×</button></span>';
    }).join("") + (n.mix ? [0, 1, 2, 3].slice(a.length).map(function (k, j) {     // Mix: empty places for pictures 2–4
        return '<span class="bn-inadd' + (j ? " ghost" : "") + '" title="Drag a picture (or its +) onto this window to add it">' + "<small>@" + (k + 1) + "</small></span>"; }).join("")
      : (a.length < 4 ? '<span class="bn-inadd" title="Drag the + of another picture onto this window to add it (up to 4)">+</span>' : "")) + "</div>";
  }
  // Typing @ in a window's words: a list of its pictures to pick from (↑ ↓ Enter, or click).
  var atM = null;
  function atClose() { if (atM) { atM.el.remove(); atM = null; } }
  function atOpen(ta, n) {
    atClose();
    var a = insOf(n), rs = refsOf(n); if (!a.length && !rs.length) return;
    var el = document.createElement("div"); el.className = "bn-at";
    el.innerHTML = a.map(function (id, i) {
      var t = byId(id), th = t && thumbs[t.path];
      return '<button type="button" data-at="' + (i + 1) + '"' + (i ? "" : ' class="on"') + '><span class="bn-inim"' + (th && th !== "missing" ? ' style="background-image:url(' + th + ')"' : "") + "></span><b>@" + (i + 1) + "</b><small>" + (i ? "picture" : "the picture worked on") + "</small></button>";
    }).join("") + rs.map(function (r, i) {
      var th = thumbOf(r.path);
      return '<button type="button" data-at="' + (5 + i) + '"' + (!a.length && !i ? ' class="on"' : "") + '><span class="bn-inim"' + (th ? ' style="background-image:url(' + th + ')"' : "") + "></span><b>@" + (5 + i) + "</b><small>reference · " + esc(VS().short(r.name || "")) + "</small></button>";
    }).join("");
    ta.parentNode.insertBefore(el, ta.nextSibling);
    atM = { el: el, ta: ta, n: n, i: 0 };
  }
  function atPick(k) {
    if (!atM) return;
    var ta = atM.ta, n = atM.n, c = ta.selectionStart, v = ta.value;
    var at = v.lastIndexOf("@", c - 1);
    if (at >= 0) { v = v.slice(0, at) + "@" + k + " " + v.slice(c); c = at + String(k).length + 2; }
    ta.value = v; n.text = v; save(); hlSync(ta); atClose(); ta.focus(); ta.setSelectionRange(c, c);
    var rb = ta.closest(".b-node").querySelector("[data-nr]"); 
  }
  // Dragging a picture: it snaps to the edges and middles of the pictures and windows near it, with a guide
  // line (Alt held: no snapping). Dec 2026.
  function snapTile(t, off) {
    var g = world.querySelector("#b-guides");
    if (!g) { g = document.createElement("div"); g.id = "b-guides"; world.appendChild(g); }
    if (off) { g.innerHTML = ""; return; }
    var w = tileW(t), h = tileH(t), tol = 8 / B.view.z;
    var others = B.tiles.filter(function (k) { return k !== t && k.kind !== "frame" && k.kind !== "upload" && (k.kind !== "live" || liveInWorld()); })
      .map(function (k) { return { x: k.x, y: k.y, w: tileW(k), h: tileH(k) }; })
      .concat(nodes().map(function (m) { var el = world.querySelector('.b-node[data-nid="' + m.id + '"]'); return { x: m.x, y: m.y, w: nodeW(m), h: el ? el.offsetHeight : 300 }; }));
    var bx = null, by = null;
    others.forEach(function (o) {
      [[t.x, o.x], [t.x, o.x + o.w], [t.x + w, o.x + o.w], [t.x + w, o.x], [t.x + w / 2, o.x + o.w / 2]].forEach(function (p, i) {
        var d = p[1] - p[0]; if (Math.abs(d) < tol && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d: d, at: p[1], o: o };
      });
      [[t.y, o.y], [t.y, o.y + o.h], [t.y + h, o.y + o.h], [t.y + h, o.y], [t.y + h / 2, o.y + o.h / 2]].forEach(function (p) {
        var d = p[1] - p[0]; if (Math.abs(d) < tol && (!by || Math.abs(d) < Math.abs(by.d))) by = { d: d, at: p[1], o: o };
      });
    });
    if (bx) t.x = Math.round(t.x + bx.d);
    if (by) t.y = Math.round(t.y + by.d);
    var html = "";
    if (bx) { var y0 = Math.min(t.y, bx.o.y) - 12, y1 = Math.max(t.y + h, bx.o.y + bx.o.h) + 12; html += '<i class="b-guide v" style="left:' + bx.at + "px;top:" + y0 + "px;height:" + (y1 - y0) + 'px"></i>'; }
    if (by) { var x0 = Math.min(t.x, by.o.x) - 12, x1 = Math.max(t.x + w, by.o.x + by.o.w) + 12; html += '<i class="b-guide h" style="top:' + by.at + "px;left:" + x0 + "px;width:" + (x1 - x0) + 'px"></i>'; }
    g.innerHTML = html;
  }
  function guidesOff() { var g = world && world.querySelector("#b-guides"); if (g) g.innerHTML = ""; }
  // Dec 2026: only an @ with a picture in its slot is a tag; an empty slot's @ stays plain text
  function atLive(n, k) { k = +k; return !n ? true : k <= 4 ? k <= insOf(n).length : k - 4 <= refsOf(n).length; }
  function hlHTML(v, n) { return esc(v || "").replace(/@([1-8])\b/g, function (m, k) { return atLive(n, k) ? "<b>@" + k + "</b>" : m; }) + "\n"; }
  function atClean(n, w) { return (w || "").replace(/\s*@([1-8])\b/g, function (m, k) { return atLive(n, k) ? m : ""; }).replace(/\s{2,}/g, " ").trim(); }
  function ntArea(n, rows, ph) {
    var hs = n.taH ? ' style="height:' + n.taH + 'px"' : "";
    if (!MULTI[n.kind]) return '<textarea rows="' + rows + '"' + hs + ' data-nt placeholder="' + ph + '">' + esc(n.text || "") + "</textarea>";
    return '<div class="bn-tw"><div class="bn-hl" aria-hidden="true">' + hlHTML(n.text, n) + '</div><textarea rows="' + rows + '"' + hs + ' data-nt placeholder="' + ph + '">' + esc(n.text || "") + "</textarea></div>";
  }
  function hlSync(ta) { var w = ta.parentNode, h = w && w.classList.contains("bn-tw") && w.querySelector(".bn-hl"); if (h) {
    // the coloured copy under the box must lay out exactly like the box, or the cursor drifts
    var cs = getComputedStyle(ta);
    ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "wordSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "textIndent", "tabSize"].forEach(function (k) { h.style[k] = cs[k]; });
    h.style.width = ta.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + "px"; h.innerHTML = hlHTML(ta.value, nodeById((ta.closest(".b-node") || { getAttribute: function () { return ""; } }).getAttribute("data-nid"))); h.scrollTop = ta.scrollTop; h.style.height = ta.offsetHeight + "px"; } }
  // Drag a picture before or after another: the numbers follow, and so do the @ in the words.
  function reorder(n, id, beforeId) {
    var a = insOf(n).slice(), from = a.indexOf(id); if (from < 0 || id === beforeId) return;
    a.splice(from, 1);
    var to = beforeId ? a.indexOf(beforeId) : a.length; if (to < 0) to = a.length;
    a.splice(to, 0, id);
    var old = insOf(n), map = {};
    old.forEach(function (x, i) { map[i + 1] = a.indexOf(x) + 1; });
    snap(); n.ins = a; n.from = a[0];
    n.text = (n.text || "").replace(/@([1-4])\b/g, function (m, k) { return map[k] ? "@" + map[k] : m; });
    save(); render();
  }
  function seg(attr, list, on) {
    return '<span class="bn-seg">' + list.map(function (o) { return '<button type="button" data-' + attr + '="' + o[0] + '"' + (String(on) === String(o[0]) ? ' class="on"' : "") + ">" + o[1] + "</button>"; }).join("") + "</span>";
  }
  // Animate (Dec 2026): a picture, or a start and an end picture, to a short video. Online only (MuAPI).
  var VMODELS = null, VKEY = false, ANIMS = {};
  function vinfo() {
    if (VMODELS === null) { VMODELS = []; call("studio_video_info").then(function (r) { if (r) { VMODELS = r.models || []; VKEY = !!r.key; VINFO = r; renderNodes(); } }); }
    return VMODELS;
  }
  function animModel(n) {
    var eng = n.aeng || "standard", list = vinfo().filter(function (m) { return m.engine === eng; });
    // Dec 2026 (11th): Start → End with an end picture: only models that use it (Kling 2.6 silently dropped it)
    var se = (n.amode || (insOf(n).length > 1 ? "se" : "p")) === "se";
    if (se && insOf(n).length > 1 && list.some(function (m) { return m.end; })) list = list.filter(function (m) { return m.end; });
    return list.filter(function (m) { return m.id === n.amodel; })[0] || list[0] || null;
  }
  // Dec 2026 (11th): Standard and Pro, no model names. Frames: Standard = Start (→ End); Pro = Start
  // (→ keyframes) → End, as many as the length allows. Or From reference images: up to 5 pictures + words.
  // Every picture is a connected picture of the window, in order (the last of 2+ is the End).
  function vopts() { var r = VINFO && VINFO.opts; return r || { res: ["480p", "720p", "1080p"], durations: [5, 10, 15], max_refs: 5, max_frames: { "5": 6, "10": 10, "15": 10 },
    usd_s: { standard: { "480p": 0.17, "720p": 0.34, "1080p": 0.85 }, pro: { "480p": 0.157, "720p": 0.157, "1080p": 0.235 } } }; }
  function amode(n) { return n.amode === "refs" ? "refs" : "se"; }
  var VINFO = null;

  // ── Variations (Dec 2026, 12th) ──────────────────────────────────────────────────────────────────────
  // Form: a mixer of three faders (Expression · Surface · Detail), 5 steps each, middle = as it is. Each fader's
  // two end words are a pair picked from a short list. Vistiq writes the instruction in the background and always
  // says "this design", so it works for cars, products, architecture, footwear… With several results, each one
  // nudges one fader a step, so they differ around the setting.
  // Colour: roles instead of parts: primary / secondary / accent (+ an optional glow for the design's own lights),
  // a balance (70·20·10 by default, or Mono / Two-tone / Pop accent), named palettes or one taken from a picture.
  var VPAIRS = [
    ["Expression", [["Dynamic", "Stable"], ["Light", "Heavy"], ["Asymmetrical", "Symmetrical"], ["Tall", "Short"], ["Wide", "Narrow"]]],
    ["Surface", [["Sharp", "Soft"], ["Angular", "Rounded"], ["Faceted", "Smooth"], ["Geometric", "Organic"], ["Broken", "Flowing"]]],
    ["Detail", [["Complex", "Simple"], ["Dense", "Airy"], ["Layered", "Monolithic"], ["Technical", "Pure"]]]];
  var VCOMP = { light: "lighter", heavy: "heavier", tall: "taller", short: "shorter", wide: "wider", narrow: "narrower", sharp: "sharper",
                soft: "softer", smooth: "smoother", dense: "denser", pure: "purer", simple: "simpler", calm: "calmer", busy: "busier",
                bold: "bolder", rich: "richer", clean: "cleaner", sleek: "sleeker", slim: "slimmer", flat: "flatter", tight: "tighter" };
  var VPALS = [["Harbour Dusk", ["#1f3b4d", "#d8d2c4", "#e9864e", "#9fe3ff"]], ["Sand & Walnut", ["#c9b8a3", "#3c3a38", "#8a6a4a", "#ffd9a0"]],
    ["Moss & Rust", ["#3d4a35", "#c9c1a8", "#a35b3a", "#ffe8b0"]], ["Monochrome", ["#2b2d30", "#c7c9cc", "#f2f2f0", "#ffffff"]],
    ["Arctic", ["#e9eef2", "#8fa3b3", "#1d5fa8", "#bfe6ff"]], ["Racing Red", ["#b3121b", "#1c1c1e", "#d9d9d9", "#ff5a4f"]],
    ["Terracotta", ["#c46a4a", "#efe3d3", "#2f4f4a", "#ffcf9a"]], ["Pop", ["#ffd23f", "#540d6e", "#ee4266", "#3bceac"]],
    ["Midnight Gold", ["#14161c", "#2e3440", "#c9a227", "#ffe08a"]], ["Sage & Cream", ["#9caf88", "#f3eee2", "#4a5a40", "#fff4d6"]]];
  var VSPLITS = [["mono", "Mono", [90, 7, 3]], ["classic", "Classic 70·20·10", [70, 20, 10]], ["two", "Two-tone 50·40·10", [50, 40, 10]], ["pop", "Pop accent", [65, 15, 20]]];
  var VROLES = [["Primary", "the main surfaces"], ["Secondary", "second big area"], ["Accent", "small details"], ["Glow", "its own lights, screens · optional"]];
  var VCNAMES = [["black", 20, 20, 22], ["charcoal", 54, 56, 60], ["dark grey", 90, 92, 96], ["grey", 140, 142, 146], ["light grey", 200, 202, 205], ["warm grey", 216, 210, 196], ["white", 245, 245, 243],
    ["cream", 239, 228, 205], ["beige", 214, 196, 166], ["sand", 201, 184, 163], ["tan", 180, 140, 100], ["brown", 120, 80, 50], ["dark brown", 70, 50, 35],
    ["red", 200, 30, 35], ["dark red", 120, 20, 25], ["burgundy", 100, 25, 45], ["orange", 233, 134, 78], ["terracotta", 196, 106, 74], ["rust", 163, 91, 58],
    ["yellow", 255, 210, 63], ["gold", 201, 162, 39], ["olive", 110, 115, 60], ["moss green", 61, 74, 53], ["sage green", 156, 175, 136], ["green", 40, 150, 80],
    ["teal", 30, 130, 130], ["mint", 160, 225, 200], ["sky blue", 150, 210, 240], ["ice blue", 190, 230, 255], ["blue", 30, 95, 170], ["navy", 25, 40, 75],
    ["deep petrol blue", 31, 59, 77], ["purple", 90, 40, 130], ["lavender", 190, 170, 230], ["pink", 238, 66, 102], ["coral", 255, 110, 90], ["silver", 192, 195, 200], ["blush pink", 240, 190, 195]];
  function vName(hex) {
    var h = (hex || "#888888").replace("#", ""), r = parseInt(h.substr(0, 2), 16), g = parseInt(h.substr(2, 2), 16), b = parseInt(h.substr(4, 2), 16), best = null, bd = 1e9;
    VCNAMES.forEach(function (c) { var d = (c[1] - r) * (c[1] - r) + (c[2] - g) * (c[2] - g) + (c[3] - b) * (c[3] - b); if (d < bd) { bd = d; best = c[0]; } });
    return best + " (" + ("#" + h).toLowerCase() + ")";
  }
  // the person's own pairs and palettes, kept in Vistiq's settings, the same in every project
  var VCUS = { pairs: [[], [], []], pals: [] }, vcusLoaded = false;
  function vcusLoad(then) {
    if (vcusLoaded) { if (then) then(); return; }
    var a = VS().api(); if (!a || !a.studio_custom_get) return;
    a.studio_custom_get().then(function (r) { if (r) VCUS = { pairs: r.pairs || [[], [], []], pals: r.pals || [] }; vcusLoaded = true; if (then) then(); });
  }
  function vcusSave() { var a = VS().api(); if (a && a.studio_custom_set) a.studio_custom_set(VCUS); }
  function vPairs(n) { var fp = n.fp || [0, 0, 0], fw = n.fpw || []; return VPAIRS.map(function (g, i) { return fw[i] && fw[i].length === 2 ? fw[i] : g[1][Math.min(fp[i] || 0, g[1].length - 1)]; }); }
  function vMore(w, k) { var l = w.toLowerCase(), c = VCOMP[l] || ("more " + l); return (Math.abs(k) > 1 ? (VCOMP[l] ? "much " : "much ") : "") + c; }
  function vCols(n) { return (n.ccol && n.ccol.length === 4) ? n.ccol : VPALS[(n.cpal || 0) % VPALS.length][1]; }
  function vPalName(n) { return n.ccol ? (n.cname || "Your colours") : VPALS[(n.cpal || 0) % VPALS.length][0]; }
  function vSplit(n) { return n.csplit && n.csplit.length === 3 ? n.csplit : [70, 20, 10]; }
  function formWords(fx, pairs) {
    var bits = [];
    fx.forEach(function (k, i) { if (!k) return; bits.push(vMore(k > 0 ? pairs[i][0] : pairs[i][1], k)); });
    return bits;
  }
  function varyTexts(n, want) {
    want = Math.max(1, want || 1);
    var out = [];
    if ((n.vm || "form") === "colour") {
      var c = vCols(n), sp = vSplit(n), fin = n.cfin || "satin", glow = !!n.cglow;
      var mono = sp[0] >= 85;
      var base = "Recolour this design only. Keep every shape, line, proportion, material texture, the background, the camera and the lighting exactly as they are. " +
        (mono ? "Make it tone-on-tone: " + vName(c[0]) + " on almost everything, with " + vName(c[1]) + " only on a few minor parts and " + vName(c[2]) + " on tiny details." :
         "Primary colour " + vName(c[0]) + " on about " + sp[0] + "% of the design: its main, largest surfaces. Secondary colour " + vName(c[1]) + " on about " + sp[1] +
         "%: the second largest areas. Accent colour " + vName(c[2]) + " on about " + sp[2] + "%: small details only.") +
        (glow ? " Its own lights, screens and light strips (only the ones it already has) glow in " + vName(c[3]) + "." : "") +
        " " + fin.charAt(0).toUpperCase() + fin.slice(1) + " finish on painted and coated surfaces.";
      var alt = ["", " Variation: put the secondary colour on different areas than the obvious choice.", " Variation: use slightly deeper, richer shades of these colours.", " Variation: use slightly lighter, softer shades of these colours."];
      for (var v = 0; v < want; v++) out.push(base + (v ? alt[v % alt.length] || alt[1] : ""));
      return out;
    }
    var fx = (n.fx || [0, 0, 0]).slice(), pairs = vPairs(n);
    for (var w = 0; w < want; w++) {
      var f = fx.slice();
      if (w > 0) { var i = (w - 1) % 3, d = (Math.floor((w - 1) / 3) % 2 ? -1 : 1) * (f[i] >= 2 ? -1 : 1); f[i] = Math.max(-2, Math.min(2, f[i] + d)); }
      var bits = formWords(f, pairs);
      out.push("Make a new design variation of this design: " + (bits.length ? bits.join(", ") : "a fresh take with the same character") +
        ". Keep what it is and what it is for, its overall layout and size, its colours and materials, the camera view, the background and the lighting; only the form and shapes change" +
        (bits.length ? ", by about that much" : ", subtly") + ". Make it a believable, well-resolved design." + (w ? " (Variation " + (w + 1) + ".)" : ""));
    }
    return out;
  }
  function varyLine(n) {
    if ((n.vm || "form") === "colour") {
      var c = vCols(n), sp = vSplit(n);
      return sp[0] >= 85 ? "this design tone-on-tone in " + vName(c[0]).replace(/ \(.*/, "") :
        "this design: " + vName(c[0]).replace(/ \(.*/, "") + " main surfaces, " + vName(c[1]).replace(/ \(.*/, "") + " second areas, " + vName(c[2]).replace(/ \(.*/, "") + " details" +
        (n.cglow ? ", " + vName(c[3]).replace(/ \(.*/, "") + " glow" : "") + " · " + (n.cfin || "satin");
    }
    var b = formWords(n.fx || [0, 0, 0], vPairs(n));
    return b.length ? "a " + b.join(", ") + " version of this design" : "a fresh take on this design (move a fader for more)";
  }
  function fader(n, i) {
    var fx = n.fx || [0, 0, 0], k = fx[i] || 0, pr = vPairs(n)[i], top = (2 - k) * 25;
    var ticks = [0, 25, 50, 75, 100].map(function (t, j) { return '<s data-vfx="' + i + ":" + (2 - j) + '" style="top:' + t + '%"></s>'; }).join("");
    var fill = k ? '<i class="vf-fill" style="top:' + Math.min(top, 50) + "%;bottom:" + (100 - Math.max(top, 50)) + '%"></i>' : "";
    return '<div class="vf"><button type="button" class="vf-kw' + (n.vfo === i ? " open" : "") + '" data-vfo="' + i + '">' + esc(pr[0]) + '</button><div class="vf-tr" data-vtr="' + i + '">' + ticks + fill +
      '<b class="vf-k" style="top:' + top + '%"></b></div><span class="vf-kw plain">' + esc(pr[1]) + "</span></div>";
  }
  // the pair list under the mixer: Vistiq's pairs, the person's own (× deletes), and "+ Your own pair"
  function pairList(n) {
    var i = n.vfo; if (i == null || i < 0 || i > 2) return "";
    var pr = vPairs(n)[i], same = function (p2) { return p2[0] === pr[0] && p2[1] === pr[1]; };
    var h = '<div class="vf-list"><div class="vl-sec">' + VPAIRS[i][0] + "</div>" + VPAIRS[i][1].map(function (p2, j) {
      return '<button type="button" class="vl-it' + (same(p2) ? " on" : "") + '" data-vfpick="' + i + ":" + j + '"><b>' + p2[0] + " ↕ " + p2[1] + "</b></button>"; }).join("");
    var mine = (VCUS.pairs[i] || []);
    if (mine.length) h += '<div class="vl-sec">Your pairs</div>' + mine.map(function (p2, j) {
      return '<div class="vl-it' + (same(p2) ? " on" : "") + '"><button type="button" class="vl-main" data-vfcus="' + i + ":" + j + '"><b>' + esc(p2[0]) + " ↕ " + esc(p2[1]) + '</b></button><button type="button" class="vl-x" data-vfdel="' + i + ":" + j + '" title="Delete">×</button></div>'; }).join("");
    h += n.vfadd === i ? '<div class="vl-add"><input class="vl-in" data-vfa="0" placeholder="Top word" maxlength="24"><span>↕</span><input class="vl-in" data-vfa="1" placeholder="Bottom word" maxlength="24"><button type="button" class="vl-ok" data-vfsave="' + i + '">Save</button></div>' :
      '<button type="button" class="vl-new" data-vfnew="' + i + '">+ Your own pair</button>';
    return h + "</div>";
  }
  var VNEW = ["#2e4a3a", "#e8e0d0", "#c8642c", "#ffd27a"];
  document.addEventListener("input", function (e) {
    var t = e.target; if (!t.hasAttribute || !t.hasAttribute("data-vcnc")) return;
    VNEW[+t.getAttribute("data-vcnc")] = t.value; t.parentNode.style.background = t.value;
  }, true);
  function palList(n) {
    if (!n.cpopen) return "";
    var c = vCols(n), sw = function (cs) { return '<span class="vc-sw">' + cs.slice(0, 4).map(function (x) { return '<i style="background:' + x + '"></i>'; }).join("") + "</span>"; };
    var same = function (cs) { return n.ccol && cs.join() === n.ccol.join(); }, cur = n.ccol ? -1 : (n.cpal || 0) % VPALS.length;
    var h = '<div class="vc-list">';
    if (VCUS.pals.length) h += '<div class="vl-sec">Your palettes</div>' + VCUS.pals.map(function (p2, j) {
      if (n.cren === j) return '<div class="vl-add">' + sw(p2[1]) + '<input class="vl-in" data-vcrn value="' + esc(p2[0]) + '" maxlength="40"><button type="button" class="vl-ok" data-vcrsave="' + j + '">Save</button></div>';
      return '<div class="vl-it' + (same(p2[1]) && n.cname === p2[0] ? " on" : "") + '"><button type="button" class="vl-main" data-vcmine="' + j + '">' + sw(p2[1]) + "<b>" + esc(p2[0]) + '</b></button><button type="button" class="vl-ed" data-vcren="' + j + '" title="Rename">✎</button><button type="button" class="vl-x" data-vcdel="' + j + '" title="Delete">×</button></div>'; }).join("");
    h += '<div class="vl-sec">Vistiq</div>' + VPALS.map(function (p2, j) { return '<button type="button" class="vl-it' + (cur === j ? " on" : "") + '" data-vcpick="' + j + '">' + sw(p2[1]) + "<b>" + p2[0] + "</b></button>"; }).join("");
    // Dec 2026 (13th): make your own: pick 4 colours → OK → name it → OK, in one small panel
    if (n.cadd === 1) h += '<div class="vl-mk"><div class="vl-mkh">Create your own palette <span>1 · pick 4 colours</span></div><div class="vl-sws">' +
      VNEW.map(function (x, i) { return '<label class="vl-swb" style="background:' + x + '"><input type="color" value="' + x + '" data-vcnc="' + i + '"></label>'; }).join("") +
      '</div><div class="vl-mkb"><button type="button" class="vl-cx" data-vccx>Cancel</button><button type="button" class="vl-ok" data-vcnext>OK</button></div></div>';
    else if (n.cadd === 2) h += '<div class="vl-mk"><div class="vl-mkh">Create your own palette <span>2 · name it</span></div><div class="vl-sws small">' +
      VNEW.map(function (x) { return '<i style="background:' + x + '"></i>'; }).join("") + '</div><input class="vl-in" data-vcnm placeholder="e.g. Forest Copper" maxlength="40">' +
      '<div class="vl-mkb"><button type="button" class="vl-cx" data-vcback>Back</button><button type="button" class="vl-ok" data-vcsave>OK</button></div></div>';
    else h += '<button type="button" class="vl-new" data-vcnew>+ Create your own palette</button>';
    return h + "</div>";
  }
  // one set of clicks for the board windows and Focus view; true when it was a Variations click
  function varyClick(b, n) {
    if (b.hasAttribute("data-vcnew") || b.hasAttribute("data-vcnext") || b.hasAttribute("data-vcback"))
      setTimeout(function () { document.querySelectorAll(".vc-list").forEach(function (l) { l.scrollTop = l.scrollHeight; }); }, 40);
    var g = function (a) { return b.getAttribute(a); }, ij = function (a) { var x = g(a).split(":"); return [+x[0], +x[1]]; }, box = b.closest(".vf-list,.vc-list");
    if (b.hasAttribute("data-vfo")) { var i0 = +g("data-vfo"); n.vfo = n.vfo === i0 ? null : i0; n.vfadd = null; vcusLoad(); }
    else if (b.hasAttribute("data-vfpick")) { var a = ij("data-vfpick"); n.fp = (n.fp || [0, 0, 0]).slice(); n.fp[a[0]] = a[1]; n.fpw = (n.fpw || []).slice(); n.fpw[a[0]] = null; n.vfo = null; }
    else if (b.hasAttribute("data-vfcus")) { var c2 = ij("data-vfcus"), pw = (VCUS.pairs[c2[0]] || [])[c2[1]]; if (pw) { n.fpw = (n.fpw || []).slice(); n.fpw[c2[0]] = pw.slice(); } n.vfo = null; }
    else if (b.hasAttribute("data-vfdel")) { var d = ij("data-vfdel"); (VCUS.pairs[d[0]] || []).splice(d[1], 1); vcusSave(); }
    else if (b.hasAttribute("data-vfnew")) n.vfadd = +g("data-vfnew");
    else if (b.hasAttribute("data-vfsave")) {
      var i1 = +g("data-vfsave"), ins = box ? box.querySelectorAll("[data-vfa]") : [], w0 = ins[0] && ins[0].value.trim(), w1 = ins[1] && ins[1].value.trim();
      if (!w0 || !w1) { VS().toast("Type both words"); return true; }
      VCUS.pairs[i1] = (VCUS.pairs[i1] || []).concat([[w0, w1]]); vcusSave(); n.fpw = (n.fpw || []).slice(); n.fpw[i1] = [w0, w1]; n.vfadd = null; n.vfo = null;
    }
    else if (b.hasAttribute("data-vcpo")) { n.cpopen = !n.cpopen; n.cadd = false; n.cren = null; vcusLoad(); }
    else if (b.hasAttribute("data-vcpick")) { n.cpal = +g("data-vcpick"); n.ccol = null; n.cname = null; n.cpopen = false; }
    else if (b.hasAttribute("data-vcmine")) { var pm = VCUS.pals[+g("data-vcmine")]; if (pm) { n.ccol = pm[1].slice(); n.cname = pm[0]; } n.cpopen = false; }
    else if (b.hasAttribute("data-vcdel")) { VCUS.pals.splice(+g("data-vcdel"), 1); vcusSave(); }
    else if (b.hasAttribute("data-vcren")) n.cren = +g("data-vcren");
    else if (b.hasAttribute("data-vcrsave")) { var j2 = +g("data-vcrsave"), rn = box && box.querySelector("[data-vcrn]"), nm2 = rn && rn.value.trim(); if (nm2 && VCUS.pals[j2]) { if (n.cname === VCUS.pals[j2][0]) n.cname = nm2; VCUS.pals[j2][0] = nm2; vcusSave(); } n.cren = null; }
    else if (b.hasAttribute("data-vcnew")) { VNEW = vCols(n).slice(0, 4); while (VNEW.length < 4) VNEW.push("#cccccc"); n.cadd = 1; }
    else if (b.hasAttribute("data-vccx")) n.cadd = false;
    else if (b.hasAttribute("data-vcnext")) { n.cadd = 2; setTimeout(function () { var q = document.querySelector(".vl-mk [data-vcnm]"); if (q) q.focus(); }, 60); }
    else if (b.hasAttribute("data-vcback")) n.cadd = 1;
    else if (b.hasAttribute("data-vcsave")) {
      var nm = box && box.querySelector("[data-vcnm]"), name = nm && nm.value.trim(); if (!name) { VS().toast("Give the palette a name"); return true; }
      VCUS.pals.unshift([name, VNEW.slice()]); vcusSave(); n.ccol = VNEW.slice(); n.cname = name; n.cadd = false; n.cpopen = false;
    }
    else return false;
    return true;
  }
  function varyHTML(n, o) {
    var vm = n.vm || "form", h = seg("vm", [["form", "Form"], ["colour", "Colour"]], vm);
    if (vm === "form") {
      h += '<div class="vf-mix">' + [0, 1, 2].map(function (i) { return fader(n, i); }).join("") + "</div>";
      h += '<div class="vf-nm">' + VPAIRS.map(function (g) { return "<b>" + g[0] + "</b>"; }).join("") + "</div>" + pairList(n);
    } else {
      var c = vCols(n), sp = vSplit(n), cur = n.ccol ? -1 : (n.cpal || 0) % VPALS.length;
      var pic2 = o && "pic2" in o ? o.pic2 : (insOf(n)[1] && byId(insOf(n)[1]));
      var sw = function (cs) { return '<span class="vc-sw">' + cs.slice(0, 4).map(function (x) { return '<i style="background:' + x + '"></i>'; }).join("") + "</span>"; };
      h += '<div class="bn-lab vc-lab">Palette</div><div class="vc-pal' + (n.cpopen ? " open" : "") + '"><button type="button" class="vc-pbtn" data-vcpo>' + sw(c) + "<b>" + esc(vPalName(n)) + "</b></button>" + palList(n) + "</div>" +
        (pic2 ? '<button type="button" class="vc-from" data-vcfrom="' + pic2.id + '">⌖ Take colours from ' + (pic2.label || "@2") + "</button>" : o && o.hint === "" ? "" : '<div class="vc-hint">' + ((o && o.hint) || "Connect a second picture to take its colours") + "</div>");
      h += '<div class="bn-lab vc-lab">Roles <small>drag to swap · click to change</small></div><div class="vc-roles">' + VROLES.map(function (r, i) {
        var off = i === 3 && !n.cglow;
        return '<div class="vc-role' + (off ? " off" : "") + '"><label class="vc-s" draggable="true" data-vcr="' + i + '" style="background:' + c[i] + '"><input type="color" value="' + c[i] + '" data-vcc="' + i + '"></label>' +
          "<span><b>" + r[0] + "</b><small>" + r[1] + "</small></span>" +
          (i < 3 ? "<em>" + sp[i] + "%</em>" : '<button type="button" class="vc-tg' + (n.cglow ? " on" : "") + '" data-vcglow>' + (n.cglow ? "On" : "Off") + "</button>") + "</div>"; }).join("") + "</div>";
      h += '<div class="bn-lab vc-lab">Balance</div><div class="vc-bar" data-vcbar>' + [0, 1, 2].map(function (i) {
        return '<div style="width:' + sp[i] + "%;background:" + c[i] + ";color:" + (vDark(c[i]) ? "#fff" : "#222") + '">' + sp[i] + "</div>"; }).join("") +
        '<i data-vcdiv="0" style="left:' + sp[0] + '%"></i><i data-vcdiv="1" style="left:' + (sp[0] + sp[1]) + '%"></i></div>';
      h += '<div class="vc-chips">' + VSPLITS.map(function (x) { var on = x[2].join() === sp.join(); return '<button type="button" data-vcsplit="' + x[0] + '"' + (on ? ' class="on"' : "") + ">" + x[1] + "</button>"; }).join("") + "</div>";
      h += '<div class="bn-row"><span>Finish</span>' + seg("vcfin", [["matte", "Matte"], ["satin", "Satin"], ["gloss", "Gloss"]], n.cfin || "satin") + "</div>";
    }
    h += '<div class="vf-rec"><small>Vistiq will make (you don\'t type this)</small>' + esc(varyLine(n)) + "</div>";
    if (!(o && o.noCount)) h += '<div class="bn-row"><span>Variations</span>' + seg("nv", [[1, "1"], [2, "2"], [4, "4"]], n.vars || 2) + "</div>";
    return h;
  }
  // the same panel inside Focus view (shell.js): one state object, its own handlers
  window.VSLights = LIGHTS;     // Focus view's Relight uses the same presets (Dec 2026, 12th)
  // ---- Make 3D (Dec 2026, 13th): pictures round a ring (Front · Right · Back · Left), what it's for, Fine-tune ----
  var M3V = [["front", "Front", 50, 22], ["right", "Right", 84, 50], ["back", "Back", 50, 80], ["left", "Left", 16, 50]];
  var M3G = [["quick", "◎", "Quick look", "check the shape fast"], ["present", "✦", "Presentation Mode", "textured, to show and render"],
             ["edit", "✎", "Edit", "clean quads for Blender"], ["print", "⬡", "Print / CAD", "dense shape, no texture"]];
  var M3GO = { quick: ["light", "tri", "none"], present: ["balanced", "tri", "2k"], edit: ["balanced", "quad", "2k"], print: ["fine", "tri", "none"] };
  var M3F = { light: "10k", balanced: "50k", fine: "200k" };
  var M3SUB = '<div class="b-msub"><button type="button" class="b-msubh">Export 3D model<span class="b-more">›</span></button><div class="b-mfly">' +
    [["glb", "GLB", "web, Blender, KeyShot"], ["fbx", "FBX", "Blender, Maya, 3ds Max"], ["obj", "OBJ", "opens almost anywhere"], ["iges", "IGES (mesh)", "CAD, faceted"]].map(function (f) { return '<button type="button" data-m="m3:' + f[0] + '">' + f[1] + "<small>" + f[2] + "</small></button>"; }).join("") +
    '<div class="b-mnote">Kept in Vistiq for a week: export to keep it</div></div></div>';
  function m3Views(st, front) { var v = {}; M3V.forEach(function (k) { var x = (st.views || {})[k[0]]; if (x && x.path) v[k[0]] = x; }); if (!v.front && front && front.path && !(st.views && st.views.front === null)) v.front = front; return v; }
  function m3Choice(st) { var g = M3GO[st.goal || "present"], f = st.fine || {}; return [f.detail || g[0], f.surface || g[1], f.texture || g[2]]; }
  function m3Eng(st, n) { return st.eng || (n > 1 ? "pro" : "standard"); }
  function m3Price(st, n) {
    var e = m3Eng(st, n), c = m3Choice(st);
    var usd = e === "pro" ? 0.5 : ({ none: 0.2, "2k": 0.3, "4k": 0.4 }[c[2]] + (c[0] === "fine" ? 0.2 : 0) + (c[1] === "quad" ? 0.05 : 0));
    return { usd: Math.round(usd * 100) / 100, cr: Math.round(usd / 0.0336 * 10) / 10, eng: e };
  }
  function m3Line(st, n) {
    var p = m3Price(st, n), c = m3Choice(st), g = (M3G.filter(function (x) { return x[0] === (st.goal || "present"); })[0] || M3G[1])[2];
    return (p.eng === "pro" ? "Pro · Meshy 6" : "Standard · Tripo 3D") + " · " + g + ": " + M3F[c[0]] + " faces" + (c[1] === "quad" ? ", quads" : "") + (c[2] === "none" ? ", no texture" : ", " + c[2].toUpperCase() + " texture") +
      " · " + p.cr + " credits · about $" + p.usd.toFixed(2);
  }
  function m3HTML(st, o) {
    o = o || {}; var v = m3Views(st, o.front), n = Object.keys(v).length, e = m3Eng(st, n), c = m3Choice(st), pr = m3Price(st, n);
    var h = '<div class="m3"><div class="m3-ring"><i class="m3-o"></i><span class="m3-c">◆</span>';
    M3V.forEach(function (k) {
      var off = e === "standard" && k[0] !== "front";
      if (off) { h += '<button type="button" class="m3-v m3-off" data-m3pro title="Pro uses all four views" style="left:' + k[2] + "%;top:" + k[3] + '%">🔒<small>' + k[1] + "</small></button>"; return; }
      var x = v[k[0]], pos = 'style="left:' + k[2] + "%;top:" + k[3] + '%' + (x ? ";background-image:url(" + (x.preview || thumbOf(x.path) || "") + ")" : "") + '"';
      h += x ? '<button type="button" class="m3-v f' + (st.menu === k[0] ? " on" : "") + '" data-m3v="' + k[0] + '" ' + pos + '><span class="m3-x" data-m3x="' + k[0] + '">×</span><b>' + k[1] + "</b></button>"
             : '<button type="button" class="m3-v' + (st.menu === k[0] ? " on" : "") + '" data-m3v="' + k[0] + '" ' + pos + '>+<small>' + k[1] + "</small></button>";
    });
    if (st.menu) h += '<div class="m3-menu">' + (o.board ? '<button type="button" data-m3s="board">▦ Pick a tile on the board</button>' : o.cur ? '<button type="button" data-m3s="cur">▦ This picture</button>' : "") +
      '<button type="button" data-m3s="file">＋ From computer…</button><button type="button" data-m3s="paste">⧉ Paste (' + (/Mac/i.test(navigator.platform || "") ? "⌘" : "Ctrl ") + 'V)</button></div>';
    h += '</div><div class="m3-eng"><button type="button" class="m3-badge" data-m3e>' + (e === "pro" ? "Pro" : "Standard") + " <small>· " + (e === "pro" ? n : Math.min(n, 1)) + (e === "pro" && n !== 1 ? " views" : " view") + "</small> " + (st.engOpen ? "▴" : "▾") + "</button>" +
      '<span class="m3-tip">' + (e === "pro" ? "drop a picture on its side" : "Pro uses all 4 views") + "</span>";
    if (st.engOpen) h += '<div class="m3-emenu"><button type="button" data-m3eng="standard"' + (e === "standard" ? ' class="on"' : "") + '><b>' + (e === "standard" ? "✓ " : "") + "Standard</b><em>" + m3Price(Object.assign({}, st, { eng: "standard" }), n).cr + ' cr</em><small>Tripo 3D · one picture, quick</small></button>' +
      '<button type="button" data-m3eng="pro"' + (e === "pro" ? ' class="on"' : "") + '><b>' + (e === "pro" ? "✓ " : "") + "Pro</b><em>" + m3Price(Object.assign({}, st, { eng: "pro" }), n).cr + " cr</em><small>Meshy 6 · 1–4 views, truest shape</small></button></div>";
    h += '</div><div class="bn-lab">What is it for?</div><div class="m3-goals">' + M3G.map(function (g) {
      return '<button type="button" class="m3-g' + ((st.goal || "present") === g[0] ? " on" : "") + '" data-m3g="' + g[0] + '"><i>' + g[1] + "</i><b>" + g[2] + "</b><small>" + g[3] + "</small></button>"; }).join("") + "</div>";
    h += '<button type="button" class="m3-more" data-m3f><span>Fine-tune</span><span>' + (st.fopen ? "▴" : "▾") + "</span></button>";
    if (st.fopen) {
      var pills = function (key, opts, cur) { return '<span class="m3-p">' + opts.map(function (x) { return '<button type="button" data-m3k="' + key + ":" + x[0] + '"' + (cur === x[0] ? ' class="on"' : "") + ">" + x[1] + "</button>"; }).join("") + "</span>"; };
      h += '<div class="m3-fine"><div><span>Detail</span>' + pills("detail", [["light", "Light"], ["balanced", "Balanced"], ["fine", "Fine"]], c[0]) + "</div>" +
        '<div><span>Surface</span>' + pills("surface", [["tri", "Triangles"], ["quad", "Quads"]], c[1]) + "</div>" +
        '<div><span>Texture</span>' + pills("texture", [["none", "None"], ["2k", "2K"], ["4k", "4K"]], c[2]) + "</div></div>";
    }
    return h + "</div>";
  }
  // one set of clicks for the board window and Focus view; set(view, info) puts a picture in a place
  function m3Click(b, st, ctx) {
    var g = function (a) { return b.getAttribute(a); };
    if (b.hasAttribute("data-m3pro")) { st.eng = "pro"; st.menu = null; st.engOpen = false; }
    else if (b.hasAttribute("data-m3x")) { st.views = st.views || {}; st.views[g("data-m3x")] = null; st.menu = null; }
    else if (b.hasAttribute("data-m3v")) { var k = g("data-m3v"); st.menu = st.menu === k ? null : k; st.engOpen = false; }
    else if (b.hasAttribute("data-m3s")) {
      var where = st.menu, how = g("data-m3s"), put = function (info) { if (info && info.path) { st.views = st.views || {}; st.views[where] = { path: info.path, preview: info.preview || "", name: info.name || "" }; } ctx.redraw(); };
      st.menu = null;
      if (how === "board") ctx.pick(where);
      else if (how === "cur") put(ctx.cur && ctx.cur());
      else if (how === "file") (VS().api() || {}).studio_pick().then(put);
      else if (how === "paste") (VS().api() || {}).studio_paste().then(function (r) { if (!r || !r.path) VS().toast("Nothing to paste: copy a picture first"); put(r); });
    }
    else if (b.hasAttribute("data-m3e")) { st.engOpen = !st.engOpen; st.menu = null; }
    else if (b.hasAttribute("data-m3eng")) { st.eng = g("data-m3eng"); st.engOpen = false; }
    else if (b.hasAttribute("data-m3g")) { st.goal = g("data-m3g"); st.fine = {}; }
    else if (b.hasAttribute("data-m3f")) st.fopen = !st.fopen;
    else if (b.hasAttribute("data-m3k")) { var kv = g("data-m3k").split(":"); st.fine = Object.assign({}, st.fine || {}); st.fine[kv[0]] = kv[1]; }
    else return false;
    return true;
  }
  // start one: views as paths, the model lands through cb(event)
  var M3CB = {}, PICK3 = null;
  // "Pick a tile on the board": the next picture clicked goes into that place
  document.addEventListener("pointerdown", function (e) {
    if (!PICK3 || !root || !root.contains(e.target)) return;
    var el = e.target.closest && e.target.closest(".b-tile[data-id]");
    if (!el) { if (!e.target.closest(".b-node")) PICK3 = null; return; }
    var t = byId(el.getAttribute("data-id")), n = nodeById(PICK3.nid);
    if (t && t.path && n) { n.m3 = n.m3 || {}; n.m3.views = n.m3.views || {}; n.m3.views[PICK3.view] = { path: t.path, preview: thumbs[t.path] || "", name: t.name }; save(); renderNodes(); }
    PICK3 = null; e.stopPropagation(); e.preventDefault();
  }, true);
  function m3Start(st, front, cb) {
    var v = m3Views(st, front), views = {}; Object.keys(v).forEach(function (k) { views[k] = v[k].path; });
    if (!Object.keys(views).length) { VS().toast("Add a picture first"); return false; }
    var oo = VS().S.status && VS().S.status.online;
    if (!oo || !oo.has_mu) { VS().toast("Make 3D needs a MuAPI key: add it in Settings"); return false; }
    var id = "m3" + Date.now(); M3CB[id] = cb; hook();
    call("studio_make3d", { id: id, views: views, goal: st.goal || "present", fine: st.fine || {}, engine: st.eng || "" }).then(function (r) {
      if (r && r.error) { delete M3CB[id]; cb({ state: "error", error: r.error }); }
    });
    return id;
  }
  window.VSMake3D = { html: m3HTML, click: m3Click, line: m3Line, start: m3Start, views: m3Views, cb: M3CB };
  window.VSVary = { click: varyClick, load: vcusLoad, html: varyHTML, texts: varyTexts, colours: vColoursOf, splits: VSPLITS, cols: vCols, split: vSplit };
  // Upscale's magnifier (Dec 2026, 12th): over the picture the cursor is a round glass showing that spot upscaled
  // (made with the Local upscaler, free; until it's ready the glass shows the picture enlarged); hold the mouse
  // button down to see the old, low-res spot. Results are kept per spot and size, so moving back is instant.
  var LCACHE = {}, VDRAG = false;
  function lensAttach(box, info) {
    if (box.__lens) return box.__lens;
    var el = document.createElement("div"); el.className = "up-glass"; el.innerHTML = '<i class="ug-img"></i><em class="ug-tag"></em><b class="ug-spin"></b>';
    box.appendChild(el);
    var st = { u: -1, v: -1, old: false, tm: 0, inside: false };
    // Dec 2026: on a finished upscale: hover = the upscaled picture up close, hold = the original at the same spot
    function key(u, v) { var i = info(); return i.path + "|" + Math.round(u * 48) + "|" + Math.round(v * 48); }
    function paint() {
      var i = info(), img = box.querySelector("img"); if (!img) return;
      el.hidden = !st.inside;
      if (!st.inside) return;
      var r = img.getBoundingClientRect(), br = box.getBoundingClientRect();
      el.style.left = (r.left - br.left + st.u * r.width) + "px"; el.style.top = (r.top - br.top + st.v * r.height) + "px";
      var c = LCACHE[key(st.u, st.v)], im = el.querySelector(".ug-img"), tag = el.querySelector(".ug-tag");
      if (!i.path) { el.hidden = true; return; }
      if (c && c.after) {
        im.style.backgroundImage = 'url("' + (st.old ? c.before : c.after) + '")'; im.style.backgroundSize = "cover"; im.style.backgroundPosition = "center";
        tag.textContent = st.old ? "Before" : "Upscaled"; el.classList.remove("wait");
      } else {
        // the picture enlarged until the upscaled spot is ready
        var Z = 4, G = el.offsetWidth || 120;
        im.style.backgroundImage = 'url("' + img.src + '")'; im.style.backgroundSize = (r.width * Z) + "px " + (r.height * Z) + "px";
        im.style.backgroundPosition = (G / 2 - st.u * r.width * Z) + "px " + (G / 2 - st.v * r.height * Z) + "px";
        tag.textContent = st.old ? "Before" : "Upscaled"; el.classList.toggle("wait", !(c && c.error));
      }
    }
    function want() {
      clearTimeout(st.tm);
      st.tm = setTimeout(function () {
        var i = info(), k = key(st.u, st.v); if (!i.path || !i.before || LCACHE[k]) return;
        LCACHE[k] = { busy: true };
        var u = Math.round(st.u * 48) / 48, v = Math.round(st.v * 48) / 48, G = (el.offsetWidth || 128) * (window.devicePixelRatio || 1);
        var du = G / Math.max(1, i.w || 4000) / 2, dv = G / Math.max(1, i.h || 3000) / 2;   // the upscaled pixels 1:1
        var u0 = Math.max(0, u - du), u1 = Math.min(1, u + du), v0 = Math.max(0, v - dv), v1 = Math.min(1, v + dv), A = VS().api() || {};
        Promise.all([A.studio_region(i.path, u0, v0, u1, v1, Math.round(G)), A.studio_region(i.before, u0, v0, u1, v1, Math.round(G))]).then(function (r) {
          LCACHE[k] = r[0] && r[1] ? { after: r[0].src, before: r[1].src } : { error: "Couldn't load it" };
          paint();
        });
      }, 250);
    }
    box.addEventListener("pointermove", function (e) {
      var img = box.querySelector("img"); if (!img) return; var r = img.getBoundingClientRect();
      var u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
      st.inside = u >= 0 && u <= 1 && v >= 0 && v <= 1; st.u = Math.max(0, Math.min(1, u)); st.v = Math.max(0, Math.min(1, v));
      if (!info().path) { st.inside = false; el.hidden = true; return; }
      paint(); if (st.inside) want();
    });
    box.addEventListener("pointerleave", function () { st.inside = false; st.old = false; paint(); });
    box.addEventListener("pointerdown", function (e) { if (e.button !== 0 || !st.inside || !info().path) return; e.preventDefault(); e.stopPropagation(); st.old = true; paint(); }, true);
    window.addEventListener("pointerup", function () { if (st.old) { st.old = false; paint(); } });
    box.__lens = { paint: paint };
    return box.__lens;
  }
  // a finished upscale and the picture it came from
  function upPair(t) {
    if (!t || !t.path || !t.info || t.info.what !== "Upscale") return null;
    var s0 = byId(t.from); if (!s0 || !s0.path) return null;
    return { path: t.path, before: s0.path, w: t.w, h: t.h };
  }
  // Dec 2026: double-click a finished upscale: a big look with the glass (hover = upscaled, hold = original),
  // Esc to close, Export from the bar below
  function upView(t) {
    var pr = upPair(t); if (!pr) return;
    var ov = document.createElement("div"); ov.className = "up-view";
    ov.innerHTML = '<div class="uv-pic"><img src="' + (thumbOf(t.path) || "") + '" alt="" draggable="false"></div>' +
      '<div class="uv-bar"><span>' + esc(t.name || "") + (t.w ? " · " + t.w + " × " + t.h : "") + '</span><span class="uv-hint">Hover to look closer · hold for the original · Esc to close</span>' +
      '<button type="button" data-uv="focus">Open in Focus</button><button type="button" class="pri" data-uv="export">Export</button><button type="button" class="x" data-uv="close" title="Close (Esc)">×</button></div>';
    document.body.appendChild(ov);
    var full = VS().api() && VS().api().studio_region;
    if (full) VS().api().studio_region(t.path, 0, 0, 1, 1, 2400).then(function (g) { var im = ov.querySelector(".uv-pic img"); if (g && im) im.src = g.src; });
    lensAttach(ov.querySelector(".uv-pic"), function () { return upPair(byId(t.id)) || {}; });
    function close() { ov.remove(); document.removeEventListener("keydown", key, true); }
    function key(e) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }
    document.addEventListener("keydown", key, true);
    ov.addEventListener("click", function (e) {
      var b = e.target.closest("[data-uv]"); if (!b) { if (e.target === ov) close(); return; }
      var a = b.getAttribute("data-uv");
      if (a === "close") close(); else if (a === "export") download([t]); else if (a === "focus") { close(); open(t); }
    });
  }
  function peekHTML(n) {
    var t = byId(insOf(n)[0]), th = t && thumbOf(t.path); if (!th) return "";
    var k = n.scale === "max" ? 4 : +(n.scale || 2), out = t.w ? (n.scale === "max" ? "up to the largest size" : Math.round(t.w * k) + " × " + Math.round(t.h * k)) : "";
    return '<div class="up-pv" data-uppv="' + n.id + '"><img src="' + th + '" alt="" draggable="false"></div>' +
      (out ? '<div class="up-out">' + t.w + " × " + t.h + " → <b>" + out + "</b></div>" : "") + '<div class="up-note">When it\'s done, double-click the new picture to compare it with the original</div>';
  }
  function peekPair() { return ""; }
  window.VSLens = { attach: lensAttach, pair: function (id) { return upPair(byId(id)); } };
  window.VSPeek = { pair: peekPair };
  function vDark(hex) { var h = (hex || "#888").replace("#", ""); return (parseInt(h.substr(0, 2), 16) * 0.3 + parseInt(h.substr(2, 2), 16) * 0.59 + parseInt(h.substr(4, 2), 16) * 0.11) < 140; }
  // the main colours of a picture, biggest area first (a quick 4-colour sort of a small copy)
  function vColoursOf(src, done) {
    var im = new Image(); im.crossOrigin = "anonymous";
    im.onload = function () {
      try {
        var cv = document.createElement("canvas"), W = 48, H = Math.max(8, Math.round(48 * im.height / Math.max(1, im.width))); cv.width = W; cv.height = H;
        var g = cv.getContext("2d"); g.drawImage(im, 0, 0, W, H); var d = g.getImageData(0, 0, W, H).data, px = [];
        for (var q = 0; q < d.length; q += 4) px.push([d[q], d[q + 1], d[q + 2]]);
        var cs = [px[0], px[Math.floor(px.length / 3)], px[Math.floor(2 * px.length / 3)], px[px.length - 1]].map(function (x) { return x.slice(); }), cnt = [0, 0, 0, 0];
        for (var it = 0; it < 8; it++) {
          var sum = cs.map(function () { return [0, 0, 0, 0]; });
          px.forEach(function (p3) { var bi = 0, bd = 1e9; cs.forEach(function (c2, j) { var dd2 = (c2[0] - p3[0]) * (c2[0] - p3[0]) + (c2[1] - p3[1]) * (c2[1] - p3[1]) + (c2[2] - p3[2]) * (c2[2] - p3[2]); if (dd2 < bd) { bd = dd2; bi = j; } });
            sum[bi][0] += p3[0]; sum[bi][1] += p3[1]; sum[bi][2] += p3[2]; sum[bi][3]++; });
          cs = sum.map(function (s2, j) { return s2[3] ? [s2[0] / s2[3], s2[1] / s2[3], s2[2] / s2[3]] : cs[j]; }); cnt = sum.map(function (s2) { return s2[3]; });
        }
        var hx = function (c2) { return "#" + c2.map(function (v) { return ("0" + Math.round(v).toString(16)).slice(-2); }).join(""); };
        var ord = [0, 1, 2, 3].sort(function (a, b) { return cnt[b] - cnt[a]; });
        done(ord.map(function (j) { return hx(cs[j]); }));
      } catch (e) { done(null); }
    };
    im.onerror = function () { done(null); };
    im.src = src;
  }
  // Dec 2026 (11th, v2): the timeline (like Vizcom). n.kf = [{f: 0..1, id|null}] in time order: the first picture is
  // the Start (0 s), the last the End; pictures between are keyframes at their time. Empty "+" slots wait for a picture.
  // A segment (words for that stretch) between each two pictures; n.segs keyed "idA>idB".
  function adur(n, eng) { var d = +n.dur || 5; if (eng !== "pro") { d = d <= 7 ? 5 : d <= 12 ? 10 : 15; } return Math.max(3, Math.min(15, Math.round(d))); }
  function kfSync(n) {
    var ins = insOf(n), kf = (n.kf || []).filter(function (e) { return !e.id || ins.indexOf(e.id) >= 0; });
    var has = {}; kf.forEach(function (e) { if (e.id) has[e.id] = 1; });
    ins.forEach(function (id) {
      if (has[id]) return;
      var filled = kf.filter(function (e) { return e.id; }), hole = kf.filter(function (e) { return !e.id; }).sort(function (x, y) { return x.f - y.f; })[0];
      if (hole) { hole.id = id; return; }
      if (!filled.length) { kf.push({ f: 0, id: id }); return; }
      if (filled.length === 1) { kf.push({ f: 1, id: id }); return; }
      // a third picture goes into the widest gap between two pictures
      var fs = filled.map(function (e) { return e.f; }).sort(function (x, y) { return x - y; }), best = 0;
      for (var i = 1; i < fs.length; i++) if (fs[i] - fs[i - 1] > fs[best + 1] - fs[best]) best = i - 1;
      kf.push({ f: (fs[best] + fs[best + 1]) / 2, id: id });
    });
    kf.sort(function (x, y) { return x.f - y.f; });
    var fl = kf.filter(function (e) { return e.id; });
    if (fl.length) fl[0].f = Math.min(fl[0].f, 0) || 0;
    if (fl.length > 1) fl[fl.length - 1].f = 1;
    if (fl.length) { fl[0].f = 0; kf = kf.filter(function (e) { return e.id || (e.f > 0 && e.f < 1); }); }
    kf.sort(function (x, y) { return x.f - y.f; });
    n.kf = kf;
    // the picture order follows time
    var ord = kf.filter(function (e) { return e.id; }).map(function (e) { return e.id; });
    if (ord.join() !== ins.join()) { n.ins = ord; n.from = ord[0] || null; }
    return kf;
  }
  function aSegs(n, eng, dur) {
    var fl = (n.kf || []).filter(function (e) { return e.id; });
    if (eng !== "pro" && fl.length > 2) fl = [fl[0], fl[fl.length - 1]];
    var out = [], segs = n.segs || {};
    if (fl.length < 2) { out.push({ key: fl.length ? fl[0].id : "start", a: 0, b: dur }); }     // a segment is named by the picture it starts from
    else for (var i = 1; i < fl.length; i++) out.push({ key: fl[i - 1].id, a: Math.round(fl[i - 1].f * dur), b: Math.round(fl[i].f * dur) });
    out.forEach(function (sg, i) { sg.text = segs[sg.key] != null ? segs[sg.key] : (i === 0 ? (n.text || "") : ""); });
    return out;
  }
  var VINFO = null;
  function animHTML(n) {
    vinfo();
    var ins = insOf(n), mode = amode(n), eng = n.aeng === "pro" ? "pro" : "standard", o = vopts();
    var dur = adur(n, eng), res = o.res.indexOf(n.ares) >= 0 ? n.ares : "720p", maxR = o.max_refs || 5;
    var fr = function (id, lab, i, extra) { var t = id && byId(id), th = t && thumbOf(t.path);
      return '<div class="ba-fr' + (t ? " on" : "") + '" data-afr="' + i + '"' + (extra || "") + '>' + (th ? '<img src="' + th + '" alt="" draggable="false">' : "<span>＋</span>") +
        "<em>" + lab + "</em>" + (t ? '<button type="button" data-nin="' + id + '" title="Disconnect">×</button>' : "") + "</div>"; };
    var h = seg("nam", [["se", "Frames"], ["refs", "From reference images"]], mode);
    if (mode === "se") {
      var kf = kfSync(n), fl = kf.filter(function (e) { return e.id; }), std = eng !== "pro";
      var shown = std && fl.length > 2 ? kf.filter(function (e) { return e === fl[0] || e === fl[fl.length - 1]; }) : kf;
      if (!std && fl.length > 10) shown = kf.filter(function (e) { return !e.id || fl.indexOf(e) < 9 || e === fl[fl.length - 1]; });
      // pictures sit at their time, nudged apart so they never cover each other (the ruler dots stay exact)
      var TW = nodeW(n) - 28, CW = 50, xs = shown.map(function (e) { return e.f * (TW - CW); });
      for (var q = 1; q < xs.length; q++) xs[q] = Math.max(xs[q], xs[q - 1] + CW + 3);
      for (q = xs.length - 1; q >= 0; q--) { xs[q] = Math.min(xs[q], (q === xs.length - 1 ? TW - CW : xs[q + 1] - CW - 3)); }
      var cells = shown.map(function (e, i) {
        var lab = Math.round(e.f * dur) + "s", st = ' style="left:' + Math.max(0, xs[i]).toFixed(1) + 'px"';
        if (!e.id) return '<div class="ba-fr ba-hole" data-kh="' + kf.indexOf(e) + '"' + st + "><span>＋</span><em>" + lab + '</em><button type="button" data-kx="' + kf.indexOf(e) + '" title="Remove">×</button></div>';
        var mid = e !== fl[0] && e !== fl[fl.length - 1];
        return fr(e.id, lab, ins.indexOf(e.id), st + (mid && !std ? ' data-kd="' + kf.indexOf(e) + '"' : ""));
      });
      if (!fl.length) cells.push('<div class="ba-fr ba-hole" style="left:0"><span>＋</span><em>0s</em></div>');
      if (fl.length === 1 && !kf.some(function (e) { return !e.id; })) cells.push('<div class="ba-fr ba-hole" style="left:' + (nodeW(n) - 28 - 50) + 'px"><span>＋</span><em>' + dur + "s</em></div>");
      h += '<div class="ba-tl" data-ntl="' + n.id + '">' + cells.join("") + "</div>";
      var ticks = ""; for (var s2 = 0; s2 <= dur; s2++) ticks += '<i style="left:' + (s2 / dur * 100).toFixed(2) + '%"></i>';
      var dots = shown.map(function (e) { return '<b style="left:' + (e.f * 100).toFixed(2) + '%"></b>'; }).join("");
      h += '<div class="ba-rul" data-nrul="' + n.id + '" data-dur="' + dur + '" title="' + (std ? "Keyframes are a Pro feature: click to switch and add one" : "Click to add a keyframe here") + '">' + ticks + dots +
        '<span class="ba-add">+</span><span class="ba-tip"></span></div>';
      if (std && fl.length > 2) h += '<div class="bn-est">Standard uses the Start and End only: pick Pro to use the keyframes</div>';
      h += '<div class="ba-dur"><span>Duration</span><input type="range" data-ndur min="' + (std ? 5 : 3) + '" max="15" step="' + (std ? 5 : 1) + '" value="' + dur + '" style="--p:' + ((dur - (std ? 5 : 3)) / (std ? 10 : 12) * 100) + '%"><b>' + dur + " s</b></div>";
      var sg = aSegs(n, eng, dur), op = n.sego != null && n.sego < sg.length ? n.sego : 0;
      h += sg.map(function (x, i) {
        return '<div class="ba-sg' + (i === op ? " open" : "") + '"><button type="button" class="ba-sgh" data-sgo="' + i + '"><span>' + x.a + "–" + x.b + "s</span><b>Segment " + (i + 1) + "</b><i>" + (i === op ? "▴" : "▾") + "</i></button>" +
          (i === op ? '<textarea rows="2" data-sgt="' + esc(x.key) + '" placeholder="' + (i === 0 ? "Describe the transition, e.g. man in helmet walks up to the bike" : "Describe the transition…") + '">' + esc(x.text) + "</textarea>" : (x.text ? '<div class="ba-sgp">' + esc(x.text) + "</div>" : "")) + "</div>";
      }).join("");
    } else {
      var rs = ins.slice(0, maxR);
      h += '<div class="ba-frs many">' + rs.map(function (id, i) { return fr(id, "@" + (i + 1), i, ' draggable="true"'); }).join("") + (rs.length < maxR ? fr(null, "@" + (rs.length + 1), rs.length) : "") + "</div>";
      h += ntArea(n, 2, "Describe the video; name pictures with @, e.g. the shoe in @1 walks down the street in @2");
      var dur2 = dur;
      h += '<div class="ba-dur"><span>Duration</span><input type="range" data-ndur min="' + (eng !== "pro" ? 5 : 3) + '" max="15" step="' + (eng !== "pro" ? 5 : 1) + '" value="' + dur2 + '" style="--p:' + ((dur2 - (eng !== "pro" ? 5 : 3)) / (eng !== "pro" ? 10 : 12) * 100) + '%"><b>' + dur2 + " s</b></div>";
    }
    var sel = function (k, list, on) { return '<label class="ba-pill"><select data-nsel="' + k + '">' + list.map(function (x) { return '<option value="' + x[0] + '"' + (String(on) === String(x[0]) ? " selected" : "") + ">" + x[1] + "</option>"; }).join("") + "</select></label>"; };
    h += '<div class="ba-opts">' + sel("ares", o.res.map(function (r) { return [r, r]; }), res) + sel("aspect", [["", "Auto"], ["16:9", "16:9"], ["9:16", "9:16"], ["1:1", "1:1"]], n.aspect || "") +
      '<button type="button" class="ba-pill ba-snd' + (n.sound ? " on" : "") + '" data-nas="' + (n.sound ? "0" : "1") + '">Sound <i></i></button>' +
      sel("aeng", [["standard", "Standard"], ["pro", "Pro"]], eng).replace("ba-pill", "ba-pill ba-eng") + "</div>";
    if (!VKEY) h += '<button type="button" class="ba-key" data-nkey>Add your MuAPI key in Settings to animate</button>';
    var a = ANIMS[n.id];
    if (a && a.state === "run") h += '<div class="bn-prog"><i style="width:' + Math.round((a.frac || 0) * 100) + '%"></i></div><div class="bn-est">' + esc(a.message || "Working") + "</div>";
    else if (a && a.state === "error") h += '<div class="bn-err">' + esc(a.message) + "</div>";
    return h;
  }
  function animFoot(n) {
    var eng = n.aeng === "pro" ? "pro" : "standard", o = vopts(), res = o.res.indexOf(n.ares) >= 0 ? n.ares : "720p";
    if (eng === "pro" && res === "480p") res = "720p";
    return '<div class="ba-foot">' + (eng === "pro" ? "Pro" : "Standard") + " · " + adur(n, eng) + " s · " + res + "</div>";
  }
  function animRun(n) {
    var ins = insOf(n), mode = amode(n), eng = n.aeng === "pro" ? "pro" : "standard", o = vopts();
    var dur = adur(n, eng), res = o.res.indexOf(n.ares) >= 0 ? n.ares : "720p";
    if (!VKEY) { VS().toast("Add your MuAPI key in Settings first"); return; }
    var pics = ins.map(byId).filter(function (t) { return t && t.path; });
    if (!pics.length) { VS().toast(mode === "refs" ? "Add a reference picture first" : "Connect a start picture first"); return; }
    var spec = { engine: eng, mode: mode === "refs" ? "refs" : "frames", text: n.text || "", resolution: res, duration: dur, aspect: n.aspect || "", sound: !!n.sound };
    if (mode === "refs") spec.refs = pics.slice(0, o.max_refs || 5).map(function (t) { return t.path; });
    else {
      kfSync(n);
      var fl = n.kf.filter(function (e) { return e.id && byId(e.id) && byId(e.id).path; });
      if (eng !== "pro" && fl.length > 2) fl = [fl[0], fl[fl.length - 1]];
      if (fl.length > 10) fl = fl.slice(0, 9).concat([fl[fl.length - 1]]);
      spec.start = byId(fl[0].id).path; if (fl.length > 1) spec.end = byId(fl[fl.length - 1].id).path;
      spec.keys = fl.slice(1, -1).map(function (e) { return byId(e.id).path; });
      spec.times = fl.map(function (e) { return Math.round(e.f * dur); });
      spec.segs = aSegs(n, eng, dur).map(function (x) { return { a: x.a, b: x.b, text: x.text || "" }; });
      spec.text = spec.segs.map(function (x) { return x.text; }).filter(Boolean).join(" ");
    }
    var s0 = pics[0], id = n.id + "_" + Date.now().toString(36);
    spec.id = id;
    ANIMS[n.id] = { state: "run", frac: 0.02, message: "Starting", job: id }; ANIMS[id] = n.id;
    var ar = (n.aspect || "").split(":"), vw = s0.w || 1600, vh = ar.length === 2 ? Math.round(vw * ar[1] / ar[0]) : (s0.h || 900);
    var ph = { id: "vw" + id, kind: "upload", vwait: true, name: "Video · " + dur + " s", w: vw, h: vh, thumb: thumbOf(s0.path), frac: 0.02, made: Date.now() };
    var done = B.tiles.filter(function (k) { return k.via === n.id || (k.vwait && k.vnode === n.id); }).length, sw = tileW(ph), sh = tileH(ph);
    ph.vnode = n.id; ph.x = n.x + nodeW(n) + 70 + (done % 4) * (sw + 30); ph.y = n.y + Math.floor(done / 4) * (sh + 30);     // rows of 4, like pictures
    B.tiles.push(ph); ANIMS[id + "_tile"] = ph.id; VJOBS[id] = { pid: P.id, nid: n.id, ph: ph }; lastHTML = null; render();
    call("studio_animate", spec).then(function (r) {
      if (!r || !r.ok) { delete VJOBS[id]; ANIMS[n.id] = { state: "error", message: (r && r.error) || "Couldn't start" }; B.tiles = B.tiles.filter(function (k) { return k.id !== ph.id; }); lastHTML = null; render(); }
    });
  }
  var VJOBS = {};      // video id → { pid, nid, ph }: survives switching projects
  function animEvent(d) {
    var v = VJOBS[d.id];
    if (v && (!P || v.pid !== P.id || !loaded)) {        // its project isn't open: keep the progress / result for when it is
      if (d.state === "run") v.ph.frac = d.frac;
      else if (d.state === "error") { delete VJOBS[d.id]; VS().toast(d.message); }
      else v.done = d;
      return;
    }
    if (v && d.state !== "run") delete VJOBS[d.id];
    var nid = ANIMS[d.id] || (v && v.nid), n = nid && nodeById(nid); if (!n) return;
    ANIMS[d.id] = nid;
    var ph = byId(ANIMS[d.id + "_tile"] || (v && v.ph.id));
    if (d.state === "run") { ANIMS[nid] = { state: "run", frac: d.frac, message: d.message, job: d.id }; if (ph) { ph.frac = d.frac; lastHTML = null; render(); } else renderNodes(); return; }
    if (d.state === "error") { ANIMS[nid] = { state: "error", message: d.message }; if (ph) B.tiles = B.tiles.filter(function (k) { return k !== ph; }); lastHTML = null; render(); VS().toast(d.message); return; }
    delete ANIMS[nid]; n.made = (n.made || 0) + 1;
    var src = byId(insOf(n)[0]);
    var t = { id: uid(), kind: "result", video: true, path: d.path, name: d.name, w: d.w, h: d.h, from: src ? src.id : null, via: n.id, made: Date.now(),
              info: { what: "Animate · " + (d.duration || 5) + " s", eng: n.aeng === "pro" ? "pro" : "standard", model: "", text: (n.text || "").trim() } };
    if (ph) { t.x = ph.x; t.y = ph.y; B.tiles[B.tiles.indexOf(ph)] = t; } else { place(t, src ? src.id : null); B.tiles.push(t); }
    save(); lastHTML = null; render(); VS().toast("Video ready · double-click to play");
  }
  function playVideo(t) {
    var old = document.getElementById("b-video"); if (old) old.remove();
    var el = document.createElement("div"); el.id = "b-video"; el.className = "b-compare";
    el.innerHTML = '<button type="button" class="x" title="Close (Esc)">×</button><div class="bv-box"><div class="bv-wait">Loading…</div></div>' +
      '<div class="bv-bar"><span>Kept in Vistiq for a week</span><button type="button" class="bv-dl">⤓ Download</button></div>';
    document.body.appendChild(el);
    call("studio_video_data", t.path).then(function (src) {
      var box = el.querySelector(".bv-box"); if (!box) return;
      box.innerHTML = src ? '<video src="' + src + '" controls autoplay loop playsinline></video>' : '<div class="bv-wait">This video is gone (videos are kept a week)</div>';
    });
    var close = function () { el.remove(); document.removeEventListener("keydown", esc1, true); };
    var esc1 = function (e) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
    document.addEventListener("keydown", esc1, true);
    el.addEventListener("click", function (e) {
      if (e.target.closest(".bv-dl")) { call("studio_video_save", t.path).then(function (r) { if (r && r.ok) VS().toast("Saved · " + r.path); else if (r && r.error) VS().toast(r.error); }); return; }
      if (e.target.closest("video") || e.target.closest(".bv-bar")) return;
      close();      // outside the video (or ×) closes
    });
  }
  function nodeHTML(n) {
    var tl = toolOf(n.kind) || ["", "•", n.kind], body = "", label = "Run", can = true;
    var vars = '<div class="bn-row"><span>Variations</span>' + seg("nv", [[1, "1"], [2, "2"], [4, "4"]], n.vars) + "</div>";
    if (n.kind === "refine") {
      body = insHTML(n) + refsHTML(n) + ntArea(n, 3, "What to change, e.g. tan leather seats, matte black wheels" + (insOf(n).length > 1 ? " · type @ for a picture" : "")) + vars;
      label = "Refine"; can = true;     // Dec 2026 (12th): Mix is Refine with more pictures   // Dec 2026: never muted; empty words are asked for on click
    } else if (n.kind === "relight") {
      body = insHTML(n) + refsHTML(n) + '<div class="bn-chips">' + LIGHTS.map(function (l) { return '<button type="button" data-nl="' + l[0] + '"' + (n.light === l[0] ? ' class="on"' : "") + ">" + l[1] + "</button>"; }).join("") + "</div>" +
        ntArea(n, 2, "Anything more (optional)") + vars;
      label = "Relight";
    } else if (n.kind === "variations") {
      body = varyHTML(n); label = "Generate";
    } else if (n.kind === "3d") {
      // Nov 2026: a small navigator: drag the dot round the ring (or pick an angle), Advanced folded.
      // Dec 2026: the same navigator as in Create: outside views round a top-view car, Driver / Passenger / Rear inside
      body = window.VSNav.html({ v3: n.view || "front-left", iv: n.iview || "", hp: n.pitch != null ? n.pitch : ({ eye: 0, high: 25, low: -20 }[n.height || "eye"]), lv: n.lensv != null ? n.lensv : 1 }) +
        '<div class="bn-col"><span class="bn-lab">Variations</span>' + seg("nv", [[1, "1"], [2, "2"], [4, "4"]], n.vars || 1) + "</div>";
      label = "3D View (beta)";
    } else if (n.kind === "animate") {
      body = animHTML(n); label = "Animate";
    } else if (n.kind === "make3d") {
      n.m3 = n.m3 || {}; body = m3HTML(n.m3, { front: byId(insOf(n)[0]), board: true }); label = "Make 3D model";
    } else if (n.kind === "upscale") {
      body = '<div class="bn-row"><span>Size</span>' + seg("nu", UPS, n.scale) + "</div>" + peekHTML(n);
      label = "Upscale";
    }
    var oo = VS().S.status && VS().S.status.online;
    if (oo && oo.on && n.kind !== "animate" && n.kind !== "make3d") {
      // the engine as three tiles (Nov 2026: was a plain dropdown)
      var en = nodeEngine(n), up = n.kind === "upscale", k = up ? 1 : (n.vars || 1);
      var opts = [];
      if (up || (VS().S.status.local_ready && n.kind !== "variations")) opts.push(["", "Local", up ? "Upscale · free" : "Free"]);    // Variations: online only
      ["standard", "pro"].forEach(function (e) {
        var fm = oo.families && oo.families[(oo.models || []).indexOf(n.imodel) >= 0 ? n.imodel : oo.default_model];
        var cr = fm ? fm[e].credits * k : oo.engines[e].credits[up ? "2K" : (/2k|4k/i.test(VS().S.create.res || "2k") ? "2K" : "1K")] * k;
        var mname = fm ? fm[e].name.replace(/ · .*/, "") : (e === "pro" ? "Nano Banana 3" : "Nano Banana 2.1");    // which model makes it
        opts.push([e, oo.engines[e].label, (up ? "Enhance · " : "") + (Math.round(cr * 10) / 10) + (up ? " cr" : cr === 1 ? " credit" : " credits")]);
      });
      // which online picture model (Dec 2026): Nano Banana with a Google key; Seedream or FLUX with a MuAPI key
      var IM = [["nb", "Nano Banana", "Google key"], ["seedream", "Seedream 5.5", "MuAPI key"], ["flux", "FLUX Kontext · FLUX.2 Pro", "MuAPI key"]];
      if (!up && (oo.models || []).length) {
        var cur = (oo.models || []).indexOf(n.imodel) >= 0 ? n.imodel : oo.default_model;
        var loc = !nodeEngine(n);       // Local: the model choice doesn't apply (greyed until Standard or Pro)
        body += '<div class="bn-col' + (loc ? " bn-off" : "") + '"><span class="bn-lab">Model <small>' + (loc ? "pick Standard or Pro to choose" : "for Standard and Pro") + '</small></span><select class="ba-sel" data-nimodel' + (loc ? " disabled" : "") + ">" + IM.map(function (x) {
          var ok = (oo.models || []).indexOf(x[0]) >= 0;
          return '<option value="' + x[0] + '"' + (cur === x[0] ? " selected" : "") + (ok ? "" : " disabled") + ">" + x[1] + (ok ? "" : " · add a " + x[2] + " in Settings") + "</option>"; }).join("") + "</select></div>";
      }
      body += '<div class="bn-eng"><span class="bn-lab">Engine</span><div class="bn-engs">' + opts.map(function (o) {
        return '<button type="button" data-neng="' + o[0] + '"' + (en === o[0] ? ' class="on"' : "") + "><b>" + o[1] + "</b><small>" + o[2] + "</small></button>";
      }).join("") + "</div></div>";
    }
    var nr = n.kind !== "upscale" && n.kind !== "make3d" ? runsOf(n) : [], nrun = nr.filter(function (r) { return r.state === "run"; }).length;
    var st = n.kind !== "upscale" && nr.length ? '<div class="bn-prog"><i style="width:' + Math.round((n.frac || 0) * 100) + '%"></i></div><div class="bn-est">' +
        (nrun ? nrun + (nrun > 1 ? " runs" : " run") + " making" : "") + (nrun && n.waiting ? " · " : "") + (n.waiting ? n.waiting + " waiting for Local" : "") + "</div>" :
      n.busy ? '<div class="bn-prog"><i style="width:' + Math.round((n.frac || 0) * 100) + '%"></i></div><div class="bn-est">' + esc(n.status || "Working") + "</div>" :
      (n.err ? '<div class="bn-err">' + esc(n.err) + "</div>" : '<div class="bn-est">' + esc(nodeEta(n)) + "</div>");
    if (n.kind === "animate") st = animFoot(n);      // its own progress line; "Pro · 10 s · 720p" under the button
    var done = (n.made || 0) > 0;
    return '<div class="b-node' + (n.busy ? " busy" : "") + (B.selNode === n.id ? " sel" : "") + '" data-nid="' + n.id + '" style="left:' + n.x + "px;top:" + n.y + "px;width:" + nodeW(n) + 'px">' +
      '<div class="bn-h" data-nh="' + n.id + '"><button type="button" class="bn-back" data-nback title="Back to the tools (pick another)"' + (n.busy ? " disabled" : "") + '>‹</button><span class="bn-ic">' + tl[1] + "</span><b>" + tl[2] +
      '</b>' + (n.kind === "animate" ? '<span class="bn-crumb">/ ' + (amode(n) === "refs" ? "References" : "Keyframes") + "</span>" : "") + '<button type="button" class="bn-x" data-nx title="Close">×</button></div>' +
      '<div class="bn-b">' + body + '<button type="button" class="bn-run" data-nr' + ((n.busy && n.kind === "upscale") || !can ? " disabled" : "") + ">" +
        (/^3D View/.test(label) || n.kind === "animate" ? label : n.kind === "upscale" ? (n.busy || n.queued ? "Working…" : done ? label + " again" : label) : (n.busy || n.waiting) ? label + " another" : done ? label + " again" : label) + "</button>" + st + "</div></div>";
  }
  // How long a run takes, from earlier runs on this computer (as Create shows it).
  function mmss(sec) { sec = Math.max(0, Math.round(sec)); return Math.floor(sec / 60) + ":" + ("0" + sec % 60).slice(-2); }
  function nodeEngine(n) {
    var oo = VS().S.status && VS().S.status.online;
    if (!oo || !oo.on) return "";
    if (n.kind === "upscale") return oo.engines[n.engine] ? n.engine : "";
    var e = n.engine != null ? n.engine : VS().engineNow();
    if (!e && (!VS().S.status.local_ready || n.kind === "variations")) e = "standard";
    return oo.engines[e] ? e : "";
  }
  function nodeEta(n) {
    if (n.kind === "make3d") { var v3 = m3Views(n.m3 || {}, byId(insOf(n)[0])); return m3Line(n.m3 || {}, Object.keys(v3).length); }
    if (n.kind === "upscale") return nodeEngine(n) ? VS().onlineCost(nodeEngine(n), 1, "2k") + " · sharper textures, stitching and light, then upscaled here for free" : "";
    if (nodeEngine(n)) return VS().onlineCost(nodeEngine(n), n.vars || 1, VS().S.create.res, n.imodel);
    var t = VS().S.status && VS().S.status.times, k = n.vars || 1;
    if (!t || !t.per) return "The first run loads the models, so it takes a little longer";
    return "About " + mmss(t.per * k + (t.warm ? 0 : (t.load || 0))) + " · " + k + (k > 1 ? " pictures" : " picture") + " · free";
  }
  function left(n) {
    var p = VS().S.create;
    if (n.kind === "upscale" || runNode !== n || !p.started) return "";
    var el = (Date.now() - p.started) / 1000;
    return p.estimate ? (p.estimate > el ? " · about " + mmss(p.estimate - el) + " left" : " · almost done") : " · " + mmss(el);
  }
  // A window's pictures sit in rows of 4 to its right (1 2 3 4, then 5 6 7 8 below), Nov 2026.
  function slot(n, i) {
    var src = byId(n.from), w = src ? tileW(src) : W, h = src ? tileH(src) : PH + 30;
    return { x: n.x + nodeW(n) + 70 + (i % 4) * (w + 30), y: n.y + Math.floor(i / 4) * (Math.max(h, Math.round(w * 0.62) + 60) + 30), w: w, h: h - 30 };
  }
  // Where a run's pictures go (Nov 2026): a new run starts on a new row below the window's earlier pictures, and the
  // whole block moves down until it is clear of every tile and window (also ones you moved into the way).
  function planRun(n, want, run) {
    var src = byId(n.from), w = src ? tileW(src) : W, h = src ? tileH(src) : PH + 30;
    var mine = B.tiles.filter(function (k) { return k.via === n.id; });
    var pend = RUNS.filter(function (r) { return r !== run && r.slots; });
    // Nov 30 2026: a grid of 4 per row to the right of the window, filled in order (1 2 3 4, then the next
    // row): a new run takes the next free cells, whichever engine made the ones before.
    var x0 = n.x + nodeW(n) + 70, y0 = n.gy != null && (mine.length || pend.some(function (r) { return r.n === n; })) ? n.gy : (n.gy = n.y);
    var rects = B.tiles.filter(function (k) { return k.kind !== "frame" && (k.kind !== "live" || liveInWorld()); })
      .map(function (k) { return [k.x, k.y, tileW(k), tileH(k)]; })
      .concat(nodes().filter(function (m) { return m !== n; }).map(function (m) { return [m.x, m.y, nodeW(m), 300]; }))
      .concat([].concat.apply([], nodes().filter(function (m) { return m !== n && m.busy && m.slots; }).map(function (m) {
        return m.slots.slice(m.got || 0).map(function (g) { return [g.x, g.y, g.w, g.h + 30]; }); })))
      .concat([].concat.apply([], pend.map(function (r) { return r.slots.slice(r.got).map(function (g) { return [g.x, g.y, g.w, g.h + 30]; }); })));
    var rowH = Math.max(h, Math.round(w * 0.62) + 60);
    var hit = function (x, y) { return rects.some(function (r) { return r[0] < x + w + 15 && r[0] + r[2] + 15 > x && r[1] < y + h + 15 && r[1] + r[3] + 15 > y; }); };
    var out = [];
    for (var idx = 0; out.length < want && idx < 400; idx++) {
      // rows are tall enough for a taller picture than the source (Dec 2026): a bigger result doesn't block the
      // next row's cells, so 5, 6, 7, 8 line up under 1, 2, 3, 4
      var cx = x0 + (idx % 4) * (w + 30), cy = y0 + Math.floor(idx / 4) * (rowH + 30);
      if (!hit(cx, cy)) { out.push({ x: cx, y: cy, w: w, h: h - 30 }); rects.push([cx, cy, w, h]); }
    }
    (run || n).slots = out;
  }
  // Where the pictures of a run will land: a placeholder each, at the end of the line, until they come.
  function ghosts(n) {
    if (n.kind !== "upscale" && n.kind !== "make3d") {
      var gs = [];
      runsOf(n).forEach(function (r) {
        for (var i = r.got; i < r.want; i++) gs.push({ x: r.slots[i].x, y: r.slots[i].y, w: r.slots[i].w, h: r.slots[i].h, first: i === r.got && r.state === "run", wait: r.state === "wait", i: i, r: r });
      });
      return gs;
    }
    if (!n.busy) return [];
    var want = n.kind === "upscale" ? 1 : (n.runVars || n.vars || 1), got = n.got || 0, out = [];
    if (!n.slots || n.slots.length < want) planRun(n, want);
    for (var i = got; i < want; i++) out.push({ x: n.slots[i].x, y: n.slots[i].y, w: n.slots[i].w, h: n.slots[i].h, first: i === got, i: i });
    return out;
  }
  function renderNodes() {
    if (VDRAG) return;     // a Variations fader is being dragged: redraw when it's let go
    var box = world.querySelector("#b-nodes");
    if (!box) { box = document.createElement("div"); box.id = "b-nodes"; world.appendChild(box); }
    var ids = {};
    nodes().forEach(function (n) {
      if (n.kind !== "upscale" && n.kind !== "make3d") {
        var rs = runsOf(n), run1 = rs.filter(function (r) { return r.state === "run"; })[0];
        n.busy = !!run1; n.waiting = rs.filter(function (r) { return r.state === "wait"; }).length; n.queued = 0;
        n.frac = run1 ? run1.frac : 0; n.status = run1 ? (run1.status || "Starting") : "";
      }
    });
    nodes().forEach(function (n) {
      ids[n.id] = 1;
      var h = nodeHTML(n), el = box.querySelector('[data-nid="' + n.id + '"]');
      if (el && el.getAttribute("data-h") === h) { el.style.left = n.x + "px"; el.style.top = n.y + "px"; return; }
      // Dec 2026: never redraw a window while its text box is being typed in, resized or scrolled
      if (el && (el.__busyTa || el.querySelector(".vs-sel-open") || (document.activeElement && document.activeElement.type === "color" && el.contains(document.activeElement)))) { el.style.left = n.x + "px"; el.style.top = n.y + "px"; return; }   // a dropdown is open in it: redraw after
      var foc = document.activeElement, keep = foc && el && el.contains(foc) && foc.tagName === "TEXTAREA" ? [foc.selectionStart, foc.selectionEnd] : null;
      var tmp = document.createElement("div"); tmp.innerHTML = h; var nu = tmp.firstChild; nu.setAttribute("data-h", h);
      var ost = el && el.querySelector("textarea[data-nt]"), osc = ost ? ost.scrollTop : 0;
      if (el) el.replaceWith(nu); else box.appendChild(nu);
      if (osc) { var nta = nu.querySelector("textarea[data-nt]"); if (nta) nta.scrollTop = osc; }
      if (keep) { var ta = nu.querySelector("textarea"); if (ta) { ta.focus(); ta.setSelectionRange(keep[0], keep[1]); } }
    });
    box.querySelectorAll(".b-node").forEach(function (el) { if (!ids[el.getAttribute("data-nid")]) el.remove(); });
    box.querySelectorAll(".bn-tw textarea").forEach(hlSync);
    var gh = "";
    nodes().forEach(function (n) {
      ghosts(n).forEach(function (g) {
        if (g.r) {
          var r = g.r, el = r.started ? (Date.now() - r.started) / 1000 : 0, eta = runEta(r);
          var lab = g.wait ? "Waiting" : g.first ? "Making…" : "Next";
          var sub = g.wait ? (g.r && !g.r.local ? (g.r.status || "Waiting to start") : "Queued for Local" + (eta ? " · takes about " + mmss(eta) : "")) :
            g.first ? esc((r.status || "Starting").replace(/ · \d+%$/, "").replace(/ · about \d+ s$/, "")) + " · " + mmss(el) + (eta > el + 2 ? " · about " + mmss(eta - el) + " left" : "") : "next in this run";
          gh += '<div class="b-ghost' + (g.wait ? " wait" : "") + '" data-gn="' + n.id + '" data-gr="' + r.id + '" data-gi="' + g.i + '" style="left:' + g.x + "px;top:" + g.y + "px;width:" + g.w + 'px"><div class="b-h"><span>' + lab + (r.eng ? " · " + (r.eng === "pro" ? "Pro" : "Standard") : " · Local") + "</span>" + (r.local ? '<button type="button" class="bg-x" data-gx="' + r.id + '" title="Cancel this Local run">×</button>' : "") + "</div>" +
            '<div class="bg-ph" style="height:' + g.h + 'px"><span>' + sub + "</span>" + (g.first ? '<i style="width:' + Math.round((r.frac || 0) * 100) + '%"></i>' : "") + "</div></div>";
          return;
        }
        if (n.kind === "upscale" && g.first) {
          // like the Upscale page: the picture itself, sharp left of a moving line, soft right of it (Dec 2026)
          var us = byId(insOf(n)[0]), uth = us && thumbOf(us.path), uf = Math.max(0, Math.min(1, n.frac || 0));
          var ueng = nodeEngine(n), sc = n.scale === "max" ? "Max" : (n.scale || "2") + "×";
          var ust = esc((n.status || "Starting").replace(/ · \d+%$/, "").replace(/ · about \d+ s$/, ""));
          gh += '<div class="b-ghost b-upg" data-gn="' + n.id + '" data-gi="' + g.i + '" style="left:' + g.x + "px;top:" + g.y + "px;width:" + g.w + 'px"><div class="b-h"><span>' +
            (n.enhancing ? "Enhancing · " + (ueng === "pro" ? "Pro" : "Standard") : "Upscaling · " + (ueng && !n.enhancing ? "after " + (ueng === "pro" ? "Pro" : "Standard") + " · " : "Local · ") + sc) + "</span><small>" + (us && us.w ? us.w + " × " + us.h : "") + "</small></div>" +
            '<div class="bg-up" style="height:' + g.h + 'px">' + (uth ? '<img class="soft" src="' + uth + '" alt=""><div class="sharp" style="width:' + (uf * 100).toFixed(1) + '%"><img src="' + uth + '" alt="" style="width:' + g.w + "px;height:" + g.h + 'px"></div><i class="scan" style="left:' + (uf * 100).toFixed(1) + '%"></i>' : "") +
            '<span class="up-st">' + ust + " · " + Math.round(uf * 100) + "%" + "</span></div></div>";
          return;
        }
        gh += '<div class="b-ghost' + (n.kind === "make3d" ? " b-m3g" : "") + '" data-gn="' + n.id + '" data-gi="' + g.i + '" style="left:' + g.x + "px;top:" + g.y + "px;width:" + g.w + 'px"><div class="b-h"><span>' + (n.kind === "make3d" ? "Making 3D · " + (n.m3eng === "pro" ? "Pro" : "Standard") : g.first ? "Making…" : "Next") + "</span></div>" +
          (n.kind === "make3d" ? '<div class="bg-ph" style="height:' + g.h + 'px"><div class="m3-spin"><b></b><b></b><b></b></div><span>' + esc((n.status || "Starting")) + " · " + Math.round((n.frac || 0) * 100) + '%</span><i style="width:' + Math.round((n.frac || 0) * 100) + '%"></i></div></div>' : "") +
          '<div class="bg-ph" style="height:' + g.h + 'px"><span>' + (g.first ? esc((n.status || "Starting").replace(/ · \d+%$/, "")) : "waiting") + "</span>" +
          (g.first ? '<i style="width:' + Math.round((n.frac || 0) * 100) + '%"></i>' : "") + "</div></div>";
        if (n.kind === "make3d") gh = gh.replace(/<div class="bg-ph" style="height:\d+px"><span>[^<]*<\/span>(<i [^>]*><\/i>)?<\/div><\/div>$/, "");
      });
    });
    var gb = world.querySelector("#b-ghosts");
    if (!gb) { gb = document.createElement("div"); gb.id = "b-ghosts"; world.appendChild(gb); }
    if (gb.getAttribute("data-h") !== gh) { gb.innerHTML = gh; gb.setAttribute("data-h", gh); }
  }
  function selNodeId() {
    var ns = nodes(); if (!ns.length) return null;
    return nodeById(B.selNode) ? B.selNode : ns[ns.length - 1].id;
  }
  function nodeLinks() {
    var d = "", tags = "";
    // one dot where the lines leave each tile (they all start from the same point, as in Vizcom)
    var from = {};
    nodes().forEach(function (n) { insOf(n).forEach(function (id) { from[id] = byId(id); }); });
    Object.keys(from).forEach(function (id) {
      var p = from[id];
      d += '<circle class="b-jn" cx="' + (p.x + tileW(p)) + '" cy="' + (p.y + tileH(p) / 2) + '" r="4.5"/>';
    });
    nodes().forEach(function (n) {
      var ins = insOf(n); if (!ins.length) return;
      ins.forEach(function (id, i) {
        var p = byId(id);
        var x1 = p.x + tileW(p), y1 = p.y + tileH(p) / 2, x2 = n.x, y2 = n.y + 22, mx = (x1 + x2) / 2;
        var cls = (n.id === selNodeId() ? "on dk" : "on gr") + (i ? " ref" : "");
        d += '<path class="' + cls + '" d="M' + x1 + " " + y1 + " C" + mx + " " + y1 + "," + mx + " " + y2 + "," + x2 + " " + y2 + '"/>';
        // a small @1 / @2 on the line: click it to disconnect that picture (shows − on hover)
        if (MULTI[n.kind] || ins.length > 1) {
          // on the line, three quarters of the way to the window (lines of one window part there), never on top of a window
          var tq = 0.75, u = 1 - tq, tx = u * u * u * x1 + 3 * u * u * tq * mx + 3 * u * tq * tq * mx + tq * tq * tq * x2, ty = u * u * u * y1 + 3 * u * u * tq * y1 + 3 * u * tq * tq * y2 + tq * tq * tq * y2;
          var under = nodes().some(function (o) { return tx > o.x - 14 && tx < o.x + NODE_W + 14 && ty > o.y - 14 && ty < o.y + 420; });
          if (!under) tags += '<button type="button" class="b-wtag" data-wdis="' + n.id + "|" + id + '" title="Disconnect @' + (i + 1) + '" style="left:' + tx.toFixed(1) + "px;top:" + ty.toFixed(1) + 'px"><b>@' + (i + 1) + "</b><i></i></button>";
        }
      });
      // no line out to results or to their places (Dec 2026: a dotted one showed while making, then vanished)
    });
    // The line you dragged out stays while you pick a tool.
    if (acts && acts.x != null) (acts.froms || [acts.from]).forEach(function (fid) {
      var at = byId(fid); if (!at) return;
      var c1 = at.x + tileW(at), e1 = at.y + tileH(at) / 2, c2 = acts.x, e2 = acts.y + 22, cm = (c1 + c2) / 2;
      d += '<path class="on drag" d="M' + c1 + " " + e1 + " C" + cm + " " + e1 + "," + cm + " " + e2 + "," + c2 + " " + e2 + '"/>';
    });
    var tb = world && world.querySelector("#b-wtags");
    if (world && !tb) { tb = document.createElement("div"); tb.id = "b-wtags"; world.appendChild(tb); }
    if (tb && tb.getAttribute("data-h") !== tags) { tb.innerHTML = tags; tb.setAttribute("data-h", tags); }
    return d;
  }

  // Running: words tools go through Create's own run (the picture of the tile, these words);
  // Upscale through the upscaler. Results come back to this window's end of the line.
  var hooked = false, runNode = null;
  function hook() {
    if (hooked || !window.vistiq) return; hooked = true;
    var base = window.vistiq.event;
    window.vistiq.event = function (kind, data) {
      try { nodeEvent(kind, data); } catch (e) {}
      return base.apply(this, arguments);
    };
  }
  function nodeEvent(kind, data) {
    if (kind === "make3d" && data && M3CB[data.id]) { var cb = M3CB[data.id]; if (data.state !== "running") delete M3CB[data.id]; cb(data); return; }
    if ((kind === "studio-job" || kind === "studio-result") && runEvent(kind, data)) return;
    if (kind === "studio-result" && runNode && data && data.result) {
      var p = VS().S.create;
      if (runNode.job && data.id !== runNode.job && data.id !== p.job) return;
      if (runNode.enhancing) { runNode.enhPath = data.result.path; return; }
      nodeResult(runNode, data.result);
    } else if (kind === "item" && data) {
      if (FUP && ((FUP.id && data.id === FUP.id) || upNorm(data.path) === upNorm(FUP.path))) { try { FUP.cb(data); } catch (e) {} if (data.status === "done" || data.status === "error") FUP = null; }
      nodes().forEach(function (n) {
        // Dec 2026: match by the queue item too (the path can come back spelled differently on a Mac)
        if (!n.busy || n.kind !== "upscale" || !((n.upId && data.id === n.upId) || upNorm(data.path) === upNorm(n.upPath))) return;
        if (data.status === "done" && data.out_path) {
          n.busy = false; n.status = ""; nodeResult(n, { path: data.out_path, name: data.out_path.split(/[\\/]/).pop(), w: data.out_w, h: data.out_h, preview: data.out_preview });
        } else if (data.status === "error") { n.busy = false; n.err = data.error || "Couldn't upscale it."; }
        else { n.frac = data.progress || 0; n.status = (data.stage || "Upscaling") + (data.progress ? " · " + Math.round(data.progress * 100) + "%" : ""); }
        render();
      });
    }
  }
  // Dec 2026: Upscale from Focus view starts straight away (it used to open the Upscale page first)
  var FUP = null;
  function focusUp(path, scale, cb) {
    hook(); boardUps[upNorm(path)] = 1;
    return call("set_setting", "scale", scale).then(function () { return call("studio_to_upscale", path); }).then(function (added) {
      var it = (added || [])[0]; if (!it) { cb({ status: "error", error: "Couldn't add it to Upscale." }); return; }
      (added || []).forEach(function (a) { boardUps[upNorm(a.path)] = 1; });
      FUP = { path: it.path, id: it.id, cb: cb };
      if (it.status === "done" && it.out_path) { var f = FUP; FUP = null; f.cb(it); return; }
      cb({ status: "running", stage: "Starting", progress: 0 });
      return (VS().api() && VS().api().enqueue ? call("enqueue", it.id) : call("start"));
    });
  }
  function nodeResult(n, res, r) {
    if (!res || !res.path || has(res.path)) return;
    var src = byId(n.from);
    var t = { id: uid(), kind: "result", path: res.path, name: res.name, w: res.w, h: res.h, from: src ? src.id : null, via: n.id, made: Date.now(), info: infoOf(res.meta, r) || (n.kind === "upscale" ? { what: "Upscale", eng: nodeEngine(n) || "local", text: "" } : null) };
    var g = r ? (r.slots[r.got] || slot(n, B.tiles.filter(function (k) { return k.via === n.id; }).length)) : (n.slots && n.slots[n.got || 0] || slot(n, B.tiles.filter(function (k) { return k.via === n.id; }).length));
    if (r) r.got++;
    t.x = g.x; t.y = g.y;
    if (res.preview) thumbs[t.path] = res.preview;
    B.tiles.push(t); n.made = (n.made || 0) + 1; n.got = (n.got || 0) + 1; save(); render();     // the view stays where you're working (Dec 2026)
    offNote(t);
  }
  // A new picture that landed out of sight: a small note with a button that takes you there (Dec 2026).
  function offNote(t) {
    var cv = root && root.querySelector("#b-cv"); if (!cv || !B.view) return;
    var z = B.view.z, x = t.x * z + B.view.x, y = t.y * z + B.view.y, w = tileW(t) * z, h = tileH(t) * z;
    if (x + w > 0 && y + h > 0 && x < cv.clientWidth && y < cv.clientHeight) return;
    var el = document.querySelector(".b-offnote");
    if (!el) { el = document.createElement("div"); el.className = "b-offnote"; document.body.appendChild(el); }
    var c = (offNote.c = (el.classList.contains("on") ? (offNote.c || 0) : 0) + 1);
    el.innerHTML = '<span>' + (c > 1 ? c + " new pictures are" : "A new picture is") + ' ready off screen</span><button type="button">Show me</button><i>×</i>';
    el.classList.add("on");
    el.querySelector("button").onclick = function () {
      el.classList.remove("on"); var cw = cv.clientWidth, ch = cv.clientHeight;
      B.view.x = cw / 2 - (t.x + tileW(t) / 2) * B.view.z; B.view.y = ch / 2 - (t.y + tileH(t) / 2) * B.view.z; applyView(); save();
    };
    el.querySelector("i").onclick = function () { el.classList.remove("on"); };
    clearTimeout(offNote.tm); offNote.tm = setTimeout(function () { el.classList.remove("on"); }, 9000);
  }
  function nodeText(n, src) {
    var w = MULTI[n.kind] ? atClean(src || n, n.text) : (n.text || "").trim();
    if (n.kind === "refine") return w;
    if (n.kind === "relight") { var l = LIGHTS.filter(function (x) { return x[0] === n.light; })[0] || LIGHTS[2]; return l[2] + (w ? ", " + w : ""); }
    if (n.kind === "variations") return varyTexts(n, 1)[0];
    return w;
  }
  // A run asked for while Studio is busy waits its turn (Nov 2026), then starts by itself.
  // The settings a run uses, kept with each queued run, so the window can be changed while it works.
  var RUNK = ["vars", "engine", "light", "view", "height", "pitch", "dist", "lens", "scale", "text", "vm", "fx", "fp", "ccol", "cpal", "cglow", "csplit", "cfin"];
  function runSet(n) { var o = {}; RUNK.forEach(function (k) { if (n[k] !== undefined) o[k] = n[k]; }); return o; }
  function queueNode(n, s) {
    B.q = (B.q || []).concat([{ id: n.id, s: s || runSet(n) }]); n.queued = (n.queued || 0) + 1;
    VS().toast("Queued · " + B.q.length + (B.q.length > 1 ? " runs" : " run") + " waiting"); renderNodes();
  }
  function nextQueued() {
    setTimeout(function () {
      var p = VS().S.create;
      if (p.job || runNode || !(B.q || []).length) { if ((B.q || []).length && (p.job || runNode)) nextQueued(); return; }
      var q = B.q.shift(), n = nodeById(q && q.id != null ? q.id : q); if (!n) { nextQueued(); return; }
      n.queued = Math.max(0, (n.queued || 0) - 1); nodeRun(n, q && q.s);
    }, 600);
  }
  // Runs of the words tools (Refine, Relight, Variations, 3D), Nov 30 2026: Standard and Pro start at once,
  // side by side; Local runs one at a time and the rest wait. Each run shows its placeholders straight away.
  var RUNS = [];
  var LATE = {};
  function runsOf(n) { return RUNS.filter(function (r) { return r.n === n; }); }
  function localBusy() {
    var p = VS().S.create;
    return RUNS.some(function (r) { return r.local && r.state === "run"; }) || (!!p.job && !p.jobEngine);
  }
  function runEta(r) {
    if (!r.local) return r.eng === "pro" ? 40 : 30;
    var t = VS().S.status && VS().S.status.times;
    return t && t.per ? t.per * r.want + (t.warm ? 0 : (t.load || 0)) : 0;
  }
  function wordsRun(n0) {
    var V = VS(), t = byId(insOf(n0)[0]);
    if (!t || !t.path) { V.toast("The picture for this is gone from the board."); return; }
    var m = Object.assign({ kind: n0.kind }, runSet(n0)), text = nodeText(m, n0);
    if (n0.kind === "refine" && !text) { V.toast("Type what to change first"); return; }
    var oo = V.S.status && V.S.status.online, eng = oo && oo.on ? nodeEngine(m) : "";
    if (n0.kind === "variations" && !eng) { V.toast("Variations runs online: add a Google or MuAPI key in Settings"); return; }
    var more = MULTI[n0.kind] ? insOf(n0).slice(1).map(function (id) { var k = byId(id); return k && k.path ? { path: k.path, use: "describe", desc: "" } : null; }).filter(Boolean) : [];
    var nIns = MULTI[n0.kind] ? insOf(n0).length : 1;
    if (MULTI[n0.kind]) more = more.concat(refsOf(n0).map(function (r) { return { path: r.path, use: "describe", desc: "" }; }));
    var r = { id: uid(), pid: P.id, n: n0, m: m, text: text, nIns: nIns, eng: eng, local: !eng, state: "wait", want: m.vars || 1, got: 0, frac: 0, status: "", t: t, more: more, at: Date.now() };
    n0.err = ""; planRun(n0, r.want, r); RUNS.push(r); B.selNode = n0.id; hook(); render(); pump();
  }
  function pump() {
    // online: at most 8 at a time, and a few seconds between starts so the provider isn't flooded (Dec 2026)
    var onRun = RUNS.filter(function (r) { return !r.local && r.state === "run"; }).length, gap = 6000;
    RUNS.forEach(function (r) {
      if (r.state !== "wait" || r.retryAt > Date.now()) return;
      if (r.local) { if (!localBusy()) startRun(r); return; }
      var since = Date.now() - (pump.lastOnline || 0);
      if (onRun >= 8) { r.status = "Waiting: 8 online at once"; return; }
      if (since < gap) { r.status = "Starts in " + Math.ceil((gap - since) / 1000) + " s"; clearTimeout(pump.t); pump.t = setTimeout(function () { pump(); render(); }, gap - since + 50); return; }
      pump.lastOnline = Date.now(); onRun++; startRun(r);
    });
  }
  // Dec 2026: a run started in Focus view, seen from the board: a small ring with how far it is, then a dot when done
  var fWas = false, fDone = null, fTile = null;
  setInterval(function () {
    var V = VS(); if (!V || !root) return;
    var S = V.S, p = S.create || {}, run = (!!p.job && !runNode && !RUNS.length) || !!p.upBusy;     // board's own runs show on their placeholders
    if (runNode || RUNS.length) { if (!p.upBusy) fWas = false; }
    if (run) fTile = S.boardFrom || fTile;
    if (S.page === "create") fDone = null;                         // opened: nothing to tell
    else if (fWas && !run && !p.error) fDone = fTile;
    fWas = run;
    root.querySelectorAll(".b-tprog,.b-tping").forEach(function (e) { var t = e.closest(".b-tile"); if (!t || (t.getAttribute("data-id") !== fTile && t.getAttribute("data-id") !== fDone) || S.page !== "board") e.remove(); });
    if (S.page !== "board") return;
    var el = fTile && root.querySelector('.b-tile[data-id="' + fTile + '"]');
    if (run && el) {
      var bar = el.querySelector(".b-tprog"); if (!bar) { bar = document.createElement("i"); bar.className = "b-tprog"; bar.innerHTML = "<b></b>"; el.appendChild(bar); }
      bar.firstChild.style.width = Math.round(Math.max(0.03, Math.min(1, p.frac || 0)) * 100) + "%";
    } else if (el) { var b2 = el.querySelector(".b-tprog"); if (b2) b2.remove(); }
    var de = fDone && root.querySelector('.b-tile[data-id="' + fDone + '"]');
    if (de && !de.querySelector(".b-tping")) { var pg = document.createElement("i"); pg.className = "b-tping"; pg.title = "New results · open it to see them"; de.appendChild(pg); }
  }, 400);
  // keep the queue moving even if a nudge was missed (Dec 2026: waiting runs sometimes needed extra clicks)
  setInterval(function () { if (RUNS.some(function (r) { return r.state === "wait"; })) { pump(); renderNodes(); } }, 3000);
  function runEnd(r, err) {
    RUNS = RUNS.filter(function (x) { return x !== r; });
    if (err) r.n.err = err;
    render(); setTimeout(pump, 300);
  }
  function startRun(r) {
    var V = VS(), S = V.S, p = S.create, m = r.m;
    r.state = "run"; r.status = "Starting"; r.started = Date.now(); r.frac = 0;
    call("studio_image", r.t.path).then(function (info) {
      if (RUNS.indexOf(r) < 0) return;
      if (!info) { runEnd(r, "That file was moved or deleted."); return; }
      var extra = { refs: r.more, engine: r.eng, model: r.n.imodel || "" };
      if (r.n.kind === "3d") {
        var hgt = m.pitch != null ? +m.pitch : ({ eye: 0, high: 25, low: -20 }[m.height] || 0);
        extra = Object.assign(extra, { view: (function () { var ins = m.iview && window.VSNav.inside[m.iview];
          return { yaw: 0, pitch: hgt, dist: +(m.dist || 0), lens: m.lensv != null ? ["wide", "normal", "tele"][m.lensv] : (m.lens || "normal"), target: ins ? null : (m.view || "front-left"), cabin: ins ? { u: ins.u, v: ins.v, look: ins.look } : null }; })(), text: "", preset: "", variations: r.want,
                                       res: p.res === "512" ? "1k" : (p.res || "2k") });
      } else {
        // @1–@4: the pictures joined by lines (picture 1 is the one worked on); @5–@8: the references after them
        var text = r.text.replace(/@([1-8])\b/g, function (m0, k) { k = +k; return k <= 4 ? "picture " + k : "picture " + (r.nIns + k - 4); });      // @1 is the picture worked on, @2… the references (as Nano Banana counts them)
        extra = Object.assign(extra, { text: text, variations: r.want });
        if (r.n.kind === "variations") { var vt = varyTexts(m, r.want); extra = Object.assign(extra, { text: vt[0], vary_texts: vt }); }
        if (r.n.kind === "relight") extra = Object.assign(extra, { light: m.light || "golden", light_more: (m.text || "").trim() });
      }
      call("studio_run", V.boardJob(info, extra)).then(function (jid) {
        if (RUNS.indexOf(r) < 0) return;
        if (jid) {
          r.job = jid; r.started = Date.now(); render();
          var early = EARLY[jid]; delete EARLY[jid];
          if (early) early.forEach(function (ev) { runEvent(ev[0], ev[1]); });
          return;
        }
        // Local is busy elsewhere (e.g. a run in Create): wait and try again
        r.tries = (r.tries || 0) + 1;
        // Dec 2026 (11th): online never gives up on a timer: it waits for a free slot (8 at once) as long as it
        // takes. It stops only for a real reason: no key, or a MuAPI balance of $0 (Vistiq said so already).
        var on = S.status && S.status.online;
        if (!r.local && on && on.on !== false && !(on.balance != null && on.balance <= 0)) { r.state = "wait"; r.status = "Waiting for a free slot"; r.retryAt = Date.now() + 2500; render(); setTimeout(pump, 2600); return; }
        if (r.local && r.tries < 240 && S.status && S.status.create_ready) { r.state = "wait"; r.status = ""; r.retryAt = Date.now() + 2500; render(); setTimeout(pump, 2600); return; }
        runEnd(r, r.local ? "Image making isn't set up yet: open Create once." :
          on && on.on === false ? "Add a Google or MuAPI key in Settings to use Standard / Pro." : "Your MuAPI balance is $0. Top it up at muapi.ai.");
      });
    });
  }
  var EARLY = {};      // events for a job that arrived before its id came back (a fast run used to stay stuck as running)
  function runEvent(kind, data) {
    var r = data && data.id && RUNS.filter(function (x) { return x.job === data.id; })[0];
    if (!r) {
      if (data && data.id && RUNS.some(function (x) { return x.state === "run" && !x.job; })) { (EARLY[data.id] = EARLY[data.id] || []).push([kind, data]); return true; }
      return false;
    }
    if (kind === "studio-job") {
      if (data.state === "running") { r.status = data.stage || "Working"; if (data.fraction != null) r.frac = data.fraction; renderNodes(); }
      else runEnd(r, data.state === "error" ? (data.message || "Something went wrong.") : "");
    } else if (kind === "studio-result" && data.result) {
      // Dec 2026: the result of a run started on another project (or before this board was reloaded)
      if (r.pid && r.pid !== P.id) { (LATE[r.pid] = LATE[r.pid] || []).push([r.n.id, data.result, r]); return; }
      nodeResult(r.n, data.result, r);
    }
    return true;
  }
  function nodeRun(n0, qs) {
    if (n0.kind === "make3d") {
      if (n0.busy) { VS().toast("Already making it"); return; }
      var src3 = byId(insOf(n0)[0]);
      var id3 = m3Start(n0.m3 || {}, src3, function (d) {
        var n = nodeById(n0.id); if (!n) return;
        if (d.state === "running") { n.frac = d.frac || 0; n.status = d.stage || "Making the 3D model"; renderNodes(); return; }
        n.busy = false; n.frac = 0; n.status = "";
        if (d.state === "error") { n.err = d.error || "Couldn't make it"; renderNodes(); VS().toast(n.err); return; }
        n.err = "";
        var im = Object.assign({}, d.image); im.meta = null;
        nodeResult(n, im, null);
        var t3 = B.tiles.filter(function (k) { return k.path === im.path; })[0];
        if (t3) { t3.model = d.model; t3.info = { what: "Make 3D", eng: d.engine || "standard", text: (m3Line(n.m3 || {}, 1).split(" · ")[2] || "") }; save(); render(); }
        VS().toast("3D model ready · double-click to open it");
      });
      if (id3) { n0.busy = true; n0.err = ""; n0.frac = 0.02; n0.status = "Starting"; n0.got = 0; n0.slots = null;
        n0.m3eng = m3Eng(n0.m3 || {}, Object.keys(m3Views(n0.m3 || {}, src3)).length); planRun(n0, 1); render(); }
      return;
    }
    if (n0.kind !== "upscale") { wordsRun(n0); return; }
    var V = VS(), S = V.S, p = S.create, t = byId(n0.from);
    var n = n0, R = qs || runSet(n0);
    if (n0.busy || p.job || runNode) { queueNode(n0, R); return; }
    // this run's own settings: changing the window while it works only affects the next run
    var m = Object.assign({ kind: n0.kind }, R); n0.runVars = m.vars || 1;
    if (!t || !t.path) { V.toast("The picture for this is gone from the board."); return; }
    n.err = "";
    if (n.kind === "upscale" && nodeEngine(m) && !n.enhPath) {
      // Enhance first (Nano Banana repaints it at 2K, same design), then the free upscaler takes it further.
      if (p.job || runNode) { queueNode(n); return; }
      hook(); runNode = n; n.enhancing = true; n.busy = true; n.frac = 0; n.got = 0; n.status = "Enhancing"; n.job = null; n.seen = false; n.wait = 0;
      B.selNode = n.id; planRun(n, 1); render();
      call("studio_image", t.path).then(function (info) {
        if (!info) { runNode = null; n.busy = false; n.enhancing = false; n.err = "That file was moved or deleted."; render(); return; }
        S.create.source = "image"; V.setImage(p, "src", info); S.boardFrom = t.id; p.refs = [];
        V.job("c", { mask: null, refs: [], instant: false, text: "", preset: "", variations: 1, res: "2k", enhance: true, engine: nodeEngine(m) });
        if (!p.job) { runNode = null; n.busy = false; n.enhancing = false; n.err = "Studio is busy: try again in a moment."; render(); return; }
        nodeWatch(n);
      });
      return;
    }
    if (n.kind === "upscale") {
      if (n.busy && !n.enhPath) return;
      var upFrom = n.enhPath || t.path; n.enhPath = null;
      boardUps[upNorm(upFrom)] = 1;
      call("set_setting", "scale", n.scale).then(function () { return call("studio_to_upscale", upFrom); }).then(function (added) {
        (added || []).forEach(function (a) { boardUps[upNorm(a.path)] = 1; });
        var it = (added || [])[0];
        if (!it) { n.err = "Couldn't add it to Upscale."; render(); return; }
        hook(); n.upPath = it.path; n.upId = it.id; n.busy = true; n.frac = 0; n.got = 0; n.status = "Starting"; B.selNode = n.id; planRun(n, 1); render();
        if (it.status === "done" && it.out_path) { nodeEvent("item", it); return; }
        // only this picture joins the upscales (anything else waiting on the Upscale page stays put)
        (VS().api() && VS().api().enqueue ? call("enqueue", it.id) : call("start")).then(function (ok) { if (!ok && n.busy && it.status !== "running" && it.status !== "queued") { n.busy = false; n.err = "Upscale is busy: try again when it's done."; render(); } });
      });
      return;
    }
    if (p.job || runNode) { queueNode(n); return; }
    var text = nodeText(m, n);
    if (n.kind === "refine" && !text) { V.toast("Type what to change first"); return; }
    hook(); runNode = n; n.busy = true; n.frac = 0; n.got = 0; n.status = "Starting"; n.job = null; n.seen = false; n.wait = 0;
    B.selNode = n.id; planRun(n, m.vars || 1); render();
    call("studio_image", t.path).then(function (info) {
      if (!info) { runNode = null; n.busy = false; n.err = "That file was moved or deleted."; render(); return; }
      S.create.source = "image"; V.setImage(p, "src", info); S.boardFrom = t.id; p.refs = [];
      var more = MULTI[n0.kind] ? insOf(n0).slice(1).map(function (id) { var k = byId(id); return k && k.path ? { path: k.path, use: "describe", desc: "" } : null; }).filter(Boolean) : [];
      var extra = { mask: null, refs: more, instant: false };
      if (n.kind === "3d") {
        var hgt = m.pitch != null ? +m.pitch : ({ eye: 0, high: 25, low: -20 }[m.height] || 0);
        extra = Object.assign(extra, { view: { yaw: 0, pitch: hgt, dist: +(m.dist || 0), lens: m.lens || "normal", target: m.view || "front-left", cabin: null }, text: "", preset: "", variations: m.vars || 1,
                                       res: p.res === "512" ? "1k" : p.res });
      } else {
        text = text.replace(/@([1-4])\b/g, "picture $1");      // @1 is the picture worked on, @2… the references (as Nano Banana counts them)
        p.text = text; p.vars = m.vars; extra = Object.assign(extra, { text: text, variations: m.vars });
        if (n.kind === "relight") extra = Object.assign(extra, { light: m.light || "golden", light_more: (m.text || "").trim() });
      }
      if (V.S.status && V.S.status.online && V.S.status.online.on) { extra.engine = nodeEngine(m); extra.model = n.imodel || ""; }
      V.job("c", extra);
      if (!p.job) {           // Create couldn't start (still setting up, or busy)
        runNode = null; n.busy = false; n.err = (S.status && S.status.create_ready) ? "Studio is busy: try again in a moment." : "Image making isn't set up yet: open Create once.";
        render(); return;
      }
      nodeWatch(n);
    });
  }
  function nodeWatch(n) {
    var p = VS().S.create;
    if (runNode !== n) return;
    if (p.job && p.job !== "starting" && !n.job) n.job = p.job;
    if (p.job) n.seen = true;
    if (p.job) {
      n.frac = p.frac || 0; n.status = (p.stage || "Working") + left(n);
      renderNodes(); svgEl.innerHTML = linksSVG(); setTimeout(function () { nodeWatch(n); }, 600);
    } else if (n.busy && !n.seen && (n.wait = (n.wait || 0) + 1) < 20) { setTimeout(function () { nodeWatch(n); }, 300); }
    else if (n.enhancing) {
      n.enhancing = false; n.wait = 0; runNode = null;
      if (n.enhPath && !p.error) { n.status = "Upscaling"; nodeRun(n); }
      else { n.busy = false; n.status = ""; n.enhPath = null; n.err = p.error || "Enhance didn't make a picture."; render(); }
    }
    else { n.busy = false; n.wait = 0; n.status = ""; if (p.error) n.err = p.error; runNode = null; render(); nextQueued(); }
  }

  // ---------------------------------------------------------------- menu

  function showMenu(t, x, y) {
    var V = VS(), isLive = t.kind === "live", ps = V.S.psOn;
    var items = [["open", "Open in Focus view"]];
    if (!isLive) items.push(["refine", "Refine…"], ["relight", "Relight…"], ["variations", "Variations…"], ["3d", "New View…"], ["make3d", "Make 3D…"], ["upscale", "Upscale…"]);
    if (!isLive && ps) items.push(["ps", "Send to Photoshop"]);
    if (!isLive && stackOf(t).length) items.push(["unstack", "Unstack"]);
    if (t.model) items.push(["m3sub"]);
    if (!isLive) items.push(["star", t.star ? "Unstar" : "Star"], ["dl", "Download"]);
    if (!isLive) items.push(["ref", "Use as reference"], ["folder", "Show in folder"], ["export", "Save a copy…"], ["-"],
                            ["copy", "Copy<k>Ctrl C</k>"], ["move", "Move to project…"], ["cover", "Use as project cover"], ["-"], ["remove", "Remove from board"]);
    // Dec 2026 (18th): a stack gets only what makes sense for a stack
    if (!isLive && stackOf(t).length) items = [["sopen", "Open stack"], ["scmp", "Compare side by side"], ["unstack", "Unstack"], ["-"],
                                               ["sdl", "Download all (" + (stackOf(t).length + 1) + ")"], ["smove", "Move stack to project…"], ["-"], ["sremove", "Remove stack from board"]];
    else     if (t.model && !isLive) items = [["open", "Open in Focus view"], ["m3sub"], ["star", t.star ? "Unstar" : "Star"], ["-"],
                                    ["copy", "Copy<k>Ctrl C</k>"], ["move", "Move to project…"], ["-"], ["remove", "Remove from board"]];
    menu.onclick = null;
    menu.innerHTML = items.map(function (i) { return i[0] === "-" ? "<hr>" : i[0] === "m3sub" ? M3SUB : '<button type="button" data-m="' + i[0] + '">' + i[1] + "</button>"; }).join("");
    menu.hidden = false; menu.vx = B.view.x; menu.vy = B.view.y; menu.vz = B.view.z;
    var r = root.getBoundingClientRect();
    menu.style.left = Math.min(x - r.left, r.width - 210) + "px";
    menu.classList.toggle("b-flip", Math.min(x - r.left, r.width - 210) + 460 > r.width);
    menu.style.top = Math.min(y - r.top, r.height - menu.offsetHeight - 10) + "px";
    menu.setAttribute("data-id", t.id);
  }

  function showGroupMenu(x, y) {
    var few = multi.length <= 4;
    menu.innerHTML = (few ? '<button type="button" data-g="mix">✎ Refine together…<kbd>Q</kbd></button><button type="button" data-g="compare">⇆ Compare side by side</button><hr>' : "") +
      '<button type="button" data-g="stack">⧉ Stack ' + multi.length + ' pictures</button><button type="button" data-g="star">☆ Star all</button><button type="button" data-g="dl">⤓ Download ' + multi.length + '</button><button type="button" data-g="exp">→ Export to<span class="b-more">›</span></button><hr>' +
      '<button type="button" data-g="remove">Remove ' + multi.length + " from board<kbd>Del</kbd></button>";
    menu.hidden = false; menu.vx = B.view.x; menu.vy = B.view.y; menu.vz = B.view.z;
    var r = root.getBoundingClientRect();
    menu.style.left = Math.min(x - r.left, r.width - 210) + "px";
    menu.style.top = Math.min(y - r.top, r.height - menu.offsetHeight - 10) + "px";
  }

  function menuAction(a, t) {
    var V = VS(), S = V.S;
    menu.hidden = true;
    if (a === "open") open(t);
    // The tools open as a small window next to the tile (as when dragging its + out).
    else if (/^m3:/.test(a) && t.model) call("studio_make3d_export", t.model, a.slice(3)).then(function (r) { if (r && r.error) VS().toast(r.error); else if (r) VS().toast("Saved " + r.path.split(/[\\/]/).pop()); });
    else if (a === "refine" || a === "relight" || a === "variations" || a === "upscale" || a === "3d" || a === "make3d") nodeOpen(a, t);
    else if (a === "ps") V.sendPS(t.path);
    else if (a === "ref") call("studio_image", t.path).then(function (info) { if (info) { V.addRef(info); V.go("create"); } });
    else if (a === "folder") { var x = api(); if (x && x.reveal) x.reveal(t.path); }
    else if (a === "export") call("studio_save_copy", t.path).then(function (r) { if (r) V.toast("Saved " + r); });
    else if (a === "copy") copyTiles(chosen(t));
    else if (a === "cover") call("studio_project_cover", P.id, t.path).then(function () { V.toast("Cover of “" + P.name + "”"); });
    else if (a === "move") moveMenu(chosen(t));
    else if (a === "remove") { removeTiles([t]); }
    else if (a === "unstack") unstack(t);
    else if (a === "sopen") deckOpen(t);
    else if (a === "scmp") look([t].concat(stackOf(t)), "side");
    else if (a === "sdl") download([t].concat(stackOf(t)));
    else if (a === "smove") moveMenu([t].concat(stackOf(t)));
    else if (a === "sremove") removeTiles([t].concat(stackOf(t)));
    else if (a === "star") { t.star = !t.star; save(); lastHTML = null; render(); }
    else if (a === "dl") download([t]);
  }

  // ---------------------------------------------------------------- copy, paste, move between projects
  // Tiles (a picture and its layers; layers are kept per picture, so they come along) go from one
  // project to another; what was made from them stays behind unless it is copied too.
  function chosen(t) { return multi.length > 1 && multi.indexOf(t.id) >= 0 ? multi.map(byId).filter(Boolean) : [t]; }
  function clean(t) { return { kind: t.kind, path: t.path, name: t.name, w: t.w, h: t.h, x: t.x, y: t.y, made: t.made, from: t.from || null, id: t.id, info: t.info || null, via: t.via || undefined }; }
  // What made a picture, from its saved details: shown small under the tile when it is selected.
  function infoOf(meta, r) {
    var i0 = infoOf0(meta, r); if (i0 && meta && meta.model) i0.model = meta.model;
    return i0;
  }
  function infoOf0(meta, r) {
    if (r) return { what: (toolOf(r.n.kind) || ["", "", r.n.kind])[2] + (r.n.kind === "relight" && r.m.light ? " · " + ((LIGHTS.filter(function (l) { return l[0] === r.m.light; })[0] || [])[1] || "") : ""), eng: r.eng || "local", text: r.n.kind === "3d" ? (r.m.view || "front-left").replace("-", " ") + " view" : r.n.kind === "variations" ? ((r.m.vm || "form") === "colour" ? "Colour · " : "Form · ") + varyLine(r.m) : (r.m.text || "").trim() };
    if (!meta) return null;
    var what = meta.kind === "upscale" ? "Upscale" : meta.kind === "make3d" ? "Make 3D" : meta.view ? "New View" : meta.instant ? "Instant render" : meta.painted ? "Edit of an area" : "Create";
    return { what: what, eng: meta.engine || "local", text: meta.view ? "" : (meta.text || "") };
  }
  function copyTiles(list) {
    list = list.filter(function (t) { return t.path; }); if (!list.length && !multiNodes.length) return;
    var S = VS().S;
    var nl = multiNodes.map(nodeById).filter(Boolean).map(function (n) { var c = JSON.parse(JSON.stringify(n)); c.busy = false; c.status = ""; c.job = null; c.err = ""; return c; });
    S.tileClip = { from: P.id, tiles: list.map(clean), nodes: nl, seq: -1 };
    call("studio_clip_seq").then(function (n) { if (S.tileClip) S.tileClip.seq = n || 0; });
    if (multiNodes.length) { VS().toast("Copied " + list.length + " pictures and " + multiNodes.length + (multiNodes.length === 1 ? " tool" : " tools") + " · Ctrl V in another project"); return; }
    VS().toast(list.length === 1 ? "Copied · open a project and press Ctrl V (or Ctrl V on a picture: as a layer)" : "Copied " + list.length + " pictures · Ctrl V in another project");
  }
  function fresh(list) {          // new ids; links kept only inside the copied set
    var map = fresh.map = {};
    list.forEach(function (t) { map[t.id] = uid(); });
    return list.map(function (t) { var c = clean(t); c.id = map[t.id]; c.from = t.from && map[t.from] ? map[t.from] : null; c.kind = c.from ? "result" : "image"; if (t.via) c.via = t.via; return c; });
  }
  function pasteTiles() {
    var clip = VS().S.tileClip; if (!clip) return;
    var list = fresh(clip.tiles).filter(function (t) { return !has(t.path); }), tmap = fresh.map || {};
    var nmap = {}, nl = (clip.nodes || []).map(function (n) { var c = JSON.parse(JSON.stringify(n)); nmap[n.id] = c.id = uid(); return c; });
    nl.forEach(function (c) { c.ins = (c.ins || []).map(function (id) { return tmap[id]; }).filter(Boolean); c.from = c.ins[0] || null; });
    list.forEach(function (t) { if (t.via) { if (nmap[t.via]) t.via = nmap[t.via]; else delete t.via; } });
    if (!list.length && !nl.length) { VS().toast("Those pictures are already on this board"); return; }
    var all = list.concat(nl);
    var minX = Math.min.apply(null, all.map(function (t) { return t.x; })), minY = Math.min.apply(null, all.map(function (t) { return t.y; }));
    var rest = B.tiles.filter(function (t) { return t.path; });
    var x0 = rest.length ? Math.max.apply(null, rest.map(function (t) { return t.x; })) + W + GAP_X : 0, y0 = rest.length ? Math.min.apply(null, rest.map(function (t) { return t.y; })) : 0;
    snap();
    list.forEach(function (t) { t.x = x0 + t.x - minX; t.y = y0 + t.y - minY; B.tiles.push(t); });
    nl.forEach(function (n) { n.x = x0 + n.x - minX; n.y = y0 + n.y - minY; nodes().push(n); });
    multi = list.length > 1 ? list.map(function (t) { return t.id; }) : []; multiNodes = nl.map(function (n) { return n.id; });
    B.sel = list[0] ? list[0].id : null;
    save(); lastHTML = null; render(); if (list[0]) show(list[0]); markNodeSel();
    VS().toast(nl.length ? "Pasted " + list.length + " pictures and " + nl.length + (nl.length === 1 ? " tool" : " tools") : list.length === 1 ? "Pasted" : "Pasted " + list.length + " pictures");
  }
  // Dec 2026: right-click → Export to: a copy of the selection (pictures and tool windows) goes to
  // another project; "New project" makes one and moves them there.
  function bundle() {
    var tl = (multi.length ? multi.map(byId) : [byId(B.sel)]).filter(function (t) { return t && t.path; });
    var tiles = fresh(tl), tmap = fresh.map || {}, nmap = {};
    var nl = multiNodes.map(nodeById).filter(Boolean).map(function (n) { var c = JSON.parse(JSON.stringify(n)); nmap[n.id] = c.id = uid(); c.busy = false; c.status = ""; c.job = null; c.err = ""; return c; });
    nl.forEach(function (c) { c.ins = (c.ins || []).map(function (id) { return tmap[id]; }).filter(Boolean); c.from = c.ins[0] || null; });
    tiles.forEach(function (t) { if (t.via) { if (nmap[t.via]) t.via = nmap[t.via]; else delete t.via; } });
    return { src: tl, srcN: multiNodes.slice(), tiles: tiles, nodes: nl };
  }
  function exportMenu() {
    var bd = bundle();
    if (!bd.tiles.length && !bd.nodes.length) return;
    call("studio_projects").then(function (ps) {
      var others = (ps || []).filter(function (p) { return p.id !== P.id; });
      menu.innerHTML = '<div class="b-mt">Export ' + bd.tiles.length + (bd.tiles.length === 1 ? " picture" : " pictures") + (bd.nodes.length ? " and " + bd.nodes.length + (bd.nodes.length === 1 ? " tool" : " tools") : "") + " to</div>" +
        others.map(function (p) { return '<button type="button" data-xp="' + esc(p.id) + '">' + esc(p.name) + "<small>" + p.count + "</small></button>"; }).join("") +
        (others.length ? "<hr>" : "") + '<button type="button" data-xnew>＋ New project <small>moves them</small></button>';
      menu.hidden = false;
      menu.onclick = function (e) {
        var nb = e.target.closest("[data-xnew]"), b = e.target.closest("[data-xp]");
        if (nb) {
          e.stopPropagation();
          menu.innerHTML = '<div class="b-mt">New project</div><div class="b-xnew"><input data-xname placeholder="Project name" value="' + esc((P.name || "Project") + " · picks") + '"><button type="button" data-xgo>Create</button></div>';
          var inp = menu.querySelector("[data-xname]"); inp.focus(); inp.select();
          var go = function () {
            var name = inp.value.trim() || "New project"; menu.hidden = true; menu.onclick = null;
            call("studio_project_new", name).then(function (pr) {
              if (!pr) { VS().toast("Couldn't make the project"); return; }
              call("studio_board_append", pr.id, bd.tiles, bd.nodes).then(function (ok) {
                if (!ok) { VS().toast("Couldn't move them"); return; }
                snap();
                var gone = bd.src.map(function (t) { return t.id; });
                B.tiles = B.tiles.filter(function (k) { return gone.indexOf(k.id) < 0; });
                B.tiles.forEach(function (k) { if (gone.indexOf(k.from) >= 0) k.from = null; });
                B.nodes = nodes().filter(function (n) { return bd.srcN.indexOf(n.id) < 0; });
                multi = []; multiNodes = []; B.sel = null; save(); lastHTML = null; render();
                VS().toast("Moved to the new project “" + name + "”");
              });
            });
          };
          inp.onkeydown = function (ev) { ev.stopPropagation(); if (ev.key === "Enter") go(); if (ev.key === "Escape") { menu.hidden = true; menu.onclick = null; } };
          menu.onclick = function (ev) { ev.stopPropagation(); if (ev.target.closest("[data-xgo]")) go(); };
          return;
        }
        if (!b) return;
        menu.hidden = true; menu.onclick = null;
        var name = b.firstChild.textContent;
        call("studio_board_append", b.getAttribute("data-xp"), bd.tiles, bd.nodes).then(function (ok) {
          VS().toast(ok ? "Exported to “" + name + "”" : "Couldn't export them");
        });
      };
    });
  }
  function moveMenu(list) {
    call("studio_projects").then(function (ps) {
      var others = (ps || []).filter(function (p) { return p.id !== P.id; });
      if (!others.length) { VS().toast("Make another project first (Projects → New project)"); return; }
      menu.innerHTML = '<div class="b-mt">Move ' + (list.length > 1 ? list.length + " pictures" : "to") + "</div>" + others.map(function (p) {
        return '<button type="button" data-mp="' + esc(p.id) + '">' + esc(p.name) + "<small>" + p.count + "</small></button>"; }).join("");
      menu.hidden = false; menu.vx = B.view.x; menu.vy = B.view.y; menu.vz = B.view.z;
      menu.onclick = function (e) {
        var b = e.target.closest("[data-mp]"); if (!b) return;
        menu.hidden = true; menu.onclick = null;
        var pid = b.getAttribute("data-mp"), name = b.firstChild.textContent;
        call("studio_board_append", pid, fresh(list)).then(function (ok) {
          if (!ok) { VS().toast("Couldn't move them"); return; }
          var gone = list.map(function (t) { return t.id; });
          B.tiles = B.tiles.filter(function (k) { return gone.indexOf(k.id) < 0; });
          B.tiles.forEach(function (k) { if (gone.indexOf(k.from) >= 0) k.from = null; });
          multi = []; save(); lastHTML = null; render();
          VS().toast("Moved to “" + name + "”");
        });
      };
    });
  }

  // ---------------------------------------------------------------- organize

  function organize() {
    // Like Vizcom: the Live tile on the far left; pictures flow to the right in creation
    // order, each with what was made from it to its right; a new row only when it gets wide.
    var kids = {};
    B.tiles.forEach(function (t) { var f = t.from && byId(t.from) ? t.from : ""; (kids[f] = kids[f] || []).push(t); });
    Object.keys(kids).forEach(function (k) { kids[k].sort(function (a, b) { return (a.made || 0) - (b.made || 0); }); });
    function lay(t, x, top) {               // returns [right edge, bottom]
      t.x = x; t.y = top;
      var right = x + tileW(t), bottom = top + tileH(t), cy = top;
      (kids[t.id] || []).forEach(function (c) { var r = lay(c, x + tileW(t) + GAP_X, cy); cy = r[1] + GAP_Y; right = Math.max(right, r[0]); bottom = Math.max(bottom, r[1]); });
      return [right, bottom];
    }
    var lv0 = live(), lv = liveInWorld() ? lv0 : null;
    var roots = (kids[""] || []).filter(function (t) { return t !== lv0; });
    if (!lv && lv0) roots = roots.concat(kids[lv0.id] || []);     // Live isn't on the board: what came from it starts rows
    if (lv) { lv.x = 0; lv.y = 0; }
    // Lay the groups out in a block about as wide as the screen is (16:9), not one long line.
    var area = 0;
    roots.forEach(function (t) { var r = lay(t, 0, 0); area += (r[0] + GAP_X) * (r[1] + GAP_Y); });
    var x0 = lv ? W + GAP_X * 1.5 : 0, maxW = x0 + Math.max(W * 2 + GAP_X, 1.35 * Math.sqrt(area * 16 / 9)), x = x0, y = 0, rowB = 0;
    roots.forEach(function (t) {
      var r = lay(t, x, y);
      if (r[0] > maxW && x > x0) { x = x0; y = rowB + GAP_Y * 1.6; r = lay(t, x, y); }
      x = r[0] + GAP_X; rowB = Math.max(rowB, r[1]);
    });
    if (lv) (kids[lv.id] || []).forEach(function (c, i) { lay(c, 0, tileH(lv) + GAP_Y + i * (tileH(c) + GAP_Y)); });
    world.classList.add("anim"); setTimeout(function () { world.classList.remove("anim"); }, 450);
    lastHTML = null; save(); render(); fit();
  }

  function fit() {
    var tiles = B.tiles.filter(function (t) { return t.kind !== "live" || liveInWorld(); });
    if (!tiles.length) return;
    var cv = root.querySelector("#b-cv").getBoundingClientRect();
    var x0 = Math.min.apply(null, tiles.map(function (t) { return t.x; })), y0 = Math.min.apply(null, tiles.map(function (t) { return t.y; }));
    var x1 = Math.max.apply(null, tiles.map(function (t) { return t.x + tileW(t); })), y1 = Math.max.apply(null, tiles.map(function (t) { return t.y + tileH(t); }));
    var z = Math.max(0.15, Math.min(1.2, Math.min((cv.width - 120) / (x1 - x0), (cv.height - 160) / (y1 - y0))));
    B.view = { z: z, x: (cv.width - (x1 - x0) * z) / 2 - x0 * z, y: 70 + (cv.height - 110 - (y1 - y0) * z) / 2 - y0 * z };
    save(); applyView();
  }

  // ---------------------------------------------------------------- input

  var multiNodes = [];
  // everything selected (pictures and tool windows) moves together
  function selGroup() { return multi.map(byId).concat(multiNodes.map(nodeById)).filter(Boolean).map(function (k) { return { k: k, x: k.x, y: k.y }; }); }
  function markNodeSel() { root.querySelectorAll(".b-node").forEach(function (el) { var id = el.getAttribute("data-nid"); el.classList.toggle("sel", id === B.selNode || multiNodes.indexOf(id) >= 0); }); }
  // Delete: only what is selected — tiles and/or tool windows (a window never goes with its tile).
  function deleteSelection() {
    var tl = multi.length ? multi.map(byId).filter(Boolean) : (!B.nodeLast && B.sel && B.sel !== "live" && byId(B.sel) ? [byId(B.sel)] : []);
    var nl = (multiNodes.length ? multiNodes : (B.nodeLast && B.selNode ? [B.selNode] : [])).map(nodeById).filter(function (n) { return n && !n.busy; });
    if (!tl.length && !nl.length) return;
    snap();
    if (nl.length) { var ids = nl.map(function (n) { return n.id; }); B.nodes = nodes().filter(function (n) { return ids.indexOf(n.id) < 0; }); B.tiles.forEach(function (k) { if (ids.indexOf(k.via) >= 0) delete k.via; }); }
    multiNodes = []; B.selNode = null; B.nodeLast = false;
    if (tl.length) removeTiles(tl, true); else { save(); render(); VS().toast("Removed · Ctrl Z brings it back"); }
  }
  function navPick(el, ev) {
    var n = nodeById(el.closest(".b-node").getAttribute("data-nid")); if (!n) return;
    var r = el.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * 200 - 100, y = ((ev.clientY - r.top) / r.height * 110 - 74) * 3.5;
    var a = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360, best = null, bd = 999;
    Object.keys(ANG3).forEach(function (k) { var d = Math.abs(((a - ANG3[k]) + 540) % 360 - 180); if (d < bd) { bd = d; best = k; } });
    if (best && best !== n.view) { n.view = best; save(); renderNodes(); }
  }
  var spaceDown = false, spaceAt = 0, spacePanned = false, userSel = false;     // a tile picked by the user (not just the newest)
  function wire() {
    var cv = root.querySelector("#b-cv"), drag = null;
    // Dec 2026: a quick tap of Space (no panning) opens the picked pictures, like Quick Look on a Mac; a tap closes it again
    document.addEventListener("keyup", function (e) { if (e.key === " ") {
      var tap = spaceDown && !spacePanned && Date.now() - spaceAt < 350; spaceDown = false; cv.classList.remove("pan");
      if (!tap || VS().S.page !== "board") return;
      if (document.getElementById("b-compare") || deck) { closeLook(); return; }
      var sel = (multi.length ? multi.map(byId) : [byId(B.sel)]).filter(function (k) { return k && k.path && k.kind !== "live" && k.kind !== "frame"; });
      if (sel.length) look(sel);
    } });
    // Dec 2026 (11th): Animate timeline: hover the ruler for a "+" at that second, click to add a keyframe there;
    // drag a keyframe picture along to change its time.
    function rulAt(rul, x) { var r = rul.getBoundingClientRect(), d = +rul.getAttribute("data-dur") || 10, sec = Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * d); return { sec: sec, f: sec / d, d: d }; }
    root.addEventListener("mousemove", function (e) {
      var rul = e.target.closest && e.target.closest("[data-nrul]"); if (!rul) return;
      var a = rulAt(rul, e.clientX), pl = (a.f * 100).toFixed(2) + "%";
      rul.querySelector(".ba-add").style.left = pl; var tp = rul.querySelector(".ba-tip"); tp.style.left = pl; tp.textContent = a.sec + "s";
    });
    root.addEventListener("click", function (e) {
      var rul = e.target.closest && e.target.closest("[data-nrul]"); if (!rul) return;
      e.stopPropagation();
      var n = nodeById(rul.getAttribute("data-nrul")); if (!n) return;
      var a = rulAt(rul, e.clientX); if (a.sec <= 0 || a.sec >= a.d) { VS().toast("Start and End sit at the two ends: add keyframes in between"); return; }
      kfSync(n);
      if (n.kf.some(function (k) { return Math.round(k.f * a.d) === a.sec; })) return;
      if (n.kf.filter(function (k) { return !k.id || true; }).length >= 10) { VS().toast("Ten frames at most"); return; }
      snap(); if (n.aeng !== "pro") { n.aeng = "pro"; VS().toast("Keyframes use Pro"); }
      n.kf.push({ f: a.f, id: null }); n.kf.sort(function (x, y) { return x.f - y.f; }); save(); renderNodes();
    }, true);
    var kdrag = null;
    root.addEventListener("pointerdown", function (e) {
      var c = e.target.closest && e.target.closest("[data-kd]"); if (!c || e.target.closest("button")) return;
      var tl = c.closest(".ba-tl"), n = nodeById(tl.getAttribute("data-ntl")); if (!n) return;
      e.preventDefault(); e.stopPropagation();
      kdrag = { n: n, i: +c.getAttribute("data-kd"), el: c, tl: tl, x0: e.clientX, moved: false };
    }, true);
    window.addEventListener("pointermove", function (e) {
      if (!kdrag) return; var d = kdrag, r = d.tl.getBoundingClientRect(), dur = adur(d.n, d.n.aeng === "pro" ? "pro" : "standard");
      if (Math.abs(e.clientX - d.x0) > 3) d.moved = true; if (!d.moved) return;
      var f = Math.max(0, Math.min(1, (e.clientX - r.left - 25) / Math.max(1, r.width - 50))), sec = Math.max(1, Math.min(dur - 1, Math.round(f * dur)));
      d.sec = sec; d.el.style.left = (sec / dur * (r.width - 50)) + "px"; var em = d.el.querySelector("em"); if (em) em.textContent = sec + "s";
    });
    window.addEventListener("pointerup", function () {
      if (!kdrag) return; var d = kdrag; kdrag = null; if (!d.moved || d.sec == null) return;
      var dur = adur(d.n, d.n.aeng === "pro" ? "pro" : "standard"), k = d.n.kf[d.i]; if (!k) return;
      if (d.n.kf.some(function (o, j) { return j !== d.i && Math.round(o.f * dur) === d.sec; })) { renderNodes(); return; }
      snap(); k.f = d.sec / dur; d.n.kf.sort(function (x, y) { return x.f - y.f; }); kfSync(d.n); save(); renderNodes();
    });
    // a window's text box: resizing or scrolling it holds that window still (its size is kept)
    root.addEventListener("pointerdown", function (e) {
      var ta = e.target.closest && e.target.closest("textarea[data-nt]"); if (!ta) return;
      var nd = ta.closest(".b-node"); if (!nd) return; nd.__busyTa = true;
      var h0 = ta.offsetHeight;
      var up = function () { window.removeEventListener("pointerup", up, true); nd.__busyTa = false;
        var n = nodeById(nd.getAttribute("data-nid")); if (n && Math.abs(ta.offsetHeight - h0) > 2) { n.taH = ta.offsetHeight; save(); } renderNodes(); };
      window.addEventListener("pointerup", up, true);
    }, true);
    root.addEventListener("wheel", function (e) {
      var ta = e.target.closest && e.target.closest("textarea[data-nt]"); if (!ta) return;
      var nd = ta.closest(".b-node"); if (!nd) return; nd.__busyTa = true; clearTimeout(nd.__wt);
      nd.__wt = setTimeout(function () { nd.__busyTa = false; renderNodes(); }, 900);
      if (ta.scrollHeight > ta.clientHeight + 1) e.stopPropagation();
    }, true);
    // the Upscale window's magnifier, joined to each preview as it appears

    // Variations: faders (click or drag to a step), the balance dividers, the colour swatches
    root.addEventListener("pointerdown", function (e) {
      var tr = e.target.closest && e.target.closest("[data-vtr]"), dv = e.target.closest && e.target.closest("[data-vcdiv]");
      if (!tr && !dv) return;
      var ne = e.target.closest(".b-node"), n = ne && nodeById(ne.getAttribute("data-nid")); if (!n) return;
      e.preventDefault(); e.stopPropagation(); snap();
      if (tr) {
        // Dec 2026 (12th): the window can be redrawn mid-drag (a run finishing); always measure the live track,
        // or the first one if it's gone, so the knob never falls to the bottom.
        var i = +tr.getAttribute("data-vtr"), nid = n.id, r0 = tr.getBoundingClientRect();
        var live = function () { var t2 = root.querySelector('.b-node[data-nid="' + nid + '"] [data-vtr="' + i + '"]'); return t2 && t2.getBoundingClientRect().height ? t2 : null; };
        var set = function (ev) { var t2 = live(), r = t2 ? t2.getBoundingClientRect() : r0, f = Math.max(0, Math.min(1, (ev.clientY - r.top) / Math.max(1, r.height)));
          var k = 2 - Math.round(f * 4); n.fx = (n.fx || [0, 0, 0]).slice(); n.fx[i] = k; var kb = t2 && t2.querySelector(".vf-k"); if (kb) kb.style.top = (2 - k) * 25 + "%"; };
        set(e);
        VDRAG = true;
        var mv = function (ev) { set(ev); }, up = function () { VDRAG = false; document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); save(); renderNodes(); };
        document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
      } else {
        var bar = dv.parentNode, j = +dv.getAttribute("data-vcdiv");
        var mv2 = function (ev) { var r = bar.getBoundingClientRect(), pc = Math.round(Math.max(0, Math.min(100, (ev.clientX - r.left) / r.width * 100)) / 5) * 5, sp = vSplit(n).slice();
          if (j === 0) { var a = Math.max(5, Math.min(100 - sp[2] - 5, pc)); sp[1] = sp[0] + sp[1] - a; sp[0] = a; }
          else { var b2 = Math.max(sp[0] + 5, Math.min(95, pc)); sp[2] = 100 - b2; sp[1] = b2 - sp[0]; }
          n.csplit = sp; var ds = bar.querySelectorAll("div"); for (var q = 0; q < 3; q++) { ds[q].style.width = sp[q] + "%"; ds[q].textContent = sp[q]; }
          bar.querySelector('[data-vcdiv="0"]').style.left = sp[0] + "%"; bar.querySelector('[data-vcdiv="1"]').style.left = (sp[0] + sp[1]) + "%"; };
        var up2 = function () { document.removeEventListener("pointermove", mv2); document.removeEventListener("pointerup", up2); save(); renderNodes(); };
        document.addEventListener("pointermove", mv2); document.addEventListener("pointerup", up2);
      }
    }, true);
    root.addEventListener("dragstart", function (e) { var s2 = e.target.closest && e.target.closest("[data-vcr]"); if (!s2) return; e.dataTransfer.setData("text/vcr", s2.getAttribute("data-vcr")); e.stopPropagation(); }, true);
    root.addEventListener("dragover", function (e) { if (e.target.closest && e.target.closest("[data-vcr]") && [].indexOf.call(e.dataTransfer.types || [], "text/vcr") >= 0) { e.preventDefault(); e.stopPropagation(); } }, true);
    root.addEventListener("drop", function (e) {
      var s2 = e.target.closest && e.target.closest("[data-vcr]"); if (!s2) return; var from = e.dataTransfer.getData("text/vcr"); if (from === "") return;
      e.preventDefault(); e.stopPropagation();
      var n = nodeById(s2.closest(".b-node").getAttribute("data-nid")), a = +from, b = +s2.getAttribute("data-vcr"); if (!n || a === b) return;
      snap(); var c = vCols(n).slice(), tmp = c[a]; c[a] = c[b]; c[b] = tmp; n.ccol = c; save(); renderNodes();
    }, true);
    root.addEventListener("input", function (e) {
      var t = e.target; if (!t.hasAttribute || !t.hasAttribute("data-vcc")) return;
      var n = nodeById(t.closest(".b-node").getAttribute("data-nid")); if (!n) return;
      var c = vCols(n).slice(); c[+t.getAttribute("data-vcc")] = t.value; n.ccol = c; n.cname = null; t.parentNode.style.background = t.value;
    });
    root.addEventListener("change", function (e) {
      var t = e.target; if (!t.closest || !t.closest(".b-node")) return;
      var n = nodeById(t.closest(".b-node").getAttribute("data-nid")); if (!n) return;
      if (t.hasAttribute("data-vfp")) { var fi = +t.getAttribute("data-vfp"); n.fp = (n.fp || [0, 0, 0]).slice(); n.fp[fi] = +t.value; save(); renderNodes(); return; }
      if (t.hasAttribute("data-vcpal")) { var pv = +t.value; if (pv >= 0) { n.cpal = pv; n.ccol = null; } save(); renderNodes(); return; }
      if (t.hasAttribute("data-vcc")) { save(); renderNodes(); return; }
      if (t.hasAttribute("data-nsel")) { var k = t.getAttribute("data-nsel"); n[k] = t.value; if (k === "aeng") n.amodel = ""; save(); renderNodes(); }
      else if (t.hasAttribute("data-ndur")) { n.dur = +t.value; save(); renderNodes(); }
    });
    root.addEventListener("input", function (e) {
      if (e.target.hasAttribute && (e.target.hasAttribute("data-hp") || e.target.hasAttribute("data-lv")) && e.target.closest(".b-node")) {
        var nn = nodeById(e.target.closest(".b-node").getAttribute("data-nid"));
        if (nn) { if (e.target.hasAttribute("data-hp")) nn.pitch = +e.target.value; else nn.lensv = +e.target.value; save(); }
        return;
      }
      if (e.target.hasAttribute && (e.target.hasAttribute("data-n3p") || e.target.hasAttribute("data-n3d"))) {
        var n3 = nodeById(e.target.closest(".b-node").getAttribute("data-nid"));
        if (n3) { if (e.target.hasAttribute("data-n3p")) n3.pitch = +e.target.value; else n3.dist = +e.target.value; var em = e.target.parentNode.querySelector("em"); if (em) em.textContent = e.target.value + (e.target.hasAttribute("data-n3p") ? "°" : ""); save(); }
        return;
      }
      if (e.target.id === "ba-q") actsFilter(e.target.value);
      if (e.target.hasAttribute && e.target.hasAttribute("data-ndur")) { var dn = e.target, sb = dn.parentNode.querySelector("b"); if (sb) sb.textContent = dn.value + " s"; dn.style.setProperty("--p", ((dn.value - dn.min) / (dn.max - dn.min) * 100) + "%"); return; }
      if (e.target.hasAttribute && e.target.hasAttribute("data-sgt")) { var sn = nodeById(e.target.closest(".b-node").getAttribute("data-nid")); if (sn) { sn.segs = sn.segs || {}; sn.segs[e.target.getAttribute("data-sgt")] = e.target.value; save(); } return; }
      if (e.target.hasAttribute && e.target.hasAttribute("data-nt")) {
        var nn = nodeById(e.target.closest(".b-node").getAttribute("data-nid"));
        if (nn) {
          var cc = e.target.selectionStart, ch = e.target.value.charAt(cc - 1);
          if (ch === "@" && MULTI[nn.kind]) atOpen(e.target, nn); else atClose();
        }
        hlSync(e.target);
        if (nn) { nn.text = e.target.value; save(); var rb = e.target.closest(".b-node").querySelector("[data-nr]");  }
      }
    });
    root.addEventListener("change", function (e) {
      if (e.target.hasAttribute && e.target.hasAttribute("data-nimodel")) {
        var ni = nodeById(e.target.closest(".b-node").getAttribute("data-nid")); if (ni) { ni.imodel = e.target.value; save(); renderNodes(); }
        return;
      }
      if (e.target.hasAttribute && e.target.hasAttribute("data-nmodel")) {
        var na = nodeById(e.target.closest(".b-node").getAttribute("data-nid")); if (na) { na.amodel = e.target.value; save(); renderNodes(); }
        return;
      }
      if (e.target.hasAttribute && e.target.hasAttribute("data-ne")) {
        var nn = nodeById(e.target.closest(".b-node").getAttribute("data-nid")); if (nn) { nn.engine = e.target.value; save(); renderNodes(); }
      }
    });
    root.addEventListener("keydown", function (e) {
      if (e.target.id === "ba-q") {
        if (e.key === "Enter") { var f = actsFilter(e.target.value); if (f) actsPick(f.getAttribute("data-tool")); e.preventDefault(); }
        else if (e.key === "Escape") { actsClose(); e.stopPropagation(); }
      }
      if (atM && e.target === atM.ta) {
        var bs = atM.el.querySelectorAll("[data-at]");
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { atM.i = (atM.i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length; bs.forEach(function (b, i) { b.classList.toggle("on", i === atM.i); }); e.preventDefault(); return; }
        if (e.key === "Enter" || e.key === "Tab") { atPick(+bs[atM.i].getAttribute("data-at")); e.preventDefault(); return; }
        if (e.key === "Escape") { atClose(); e.preventDefault(); e.stopPropagation(); return; }
      }
      if (e.target.hasAttribute && e.target.hasAttribute("data-nt") && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        var n2 = nodeById(e.target.closest(".b-node").getAttribute("data-nid")); if (n2) nodeRun(n2); e.preventDefault();
      }
    });
    root.addEventListener("scroll", function (e) { if (e.target.hasAttribute && e.target.hasAttribute("data-nt")) hlSync(e.target); }, true);
    var inDrag = null;
    // No native picture drags on the board (a dragged <img> came back as a "download" file: Dec 2026).
    root.addEventListener("dragstart", function (e) {
      if (e.target && e.target.tagName === "IMG") { e.preventDefault(); return; }
      var f = e.target.closest && e.target.closest(".ba-fr[draggable]");
      if (f) { inDrag = { afr: f.getAttribute("data-afr"), nid: f.closest(".b-node").getAttribute("data-nid") }; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", "frame"); } catch (x) {} e.stopImmediatePropagation(); }
    }, true);
    root.addEventListener("dragover", function (e) { if (inDrag && inDrag.afr != null && e.target.closest && e.target.closest(".ba-fr")) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } });
    root.addEventListener("drop", function (e) {
      if (!inDrag || inDrag.afr == null) return;
      var d = inDrag; inDrag = null; e.preventDefault(); e.stopImmediatePropagation();
      var to = e.target.closest && e.target.closest(".ba-fr"), n = nodeById(d.nid);
      if (!to || !n || to.closest(".b-node").getAttribute("data-nid") !== d.nid || to.getAttribute("data-afr") === d.afr) return;
      var a = insOf(n).slice(), fi = +d.afr, ti = Math.min(+to.getAttribute("data-afr"), a.length - 1);
      if (!(fi >= 0 && fi < a.length) || !(ti >= 0)) return;
      snap(); var mv = a.splice(fi, 1)[0]; a.splice(ti, 0, mv); n.ins = a; n.from = n.ins[0]; save(); renderNodes();
    }, true);
    root.addEventListener("dragstart", function (e) { var c = e.target.closest && e.target.closest("[data-inid]"); if (!c) return; inDrag = { id: c.getAttribute("data-inid"), nid: c.closest(".b-node").getAttribute("data-nid") }; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", "@"); } catch (x) {} });
    root.addEventListener("dragover", function (e) { if (!inDrag) return; var c = e.target.closest && e.target.closest(".bn-ins"); if (c) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } });
    root.addEventListener("drop", function (e) {
      if (!inDrag) return; var d = inDrag; inDrag = null;
      var c = e.target.closest && e.target.closest(".bn-ins"); if (!c) return; e.preventDefault();
      var n = nodeById(d.nid); if (!n || c.closest(".b-node").getAttribute("data-nid") !== d.nid) return;
      var chips = [].slice.call(c.querySelectorAll("[data-inid]")), before = null;
      for (var i = 0; i < chips.length; i++) { var r = chips[i].getBoundingClientRect(); if (e.clientX < r.left + r.width / 2) { before = chips[i].getAttribute("data-inid"); break; } }
      reorder(n, d.id, before);
    });
    root.addEventListener("dragend", function () { inDrag = null; });
    // a file from Finder / Explorer let go over a tool window (the app reads it, then upDone puts it there)

    root.addEventListener("dragover", function (e) { var nd = !inDrag && e.target.closest && e.target.closest(".b-node"); root.querySelectorAll(".b-node.dropref").forEach(function (x) { if (x !== nd) x.classList.remove("dropref"); }); if (nd) nd.classList.add("dropref"); });
    root.addEventListener("dragleave", function (e) { if (!e.relatedTarget || !root.contains(e.relatedTarget)) root.querySelectorAll(".b-node.dropref").forEach(function (x) { x.classList.remove("dropref"); }); });
    root.addEventListener("drop", function (e) { root.querySelectorAll(".b-node.dropref").forEach(function (x) { x.classList.remove("dropref"); }); if (inDrag) return; var nd = e.target.closest && e.target.closest(".b-node"); osDrop = nd ? { nid: nd.getAttribute("data-nid"), at: Date.now(), zone: e.target.closest(".bn-ins") ? "ins" : "refs" } : null; }, true);
    // Dec 2026: Pictures / References chips move with the pointer (no system drag, so a chip let go
    // outside the window never becomes a dropped file). Onto Pictures: reorder or make it @n; onto
    // References: make it a reference; anywhere else: nothing changes.
    root.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || !e.target.closest || e.target.closest("button")) return;
      var ch = e.target.closest(".b-node [data-inid], .b-node [data-rix]"); if (!ch) return;
      e.preventDefault(); e.stopPropagation();
      var nid = ch.closest(".b-node").getAttribute("data-nid"), from = ch.hasAttribute("data-inid") ? { in: ch.getAttribute("data-inid") } : { ref: +ch.getAttribute("data-rix") };
      var x0 = e.clientX, y0 = e.clientY, gh = null;
      var zoneAt = function (ev) { var el = document.elementFromPoint(ev.clientX, ev.clientY), nd = el && el.closest(".b-node"); if (!nd || nd.getAttribute("data-nid") !== nid) return null; return el.closest(".bn-ins") ? "ins" : el.closest(".bn-refs") ? "refs" : null; };
      var mv = function (ev) {
        if (!gh && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        if (!gh) { gh = ch.cloneNode(true); gh.className += " bn-ghost"; document.body.appendChild(gh); ch.style.opacity = ".35"; }
        gh.style.left = ev.clientX - 22 + "px"; gh.style.top = ev.clientY - 22 + "px";
        var z = zoneAt(ev); root.querySelectorAll('.b-node[data-nid="' + nid + '"] .bn-ins, .b-node[data-nid="' + nid + '"] .bn-refs').forEach(function (k) { k.classList.toggle("bn-hot", (z === "ins" && k.classList.contains("bn-ins")) || (z === "refs" && k.classList.contains("bn-refs"))); });
      };
      var up = function (ev) {
        document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up);
        if (!gh) return; gh.remove(); ch.style.opacity = "";
        var z = zoneAt(ev), n = nodeById(nid); if (!z || !n) { renderNodes(); return; }
        var chips = [].slice.call(root.querySelectorAll('.b-node[data-nid="' + nid + '"] ' + (z === "ins" ? "[data-inid]" : "[data-rix]"))), at = chips.length;
        for (var i = 0; i < chips.length; i++) { var r = chips[i].getBoundingClientRect(); if (ev.clientX < r.left + r.width / 2) { at = i; break; } }
        var a = insOf(n).slice(), rs = refsOf(n).slice();
        if (z === "ins" && from.in) { reorder(n, from.in, a.filter(function (x) { return x !== from.in; })[at - (a.indexOf(from.in) < at ? 1 : 0)] || null); return; }
        snap();
        if (z === "refs" && from.ref != null) { var rr = rs.splice(from.ref, 1)[0]; rs.splice(Math.min(at > from.ref ? at - 1 : at, rs.length), 0, rr); n.refs = rs; }
        else if (z === "refs" && from.in) {
          if (rs.length >= 4) { VS().toast("Four references at most"); return; }
          var tk = byId(from.in); if (!tk || !tk.path) return;
          n.ins = a.filter(function (x) { return x !== from.in; }); n.from = n.ins[0] || null;
          rs.splice(at, 0, { path: tk.path, name: tk.name || "" }); n.refs = rs;
        } else if (z === "ins" && from.ref != null) {
          if (a.length >= 4) { VS().toast("Four pictures at most"); return; }
          var rf = rs.splice(from.ref, 1)[0], tk2 = B.tiles.filter(function (k) { return k.path === rf.path; })[0];
          if (!tk2) { tk2 = { id: uid(), kind: "image", path: rf.path, name: rf.name, made: Date.now() }; place(tk2, n); B.tiles.push(tk2); }
          a.splice(at, 0, tk2.id); n.ins = a; n.from = a[0]; n.refs = rs;
        }
        save(); render();
      };
      document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
    }, true);
    root.addEventListener("pointerdown", function (e) {
      var ab = e.target.closest && e.target.closest(".bn-at [data-at]");
      if (ab) { e.preventDefault(); e.stopPropagation(); atPick(+ab.getAttribute("data-at")); return; }
      if (atM && !e.target.closest(".bn-at")) atClose();
      if (rp && !e.target.closest(".bn-rp") && !e.target.closest("[data-nradd]")) refPickClose();
    }, true);
    root.addEventListener("click", function (e) {
      var mb = e.target.closest("[data-miss]");
      if (mb) { e.stopPropagation(); var mt = byId(mb.getAttribute("data-mid")); if (!mt) return; if (mb.getAttribute("data-miss") === "find") findIt(mt); else removeTiles([mt]); return; }
      var b = e.target.closest("[data-b]");
      if (b) {
        var a = b.getAttribute("data-b");
        if (a === "add") call("studio_pick_path").then(function (p) {
          if (p) addWith(function () { return call("studio_image", p); }, p.split(/[\\/]/).pop());
        });
        else if (a === "plus") VS().plusMenu(b, function (info) { add(info, null); }, addWith);
        else if (a === "fit") fit();
        else if (a === "focus") VS().go("create");
        else if (a === "projects") VS().go("projects");
        else if (a === "pstab") { VS().useSource("live"); VS().S.boardFrom = "live"; VS().go("create"); }
        else if (a === "organize") organize();
        else if (a === "connect") {
          // Links by itself once a file is open; until then, says what to do.
          var S = VS().S, app = S.liveApp || "photoshop"; S.live.stopped = false; psAsked = true;
          call("studio_live", true, app).then(function (r) { S.live.on = !!(r && r.on); S.live.app = app; S.live.frames = 0; S.live.msg = r && r.error || ""; render(); });
          render();
        }
        else if (a === "livefold") { B.liveOpen = !liveOpen(); lastHTML = null; save(); render(); }

        return;
      }
      var g = e.target.closest("[data-g]");
      if (g) { menu.hidden = true; groupAction(g.getAttribute("data-g")); return; }
      var tb = e.target.closest("#b-acts [data-tool]");
      if (tb) { if (acts && Date.now() - (acts.at || 0) < 400) return;      // the release of the drag that opened the list isn't a pick (Mac)
        actsPick(tb.getAttribute("data-tool")); return; }
      if (e.target.closest("#b-acts") || e.target.closest(".b-port")) return;
      if (acts && Date.now() - (acts.at || 0) > 250) actsClose();      // (not the click that ends the drag that opened it)
      var wd = e.target.closest("[data-wdis]");
      if (wd) { var pr = wd.getAttribute("data-wdis").split("|"), wn = nodeById(pr[0]); if (wn) disconnect(wn, pr[1]); return; }
      var ne = e.target.closest(".b-node");
      if (ne) {
        var n = nodeById(ne.getAttribute("data-nid")), nb = e.target.closest("[data-m3x]") || e.target.closest("button");
        if (!n || !nb) return;
        if (nb.hasAttribute("data-nx")) nodeClose(n);
        else if (nb.hasAttribute("data-nin")) disconnect(n, nb.getAttribute("data-nin"));
        else if (nb.hasAttribute("data-nradd")) { refPick(n, nb); return; }
        else if (nb.hasAttribute("data-nrx")) { snap(); var rs0 = refsOf(n), ix = +nb.getAttribute("data-nrx"); n.refs = rs0.filter(function (r, k) { return k !== ix; });
          n.text = (n.text || "").replace(/@([5-8])\b/g, function (m0, k) { k = +k; return k - 5 === ix ? "" : k - 5 > ix ? "@" + (k - 1) : m0; }); }
        else if (nb.hasAttribute("data-nback")) {           // back to the tool list, where the window was
          if (n.busy) return;
          var tt = byId(n.from), rr = root.getBoundingClientRect(), vz = B.view, wx = n.x, wy = n.y;
          nodeClose(n);
          if (tt) actsOpen(tt, rr.left + wx * vz.z + vz.x, rr.top + wy * vz.z + vz.y + 20, wx, wy);
          return;
        }
        else if (nb.hasAttribute("data-nr")) {
          if (n.kind === "refine" && !(n.text || "").trim()) {
            var ta = nb.closest(".b-node").querySelector("textarea"); if (ta) { ta.focus(); ta.classList.remove("bn-need"); void ta.offsetWidth; ta.classList.add("bn-need"); }
            VS().toast("Write what to change first, e.g. matte black wheels"); return;
          }
          if (n.kind === "animate") { animRun(n); return; }
          nodeRun(n);
        }
        else if (n.kind === "make3d" && m3Click(nb, n.m3 = n.m3 || {}, { redraw: function () { save(); renderNodes(); },
          pick: function (view) { PICK3 = { nid: n.id, view: view }; VS().toast("Click a picture on the board for " + view.charAt(0).toUpperCase() + view.slice(1)); } })) { save(); }
        else if (varyClick(nb, n)) { /* Variations: pairs, palettes, the person's own ones */ }
        else if (nb.hasAttribute("data-vm")) n.vm = nb.getAttribute("data-vm");
        else if (nb.hasAttribute("data-vcfin")) n.cfin = nb.getAttribute("data-vcfin");
        else if (nb.hasAttribute("data-vcglow")) n.cglow = !n.cglow;
        else if (nb.hasAttribute("data-vcsplit")) { var spx = VSPLITS.filter(function (x) { return x[0] === nb.getAttribute("data-vcsplit"); })[0]; if (spx) n.csplit = spx[2].slice(); }
        else if (nb.hasAttribute("data-vcfrom")) {
          var ft = byId(nb.getAttribute("data-vcfrom")), fsrc = ft && thumbOf(ft.path);
          if (!fsrc) { VS().toast("That picture isn't ready yet"); return; }
          vColoursOf(fsrc, function (cs) { if (!cs) { VS().toast("Couldn't read its colours"); return; } snap(); n.ccol = cs; save(); renderNodes(); VS().toast("Colours taken from @2 (biggest area = primary)"); });
          return;
        }
        else if (nb.hasAttribute("data-nv")) n.vars = +nb.getAttribute("data-nv");
        else if (nb.hasAttribute("data-nl")) n.light = nb.getAttribute("data-nl");
        else if (nb.hasAttribute("data-n3")) n.view = nb.getAttribute("data-n3");
        else if (nb.hasAttribute("data-nh")) { n.height = nb.getAttribute("data-nh"); n.pitch = null; }
        else if (nb.hasAttribute("data-nadv")) n.adv = !n.adv;
        else if (nb.hasAttribute("data-nlens")) n.lens = nb.getAttribute("data-nlens");
        else if (nb.hasAttribute("data-nu")) n.scale = nb.getAttribute("data-nu");
        else if (nb.hasAttribute("data-neng")) n.engine = nb.getAttribute("data-neng");
        else if (nb.hasAttribute("data-nam")) n.amode = nb.getAttribute("data-nam");
        else if (nb.hasAttribute("data-sgo")) n.sego = +nb.getAttribute("data-sgo");
        else if (nb.hasAttribute("data-kx")) { snap(); (n.kf || []).splice(+nb.getAttribute("data-kx"), 1); }
        else if (nb.hasAttribute("data-nswap")) { var sw = insOf(n).slice(); if (sw.length > 1) { snap(); var t0 = sw[0]; sw[0] = sw[sw.length - 1]; sw[sw.length - 1] = t0; n.ins = sw; n.from = n.ins[0]; } }
        else if (nb.hasAttribute("data-nad")) n.dur = +nb.getAttribute("data-nad");
        else if (nb.hasAttribute("data-nar")) n.aspect = nb.getAttribute("data-nar");
        else if (nb.hasAttribute("data-nae")) { n.aeng = nb.getAttribute("data-nae"); n.amodel = ""; }
        else if (nb.hasAttribute("data-nres")) n.ares = nb.getAttribute("data-nres");
        else if (nb.hasAttribute("data-nas")) n.sound = nb.getAttribute("data-nas") === "1";
        else if (nb.hasAttribute("data-nkey")) { VS().go("settings"); return; }
        save(); renderNodes(); return;
      }
      var m = e.target.closest("[data-m]");
      if (m) { var t = byId(menu.getAttribute("data-id")); if (t) menuAction(m.getAttribute("data-m"), t); return; }
      if (!e.target.closest("#b-menu")) menu.hidden = true;
    });
    root.querySelector("#b-livefloat").addEventListener("dblclick", function (e) {
      if (!e.target.closest("button")) open(live());
    });
    cv.addEventListener("dblclick", function (e) {
      // The canvas holds the pointer while dragging, so find the tile under it.
      var hit = document.elementFromPoint(e.clientX, e.clientY), el = hit && hit.closest(".b-tile");
      if (el) { var ot = byId(el.getAttribute("data-id")); if (ot && ot.path && missing[ot.path]) { VS().toast("That file is missing: Find it, or Remove the picture"); return; } if (upPair(ot)) { upView(ot); return; } if (ot && stackOf(ot).length) { deckOpen(ot); return; } open(ot); }
    });
    cv.addEventListener("contextmenu", function (e) {
      e.preventDefault();
      var el = e.target.closest(".b-tile"); if (!el) { menu.hidden = true; return; }
      var t = byId(el.getAttribute("data-id"));
      if (multi.length > 1 && multi.indexOf(t.id) >= 0) { showGroupMenu(e.clientX, e.clientY); return; }
      B.sel = t.id; render(); showMenu(t, e.clientX, e.clientY);
    });
    cv.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 && e.button !== 1) return;
      var pt = e.button === 0 && e.target.closest(".b-port");
      if (pt) {                       // drag a line out of a tile: the tools open where you let go
        e.preventDefault(); menu.hidden = true; actsClose();
        var src = byId(pt.getAttribute("data-port")); if (!src) return;
        portDrag = { t: src, sx: e.clientX, sy: e.clientY, moved: false, path: "" };
        cv.setPointerCapture(e.pointerId); return;
      }
      var nh = e.button === 0 && e.target.closest(".bn-h");
      if (nh && !e.target.closest("button")) {          // a tool window moves by its title
        var nd = nodeById(nh.getAttribute("data-nh")); if (nd) { B.selNode = nd.id; B.nodeLast = true; markNodeSel(); }
        if (nd && multiNodes.indexOf(nd.id) >= 0 && (multiNodes.length + multi.length) > 1) {
          drag = { t: null, group: selGroup(), sx: e.clientX, sy: e.clientY, moved: false }; cv.setPointerCapture(e.pointerId); return;
        }
        if (nd) { drag = { node: nd, sx: e.clientX, sy: e.clientY, x: nd.x, y: nd.y, moved: false }; cv.setPointerCapture(e.pointerId); }
        return;
      }
      var gx = e.button === 0 && e.target.closest("[data-gx]");
      if (gx) {                      // Dec 2026: cancel a Local run (made by mistake); online runs can't be stopped
        var xr = RUNS.filter(function (x) { return x.id === gx.getAttribute("data-gx"); })[0];
        if (xr) { if (xr.state === "run") call("studio_cancel"); runEnd(xr, ""); VS().toast("Cancelled"); }
        return;
      }
      var gst = e.button === 0 && e.target.closest(".b-ghost");
      if (gst) {                     // a placeholder moves like a tile; the picture then lands where it is
        var gn = nodeById(gst.getAttribute("data-gn")), gi = +gst.getAttribute("data-gi"), gr = gst.getAttribute("data-gr");
        var grr = gr && RUNS.filter(function (x) { return x.id === gr; })[0];
        if (grr && grr.slots[gi]) { drag = { ghost: grr.slots[gi], node: null, sx: e.clientX, sy: e.clientY, x: grr.slots[gi].x, y: grr.slots[gi].y, moved: false }; cv.setPointerCapture(e.pointerId); }
        else if (gn && gn.slots && gn.slots[gi]) { drag = { ghost: gn.slots[gi], node: null, sx: e.clientX, sy: e.clientY, x: gn.slots[gi].x, y: gn.slots[gi].y, moved: false }; cv.setPointerCapture(e.pointerId); }
        return;
      }
      var ns = e.button === 0 && e.target.closest(".b-node .vs-nsvg");
      if (ns) {
        var nid = ns.closest(".b-node").getAttribute("data-nid"), nd3 = nodeById(nid); e.stopPropagation(); e.preventDefault();
        if (!nd3) return;
        var gi = e.target.closest("[data-iv]"), gs = e.target.closest("[data-sv]");
        if (gi) { nd3.iview = gi.getAttribute("data-iv"); save(); renderNodes(); return; }
        if (gs) { nd3.view = gs.getAttribute("data-sv"); nd3.iview = ""; save(); renderNodes(); return; }
        var pk = function (ev) { var cur = document.querySelector('.b-node[data-nid="' + nid + '"] .vs-nsvg'), k = cur && window.VSNav.angle(cur, ev);
          if (k && (k !== nd3.view || nd3.iview)) { nd3.view = k; nd3.iview = ""; save(); renderNodes(); } };
        pk(e);
        var mv3 = function (ev) { pk(ev); }, up3 = function () { document.removeEventListener("pointermove", mv3); document.removeEventListener("pointerup", up3); };
        document.addEventListener("pointermove", mv3); document.addEventListener("pointerup", up3); return;
      }
      var nv = e.button === 0 && e.target.closest("[data-nnav]");
      if (nv) { navPick(nv, e); var mv = function (ev) { var cur = document.querySelector('.b-node[data-nid="' + nv.closest(".b-node").getAttribute("data-nid") + '"] [data-nnav]'); if (cur) navPick(cur, ev); };
        var up = function () { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); };
        document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up); e.stopPropagation(); return; }
      var sb = e.button === 0 && e.target.closest("[data-star],[data-dl]");
      if (sb && sb.closest(".b-tile")) {
        e.stopPropagation(); var tk = byId(sb.getAttribute("data-star") || sb.getAttribute("data-dl")); if (!tk) return;
        if (sb.hasAttribute("data-star")) { tk.star = !tk.star; save(); lastHTML = null; render(); } else download([tk]);
        return;
      }
      var tn = e.target.closest(".b-node");
      if (tn) { menu.hidden = true; B.nodeLast = true; if (B.selNode !== tn.getAttribute("data-nid")) { B.selNode = tn.getAttribute("data-nid"); svgEl.innerHTML = linksSVG(); markNodeSel(); } return; }      // typing and buttons in a tool window
      if (e.target.closest("button")) return;
      menu.hidden = true;
      var fh = e.button === 0 && e.target.closest(".b-fh");
      if (fh) {                      // the frame's name: drag the frame and everything in it
        var fr = byId(fh.getAttribute("data-fid"));
        var mem = [fr].concat(B.tiles.filter(function (k) { return k.frame === fr.id; }));
        drag = { t: null, group: mem.map(function (k) { return { k: k, x: k.x, y: k.y }; }), sx: e.clientX, sy: e.clientY, moved: false, frame: fr };
        cv.setPointerCapture(e.pointerId); return;
      }
      var el = e.button === 0 && e.target.closest(".b-tile");
      var t = el && byId(el.getAttribute("data-id"));
      if (t && (e.ctrlKey || e.shiftKey || e.metaKey) && t.kind !== "live") {
        // Ctrl or Shift click: add to (or take out of) the group, up to 4.
        if (!multi.length && B.sel && B.sel !== t.id && B.sel !== "live" && byId(B.sel)) multi.push(B.sel);
        var k = multi.indexOf(t.id);
        if (k >= 0) multi.splice(k, 1); else multi.push(t.id);
        lastHTML = null; render(); return;
      }
      if (t && multi.length && multi.indexOf(t.id) < 0) { multi = []; lastHTML = null; }
      if (t) userSel = true;
      if (t) { B.sel = t.id; B.nodeLast = false; el.parentNode && world.querySelectorAll(".b-tile.sel").forEach(function (n) { n.classList.remove("sel"); }); el.classList.add("sel"); }
      // Empty canvas: drag selects (a box); Space or the middle button pans.
      var pan = !t && (e.button === 1 || spaceDown); if (pan && spaceDown) spacePanned = true;
      var group = t && multi.indexOf(t.id) >= 0 && (multi.length + multiNodes.length) > 1 ? selGroup() : null;
      drag = { t: t, group: group, box: !t && !pan, add: e.shiftKey || e.ctrlKey, keep: multi.slice(), sx: e.clientX, sy: e.clientY,
               x: t ? t.x : B.view.x, y: t ? t.y : B.view.y, moved: false };
      if (drag.box) drag.keepN = drag.add ? multiNodes.slice() : [];
      if (drag.box && !drag.add) { multiNodes = []; B.selNode = null; markNodeSel(); if (multi.length) { multi = []; lastHTML = null; render(); } B.sel = null; world.querySelectorAll(".b-tile.sel").forEach(function (n) { n.classList.remove("sel"); }); }
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener("pointermove", function (e) {
      if (portDrag) {
        var qx = e.clientX - portDrag.sx, qy = e.clientY - portDrag.sy;
        if (!portDrag.moved && Math.abs(qx) + Math.abs(qy) < 5) return;
        portDrag.moved = true;
        var rr = org(), vv = B.view, s0 = portDrag.t;      // the canvas, as zoom uses (root included the top bar)
        var ex = (e.clientX - rr.left - vv.x) / vv.z, ey = (e.clientY - rr.top - vv.y) / vv.z;
        // Near a tool window, the line snaps onto its input (the window lights up).
        var sn = null;
        root.querySelectorAll(".b-node").forEach(function (el) {
          var r = el.getBoundingClientRect(), m = 56;
          if (!sn && e.clientX > r.left - m && e.clientX < r.right + m && e.clientY > r.top - m && e.clientY < r.bottom + m) sn = el;
        });
        root.querySelectorAll(".b-node.snap").forEach(function (el) { if (el !== sn) el.classList.remove("snap"); });
        var snn = sn && nodeById(sn.getAttribute("data-nid"));
        if (snn && snn.id !== portDrag.snapId && (insOf(snn).indexOf(s0.id) < 0 || !MULTI[snn.kind])) { sn.classList.add("snap"); }
        portDrag.snapId = snn ? snn.id : null;
        if (snn) { ex = snn.x; ey = snn.y + 22; sn.classList.add("snap"); }
        var p1 = s0.x + tileW(s0), q1 = s0.y + tileH(s0) / 2, pm = (p1 + ex) / 2;
        portDrag.path = '<path class="on drag' + (snn ? " snapped" : "") + '" d="M' + p1 + " " + q1 + " C" + pm + " " + q1 + "," + pm + " " + ey + "," + ex + " " + ey + '"/>';
        portDrag.wx = ex; portDrag.wy = ey;
        svgEl.innerHTML = linksSVG(); return;
      }
      if (!drag) return;
      if (drag.ghost) {
        var gx = e.clientX - drag.sx, gy = e.clientY - drag.sy;
        if (!drag.moved && Math.abs(gx) + Math.abs(gy) < 3) return;
        drag.moved = true; drag.ghost.x = Math.round(drag.x + gx / B.view.z); drag.ghost.y = Math.round(drag.y + gy / B.view.z);
        renderNodes(); svgEl.innerHTML = linksSVG(); return;
      }
      if (drag.node) {
        var ddx = e.clientX - drag.sx, ddy = e.clientY - drag.sy;
        if (!drag.moved && Math.abs(ddx) + Math.abs(ddy) < 3) return;
        drag.moved = true; drag.node.x = Math.round(drag.x + ddx / B.view.z); drag.node.y = Math.round(drag.y + ddy / B.view.z);
        var ne2 = world.querySelector('.b-node[data-nid="' + drag.node.id + '"]'); if (ne2) { ne2.style.left = drag.node.x + "px"; ne2.style.top = drag.node.y + "px"; }
        svgEl.innerHTML = linksSVG(); return;
      }
      var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true;
      if (drag.box) {
        var r = root.getBoundingClientRect(), v = B.view, mq = root.querySelector("#b-marq");
        var ax = Math.min(drag.sx, e.clientX) - r.left, ay = Math.min(drag.sy, e.clientY) - r.top, bw = Math.abs(dx), bh = Math.abs(dy);
        mq.hidden = false; mq.style.left = ax + "px"; mq.style.top = ay + "px"; mq.style.width = bw + "px"; mq.style.height = bh + "px";
        var wx0 = (ax - v.x) / v.z, wy0 = (ay - v.y) / v.z, wx1 = (ax + bw - v.x) / v.z, wy1 = (ay + bh - v.y) / v.z;
        var inBox = B.tiles.filter(function (k) { return k.kind !== "live" && k.kind !== "frame" && k.x < wx1 && k.x + tileW(k) > wx0 && k.y < wy1 && k.y + tileH(k) > wy0; }).map(function (k) { return k.id; });
        var base = drag.add ? drag.keep : multi.filter(function (id) { return inBox.indexOf(id) >= 0; });   // keep the order they were picked in
        var next = base.concat(inBox.filter(function (id) { return base.indexOf(id) < 0; }));
        if (next.join() !== multi.join()) { multi = next; lastHTML = null; render(); }
        var nIn = nodes().filter(function (n) { var el = root.querySelector('.b-node[data-nid="' + n.id + '"]'), h = el ? el.offsetHeight : 300;
          return n.x < wx1 && n.x + NODE_W > wx0 && n.y < wy1 && n.y + h > wy0; }).map(function (n) { return n.id; });
        multiNodes = drag.add ? (drag.keepN || []).concat(nIn.filter(function (id) { return (drag.keepN || []).indexOf(id) < 0; })) : nIn;
        markNodeSel();
        return;
      }
      if (drag.group) {
        drag.group.forEach(function (g) {
          g.k.x = Math.round(g.x + dx / B.view.z); g.k.y = Math.round(g.y + dy / B.view.z);
          var n = world.querySelector('[data-id="' + g.k.id + '"],.b-frame[data-fid="' + g.k.id + '"],.b-node[data-nid="' + g.k.id + '"]'); if (n) { n.style.left = g.k.x + "px"; n.style.top = g.k.y + "px"; }
        });
        svgEl.innerHTML = linksSVG(); lastHTML = null;
      } else if (drag.t) {
        drag.t.x = Math.round(drag.x + dx / B.view.z); drag.t.y = Math.round(drag.y + dy / B.view.z);
        snapTile(drag.t, e.altKey);
        var n = world.querySelector('.b-tile[data-id="' + drag.t.id + '"]');
        if (n) { n.style.left = drag.t.x + "px"; n.style.top = drag.t.y + "px"; n.classList.add("b-dragging"); }
        // over a Refine / Relight / Variations window: it lights up, letting go adds the picture as a reference
        var ov = null;
        if (drag.t.path && !drag.group) root.querySelectorAll(".b-node").forEach(function (el) {
          var r = el.getBoundingClientRect(), nn = nodeById(el.getAttribute("data-nid"));
          if (!ov && nn && (MULTI[nn.kind] || nn.kind === "animate") && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) ov = el;
        });
        // Dec 2026: the row under the pointer decides: Pictures (purple) or References (orange)
        // by row position, not by what's under the pointer (the dragged picture itself sits there)
        var onv = ov && nodeById(ov.getAttribute("data-nid")), zone = null;
        if (ov) {
          var ri = ov.querySelector(".bn-ins"), rr = ov.querySelector(".bn-refs");
          var bi = ri && ri.getBoundingClientRect(), br = rr && rr.getBoundingClientRect();
          if (bi && br) zone = e.clientY < (bi.bottom + br.top) / 2 ? "ins" : "refs";
          else if (bi) zone = e.clientY < bi.bottom + 30 ? "ins" : "refs";
          else zone = onv && onv.mix ? "ins" : "refs";
        }
        if (onv && !MULTI[onv.kind]) zone = "refs";
        root.querySelectorAll(".b-node.dropref,.b-node.dropins").forEach(function (el) { if (el !== ov) el.classList.remove("dropref", "dropins"); });
        if (ov) { ov.classList.toggle("dropins", zone === "ins"); ov.classList.toggle("dropref", zone !== "ins"); }
        drag.zone = zone;
        if (n) n.classList.toggle("b-toref", !!ov);
        drag.over = ov ? ov.getAttribute("data-nid") : null;
        svgEl.innerHTML = linksSVG(); lastHTML = null;
      } else { B.view.x = drag.x + dx; B.view.y = drag.y + dy; applyView(); }
      cv.classList.add("grab");
    });
    cv.addEventListener("pointerup", function (e) {
      if (portDrag) {
        var pd2 = portDrag; portDrag = null;
        try { cv.releasePointerCapture(e.pointerId); } catch (x) {}
        root.querySelectorAll(".b-node.snap").forEach(function (el) { el.classList.remove("snap"); });
        var onRefs = pd2.moved && document.elementFromPoint(e.clientX, e.clientY); onRefs = onRefs && onRefs.closest && onRefs.closest("[data-refs]");
        if (onRefs && nodeById(onRefs.getAttribute("data-refs"))) { addRefTo(nodeById(onRefs.getAttribute("data-refs")), pd2.t); svgEl.innerHTML = linksSVG(); return; }
        if (pd2.moved && pd2.snapId && nodeById(pd2.snapId)) { connect(nodeById(pd2.snapId), pd2.t); svgEl.innerHTML = linksSVG(); return; }
        if (pd2.moved) { svgEl.innerHTML = linksSVG(); actsOpen(pd2.t, e.clientX, e.clientY, pd2.wx, pd2.wy - 22); }
        else VS().toast("Drag the + out to a free spot to pick a tool");
        return;
      }
      if (drag && (drag.node || drag.ghost)) { if (drag.moved) save(); drag = null; try { cv.releasePointerCapture(e.pointerId); } catch (x) {} return; }
      if (drag && drag.box) {
        root.querySelector("#b-marq").hidden = true;
        if (multi.length === 1 && !multiNodes.length) { B.sel = multi[0]; multi = []; lastHTML = null; render(); }
      } else if (drag && drag.moved && drag.t && !drag.group && drag.t.path) {
        root.querySelectorAll(".b-node.dropref,.b-node.dropins").forEach(function (el) { el.classList.remove("dropref", "dropins"); });
        world.querySelectorAll(".b-tile.b-dragging").forEach(function (el) { el.classList.remove("b-dragging"); });
        var tel = world.querySelector('.b-tile[data-id="' + drag.t.id + '"]'); if (tel) tel.classList.remove("b-toref");
        var unn = drag.over && nodeById(drag.over);
        if (unn && unn.kind === "animate" && !drag.t.video) {   // dropped on Animate: the end frame (or the start, if empty)
          drag.t.x = drag.x; drag.t.y = drag.y; if (tel) { tel.style.left = drag.x + "px"; tel.style.top = drag.y + "px"; }
          var aIns = insOf(unn);
          if (aIns.indexOf(drag.t.id) < 0) { connect(unn, drag.t); save(); }   // Dec 2026 (11th): was replacing the End, so keyframes never stayed
          render();
        } else if (unn && MULTI[unn.kind]) {            // a picture dropped on a window: it becomes a reference there, and goes back where it was
          drag.t.x = drag.x; drag.t.y = drag.y; if (tel) { tel.style.left = drag.x + "px"; tel.style.top = drag.y + "px"; }
          var mi = insOf(unn);
          if (drag.zone === "ins") { if (mi.indexOf(drag.t.id) < 0) connect(unn, drag.t); else render(); }   // onto Pictures: the next @
          else if (false) {}
          else if (!addRefTo(unn, drag.t)) render();
        } else save();
      } else if (drag && drag.moved) save();
      // Dec 2026: a stack opens with a double-click, like any tile (one click just picks it)
      guidesOff();
      world.querySelectorAll(".b-tile.b-dragging").forEach(function (el) { el.classList.remove("b-dragging"); });
      drag = null; cv.classList.remove("grab");
      try { cv.releasePointerCapture(e.pointerId); } catch (x) {}
    });
    [root, cv].forEach(function (el) { el.addEventListener("scroll", function () { if (el.scrollTop || el.scrollLeft) { el.scrollTop = 0; el.scrollLeft = 0; } }); });
    cv.addEventListener("wheel", function (e) {
      // Dec 2026: a list that scrolls (palettes, word pairs) takes the wheel, not the board
      var sl = !e.ctrlKey && e.target.closest && e.target.closest(".vf-list,.vc-list,.vs-sel-list");
      if (sl && sl.scrollHeight > sl.clientHeight + 1) { e.stopPropagation(); return; }
      e.preventDefault();
      var r = cv.getBoundingClientRect(), v = B.view;
      var now = Date.now(), mouse = !e.ctrlKey && now >= (padUntil || 0) && Math.abs(e.deltaX) < 1 &&
        (e.wheelDeltaY !== undefined ? e.wheelDeltaY % 120 === 0 : Math.abs(e.deltaY) >= 40) && !e.shiftKey;
      if (!e.ctrlKey && !mouse) padUntil = now + 350;      // a touchpad slide, glide included, stays a pan
      if (e.ctrlKey || mouse) {
        var z = Math.max(0.02, Math.min(30, v.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
        var o0 = org(), mx = e.clientX - o0.left, my = e.clientY - o0.top;
        v.x = mx - (mx - v.x) * z / v.z; v.y = my - (my - v.y) * z / v.z; v.z = z;
      } else { v.x -= e.deltaX; v.y -= e.deltaY; }        // trackpad: two fingers pan
      applyView(); save();
    }, { passive: false });
    // Mac (Dec 2026): a trackpad pinch arrives as Safari gesture events, not Ctrl+wheel: zoom where the fingers are.
    var gz = 1;
    cv.addEventListener("gesturestart", function (e) { e.preventDefault(); gz = 1; });
    cv.addEventListener("gesturechange", function (e) {
      e.preventDefault();
      var r = cv.getBoundingClientRect(), v = B.view, f = e.scale / gz; gz = e.scale;
      var z = Math.max(0.02, Math.min(30, v.z * f)), o1 = org(), mx = e.clientX - o1.left, my = e.clientY - o1.top;
      v.x = mx - (mx - v.x) * z / v.z; v.y = my - (my - v.y) * z / v.z; v.z = z; applyView(); save();
    });
    cv.addEventListener("gestureend", function (e) { e.preventDefault(); });
    document.addEventListener("keydown", function (e) {
      if (VS().S.page !== "board") return;
      if (e.key === "Escape" && acts) { actsClose(); return; }
      if (e.key === "Escape") { menu.hidden = true; var cmp = document.getElementById("b-compare"); if (cmp) cmp.remove(); else clearMulti(); return; }
      var inText = /^(TEXTAREA|INPUT|SELECT)$/.test((document.activeElement || {}).tagName || "");
      if (inText) return;
      if (e.key === " " && (document.getElementById("b-compare") || deck)) { e.preventDefault(); spaceDown = true; spaceAt = Date.now(); spacePanned = false; return; }
      if (e.key === " " && !spaceDown) { spaceDown = true; spaceAt = Date.now(); spacePanned = false; cv.classList.add("pan"); e.preventDefault(); return; }
      if ((e.key === "q" || e.key === "Q") && !e.ctrlKey && multi.length > 1) { e.preventDefault(); groupAction("mix"); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && (multi.length > 1 || multiNodes.length)) { deleteSelection(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") { var sel = multi.length ? multi.map(byId).filter(Boolean) : (B.sel && byId(B.sel) ? [byId(B.sel)] : []); if (sel.length || multiNodes.length) { e.preventDefault(); copyTiles(sel); } return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        e.preventDefault();
        var clip = VS().S.tileClip, img = function () { addWith(function () { return call("studio_paste"); }, "Pasted picture"); };
        if (!clip) img();
        else call("studio_clip_seq").then(function (n) { if (clip.seq > 0 && n && n !== clip.seq) { VS().S.tileClip = null; img(); } else pasteTiles(); });
      }
      else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
      else if ((e.ctrlKey || e.metaKey) && ((e.shiftKey && e.key.toLowerCase() === "z") || e.key.toLowerCase() === "y")) { e.preventDefault(); redo(); }
      else if (e.key === "Delete" || e.key === "Backspace") deleteSelection();
      else if (e.key === "Enter" && B.sel) { var s = byId(B.sel); if (s) open(s); }
    });
  }

  // A new picture from the + menu in Focus view: on the board, and open it.
  // A sketch branched off another tile (Live): sits next to it, joined by a line.
  function refreshThumb(path) { if (thumbs[path] !== undefined) { delete thumbs[path]; lastHTML = null; render(); } }
  // A 3D view: next to the picture it was made from, joined by a line, like any result.
  function addBeside(res, src) {
    if (!res || has(res.path)) return;
    var t0 = B.tiles.filter(function (k) { return k.path === src.path; })[0];
    if (!t0) t0 = add({ path: src.path, name: src.name, w: src.w, h: src.h, preview: src.preview }, null);
    var keep = B.view && { x: B.view.x, y: B.view.y, z: B.view.z }, sel = B.sel;
    add({ path: res.path, name: res.name, w: res.w, h: res.h, preview: res.preview }, t0 ? t0.id : null);
    B.sel = sel; if (keep && VS().S.page !== "board") { B.view = keep; save(); }   // made on the 3D page: don't move the board
  }
  function addFrom(info, fromId) { return add(info, byId(fromId) ? fromId : null); }
  function addAndOpen(info) { var t = add(info, null); if (t) open(t); return t; }

  var LOAD3D = {}, l3T = 0;
  function loading3d(path, f) { if (f == null) delete LOAD3D[path]; else LOAD3D[path] = f; clearTimeout(l3T); l3T = setTimeout(render, f == null ? 0 : 120); }
  window.VSBoard = { look: function (ts) { look(ts, "side"); }, B: function () { return B; }, focusUp: focusUp, loading3d: loading3d, load: load, project: function () { return { id: P.id, name: P.name }; }, paste: pasteTiles, multi: function () { return multi.slice(); }, build: build, render: render, addImages: addImages, upStart: upStart, upProgress: upProgress, upDone: upDone, upFail: upFail, addResult: addResult, has: has, organize: organize, add: add, addAndOpen: addAndOpen, addFrom: addFrom, addBeside: addBeside, refreshThumb: refreshThumb, madeAgain: madeAgain, animEvent: animEvent, videoReset: function () { VMODELS = null; }, open: function (id) { var t = byId(id); if (t) open(t); },
                     _state: function () { return B; }, _runs: function () { return RUNS; },
    isBoardUp: function (it) { return !!(it && (boardUps[upNorm(it.path)])); },
    unmarkUp: function (pa) { delete boardUps[upNorm(pa)]; },
    openPicture: function (t) { var S = VS().S; S.upLook = null; call("studio_image", t.path).then(function (info) { if (!info) return; S.create.source = "image"; VS().setImage(S.create, "src", info); S.boardFrom = t.id; VS().go("create"); }); },
    // everything running on the board, for the "Running now" list
    activity: function () {
      var out = [];
      RUNS.forEach(function (r) { out.push({ who: "Board", what: (toolOf(r.n.kind) || ["", "", r.n.kind])[2], eng: r.eng || "local", state: r.state, frac: r.frac || 0, t0: r.started || r.at, thumb: thumbOf(r.t.path) }); });
      nodes().forEach(function (n) { if (n.kind === "upscale" && n.busy && n.enhancing) { var s0 = byId(insOf(n)[0]); out.push({ who: "Board", what: "Enhance", eng: nodeEngine(n) || "standard", state: "run", frac: n.frac || 0, thumb: s0 && thumbOf(s0.path) }); } });
      return out;
    } };
})();
