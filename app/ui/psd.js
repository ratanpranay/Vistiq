// Photoshop files in Vistiq Studio (Dec 2026): opened and saved with their layers by PhotoCraft's
// engine (github.com/storytold/photocraft, MIT / Apache-2.0), compiled to WebAssembly in engine/.
(function () {
  "use strict";
  function V() { return window.VS; }
  var ready = null;
  function engine() {
    if (ready) return ready;
    ready = new Promise(function (ok, bad) {
      var s = document.createElement("script"); s.src = "engine/vistiq_engine.js";
      s.onload = function () { var wb = new Function("return typeof wasm_bindgen === 'undefined' ? null : wasm_bindgen")(); if (!wb) { bad(new Error("engine missing")); return; }
        wb({ module_or_path: "engine/vistiq_engine_bg.wasm" }).then(function () { ok(wb); }, bad); };
      s.onerror = function () { bad(new Error("engine missing")); };
      document.head.appendChild(s);
    });
    ready.catch(function () { ready = null; });
    return ready;
  }
  function fromB64(b) { var s = atob(b), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  function toB64(u) { var out = "", k = 0x8000; for (var i = 0; i < u.length; i += k) out += String.fromCharCode.apply(null, u.subarray(i, i + k)); return btoa(out); }
  function rgbaUrl(rgba, w, h) {
    var c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length), w, h), 0, 0);
    return c.toDataURL("image/png");
  }
  function busy(t) { if (V().toast) V().toast(t); }

  // File › Open: a Photoshop file opens with its layers; any other picture opens as before.
  function open() {
    var api = V().api(); if (!api || !api.studio_psd_pick) return Promise.resolve();
    return api.studio_psd_pick().then(function (path) {
      if (!path) return;
      if (!/\.ps[db]$/i.test(path)) return api.studio_image(path).then(function (info) { if (info) { V().setImage(V().S.create, "src", info); V().go("create"); } });
      return openPsd(path);
    });
  }
  function openPsd(path) {
    var api = V().api(), name = path.split(/[\\/]/).pop(), stem = name.replace(/\.[^.]+$/, "");
    busy("Opening " + name + " with its layers…");
    return Promise.all([engine(), api.studio_read_b64(path)]).then(function (r) {
      var E = r[0], b64 = r[1]; if (!b64) throw new Error("couldn't read the file");
      var p = new E.Psd(), info = JSON.parse(p.open(name, fromB64(b64))), w = info.w, h = info.h;
      var px = info.layers.filter(function (l) { return l.kind !== "Group" && l.kind !== "Adjustment"; }), skipped = info.layers.filter(function (l) { return l.kind === "Adjustment"; }).length;
      if (!px.length) throw new Error("no layers with pixels");
      var bottom = px[0], baseUrl = rgbaUrl(p.layer_rgba(bottom.i), w, h);
      var rest = px.slice(1).map(function (l) { return { url: rgbaUrl(p.layer_rgba(l.i), w, h), name: l.name, opacity: l.opacity, visible: l.visible, blend: l.blend, group: l.group }; });
      var groups = []; rest.forEach(function (l) { if (l.group && groups.indexOf(l.group) < 0) groups.push(l.group); });
      p.free();
      return api.studio_save_layer(baseUrl, stem + " · " + (bottom.name || "Background")).then(function (img) {
        if (!img) throw new Error("couldn't keep the picture");
        img.name = name;
        V().setImage(V().S.create, "src", img); V().go("create");
        return window.VSSketch.importLayers(V().S.create.src, rest, groups).then(function () {
          busy(name + " is open: " + px.length + " layers" + (skipped ? " (" + skipped + " adjustment layer" + (skipped > 1 ? "s" : "") + " baked out)" : ""));
        });
      });
    }).catch(function (e) { busy("Couldn't open " + name + ": " + (e && e.message || e)); });
  }

  // File › Save as Photoshop: every layer at the picture's full size, groups kept.
  function save() {
    var S = V().S, src = S.create && S.create.src, api = V().api();
    if (!src || !window.VSSketch) { busy("Open a picture first"); return Promise.resolve(); }
    var x = window.VSSketch.exportLayers(src), W = src.w || x.w, H = src.h || x.h, stem = (src.name || "picture").replace(/\.[^.]+$/, "");
    busy("Saving " + stem + ".psd…");
    return Promise.all([engine(), api.studio_read_b64(src.path)]).then(function (r) {
      var E = r[0], b64 = r[1];
      return new Promise(function (ok, bad) {
        var im = new Image(); im.onload = function () { ok([E, im]); }; im.onerror = function () { bad(new Error("couldn't read the picture")); };
        im.src = b64 ? "data:image/" + (/\.jpe?g$/i.test(src.path) ? "jpeg" : "png") + ";base64," + b64 : src.preview;
      });
    }).then(function (r) {
      var E = r[0], im = r[1], p = new E.Psd(), c = document.createElement("canvas"); c.width = W; c.height = H;
      var g = c.getContext("2d"), adj = 0;
      p.begin(W, H);
      x.layers.forEach(function (L) {
        if (L.adj) { adj++; return; }
        g.clearRect(0, 0, W, H); g.drawImage(L.base ? im : L.canvas, 0, 0, W, H);
        p.add(L.name, new Uint8Array(g.getImageData(0, 0, W, H).data.buffer), L.opacity, L.visible, L.blend, L.group);
      });
      var bytes = p.save("psd"); p.free();
      return api.studio_save_bytes(toB64(bytes), stem + ".psd", "psd").then(function (where) {
        if (where) busy("Saved " + where.split(/[\\/]/).pop() + (adj ? " (adjustment layers are not in the PSD yet)" : ""));
      });
    }).catch(function (e) { busy("Couldn't save the PSD: " + (e && e.message || e)); });
  }
  window.VSPsd = { open: open, openPsd: openPsd, save: save, engine: engine };
})();
