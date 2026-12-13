// Vistiq Studio's new frame (Dec 2026): a top bar (logo · menus · file · Canvas ⇄ Board), the tools down
// the left with the heart and the V button at the bottom, and Projects / Library / Assets / Settings /
// Trash as full pages with "Back to Studio". The canvas's right panel gets Color · Brushes tabs and the
// purple AI button; Layers stay below.
(function () {
  "use strict";
  function V() { return window.VS; }
  function $(id) { return document.getElementById(id); }
  var STUDIO = { create: 1, board: 1 };
  var LOGO = '<b class="vs-lg"><svg viewBox="0 0 24 24"><path d="M4 5l7 14L20 3"/></svg></b>';
  var MARK = '<button type="button" class="vs-mark" id="vs-mark" title="Projects, Library, Assets, Settings"><img src="assets/mark.png" alt="Vistiq"></button>';
  var MENUS = {
    File: [["New canvas", "new", "Ctrl N"], ["Open… (PSD with layers)", "open", "Ctrl O"], ["Import 3D model… (GLB, FBX, OBJ, STL, Blend)", "import3d", ""], null, ["Save as Photoshop (.psd)…", "savepsd", "Ctrl S"], ["Export…", "export", "Ctrl Shift E"], null, ["Send to Photoshop", "ps", ""]],
    Edit: [["Undo", "undo", "Ctrl Z"], ["Redo", "redo", "Ctrl Shift Z"], null, ["Transform", "transform", "Ctrl T"], ["Deselect", "deselect", "Ctrl D"]],
    Image: [["Flip picture horizontally", "flipih", ""], ["Flip picture vertically", "flipiv", ""], ["Flip the view (check proportions)", "fliph", "F1"], null, ["Upscale…", "upscale", ""]],
    Layer: [["New layer", "newlayer", "Ctrl Shift N"], ["Group layers", "group", "Ctrl G"], ["Merge down", "merge", "Ctrl E"]],
    Select: [["Deselect", "deselect", "Ctrl D"], ["Invert selection", "invert", "Ctrl Shift I"]],
    View: [["Fit on screen", "fit", "Ctrl 0"], ["Actual pixels", "actual", "Ctrl 1"], null, ["Hide panels", "panels", "Tab"]]
  };
  var prevPage = "projects", built = false, vmenuOpen = false, menuOpen = null;

  function build() {
    if (built || !document.body.classList.contains("studio")) return; built = true;
    document.body.classList.add("vs-shell");
    var top = document.createElement("div"); top.id = "vs-top";
    top.innerHTML = MARK + '<nav class="vs-menus">' +
      Object.keys(MENUS).map(function (m) { return '<button type="button" data-menu="' + m + '">' + m + "</button>"; }).join("") +
      '</nav><span class="vs-file" id="vs-file"></span><div class="vs-cb" id="vs-cb"><button type="button" data-go="create">▭ Canvas</button><button type="button" data-go="board">▦ Board</button></div><button type="button" class="vs-heart" id="vs-heart" title="Support Vistiq">♥</button>';
    document.body.appendChild(top);
    var dd = document.createElement("div"); dd.id = "vs-dd"; dd.hidden = true; document.body.appendChild(dd);
    var left = document.createElement("div"); left.id = "vs-left";
    left.innerHTML = '<div class="vs-sp"></div><button type="button" class="vs-info" id="vs-info" title="Keyboard shortcuts">i</button><button type="button" class="vs-v" id="vs-v" title="Projects, Library, Assets, Settings">' + LOGO + "</button>";
    document.body.appendChild(left);
    var vm = document.createElement("div"); vm.id = "vs-vmenu"; vm.hidden = true; document.body.appendChild(vm);
    var back = document.createElement("div"); back.id = "vs-back";
    // the Vistiq mark opens the menu (Projects, Board, Library…); then Back (Dec 2026: no title or links on the right)
    back.innerHTML = '<button type="button" class="vs-bv" id="vs-bv" title="Projects, Library, Assets, Settings"><img src="assets/mark.png" alt=""></button><button type="button" class="vs-bk" id="vs-bk">← Back to Studio</button>' +
      '<b class="vs-name">Vistiq Studio</b><b class="vs-bt" id="vs-bt"></b>';
    document.body.appendChild(back);

    top.addEventListener("click", function (e) {
      var g = e.target.closest("[data-go]"); if (g) { V().go(g.getAttribute("data-go")); return; }
      var m = e.target.closest("[data-menu]"); if (m) { openMenu(m); return; }
    });
    back.addEventListener("click", function (e) {
      if (e.target.closest("#vs-bv")) { e.stopPropagation(); vmenu(!vmenuOpen); return; }
      if (e.target.closest("#vs-bk")) { var pg = document.body.getAttribute("data-page"); V().go(pg === "settings" ? (prevPage || "projects") : (V().S.lastStudio || "create")); return; }
      var g = e.target.closest("[data-go]"); if (g) V().go(g.getAttribute("data-go"));
    });
    var KEYS = [["Tools", [["B", "Brush"], ["E", "Eraser"], ["I", "Colour picker"], ["V", "Move / transform"], ["L", "Lasso"], ["M", "Rectangle select"], ["W", "Object select"], ["P", "Pen"], ["C", "Crop"], ["G", "Gradient"], ["T", "Text"], ["U", "Shape"], ["Z", "Zoom"], ["H", "Hand"]]],
      ["View", [["F1", "Flip horizontally"], ["F2", "Flip vertically"], ["Hold R + drag", "Rotate canvas"], ["Esc", "Straighten canvas"], ["Tab", "Hide panels"], ["Shift + key", "Next tool in group"]]], ["Brush", [["[ ]  or  Alt + right-drag ↔", "Size"], ["Alt + right-drag ↕", "Hardness"], ["Right-click", "Brush picker"]]],
      ["Edit", [["Ctrl Z", "Undo"], ["Ctrl Shift Z", "Redo"], ["Ctrl T", "Transform"], ["Ctrl G", "Group layers"], ["Ctrl D", "Deselect"], ["Ctrl O", "Open"], ["Ctrl S", "Save as Photoshop"], ["Enter", "Apply"], ["Esc", "Cancel"]]]];
    var ki = document.createElement("div"); ki.id = "vs-keys"; ki.hidden = true;
    ki.innerHTML = '<div class="vk-h"><b>Keyboard shortcuts</b><button type="button" class="vk-x">✕</button></div><div class="vk-cols">' + KEYS.map(function (g) {
      return '<div><div class="vk-t">' + g[0] + "</div>" + g[1].map(function (r) { return '<div class="vk-r"><span>' + r[1] + "</span><kbd>" + r[0] + "</kbd></div>"; }).join("") + "</div>"; }).join("") + "</div>";
    document.body.appendChild(ki);
    $("vs-info").addEventListener("click", function (e) { e.stopPropagation(); ki.hidden = !ki.hidden; });
    ki.addEventListener("click", function (e) { if (e.target.closest(".vk-x")) ki.hidden = true; e.stopPropagation(); });
    document.addEventListener("click", function () { ki.hidden = true; });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") ki.hidden = true; });
    $("vs-heart").addEventListener("click", function () { var s = $("support"); if (s) s.hidden = false; });
    $("vs-v").addEventListener("click", function (e) { e.stopPropagation(); vmenu(!vmenuOpen); });
    $("vs-mark").addEventListener("click", function (e) { e.stopPropagation(); vmenu(!vmenuOpen); });
    vm.addEventListener("click", function (e) { var g = e.target.closest("[data-go]"); if (g) { vmenu(false); V().go(g.getAttribute("data-go")); } });
    dd.addEventListener("click", function (e) { var a = e.target.closest("[data-a]"); if (!a) return; closeMenu(); act(a.getAttribute("data-a")); });
    document.addEventListener("pointerdown", function (e) {
      if (vmenuOpen && !e.target.closest("#vs-vmenu") && !e.target.closest("#vs-v") && !e.target.closest("#vs-mark") && !e.target.closest("#vs-bv")) vmenu(false);
      if (menuOpen && !e.target.closest("#vs-dd") && !e.target.closest("[data-menu]")) closeMenu();
    }, true);
    panelTabs();
    new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ["data-page"] });
    sync();
  }

  function vmenu(on) {
    vmenuOpen = on; var vm = $("vs-vmenu"); vm.hidden = !on; $("vs-v").classList.toggle("on", on); $("vs-mark").classList.toggle("on", on);
    if (!on) return;
    if ((document.body.getAttribute("data-page") || V().S.page) === "projects") {
      // the landing page: only the account things (Dec 2026; Account and Log in aren't ready yet)
      vm.innerHTML = '<div class="vh"><img src="assets/mark.png" alt="" style="height:18px"><b>Vistiq Studio</b><small>' + (V().S.version || "") + "</small></div>" +
        '<button type="button" class="vs-off" disabled><i>◯</i><span>Account</span><small>soon</small></button>' +
        '<button type="button" data-go="settings"><i>⚙</i><span>Settings</span><small></small></button><i class="vs-sep"></i>' +
        '<button type="button" class="vs-off" disabled><i>⇥</i><span>Log in / Log out</span><small>soon</small></button>';
      return;
    }
    var S = V().S, n = (S.projects && S.projects.list && S.projects.list.length) || 0;
    var it = function (go, icon, t, sub) { return '<button type="button" data-go="' + go + '"><i>' + icon + "</i><span>" + t + "</span><small>" + (sub || "") + "</small></button>"; };
    vm.innerHTML = '<div class="vh"><img src="assets/mark.png" alt="" style="height:18px">' + "<b>Vistiq Studio</b><small>" + (S.version || "") + "</small></div>" +
      it("projects", "▢", "Projects", n ? n + " projects" : "") + it("board", "▦", "Board", "") + it("library", "▦", "Library", "all your pictures") +
      it("assets", "▣", "Assets", "folders and prompts") + it("trash", "🗑", "Trash", "") + '<i class="vs-sep"></i>' + it("settings", "⚙", "Settings", "");
  }
  function openMenu(btn) {
    var name = btn.getAttribute("data-menu"), dd = $("vs-dd");
    if (menuOpen === name) { closeMenu(); return; }
    menuOpen = name;
    dd.innerHTML = MENUS[name].map(function (r) { return r ? '<button type="button" data-a="' + r[1] + '"><span>' + r[0] + "</span>" + (r[2] ? "<kbd>" + r[2] + "</kbd>" : "") + "</button>" : "<i></i>"; }).join("");
    var r = btn.getBoundingClientRect(); dd.style.left = r.left + "px"; dd.style.top = r.bottom + 4 + "px"; dd.hidden = false;
    document.querySelectorAll("#vs-top [data-menu]").forEach(function (b) { b.classList.toggle("on", b === btn); });
  }
  function closeMenu() { menuOpen = null; $("vs-dd").hidden = true; document.querySelectorAll("#vs-top [data-menu]").forEach(function (b) { b.classList.remove("on"); }); }

  function key(k, o) { document.dispatchEvent(new KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true }, o || {}))); }
  function skBtn(k) { var b = document.querySelector('#sk-bar [data-k="' + k + '"]'); if (b) b.click(); return !!b; }
  function act(a) {
    var S = V().S;
    if (S.page !== "create" && ["new", "open", "savepsd", "export", "ps", "upscale", "import3d"].indexOf(a) < 0) V().go("create");
    if (a === "new") skBtn("plus");
    else if (a === "open") window.VSPsd.open();
    else if (a === "import3d") {          // Dec 2026: in Focus view a 3D layer on the picture; elsewhere a new picture on the board
      if (S.page === "create" && S.create && S.create.src && window.VSSketch) window.VSSketch.add3d();
      else { var api = V().api(); if (!api || !api.studio_model_scene) return;
        V().toast("Bringing in the 3D model…");
        api.studio_model_scene().then(function (info) {
          if (!info) return; if (info.error) { V().toast(info.error); return; }
          if (S.page !== "board") V().go("board");
          setTimeout(function () { if (window.VSBoard) window.VSBoard.addImages([info]); }, 200);
        }); }
    }
    else if (a === "savepsd") window.VSPsd.save();
    else if (a === "undo") skBtn("undo") || key("z", { ctrlKey: true });
    else if (a === "redo") skBtn("redo") || key("z", { ctrlKey: true, shiftKey: true });
    else if (a === "transform") skBtn("tr");
    else if (a === "deselect") skBtn("deselect");
    else if (a === "invert") { var t = document.querySelector('#sk-opts [data-o="invert"]'); if (t) t.click(); }
    else if (a === "flipih") window.VSSketch.flipImage("fh");
    else if (a === "flipiv") window.VSSketch.flipImage("fv");
    else if (a === "fliph") window.VSSketch.flipView("fh");
    else if (a === "flipv") window.VSSketch.flipView("fv");
    else if (a === "fit") key("0", { ctrlKey: true });
    else if (a === "actual") key("1", { ctrlKey: true });
    else if (a === "panels") togglePanels();
    else if (a === "newlayer") { var nl = document.querySelector('#sk-panel .ft [data-a="add"]'); if (nl) nl.click(); }
    else if (a === "merge") { var mg = document.querySelector('#sk-panel .ft [data-a="merge"]'); if (mg) mg.click(); }
    else if (a === "group") { var gb = document.querySelector('#sk-panel [data-a="group"]'); if (gb) gb.click(); }
    else if (a === "savecopy" || a === "export") { var up = $("c-up"); if (up) up.click(); }
    else if (a === "ps") { var ps = document.querySelector("#c-ps button, #c-tops"); if (ps) ps.click(); }
    else if (a === "upscale") { var u2 = $("c-up"); if (u2) u2.click(); }
  }
  function togglePanels() { document.body.classList.toggle("vs-nopanels"); }

  // The canvas's right panel: Color · Brushes tabs, the purple AI button; the panel itself is the AI part.
  var tab = "ai";
  function panelTabs() {
    var rail = document.querySelector("#p-create .s-rail"); if (!rail || rail.querySelector(".vs-tabs")) return;
    var t = document.createElement("div"); t.className = "vs-tabs";
    t.innerHTML = '<button type="button" data-t="ai" class="vs-ai"><svg class="vs-aiic" viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="vsaig" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset=".55" stop-color="#7c3aed"/><stop offset="1" stop-color="#f59e5b"/></linearGradient></defs><path d="M10 3c.6 3.6 2.4 5.4 6 6-3.6.6-5.4 2.4-6 6-.6-3.6-2.4-5.4-6-6 3.6-.6 5.4-2.4 6-6z" fill="url(#vsaig)"/><rect x="16.5" y="14.5" width="3.2" height="3.2" rx=".6" fill="#c084fc"/><rect x="19.4" y="18.6" width="2.4" height="2.4" rx=".5" fill="#f59e5b"/></svg>AI</button><button type="button" data-t="layers"><svg class="vs-tic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/></svg>Layers</button>' +
      '<button type="button" data-t="paths"><svg class="vs-tic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19c4-1 5-12 9-12s3 9 7 8"/><rect x="2.5" y="17.5" width="3" height="3" fill="currentColor" stroke="none"/><rect x="18.5" y="13.5" width="3" height="3" fill="currentColor" stroke="none"/></svg>Paths</button>' +
      '<button type="button" data-t="color">Color</button><button type="button" data-t="brushes">Brushes</button>';
    rail.insertBefore(t, rail.firstChild);
    var c = document.createElement("div"); c.className = "vs-tp"; c.id = "vs-color"; rail.insertBefore(c, t.nextSibling);
    var b = document.createElement("div"); b.className = "vs-tp"; b.id = "vs-brushes"; rail.insertBefore(b, c.nextSibling);
    t.addEventListener("click", function (e) { var x = e.target.closest("[data-t]"); if (x) { tab = x.getAttribute("data-t"); paintTab(); } });
    c.addEventListener("input", colorInput); c.addEventListener("pointerdown", colorDown);
    b.addEventListener("click", function (e) { var r = e.target.closest("[data-brush]"); if (r) setBrush(r.getAttribute("data-brush")); var g = e.target.closest("[data-bset]"); if (g) brushSettings(g); });
    paintTab();
  }
  function paintTab() {
    var rail = document.querySelector("#p-create .s-rail"); if (!rail) return;
    rail.setAttribute("data-tab", tab);
    rail.querySelectorAll(".vs-tabs [data-t]").forEach(function (x) { x.classList.toggle("on", x.getAttribute("data-t") === tab); });
    if (tab === "color") paintColor(); else if (tab === "brushes") paintBrushes();
    // Dec 2026: Layers and Paths are tabs of their own (the AI tab gets the whole panel)
    var lay = $("c-layers"), pth = $("vs-paths"); if (lay) lay.hidden = tab === "paths"; if (pth) pth.hidden = tab !== "paths";
  }
  // Color: saturation/value square, hue strip, hex.
  var HSV = [230, 0.55, 0.27];
  function hsv2rgb(h, s, v) { var f = function (n) { var k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)].map(function (x) { return Math.round(x * 255); }); }
  function hex(rgb) { return "#" + rgb.map(function (x) { return ("0" + x.toString(16)).slice(-2); }).join("").toUpperCase(); }
  function rgb2hsv(r, g, b) { r /= 255; g /= 255; b /= 255; var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx]; }
  var recent = [];
  function curColor() { var sk = window.VSSketch; return (sk && sk.color && sk.color()) || hex(hsv2rgb(HSV[0], HSV[1], HSV[2])); }
  function paintColor() {
    var c = $("vs-color"); if (!c) return;
    var hx = curColor(), m = /^#?([0-9a-f]{6})$/i.exec(hx);
    if (m) { var n = parseInt(m[1], 16); HSV = rgb2hsv(n >> 16, (n >> 8) & 255, n & 255).map(function (x, i) { return i ? x : (HSV[1] < 0.01 || HSV[2] < 0.01 ? HSV[0] : x); }); }
    var rgb = hsv2rgb(HSV[0], HSV[1], HSV[2]);
    c.innerHTML = '<div class="vs-sv" style="background-color:hsl(' + HSV[0] + ',100%,50%)"><i style="left:' + HSV[1] * 100 + "%;top:" + (1 - HSV[2]) * 100 + '%"></i></div>' +
      '<div class="vs-hue"><i style="left:' + HSV[0] / 3.6 + '%"></i></div>' +
      '<div class="vs-hex"><span class="sw" style="background:' + hex(rgb) + '"></span><input id="vs-hexin" value="' + hex(rgb) + '" maxlength="7" spellcheck="false"><span>R ' + rgb[0] + "</span><span>G " + rgb[1] + "</span><span>B " + rgb[2] + "</span></div>" +
      '<div class="vs-rec">' + recent.concat(["#000000", "#1F2A44", "#5B6B8A", "#C9CBD4", "#FFFFFF", "#E0823D", "#D9B36A", "#8A5A3C", "#6D5DF5", "#2F9E6E"]).slice(0, 10).map(function (x) { return '<button type="button" data-hex="' + x + '" style="background:' + x + '"></button>'; }).join("") + "</div>";
  }
  function setColor(hx) {
    var sk = window.VSSketch; if (sk && sk.setColor) sk.setColor(hx);
    recent = [hx].concat(recent.filter(function (x) { return x !== hx; })).slice(0, 4);
  }
  function colorInput(e) { if (e.target.id === "vs-hexin" && /^#?[0-9a-f]{6}$/i.test(e.target.value)) { setColor((e.target.value[0] === "#" ? "" : "#") + e.target.value.toUpperCase()); paintColor(); var i = $("vs-hexin"); if (i) { i.focus(); i.setSelectionRange(7, 7); } } }
  function colorDown(e) {
    var sw = e.target.closest("[data-hex]"); if (sw) { setColor(sw.getAttribute("data-hex")); paintColor(); return; }
    var sv = e.target.closest(".vs-sv"), hu = e.target.closest(".vs-hue"); if (!sv && !hu) return;
    var el = sv || hu, move = function (ev) {
      var r = el.getBoundingClientRect(), u = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), v = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      if (sv) { HSV[1] = u; HSV[2] = 1 - v; } else HSV[0] = u * 360;
      var hx = hex(hsv2rgb(HSV[0], HSV[1], HSV[2])), sk = window.VSSketch; if (sk && sk.setColor) sk.setColor(hx);
      var dot = el.querySelector("i"); if (sv) { dot.style.left = u * 100 + "%"; dot.style.top = v * 100 + "%"; } else { dot.style.left = u * 100 + "%"; el.previousElementSibling.style.backgroundColor = "hsl(" + HSV[0] + ",100%,50%)"; }
      var hi = $("vs-hexin"); if (hi) hi.value = hx; var s2 = document.querySelector("#vs-color .sw"); if (s2) s2.style.background = hx;
    };
    move(e); el.setPointerCapture(e.pointerId);
    var up = function () { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); setColor(hex(hsv2rgb(HSV[0], HSV[1], HSV[2]))); paintColor(); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up);
  }
  // Brushes: one per row, its name and its stroke; the gear holds Import brushes.
  var BR = [["sketch", "Pencil (sketching)", 1.3, 0, ""], ["hard", "Hard round", 3, 0, ""], ["soft", "Soft round", 7, 3, ""]];
  function paintBrushes() {
    var b = $("vs-brushes"); if (!b) return;
    var sk = window.VSSketch, cur = sk && sk.brush ? sk.brush() : "sketch", mine = (sk && sk.importedBrushes && sk.importedBrushes()) || [];
    b.innerHTML = '<div class="vs-bh"><span>All brushes</span><button type="button" class="vs-gear" data-bset="1" title="Brush settings">⚙</button></div>' +
      BR.map(function (r) {
        return '<button type="button" class="vs-br' + (r[0] === cur ? " on" : "") + '" data-brush="' + r[0] + '"><span>' + r[1] + '</span><svg viewBox="0 0 160 22"><path d="M6 14 C 40 2, 90 22, 154 7" style="stroke-width:' + r[2] + ";filter:blur(" + r[3] + 'px)"/></svg></button>';
      }).join("") + (mine.length ? '<div class="vs-bh"><span>Imported</span></div>' : "") +
      mine.map(function (t) { return '<button type="button" class="vs-br' + (t.id === cur ? " on" : "") + '" data-brush="' + t.id + '"><span>' + V().esc(t.name) + '</span><img src="' + t.preview + '" alt=""></button>'; }).join("");
  }
  function setBrush(k) { var sk = window.VSSketch; if (sk && sk.setBrush) sk.setBrush(k); paintBrushes(); }
  function brushSettings(btn) {
    var sk = window.VSSketch, cur = sk && sk.brush && sk.brush(), t = cur && sk.tipInfo && sk.tipInfo(cur);
    V().pop(btn, '<button type="button" class="it" data-p="import"><span>Import brushes (.abr)…</span></button><button type="button" class="it" data-p="sel"><span>New brush from selection</span></button>' +
      '<button type="button" class="it" data-p="edit"' + (t ? "" : " disabled") + '><span>Edit this brush…</span></button><button type="button" class="it red" data-p="del"' + (t ? "" : " disabled") + "><span>Delete this brush</span></button>", function (v) {
      if (v === "import") importAbr();
      else if (v === "sel") { var nb = sk.tipFromSelection && sk.tipFromSelection(); if (nb) { sk.setBrush(nb.id); paintBrushes(); V().toast("New brush made from the selection"); } }
      else if (v === "edit") setTimeout(function () { editBrush(btn, t); }, 30);
      else if (v === "del") { sk.delTip(cur); paintBrushes(); }
    });
  }
  function editBrush(anchor, t) {
    var el = V().pop(anchor, '<div class="sk-adjp"><label>Name<input class="vs-in" data-e="name" value="' + V().esc(t.name) + '"></label><label>Spacing <em>' + Math.round(t.spacing * 100) + '%</em><input type="range" min="1" max="200" value="' + Math.round(t.spacing * 100) + '" data-e="spacing"></label></div>', function () {});
    setTimeout(function () { document.querySelectorAll("[data-e]").forEach(function (i) { i.addEventListener("input", function () {
      if (i.getAttribute("data-e") === "name") t.name = i.value || t.name; else { t.spacing = +i.value / 100; i.previousElementSibling.textContent = i.value + "%"; }
      window.VSSketch.saveTips(); paintBrushes(); }); }); }, 0); void el;
  }
  function fromB64(b) { var s = atob(b), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  // Photoshop brushes: PhotoCraft's engine reads the .abr; each tip becomes a brush here.
  function importAbr() {
    var api = V().api(); if (!api || !api.studio_abr_pick) return;
    api.studio_abr_pick().then(function (path) {
      if (!path) return;
      var name = path.split(/[\\/]/).pop();
      V().toast("Importing " + name + "…");
      Promise.all([window.VSPsd.engine(), api.studio_read_b64(path)]).then(function (r) {
        var E = r[0], a = new E.Abr(), info = JSON.parse(a.open(name.replace(/\.abr$/i, ""), fromB64(r[1]))), n = 0;
        info.presets.forEach(function (p) {
          var c = document.createElement("canvas"), g;
          if (p.tipW) { var gray = a.tip(p.i); c.width = p.tipW; c.height = p.tipH; g = c.getContext("2d"); var im = g.createImageData(p.tipW, p.tipH);
            for (var i = 0; i < gray.length; i++) im.data[i * 4 + 3] = gray[i]; g.putImageData(im, 0, 0); }
          else { c.width = c.height = 64; g = c.getContext("2d"); var gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(Math.min(0.99, p.hardness || 0), "rgba(0,0,0,1)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }
          window.VSSketch.addTip(p.name || "Brush " + (n + 1), c, p.spacing || 0.25, p.size || 30); n++;
        });
        a.free(); paintBrushes(); tab = "brushes"; paintTab();
        V().toast(n + " brush" + (n === 1 ? "" : "es") + " imported from " + name);
      }).catch(function (e) { V().toast("Couldn't import " + name + ": " + (e && e.message || e)); });
    });
  }


  // AI tab: split button (▾ drops DOWN), modes switch the panel in place, icon row under the words.
  // Dec 2026 (12th): the same tools as the board's windows (Animate stays on the board)
  var MODES = [["refine", "Refine"], ["relight", "Relight"], ["vary", "Variations"], ["3d", "New View"], ["make3d", "Make 3D"], ["upscale", "Upscale"]];
  // Dec 2026 (13th): Make 3D in Focus view: the board's panel, its own state
  var m3st = (function () { try { return JSON.parse(localStorage.getItem("vs.m3") || "null") || {}; } catch (x) { return {}; } })();
  function m3keep() { try { var c = Object.assign({}, m3st, { menu: null, engOpen: false }); localStorage.setItem("vs.m3", JSON.stringify(c)); } catch (x) {} }
  function m3cur() { var VV = V(), p = VV.S.create, c = VV.current ? VV.current(p) : null, s0 = c && c.path ? c : p.src; return s0 && s0.path ? { path: s0.path, preview: s0.preview || "", name: s0.name } : null; }
  window.VSFocusM3Line = function () { var v = window.VSMake3D.views(m3st, m3cur()); return window.VSMake3D.line(m3st, Object.keys(v).length); };
  // Dec 2026 (12th): Variations in Focus view: the board's own panel (Form mixer · Colour roles), same state shape
  var vst = (function () { try { return JSON.parse(localStorage.getItem("vs.vary") || "null") || { vars: 2 }; } catch (x) { return { vars: 2 }; } })();
  function vkeep() { try { localStorage.setItem("vs.vary", JSON.stringify(vst)); } catch (x) {} }
  var LIGHTS = ["Make it juicy", "Golden hour", "Soft overcast", "Night", "Studio key light", "Blue hour", "Harsh noon sun"];
  var mode = "", light = "golden", upx = "2x", v3 = "front-left", h3 = "eye", l3 = "normal";
  var VIEWS3 = [["front-left", "Front ¾ L"], ["front", "Front"], ["front-right", "Front ¾ R"], ["left", "Side L"], ["right", "Side R"], ["rear-left", "Rear ¾ L"], ["rear", "Rear"], ["rear-right", "Rear ¾ R"]];
  function aiSetup() {
    var pc = $("p-create"); if (!pc || pc.querySelector("#vs-caret")) return;
    var body = pc.querySelector(".s-rail-body"), row = pc.querySelector(".s-gorow"), refs = $("c-refs-w"), eng = $("c-eng");
    if (!body || !row || !refs) return;
    var cancel = $("c-cancel"), meta = $("c-meta");
    var md = document.createElement("div"); md.id = "vs-mode"; md.hidden = true;
    // Dec 2026, as the board's tool windows: references · presets · words · variations · model · engine;
    // the button (with its ▾), the cost line and Export / Photoshop / 3D stay at the bottom.
    var grow = body.querySelector(".s-grow"), opts = body.querySelector(".s-opts, #c-opts") || null, model = $("c-model"), foot = pc.querySelector(".s-rail-foot"), acts = pc.querySelector(".s-acts3");
    body.insertBefore(refs, body.firstChild);
    body.insertBefore(md, refs.nextSibling);
    if (grow) body.insertBefore(grow, md.nextSibling);
    if (model) body.appendChild(model);
    // Dec 2026 (12th): pinned at the bottom for every tool, top to bottom: Variations · Size, Engine,
    // Export / Photoshop / 3D, the button, its cost line. The tool's own settings scroll above.
    var so = body.querySelector(".s-opts");
    if (foot) { if (so) foot.appendChild(so); if (eng) foot.appendChild(eng); if (acts) foot.appendChild(acts); foot.appendChild(row); if (cancel) foot.appendChild(cancel); if (meta) foot.appendChild(meta); }
    else if (eng) body.appendChild(eng);
    var c = document.createElement("button"); c.type = "button"; c.id = "vs-caret"; c.title = "More: Relight, Variations, New View, Make 3D, Upscale"; c.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
    // Dec 2026: one split button for everything; in Relight / 3D view / Upscale its left part runs that tool
    var mr = document.createElement("button"); mr.type = "button"; mr.id = "vs-mrun"; mr.className = "s-go"; mr.hidden = true;
    mr.addEventListener("click", function () { runMode(); });
    row.insertBefore(mr, row.firstChild);
    row.appendChild(c); row.classList.add("vs-split");
    var dd = document.createElement("div"); dd.id = "vs-modes"; dd.hidden = true; document.body.appendChild(dd);
    c.addEventListener("click", function (e) { e.stopPropagation(); if (!dd.hidden) { dd.hidden = true; return; }
      dd.innerHTML = MODES.map(function (m) { return '<button type="button" data-m="' + m[0] + '">' + m[1] + "</button>"; }).join("");
      var r = row.getBoundingClientRect(); dd.style.left = r.left + "px"; dd.style.width = r.width + "px"; dd.hidden = false;
      // Dec 2026: the button sits at the bottom of the panel now: open upward when there's no room below
      var hh = dd.offsetHeight; dd.style.top = (r.bottom + 4 + hh > window.innerHeight - 8 ? r.top - 4 - hh : r.bottom + 4) + "px"; });
    dd.addEventListener("click", function (e) { var b = e.target.closest("[data-m]"); if (!b) return; dd.hidden = true; pick(b.getAttribute("data-m")); });
    document.addEventListener("pointerdown", function (e) { if (!dd.hidden && !e.target.closest("#vs-modes") && !e.target.closest("#vs-caret")) dd.hidden = true; }, true);
    md.addEventListener("click", function (e) {
      if (e.target.closest(".vs-mback")) { setMode(""); return; }
      var l = e.target.closest("[data-light]"); if (l) { light = l.getAttribute("data-light"); paintMode(); return; }
      var u = e.target.closest("[data-ux]"); if (u) { upx = u.getAttribute("data-ux"); paintMode(); return; }
      var a3 = e.target.closest("[data-v3]"); if (a3) { v3 = a3.getAttribute("data-v3"); paintMode(); return; }
      var b3 = e.target.closest("[data-h3]"); if (b3) { h3 = b3.getAttribute("data-h3"); paintMode(); return; }
      var c3 = e.target.closest("[data-l3]"); if (c3) { l3 = c3.getAttribute("data-l3"); paintMode(); return; }
      if (e.target.closest(".vs-mgo")) runMode();
    });
    // Improve · Prompts · Save become icons on the right under the words.
    var imp = $("c-imp"); if (imp) { imp.classList.add("vs-icons");
      imp.querySelectorAll(".s-impb").forEach(function (b) { var t = b.textContent.trim(), ic = t.split(" ")[0], nm = t.slice(ic.length).trim(); if (nm) { b.title = b.title || nm; b.setAttribute("aria-label", nm); b.textContent = ic; } }); }
  }
  function txt(v) { var t = $("c-text"); if (!t) return; t.value = v; t.dispatchEvent(new Event("input", { bubbles: true })); }
  function pick(m) {
    setMode(m === "words" || m === "instant" || m === "refine" ? "" : m);
  }
  function setMode(m) {
    mode = m; var rail = document.querySelector("#p-create .s-rail"); if (rail) rail.setAttribute("data-mode", m);
    // the heading says which tool, like the board windows' titles (Dec 2026, 12th)
    var h3 = rail && rail.querySelector(".s-rh h3"); if (h3) h3.textContent = { refine: "Refine", mix: "Mix", relight: "Relight", vary: "Variations", "3d": "New View", make3d: "Make 3D", upscale: "Upscale", remove: "Remove" }[m] || "Refine";
    var md = $("vs-mode"); md.hidden = !m; paintMode();
    var mr = $("vs-mrun"); if (mr) mr.hidden = !m;
    var ct = $("c-text"); if (ct) { if (ct.dataset.ph0 == null) ct.dataset.ph0 = ct.placeholder || "";
      ct.placeholder = m === "refine" || !m ? "What to change, e.g. tan leather seats, matte black wheels" : m === "mix" ? "What to take from each, e.g. the shape of @1 with the colours of @2" : ct.dataset.ph0; }
    if (m) { var sc = md.closest(".s-rail-body"); if (sc) sc.scrollTop = 0; }
    if (V() && V().render) setTimeout(function () { V().render(); }, 0);      // the cost line follows the tool (Make 3D has its own)
  }
  function paintMode() {
    var md = $("vs-mode"); if (!md || !mode) return;
    var chips = function (list, cur, attr) { return '<div class="vs-chips">' + list.map(function (x) { return '<button type="button" data-' + attr + '="' + x[0] + '"' + (x[0] === cur ? ' class="on"' : "") + ">" + x[1] + "</button>"; }).join("") + "</div>"; };
    // Dec 2026: a clear header with a Back button (the old small ‹ was easy to miss)
    // Dec 2026: no header: the split button below says which tool it is, and its ▾ switches (Render goes back)
    var head = "", h = "";
    if (mode === "relight") h = '<div class="s-label">Light</div><div class="vs-chips vs-bchips">' + (window.VSLights || []).map(function (x) { return '<button type="button" data-light="' + x[0] + '"' + (x[0] === light ? ' class="on"' : "") + ">" + x[1] + "</button>"; }).join("") + '</div><div class="s-label">Anything more <em class="s-opt">optional</em></div><input id="vs-more" class="vs-in" placeholder="e.g. lamp on the left is on">';
    else if (mode === "upscale") {
      // Dec 2026 (12th): what it becomes, and a zoomed-in check: click the canvas for a spot, now and after
      var src = V().S.create.src, mul = { "2x": 2, "4x": 4 }[upx], out = src && src.w ? (mul ? Math.round(src.w * mul) + " × " + Math.round(src.h * mul) : "up to the largest size") : "";
      h = '<div class="vs-up"><div class="vs-uprow"><span class="s-label">Size</span><span class="vs-seg">' + ["2x", "4x", "Max"].map(function (x) { return '<button type="button" data-ux="' + x + '"' + (x === upx ? ' class="on"' : "") + ">" + x.replace("x", "×") + "</button>"; }).join("") + "</span></div>" +
        (out ? '<div class="vs-upout">' + (src.w + " × " + src.h) + " → <b>" + out + "</b></div>" : "") +
        '<p class="up-note">When it\'s done, hover the new picture to look closer · hold the mouse down for the original</p></div>';
    }    else if (mode === "3d") h = nav3();
    else if (mode === "make3d" && window.VSMake3D) {
      var cr3 = V().current ? V().current(V().S.create) : null;
      h = '<div class="vs-m3">' + window.VSMake3D.html(m3st, { front: m3cur(), cur: true }) +
        (cr3 && cr3.model ? '<div class="m3-exp"><span>Export this model</span>' + ["glb", "fbx", "obj", "iges"].map(function (f) { return '<button type="button" data-m3exp="' + f + '">' + (f === "iges" ? "IGES (mesh)" : f.toUpperCase()) + "</button>"; }).join("") + "</div>" : "") + "</div>";
    }
    else if (mode === "vary" && window.VSVary) {
      var r0 = (V().S.create.refs || [])[0];
      h = '<div class="vs-vary">' + window.VSVary.html(vst, { noCount: true, pic2: null, hint: "" }) + "</div>";
    }
    else if (mode === "refine") h = '<p class="s-hint">Type what to change. Add more pictures as references to take a material, colour or shape from them: name them @2, @3… e.g. tan leather like @2.</p>';
    else if (mode === "mix") h = '<p class="s-hint">Add 1–3 more pictures as references, then say what to take from each, e.g. the shape of @1 with the colours of @2.</p>';
    else if (mode === "remove") h = '<p class="s-hint">Select the object with the lasso (L), then Remove. The area is filled to match its surroundings.</p>';
    md.innerHTML = head + h;
    var mr = $("vs-mrun"); if (mr) mr.textContent = { refine: "Refine", mix: "Mix", relight: "Relight", vary: "Generate", "3d": "New View (beta)", make3d: "Make 3D model", upscale: "Upscale" }[mode] || "";
  }
  // Dec 2026: one navigator: a top-view car, the 8 outside views round it, 3 inside spots with their cones,
  // height on the left, lens at the bottom.
  var SANG = { front: 270, "front-right": 315, right: 0, "rear-right": 45, rear: 90, "rear-left": 135, left: 180, "front-left": 225 };
  var SLAB = { front: "Front", "front-right": "F ¾ R", right: "Side R", "rear-right": "R ¾ R", rear: "Rear", "rear-left": "R ¾ L", left: "Side L", "front-left": "F ¾ L" };
  var INSIDE = { driver: { x: -22, y: -6, tx: 30, ty: -84, u: -0.5, v: 0, look: 45, n: "Driver" },
                 passenger: { x: 22, y: -6, tx: -22, ty: -70, u: 0.5, v: 0, look: 315, n: "Passenger" },
                 rear: { x: 0, y: 40, tx: 0, ty: -84, u: 0, v: 0.8, look: 0, n: "Rear" } };
  var iv = "", hp = 0, lv = 1;
  function cone(x, y, tx, ty, sp, ln, op) {
    var a = Math.atan2(ty - y, tx - x), d = Math.hypot(tx - x, ty - y) * ln;
    return '<path d="M' + x + " " + y + " L" + (x + d * Math.cos(a - sp)).toFixed(1) + " " + (y + d * Math.sin(a - sp)).toFixed(1) + " L" + (x + d * Math.cos(a + sp)).toFixed(1) + " " + (y + d * Math.sin(a + sp)).toFixed(1) + ' Z" fill="#6d5df5" opacity="' + op + '"/>';
  }
  function nav3() { return navHTML({ v3: v3, iv: iv, hp: hp, lv: lv }); }
  function navHTML(st) {
    var v3 = st.v3 || "front-left", iv = st.iv || "", hp = st.hp || 0, lv = st.lv != null ? st.lv : 1;
    var R = 116, c = 150, o = '<svg viewBox="0 0 300 300" class="vs-nsvg"><circle cx="150" cy="150" r="' + R + '" fill="none" stroke="#d6d3f5" stroke-width="2" stroke-dasharray="4 4" data-ring="1"/>';
    var w = 96, h = 196, x0 = c - w / 2, y0 = c - h / 2;
    o += '<rect x="' + x0 + '" y="' + y0 + '" width="' + w + '" height="' + h + '" rx="38" fill="#fff" stroke="#2b2d3a" stroke-width="1.8"/>' +
      '<path d="M' + (x0 + 8) + " " + (y0 + 58) + " Q150 " + (y0 + 42) + " " + (x0 + w - 8) + " " + (y0 + 58) + '" fill="none" stroke="#2b2d3a" stroke-width="1.3"/>' +
      '<path d="M' + (x0 + 8) + " " + (y0 + h - 40) + " Q150 " + (y0 + h - 28) + " " + (x0 + w - 8) + " " + (y0 + h - 40) + '" fill="none" stroke="#2b2d3a" stroke-width="1.3"/>';
    [x0 - 5, x0 + w].forEach(function (dx) { [y0 + 38, y0 + h - 66].forEach(function (dy) { o += '<rect x="' + dx + '" y="' + dy + '" width="5" height="28" rx="2" fill="#2b2d3a"/>'; }); });
    o += '<path d="M' + (x0 + 10) + " " + (y0 + 66) + " L" + (x0 + w - 10) + " " + (y0 + 66) + '" stroke="#c9c6e4" stroke-width="5" stroke-linecap="round"/>' +
      '<rect x="113" y="128" width="30" height="34" rx="7" fill="#eceef3" stroke="#a9a6c9"/><rect x="157" y="128" width="30" height="34" rx="7" fill="#eceef3" stroke="#a9a6c9"/>' +
      '<rect x="112" y="180" width="76" height="30" rx="7" fill="#eceef3" stroke="#a9a6c9"/><circle cx="128" cy="' + (y0 + 80) + '" r="11" fill="none" stroke="#a9a6c9" stroke-width="1.5"/>';
    Object.keys(INSIDE).forEach(function (k) { var p = INSIDE[k]; o += cone(c + p.x, c + p.y, c + p.tx, c + p.ty, 0.36, 1, iv === k ? 0.26 : 0.08); });
    Object.keys(SANG).forEach(function (k) { var a = SANG[k] * Math.PI / 180, x = c + R * Math.cos(a), y = c + R * Math.sin(a); o += cone(x, y, c, c, 0.22, iv || v3 !== k ? 0.42 : 0.55, iv || v3 !== k ? 0.08 : 0.24); });
    Object.keys(INSIDE).forEach(function (k) { var p = INSIDE[k], on = iv === k, lx = k === "driver" ? -26 : k === "passenger" ? 32 : 0, ly = k === "rear" ? 24 : 4;
      o += '<g data-iv="' + k + '" style="cursor:pointer"><circle cx="' + (c + p.x) + '" cy="' + (c + p.y) + '" r="12" fill="transparent" stroke="none"/><circle cx="' + (c + p.x) + '" cy="' + (c + p.y) + '" r="' + (on ? 8 : 6) + '" fill="' + (on ? "#6d5df5" : "#fff") + '" stroke="#6d5df5" stroke-width="2"/>' +
        '<text x="' + (c + p.x + lx) + '" y="' + (c + p.y + ly) + '" font-size="9" text-anchor="middle" fill="' + (on ? "#5b4fe0" : "#555") + '" font-weight="' + (on ? 700 : 500) + '" paint-order="stroke" stroke="#fff" stroke-width="3">' + p.n + "</text></g>"; });
    Object.keys(SANG).forEach(function (k) { var a = SANG[k] * Math.PI / 180, x = c + R * Math.cos(a), y = c + R * Math.sin(a), t = SLAB[k], wd = t.length * 5 + 12, on = !iv && v3 === k;
      o += '<g data-sv="' + k + '" style="cursor:pointer"><rect x="' + (x - wd / 2) + '" y="' + (y - 9) + '" width="' + wd + '" height="18" rx="9" fill="' + (on ? "#6d5df5" : "#fff") + '" stroke="' + (on ? "#6d5df5" : "#d8d6e8") + '"/><text x="' + x + '" y="' + (y + 3.3) + '" font-size="9" text-anchor="middle" fill="' + (on ? "#fff" : "#333") + '" font-weight="' + (on ? 700 : 400) + '" stroke="none">' + t + "</text></g>"; });
    o += "</svg>";
    return '<div class="vs-nav3"><div class="vs-nrow"><div class="vs-nh"><span>High</span><input type="range" min="-20" max="55" step="1" value="' + hp + '" data-hp orient="vertical"><span>Low</span></div>' + o + "</div>" +
      '<div class="vs-nl"><span>Wide</span><input type="range" min="0" max="2" step="1" value="' + lv + '" data-lv><span>Tele</span></div></div>';
  }
  function navAngle(svg, ev) {
    var r = svg.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * 300 - 150, y = (ev.clientY - r.top) / r.height * 300 - 150;
    if (!r.width || Math.hypot(x, y) < 70) return null;
    var a = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360, best = null, bd = 999;
    Object.keys(SANG).forEach(function (k) { var d = Math.abs(((a - SANG[k]) + 540) % 360 - 180); if (d < bd) { bd = d; best = k; } });
    return best;
  }
  function navPick(svg, ev) { var b = navAngle(svg, ev); if (b && (b !== v3 || iv)) { v3 = b; iv = ""; paintMode(); } }
  window.VSNav = { html: navHTML, angle: navAngle, inside: INSIDE };
  // Upscale in Focus view: the same magnifier on the canvas (hover = upscaled, hold the mouse down = the old one)
  var fpeek = null;
  document.addEventListener("pointerover", function (e) {
    if (!e.target.closest || !window.VSLens) return;
    var fit = e.target.closest("#c-view .s-pane, #c-view .s-fit"); if (!fit || fit.__lens) return;
    // only on a finished upscale: a result upscaled here, or an upscaled picture opened from the board
    window.VSLens.attach(fit, function () {
      var VV = V(), p = VV.S.create, c = VV.current ? VV.current(p) : null;
      if (c && c.path && c.upFrom) return { path: c.path, before: c.upFrom, w: c.w, h: c.h };
      if (!c && VV.S.boardFrom && window.VSLens.pair) { var pr = window.VSLens.pair(VV.S.boardFrom); if (pr && p.src && p.src.path === pr.path) return pr; }
      return {};
    });
  });
  // Make 3D in Focus view: Export saves the model (GLB · FBX · OBJ · IGES), not the picture
  document.addEventListener("click", function (e) {
    if (mode !== "make3d") return;
    var x = e.target.closest && e.target.closest("[data-m3fmt]");
    if (x) { var c0 = V().current(V().S.create), pop0 = $("vs-m3exp"); if (pop0) pop0.remove();
      V().api().studio_make3d_export(c0.model, x.getAttribute("data-m3fmt")).then(function (r) { if (r && r.error) V().toast(r.error); else if (r) V().toast("Saved " + r.path.split(/[\\/]/).pop()); }); return; }
    var b = e.target.closest && e.target.closest('#p-create .s-rail-foot [data-ra="export"]'); if (!b) { var pp = $("vs-m3exp"); if (pp && !e.target.closest("#vs-m3exp")) pp.remove(); return; }
    e.preventDefault(); e.stopPropagation();
    var c = V().current ? V().current(V().S.create) : null;
    if (c && !c.model && !b.__m3try) { b.__m3try = 1; V().api().studio_model_of(c.path).then(function (m) { if (m) c.model = m; b.click(); b.__m3try = 0; }); return; }
    b.__m3try = 0;
    if (!c || !c.model) { V().toast("Make a 3D model first: then Export saves it as GLB, FBX, OBJ or IGES"); return; }
    var old = $("vs-m3exp"); if (old) { old.remove(); return; }
    var pop = document.createElement("div"); pop.id = "vs-m3exp";
    pop.innerHTML = '<div class="m3x-h">Export the 3D model</div>' + [["glb", "GLB", "for the web, Blender, KeyShot"], ["fbx", "FBX", "for Blender, Maya, 3ds Max"], ["obj", "OBJ", "simple mesh, opens almost anywhere"], ["iges", "IGES (mesh)", "for CAD, as a faceted mesh"]]
      .map(function (f) { return '<button type="button" data-m3fmt="' + f[0] + '"><b>' + f[1] + "</b><small>" + f[2] + "</small></button>"; }).join("") + '<div class="b-mnote">Kept in Vistiq for a week: export to keep it</div>';
    var r = b.getBoundingClientRect(); pop.style.left = r.left + "px"; pop.style.bottom = (window.innerHeight - r.top + 6) + "px";
    document.body.appendChild(pop);
  }, true);
  // Make 3D in Focus view: the same clicks as on the board
  document.addEventListener("click", function (e) {
    var b = e.target.closest && (e.target.closest("#vs-mode .vs-m3 [data-m3x]") || e.target.closest("#vs-mode .vs-m3 button")); if (!b) return;
    if (b.hasAttribute("data-m3exp")) { var c3 = V().current(V().S.create); if (c3 && c3.model) V().api().studio_make3d_export(c3.model, b.getAttribute("data-m3exp")).then(function (r) { if (r && r.error) V().toast(r.error); else if (r) V().toast("Saved " + r.path.split(/[\\/]/).pop()); }); return; }
    if (window.VSMake3D.click(b, m3st, { redraw: function () { m3keep(); paintMode(); V().render(); }, cur: m3cur, pick: function () {} })) { m3keep(); paintMode(); V().render(); }
  });
  // Variations in Focus view: the same clicks, drags and pickers as on the board
  function vredraw() { vkeep(); paintMode(); }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("#vs-mode .vs-vary button"); if (!b) return;
    var VV = window.VSVary;
    if (VV.click(b, vst)) { vredraw(); if (b.hasAttribute("data-vfo") || b.hasAttribute("data-vcpo")) VV.load(vredraw); return; }
    if (b.hasAttribute("data-vm")) vst.vm = b.getAttribute("data-vm");
    else if (b.hasAttribute("data-nv")) vst.vars = +b.getAttribute("data-nv");
    else if (b.hasAttribute("data-vcfin")) vst.cfin = b.getAttribute("data-vcfin");
    else if (b.hasAttribute("data-vcglow")) vst.cglow = !vst.cglow;
    else if (b.hasAttribute("data-vcsplit")) { var sp = VV.splits.filter(function (x) { return x[0] === b.getAttribute("data-vcsplit"); })[0]; if (sp) vst.csplit = sp[2].slice(); }
    else if (b.hasAttribute("data-vcfrom")) { var r0 = (V().S.create.refs || [])[0]; if (!r0 || !r0.preview) return;
      VV.colours(r0.preview, function (cs) { if (!cs) { V().toast("Couldn't read its colours"); return; } vst.ccol = cs; vredraw(); V().toast("Colours taken from the reference (biggest area = primary)"); }); return; }
    else return;
    vredraw();
  });
  document.addEventListener("pointerdown", function (e) {
    var tr = e.target.closest && e.target.closest("#vs-mode [data-vtr]"), dv = e.target.closest && e.target.closest("#vs-mode [data-vcdiv]");
    if (!tr && !dv) return;
    e.preventDefault(); e.stopPropagation();
    if (tr) {
      var i = +tr.getAttribute("data-vtr"), r0 = tr.getBoundingClientRect();
      var set = function (ev) { var t2 = document.querySelector('#vs-mode [data-vtr="' + i + '"]'), r = t2 && t2.getBoundingClientRect().height ? t2.getBoundingClientRect() : r0, f = Math.max(0, Math.min(1, (ev.clientY - r.top) / Math.max(1, r.height)));
        var k = 2 - Math.round(f * 4); vst.fx = (vst.fx || [0, 0, 0]).slice(); vst.fx[i] = k; var kb = t2 && t2.querySelector(".vf-k"); if (kb) kb.style.top = (2 - k) * 25 + "%"; };
      set(e);
      var mv = function (ev) { set(ev); }, up = function () { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); vredraw(); };
      document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
    } else {
      var bar = dv.parentNode, j = +dv.getAttribute("data-vcdiv");
      var mv2 = function (ev) { var r = bar.getBoundingClientRect(), pc = Math.round(Math.max(0, Math.min(100, (ev.clientX - r.left) / r.width * 100)) / 5) * 5, sp = window.VSVary.split(vst).slice();
        if (j === 0) { var a = Math.max(5, Math.min(100 - sp[2] - 5, pc)); sp[1] = sp[0] + sp[1] - a; sp[0] = a; }
        else { var b2 = Math.max(sp[0] + 5, Math.min(95, pc)); sp[2] = 100 - b2; sp[1] = b2 - sp[0]; }
        vst.csplit = sp; var ds = bar.querySelectorAll("div"); for (var q = 0; q < 3; q++) { ds[q].style.width = sp[q] + "%"; ds[q].textContent = sp[q]; }
        bar.querySelector('[data-vcdiv="0"]').style.left = sp[0] + "%"; bar.querySelector('[data-vcdiv="1"]').style.left = (sp[0] + sp[1]) + "%"; };
      var up2 = function () { document.removeEventListener("pointermove", mv2); document.removeEventListener("pointerup", up2); vredraw(); };
      document.addEventListener("pointermove", mv2); document.addEventListener("pointerup", up2);
    }
  }, true);
  document.addEventListener("change", function (e) {
    var t = e.target; if (!t.closest || !t.closest("#vs-mode .vs-vary")) return;
    if (t.hasAttribute("data-vfp")) { vst.fp = (vst.fp || [0, 0, 0]).slice(); vst.fp[+t.getAttribute("data-vfp")] = +t.value; }
    else if (t.hasAttribute("data-vcpal")) { if (+t.value >= 0) { vst.cpal = +t.value; vst.ccol = null; } }
    else if (!t.hasAttribute("data-vcc")) return;
    vredraw();
  });
  document.addEventListener("input", function (e) {
    var t = e.target; if (!t.hasAttribute || !t.hasAttribute("data-vcc") || !t.closest("#vs-mode")) return;
    var c = window.VSVary.cols(vst).slice(); c[+t.getAttribute("data-vcc")] = t.value; vst.ccol = c; vst.cname = null; t.parentNode.style.background = t.value;
  });
  document.addEventListener("dragstart", function (e) { var s2 = e.target.closest && e.target.closest("#vs-mode [data-vcr]"); if (s2) e.dataTransfer.setData("text/vcr", s2.getAttribute("data-vcr")); }, true);
  document.addEventListener("dragover", function (e) { if (e.target.closest && e.target.closest("#vs-mode [data-vcr]")) e.preventDefault(); }, true);
  document.addEventListener("drop", function (e) {
    var s2 = e.target.closest && e.target.closest("#vs-mode [data-vcr]"); if (!s2) return; var f = e.dataTransfer.getData("text/vcr"); if (f === "") return;
    e.preventDefault(); e.stopPropagation();
    var a = +f, b = +s2.getAttribute("data-vcr"); if (a === b) return; var c = window.VSVary.cols(vst).slice(), tmp = c[a]; c[a] = c[b]; c[b] = tmp; vst.ccol = c; vredraw();
  }, true);
  document.addEventListener("pointerdown", function (e) {
    if (!e.target.closest || !e.target.closest("#vs-mode .vs-nsvg") || e.button !== 0) return;
    var g = e.target.closest("[data-iv]"); if (g) { iv = g.getAttribute("data-iv"); paintMode(); return; }
    var sv = e.target.closest("[data-sv]"); if (sv) { v3 = sv.getAttribute("data-sv"); iv = ""; paintMode(); return; }
    e.preventDefault(); navPick(e.target.closest(".vs-nsvg"), e);
    var mv = function (ev) { var cur = document.querySelector("#vs-mode .vs-nsvg"); if (cur) navPick(cur, ev); };
    var up = function () { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); };
    document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
  });
  document.addEventListener("input", function (e) {
    if (!e.target.closest || !e.target.closest("#vs-mode")) return;
    if (e.target.hasAttribute && e.target.hasAttribute("data-hp")) hp = +e.target.value;
    if (e.target.hasAttribute && e.target.hasAttribute("data-lv")) lv = +e.target.value;
  });
  // Dec 2026: Upscale runs from here: the free upscaler at once, or Standard / Pro enhance first and then upscale
  function upRun(fromPath) {
    var VV = V(), p = VV.S.create, eng = fromPath ? "" : (VV.engineNow ? VV.engineNow() : ""), c = VV.current ? VV.current(p) : null;
    var path = fromPath || (c && c.path) || (p.src && p.src.path), sc = { "2x": "2", "4x": "4", Max: "max" }[upx] || "2";
    if (!path) { VV.toast("Open a picture first"); return; }
    if (!fromPath && (p.upBusy || p.job)) { VV.toast("Already working: wait for it to finish"); return; }
    if (eng) { p.upAfter = upx; p.upBusy = true; p.note = "Enhancing"; VV.job("c", { enhance: true, engine: eng, res: "2k", variations: 1, text: "", preset: "", refs: [], mask: null, instant: false }); return; }
    if (!window.VSBoard || !window.VSBoard.focusUp) return;
    p.upBusy = true; p.note = "Upscaling · starting"; VV.render();
    window.VSBoard.focusUp(path, sc, function (d) {
      if (d.status === "done" && d.out_path) {
        p.upBusy = false; p.note = "";
        p.results.push({ path: d.out_path, name: d.out_path.split(/[\\/]/).pop(), w: d.out_w, h: d.out_h, preview: d.out_preview, made: Date.now(), meta: { kind: "upscale" }, upFrom: (p.src && p.src.path) || path });
        p.sel = p.results.length - 1; VV.toast("Upscaled · " + (d.out_w ? d.out_w + " × " + d.out_h : "done"));
      } else if (d.status === "error") { p.upBusy = false; p.note = ""; VV.toast(d.error || "Couldn't upscale it"); }
      else { p.note = (d.stage || "Upscaling") + (d.progress ? " · " + Math.round(d.progress * 100) + "%" : ""); p.frac = d.progress || 0; }
      VV.render();
    });
  }
  window.VSFocusUp = function (path, ux) { if (ux) upx = ux; upRun(path); };
  function runMode() {
    var g = $("c-go");
    // Dec 2026 (12th): the board's presets and wording (soft ambient glow at night, a different light per variation)
    if (mode === "relight") { V().job("c", { light: light, light_more: (($("vs-more") || {}).value || "").trim(), text: "", preset: "", instant: false }); }
    else if (mode === "refine" || mode === "mix") {
      var tv = (($("c-text") || {}).value || "").trim();
      if (!tv) { var ta = $("c-text"); if (ta) ta.focus(); V().toast(mode === "mix" ? "Say what to take from each picture first" : "Type what to change first"); return; }
      if (mode === "mix" && !(V().S.create.refs || []).length) { V().toast("Add at least one more picture as a reference"); return; }
      if (g && !g.disabled) g.click();
    }
    else if (mode === "remove") { txt("Remove the selected object and fill the area naturally so it matches its surroundings. Keep everything else exactly the same."); if (g && !g.disabled) g.click(); }
    else if (mode === "upscale") upRun();
    else if (mode === "make3d") {
      var P3 = V().S.create; if (P3.upBusy) { V().toast("Already making it"); return; }
      var id3 = window.VSMake3D.start(m3st, m3cur(), function (d) {
        if (d.state === "running") { P3.note = (d.stage || "Making the 3D model") + " · " + Math.round((d.frac || 0) * 100) + "%"; P3.frac = d.frac || 0; V().render(); return; }
        P3.upBusy = false; P3.note = "";
        if (d.state === "error") { V().toast(d.error || "Couldn't make the 3D model"); V().render(); return; }
        var im = d.image || {};
        P3.results.push({ path: im.path, name: im.name, w: im.w, h: im.h, preview: im.preview, made: Date.now(), meta: { kind: "make3d" }, model: d.model });
        P3.sel = P3.results.length - 1; V().toast("3D model ready"); V().render(); paintMode();
      });
      if (id3) { P3.upBusy = true; P3.note = "Starting"; P3.frac = 0.02; V().render(); }
    }
    else if (mode === "vary") {
      var e0 = V().engineNow ? V().engineNow() : "";
      if (!e0) { V().toast("Variations runs online: pick Standard or Pro below"); return; }
      var k = V().S.create.vars || 2, vt = window.VSVary.texts(vst, k);
      V().job("c", { vary_texts: vt, text: vt[0], variations: k, preset: "", instant: false });
    }
    else if (mode === "3d") { var ins = iv && INSIDE[iv];
      V().job("c", { view: { yaw: 0, pitch: hp, dist: 0, lens: ["wide", "normal", "tele"][lv], target: ins ? null : v3, cabin: ins ? { u: ins.u, v: ins.v, look: ins.look } : null }, text: "", preset: "", instant: false }); }
  }

  // Layers | Paths below the AI part, with a splitter; the whole right panel resizes from its left edge.
  function layersSetup() {
    var rail = document.querySelector("#p-create .s-rail"), lay = $("c-layers"); if (!rail || !lay || $("vs-lsplit")) return;
    var sp = document.createElement("div"); sp.id = "vs-lsplit"; sp.title = "Drag to give Layers more or less room";
    var wrap = document.createElement("div"); wrap.id = "vs-lwrap";
    wrap.innerHTML = '<div class="vs-ltabs"><button type="button" data-lt="layers" class="on">Layers</button><button type="button" data-lt="paths">Paths</button></div><div id="vs-paths" hidden><p class="s-hint">Paths you draw with the pen (P) show here. Click one to make it the selection.</p></div>';
    rail.appendChild(sp); rail.appendChild(wrap); wrap.appendChild(lay);
    sp.hidden = true; wrap.querySelector(".vs-ltabs").hidden = true;      // Dec 2026: Layers / Paths are tabs at the top now
    wrap.querySelector(".vs-ltabs").addEventListener("click", function (e) { var b = e.target.closest("[data-lt]"); if (!b) return; var pth = b.getAttribute("data-lt") === "paths";
      wrap.querySelectorAll("[data-lt]").forEach(function (x) { x.classList.toggle("on", x === b); }); $("vs-paths").hidden = !pth; lay.hidden = pth; });

    var ed = document.createElement("div"); ed.id = "vs-redge"; ed.title = "Drag to make the panel wider or narrower"; rail.appendChild(ed);
    var rw = +(localStorage.getItem("vs.rw") || 0); if (rw) rail.style.width = rw + "px";
    drag(ed, function (dx, dy, st) { var w = Math.max(280, Math.min(560, st - dx)); rail.style.width = w + "px"; V().layout && V().layout(); return w; }, function () { return rail.offsetWidth; }, "vs.rw");
  }
  function drag(el, apply, start, keyName) {
    el.addEventListener("pointerdown", function (e) {
      e.preventDefault(); var x0 = e.clientX, y0 = e.clientY, st = start(), last = st; el.setPointerCapture(e.pointerId); document.body.classList.add("vs-resizing");
      var mv = function (ev) { last = apply(ev.clientX - x0, ev.clientY - y0, st); };
      var up = function () { el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); document.body.classList.remove("vs-resizing"); try { localStorage.setItem(keyName, last); } catch (x) {} };
      el.addEventListener("pointermove", mv); el.addEventListener("pointerup", up);
    });
  }
  // Keep the frame in step with the page.
  function sync() {
    if (!built) return;
    var S = V().S, p = document.body.getAttribute("data-page") || S.page, st = !!STUDIO[p];
    if (st) S.lastStudio = p;
    if (p !== "settings") prevPage = p;
    var bk = $("vs-bk"); if (bk) bk.textContent = p === "settings" ? "← " + ({ projects: "Projects", board: "Board", create: "Canvas", library: "Library", assets: "Assets", upscale: "Upscale" }[prevPage] || "Projects") : "← Back to Studio";
    document.body.classList.toggle("vs-studio", st);
    document.body.classList.toggle("vs-sub", !st && p !== "welcome");
    document.querySelectorAll("#vs-cb [data-go]").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-go") === p); });
    document.querySelectorAll("#vs-back [data-go]").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-go") === p); });
    var bt = $("vs-bt"); if (bt) bt.textContent = { projects: "Projects", library: "Library", assets: "Assets", settings: "Settings", trash: "Trash", upscale: "Upscale", "3d": "3D views" }[p] || "";
    var f = $("vs-file"), src = S.create && S.create.src, proj = window.VSBoard && window.VSBoard.project ? window.VSBoard.project() : null;
    if (f) f.innerHTML = p === "board" ? (proj && proj.name ? V().esc(proj.name) + "<small>board</small>" : "") : src && src.name ? V().esc(V().short(src.name)) + "<small>" + (src.w ? src.w + " × " + src.h : "") + "</small>" : "";
    panelTabs(); aiSetup(); layersSetup();
    // remember the picture on the canvas, for Continue on the start page
    if (p === "create" && src && src.path && proj && proj.id) { try { localStorage.setItem("vs.last", JSON.stringify({ pid: proj.id, path: src.path, name: src.name || "", t: Date.now() })); } catch (x) {} }
    boardBtn(p === "create" && !!src);
    // The tools live in the left strip itself (fixed positioning inside the page failed on macOS).
    var bar = $("sk-bar"), host = $("vs-tools");
    if (!host) { host = document.createElement("div"); host.id = "vs-tools"; var l = $("vs-left"); if (l) l.insertBefore(host, l.firstChild); }
    if (bar && host && bar.parentNode !== host) { host.innerHTML = ""; host.appendChild(bar); }
    if (host) host.hidden = !(p === "create" && src);
  }
  // Board: a purple button beside the brush options, where it used to be.
  function boardBtn(on) {
    var nav = document.getElementById("sk-orow") || document.querySelector("#vs-top .vs-menus"), b = $("vs-toboard");   // beside the tool options (Dec 2026)
    if (!b) { b = document.createElement("button"); b.type = "button"; b.id = "vs-toboard"; b.innerHTML = "▦ Board"; b.title = "Back to the board"; b.addEventListener("click", function () { V().go("board"); }); }
    if (nav && b.parentNode !== nav) nav.appendChild(b);
    if (on !== undefined) b.hidden = !on;
  }
  // Shortcuts: F1 / F2 flip the view, Tab hides the panels, Ctrl T transform, Ctrl G group.
  document.addEventListener("keydown", function (e) {
    if (!built || !V() || V().S.page !== "create") return;
    var tg = e.target && e.target.tagName; if (tg === "INPUT" || tg === "TEXTAREA" || (e.target && e.target.isContentEditable)) return;
    if (e.key === "Escape" && V().resetRotation && !document.querySelector(".sk-tf,.sk-pins,.s-pop,#vs-dd:not([hidden])") && V().resetRotation()) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === "F1" || e.key === "F2") { e.preventDefault(); act(e.key === "F1" ? "fliph" : "flipv"); }
    else if (e.key === "Tab" && !e.ctrlKey && !e.altKey) { e.preventDefault(); togglePanels(); }
    else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "t") { e.preventDefault(); skBtn("tr"); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") { e.preventDefault(); act("group"); }
    else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "o") { e.preventDefault(); act("open"); }
    else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "s") { e.preventDefault(); act("savepsd"); }
  }, true);
  var t0 = setInterval(function () { if (window.VS && window.VS.S && document.body.classList.contains("studio")) { build(); clearInterval(t0); } }, 100);
  setInterval(function () { if (built) sync(); }, 400);
  window.VSShell = { sync: sync, act: act, boardBtn: boardBtn };
})();
// Dec 2026: an upscale started anywhere shows on its picture: a scan on the board tile, a small bar on the Canvas.
(function () {
  "use strict";
  function nm(p) { return String(p || "").replace(/\\/g, "/").toLowerCase(); }
  function base(p) { return nm(p).split("/").pop().replace(/\.[^.]+$/, ""); }
  function running() {
    var U = window.VUpscale; if (!U || !U.items) return [];
    return U.items().filter(function (i) { return i.status === "running" || i.status === "queued"; });
  }
  // the same picture: the same file, or Studio's flattened copy of it ("name · flat")
  function matches(it, path) {
    if (!path) return false;
    var a = nm(it.path), b = nm(path); if (a === b || (it.src && nm(it.src) === b)) return true;
    var s = base(path); return !!s && base(it.path).indexOf(s + " · flat") === 0;
  }
  function pct(it) { return it.status === "queued" ? "Waiting" : Math.round(100 * Math.max(0, Math.min(1, it.progress || 0))) + "%"; }
  function tick() {
    var VS = window.VS; if (!VS || !VS.S) return;
    var page = document.body.getAttribute("data-page"), list = running();
    if (page === "board" && window.VSBoard) {
      var st = window.VSBoard._state();
      document.querySelectorAll(".b-tile[data-id]").forEach(function (el) {
        var t = st.tiles.filter(function (k) { return k.id === el.getAttribute("data-id"); })[0];
        var it = t && list.filter(function (i) { return matches(i, t.path); })[0], sc = el.querySelector(".b-scan");
        if (!it) { if (sc) sc.remove(); el.classList.remove("b-upping"); return; }
        if (!sc) { var pic = el.querySelector(".b-pic"); if (!pic) return; sc = document.createElement("div"); sc.className = "b-scan"; sc.innerHTML = "<i></i><span></span>"; pic.appendChild(sc); }
        el.classList.add("b-upping"); sc.querySelector("span").textContent = "Upscaling · " + pct(it);
      });
    }
    var bar = document.getElementById("vs-upbar"), src = VS.S.create && VS.S.create.src, it2 = page === "create" && src && list.filter(function (i) { return matches(i, src.path); })[0];
    if (!it2) { if (bar) bar.hidden = true; return; }
    if (!bar) { bar = document.createElement("button"); bar.type = "button"; bar.id = "vs-upbar"; document.body.appendChild(bar);
      bar.addEventListener("click", function () { VS.go("upscale"); }); }
    var f = it2.status === "queued" ? 0 : Math.max(0, Math.min(1, it2.progress || 0));
    bar.innerHTML = '<span>Upscaling this picture</span><i><u style="width:' + Math.round(f * 100) + '%"></u></i><b>' + pct(it2) + "</b><em>Open</em>";
    bar.hidden = false;
  }
  setInterval(tick, 600);
})();
