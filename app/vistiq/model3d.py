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

EXTS = (".glb", ".gltf", ".obj", ".fbx", ".stl")
BG = (236, 238, 242)
SIZE = (1920, 1080)


def is_model(path):
    return os.path.isfile(path) and os.path.splitext(path)[1].lower() in EXTS


def models_dir(home):
    return os.path.join(home, "3D models")


def keep(path, home):
    """Studio's own copy of the model (once), so moving the original never breaks it."""
    import shutil
    d = models_dir(home)
    os.makedirs(d, exist_ok=True)
    src = os.path.abspath(path)
    if src.lower().startswith(os.path.abspath(d).lower() + os.sep):
        return src
    base, ext = os.path.splitext(os.path.basename(src))
    size = os.path.getsize(src)
    for i in range(500):
        dst = os.path.join(d, base + ext if i == 0 else "%s_%d%s" % (base, i, ext))
        if not os.path.exists(dst):
            shutil.copy2(src, dst)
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


def new_scene(path, home, data_dir):
    """A plain picture with the model as its live 3D layer. Returns the picture's path."""
    from PIL import Image
    model = keep(path, home)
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
