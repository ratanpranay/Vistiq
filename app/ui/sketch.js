/* Vistiq Studio — sketching in Focus view.
   Every picture you open gets a stack of layers: the picture itself at the
   bottom, paint layers on top. Brushes really paint (colour, opacity, flow,
   smoothing, pen pressure); selections (lasso, rectangle, pen, object,
   Photoshop) only say which area Create may change. Create uses all visible
   layers flattened into one picture. A Live (Photoshop) picture is never
   painted on: the first stroke branches off a frozen copy as a new sketch. */
(function () {
  "use strict";
  function V() { return window.VS; }
  function load(k, d) { try { var v = localStorage.getItem("sk." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function keep(k, v) { try { localStorage.setItem("sk." + k, JSON.stringify(v)); } catch (e) {} }
  function uid() { return "L" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  var MAXRES = 1600;                                  // paint layers: up to this many pixels on the long side

  var T = {
    tool: load("tool", "brush"),
    brush: load("brush", "sketch"),                   // sketch | soft | hard
    eraser: load("eraser", "soft"),                   // soft | hard | magic
    sizes: load("sizes", { brush: 6, erase: 40, magic: 50 }),
    opacity: load("opacity", 1), flow: load("flow", 0.85), smooth: load("smooth", 0.35), pressure: load("pressure", true),
    color: load("color", "#14161f"), recents: load("recents", ["#14161f", "#ffffff", "#e8562a", "#6d5df5", "#2a9d8f", "#e9c46a"]),
    selTool: load("selTool", "lasso"), selMode: "new", snapObj: load("snapObj", true), flipH: false, flipV: false, folded: !load("layersPinned", false)
  };
  var docs = {}, doc = null, fit = null, view = null, catcher = null, ring = null, buf = null, magicBuf = null, stroke = null, tf = null;

  // -------------------------------------------------------------------- documents

  function keyOf(src) { return src ? (src.live || src.frozen ? "live" : src.path) : ""; }
  function get(src) {
    var k = keyOf(src);
    if (!docs[k]) {
      var f = Math.min(1, MAXRES / Math.max(src.w, src.h));
      docs[k] = { key: k, w: Math.max(1, Math.round(src.w * f)), h: Math.max(1, Math.round(src.h * f)), src: src,
                  base: { id: "base", kind: "base", name: src.live ? "Live · " + src.name : (src.name || "Picture"), visible: true, opacity: 1, blend: "normal" },
                  layers: [], active: null, hist: [], redo: [] };
      docs[k].layers.push(docs[k].base);
      addLayer(docs[k], "Layer 1", true);
      if (!src.live && !src.frozen) restore(docs[k]);
    }
    var d = docs[k]; d.src = src;
    return d;
  }
  function addLayer(d, name, quiet) {
    var c = document.createElement("canvas"); c.width = d.w; c.height = d.h;
    var L = { id: uid(), kind: "paint", name: name || "Layer " + d.layers.length, canvas: c, visible: true, opacity: 1, blend: "normal", locked: false };
    var at = d.active ? d.layers.indexOf(byId(d, d.active)) + 1 : d.layers.length;
    d.layers.splice(at, 0, L); d.active = L.id;
    if (!quiet) { d.hist.push({ t: "add", L: L, at: at }); d.redo = []; }
    return L;
  }
  function byId(d, id) { for (var i = 0; i < d.layers.length; i++) if (d.layers[i].id === id) return d.layers[i]; return null; }
  function active() { return doc && byId(doc, doc.active); }
  function hasPaint(L) {
    if (!L.canvas) return false;
    var x = L.canvas.getContext("2d").getImageData(0, 0, L.canvas.width, L.canvas.height).data;
    for (var i = 3; i < x.length; i += 4 * 13) if (x[i] > 3) return true;
    return false;
  }
  // Is there anything beyond the picture itself? Then Create gets the flattened layers.
  function edited(d) {
    d = d || doc; if (!d) return false;
    if (!d.base.visible || d.base.opacity < 1 || d.base.blend !== "normal") return true;
    return d.layers.some(function (L) { return L.kind !== "base" && L.visible && L.opacity > 0 && hasPaint(L); });
  }

  // -------------------------------------------------------------------- mounting in the view

  function mount(viewEl, fitEl, src) {
    view = viewEl; fit = fitEl; doc = get(src);
    fit.classList.add("sk-fit");
    var base = fit.querySelector("img"); base.classList.add("sk-base"); doc.baseEl = base; fit._doc = doc;
    doc.layers.forEach(function (L) { if (L.canvas) { L.canvas.className = "sk-layer"; fit.appendChild(L.canvas); } });
    buf = buf || document.createElement("canvas"); buf.className = "sk-buf";
    magicBuf = magicBuf || document.createElement("canvas"); magicBuf.className = "sk-magic";
    fit.appendChild(buf); fit.appendChild(magicBuf);
    order();
    catcher = document.createElement("div"); catcher.className = "sk-catch"; fit.appendChild(catcher); order();
    ring = ring || document.createElement("div"); ring.className = "sk-ring"; ring.hidden = true; view.appendChild(ring);
    wireCatcher();
    var oldp = document.getElementById("sk-panel"); if (oldp) oldp.remove();
    var oldBar = document.getElementById("sk-bar"); if (oldBar) oldBar.remove();
    view.insertAdjacentHTML("beforeend", toolbarHTML() + '<div class="sk-panel" id="sk-panel"></div><div class="sk-orow" id="sk-orow">' + optsHTML() + "</div>");
    if (window.VSShell && window.VSShell.boardBtn) window.VSShell.boardBtn();
    // Nov 27 2026: Layers live in Create's right panel
    var home = document.getElementById("c-layers"); if (home && view.id === "c-view") home.appendChild(document.getElementById("sk-panel"));
    wireToolbar();
    panel();
    cursor();
  }
  // Stack order and looks of the layers (CSS does the blending on screen).
  // Dec 2026: groups (folders of layers) and adjustment layers.
  function gOf(d, L) { return L.group && d.groups && d.groups[L.group]; }
  function shown(d, L) { var g = gOf(d, L); return L.visible && (!g || g.visible !== false); }
  function adjCss(L) { var a = L.adj; if (!a) return "";
    return "brightness(" + (1 + (a.b || 0) / 100) + ") contrast(" + (1 + (a.c || 0) / 100) + ") hue-rotate(" + (a.h || 0) + "deg) saturate(" + (1 + (a.s || 0) / 100) + ")"; }
  // Adjustment layers change everything under them: on screen a backdrop-filter overlay, in exports a filtered redraw.
  function order() {
    if (!fit) return;
    var base = fit.querySelector(".sk-base"), z = 1;
    doc.layers.forEach(function (L) {
      var el = L.kind === "base" ? base : L.canvas;
      if (!el) return;
      el.style.zIndex = z++;
      el.style.opacity = shown(doc, L) ? L.opacity : 0;
      if (L.adj) { el.style.backdropFilter = shown(doc, L) ? adjCss(L) : ""; el.style.opacity = 1; el.style.pointerEvents = "none"; }
      el.style.mixBlendMode = L.blend === "normal" ? "" : L.blend;
      if (L.id === doc.active) { buf.style.zIndex = z++; magicBuf.style.zIndex = z++; }
    });
    // the sharp close-up of the picture follows the picture (hidden picture = hidden close-up; it showed
    // through erased parts of the Background layer)
    fit.querySelectorAll("img.s-sharp").forEach(function (im) { im.style.zIndex = base.style.zIndex; im.style.opacity = base.style.opacity; im.style.mixBlendMode = base.style.mixBlendMode; });
    var top = z + 1;
    fit.querySelectorAll(".s-pathov").forEach(function (e) { e.style.zIndex = top + 1; });
    var sel = V().painter.canvas; if (sel) sel.style.zIndex = top;
    if (catcher) catcher.style.zIndex = top + 2;
    fit.style.background = doc.base.visible ? "" : "#fff";
    if (window.VS3L) window.VS3L.refresh();
    scheduleSave();
  }

  // -------------------------------------------------------------------- toolbar

  var I = {
    sh_rect: '<rect x="4" y="6" width="16" height="12" rx="1"/>', sh_ell: '<ellipse cx="12" cy="12" rx="8" ry="6"/>', sh_line: '<path d="M5 19L19 5"/>',
    deselect: '<path d="M5 3a2 2 0 0 0-2 2M19 3a2 2 0 0 1 2 2M21 19a2 2 0 0 1-2 2M5 21a2 2 0 0 1-2-2M9 3h1M14 3h1M9 21h1M14 21h1M3 9v1M21 9v1M3 14v1M21 14v1"/><path d="M9.5 9.5l5 5M14.5 9.5l-5 5"/>',
    redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
    grad: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 3v18M12.5 3v18M16 3v18M18.5 3v18"/>',
    dodge: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
    burn: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.1-.2-4.1 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3.3.3 1.4 1.3 2.8 2.5 2.8z"/>',
    text: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',
    shape: '<rect x="3" y="11" width="10" height="10" rx="1"/><circle cx="16.5" cy="7.5" r="4.5"/>',
    zoom: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/>',
    board: '<rect x="3" y="3" width="8" height="6" rx="1.5"/><rect x="13" y="8" width="8" height="6" rx="1.5"/><rect x="3" y="14" width="8" height="7" rx="1.5"/><path d="M11 6h2v5M11 17h4v-3"/>',
    brush: '<path d="M9.1 11.5l3.4 3.4"/><path d="M12.5 14.9l8.6-8.6a2.4 2.4 0 0 0-3.4-3.4l-8.6 8.6"/><path d="M7 14c-1.7 0-3 1.3-3 3 0 1.3-2 2-2 2 1 1.5 3 2 4.5 2a4.5 4.5 0 0 0 4.5-4.5c0-1.7-1.3-3-3-3z"/>',
    pencil: '<path d="M21.2 6.8a2.8 2.8 0 0 0-4-4L3.8 16.2a2 2 0 0 0-.5.8L2 22l5-1.3a2 2 0 0 0 .8-.5z"/><path d="M15 5l4 4"/>',
    soft: '<circle cx="12" cy="12" r="7" opacity=".35"/><circle cx="12" cy="12" r="4"/>', hard: '<circle cx="12" cy="12" r="7"/>',
    erase: '<path d="M7 21L2.8 16.8a2 2 0 0 1 0-2.8L13 3.8a2 2 0 0 1 2.8 0l5.4 5.4a2 2 0 0 1 0 2.8L12 21"/><path d="M22 21H7M5 11l9 9"/>',
    magic: '<path d="M7 20h10M5 15l9-9 5 5-9 9H6z"/><path d="M18 2l.7 1.8 1.8.7-1.8.7L18 7l-.7-1.8-1.8-.7 1.8-.7z" fill="currentColor"/>',
    pick: '<path d="M2 22l1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="M15 6l3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3z"/>',
    lasso: '<path d="M7 22a5 5 0 0 1-2-4M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1"/><path d="M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/>',
    poly: '<path d="M5 17L4 7l8-3 8 6-4 9z"/>',
    rect: '<rect x="4" y="5" width="16" height="14" rx="1" stroke-dasharray="3 2.5"/>',
    pen: '<path d="M12 3l5 9-5 9-5-9z"/><path d="M12 12v9"/>',
    object: '<path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8L19 13M15 9h.01M17.8 6.2L19 5M3 21l9-9M12.2 6.2L11 5"/>',
    tr: '<path d="M5 3h3M3 5v3M16 3h3M21 5v3M5 21h3M3 16v3M16 21h3M21 16v3"/><rect x="7" y="7" width="10" height="10" rx="1"/>',
    hand: '<path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>',
    flip: '<path d="M12 3v18"/><path d="M8 7L3 12l5 5V7zM16 7l5 5-5 5V7z"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', redo: '<path d="M15 7l5 5-5 5"/><path d="M20 12H9a5 5 0 0 0 0 10h2"/>',
    chev: '<path d="M6 9l6 6 6-6"/>', plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="M5 12l5 5 9-10"/>',
    eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>',
    eyeoff: '<path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3 3.6M6.6 6.6C3.8 8.4 2 12 2 12s3.5 6 10 6c1.6 0 3-.4 4.3-1"/>',
    dots: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>', deselect: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M9 9l6 6M15 9l-6 6"/>',
    pressure: '<path d="M4 18c3-8 5-12 8-12s3 6 8 12"/>'
  };
  function ic(n, s) { return '<svg viewBox="0 0 24 24" width="' + (s || 17) + '" height="' + (s || 17) + '" aria-hidden="true">' + I[n] + "</svg>"; }
  var SEL = { lasso: ["Lasso", "L", "Draw round it · Alt: snaps to edges"], poly: ["Polygon lasso", "", "Click corners · click the start or double-click to close"],
              rect: ["Rectangle", "M", ""], pen: ["Pen (curves)", "P", "Click: corner · drag: curve"],
              object: ["Object", "S", "Click a part, it selects itself"] };
  function isSel(t) { return !!SEL[t]; }
  function brushIcon() { return T.brush === "sketch" ? "pencil" : I[T.brush] ? T.brush : "brush"; }
  function eraseIcon() { return T.eraser === "magic" ? "magic" : "erase"; }

  function toolbarHTML() {
    var b = function (k, icon, title, dd) {
      var on = k === T.tool || (k === "sel" && isSel(T.tool));
      return '<button type="button" class="sk-b' + (on ? " on" : "") + '" data-k="' + k + '" title="' + title + '">' + ic(icon) + (dd ? '<span class="cv" data-dd="' + k + '">' + ic("chev", 11) + "</span>" : "") + "</button>";
    };
    return '<div class="sk-bar" id="sk-bar">' +

      b("hand", "hand", "Hand: move the view (H, or hold Space)") + b("tr", "tr", "Move / transform the layer (V · Ctrl T)") + "<i></i>" +
      b("brush", brushIcon(), "Brush (B)", true) + b("erase", eraseIcon(), "Eraser (E)", true) +
      b("pick", "pick", "Pick a colour from the picture (I, or Alt with the brush)") + "<i></i>" +
      b("crop", "crop", "Crop (C)") + b("grad", "grad", "Gradient (G)") + b("dodge", T.dodgeKind === "burn" ? "burn" : "dodge", "Dodge / Burn (O)", true) +
      b("text", "text", "Type (T)") + b("shape", T.shapeKind === "ellipse" ? "sh_ell" : T.shapeKind === "line" ? "sh_line" : "shape", "Shapes (U)", true) + b("zoom", "zoom", "Zoom (Z) · Alt-click zooms out") + "<i></i>" +
      b("sel", SEL[T.selTool] ? T.selTool : "lasso", "Selection: the area Create changes", true) +
      '<button type="button" class="sk-b" data-k="deselect" title="Deselect (Ctrl D)">' + ic("deselect") + "</button><i></i>" +
      b("flip", "flip", "Flip the view to check proportions", true) + "<i></i>" +
      '<button type="button" class="sk-b" data-k="undo" title="Undo (Ctrl Z)">' + ic("undo") + "</button>" +
      '<button type="button" class="sk-b" data-k="redo" title="Redo (Ctrl Shift Z)">' + ic("redo") + "</button><i></i>" +
      '<button type="button" class="sk-sw" data-k="color" title="Colour (click to change)" style="background:' + T.color + '"></button>' +
      '<button type="button" class="sk-b sk-board" data-k="board" title="Back to the board">' + ic("board") + "<span>Board</span></button></div>";
  }
  // Size runs on a curve: 1–10 px get a third of the slider, like Photoshop.
  function sizePos(v) { return Math.log(Math.max(1, v)) / Math.log(300); }
  function sizeAt(u) { return Math.max(1, Math.min(300, Math.round(Math.exp(u * Math.log(300))))); }
  function slider(k, label, v, max, unit) {
    var p = Math.round(100 * (k === "size" ? sizePos(v) : v / max));
    return '<label class="sk-sl" data-s="' + k + '">' + label + '<span class="tr"><u style="width:' + p + '%"></u><b style="left:' + p + '%"></b></span><em>' + (unit === "px" ? Math.round(v) + " px" : Math.round(v * 100) + "%") + "</em></label>";
  }
  function sizeKey() { return T.tool === "erase" ? (T.eraser === "magic" ? "magic" : "erase") : "brush"; }
  function optsHTML() {
    var h = "";
    if (T.tool === "brush" || T.tool === "erase") {
      var names = { sketch: "Sketching", soft: "Soft", hard: "Hard", magic: "Magic eraser" };
      h = '<span class="tg">' + ic(T.tool === "brush" ? brushIcon() : eraseIcon(), 14) + (T.tool === "brush" ? (names[T.brush] || (TIPS[T.brush] && V().esc(TIPS[T.brush].name)) || "Brush") : names[T.eraser] || "") + "</span>" +
        slider("size", "Size", T.sizes[sizeKey()], 300, "px");
      if (!(T.tool === "erase" && T.eraser === "magic")) h += slider("opacity", "Opacity", T.opacity, 1) + slider("flow", "Flow", T.flow, 1) + slider("smooth", "Smoothing", T.smooth, 1) +
        '<button type="button" class="tg' + (T.pressure ? " on" : "") + '" data-o="pressure" title="Pen tablet pressure changes size and opacity">' + ic("pressure", 14) + "Pressure</button>";
      else h += '<span class="note">Paint over what should go; it disappears when you let go</span>';
    } else if (isSel(T.tool)) {
      h = ["new", "add", "sub"].map(function (m) { return '<button type="button" class="tg' + (T.selMode === m ? " on" : "") + '" data-o="mode:' + m + '">' + { new: "New", add: "Add", sub: "Subtract" }[m] + "</button>"; }).join("") +
        '<button type="button" class="tg" data-o="invert">Invert</button><button type="button" class="tg" data-o="deselect">Deselect · Ctrl D</button>' +
        (T.tool !== "object" ? '<button type="button" class="tg' + (T.snapObj ? " on" : "") + '" data-o="snap" title="Tightens what you draw to the object\'s real edges, so the change stays on it">Snap to object</button>' : "") +
        (V().S.create.src && V().S.create.src.live ? '<button type="button" class="tg" data-o="pssel"' + (V().S.psSel ? "" : " disabled") + '><span class="m-ico ps">Ps</span>Photoshop selection</button>' : "") +
        '<span class="note">' + SEL[T.tool][2] + "</span>";
    } else if (T.tool === "tr") {
      var tm = (tf && tf.mode) || T.tfMode || "free";
      h = [["free", "Free"], ["scale", "Scale"], ["rotate", "Rotate"], ["distort", "Distort"], ["perspective", "Perspective"], ["warp", "Warp"]].map(function (m) { return '<button type="button" class="tg' + (tm === m[0] ? " on" : "") + '" data-o="tf:mode:' + m[0] + '">' + m[1] + "</button>"; }).join("") +
        '<i class="sep"></i><button type="button" class="tg" data-o="tf:fh">Flip H</button><button type="button" class="tg" data-o="tf:fv">Flip V</button>' +
        '<button type="button" class="tg" data-o="tf:reset">Reset</button><button type="button" class="tg" data-o="tf:cancel">Cancel · Esc</button><button type="button" class="tg dark" data-o="tf:apply">Apply · Enter</button>';
    } else if (T.tool === "grad") {
      h = [["linear", "Linear"], ["radial", "Radial"]].map(function (m) { return '<button type="button" class="tg' + ((T.gradKind || "linear") === m[0] ? " on" : "") + '" data-o="grad:' + m[0] + '">' + m[1] + "</button>"; }).join("") +
        [["fade", "Colour → transparent"], ["white", "Colour → white"]].map(function (m) { return '<button type="button" class="tg' + ((T.gradTo || "fade") === m[0] ? " on" : "") + '" data-o="gto:' + m[0] + '">' + m[1] + "</button>"; }).join("") +
        '<span class="note">Drag across the picture · new layer · stays inside a selection</span>';
    } else if (T.tool === "dodge") {
      h = [["dodge", "Dodge (lighter)"], ["burn", "Burn (darker)"]].map(function (m) { return '<button type="button" class="tg' + ((T.dodgeKind || "dodge") === m[0] ? " on" : "") + '" data-o="db:' + m[0] + '">' + m[1] + "</button>"; }).join("") +
        slider("size", "Size", T.sizes.brush, 300, "px") + slider("exposure", "Exposure", T.exposure == null ? 0.25 : T.exposure, 1) +
        '<span class="note">Paints on a “Dodge & burn” overlay layer, so the picture stays untouched</span>';
    } else if (T.tool === "crop") {
      h = '<span class="note">Drag the area to keep</span><button type="button" class="tg" data-o="crop:cancel">Cancel · Esc</button><button type="button" class="tg dark" data-o="crop:apply"' + (cropR ? "" : " disabled") + ">Crop · Enter</button>";
    } else if (T.tool === "text") {
      h = '<label class="sk-sl">Size<input type="number" class="sk-num" data-o="tsize" min="6" max="600" value="' + (T.textSize || 64) + '"></label>' +
        ["Inter", "Georgia", "Arial Black", "Courier New"].map(function (f) { return '<button type="button" class="tg' + ((T.textFont || "Inter") === f ? " on" : "") + '" data-o="tfont:' + f + '" style="font-family:\'' + f + '\'">' + f.split(" ")[0] + "</button>"; }).join("") +
        '<span class="note">Click the picture, type, Enter for a new line · click outside or Ctrl Enter to place</span>';
    } else if (T.tool === "shape") {
      h = [["rect", "Rectangle"], ["ellipse", "Ellipse"], ["line", "Line"]].map(function (m) { return '<button type="button" class="tg' + ((T.shapeKind || "rect") === m[0] ? " on" : "") + '" data-o="shp:' + m[0] + '">' + m[1] + "</button>"; }).join("") +
        '<button type="button" class="tg' + (T.shapeFill === false ? "" : " on") + '" data-o="shpfill">Filled</button><span class="note">Drag · Shift keeps it square</span>';
    } else if (T.tool === "zoom") h = '<span class="note">Click to zoom in · Alt-click to zoom out · double-click Hand fits</span>';
    else if (T.tool === "pick") h = '<span class="note">Click the picture to take its colour</span>';
    else if (T.tool === "hand") h = '<span class="note">Drag to move the view · wheel zooms</span>';
    return '<div class="sk-opts" id="sk-opts"' + (T.optsOff ? " hidden" : "") + '><button type="button" class="sk-oplus" data-o="plus" title="Add: blank canvas, image, paste, phone">' + ic("plus", 16) + "</button><i class=\"sep\"></i>" + h + "</div>";
  }
  // Size changes show at once: the ring and the Size slider, without rebuilding the bars.
  function updateSizeUI() {
    var s = view && view.querySelector('#sk-opts [data-s="size"]'); if (!s) return;
    var p = Math.round(100 * sizePos(T.sizes[sizeKey()]));
    s.querySelector("u").style.width = p + "%"; s.querySelector("b").style.left = p + "%"; s.querySelector("em").textContent = T.sizes[sizeKey()] + " px";
  }
  function refreshBars() {
    if (!view) return;
    var bar = document.getElementById("sk-bar"), o = view.querySelector("#sk-opts");
    if (bar) bar.outerHTML = toolbarHTML();
    if (o) o.outerHTML = optsHTML();
    wireToolbar(); cursor();
  }
  function setTool(t, fromBar) {
    // Clicking the same tool again folds its options row away; any other choice opens it.
    T.optsOff = fromBar && t === T.tool ? !T.optsOff : false;
    if (tf && t !== "tr") applyTf();
    T.tool = t; keep("tool", t);
    if (isSel(t)) { T.selTool = t; keep("selTool", t); V().painter.setTool(t === "object" ? "object" : t); }
    if (t === "tr") startTf();
    refreshBars();
  }

  function wireToolbar() {
    var bar = view && document.getElementById("sk-bar"); if (!bar || bar._w) return; bar._w = 1;
    bar.addEventListener("mouseover", function (e) { var b = e.target.closest(".sk-b"); if (!b) return; if (KEYOF[b.getAttribute("data-k")]) { clearTimeout(flyT); flyT = setTimeout(function () { flyOpen(b); }, 90); } else flyLater(); });
    bar.addEventListener("mouseleave", flyLater);
    bar.addEventListener("click", function (e) {
      var dd = e.target.closest("[data-dd]"), b = e.target.closest("[data-k]"); if (!b) return;
      var k = b.getAttribute("data-k");
      if (dd && KEYOF[k]) { flyOpen(b); return; }
      if (dd || (k === "flip")) { menuFor(dd ? dd.getAttribute("data-dd") : k, b); return; }
      if (k === "plus") V().plusMenu(b, function (info) { if (window.VSBoard) window.VSBoard.addAndOpen(info); });
      else if (k === "color") colorPop(b);
      else if (k === "deselect") deselect();
      else if (k === "undo") undo(); else if (k === "redo") redo();
      else if (k === "board") V().go("board");
      else if (k === "sel") setTool(T.selTool, true);
      else setTool(k, true);
    });
    var o = view.querySelector("#sk-opts");
    o.addEventListener("click", function (e) {
      var b = e.target.closest("[data-o]"); if (!b || b.disabled) return;
      var a = b.getAttribute("data-o");
      if (a === "plus") { V().plusMenu(b, function (info) { if (window.VSBoard) window.VSBoard.addAndOpen(info); }); return; }
      if (a === "pressure") { T.pressure = !T.pressure; keep("pressure", T.pressure); refreshBars(); }
      else if (a.indexOf("mode:") === 0) { T.selMode = a.slice(5); V().painter.mode = T.selMode; refreshBars(); }
      else if (a === "snap") { T.snapObj = !T.snapObj; keep("snapObj", T.snapObj); V().painter.snapObj = T.snapObj; refreshBars(); }
      else if (a === "invert") V().painter.invert();
      else if (a === "deselect") deselect();
      else if (a === "pssel") V().painter.psSelection();
      else if (a.indexOf("tf:") === 0) tfAction(a.slice(3));
      else if (a.indexOf("grad:") === 0) { T.gradKind = a.slice(5); refreshBars(); }
      else if (a.indexOf("gto:") === 0) { T.gradTo = a.slice(4); refreshBars(); }
      else if (a.indexOf("db:") === 0) { T.dodgeKind = a.slice(3); refreshBars(); }
      else if (a.indexOf("shp:") === 0) { T.shapeKind = a.slice(4); refreshBars(); }
      else if (a === "shpfill") { T.shapeFill = T.shapeFill === false; refreshBars(); }
      else if (a.indexOf("tfont:") === 0) { T.textFont = a.slice(6); refreshBars(); }
      else if (a === "crop:apply") cropApply(); else if (a === "crop:cancel") cropCancel();
    });
    o.addEventListener("change", function (e) { if (e.target.getAttribute("data-o") === "tsize") T.textSize = Math.max(6, Math.min(600, +e.target.value || 64)); });
    o.addEventListener("pointerdown", function (e) {
      var s = e.target.closest("[data-s]"); if (!s) return;
      var tr = s.querySelector(".tr"), k = s.getAttribute("data-s");
      var setv = function (ev) {
        var r = tr.getBoundingClientRect(), u = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
        if (k === "size") { T.sizes[sizeKey()] = sizeAt(u); keep("sizes", T.sizes); }
        else { T[k] = Math.round(u * 100) / 100; keep(k, T[k]); }
        var p = Math.round(100 * (k === "size" ? sizePos(T.sizes[sizeKey()]) : T[k]));
        tr.querySelector("u").style.width = p + "%"; tr.querySelector("b").style.left = p + "%";
        s.querySelector("em").textContent = k === "size" ? T.sizes[sizeKey()] + " px" : Math.round(T[k] * 100) + "%";
        if (k === "size") moveRing();
      };
      setv(e); s.setPointerCapture(e.pointerId);
      var mv = function (ev) { setv(ev); }, up = function () { s.removeEventListener("pointermove", mv); s.removeEventListener("pointerup", up); };
      s.addEventListener("pointermove", mv); s.addEventListener("pointerup", up);
    });
  }

  function menuFor(k, anchor) {
    var it = function (v, icon, label, on, key, sub) {
      return '<button type="button" class="it' + (on ? " on" : "") + '" data-p="' + v + '"><span class="ck">' + (on ? ic("check", 14) : "") + "</span>" + (icon ? ic(icon) : "") +
        "<span>" + label + (sub ? "<small>" + sub + "</small>" : "") + "</span>" + (key ? '<span class="k">' + key + "</span>" : "") + "</button>";
    };
    var html = "";
    if (k === "brush") html = '<div class="ttl">Brush</div>' + it("sketch", "pencil", "Sketching", T.brush === "sketch", "B", "Pencil feel; thins with light pressure") +
      it("soft", "soft", "Soft brush", T.brush === "soft", "", "Airbrush edges for shading") + it("hard", "hard", "Hard brush", T.brush === "hard", "", "Clean solid edges, fills");
    else if (k === "erase") html = '<div class="ttl">Eraser</div>' + it("soft", "soft", "Soft eraser", T.eraser === "soft", "E") + it("hard", "hard", "Hard eraser", T.eraser === "hard") +
      "<hr>" + it("magic", "magic", 'Magic eraser<span class="ai">AI</span>', T.eraser === "magic", "", "Paint over an object: it disappears and the background fills in");
    else if (k === "sel") html = '<div class="ttl">Selection · the area Create changes</div>' + Object.keys(SEL).map(function (s) { return it(s, s, SEL[s][0] + (s === "object" ? '<span class="ai">AI</span>' : ""), T.selTool === s, SEL[s][1], SEL[s][2]); }).join("") +
      (V().S.create.src && V().S.create.src.live ? "<hr>" + it("pssel", "", '<span class="m-ico ps" style="margin-right:8px">Ps</span>Photoshop selection', false, "", "Uses what you selected in Photoshop") : "");
    else if (k === "flip") html = '<div class="ttl">Flip the view</div>' + it("fh", "flip", "Flip horizontally", T.flipH, "F1") + it("fv", "flip", "Flip vertically", T.flipV, "F2") +
      '<div class="ttl" style="padding-bottom:6px">Only the view: checks proportions, the picture is not flipped</div>';
    V().pop(anchor, html, function (v) {
      if (k === "brush") { T.brush = v; keep("brush", v); setTool("brush"); }
      else if (k === "erase") { T.eraser = v; keep("eraser", v); setTool("erase"); if (v === "magic" && V().api().studio_magic_warm) V().api().studio_magic_warm(); }
      else if (k === "sel") { if (v === "pssel") { setTool(T.selTool); V().painter.psSelection(); } else setTool(v); }
      else if (k === "flip") flipView(v);
    });
  }
  // Dec 2026 (11th): Image › Flip picture: really mirrors the picture and every layer (the view flip on F1 / F2
  // only checks proportions). The picture is mirrored onto a layer just above it; the original stays, hidden.
  function flipImage(v) {
    if (!doc || !fit) return;
    var d = doc, hz = v !== "fv";
    function mirror(c) {
      var t = document.createElement("canvas"); t.width = c.width; t.height = c.height; var g = t.getContext("2d");
      g.translate(hz ? c.width : 0, hz ? 0 : c.height); g.scale(hz ? -1 : 1, hz ? 1 : -1); g.drawImage(c, 0, 0);
      var x = c.getContext("2d"); x.clearRect(0, 0, c.width, c.height); x.drawImage(t, 0, 0);
    }
    d.layers.forEach(function (L) { if (L.kind !== "base" && L.canvas && !L.three) mirror(L.canvas); });
    if (d.base.visible) {
      var base = fit.querySelector(".sk-base"), act = d.active;
      d.active = "base";
      var L = addLayer(d, "Picture (flipped)", true); L.image = true;
      L.canvas.getContext("2d").drawImage(base, 0, 0, d.w, d.h); mirror(L.canvas);
      L.canvas.className = "sk-layer"; fit.appendChild(L.canvas);
      d.base.visible = false; d.active = act || L.id;
    }
    order(); panel(); thumbs(); scheduleSave();
    V().toast("Picture flipped " + (hz ? "horizontally" : "vertically"));
  }
  function flipView(v) { if (v === "fh") T.flipH = !T.flipH; else T.flipV = !T.flipV; V().layout(); refreshBars(); }

  // -------------------------------------------------------------------- colour

  function hexToHsv(hex) {
    var r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [((h * 60) + 360) % 360, mx ? d / mx : 0, mx];
  }
  function hsvToHex(h, s, v) {
    var f = function (n) { var k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return "#" + [f(5), f(3), f(1)].map(function (x) { return ("0" + Math.round(x * 255).toString(16)).slice(-2); }).join("");
  }
  function setColor(hex, remember) {
    T.color = hex.toLowerCase(); keep("color", T.color);
    if (remember) { T.recents = [T.color].concat(T.recents.filter(function (c) { return c !== T.color; })).slice(0, 10); keep("recents", T.recents); }
    var sw = view && document.querySelector("#sk-bar .sk-sw"); if (sw) sw.style.background = T.color;
  }
  function colorPop(anchor) {
    var hsv = hexToHsv(T.color);
    var html = '<div class="sk-cp"><div class="sq" style="background:linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,' + hsvToHex(hsv[0], 1, 1) + ')"><b style="left:' + hsv[1] * 100 + "%;top:" + (1 - hsv[2]) * 100 + '%"></b></div>' +
      '<div class="hue"><b style="left:' + hsv[0] / 3.6 + '%"></b></div>' +
      '<div class="rw"><button type="button" class="pk" data-p="pick" title="Pick from the picture (I)">' + ic("pick", 15) + '</button><input class="hex" value="' + T.color + '" maxlength="7" spellcheck="false"></div>' +
      '<div class="lbl">Recent</div><div class="sws">' + T.recents.map(function (c) { return '<button type="button" data-p="c' + c + '" style="background:' + c + '"></button>'; }).join("") + "</div></div>";
    var el = V().pop(anchor, html, function (v) {
      if (v === "pick") { setTool("pick"); return; }
      if (v.charAt(0) === "c") { setColor(v.slice(1), true); return true; }
      return true;
    });
    if (!el) return;
    var sq = el.querySelector(".sq"), hue = el.querySelector(".hue"), hex = el.querySelector(".hex");
    var upd = function (remember) {
      var c = hsvToHex(hsv[0], hsv[1], hsv[2]); setColor(c, remember);
      sq.style.background = "linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff," + hsvToHex(hsv[0], 1, 1) + ")";
      sq.querySelector("b").style.left = hsv[1] * 100 + "%"; sq.querySelector("b").style.top = (1 - hsv[2]) * 100 + "%";
      hue.querySelector("b").style.left = hsv[0] / 3.6 + "%"; hex.value = c;
    };
    var drag = function (target, fn) {
      target.addEventListener("pointerdown", function (e) {
        target.setPointerCapture(e.pointerId); fn(e);
        var mv = function (ev) { fn(ev); }, up = function () { target.removeEventListener("pointermove", mv); target.removeEventListener("pointerup", up); upd(true); };
        target.addEventListener("pointermove", mv); target.addEventListener("pointerup", up);
      });
    };
    drag(sq, function (e) { var r = sq.getBoundingClientRect(); hsv[1] = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); hsv[2] = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)); upd(); });
    drag(hue, function (e) { var r = hue.getBoundingClientRect(); hsv[0] = 360 * Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width)); upd(); });
    hex.addEventListener("change", function () { if (/^#[0-9a-f]{6}$/i.test(hex.value)) { hsv = hexToHsv(hex.value); upd(true); } });
  }
  // The colour under a point of the picture, from all visible layers.
  // the picture as seen (all layers) around x, y: n × n pixels
  function patch(x, y, n) {
    var c = document.createElement("canvas"); c.width = c.height = n;
    var ctx = c.getContext("2d"), h = (n - 1) / 2; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, n, n);
    var base = fit.querySelector(".sk-base");
    doc.layers.forEach(function (L) {
      if (!shown(doc, L) || L.adj) return;
      var src = L.kind === "base" ? base : L.canvas, sw = L.kind === "base" ? base.naturalWidth / doc.w : 1;
      ctx.globalAlpha = L.opacity; ctx.globalCompositeOperation = L.blend === "normal" ? "source-over" : L.blend;
      try { ctx.drawImage(src, (x - h) * sw, (y - h) * sw, n * sw, n * sw, 0, 0, n, n); } catch (e) {}
    });
    return c;
  }
  // Dec 2026: the colour picker shows what it will take as you move: a round magnifier with the colour around it
  var loupe = null;
  function loupeAt(e) {
    var on = T.tool === "pick" || (e.altKey && /^(brush|erase|dodge|grad|shape)$/.test(T.tool));
    if (!on || !fit) { if (loupe) loupe.hidden = true; return; }
    var p = point(e).map(Math.floor);
    if (p[0] < 0 || p[1] < 0 || p[0] >= doc.w || p[1] >= doc.h) { if (loupe) loupe.hidden = true; return; }
    if (!loupe) { loupe = document.createElement("div"); loupe.className = "sk-loupe"; loupe.innerHTML = "<canvas width=\"110\" height=\"110\"></canvas><b></b>"; document.body.appendChild(loupe); }
    var src = patch(p[0], p[1], 11), cv = loupe.querySelector("canvas"), g = cv.getContext("2d");
    g.imageSmoothingEnabled = false; g.clearRect(0, 0, 110, 110); g.drawImage(src, 0, 0, 110, 110);
    g.strokeStyle = "rgba(255,255,255,.95)"; g.lineWidth = 2; g.strokeRect(50, 50, 10, 10); g.strokeStyle = "rgba(0,0,0,.5)"; g.lineWidth = 1; g.strokeRect(49, 49, 12, 12);
    var d = src.getContext("2d").getImageData(5, 5, 1, 1).data, hex = "#" + [d[0], d[1], d[2]].map(function (v) { return ("0" + v.toString(16)).slice(-2); }).join("");
    loupe.style.setProperty("--c", hex); loupe.querySelector("b").textContent = hex.toUpperCase();
    loupe.style.left = (e.clientX + 18) + "px"; loupe.style.top = (e.clientY - 150) + "px"; loupe.hidden = false;
    loupe._hex = hex;
  }
  function sample(x, y) {
    var c = document.createElement("canvas"); c.width = c.height = 1;
    var ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 1, 1);
    var base = fit.querySelector(".sk-base");
    doc.layers.forEach(function (L) {
      if (!shown(doc, L)) return;
      if (L.adj) { var t0 = document.createElement("canvas"); t0.width = t0.height = 1; t0.getContext("2d").drawImage(c, 0, 0); ctx.save(); ctx.globalAlpha = L.opacity; ctx.filter = adjCss(L); ctx.drawImage(t0, 0, 0); ctx.restore(); return; }
      var src = L.kind === "base" ? base : L.canvas, sw = L.kind === "base" ? base.naturalWidth / doc.w : 1;
      ctx.globalAlpha = L.opacity; ctx.globalCompositeOperation = L.blend === "normal" ? "source-over" : L.blend;
      try { ctx.drawImage(src, x * sw, y * sw, sw, sw, 0, 0, 1, 1); } catch (e) {}
    });
    var p = ctx.getImageData(0, 0, 1, 1).data;
    return "#" + [p[0], p[1], p[2]].map(function (v) { return ("0" + v.toString(16)).slice(-2); }).join("");
  }

  // -------------------------------------------------------------------- painting

  var grain = null;
  function grainPattern(ctx) {
    if (!grain) {
      grain = document.createElement("canvas"); grain.width = grain.height = 64;
      var g = grain.getContext("2d"), d = g.createImageData(64, 64);
      for (var i = 0; i < d.data.length; i += 4) { d.data[i] = d.data[i + 1] = d.data[i + 2] = 0; d.data[i + 3] = 120 + Math.random() * 135; }
      g.putImageData(d, 0, 0);
    }
    return ctx.createPattern(grain, "repeat");
  }
  // Pencil tooth: the stroke colour with a fine paper grain, fixed to the
  // canvas (so it reads as paper, not as a pattern moving with the pen).
  function toothFor(ctx, col) {
    var c = document.createElement("canvas"); c.width = c.height = 96;
    var g = c.getContext("2d"), d = g.createImageData(96, 96), m = col.match(/\d+/g);
    for (var i = 0; i < d.data.length; i += 4) {
      d.data[i] = +m[0]; d.data[i + 1] = +m[1]; d.data[i + 2] = +m[2];
      d.data[i + 3] = 255 * (0.3 + 0.7 * Math.pow(Math.random(), 0.5));
    }
    g.putImageData(d, 0, 0);
    return ctx.createPattern(c, "repeat");
  }
  var lastPtr = null;
  function point(e) {
    var q = V().local(e, fit), u = q[0], v = q[1];
    if (T.flipH) u = 1 - u;
    if (T.flipV) v = 1 - v;
    return [u * doc.w, v * doc.h];
  }
  function scale() { var q = V().local({ clientX: 0, clientY: 0 }, fit); return q[2] ? doc.w / q[2] : 1; }
  // Dec 2026: brush tips (imported Photoshop brushes, or made from a selection). Kept in this browser.
  var TIPS = {};
  (function () { var l = load("abr", []); l.forEach(function (t) { var im = new Image(); im.src = t.tip; TIPS[t.id] = { id: t.id, name: t.name, spacing: t.spacing || 0.25, size: t.size || 30, img: im, tip: t.tip, preview: t.preview }; }); })();
  function saveTips() { keep("abr", Object.keys(TIPS).map(function (k) { var t = TIPS[k]; return { id: t.id, name: t.name, spacing: t.spacing, size: t.size, tip: t.tip, preview: t.preview }; })); }
  function tinted(t, col) {
    if (t._c && t._col === col) return t._c;
    var c = document.createElement("canvas"); c.width = t.img.naturalWidth || 1; c.height = t.img.naturalHeight || 1;
    var g = c.getContext("2d"); g.drawImage(t.img, 0, 0); g.globalCompositeOperation = "source-in"; g.fillStyle = col; g.fillRect(0, 0, c.width, c.height);
    t._c = c; t._col = col; return c;
  }
  // tip: a canvas whose alpha is the paint (black on transparent). Returns the stored brush.
  function addTip(name, tipCanvas, spacing, size) {
    var c = tipCanvas, m = Math.max(c.width, c.height), k = Math.min(1, 200 / m), d = document.createElement("canvas");
    d.width = Math.max(1, Math.round(c.width * k)); d.height = Math.max(1, Math.round(c.height * k)); d.getContext("2d").drawImage(c, 0, 0, d.width, d.height);
    var pv = document.createElement("canvas"); pv.width = 300; pv.height = 44; var g = pv.getContext("2d"), r = 14, w = r * 2, h = w * d.height / d.width, st = Math.max(2, w * (spacing || 0.25));
    for (var x = 12; x < 288; x += st) { var y = 22 + Math.sin(x / 300 * Math.PI * 2) * 10; g.globalAlpha = 0.85; g.drawImage(d, x - r, y - h / 2, w, h); }
    var id = "abr:" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), im = new Image(); im.src = d.toDataURL("image/png");
    TIPS[id] = { id: id, name: name, spacing: spacing || 0.25, size: size || 30, img: im, tip: im.src, preview: pv.toDataURL("image/png") };
    saveTips(); return TIPS[id];
  }
  // New brush from the selection: dark = paint (like Photoshop's Define Brush Preset).
  function tipFromSelection() {
    var P = V().painter; if (!P || !P.any) { V().toast("Select an area first, then make a brush from it"); return null; }
    var b = bbox({ canvas: P.canvas }); if (!b) return null;
    var sx = P.canvas.width / doc.w, flat = flatten(), w = Math.round((b[2] - b[0]) / sx), h = Math.round((b[3] - b[1]) / sx), c = document.createElement("canvas"); c.width = w; c.height = h;
    var g = c.getContext("2d"); g.drawImage(flat, b[0] / sx, b[1] / sx, w, h, 0, 0, w, h);
    var px = g.getImageData(0, 0, w, h), m = document.createElement("canvas"); m.width = P.canvas.width; m.height = P.canvas.height;
    var mk = m.getContext("2d"); mk.drawImage(P.canvas, 0, 0); var md = mk.getImageData(b[0], b[1], Math.max(1, b[2] - b[0]), Math.max(1, b[3] - b[1]));
    for (var i = 0; i < px.data.length; i += 4) {
      var x = (i / 4) % w, y = Math.floor(i / 4 / w), mi = (Math.min(md.height - 1, Math.floor(y * sx)) * md.width + Math.min(md.width - 1, Math.floor(x * sx))) * 4;
      var lum = 0.299 * px.data[i] + 0.587 * px.data[i + 1] + 0.114 * px.data[i + 2];
      px.data[i] = px.data[i + 1] = px.data[i + 2] = 0; px.data[i + 3] = Math.round((255 - lum) * md.data[mi + 3] / 255);
    }
    g.putImageData(px, 0, 0);
    return addTip("From selection", c, 0.25, Math.max(w, h));
  }
  function dab(ctx, x, y, rad, a, kind) {
    if (rad < 0.3) rad = 0.3;
    ctx.globalAlpha = Math.max(0, Math.min(1, a));
    if (ctx._tipc) { var tc = ctx._tipc, th = 2 * rad * tc.height / tc.width; ctx.drawImage(tc, x - rad, y - th / 2, 2 * rad, th); return; }
    var hd = T.hardness == null ? (kind === "soft" ? 0 : 1) : T.hardness;
    if ((kind === "soft" || kind === "hard") && hd < 0.98) {
      var g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(Math.max(0, Math.min(0.97, hd)), ctx._col); g.addColorStop(1, ctx._col0);
      ctx.fillStyle = g;
    } else ctx.fillStyle = ctx._col;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
  }
  function rgba(hex, a) { return "rgba(" + parseInt(hex.slice(1, 3), 16) + "," + parseInt(hex.slice(3, 5), 16) + "," + parseInt(hex.slice(5, 7), 16) + "," + a + ")"; }

  function strokeStart(e) {
    var L = active();
    // Dec 2026 (11th): like Photoshop, the eraser erases the picture itself: on the first erase it becomes a
    // pixel layer ("Background") that can be erased; the original file stays untouched.
    if (L && L.kind === "base" && !L.locked && T.tool === "erase" && T.eraser !== "magic" && doc.base.visible && fit) {
      var bimg = fit.querySelector(".sk-base"), at = doc.layers.indexOf(L);
      var B = addLayer(doc, "Background", true); B.image = true;
      doc.layers.splice(doc.layers.indexOf(B), 1); doc.layers.splice(at + 1, 0, B);
      B.canvas.getContext("2d").drawImage(bimg, 0, 0, doc.w, doc.h); B.canvas.className = "sk-layer"; fit.appendChild(B.canvas);
      doc.base.visible = false; doc.active = B.id; L = B; order(); panel();
    }
    if (!L || L.kind === "base" || L.locked) {
      // Paint goes on a paint layer: make one above the picture when needed.
      L = addLayer(doc, null); order(); fit.appendChild(L.canvas); L.canvas.className = "sk-layer"; order(); panel();
    }
    var magic = T.tool === "erase" && T.eraser === "magic", erase = T.tool === "erase" && !magic;
    var target = magic ? magicBuf : erase ? L.canvas : buf;
    if (target === buf || target === magicBuf) { target.width = doc.w; target.height = doc.h; }
    var ctx = target.getContext("2d");
    var kind = magic ? "hard" : erase ? T.eraser : T.brush;
    ctx._col = magic ? "rgba(232,72,72,1)" : erase ? "rgba(0,0,0,1)" : rgba(T.color, 1);
    ctx._col0 = magic ? "rgba(232,72,72,0)" : erase ? "rgba(0,0,0,0)" : rgba(T.color, 0);
    ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
    if (kind === "sketch" && !erase) { ctx._col = rgba(T.color, 1); ctx._tooth = toothFor(ctx, ctx._col); } else ctx._tooth = null;
    var tipB = !erase && !magic && TIPS[kind]; ctx._tipc = tipB ? tinted(tipB, rgba(T.color, 1)) : null;
    stroke = { L: L, ctx: ctx, target: target, kind: kind, erase: erase, magic: magic, before: L.canvas.getContext("2d").getImageData(0, 0, doc.w, doc.h),
               last: null, pos: null, left: 0, pen: e.pointerType === "pen" };
    // Dec 2026 (11th): Shift = straight line (Shift-drag from here, or Shift-click from where the last stroke ended)
    if (e.shiftKey && !magic) { stroke.straight = true; stroke.anchor = lastEnd ? lastEnd.slice() : point(e); }
    buf.style.opacity = magic ? 0 : T.opacity; magicBuf.style.opacity = magic ? 0.45 : 0;
    // A selection keeps the paint inside it.
    var sel = V().painter;
    if (sel.any && !magic) { try { var m = "url(" + sel.canvas.toDataURL() + ")"; buf.style.webkitMaskImage = buf.style.maskImage = m; buf.style.maskSize = buf.style.webkitMaskSize = "100% 100%"; } catch (x) {} }
    else buf.style.webkitMaskImage = buf.style.maskImage = "";
    strokeMove(e, true);
  }
  var lastEnd = null;
  function straightTo(p) {
    var s = stroke;
    if (s.erase) s.ctx.putImageData(s.before, 0, 0); else s.ctx.clearRect(0, 0, doc.w, doc.h);
    s.last = null; s.pos = null; s.left = 0; s.pr = null;
    strokeTo(s.anchor, 1, true); strokeTo(p, 1, false); s.end = p;
  }
  function strokeMove(e, first) {
    if (!stroke) return;
    var events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!events.length) events = [e];
    if (stroke.straight) { straightTo(point(e)); return; }
    events.forEach(function (ev) { strokeTo(point(ev), ev.pointerType === "pen" && T.pressure ? (ev.pressure || 0.5) : 1, first); first = false; });
  }
  function strokeTo(p, pr, first) {
    var s = stroke, size = T.sizes[s.magic ? "magic" : s.erase ? "erase" : "brush"];
    // Smoothing: the brush follows the pointer a little behind, like a lazy string.
    if (!s.pos || s.straight) s.pos = p.slice();
    else if (!s.magic) { var k = 1 - T.smooth * 0.85; s.pos[0] += (p[0] - s.pos[0]) * k; s.pos[1] += (p[1] - s.pos[1]) * k; }
    else s.pos = p.slice();
    var q = s.pos.slice();
    // Pen pressure, smoothed a little (raw tablet readings jitter).
    s.pr = s.pr == null ? pr : s.pr * 0.55 + pr * 0.45; pr = s.pr;
    // Like Photoshop: pressure drives size (down to 8% for the pencil) and, for the pencil, opacity.
    var rad = size / 2 * (s.kind === "sketch" ? 0.08 + 0.92 * pr : 0.35 + 0.65 * pr);
    var a = s.magic ? 1 : T.flow * (s.kind === "sketch" ? 0.18 + 0.82 * pr : 0.55 + 0.45 * pr) * (s.erase ? T.opacity : 1);
    var pencil = s.kind === "sketch" && !s.erase && !s.magic;
    var step = TIPS[s.kind] && !s.erase ? Math.max(0.6, rad * 2 * TIPS[s.kind].spacing) : Math.max(pencil ? 0.35 : 0.6, rad * (s.kind === "soft" ? 0.18 : pencil ? 0.22 : 0.3));
    var ctx = s.ctx;
    if (pencil) {
      // Shape dynamics: a slightly flattened tip that follows the stroke,
      // with a touch of size, angle and opacity jitter, on paper tooth.
      if (s.last) { var ddx = q[0] - s.last[0], ddy = q[1] - s.last[1]; if (ddx * ddx + ddy * ddy > 0.5) s.ang = Math.atan2(ddy, ddx); }
      // Dabs overlap about n times: each lays down only its share, so the
      // stroke ends at the set opacity and the paper grain stays visible.
      var n = Math.max(1, 2 * rad / step);
      var draw = function (x, y) {
        var r = Math.max(0.35, rad * (0.9 + 0.2 * Math.random()));
        ctx.globalAlpha = Math.max(0, Math.min(1, 1 - Math.pow(1 - Math.min(0.985, a * 1.15 * (0.9 + 0.1 * Math.random())), 1 / n)));
        ctx.fillStyle = r > 1.2 ? ctx._tooth : ctx._col;
        ctx.save(); ctx.translate(x, y); ctx.rotate((s.ang || 0) + (Math.random() - 0.5) * 0.5);
        ctx.scale(1, 0.72 + 0.2 * Math.random());
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.restore(); ctx.fill();
      };
      if (!s.last) { draw(q[0], q[1]); s.last = q; }
      else {
        var px = q[0] - s.last[0], py = q[1] - s.last[1], pd = Math.hypot(px, py), pt = s.left;
        while (pt <= pd) { var pf = pd ? pt / pd : 0; draw(s.last[0] + px * pf, s.last[1] + py * pf); pt += step; }
        s.left = pt - pd; s.last = q;
      }
      return;
    }
    if (s.kind === "sketch" && !s.erase && !s.magic) { ctx.save(); }
    if (!s.last) { dab(ctx, q[0], q[1], rad, a, s.kind); s.last = q; }
    else {
      var dx = q[0] - s.last[0], dy = q[1] - s.last[1], dist = Math.hypot(dx, dy), t = s.left;
      while (t <= dist) { var f = dist ? t / dist : 0; dab(ctx, s.last[0] + dx * f, s.last[1] + dy * f, rad, a, s.kind); t += step; }
      s.left = t - dist; s.last = q;
    }
    if (s.kind === "sketch" && !s.erase && !s.magic) {
      // Pencil grain: knock some tooth out of what was just laid down.
      ctx.restore();
    }
  }
  function strokeEnd() {
    var s = stroke; if (!s) return; stroke = null;
    lastEnd = (s.end || s.last || lastEnd || [0, 0]).slice();
    var Lc = s.L.canvas.getContext("2d");
    if (s.magic) { magicErase(); return; }
    if (!s.erase) {
      // What shows while drawing is what stays: no grain knocked out afterwards
      // (it made strokes go faded and speckled on release).
      var sel = V().painter;
      if (sel.any) { var g2 = buf.getContext("2d"); g2.globalCompositeOperation = "destination-in"; g2.globalAlpha = 1; g2.drawImage(sel.canvas, 0, 0, doc.w, doc.h); g2.globalCompositeOperation = "source-over"; }
      Lc.globalAlpha = T.opacity; Lc.globalCompositeOperation = "source-over"; Lc.drawImage(buf, 0, 0); Lc.globalAlpha = 1;
      buf.getContext("2d").clearRect(0, 0, doc.w, doc.h);
    } else {
      var sel2 = V().painter;
      if (sel2.any) {
        // Erasing respects the selection too: put back what was outside it.
        var keepOut = document.createElement("canvas"); keepOut.width = doc.w; keepOut.height = doc.h;
        var ko = keepOut.getContext("2d"); ko.putImageData(s.before, 0, 0); ko.globalCompositeOperation = "destination-out"; ko.drawImage(sel2.canvas, 0, 0, doc.w, doc.h);
        Lc.globalCompositeOperation = "source-over"; Lc.drawImage(keepOut, 0, 0);
      }
      Lc.globalCompositeOperation = "source-over";
    }
    doc.hist.push({ t: "px", L: s.L, before: s.before, after: Lc.getImageData(0, 0, doc.w, doc.h) }); if (doc.hist.length > 30) doc.hist.shift();
    doc.redo = [];
    thumbs(); V().render();
  }

  // The flattened visible picture at paint size (for the magic eraser).
  function flatten(d0) {
    var doc0 = doc; if (d0) doc = d0;
    try { return flat0(); } finally { doc = doc0; }
  }
  function flat0() {
    var c = document.createElement("canvas"); c.width = doc.w; c.height = doc.h;
    var ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, doc.w, doc.h);
    var base = fit && fit._doc === doc ? fit.querySelector(".sk-base") : doc.baseEl;
    doc.layers.forEach(function (L) {
      if (!shown(doc, L)) return;
      if (L.adj) { var t0 = document.createElement("canvas"); t0.width = doc.w; t0.height = doc.h; t0.getContext("2d").drawImage(c, 0, 0); ctx.save(); ctx.globalAlpha = L.opacity; ctx.filter = adjCss(L); ctx.drawImage(t0, 0, 0); ctx.restore(); return; }
      ctx.globalAlpha = L.opacity; ctx.globalCompositeOperation = L.blend === "normal" ? "source-over" : L.blend;
      ctx.drawImage(L.kind === "base" ? base : L.canvas, 0, 0, doc.w, doc.h);
    });
    return c;
  }
  function magicErase() {
    var mask = document.createElement("canvas"); mask.width = doc.w; mask.height = doc.h;
    var mc = mask.getContext("2d"); mc.fillStyle = "#000"; mc.fillRect(0, 0, doc.w, doc.h); mc.drawImage(magicBuf, 0, 0);
    var md = mc.getImageData(0, 0, doc.w, doc.h), any = false;
    for (var i = 0; i < md.data.length; i += 4) { var on = md.data[i] > 100 && md.data[i + 1] < 120; md.data[i] = md.data[i + 1] = md.data[i + 2] = on ? 255 : 0; md.data[i + 3] = 255; if (on) any = true; }
    if (!any) { magicBuf.getContext("2d").clearRect(0, 0, doc.w, doc.h); return; }
    mc.putImageData(md, 0, 0);
    var img = flatten().toDataURL("image/png"), m = mask.toDataURL("image/png");
    V().toast("Magic eraser: removing…");
    view.classList.add("sk-busy");
    V().api().studio_magic_erase(img, m).then(function (r) {
      view && view.classList.remove("sk-busy");
      magicBuf.getContext("2d").clearRect(0, 0, doc.w, doc.h);
      if (!r || r.error) { V().toast(r && r.error ? r.error : "The magic eraser didn't work this time."); return; }
      var im = new Image();
      im.onload = function () {
        var L = addLayer(doc, "Magic erase");
        // Magic results sit on top of everything they cover.
        doc.layers.splice(doc.layers.indexOf(L), 1); doc.layers.push(L);
        L.canvas.getContext("2d").drawImage(im, 0, 0, doc.w, doc.h);
        L.canvas.className = "sk-layer"; fit.appendChild(L.canvas); order(); panel(); thumbs(); V().render();
        V().toast("Erased · on its own layer “Magic erase”");
      };
      im.src = r.patch;
    });
  }

  // -------------------------------------------------------------------- undo

  function undo() {
    var h = doc && doc.hist.pop(); if (!h) return;
    if (h.t === "px") h.L.canvas.getContext("2d").putImageData(h.before, 0, 0);
    else if (h.t === "add") { doc.layers.splice(doc.layers.indexOf(h.L), 1); if (h.L.canvas.parentNode) h.L.canvas.remove(); if (doc.active === h.L.id) doc.active = doc.layers[Math.max(0, h.at - 1)].id; }
    else if (h.t === "del") { doc.layers.splice(h.at, 0, h.L); if (fit) fit.appendChild(h.L.canvas); doc.active = h.L.id; }
    doc.redo.push(h); order(); panel(); thumbs(); V().render();
  }
  function redo() {
    var h = doc && doc.redo.pop(); if (!h) return;
    if (h.t === "px") h.L.canvas.getContext("2d").putImageData(h.after, 0, 0);
    else if (h.t === "add") { doc.layers.splice(h.at, 0, h.L); if (fit) fit.appendChild(h.L.canvas); doc.active = h.L.id; }
    else if (h.t === "del") { doc.layers.splice(doc.layers.indexOf(h.L), 1); if (h.L.canvas.parentNode) h.L.canvas.remove(); }
    doc.hist.push(h); order(); panel(); thumbs(); V().render();
  }
  function deselect() { var p = V().painter; p.cancelPath(); p.clear(); }

  // -------------------------------------------------------------------- transform

  function bbox(L) {
    var c = L.canvas, d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (var y = 0; y < c.height; y += 2) for (var x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? null : [x0, y0, x1 + 2, y1 + 2];
  }
  function startTf() {
    var L = active();
    if (!L || L.kind === "base") { V().toast("Pick a paint layer to transform (the picture itself stays put)."); T.tool = "brush"; return; }
    var b = bbox(L); if (!b) { V().toast("That layer is empty."); T.tool = "brush"; return; }
    tf = { L: L, box: b, cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, tx: 0, ty: 0, s: 1, r: 0, fh: 1, fv: 1, mode: T.tfMode || "free" };
    if (MESH[tf.mode]) meshStart(); else drawTf();
  }
  function tfMatrix(t) { return "translate(" + t.tx + "px," + t.ty + "px) rotate(" + t.r + "rad) scale(" + t.s * t.fh + "," + t.s * t.fv + ")"; }
  function drawTf() {
    if (!tf || !fit) return;
    var k = fit.clientWidth / doc.w, L = tf.L;
    L.canvas.style.transformOrigin = (tf.cx / doc.w * 100) + "% " + (tf.cy / doc.h * 100) + "%";
    L.canvas.style.transform = "translate(" + tf.tx * k + "px," + tf.ty * k + "px) rotate(" + tf.r + "rad) scale(" + tf.s * tf.fh + "," + tf.s * tf.fv + ")";
    var box = fit.querySelector(".sk-tf");
    if (!box) { box = document.createElement("div"); box.className = "sk-tf"; box.innerHTML = '<i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i><span data-h="rot"></span>'; fit.appendChild(box);
      box.addEventListener("pointerdown", function (e) { if (e.target.getAttribute("data-h") && tf) { e.preventDefault(); e.stopPropagation(); tfDown(e); } }); }
    var w = (tf.box[2] - tf.box[0]) * k, h = (tf.box[3] - tf.box[1]) * k;
    box.style.left = tf.box[0] * k + "px"; box.style.top = tf.box[1] * k + "px"; box.style.width = w + "px"; box.style.height = h + "px";
    box.style.transformOrigin = (tf.cx - tf.box[0]) * k + "px " + (tf.cy - tf.box[1]) * k + "px";
    box.style.transform = "translate(" + tf.tx * k + "px," + tf.ty * k + "px) rotate(" + tf.r + "rad) scale(" + tf.s + ")";
    box.style.zIndex = 60; box.setAttribute("data-m", tf.mode || "free");
  }
  // Dec 2026: Distort (drag any corner), Perspective (corners move in mirrored pairs), Warp (a 3×3 grid).
  var MESH = { distort: 1, perspective: 1, warp: 1 }, N = 14;
  function meshStart() {
    var b = tf.box, L = tf.L;
    if (!tf.pts || tf.pts.mode !== tf.mode) {
      var gs = tf.mode === "warp" ? 3 : 2, pts = [];
      for (var j = 0; j < gs; j++) for (var i = 0; i < gs; i++) pts.push([b[0] + (b[2] - b[0]) * i / (gs - 1), b[1] + (b[3] - b[1]) * j / (gs - 1)]);
      tf.pts = pts; tf.pts.mode = tf.mode; tf.gs = gs;
    }
    if (!tf.src) { tf.src = document.createElement("canvas"); tf.src.width = doc.w; tf.src.height = doc.h; tf.src.getContext("2d").drawImage(L.canvas, 0, 0); }
    if (!tf.prev) { tf.prev = document.createElement("canvas"); tf.prev.width = doc.w; tf.prev.height = doc.h; tf.prev.className = "sk-layer sk-tfprev"; }
    L.canvas.style.transform = ""; L.canvas.style.visibility = "hidden";
    tf.prev.style.zIndex = L.canvas.style.zIndex; tf.prev.style.opacity = L.canvas.style.opacity; tf.prev.style.mixBlendMode = L.canvas.style.mixBlendMode;
    if (!tf.prev.parentNode) fit.appendChild(tf.prev);
    var old = fit.querySelector(".sk-tf"); if (old) old.remove();
    meshDraw(tf.prev.getContext("2d")); meshHandles();
  }
  // Where the point (u, v) of the box lands.
  function meshAt(u, v) {
    var P = tf.pts;
    if (tf.gs === 2) {
      if (tf.mode === "perspective" || tf.mode === "distort") { var H = tf.H || (tf.H = homog(P)); if (H) { var x = H[0] * u + H[1] * v + H[2], y = H[3] * u + H[4] * v + H[5], w = H[6] * u + H[7] * v + 1; return [x / w, y / w]; } }
      return [(1 - u) * (1 - v) * P[0][0] + u * (1 - v) * P[1][0] + (1 - u) * v * P[2][0] + u * v * P[3][0], (1 - u) * (1 - v) * P[0][1] + u * (1 - v) * P[1][1] + (1 - u) * v * P[2][1] + u * v * P[3][1]];
    }
    var bu = [(1 - u) * (1 - 2 * u), 4 * u * (1 - u), u * (2 * u - 1)], bv = [(1 - v) * (1 - 2 * v), 4 * v * (1 - v), v * (2 * v - 1)], x2 = 0, y2 = 0;
    for (var j = 0; j < 3; j++) for (var i = 0; i < 3; i++) { var k = bu[i] * bv[j]; x2 += k * P[j * 3 + i][0]; y2 += k * P[j * 3 + i][1]; }
    return [x2, y2];
  }
  // The unit square to four corners (tl, tr, bl, br): a projective map.
  function homog(P) {
    var x0 = P[0][0], y0 = P[0][1], x1 = P[1][0], y1 = P[1][1], x3 = P[2][0], y3 = P[2][1], x2 = P[3][0], y2 = P[3][1];
    var dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, den = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(den) < 1e-9) return null;
    var g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
    return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
  }
  function tri(ctx, img, s0, s1, s2, d0, d1, d2) {
    var den = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s2[0] - s0[0]) * (s1[1] - s0[1]); if (!den) return;
    var a = ((d1[0] - d0[0]) * (s2[1] - s0[1]) - (d2[0] - d0[0]) * (s1[1] - s0[1])) / den, b = ((d1[1] - d0[1]) * (s2[1] - s0[1]) - (d2[1] - d0[1]) * (s1[1] - s0[1])) / den;
    var c = ((d2[0] - d0[0]) * (s1[0] - s0[0]) - (d1[0] - d0[0]) * (s2[0] - s0[0])) / den, d = ((d2[1] - d0[1]) * (s1[0] - s0[0]) - (d1[1] - d0[1]) * (s2[0] - s0[0])) / den;
    var e = d0[0] - a * s0[0] - c * s0[1], f = d0[1] - b * s0[0] - d * s0[1];
    // grow the clip a hair so the seams between triangles don't show
    var mx = (d0[0] + d1[0] + d2[0]) / 3, my = (d0[1] + d1[1] + d2[1]) / 3, g = function (p) { var dx = p[0] - mx, dy = p[1] - my, l = Math.hypot(dx, dy) || 1; return [p[0] + dx / l * 0.7, p[1] + dy / l * 0.7]; };
    var q0 = g(d0), q1 = g(d1), q2 = g(d2);
    ctx.save(); ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.lineTo(q2[0], q2[1]); ctx.closePath(); ctx.clip();
    ctx.setTransform(a, b, c, d, e, f); ctx.drawImage(img, 0, 0); ctx.restore();
  }
  function meshDraw(ctx) {
    tf.H = null; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, doc.w, doc.h);
    var b = tf.box, W = b[2] - b[0], Hh = b[3] - b[1], src = [], dst = [];
    for (var j = 0; j <= N; j++) for (var i = 0; i <= N; i++) { src.push([b[0] + W * i / N, b[1] + Hh * j / N]); dst.push(meshAt(i / N, j / N)); }
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
      var p = y * (N + 1) + x, q = p + 1, r = p + N + 1, t = r + 1;
      tri(ctx, tf.src, src[p], src[q], src[r], dst[p], dst[q], dst[r]); tri(ctx, tf.src, src[q], src[t], src[r], dst[q], dst[t], dst[r]);
    }
  }
  function meshHandles() {
    var k = fit.clientWidth / doc.w, box = fit.querySelector(".sk-pins");
    if (!box) { box = document.createElement("div"); box.className = "sk-pins"; fit.appendChild(box);
      box.addEventListener("pointerdown", function (e) { var h = e.target.closest("[data-p]"); if (!h || !tf) return; e.preventDefault(); e.stopPropagation(); pinDrag(e, +h.getAttribute("data-p")); }); }
    var gs = tf.gs, lines = "", P = tf.pts;
    // the outline (and the warp grid), drawn through the mesh
    var path = function (pts) { return "M" + pts.map(function (p) { return (p[0] * k).toFixed(1) + " " + (p[1] * k).toFixed(1); }).join(" L"); };
    for (var g = 0; g <= 3; g++) { var row = [], col = []; for (var s2 = 0; s2 <= 20; s2++) { row.push(meshAt(s2 / 20, g / 3)); col.push(meshAt(g / 3, s2 / 20)); } if (tf.mode === "warp" || g === 0 || g === 3) lines += '<path d="' + path(row) + '"/><path d="' + path(col) + '"/>'; }
    box.innerHTML = '<svg width="' + fit.clientWidth + '" height="' + fit.clientHeight + '">' + lines + "</svg>" +
      P.map(function (p, i) { return '<i data-p="' + i + '" style="left:' + p[0] * k + "px;top:" + p[1] * k + 'px"></i>'; }).join("");
    box.style.zIndex = 60; void gs;
  }
  var meshRaf = 0;
  function pinDrag(e, i) {
    var p0 = point(e), start = tf.pts.map(function (p) { return p.slice(); });
    var mv = function (ev) {
      var q = point(ev), dx = q[0] - p0[0], dy = q[1] - p0[1];
      tf.pts[i] = [start[i][0] + dx, start[i][1] + dy];
      if (tf.mode === "perspective") {           // the partner across the nearer edge moves the opposite way
        var horiz = Math.abs(dx) >= Math.abs(dy), mate = horiz ? [2, 3, 0, 1][i] : [1, 0, 3, 2][i];
        tf.pts[i] = horiz ? [start[i][0] + dx, start[i][1]] : [start[i][0], start[i][1] + dy];
        tf.pts[mate] = horiz ? [start[mate][0] - dx, start[mate][1]] : [start[mate][0], start[mate][1] - dy];
      }
      if (!meshRaf) meshRaf = requestAnimationFrame(function () { meshRaf = 0; if (tf) { meshDraw(tf.prev.getContext("2d")); meshHandles(); } });
    };
    var up = function () { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); };
    document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
  }
  function meshEnd(keep) {
    var L = tf.L;
    if (keep) { var c = L.canvas, ctx = c.getContext("2d"), before = ctx.getImageData(0, 0, c.width, c.height);
      ctx.clearRect(0, 0, c.width, c.height); ctx.drawImage(tf.prev, 0, 0);
      doc.hist.push({ t: "px", L: L, before: before, after: ctx.getImageData(0, 0, c.width, c.height) }); doc.redo = []; }
    L.canvas.style.visibility = ""; if (tf.prev && tf.prev.parentNode) tf.prev.remove();
    var pins = fit && fit.querySelector(".sk-pins"); if (pins) pins.remove();
  }
  function setTfMode(m) {
    if (!tf) return; T.tfMode = m;
    if (m === tf.mode) return;
    if (MESH[tf.mode]) { var moved = tf.pts && JSON.stringify(tf.pts) !== JSON.stringify(tf.pts0 || null); meshEnd(true); tf = null; startTf0(m); void moved; return; }
    if (!MESH[tf.mode] && MESH[m] && (tf.tx || tf.ty || tf.r || tf.s !== 1 || tf.fh < 0 || tf.fv < 0)) { applyTf(); startTf0(m); return; }
    tf.mode = m;
    if (MESH[m]) meshStart(); else { var bx = fit.querySelector(".sk-tf"); if (bx) bx.setAttribute("data-m", m); drawTf(); }
    refreshBars();
  }
  function startTf0(m) { T.tfMode = m; startTf(); refreshBars(); }
  function tfAction(a) {
    if (!tf) return;
    if (a.indexOf("mode:") === 0) { setTfMode(a.slice(5)); return; }
    if (MESH[tf.mode]) {
      if (a === "reset") { tf.pts = null; meshStart(); }
      else if (a === "apply") { meshEnd(true); tf = null; thumbs(); V().render(); T.tool = "brush"; refreshBars(); }
      else if (a === "cancel") { meshEnd(false); tf = null; T.tool = "brush"; refreshBars(); }
      return;
    }
    if (a === "cancel") { cancelTf(); T.tool = "brush"; refreshBars(); return; }
    if (a === "fh") tf.fh *= -1; else if (a === "fv") tf.fv *= -1;
    else if (a === "reset") { tf.tx = tf.ty = tf.r = 0; tf.s = 1; tf.fh = tf.fv = 1; }
    else if (a === "apply") { applyTf(); T.tool = "brush"; refreshBars(); return; }
    drawTf();
  }
  function applyTf() {
    if (!tf) return;
    if (MESH[tf.mode]) { meshEnd(true); tf = null; thumbs(); V().render(); return; }
    var L = tf.L, c = L.canvas, old = document.createElement("canvas"); old.width = c.width; old.height = c.height; old.getContext("2d").drawImage(c, 0, 0);
    var before = c.getContext("2d").getImageData(0, 0, c.width, c.height), ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height); ctx.save();
    ctx.translate(tf.cx + tf.tx, tf.cy + tf.ty); ctx.rotate(tf.r); ctx.scale(tf.s * tf.fh, tf.s * tf.fv); ctx.translate(-tf.cx, -tf.cy);
    ctx.drawImage(old, 0, 0); ctx.restore();
    c.style.transform = ""; var box = fit && fit.querySelector(".sk-tf"); if (box) box.remove();
    doc.hist.push({ t: "px", L: L, before: before, after: ctx.getImageData(0, 0, c.width, c.height) }); doc.redo = [];
    tf = null; thumbs(); V().render();
  }
  function cancelTf() { if (!tf) return; if (MESH[tf.mode]) { meshEnd(false); tf = null; return; } tf.L.canvas.style.transform = ""; var box = fit && fit.querySelector(".sk-tf"); if (box) box.remove(); tf = null; }
  function tfDown(e) {
    var h = e.target.getAttribute && e.target.getAttribute("data-h"), p = point(e), k = scale();
    var start = { x: p[0], y: p[1], tx: tf.tx, ty: tf.ty, s: tf.s, r: tf.r, h: h };
    var cx = tf.cx + tf.tx, cy = tf.cy + tf.ty, d0 = Math.hypot(p[0] - cx, p[1] - cy) || 1, a0 = Math.atan2(p[1] - cy, p[0] - cx);
    var mv = function (ev) {
      var q = point(ev);
      if (tf.mode === "rotate" && h !== "rot") return;
      if (tf.mode === "scale" && h === "rot") return;
      if (!h) { tf.tx = start.tx + q[0] - start.x; tf.ty = start.ty + q[1] - start.y; }
      else if (h === "rot") { tf.r = start.r + Math.atan2(q[1] - cy, q[0] - cx) - a0; if (ev.shiftKey) tf.r = Math.round(tf.r / (Math.PI / 12)) * Math.PI / 12; }
      else tf.s = Math.max(0.05, start.s * Math.hypot(q[0] - cx, q[1] - cy) / d0);
      drawTf();
    };
    var up = function () { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); };
    document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
    void k;
  }

  // -------------------------------------------------------------------- pointer input

  function cursor() {
    if (!view) return;
    view.setAttribute("data-tool", T.tool);
    if (ring) ring.hidden = !(T.tool === "brush" || T.tool === "erase" || T.tool === "dodge");
  }
  function moveRing(e) {
    if (e) lastPtr = { clientX: e.clientX, clientY: e.clientY }; else e = lastPtr;
    if (!ring || ring.hidden || !view || !e || altOn) return;
    var r = view.getBoundingClientRect(), d = T.sizes[sizeKey()] / scale();
    ring.style.left = (e.clientX - r.left) + "px"; ring.style.top = (e.clientY - r.top) + "px";
    ring.style.width = ring.style.height = Math.max(4, d) + "px";
  }
  function wireCatcher() {
    var c = catcher;
    c.addEventListener("pointerdown", function (e) {
      if (e.button === 1 || window.VS.zoomSpace()) return;            // the view pans
      if (e.button === 2 && e.altKey && (T.tool === "brush" || T.tool === "erase" || T.tool === "dodge")) { e.preventDefault(); altSize(e); return; }
      if (e.button === 2) { e.preventDefault(); brushPop(e); return; }
      if (T.tool === "hand") return;
      e.preventDefault();
      var A0 = active();
      if (A0 && A0.three && /^(brush|erase|dodge|grad|shape|text)$/.test(T.tool)) { V().toast("This is the 3D layer: middle-drag turns the model. Add a layer (+) to paint on."); return; }
      var src = V().S.create.src;
      if (src && (src.live || src.frozen) && (T.tool === "brush" || T.tool === "erase" || T.tool === "tr")) { branch(); return; }
      if ((e.altKey && e.button === 0 && /^(brush|erase|dodge|grad|shape)$/.test(T.tool)) || T.tool === "pick") { setColor(sample.apply(null, point(e).map(Math.floor)), true); if (T.tool === "pick") setTool("brush"); return; }
      if (T.tool === "tr") { if (tf) tfDown(e); return; }
      if (isSel(T.tool)) { V().painter.pointerDown(e); return; }
      if (e.button !== 0) return;
      if (T.tool === "zoom") {            // click: in (Alt: out); drag left / right: smooth zoom out / in around where you pressed
        var vr = view.getBoundingClientRect(), ox = e.clientX - vr.left, oy = e.clientY - vr.top, lx = e.clientX, moved = false, alt = e.altKey;
        var zm = function (ev) { var dx = ev.clientX - lx; if (!moved && Math.abs(ev.clientX - e.clientX) < 3) return; moved = true; lx = ev.clientX; if (dx && V().zoomBy) V().zoomBy(Math.exp(dx * 0.01), ox, oy); };
        var zu = function () { document.removeEventListener("pointermove", zm); document.removeEventListener("pointerup", zu); if (!moved && V().zoomBy) V().zoomBy(alt ? 1 / 1.5 : 1.5, ox, oy); };
        document.addEventListener("pointermove", zm); document.addEventListener("pointerup", zu); return;
      }
      if (T.tool === "text") { textAt(e); return; }
      if (T.tool === "grad" || T.tool === "shape" || T.tool === "crop") { c.setPointerCapture(e.pointerId); dragStart(e); return; }
      if (T.tool === "dodge") { dodgeStart(e); c.setPointerCapture(e.pointerId); return; }
      c.setPointerCapture(e.pointerId); strokeStart(e);
    });
    c.addEventListener("pointermove", function (e) { moveRing(e); loupeAt(e); if (drg) { dragMove(e); return; } if (stroke) strokeMove(e); else if (isSel(T.tool)) V().painter.pointerMove(e); });
    c.addEventListener("pointerup", function (e) { if (drg) { dragEnd(e); return; } if (stroke) { var rs = stroke.restore; strokeEnd(); if (rs) Object.assign(T, rs); return; } else if (isSel(T.tool)) V().painter.pointerUp(e); });
    c.addEventListener("dblclick", function (e) { if (isSel(T.tool)) V().painter.dblclick(e); });
    c.addEventListener("pointerenter", function (e) { cursor(); moveRing(e); });
    c.addEventListener("pointerleave", function () { if (ring) ring.hidden = true; if (loupe) loupe.hidden = true; });
    c.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  }
  // Dec 2026, like Photoshop: right-click opens the brushes; Alt + right-drag: left/right size, up/down hardness.
  function brushPop(e) {
    var tips = Object.keys(TIPS).map(function (k) { return TIPS[k]; });
    var row = function (k, label, pv) { return '<button type="button" class="it' + (T.brush === k && T.tool === "brush" ? " on" : "") + '" data-p="b:' + k + '"><span>' + label + "</span>" + (pv ? '<img src="' + pv + '" alt="" style="width:110px;height:18px;object-fit:contain;margin-left:auto">' : "") + "</button>"; };
    var html = '<div class="ttl">Size <b id="sk-pz">' + T.sizes.brush + ' px</b></div><div style="padding:0 12px 8px"><input type="range" min="1" max="300" value="' + T.sizes.brush + '" id="sk-pzr" style="width:100%"></div>' +
      '<div class="ttl">Hardness <b id="sk-ph">' + Math.round(100 * (T.hardness == null ? (T.brush === "soft" ? 0 : 1) : T.hardness)) + '%</b></div><div style="padding:0 12px 8px"><input type="range" min="0" max="100" value="' + Math.round(100 * (T.hardness == null ? (T.brush === "soft" ? 0 : 1) : T.hardness)) + '" id="sk-phr" style="width:100%"></div><hr>' +
      row("sketch", "Pencil (sketching)") + row("hard", "Hard round") + row("soft", "Soft round") + tips.map(function (t) { return row(t.id, V().esc(t.name), t.preview); }).join("");
    var a = document.createElement("span"); a.style.cssText = "position:fixed;left:" + e.clientX + "px;top:" + e.clientY + "px;width:1px;height:1px"; document.body.appendChild(a);
    V().pop(a, html, function (v) { if (v.indexOf("b:") === 0) { var k = v.slice(2); if (TIPS[k] && T.brush !== k) { T.sizes.brush = Math.max(2, Math.min(300, Math.round(TIPS[k].size))); keep("sizes", T.sizes); } T.brush = k; keep("brush", k); T.hardness = null; setTool("brush"); } });
    setTimeout(function () { a.remove();
      var r1 = document.getElementById("sk-pzr"), r2 = document.getElementById("sk-phr");
      if (r1) r1.addEventListener("input", function () { T.sizes.brush = +r1.value; keep("sizes", T.sizes); document.getElementById("sk-pz").textContent = r1.value + " px"; updateSizeUI(); });
      if (r2) r2.addEventListener("input", function () { T.hardness = +r2.value / 100; document.getElementById("sk-ph").textContent = r2.value + "%"; });
    }, 0);
  }
  // Tools with more than one kind open their choices as soon as the pointer is over them.
  var GROUPS = {
    b: { k: "brush", items: function () { return [["sketch", "pencil", "Pencil (sketching)"], ["soft", "soft", "Soft round"], ["hard", "hard", "Hard round"]]; }, on: function () { return T.brush; }, set: function (v) { T.brush = v; keep("brush", v); T.hardness = null; setTool("brush"); } },
    e: { k: "erase", items: function () { return [["soft", "soft", "Soft eraser"], ["hard", "hard", "Hard eraser"], ["magic", "magic", "Magic eraser (AI)"]]; }, on: function () { return T.eraser; }, set: function (v) { T.eraser = v; keep("eraser", v); setTool("erase"); if (v === "magic" && V().api().studio_magic_warm) V().api().studio_magic_warm(); } },
    l: { k: "sel", items: function () { return [["lasso", "lasso", "Lasso", "L"], ["poly", "poly", "Polygonal lasso", "Shift L"], ["rect", "rect", "Rectangle", "M"], ["pen", "pen", "Pen (curves)", "P"], ["object", "object", "Object select (AI)", "W"]]; }, on: function () { return T.selTool; }, set: function (v) { setTool(v); } },
    o: { k: "dodge", items: function () { return [["dodge", "dodge", "Dodge (lighter)"], ["burn", "burn", "Burn (darker)"]]; }, on: function () { return T.dodgeKind || "dodge"; }, set: function (v) { T.dodgeKind = v; setTool("dodge"); } },
    u: { k: "shape", items: function () { return [["rect", "sh_rect", "Rectangle"], ["ellipse", "sh_ell", "Ellipse"], ["line", "sh_line", "Line"]]; }, on: function () { return T.shapeKind || "rect"; }, set: function (v) { T.shapeKind = v; setTool("shape"); } }
  };
  var KEYOF = { brush: "b", erase: "e", sel: "l", dodge: "o", shape: "u" };
  function cycle(k) { var g = GROUPS[k], it = g.items(), i = it.map(function (x) { return x[0]; }).indexOf(g.on()); g.set(it[(i + 1) % it.length][0]); }
  var fly = null, flyT = 0;
  function flyOpen(btn) {
    var k = KEYOF[btn.getAttribute("data-k")]; if (!k) return;
    clearTimeout(flyT); var g = GROUPS[k];
    if (!fly) { fly = document.createElement("div"); fly.className = "sk-fly"; document.body.appendChild(fly);
      fly.addEventListener("mouseenter", function () { clearTimeout(flyT); }); fly.addEventListener("mouseleave", flyLater);
      fly.addEventListener("click", function (e) { var b = e.target.closest("[data-fv]"); if (!b) return; GROUPS[fly.getAttribute("data-g")].set(b.getAttribute("data-fv")); flyClose(); }); }
    fly.setAttribute("data-g", k);
    var cur = g.on(), key = k.toUpperCase();
    fly.innerHTML = g.items().map(function (x) { return '<button type="button" data-fv="' + x[0] + '"' + (x[0] === cur ? ' class="on"' : "") + ">" + ic(x[1], 18) + "<span>" + x[2] + "</span><kbd>" + (x[3] || key) + "</kbd></button>"; }).join("");
    var r = btn.getBoundingClientRect(); fly.style.left = r.right + 8 + "px"; fly.style.top = Math.max(8, r.top - 4) + "px"; fly.hidden = false;
  }
  function flyLater() { clearTimeout(flyT); flyT = setTimeout(flyClose, 220); }
  function flyClose() { if (fly) fly.hidden = true; }
  var altOn = false;
  function altSize(e) {
    altOn = true;
    var k = sizeKey(), s0 = T.sizes[k], h0 = T.hardness == null ? (T.brush === "soft" ? 0 : 1) : T.hardness, x0 = e.clientX, y0 = e.clientY, sc = scale();
    var lab = document.createElement("div"); lab.className = "sk-altlab"; view.appendChild(lab);
    var vr = view.getBoundingClientRect(); ring.hidden = false; ring.style.left = (x0 - vr.left) + "px"; ring.style.top = (y0 - vr.top) + "px";
    var mv = function (ev) {
      T.sizes[k] = Math.max(1, Math.min(300, Math.round(s0 + (ev.clientX - x0) * sc)));
      T.hardness = Math.max(0, Math.min(1, h0 - (ev.clientY - y0) / 200));
      var d = Math.max(4, T.sizes[k] / sc); ring.style.width = ring.style.height = d + "px";
      ring.style.background = "radial-gradient(circle,rgba(109,93,245,.35) " + Math.round(T.hardness * 100) + "%,transparent 72%)";
      lab.style.left = (x0 - vr.left + d / 2 + 10) + "px"; lab.style.top = (y0 - vr.top - 10) + "px";
      lab.textContent = T.sizes[k] + " px · hardness " + Math.round(T.hardness * 100) + "%";
    };
    var up = function () { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); lab.remove(); ring.style.background = ""; altOn = false; keep("sizes", T.sizes); updateSizeUI(); };
    mv(e); document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
  }
  // A Live picture is Photoshop's: drawing on it starts a new sketch from a frozen copy.
  var branching = false;
  function branch(then) {
    if (branching) return; branching = true;
    var S = V().S, src = S.create.src;
    V().toast("Starting a sketch from Live…");
    V().api().studio_freeze(src.path, src.name).then(function (info) {
      branching = false;
      if (!info) { V().toast("Couldn't copy the Live picture."); return; }
      var t = window.VSBoard && window.VSBoard.addFrom(info, "live");
      S.create.source = "image"; V().setImage(S.create, "src", info); if (t) S.boardFrom = t.id;
      V().toast("New sketch from Live · Photoshop stays as it is");
      if (then) then(info);
    });
  }

  // -------------------------------------------------------------------- Dec 2026: gradient, shapes, crop, dodge/burn, text
  var drg = null, cropR = null, ov = null, textOpen = false;
  function overlay() { if (!ov) { ov = document.createElement("canvas"); ov.className = "sk-layer sk-ov"; } ov.width = doc.w; ov.height = doc.h; ov.style.zIndex = 900; if (ov.parentNode !== fit) fit.appendChild(ov); return ov.getContext("2d"); }
  function newLayerOnTop(name) { var L = addLayer(doc, name); L.canvas.className = "sk-layer"; fit.appendChild(L.canvas); order(); panel(); return L; }
  function inSel(ctx) { var P = V().painter; if (P && P.any) { ctx.globalCompositeOperation = "destination-in"; ctx.drawImage(P.canvas, 0, 0, doc.w, doc.h); ctx.globalCompositeOperation = "source-over"; } }
  function dragStart(e) { var p = point(e); drg = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] }; dragMove(e); }
  function shapeBox(d, sh) { var x = d.x1, y = d.y1; if (sh) { var m = Math.max(Math.abs(x - d.x0), Math.abs(y - d.y0)); x = d.x0 + m * Math.sign(x - d.x0 || 1); y = d.y0 + m * Math.sign(y - d.y0 || 1); } return [d.x0, d.y0, x, y]; }
  function paintDrag(ctx, d, shift) {
    ctx.clearRect(0, 0, doc.w, doc.h);
    if (T.tool === "grad") {
      var to = T.gradTo === "white" ? "#ffffff" : rgba(T.color, 0), r = Math.hypot(d.x1 - d.x0, d.y1 - d.y0), g = T.gradKind === "radial" ? ctx.createRadialGradient(d.x0, d.y0, 0, d.x0, d.y0, Math.max(1, r)) : ctx.createLinearGradient(d.x0, d.y0, d.x1, d.y1);
      g.addColorStop(0, rgba(T.color, 1)); g.addColorStop(1, to); ctx.fillStyle = g; ctx.fillRect(0, 0, doc.w, doc.h); inSel(ctx);
    } else if (T.tool === "shape") {
      var b = shapeBox(d, shift); ctx.fillStyle = ctx.strokeStyle = T.color; ctx.lineWidth = Math.max(1, T.sizes.brush); ctx.lineCap = "round"; ctx.beginPath();
      if (T.shapeKind === "line") { ctx.moveTo(b[0], b[1]); ctx.lineTo(b[2], b[3]); ctx.stroke(); return; }
      if (T.shapeKind === "ellipse") ctx.ellipse((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, Math.abs(b[2] - b[0]) / 2, Math.abs(b[3] - b[1]) / 2, 0, 0, Math.PI * 2);
      else ctx.rect(Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.abs(b[2] - b[0]), Math.abs(b[3] - b[1]));
      if (T.shapeFill === false) ctx.stroke(); else ctx.fill();
    } else if (T.tool === "crop") {
      var c = [Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0)];
      ctx.fillStyle = "rgba(14,16,32,.55)"; ctx.fillRect(0, 0, doc.w, doc.h); ctx.clearRect(c[0], c[1], c[2], c[3]);
      ctx.strokeStyle = "#fff"; ctx.lineWidth = Math.max(1, doc.w / 800); ctx.strokeRect(c[0], c[1], c[2], c[3]);
      ctx.globalAlpha = 0.5; ctx.beginPath(); for (var i = 1; i < 3; i++) { ctx.moveTo(c[0] + c[2] * i / 3, c[1]); ctx.lineTo(c[0] + c[2] * i / 3, c[1] + c[3]); ctx.moveTo(c[0], c[1] + c[3] * i / 3); ctx.lineTo(c[0] + c[2], c[1] + c[3] * i / 3); } ctx.stroke(); ctx.globalAlpha = 1;
    }
  }
  var dragRaf = 0;
  function dragMove(e) { var p = point(e); drg.x1 = Math.max(0, Math.min(doc.w, p[0])); drg.y1 = Math.max(0, Math.min(doc.h, p[1])); var sh = e.shiftKey;
    if (!dragRaf) dragRaf = requestAnimationFrame(function () { dragRaf = 0; if (drg) paintDrag(overlay(), drg, sh); }); }
  function dragEnd(e) {
    var d = drg; drg = null; if (!d) return;
    if (Math.hypot(d.x1 - d.x0, d.y1 - d.y0) < 3) { if (T.tool !== "crop" && ov) ov.remove(); return; }
    if (T.tool === "crop") { cropR = [Math.round(Math.min(d.x0, d.x1)), Math.round(Math.min(d.y0, d.y1)), Math.round(Math.abs(d.x1 - d.x0)), Math.round(Math.abs(d.y1 - d.y0))]; refreshBars(); return; }
    var L = newLayerOnTop(T.tool === "grad" ? "Gradient" : { rect: "Rectangle", ellipse: "Ellipse", line: "Line" }[T.shapeKind || "rect"]);
    paintDrag(L.canvas.getContext("2d"), d, e.shiftKey);
    if (ov) ov.remove(); thumbs(); V().render();
  }
  function cropCancel() { cropR = null; if (ov) ov.remove(); refreshBars(); }
  // Crop: every layer cut to the box; the picture becomes a new file next to the sketches.
  function cropApply() {
    if (!cropR) return;
    var r = cropR, src = V().S.create.src, base = fit.querySelector(".sk-base"), sx = (base.naturalWidth || doc.w) / doc.w;
    var cut = function (img, k) { var c = document.createElement("canvas"); c.width = Math.round(r[2] * k); c.height = Math.round(r[3] * k); c.getContext("2d").drawImage(img, r[0] * k, r[1] * k, r[2] * k, r[3] * k, 0, 0, c.width, c.height); return c; };
    var baseC = cut(base, sx), stem = (src.name || "picture").replace(/\.[^.]+$/, "");
    var rest = doc.layers.filter(function (L) { return L.kind !== "base" && hasPaint(L) && !L.adj; }).map(function (L) { var g = gOf(doc, L);
      return { url: cut(L.canvas, 1).toDataURL("image/png"), name: L.name, opacity: L.opacity, visible: L.visible, blend: L.blend, group: g ? g.name : "" }; });
    var groups = []; rest.forEach(function (l) { if (l.group && groups.indexOf(l.group) < 0) groups.push(l.group); });
    cropR = null; if (ov) ov.remove(); T.tool = "brush"; refreshBars();
    V().api().studio_save_layer(baseC.toDataURL("image/png"), stem + " · cropped").then(function (info) {
      if (!info) { V().toast("Couldn't crop"); return; }
      V().setImage(V().S.create, "src", info);
      setTimeout(function () { importLayers(V().S.create.src, rest, groups); }, 60);
      V().toast("Cropped to " + info.w + " × " + info.h);
    });
  }
  // Dodge & burn: white or black on a soft-light layer above the picture (the classic, non-destructive way).
  function dodgeStart(e) {
    var L = doc.layers.filter(function (x) { return x.dodge; })[0];
    if (!L) { L = newLayerOnTop("Dodge & burn"); L.blend = "soft-light"; L.dodge = true; order(); panel(); }
    doc.active = L.id; order();
    var rs = { color: T.color, brush: T.brush, opacity: T.opacity, tool: "dodge" };
    T.color = T.dodgeKind === "burn" ? "#000000" : "#ffffff"; T.brush = "soft"; T.opacity = T.exposure == null ? 0.25 : T.exposure; T.tool = "brush";
    strokeStart(e); if (stroke) stroke.restore = rs; else Object.assign(T, rs);
  }
  // Text: type in place; it becomes its own layer.
  function textAt(e) {
    var p = point(e), k = fit.clientWidth / doc.w, size = T.textSize || 64, font = T.textFont || "Inter";
    var ed = document.createElement("div"); ed.className = "sk-text"; ed.contentEditable = "true";
    ed.style.left = p[0] * k + "px"; ed.style.top = p[1] * k + "px"; ed.style.fontSize = size * k + "px"; ed.style.fontFamily = "'" + font + "'"; ed.style.color = T.color;
    fit.appendChild(ed); ed.focus(); setTimeout(function () { ed.focus(); }, 0); textOpen = true;
    var done = false, place = function () {
      if (done) return; done = true; textOpen = false; var t = ed.innerText.replace(/\n$/, ""); ed.remove(); document.removeEventListener("pointerdown", outside, true);
      if (!t.trim()) return;
      var L = newLayerOnTop(t.split("\n")[0].slice(0, 24) || "Text"), g = L.canvas.getContext("2d");
      g.fillStyle = T.color; g.font = size + "px '" + font + "'"; g.textBaseline = "top";
      t.split("\n").forEach(function (line, i) { g.fillText(line, p[0], p[1] + i * size * 1.2); });
      thumbs(); V().render();
    };
    var outside = function (ev) { if (ev.target !== ed && !ed.contains(ev.target)) { place(); if (ev.target.closest && ev.target.closest(".sk-catch")) { ev.stopPropagation(); ev.preventDefault(); } } };
    setTimeout(function () { document.addEventListener("pointerdown", outside, true); }, 0);
    ed.addEventListener("keydown", function (ev) { ev.stopPropagation(); if (ev.key === "Escape") { done = true; textOpen = false; ed.remove(); document.removeEventListener("pointerdown", outside, true); } if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); place(); } });
  }

  function key(e) {
    if (!doc || !view) return false;
    if (textOpen || (document.activeElement && document.activeElement.isContentEditable)) return false;
    var k = e.key.toLowerCase();
    // Dec 2026: while a pen path or a warp is open, Ctrl/Cmd Z steps back inside it (one point / one drag)
    if ((e.ctrlKey || e.metaKey) && k === "z" && !e.shiftKey && isSel(T.tool) && V().painter.stepBack && V().painter.stepBack()) { e.preventDefault(); return true; }
    if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return true; }
    if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); redo(); return true; }
    if ((e.ctrlKey || e.metaKey) && k === "d") { e.preventDefault(); deselect(); return true; }
    if (tf && e.key === "Enter") { e.preventDefault(); tfAction("apply"); return true; }
    if (tf && e.key === "Escape") { cancelTf(); T.tool = "brush"; refreshBars(); return true; }
    if (isSel(T.tool) && V().painter.key(e)) return true;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === "[" || e.key === "]") {
      var sk = sizeKey(), cur = T.sizes[sk], step = Math.max(1, Math.round(cur * 0.1));
      T.sizes[sk] = Math.max(1, Math.min(300, cur + (e.key === "]" ? step : -step)));
      keep("sizes", T.sizes); updateSizeUI(); moveRing(); return true;
    }
    if (cropR && e.key === "Enter") { e.preventDefault(); cropApply(); return true; }
    if (cropR && e.key === "Escape") { cropCancel(); return true; }
    // Photoshop's keys; Shift + the key steps through the tools in that group.
    var map = { b: "brush", e: "erase", i: "pick", v: "tr", l: "lasso", m: "rect", p: "pen", w: "object", c: "crop", g: "grad", o: "dodge", t: "text", u: "shape", z: "zoom", h: "hand" };
    if (e.shiftKey && GROUPS[k]) { cycle(k); return true; }
    if (map[k]) { setTool(map[k]); return true; }
    return false;
  }

  // -------------------------------------------------------------------- the layers panel

  var BLENDS = [["normal", "Normal"], ["multiply", "Multiply"], ["screen", "Screen"], ["overlay", "Overlay"], ["darken", "Darken"], ["lighten", "Lighten"]];
  function thumbs() {
    scheduleSave();
    if (!view) return;
    document.querySelectorAll("#sk-panel canvas[data-th]").forEach(function (t) {
      var L = byId(doc, t.getAttribute("data-th")); if (!L || !L.canvas) return;
      var g = t.getContext("2d"); g.clearRect(0, 0, t.width, t.height); g.drawImage(L.canvas, 0, 0, t.width, t.height);
    });
  }
  function panel() {
    var el = view && document.getElementById("sk-panel"); if (!el) return;
    var base = fit.querySelector(".sk-base");
    doc.groups = doc.groups || {};
    var seen = {}, rows = doc.layers.slice().reverse().map(function (L) {
      var g = gOf(doc, L), head = "";
      if (g && !seen[L.group]) { seen[L.group] = 1;
        head = '<div class="row grp' + (g.visible === false ? " off" : "") + '" data-g="' + L.group + '"><span class="g">' + (g.open === false ? "▸" : "▾") + '</span>' +
          '<button type="button" class="e" data-a="geye" title="Show / hide the group">' + ic(g.visible === false ? "eyeoff" : "eye", 15) + '</button><span class="t gi">▤</span><span class="n"><b data-a="gname">' + V().esc(g.name) + "</b><small>Group</small></span>" +
          '<button type="button" class="m" data-a="ungroup" title="Ungroup">✕</button></div>'; }
      if (g && g.open === false) return head;
      return head + layerRow(L, !!g);
    }).join("");
    function layerRow(L, inG) {
      var th = L.kind === "base" ? '<img src="' + base.getAttribute("src") + '" alt="">' : '<canvas data-th="' + L.id + '" width="88" height="' + Math.round(88 * doc.h / doc.w) + '"></canvas>';
      var th0 = L.adj ? '<span class="adj">◐</span>' : th;
      return '<div class="row' + (inG ? " ing" : "") + (L.id === doc.active ? " on" : "") + (L.visible ? "" : " off") + '" data-l="' + L.id + '">' +
        '<span class="g" data-a="drag" title="Drag to reorder">⋮⋮</span>' +
        '<button type="button" class="e" data-a="eye" title="Show / hide">' + ic(L.visible ? "eye" : "eyeoff", 15) + "</button>" +
        '<span class="t">' + th0 + (L.locked ? '<i class="lk">' + ic("lock", 10) + "</i>" : "") + "</span>" +
        '<span class="n"><b data-a="name">' + V().esc(L.name) + "</b><small>" + (L.three ? "3D · live · " : "") + Math.round(L.opacity * 100) + "% · " + (BLENDS.filter(function (x) { return x[0] === L.blend; })[0] || BLENDS[0])[1] + "</small>" +
        '<span class="op" data-a="op" title="Drag across to change opacity"><u style="width:' + L.opacity * 100 + '%"></u></span></span>' +
        '<button type="button" class="m" data-a="menu" title="More">' + ic("dots", 15) + "</button></div>";
    }
    el.innerHTML = '<div class="hd">' + ic("layers", 15) + "<span>Layers</span>" +
      '<button type="button" class="plus" data-a="add" title="New layer">+</button></div>' + rows +
      '<div class="ft">' + [["add", "New layer (Ctrl Shift N)", "New", '<path d="M12 5v14M5 12h14"/>'],
        ["mask", "Mask: hide this layer outside the selection", "Mask", '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.5" fill="#3b4050"/>'],
        ["adjm", "Fill or adjustment layer", "Adjust", '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="#3b4050"/>'],
        ["group", "Group (Ctrl G)", "Group", '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'],
        ["add3d", "Add a 3D model (GLB, FBX, OBJ, STL, Blend)", "3D", '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>'],
        ["merge", "Merge down (Ctrl E)", "Merge", '<path d="M12 4v10M8 10l4 4 4-4"/><path d="M5 19h14"/>'],
        ["del", "Delete layer (Del)", "Delete", '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>']].map(function (b) {
          return '<button type="button" data-a="' + b[0] + '" title="' + b[1] + '"><svg viewBox="0 0 24 24">' + b[3] + "</svg>" + b[2] + "</button>"; }).join("") + "</div>";
    el.classList.toggle("open", !T.folded || el.matches(":hover") || !!el.closest("#c-layers"));
    thumbs();
    if (!el._w) wirePanel(el);
  }
  function wirePanel(el) {
    el._w = 1;
    el.addEventListener("mouseenter", function () { el.classList.add("open"); });
    el.addEventListener("mouseleave", function () { if (el.closest("#c-layers")) return; if (T.folded && !el.querySelector(".n b[contenteditable]")) el.classList.remove("open"); });
    el.addEventListener("click", function (e) {
      var a = e.target.closest("[data-a]"), row = e.target.closest("[data-l]");
      var L = row && byId(doc, row.getAttribute("data-l")), act = a && a.getAttribute("data-a");
      if (act === "pin") { T.folded = !T.folded; keep("layersPinned", !T.folded); panel(); return; }
      if (act === "add") { var n = addLayer(doc); n.canvas.className = "sk-layer"; fit.appendChild(n.canvas); order(); panel(); return; }
      if (act === "merge") { mergeDown(active()); return; }
      if (act === "del") { delLayer(active()); order(); panel(); V().render(); return; }
      if (act === "group") { groupActive(); return; }
      if (act === "adjm") { adjMenu(a); return; }
      if (act === "mask") { maskActive(); return; }
      if (act === "add3d") { add3d(); return; }
      var grow = e.target.closest("[data-g]");
      if (grow) { var G = doc.groups[grow.getAttribute("data-g")];
        if (act === "geye") G.visible = G.visible === false; else if (act === "ungroup") { var gid = grow.getAttribute("data-g"); doc.layers.forEach(function (x) { if (x.group === gid) x.group = ""; }); delete doc.groups[gid]; }
        else if (act !== "gname") G.open = G.open === false;
        order(); panel(); V().render(); scheduleSave(); return; }
      if (!L) return;
      if (act === "eye") { L.visible = !L.visible; order(); panel(); V().render(); return; }
      if (act === "menu") { layerMenu(L, a); return; }
      if (act === "op" || act === "drag") return;
      doc.active = L.id; order(); panel();
    });
    // Right-click any layer: its menu (with Send to board).
    el.addEventListener("contextmenu", function (e) {
      var row = e.target.closest("[data-l]"); if (!row) return;
      e.preventDefault();
      var L = byId(doc, row.getAttribute("data-l")); if (L) layerMenu(L, row.querySelector("[data-a=menu]") || row);
    });
    el.addEventListener("dblclick", function (e) {
      var b = e.target.closest("[data-a=name]"), row = e.target.closest("[data-l]"); if (!b || !row) return;
      rename(byId(doc, row.getAttribute("data-l")), b);
    });
    el.addEventListener("pointerdown", function (e) {
      var a = e.target.closest("[data-a]"), row = e.target.closest("[data-l]"); if (!a || !row) return;
      var L = byId(doc, row.getAttribute("data-l")), act = a.getAttribute("data-a");
      if (act === "op") {
        var bar = a, set = function (ev) { var r = bar.getBoundingClientRect(); L.opacity = Math.round(100 * Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width))) / 100; bar.querySelector("u").style.width = L.opacity * 100 + "%"; row.querySelector("small").textContent = Math.round(L.opacity * 100) + "% · " + (BLENDS.filter(function (x) { return x[0] === L.blend; })[0] || BLENDS[0])[1]; order(); };
        set(e); bar.setPointerCapture(e.pointerId);
        var mv = function (ev) { set(ev); }, up = function () { bar.removeEventListener("pointermove", mv); bar.removeEventListener("pointerup", up); V().render(); };
        bar.addEventListener("pointermove", mv); bar.addEventListener("pointerup", up);
      } else if (act === "drag") {
        e.preventDefault(); row.classList.add("dragging");
        var rows = [].slice.call(el.querySelectorAll(".row"));
        var mv2 = function (ev) {
          rows.forEach(function (r) { r.classList.remove("drop-above", "drop-below"); });
          var over = rows.filter(function (r) { var b = r.getBoundingClientRect(); return ev.clientY >= b.top && ev.clientY < b.bottom; })[0];
          if (over && over !== row) { var b2 = over.getBoundingClientRect(); over.classList.add(ev.clientY < b2.top + b2.height / 2 ? "drop-above" : "drop-below"); }
        };
        var up2 = function (ev) {
          document.removeEventListener("pointermove", mv2); document.removeEventListener("pointerup", up2);
          var over = rows.filter(function (r) { return r.classList.contains("drop-above") || r.classList.contains("drop-below"); })[0];
          if (over) {
            var O = byId(doc, over.getAttribute("data-l")), above = over.classList.contains("drop-above");
            doc.layers.splice(doc.layers.indexOf(L), 1);
            var at = doc.layers.indexOf(O) + (above ? 1 : 0);      // the panel lists top first
            doc.layers.splice(Math.max(0, at), 0, L);
          }
          order(); panel(); V().render(); void ev;
        };
        document.addEventListener("pointermove", mv2); document.addEventListener("pointerup", up2);
      }
    });
  }
  // Dec 2026: a 3D model as a live layer (drawn by layer3d.js)
  function add3d() {
    var api = V().api(); if (!api || !api.studio_model_pick) return;
    api.studio_model_pick().then(add3dFrom);
  }
  function add3dFrom(r) {
    if (!r) return;
    if (r.error) { V().toast(r.error); return; }
    if (!doc || !fit) { V().toast("Open a picture in Focus view first, then add the 3D model."); return; }
    var L = addLayer(doc, "3D · " + r.name); L.three = { model: r.path, name: r.name };
    L.canvas.className = "sk-layer"; fit.appendChild(L.canvas); order(); panel();
    if (window.VS3L) window.VS3L.attach(L);
  }
  function groupActive() {
    var L = active(); if (!L || L.kind === "base") { V().toast("Pick a paint layer to group"); return; }
    doc.groups = doc.groups || {}; var id = "G" + Date.now().toString(36), n = Object.keys(doc.groups).length + 1;
    doc.groups[id] = { name: "Group " + n, open: true, visible: true };
    var old = L.group; doc.layers.forEach(function (x) { if (x === L || (old && x.group === old)) x.group = id; });
    order(); panel(); scheduleSave();
  }
  function adjMenu(anchor) {
    V().pop(anchor, '<button type="button" class="it" data-p="fill"><span>Solid colour fill</span></button><hr>' +
      '<button type="button" class="it" data-p="bc"><span>Brightness / Contrast</span></button><button type="button" class="it" data-p="hs"><span>Hue / Saturation</span></button>', function (v) {
      if (v === "fill") { var n = addLayer(doc, "Colour fill"); var g = n.canvas.getContext("2d"); g.fillStyle = T.color; g.fillRect(0, 0, doc.w, doc.h); n.canvas.className = "sk-layer"; fit.appendChild(n.canvas); }
      else { var m = addLayer(doc, v === "bc" ? "Brightness / Contrast" : "Hue / Saturation"); m.adj = { b: 0, c: 0, h: 0, s: 0, kind: v }; m.canvas.className = "sk-layer sk-adj"; fit.appendChild(m.canvas); setTimeout(function () { adjEdit(m); }, 30); }
      order(); panel(); thumbs(); V().render();
    }, "right");
  }
  function adjEdit(L) {
    var k = L.adj.kind === "hs" ? [["h", "Hue", -180, 180], ["s", "Saturation", -100, 100]] : [["b", "Brightness", -100, 100], ["c", "Contrast", -100, 100]];
    var row = document.querySelector('#sk-panel [data-l="' + L.id + '"]') || document.getElementById("sk-panel");
    V().pop(row, '<div class="sk-adjp">' + k.map(function (x) { return '<label>' + x[1] + '<input type="range" min="' + x[2] + '" max="' + x[3] + '" value="' + (L.adj[x[0]] || 0) + '" data-adj="' + x[0] + '"></label>'; }).join("") + "</div>", function () {}, "right");
    setTimeout(function () { document.querySelectorAll("[data-adj]").forEach(function (r) { r.addEventListener("input", function () { L.adj[r.getAttribute("data-adj")] = +r.value; order(); }); r.addEventListener("change", function () { scheduleSave(); V().render(); }); }); }, 0);
  }
  // Mask: what is outside the selection is hidden on this layer (kept underneath, so Undo brings it back).
  function maskActive() {
    var L = active(), P = V().painter, m = P && P.any ? P.canvas : null;
    if (!L || L.kind === "base") { V().toast("Pick a paint layer to mask"); return; }
    if (!m) { V().toast("Make a selection first, then Mask hides the layer outside it"); return; }
    var c = L.canvas.getContext("2d"), before = c.getImageData(0, 0, doc.w, doc.h);
    c.globalCompositeOperation = "destination-in"; c.drawImage(m, 0, 0, doc.w, doc.h); c.globalCompositeOperation = "source-over";
    doc.hist.push({ t: "px", L: L, before: before, after: c.getImageData(0, 0, doc.w, doc.h) }); thumbs(); V().render();
  }
  function rename(L, b) {
    b.setAttribute("contenteditable", "true"); b.focus();
    var r = document.createRange(); r.selectNodeContents(b); var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    var done = function () { b.removeAttribute("contenteditable"); L.name = b.textContent.trim() || L.name; panel(); };
    b.addEventListener("blur", done, { once: true });
    b.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); b.blur(); } e.stopPropagation(); });
  }
  function layerMenu(L, anchor) {
    var base = L.kind === "base", i = doc.layers.indexOf(L), under = doc.layers[i - 1];
    var it = function (v, label, dis, key, cls) { return '<button type="button" class="it' + (cls ? " " + cls : "") + '" data-p="' + v + '"' + (dis ? " disabled" : "") + "><span>" + label + "</span>" + (key ? '<span class="k">' + key + "</span>" : "") + "</button>"; };
    var html = it("board", "Send to board") + "<hr>" + it("rename", "Rename") + it("dup", "Duplicate", base, "Ctrl J") + it("merge", "Merge down", base || !under || under.kind === "base" && false, "Ctrl E") +
      "<hr><div class=\"ttl\">Blend mode</div>" + BLENDS.map(function (b) { return '<button type="button" class="it' + (L.blend === b[0] ? " on" : "") + '" data-p="blend:' + b[0] + '"><span class="ck">' + (L.blend === b[0] ? ic("check", 14) : "") + "</span><span>" + b[1] + "</span></button>"; }).join("") +
      "<hr>" + it("lock", L.locked ? "Unlock" : "Lock", base) + it("fh", "Flip horizontal", base) + it("fv", "Flip vertical", base) + it("clear", "Clear layer", base) +
      "<hr>" + it("del", "Delete", base, "Del", "red");
    V().pop(anchor, html, function (v) {
      if (v === "board") { toBoard(L); return; }
      if (v === "rename") { var row = document.querySelector('#sk-panel [data-l="' + L.id + '"] [data-a=name]'); if (row) rename(L, row); }
      else if (v === "dup") { var n = addLayer(doc, L.name + " copy"); n.canvas.getContext("2d").drawImage(L.canvas, 0, 0); n.opacity = L.opacity; n.blend = L.blend; n.canvas.className = "sk-layer"; fit.appendChild(n.canvas); }
      else if (v === "merge") mergeDown(L);
      else if (v.indexOf("blend:") === 0) L.blend = v.slice(6);
      else if (v === "lock") L.locked = !L.locked;
      else if (v === "fh" || v === "fv") flipLayer(L, v === "fh");
      else if (v === "clear") { var c = L.canvas.getContext("2d"), b = c.getImageData(0, 0, doc.w, doc.h); c.clearRect(0, 0, doc.w, doc.h); doc.hist.push({ t: "px", L: L, before: b, after: c.getImageData(0, 0, doc.w, doc.h) }); }
      else if (v === "del") delLayer(L);
      order(); panel(); thumbs(); V().render();
    }, "right");
  }
  // One layer out on the board as its own picture: the picture itself (a still copy when it is live),
  // or a paint / result layer saved as a PNG.
  function toBoard(L) {
    var api = V().api(), src = V().S.create.src, done = function (info) {
      if (!info) { V().toast("Couldn't put that layer on the board."); return; }
      if (window.VSBoard) window.VSBoard.addResult(info, null);
      V().toast("“" + L.name + "” is on the board");
    };
    if (L.kind === "base") {
      if (!src) return;
      if (src.live || src.frozen || /^live:/.test(src.path || "")) api.studio_freeze(src.path, src.name || L.name).then(done);
      else done({ path: src.path, name: src.name, w: src.w, h: src.h });
      return;
    }
    if (!hasPaint(L)) { V().toast("That layer is empty."); return; }
    api.studio_save_layer(L.canvas.toDataURL("image/png"), L.name).then(done);
  }
  function flipLayer(L, h) {
    var c = L.canvas, ctx = c.getContext("2d"), before = ctx.getImageData(0, 0, c.width, c.height), t = document.createElement("canvas");
    t.width = c.width; t.height = c.height; t.getContext("2d").drawImage(c, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height); ctx.save(); ctx.translate(h ? c.width : 0, h ? 0 : c.height); ctx.scale(h ? -1 : 1, h ? 1 : -1); ctx.drawImage(t, 0, 0); ctx.restore();
    doc.hist.push({ t: "px", L: L, before: before, after: ctx.getImageData(0, 0, c.width, c.height) });
  }
  function delLayer(L) {
    if (L.kind === "base") return;
    var at = doc.layers.indexOf(L); doc.layers.splice(at, 1); if (L.canvas.parentNode) L.canvas.remove();
    doc.hist.push({ t: "del", L: L, at: at });
    if (doc.active === L.id) doc.active = doc.layers[Math.max(0, at - 1)].id;
  }
  function mergeDown(L) {
    if (!L || L.kind === "base") return;
    var i = doc.layers.indexOf(L), U = doc.layers[i - 1];
    if (!U || U.kind === "base") { V().toast("Nothing to merge into: the picture itself stays separate."); return; }
    var c = U.canvas.getContext("2d"), before = c.getImageData(0, 0, doc.w, doc.h);
    c.globalAlpha = L.visible ? L.opacity : 0; c.globalCompositeOperation = L.blend === "normal" ? "source-over" : L.blend; c.drawImage(L.canvas, 0, 0);
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
    doc.hist.push({ t: "px", L: U, before: before, after: c.getImageData(0, 0, doc.w, doc.h) });
    delLayer(L); doc.active = U.id; order(); panel(); thumbs(); V().render();
  }

  // -------------------------------------------------------------------- kept on disk
  // Each picture's layers are saved next to Studio's data, so they come back after a
  // restart, and the board shows the picture as you left it (all visible layers).
  var saveT = 0;
  function scheduleSave(dd) {
    var d = dd || doc;
    if (!d || d.key === "live" || d.restoring) return;
    clearTimeout(saveT);
    saveT = setTimeout(function () { save(d); }, 1200);
  }
  function save(d) {
    var a = V().api(); if (!a || !a.studio_doc_save || ((d !== doc || !fit) && !d.baseEl)) return;   // Dec 2026: a 3D model that finished loading after you left is still kept
    var flat = "", ed = edited(d);
    if (!ed && !d.saved) return;                 // nothing to keep, nothing kept before
    d.saved = ed;
    if (ed) {
      var full = flatten(d), t = document.createElement("canvas"), w = Math.min(2048, d.w), h = Math.round(w * d.h / d.w);
      t.width = w; t.height = h; t.getContext("2d").drawImage(full, 0, 0, w, h); flat = t.toDataURL("image/jpeg", 0.88);
      // Dec 2026 (11th): the strip's "Original" shows the picture as it is now (e.g. after a flip)
      var sm = document.createElement("canvas"), sw = Math.min(480, d.w); sm.width = sw; sm.height = Math.round(sw * d.h / d.w);
      sm.getContext("2d").drawImage(full, 0, 0, sm.width, sm.height); d.src.edited = sm.toDataURL("image/jpeg", 0.85);
      if (V().S.create && V().S.create.src && V().S.create.src.path === d.src.path) { V().S.create.src.edited = d.src.edited; V().render(); }
    }
    var data = { w: d.w, h: d.h, active: d.active, flat: flat, groups: d.groups || {},
      layers: d.layers.map(function (L) {
        return { id: L.id, kind: L.kind, image: !!L.image, name: L.name, visible: L.visible, opacity: L.opacity, blend: L.blend, locked: !!L.locked, group: L.group || "", adj: L.adj || null, three: L.three || null,
                 png: L.kind === "base" ? "" : (hasPaint(L) ? L.canvas.toDataURL("image/png") : "") };
      }) };
    a.studio_doc_save(d.src.path, data).then(function () { if (window.VSBoard && window.VSBoard.refreshThumb) window.VSBoard.refreshThumb(d.src.path); });
  }
  function restore(d) {
    var a = V().api(); if (!a || !a.studio_doc_get) return;
    d.restoring = true;
    a.studio_doc_get(d.src.path).then(function (data) {
      if (!data || !data.layers || d.hist.length) { d.restoring = false; return; }
      d.saved = true; d.groups = data.groups || {};
      var left = 0, list = [];
      data.layers.forEach(function (S) {
        if (S.kind === "base") { Object.assign(d.base, { visible: S.visible, opacity: S.opacity, blend: S.blend }); list.push(d.base); return; }
        var c = document.createElement("canvas"); c.width = d.w; c.height = d.h;
        var L = { id: S.id, kind: "paint", image: !!S.image, name: S.name, canvas: c, visible: S.visible, opacity: S.opacity, blend: S.blend, locked: S.locked, group: S.group || "", adj: S.adj || null, three: S.three || null };
        list.push(L);
        if (S.png) { left++; var im = new Image(); im.onload = function () { c.getContext("2d").drawImage(im, 0, 0, d.w, d.h); if (--left === 0) done(); }; im.src = S.png; }
      });
      var done = function () {
        d.layers.forEach(function (L) { if (L.canvas && L.canvas.parentNode) L.canvas.remove(); });
        d.layers = list; d.active = byId(d, data.active) ? data.active : list[list.length - 1].id; d.restoring = false;
        if (d === doc && fit) { d.layers.forEach(function (L) { if (L.canvas) { L.canvas.className = "sk-layer"; fit.appendChild(L.canvas); } }); order(); panel(); }
        V().render();
      };
      if (!left) done();
    });
  }
  // A result you like, as a layer over the picture it came from.
  function addImageLayer(src, url, name) {
    var d = get(src), im = new Image();
    im.onload = function () {
      var L = addLayer(d, name || "Render"); L.image = true;      // a picture, not strokes (a marking)
      d.layers.splice(d.layers.indexOf(L), 1); d.layers.push(L); d.active = L.id;
      L.canvas.getContext("2d").drawImage(im, 0, 0, d.w, d.h);
      if (d === doc && fit) { L.canvas.className = "sk-layer"; fit.appendChild(L.canvas); order(); panel(); thumbs(); }
      V().render();
    };
    im.src = url;
  }

  // Dec 2026: Photoshop files. Layers in (bottom-to-top, above the picture) and out (all layers at full size).
  function importLayers(src, list, groups) {
    var d = get(src); d.groups = d.groups || {};
    d.layers = d.layers.filter(function (L) { var keep = L.kind === "base" || hasPaint(L); if (!keep && L.canvas && L.canvas.parentNode) L.canvas.remove(); return keep; });
    var gid = {}; (groups || []).forEach(function (g) { var id = "G" + Math.random().toString(36).slice(2, 8); gid[g] = id; d.groups[id] = { name: g, open: true, visible: true }; });
    return list.reduce(function (pr, it) {
      return pr.then(function () { return new Promise(function (ok) {
        var im = new Image(); im.onload = function () {
          var L = addLayer(d, it.name || "Layer", true); L.image = true; L.opacity = it.opacity == null ? 1 : it.opacity; L.visible = it.visible !== false;
          L.blend = it.blend || "normal"; L.group = it.group ? gid[it.group] || "" : "";
          d.layers.splice(d.layers.indexOf(L), 1); d.layers.push(L); d.active = L.id;
          L.canvas.getContext("2d").drawImage(im, 0, 0, d.w, d.h);
          if (d === doc && fit) { L.canvas.className = "sk-layer"; fit.appendChild(L.canvas); }
          ok();
        }; im.onerror = ok; im.src = it.url; }); });
    }, Promise.resolve()).then(function () { if (d === doc && fit) { order(); panel(); thumbs(); } d.hist = []; scheduleSave(); V().render(); });
  }
  function exportLayers(src) {
    var d = get(src);
    return { w: d.w, h: d.h, layers: d.layers.map(function (L) {
      var g = gOf(d, L);
      return { base: L.kind === "base", name: L.kind === "base" ? (src.name || "Background").replace(/\.[^.]+$/, "") : L.name, canvas: L.canvas || null,
               opacity: L.opacity, visible: L.visible && (!g || g.visible !== false), blend: L.blend || "normal", group: g ? g.name : "", adj: L.adj || null };
    }) };
  }

  // -------------------------------------------------------------------- what Create gets

  function payload(src) {
    var d = docs[keyOf(src)]; if (!d || !edited(d)) return null;
    return {
      base: { visible: d.base.visible, opacity: d.base.opacity, blend: d.base.blend },
      layers: d.layers.filter(function (L) { return L.kind !== "base" && L.visible && L.opacity > 0 && hasPaint(L); })
        .map(function (L) { return { png: L.canvas.toDataURL("image/png"), image: !!L.image, opacity: L.opacity, blend: L.blend, below_base: d.layers.indexOf(L) < d.layers.indexOf(d.base) }; })
    };
  }

  // The picture as it looks with its layers (for the blurred view while Create runs).
  function look(src) {
    if (!doc || !src || keyOf(src) !== doc.key || !fit || !edited(doc)) return "";
    try {
      var full = flatten(), t = document.createElement("canvas"), w = Math.min(1600, doc.w), h = Math.round(w * doc.h / doc.w);
      t.width = w; t.height = h; t.getContext("2d").drawImage(full, 0, 0, w, h); return t.toDataURL("image/jpeg", 0.85);
    } catch (e) { return ""; }
  }
  window.VSSketch = { look: look,
    // Dec 2026: what you see, flattened (Path Warp bends this, not only the Background layer); null when
    // the picture is just its Background
    flatShown: function () { if (!fit || !doc || !doc.layers) return null; var extra = doc.layers.some(function (L) { return L.kind !== "base" && shown(doc, L) && (L.adj || hasPaint(L)); });
      var b = doc.layers.filter(function (L) { return L.kind === "base"; })[0]; return extra || (b && !shown(doc, b)) ? flatten() : null; },
    mount: mount, key: key, payload: payload, addImageLayer: addImageLayer, branch: branch, edited: function (src) { var d = docs[keyOf(src)]; return !!(d && edited(d)); },
    flip: function () { return { h: T.flipH, v: T.flipV }; }, tool: function () { return T.tool; },
    isSelTool: function () { return isSel(T.tool); }, unmount: function () { if (tf) applyTf(); if (saveT && doc) { clearTimeout(saveT); saveT = 0; try { save(doc); } catch (e) {} } view = fit = catcher = null; },
    _state: function () { return { T: T, doc: doc, docs: docs }; }, setTool: setTool, flipView: flipView, importLayers: importLayers, exportLayers: exportLayers, color: function () { return T.color; }, setColor: function (h) { setColor(h, true); }, brush: function () { return T.brush; },
    importedBrushes: function () { return Object.keys(TIPS).map(function (k) { return TIPS[k]; }); }, addTip: addTip, tipFromSelection: tipFromSelection,
    tipInfo: function (k) { return TIPS[k] || null; }, saveTips: saveTips, delTip: function (k) { delete TIPS[k]; saveTips(); if (T.brush === k) { T.brush = "sketch"; keep("brush", "sketch"); } },
    setBrush: function (k) { if (TIPS[k] && T.brush !== k) { T.sizes.brush = Math.max(2, Math.min(300, Math.round(TIPS[k].size))); keep("sizes", T.sizes); } T.brush = k; try { localStorage.setItem("sk.brush", JSON.stringify(k)); } catch (e) {} setTool("brush"); },
    flipImage: flipImage,
    layerChanged: function (L) { if (doc && doc.layers.indexOf(L) >= 0) thumbs(); else Object.keys(docs).forEach(function (k) { if (docs[k].layers.indexOf(L) >= 0) scheduleSave(docs[k]); }); },
    add3d: add3d, add3dFrom: add3dFrom, docOf: function (L) { var r = null; Object.keys(docs).forEach(function (k) { if (docs[k].layers.indexOf(L) >= 0) r = docs[k]; }); return r; },
    undo: undo, redo: redo, sample: function (x, y) { return sample(x, y); }
  };
})();
