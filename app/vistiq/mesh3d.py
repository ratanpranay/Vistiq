"""Make 3D (Dec 2026): pictures to a 3D model on MuAPI.

Standard = Tripo3D H3.1 (one picture). Pro = Meshy 6 multi-image (1-4 pictures: Front, Back, Left, Right).
What it's for picks the settings; Fine-tune can change them. The model comes back as GLB and is put on
the board as a picture with the model as its live 3D layer (model3d.new_scene)."""
import io
import os
import time

USD_PER_CREDIT = 0.0336
SLUGS = {"standard": "tripo3d-h31-image-to-3d", "pro": "meshy-6-multi-image-to-3d"}
NAMES = {"standard": "Tripo 3D", "pro": "Meshy 6"}
FACES = {"light": 10000, "balanced": 50000, "fine": 200000}
GOALS = {   # what it's for -> detail, surface, texture
    "quick": ("light", "tri", "none"),
    "present": ("balanced", "tri", "2k"),
    "edit": ("balanced", "quad", "2k"),
    "print": ("fine", "tri", "none"),
}
ORDER = ("front", "right", "back", "left")


class Error(Exception):
    pass


def choices(job):
    g = GOALS.get(job.get("goal") or "present", GOALS["present"])
    f = job.get("fine") or {}
    detail = f.get("detail") if f.get("detail") in FACES else g[0]
    surface = f.get("surface") if f.get("surface") in ("tri", "quad") else g[1]
    texture = f.get("texture") if f.get("texture") in ("none", "2k", "4k") else g[2]
    return detail, surface, texture


def engine_of(job, n_views):
    e = job.get("engine")
    return e if e in SLUGS else ("pro" if n_views > 1 else "standard")


def price(job, n_views=1):
    """USD for one model, from MuAPI's prices (Tripo: $0.20 shape only, $0.30 texture, $0.40 detailed
    texture, +$0.20 detailed shape, +$0.05 quads; Meshy 6: $0.50 flat)."""
    eng = engine_of(job, n_views)
    detail, surface, texture = choices(job)
    if eng == "pro":
        usd = 0.50
    else:
        usd = {"none": 0.20, "2k": 0.30, "4k": 0.40}[texture] + (0.20 if detail == "fine" else 0) + (0.05 if surface == "quad" else 0)
    return round(usd, 2), round(usd / USD_PER_CREDIT, 1)


def body(eng, urls, job):
    detail, surface, texture = choices(job)
    faces = FACES[detail]
    if eng == "pro":
        return {"images_list": urls[:4], "image_urls": urls[:4], "should_texture": texture != "none", "enable_pbr": texture == "4k",
                "topology": "quad" if surface == "quad" else "triangle", "target_polycount": faces,
                "should_remesh": True, "symmetry_mode": "auto"}
    return {"image_url": urls[0], "texture": texture != "none", "texture_quality": "detailed" if texture == "4k" else "standard",
            "geometry_quality": "detailed" if detail == "fine" else "standard", "quad": surface == "quad",
            "pbr": texture == "4k", "face_limit": faces}


def _glb_url(obj):
    """The first .glb (or any model file) link anywhere in MuAPI's answer."""
    if isinstance(obj, str):
        low = obj.lower().split("?")[0]
        return obj if obj.startswith("http") and low.endswith((".glb", ".gltf", ".obj", ".fbx", ".zip")) else None
    if isinstance(obj, dict):
        for k in ("model_glb", "glb", "model_mesh", "model_url", "model", "mesh"):
            v = obj.get(k)
            u = _glb_url(v.get("url") if isinstance(v, dict) else v)
            if u:
                return u
        for v in obj.values():
            u = _glb_url(v)
            if u:
                return u
    if isinstance(obj, list):
        for v in obj:
            u = _glb_url(v)
            if u:
                return u
    return None


def _pic_url(obj, skip=()):
    """A rendered preview picture in MuAPI's answer (not one of the pictures sent)."""
    if isinstance(obj, str):
        low = obj.lower().split("?")[0]
        return obj if obj.startswith("http") and low.endswith((".png", ".jpg", ".jpeg", ".webp")) and obj not in skip else None
    vals = obj.values() if isinstance(obj, dict) else obj if isinstance(obj, list) else []
    if isinstance(obj, dict):
        for k in ("rendered_image", "thumbnail", "thumbnail_url", "preview", "render", "image"):
            v = obj.get(k)
            u = _pic_url(v.get("url") if isinstance(v, dict) else v, skip)
            if u:
                return u
    for v in vals:
        u = _pic_url(v, skip)
        if u:
            return u
    return None


def make(key, job, images, out_path, say=lambda s, f: None, cancelled=lambda: False):
    """images: PIL pictures in Front, Right, Back, Left order (only those given). Writes out_path (.glb)."""
    from . import video
    if not images:
        raise Error("Add a picture first.")
    eng = engine_of(job, len(images))
    s = video._session()
    urls = []
    for k, im in enumerate(images[:4 if eng == "pro" else 1]):
        say("Sending the pictures", 0.03 + 0.04 * k)
        buf = io.BytesIO()
        x = im.convert("RGB")
        if max(x.size) > 2048:
            x = x.copy(); x.thumbnail((2048, 2048))
        x.save(buf, "JPEG", quality=93)
        r = s.post(video.API + "/upload_file", headers={"x-api-key": key}, files={"file": ("in.jpg", buf.getvalue(), "image/jpeg")}, timeout=120)
        if r.status_code >= 400:
            raise Error(video._err(r, "Couldn't send the picture to MuAPI"))
        j = r.json()
        urls.append(j.get("url") or j.get("file_url") or (j.get("data") or {}).get("url"))
    r = s.post("%s/%s" % (video.API, SLUGS[eng]), headers={"x-api-key": key, "Content-Type": "application/json"}, json=body(eng, urls, job), timeout=60)
    if r.status_code >= 400:
        raise Error(video._err(r, "MuAPI refused the 3D model"))
    rid = r.json().get("request_id") or r.json().get("id")
    if not rid:
        raise Error("MuAPI didn't start the 3D model")
    t0, avg = time.time(), (150.0 if eng == "pro" else 90.0)
    while True:
        if cancelled():
            raise Error("Cancelled")
        time.sleep(3)
        el = time.time() - t0
        say("Making the 3D model · %s" % NAMES[eng], min(0.92, 0.12 + 0.8 * el / (el + avg)))
        q = s.get("%s/predictions/%s/result" % (video.API, rid), headers={"x-api-key": key}, timeout=60)
        if q.status_code >= 500:
            continue
        if q.status_code >= 400:
            raise Error(video._err(q, "Couldn't check the 3D model"))
        j = q.json()
        st = (j.get("status") or "").lower()
        if st == "completed":
            url = _glb_url(j.get("outputs")) or _glb_url(j)
            if not url:
                raise Error("MuAPI finished without a 3D file")
            say("Downloading the model", 0.95)
            g = s.get(url, timeout=300)
            g.raise_for_status()
            data = g.content
            if url.lower().split("?")[0].endswith(".zip"):
                import zipfile
                z = zipfile.ZipFile(io.BytesIO(data))
                name = next((n for n in z.namelist() if n.lower().endswith(".glb")), None)
                if not name:
                    raise Error("MuAPI's 3D file had no GLB in it")
                data = z.read(name)
            os.makedirs(os.path.dirname(out_path), exist_ok=True)
            with open(out_path, "wb") as fh:
                fh.write(data)
            pv = _pic_url(j.get("outputs"), urls) or _pic_url(j, urls)
            if pv:
                try:
                    pr = s.get(pv, timeout=60)
                    if pr.ok:
                        with open(os.path.splitext(out_path)[0] + ".preview" + os.path.splitext(pv.split("?")[0])[1], "wb") as fh:
                            fh.write(pr.content)
                except Exception:
                    pass
            return out_path
        if st in ("failed", "cancelled", "error"):
            raise Error("MuAPI couldn't make the 3D model: " + str(j.get("error") or st))
        if el > 1200:
            raise Error("MuAPI took too long")


def export(glb, fmt, out):
    """GLB as is; OBJ with trimesh when it's installed; FBX / IGES need Blender (FBX) — otherwise an error."""
    import shutil
    fmt = fmt.lower()
    if fmt == "glb":
        shutil.copyfile(glb, out)
        return out
    from . import model3d as _m3
    if fmt == "obj" and not _m3.find_blender():
        return write_obj(glb, out)          # shape only; with Blender the OBJ keeps its materials too
    if fmt in ("fbx", "obj"):
        from . import model3d
        import subprocess
        exe = model3d.find_blender()
        if not exe:
            raise Error("Saving as %s needs Blender on this computer (or save as GLB)." % fmt.upper())
        op = "bpy.ops.export_scene.fbx(filepath=o)" if fmt == "fbx" else "bpy.ops.wm.obj_export(filepath=o)"
        code = ("import bpy,sys;bpy.ops.wm.read_factory_settings(use_empty=True);"
                "bpy.ops.import_scene.gltf(filepath=sys.argv[-2]);o=sys.argv[-1];" + op)
        subprocess.run([exe, "-b", "--python-expr", code, "--", glb, out], check=True, timeout=300,
                       capture_output=True)
        return out
    if fmt == "iges":
        return write_iges_mesh(glb, out)
    raise Error("Unknown format %s" % fmt)


def glb_triangles(glb):
    """All triangles of a GLB as an (n, 3, 3) numpy array, with each node's place applied. No extra modules."""
    import json
    import struct
    import numpy as np
    data = open(glb, "rb").read()
    if data[:4] != b"glTF":
        raise Error("That isn't a GLB file")
    off, js, bin_ = 12, None, b""
    while off < len(data):
        ln, kind = struct.unpack_from("<II", data, off)
        chunk = data[off + 8: off + 8 + ln]
        if kind == 0x4E4F534A:
            js = json.loads(chunk.decode("utf-8"))
        elif kind == 0x004E4942:
            bin_ = chunk
        off += 8 + ln
    acc, views = js.get("accessors", []), js.get("bufferViews", [])
    CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}

    def read(i):
        a = acc[i]; v = views[a["bufferView"]]
        dt = np.dtype(CT[a["componentType"]]); n = NC[a["type"]]
        start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = v.get("byteStride") or dt.itemsize * n
        if stride == dt.itemsize * n:
            return np.frombuffer(bin_, dt, a["count"] * n, start).reshape(-1, n)
        rows = [np.frombuffer(bin_, dt, n, start + k * stride) for k in range(a["count"])]
        return np.array(rows)

    def mat(node):
        if "matrix" in node:
            return np.array(node["matrix"], dtype=float).reshape(4, 4).T
        t = np.eye(4)
        x, y, z, w = node.get("rotation", [0, 0, 0, 1])
        r = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                      [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                      [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        t[:3, :3] = r * np.array(node.get("scale", [1, 1, 1]))
        t[:3, 3] = node.get("translation", [0, 0, 0])
        return t
    tris = []
    nodes = js.get("nodes", [])

    def walk(i, m):
        nd = nodes[i]; m = m @ mat(nd)
        if "mesh" in nd:
            for pr in js["meshes"][nd["mesh"]]["primitives"]:
                if pr.get("mode", 4) != 4 or "POSITION" not in pr.get("attributes", {}):
                    continue
                pos = read(pr["attributes"]["POSITION"]).astype(float)
                pos = (np.c_[pos, np.ones(len(pos))] @ m.T)[:, :3]
                idx = read(pr["indices"]).ravel() if "indices" in pr else np.arange(len(pos))
                tris.append(pos[idx.reshape(-1, 3)])
        for c in nd.get("children", []):
            walk(c, m)
    scene = js.get("scenes", [{}])[js.get("scene", 0)] if js.get("scenes") else {"nodes": list(range(len(nodes)))}
    for i in scene.get("nodes", []):
        walk(i, np.eye(4))
    import numpy as np2
    return np2.concatenate(tris) if tris else np2.zeros((0, 3, 3))


def write_obj(glb, out):
    t = glb_triangles(glb)
    with open(out, "w") as fh:
        fh.write("# Vistiq 3D model\n")
        for tri in t:
            for p in tri:
                fh.write("v %.6f %.6f %.6f\n" % tuple(p))
        for k in range(len(t)):
            fh.write("f %d %d %d\n" % (3 * k + 1, 3 * k + 2, 3 * k + 3))
    return out


def write_iges_mesh(glb, out):
    """IGES (mesh): every triangle as a flat surface (IGES type 106 copious data lines would lose faces, so
    each face goes as a plane bounded by its edges). Opens in CAD as faceted surfaces, not smooth ones."""
    tris = glb_triangles(glb)
    lines_d, lines_p = [], []

    def add(etype, params):
        pid = len(lines_p) + 1
        did = len(lines_d) + 1
        text = ",".join(params) + ";"
        chunks = [text[i:i + 64] for i in range(0, len(text), 64)]
        for c in chunks:
            lines_p.append("%-64s%8d" % (c, did))
        lines_d.append("%8d%8d%8d%8d%8d%8d%8d%8d%8d" % (etype, pid, 0, 0, 0, 0, 0, 0, 0))
        lines_d.append("%8d%8d%8d%8d%8d%8s%8s%8s%8d" % (etype, 0, 0, len(chunks), 0, "", "", "", 0))
        return did
    f = lambda v: ("%.6f" % v)
    for tri in tris[:400000]:
        pts = list(tri) + [tri[0]]
        flat = []
        for p in pts:
            flat += [f(p[0]), f(p[1]), f(p[2])]
        add(106, ["106", "2", str(len(pts))] + flat)        # a closed polyline per face (IGES copious data, form 2)
    start = ["Vistiq 3D model, faceted (IGES mesh)"]
    glob = "1H,,1H;,6HVistiq,%dH%s,6HVistiq,6HVistiq,32,38,6,308,15,,1.0,2,2HMM,1,0.01,13H%s,0.001,10000.0,,,11,0,;" % (
        len(os.path.basename(out)), os.path.basename(out), time.strftime("%y%m%d.%H%M%S"))
    g_lines = [glob[i:i + 72] for i in range(0, len(glob), 72)]
    # fix directory sequence numbers (odd/even lines) and parameter back-pointers
    d_out = []
    for i in range(0, len(lines_d), 2):
        d_out.append(lines_d[i] + "D%7d" % (i + 1))
        d_out.append(lines_d[i + 1] + "D%7d" % (i + 2))
    p_out = []
    for i, ln in enumerate(lines_p):
        did = int(ln[64:72])
        p_out.append(ln[:64] + "%8d" % (2 * did - 1) + "P%7d" % (i + 1))
    with open(out, "w") as fh:
        for i, s in enumerate(start):
            fh.write("%-72sS%7d\n" % (s, i + 1))
        for i, s in enumerate(g_lines):
            fh.write("%-72sG%7d\n" % (s, i + 1))
        for s in d_out:
            fh.write(s + "\n")
        for s in p_out:
            fh.write(s + "\n")
        fh.write("S%7dG%7dD%7dP%7d%40sT%7d\n" % (len(start), len(g_lines), len(d_out), len(p_out), "", 1))
    return out
