"""3D models on the board and in Focus view (Dec 2026).

A 3D file (GLB / glTF / OBJ / FBX / STL) comes in as a picture with a live 3D layer on it:
the window draws the model with three.js, so nothing here renders. This module keeps a
copy of the model, makes the plain background picture and writes the layers file that
Focus view reads (the same one it keeps for painted layers)."""
import base64
import hashlib
import json
import os
import time

EXTS = (".glb", ".gltf", ".obj", ".fbx", ".stl", ".blend")
BG = (236, 238, 242)
SIZE = (1920, 1080)


def is_model(path):
    return os.path.isfile(path) and os.path.splitext(path)[1].lower() in EXTS


def models_dir(home):
    return os.path.join(home, "3D models")


def find_blender():
    """Blender on this computer (to turn .blend files into GLB), or None."""
    import glob
    import shutil
    import sys
    hit = shutil.which("blender")
    if hit:
        return hit
    if sys.platform == "darwin":
        cands = ["/Applications/Blender.app/Contents/MacOS/Blender"] + glob.glob("/Applications/Blender*.app/Contents/MacOS/Blender") + \
                glob.glob(os.path.expanduser("~/Applications/Blender*.app/Contents/MacOS/Blender"))
    elif sys.platform == "win32":
        pf = [os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", "")]
        cands = sorted(sum([glob.glob(os.path.join(p, "Blender Foundation", "*", "blender.exe")) for p in pf if p], []), reverse=True) + \
                glob.glob(os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Steam", "steamapps", "common", "Blender", "blender.exe"))
    else:
        cands = ["/usr/bin/blender", "/snap/bin/blender"]
    for c in cands:
        if c and os.path.isfile(c):
            return c
    return None


class NeedsBlender(Exception):
    pass


def from_blend(path, home, progress=None):
    """A .blend file as GLB, made by Blender itself in the background."""
    import subprocess
    exe = find_blender()
    if not exe:
        raise NeedsBlender("Opening .blend files needs Blender on this computer. Install Blender, or export your model as GLB / FBX / OBJ.")
    d = models_dir(home)
    os.makedirs(d, exist_ok=True)
    out = os.path.join(d, os.path.splitext(os.path.basename(path))[0] + ".glb")
    if os.path.isfile(out) and os.path.getmtime(out) >= os.path.getmtime(path):
        return out
    script = "import bpy; bpy.ops.export_scene.gltf(filepath=%r, export_format='GLB', export_apply=True)" % out
    if progress:
        progress(0.3)
    kw = {"creationflags": 0x08000000} if os.name == "nt" else {}
    r = subprocess.run([exe, "-b", path, "--python-expr", script], capture_output=True, timeout=600, **kw)
    if r.returncode != 0 or not os.path.isfile(out):
        raise RuntimeError("Blender couldn't export this file as GLB.")
    if progress:
        progress(1.0)
    return out


def prepare(path, home, progress=None):
    """Studio's model for a file brought in: a copy, or (for .blend) a GLB made from it."""
    if path.lower().endswith(".blend"):
        return from_blend(path, home, progress)
    return keep(path, home, progress)


def keep(path, home, progress=None):
    """Studio's own copy of the model (once), so moving the original never breaks it."""
    import shutil
    d = models_dir(home)
    os.makedirs(d, exist_ok=True)
    src = os.path.abspath(path)
    if src.lower().startswith(os.path.abspath(d).lower() + os.sep) or os.path.basename(os.path.dirname(src)) == ".models3d":
        return src
    base, ext = os.path.splitext(os.path.basename(src))
    size = os.path.getsize(src)
    for i in range(500):
        dst = os.path.join(d, base + ext if i == 0 else "%s_%d%s" % (base, i, ext))
        if not os.path.exists(dst):
            done, step = 0, 4 << 20
            with open(src, "rb") as a, open(dst + ".part", "wb") as b:
                while True:
                    chunk = a.read(step)
                    if not chunk:
                        break
                    b.write(chunk)
                    done += len(chunk)
                    if progress:
                        progress(done / max(1, size))
            os.replace(dst + ".part", dst)
            shutil.copystat(src, dst)
            return dst
        if os.path.getsize(dst) == size:
            return dst
    return src


def doc_dir(data_dir, path):
    """Where Focus view keeps a picture's layers (same rule as app.Api._doc_dir)."""
    return os.path.join(data_dir, "docs", hashlib.sha1(os.path.normcase(str(path)).encode("utf-8")).hexdigest()[:20])


def layer_for(model, name=None):
    return {"id": "L3d%x" % int(time.time() * 1000), "kind": "paint", "name": "3D · " + (name or os.path.basename(model)),
            "visible": True, "opacity": 1, "blend": "normal", "locked": False,
            "three": {"model": model, "name": name or os.path.basename(model)}}


def new_scene(path, home, data_dir, progress=None):
    """A plain picture with the model as its live 3D layer. Returns the picture's path."""
    from PIL import Image
    model = prepare(path, home, progress)
    name = os.path.basename(model)
    folder = os.path.join(home, "3D models")
    os.makedirs(folder, exist_ok=True)
    stem = os.path.splitext(name)[0]
    pic = os.path.join(folder, "%s · 3D.png" % stem)
    i = 1
    while os.path.exists(pic):
        i += 1
        pic = os.path.join(folder, "%s · 3D %d.png" % (stem, i))
    Image.new("RGB", SIZE, BG).save(pic, "PNG")
    d = doc_dir(data_dir, pic)
    os.makedirs(d, exist_ok=True)
    L = layer_for(model, name)
    meta = {"path": pic, "w": SIZE[0], "h": SIZE[1], "active": L["id"],
            "layers": [{"id": "base", "kind": "base", "name": "Background", "visible": True, "opacity": 1, "blend": "normal", "locked": False}, L]}
    with open(os.path.join(d, "doc.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh)
    return pic


def read(path):
    """The model file for the window, as base64 (three.js reads it there)."""
    with open(path, "rb") as fh:
        return base64.b64encode(fh.read()).decode("ascii")


def read_part(path, offset, size):
    """A piece of the model file (base64) and the file's full size: big models come in pieces, with progress."""
    total = os.path.getsize(path)
    with open(path, "rb") as fh:
        fh.seek(max(0, int(offset)))
        data = fh.read(max(0, int(size)))
    return {"b64": base64.b64encode(data).decode("ascii"), "total": total}
