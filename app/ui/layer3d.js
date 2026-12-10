/* Vistiq Studio — the live 3D layer (Dec 2026).
   A 3D file (GLB / glTF / OBJ / FBX / STL) sits in Focus view as one layer among the others:
   three.js draws it into that layer's canvas, so it stacks, hides, fades and blends like any layer.
   With the 3D layer picked: middle-drag (or Alt + drag) turns the model, Shift + middle-drag pans,
   the wheel zooms; Height on the left, Lens / look / Reset at the bottom, and "+ Add" puts the
   view on a new layer on top. Hide the layers above and pick the 3D layer again to make another view.
   three.js (MIT) is loaded only when a 3D layer is first shown: vendor/three3d.js. */
(function () {
  "use strict";
  var LIB = null, LIBP = null;
  var R = null;          // the one renderer, shared
  var M = {};            // per layer id: { scene, root, cam, st, ready, err }
  var ui = null, cur = null, busy = {};
  var BG = "#eceef2";
  function V() { return window.VS; }
  function SK() { return window.VSSketch; }
  function lib() {
    if (LIB) return Promise.resolve(LIB);
    if (LIBP) return LIBP;
    LIBP = new Promise(function (ok, no) {
      var s = document.createElement("script"); s.src = "vendor/three3d.js";
      s.onload = function () { LIB = window.V3D; LIB ? ok(LIB) : no(new Error("3D viewer didn't load")); };
      s.onerror = function () { no(new Error("3D viewer didn't load")); };
      document.head.appendChild(s);
    });
    return LIBP;
  }
  function b64buf(b64) { var s = atob(b64), n = s.length, u = new Uint8Array(n); for (var i = 0; i < n; i++) u[i] = s.charCodeAt(i); return u.buffer; }

  // ------------------------------------------------------------------ the camera
  // yaw: around the model (0 = front), pitch: height, lens: 18..135 mm (full frame), zoom: closer / further,
  // pan: where it looks. Changing the lens keeps the model the same size (the camera steps back).
  function defaults() { return { yaw: 35, pitch: 12, lens: 50, zoom: 1, px: 0, py: 0, pz: 0, look: "clay" }; }
  function lensMM(u) { return Math.round(18 * Math.pow(135 / 18, u)); }
  function lensU(mm) { return Math.log(mm / 18) / Math.log(135 / 18); }
  function place(m) {
    var T = LIB.THREE, st = m.st, cam = m.cam;
    cam.fov = 2 * Math.atan(12 / st.lens) * 180 / Math.PI;
    var dist = m.fitDist * (st.lens / 50) * st.zoom;
    var y = st.yaw * Math.PI / 180, p = st.pitch * Math.PI / 180;
    var t = new T.Vector3(st.px, m.cy + st.py, st.pz);
    cam.position.set(t.x + dist * Math.sin(y) * Math.cos(p), t.y + dist * Math.sin(p), t.z + dist * Math.cos(y) * Math.cos(p));
    cam.near = Math.max(0.01, dist / 100); cam.far = dist * 50;
    cam.lookAt(t); cam.updateProjectionMatrix();
  }
  function sideName(yaw) {
    var a = ((Math.round(yaw / 45) % 8) + 8) % 8;
    return ["front", "¾ front right", "right side", "¾ rear right", "rear", "¾ rear left", "left side", "¾ front left"][a];
  }

  // ------------------------------------------------------------------ loading a model
  function parse(name, buf) {
    var L = LIB, ext = (name.split(".").pop() || "").toLowerCase();
    return new Promise(function (ok, no) {
      try {
        if (ext === "glb" || ext === "gltf") new L.GLTFLoader().parse(buf, "", function (g) { ok(g.scene || g.scenes[0]); }, no);
        else if (ext === "fbx") ok(new L.FBXLoader().parse(buf, ""));
        else if (ext === "obj") ok(new L.OBJLoader().parse(new TextDecoder().decode(buf)));
        else if (ext === "stl") {
          var g = new L.STLLoader().parse(buf), mesh = new L.THREE.Mesh(g, new L.THREE.MeshStandardMaterial({ color: 0xbfc2c8, roughness: 0.5 }));
          mesh.rotation.x = -Math.PI / 2;            // STL files are usually Z-up
          var grp = new L.THREE.Group(); grp.add(mesh); ok(grp);
        } else no(new Error("Vistiq opens GLB, glTF, OBJ, FBX and STL files."));
      } catch (e) { no(e); }
    });
  }
  function build(L, obj) {
    var T = LIB.THREE, scene = new T.Scene(), root = new T.Group();
    root.add(obj); scene.add(root);
    // the model: centred on the floor, about 4 units across
    var box = new T.Box3().setFromObject(obj), size = box.getSize(new T.Vector3()), c = box.getCenter(new T.Vector3());
    var k = 4 / Math.max(size.x, size.y, size.z, 1e-6);
    obj.position.set(-c.x, -box.min.y, -c.z); root.scale.setScalar(k);
    var h = size.y * k, r = Math.sqrt(size.x * size.x + size.y * size.y + size.z * size.z) * k / 2;
    var orig = [];
    obj.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; orig.push([o, o.material]); } });
    // light: a soft room for reflections, a key light for the floor shadow
    var pm = new T.PMREMGenerator(R); scene.environment = pm.fromScene(new LIB.RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.7;
    var key = new T.DirectionalLight(0xffffff, 2.2); key.position.set(4, 9, 5); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); var sc = key.shadow.camera; sc.left = sc.bottom = -r * 1.6; sc.right = sc.top = r * 1.6; sc.near = 0.1; sc.far = 40; key.shadow.radius = 6;
    scene.add(key); scene.add(new T.HemisphereLight(0xffffff, 0xd8dbe2, 0.5));
    var floor = new T.Mesh(new T.PlaneGeometry(60, 60), new T.ShadowMaterial({ opacity: 0.3 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor); var floorRef = floor;
    var cam = new T.PerspectiveCamera(40, 16 / 9, 0.01, 1000);
    var m = M[L.id] = { L: L, floor: floorRef, scene: scene, cam: cam, cy: h * 0.45, fitDist: r / Math.sin(20 * Math.PI / 180) * 1.05, orig: orig, ready: true,
                        st: Object.assign(defaults(), (L.three && L.three.cam) || {}) };
    m.clay = new T.MeshStandardMaterial({ color: 0xa9adb6, roughness: 0.5, metalness: 0 });
    m.wire = new T.MeshBasicMaterial({ color: 0x30333c, wireframe: true });
    looks(m);
    return m;
  }
  function looks(m) {
    if (m.floor) m.floor.visible = m.st.look !== "wire";
    m.orig.forEach(function (p) { p[0].material = m.st.look === "clay" ? m.clay : m.st.look === "wire" ? m.wire : p[1]; });
  }
  // Dec 2026: the file comes in pieces, so a big model shows how far it is (here and on its board tile),
  // and keeps loading if you go back to the board.
  var CHUNK = 3 << 20;
  function readAll(path, prog) {
    var api = V().api(), parts = [], got = 0;
    if (!api.studio_model_read) return Promise.reject(new Error("can't read the file"));
    function next(total) {
      return api.studio_model_read(path, got, CHUNK).then(function (r) {
        if (!r || typeof r !== "object") throw new Error("The 3D file couldn't be read.");
        if (r.error) throw new Error(r.error);
        var b = new Uint8Array(b64buf(r.b64 || "")); parts.push(b); got += b.length; total = r.total || 0;
        prog(total ? Math.min(1, got / total) : 1);
        if (!b.length || got >= total) {
          var out = new Uint8Array(got), o = 0; parts.forEach(function (x) { out.set(x, o); o += x.length; }); return out.buffer;
        }
        return next(total);
      });
    }
    return next(0);
  }
  function pathOf(L) { var d = SK() && SK().docOf && SK().docOf(L); return d && d.src && d.src.path; }
  function prog(L, f) {
    busy[L.id] = f; show();
    var p = pathOf(L); if (p && window.VSBoard && window.VSBoard.loading3d) window.VSBoard.loading3d(p, f);
  }
  function load(L) {
    if (M[L.id] || busy[L.id] != null) return;
    prog(L, 0);
    var name = L.three.name || L.three.model;
    lib().then(function () { prog(L, 0.02); return readAll(L.three.model, function (f) { prog(L, 0.02 + f * 0.83); }); }).then(function (buf) {
      prog(L, 0.88);
      return new Promise(function (ok) { setTimeout(ok, 30); }).then(function () { return parse(name, buf); });
    }).then(function (obj) {
      renderer(); build(L, obj); delete busy[L.id]; draw(L, true); show();
      var p = pathOf(L); if (p && window.VSBoard && window.VSBoard.loading3d) window.VSBoard.loading3d(p, null);
      if (SK() && SK().layerChanged) SK().layerChanged(L);
    }).catch(function (e) {
      delete busy[L.id]; M[L.id] = { err: String(e && e.message || e) }; show();
      var p = pathOf(L); if (p && window.VSBoard && window.VSBoard.loading3d) window.VSBoard.loading3d(p, null);
      V().toast("Couldn't open the 3D model: " + (e && e.message || e));
    });
  }

  // ------------------------------------------------------------------ drawing into the layer
  function renderer() {
    if (R) return R;
    var T = LIB.THREE;
    R = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    R.setPixelRatio(1); R.shadowMap.enabled = true; R.shadowMap.type = T.PCFSoftShadowMap;
    R.toneMapping = T.ACESFilmicToneMapping; R.toneMappingExposure = 1.0; R.outputColorSpace = T.SRGBColorSpace;
    R.setClearColor(0x000000, 0);
    return R;
  }
  var raf = 0, pend = {};
  function draw(L, now) {
    pend[L.id] = L;
    if (now) { frame(); return; }
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function frame() {
    raf = 0; var all = pend; pend = {};
    Object.keys(all).forEach(function (id) { one(all[id]); });
  }
  function one(L) {
    var m = M[L.id]; if (!m || !m.ready || !L.canvas) return;
    var w = L.canvas.width, h = L.canvas.height, k = Math.min(1, 2048 / Math.max(w, h));
    var rw = Math.round(w * k), rh = Math.round(h * k);
    if (R.domElement.width !== rw || R.domElement.height !== rh) R.setSize(rw, rh, false);
    m.cam.aspect = w / h; place(m);
    R.render(m.scene, m.cam);
    var g = L.canvas.getContext("2d"); g.clearRect(0, 0, w, h); g.drawImage(R.domElement, 0, 0, w, h);
    L.three.cam = Object.assign({}, m.st);
  }
  function changed(L) { draw(L); clearTimeout(changed.t); changed.t = setTimeout(function () { if (SK() && SK().layerChanged) SK().layerChanged(L); }, 400); }

  // ------------------------------------------------------------------ controls on the canvas
  function view() { return document.getElementById("c-view"); }
  function act() { var s = SK() && SK()._state(), d = s && s.doc; if (!d) return null; var L = null; d.layers.forEach(function (x) { if (x.id === d.active) L = x; }); return L && L.three ? L : null; }
  function mk() {
    var v = view(); if (!v) return null;
    if (ui && ui.parentNode === v) return ui;
    if (ui) ui.remove();
    ui = document.createElement("div"); ui.className = "v3"; ui.hidden = true;
    ui.innerHTML = '<div class="v3-hint">Rotate: middle-drag, Alt + drag or two-finger swipe · Pan: add Shift · Zoom: scroll wheel or pinch</div>' +
      '<div class="v3-load" hidden><i></i>Loading 3D model… <b>0%</b></div>' +
      '<div class="v3-h"><small>High</small><input type="range" min="-10" max="70" step="1" data-v3="h" aria-label="Camera height" orient="vertical"><small>Low</small></div>' +
      '<div class="v3-bar"><label>Lens<input type="range" min="0" max="1" step="0.005" data-v3="lens" aria-label="Lens"></label><b data-v3="mm">50 mm</b>' +
      '<button type="button" class="v3-look" data-v3="look"><span>Clay</span><svg viewBox="0 0 24 24" width="14" height="14"><path d="M6 9l6 6 6-6"/></svg></button>' +
      '<button type="button" data-v3="reset">Reset view</button></div>' +
      '<button type="button" class="v3-add" data-v3="add">+ Add</button>';
    v.appendChild(ui);
    ui.addEventListener("input", function (e) {
      var L = act(), m = L && M[L.id]; if (!m || !m.ready) return;
      var k = e.target.getAttribute("data-v3");
      if (k === "h") m.st.pitch = +e.target.value;
      if (k === "lens") m.st.lens = lensMM(+e.target.value);
      sync(m); changed(L);
    });
    ui.addEventListener("click", function (e) {
      var b = e.target.closest("[data-v3]"); if (!b) return;
      var L = act(), m = L && M[L.id], k = b.getAttribute("data-v3"); if (!m || !m.ready) return;
      if (k === "reset") { var lk = m.st.look; m.st = defaults(); m.st.look = lk; sync(m); changed(L); }
      if (k === "look") {
        V().pop(b, [["material", "Material"], ["clay", "Clay"], ["wire", "Wireframe"]].map(function (o) {
          return '<button type="button" class="it' + (m.st.look === o[0] ? " on" : "") + '" data-p="' + o[0] + '"><span>' + o[1] + "</span></button>"; }).join(""),
          function (v) { m.st.look = v; looks(m); sync(m); changed(L); }, "up");
      }
      if (k === "add") addView(L, m);
    });
    return ui;
  }
  function sync(m) {
    if (!ui) return;
    var h = ui.querySelector('[data-v3="h"]'), l = ui.querySelector('[data-v3="lens"]');
    if (document.activeElement !== h) h.value = m.st.pitch;
    if (document.activeElement !== l) l.value = lensU(m.st.lens);
    ui.querySelector('[data-v3="mm"]').textContent = m.st.lens + " mm";
    ui.querySelector(".v3-look span").textContent = { material: "Material", clay: "Clay", wire: "Wireframe" }[m.st.look] || "Clay";
  }
  // Shown whenever a 3D layer is the picked layer (and shown on the canvas).
  function show() {
    var L = act(), u = mk(); if (!u) return;
    cur = L;
    u.hidden = !L || !L.visible;
    if (!L) return;
    var m = M[L.id];
    var ld = u.querySelector(".v3-load"); ld.hidden = busy[L.id] == null;
    if (busy[L.id] != null) ld.querySelector("b").textContent = Math.round(busy[L.id] * 100) + "%";
    u.classList.toggle("off", !m || !m.ready);
    if (m && m.ready) sync(m);
  }
  // The view on a new layer on top: the background picture (if shown) with the model, as one picture.
  function addView(L, m) {
    draw(L, true);
    var s = SK()._state(), d = s.doc, c = document.createElement("canvas"); c.width = d.w; c.height = d.h;
    var g = c.getContext("2d"), base = document.querySelector("#c-view .sk-base");
    if (d.base.visible && base && base.complete) g.drawImage(base, 0, 0, d.w, d.h); else { g.fillStyle = BG; g.fillRect(0, 0, d.w, d.h); }
    g.drawImage(L.canvas, 0, 0);
    var n = d.layers.filter(function (x) { return /^View \d+/.test(x.name); }).length + 1;
    SK().addImageLayer(V().S.create.src, c.toDataURL("image/png"), "View " + n + " · " + sideName(m.st.yaw));
    V().toast("View " + n + " added on top. Hide it and pick the 3D layer to set up another.");
  }

  // ------------------------------------------------------------------ mouse
  var drag = null;
  function wants(e) { var L = act(); return !!(L && L.visible && M[L.id] && M[L.id].ready && e.target.closest && e.target.closest(".s-fit")); }
  document.addEventListener("pointerdown", function (e) {
    if (!(e.button === 1 || (e.button === 0 && e.altKey))) return;
    if (!wants(e)) return;
    e.preventDefault(); e.stopPropagation();
    var L = act(), m = M[L.id];
    drag = { L: L, m: m, x: e.clientX, y: e.clientY, pan: e.shiftKey, st: Object.assign({}, m.st) };
    try { e.target.setPointerCapture(e.pointerId); } catch (er) {}
  }, true);
  document.addEventListener("pointermove", function (e) {
    if (!drag) return;
    var m = drag.m, dx = e.clientX - drag.x, dy = e.clientY - drag.y, s0 = drag.st;
    if (drag.pan) {
      var y = m.st.yaw * Math.PI / 180, k = m.fitDist * m.st.zoom * (m.st.lens / 50) / 600;
      m.st.px = s0.px - (dx * Math.cos(y)) * k; m.st.pz = s0.pz + (dx * Math.sin(y)) * k; m.st.py = s0.py + dy * k;
    } else {
      m.st.yaw = s0.yaw - dx * 0.35; m.st.pitch = Math.max(-10, Math.min(70, s0.pitch + dy * 0.25));
    }
    sync(m); changed(drag.L);
  }, true);
  document.addEventListener("pointerup", function () { drag = null; }, true);
  // Mouse wheel: zoom. Trackpad (Mac, laptops): two-finger swipe turns the model (with Shift: pans), pinch zooms.
  var padUntil = 0;
  document.addEventListener("wheel", function (e) {
    if (!wants(e)) return;
    e.preventDefault(); e.stopPropagation();
    var L = act(), m = M[L.id], now = Date.now();
    var pad = !e.ctrlKey && (now < padUntil || e.deltaX !== 0 || (e.wheelDeltaY !== undefined && e.wheelDeltaY % 120 !== 0) || (e.deltaMode === 0 && Math.abs(e.deltaY) < 40 && e.deltaY % 1 !== 0));
    if (pad) {
      padUntil = now + 350;
      if (e.shiftKey) {
        var y = m.st.yaw * Math.PI / 180, k = m.fitDist * m.st.zoom * (m.st.lens / 50) / 600;
        m.st.px -= e.deltaX * Math.cos(y) * k; m.st.pz += e.deltaX * Math.sin(y) * k; m.st.py += e.deltaY * k;
      } else {
        m.st.yaw += e.deltaX * 0.3; m.st.pitch = Math.max(-10, Math.min(70, m.st.pitch - e.deltaY * 0.2));
      }
      sync(m);
    } else {
      var f = e.ctrlKey ? Math.exp(e.deltaY * 0.01) : (e.deltaY > 0 ? 1.08 : 1 / 1.08);      // a pinch comes as Ctrl + wheel
      m.st.zoom = Math.max(0.15, Math.min(6, m.st.zoom * f));
    }
    changed(L);
  }, { capture: true, passive: false });
  // Mac window: a trackpad pinch arrives as gesture events
  var g0 = 1;
  document.addEventListener("gesturestart", function (e) { if (!wants(e)) return; e.preventDefault(); e.stopPropagation(); g0 = 1; }, true);
  document.addEventListener("gesturechange", function (e) {
    if (!wants(e)) return; e.preventDefault(); e.stopPropagation();
    var L = act(), m = M[L.id], f = e.scale / g0; g0 = e.scale;
    m.st.zoom = Math.max(0.15, Math.min(6, m.st.zoom / f)); changed(L);
  }, true);
  document.addEventListener("auxclick", function (e) { if (e.button === 1 && wants(e)) e.preventDefault(); }, true);

  // ------------------------------------------------------------------ for sketch.js
  window.VS3L = {
    exts: /\.(glb|gltf|obj|fbx|stl)$/i,
    attach: function (L) { if (L && L.three) load(L); },      // a 3D layer in the picked picture: load it (once)
    refresh: function () {                                    // layers changed: keep every 3D layer drawn, controls right
      var s = SK() && SK()._state(), d = s && s.doc;
      if (d) d.layers.forEach(function (L) { if (L.three) { if (!M[L.id]) load(L); else if (M[L.id].ready) draw(L); } });
      show();
    },
    is3d: function (L) { return !!(L && L.three); },
    _m: M
  };
})();
