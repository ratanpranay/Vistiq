"""The window and the bridge between it and the engine.

The interface is plain HTML in ../ui, shown by pywebview (Edge WebView2 on
Windows). JavaScript calls the methods of `Api`; the app answers by calling
`vistiq.event(...)` in the page.
"""
import json
import logging
import os
import glob
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid

import webview

from . import engine_setup, flavor, imaging, models, tiles, updater, workflow as wf
from .engine import Engine, EngineError, _local
from .settings import Settings, data_dir

log = logging.getLogger("vistiq")


def find_photoshop():
    """Photoshop.exe, newest version first (Windows)."""
    import glob
    roots = [os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramW6432", r"C:\Program Files")]
    found = []
    for r in roots:
        found += glob.glob(os.path.join(r, "Adobe", "Adobe Photoshop*", "Photoshop.exe"))
    import re
    year = lambda f: max([int(y) for y in re.findall(r"(20\d\d)", f)] or [0])
    return sorted(set(found), key=year)[-1] if found else None


class Api:
    def __init__(self, app):
        self._app = app

    # state

    def init(self):
        a = self._app
        return {
            "version": a.version,
            "settings": a.settings.all(),
            "engine": {"state": a.engine.state, "message": a.engine.message,
                       "models": a.engine.models},
            "items": [a.public(i) for i in a.items],
            "notice": a.notice,
            "update": a.updater.info(),
            "models": a.model_info(),
            "flavor": "studio" if flavor.STUDIO else "vistiq",
        }

    def lens(self, item_id, u, v, lens_px, zoom, out_px):
        """What the magnifier shows at a point of a finished image."""
        a = self._app
        item = next((i for i in a.items if i["id"] == item_id), None)
        if not item or not item.get("out_path") or not os.path.isfile(item["out_path"]):
            return None
        try:
            with a._lens_lock:
                return a._lens.cut(item["path"], item["out_path"], float(u), float(v),
                                   float(lens_px), float(zoom), max(64, min(1100, int(out_px))))
        except Exception:
            log.exception("magnifier failed")
            return None

    def estimates(self):
        """Seconds each image waiting to be upscaled should take with the
        current settings, from how long this PC took before (0 = unknown)."""
        return self._app.estimates()

    def studio_custom_get(self):
        """Dec 2026 (12th): the person's own Variations word pairs and colour palettes, the same in every project."""
        v = self._app.settings.get("studio_custom") or {}
        return {"pairs": v.get("pairs") or [[], [], []], "pals": v.get("pals") or []}

    def studio_custom_set(self, value):
        v = value if isinstance(value, dict) else {}
        pairs = [[[str(a)[:24], str(b)[:24]] for a, b in (g or [])[:30]] for g in (v.get("pairs") or [[], [], []])[:3]]
        pals = [[str(n)[:40], [str(c)[:9] for c in (cs or [])[:4]]] for n, cs in (v.get("pals") or [])[:60]]
        self._app.settings.set("studio_custom", {"pairs": pairs, "pals": pals})
        return True

    def set_setting(self, key, value):
        if key == "max_res":
            value = int(value) if int(value) in wf.SIZES else wf.LIMIT
        self._app.settings.set(key, value)
        return self._app.settings.all()

    # adding images

    def choose_files(self):
        win = self._app.window
        picked = win.create_file_dialog(
            webview.OPEN_DIALOG, allow_multiple=True,
            file_types=("Images (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.tif;*.tiff)", "All files (*.*)"))
        return self._app.add(list(picked or []))

    def choose_folder_images(self):
        picked = self._app.window.create_file_dialog(webview.FOLDER_DIALOG)
        return self._app.add(list(picked or []))

    def paste(self):
        try:
            from PIL import ImageGrab
            grabbed = ImageGrab.grabclipboard()
        except Exception:
            grabbed = None
        if grabbed is None:
            return []
        if isinstance(grabbed, list):
            return self._app.add(grabbed)
        folder = os.path.join(data_dir(), "pasted")
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, "pasted_%s.png" % time.strftime("%Y%m%d_%H%M%S"))
        grabbed.save(path, "PNG")
        return self._app.add([path])

    def remove(self, item_id):
        self._app.items = [i for i in self._app.items
                           if not (i["id"] == item_id and i["status"] != "running")]
        return True

    def clear(self):
        self._app.items = [i for i in self._app.items if i["status"] == "running"]
        return True

    # output

    def choose_output(self):
        picked = self._app.window.create_file_dialog(
            webview.FOLDER_DIALOG, directory=self._app.settings.get("out_dir") or "")
        if picked:
            self._app.settings.set("out_dir", picked[0])
        return self._app.settings.get("out_dir")

    def open_output(self):
        folder = self._app.settings.get("out_dir")
        os.makedirs(folder, exist_ok=True)
        _open(folder)

    def reveal(self, path):
        if path and os.path.exists(path):
            if sys.platform == "win32":
                subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])
            else:
                _open(os.path.dirname(path))

    # work

    def start(self):
        return self._app.start()

    def enqueue(self, item_id):
        return self._app.enqueue(item_id)

    def cancel(self):
        self._app.cancel()

    # engine setup

    def setup_info(self):
        name, vram = engine_setup.gpu()
        key = engine_setup.suggested_model(vram)
        models = []
        for m in engine_setup.MODELS:
            models.append({"key": m["key"], "name": "Vistiq " + m["name"], "about": m["about"],
                           "size": engine_setup.sizes(m["key"]).get("model", 0)})
        rest = engine_setup.sizes(key)
        return {"gpu": name, "vram": vram, "suggested": key, "models": models,
                "engine_size": rest.get("engine", 0) + rest.get("vae", 0),
                "free": round(engine_setup.free_gb(engine_setup.home())),
                "running": bool(self._app.installer)}

    def install_engine(self, model_key):
        return self._app.install(model_key)

    def cancel_install(self):
        if self._app.installer:
            self._app.installer.cancel()

    def import_models(self):
        picked = self._app.window.create_file_dialog(webview.FOLDER_DIALOG)
        if not picked:
            return []
        return engine_setup.import_models(picked[0])

    # models

    def model_info(self):
        return self._app.model_info()

    def download_model(self, key):
        return self._app.downloads.start(key)

    def cancel_model_download(self):
        self._app.downloads.cancel()

    def remove_model(self, key):
        msg = models.remove(key, self._app._model_in_use)
        if not msg:
            self._app.engine.refresh_models()
        self._app.emit("models", self._app.model_info())
        return msg

    # updates

    def update_info(self):
        return self._app.updater.info()

    def check_updates(self):
        self._app.updater.check_async()
        return True

    def restart(self):
        return self._app.restart()

    def stop_engine(self):
        if self._app._worker and self._app._worker.is_alive():
            return False
        self._app.engine.stop_own()
        self._app.emit("engine", {"state": "stopped", "message": "Engine stopped. It starts again the next time you upscale.", "models": self._app.engine.models})
        return True

    def engine_state(self):
        """Where the engine stands right now, for a window that may have
        missed the news (see boot() in app.js)."""
        a = self._app
        return {"engine": {"state": a.engine.state, "message": a.engine.message,
                           "models": a.engine.models},
                "models": a.model_info()}

    def retry_engine(self):
        self._app.connect_async()

    def choose_comfy(self):
        picked = self._app.window.create_file_dialog(webview.FOLDER_DIALOG)
        if picked:
            self._app.settings.set("comfy_path", picked[0])
            self._app.connect_async()
        return self._app.settings.get("comfy_path")

    def open_logs(self):
        _open(os.path.join(data_dir(), "logs"))

    # Vistiq Studio

    def studio_status(self):
        return self._app.studio.status() if self._app.studio else None

    def studio_online_key(self, key):
        """Add (or, with "", remove) the Google key for Nano Banana; checked with Google first."""
        from . import online
        st = self._app.settings
        key = (key or "").strip()
        if not key:
            st.set("nb_key", ""); st.set("nb_ok", False)
            return {"ok": True}
        ok, msg = online.check_key(key)
        if not ok:
            return {"ok": False, "error": msg}
        st.set("nb_key", key); st.set("nb_ok", True); st.set("nb_on", True)
        return {"ok": True}

    def studio_online_set(self, on=None, limit=None):
        st = self._app.settings
        if on is not None:
            st.set("nb_on", bool(on))
        if limit is not None:
            try:
                st.set("nb_limit", max(0.0, float(limit)))
            except (TypeError, ValueError):
                pass
        return True

    def studio_onboarded(self):
        self._app.settings.set("onboarded", True)
        return True

    def studio_setup(self, juice=False):
        return self._app.studio.setup(bool(juice))

    def studio_balance_refresh(self):
        """The MuAPI balance, asked for now (after a top-up)."""
        from . import online
        online.mu_balance_refresh()
        return online.mu_balance(self._app.settings, wait=True)

    def studio_cancel(self):
        self._app.studio.cancel()

    def studio_take_from(self, folder=""):
        if not folder:
            picked = self._app.window.create_file_dialog(webview.FOLDER_DIALOG)
            if not picked:
                return False
            folder = picked[0]
        if not os.path.isdir(folder):
            return False
        return self._app.studio.take_from(folder)

    def studio_choose_home(self):
        from . import studio
        picked = self._app.window.create_file_dialog(webview.FOLDER_DIALOG,
                                                     directory=studio.home(self._app.settings))
        if picked:
            self._app.settings.set("studio_home", picked[0])
            if self._app.settings.get("out_dir") in (studio.outputs_dir(), studio.upscale_dir()):
                self._app.settings.set("out_dir", studio.upscale_dir(self._app.settings))
            studio.write_model_paths(self._app.settings)
        return self._app.studio.status()

    def studio_pick(self):
        picked = self._app.window.create_file_dialog(
            webview.OPEN_DIALOG, allow_multiple=False,
            file_types=("Images (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.tif;*.tiff)", "All files (*.*)"))
        from . import studio
        return _image_info(studio.keep_copy(picked[0], self._app.settings)) if picked else None

    def studio_pick_path(self):
        """Just the file chosen (the board shows where it lands while it's read)."""
        picked = self._app.window.create_file_dialog(
            webview.OPEN_DIALOG, allow_multiple=False,
            file_types=("Images (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.tif;*.tiff)", "All files (*.*)"))
        from . import studio
        return studio.keep_copy(picked[0], self._app.settings) if picked else None

    def studio_image(self, path):
        return _image_info(path)

    def studio_image_shown(self, path):
        """The picture as you see it on the board: its layers flattened, when it has any (Dec 2026)."""
        try:
            flat = os.path.join(self._doc_dir(path), "flat.jpg")
            if os.path.isfile(flat):
                info = _image_info(flat)
                if info:
                    info["path"] = path
                    return info
        except Exception:
            pass
        return _image_info(path)

    # Dec 2026: Photoshop files with their layers (read and written by PhotoCraft's engine in the window).
    def studio_psd_pick(self):
        picked = self._app.window.create_file_dialog(
            webview.OPEN_DIALOG, allow_multiple=False,
            file_types=("Photoshop (*.psd;*.psb)", "Images (*.png;*.jpg;*.jpeg;*.webp;*.tif;*.tiff)", "All files (*.*)"))
        return picked[0] if picked else None

    def studio_abr_pick(self):
        picked = self._app.window.create_file_dialog(
            webview.OPEN_DIALOG, allow_multiple=False, file_types=("Photoshop brushes (*.abr)", "All files (*.*)"))
        return picked[0] if picked else None

    def studio_read_b64(self, path):
        import base64
        try:
            real = self._app.studio.real_path(path)
            with open(real, "rb") as fh:
                return base64.b64encode(fh.read()).decode("ascii")
        except Exception as exc:
            log.warning("couldn't read %s: %s", path, exc)
            return None

    def studio_save_bytes(self, b64, name, ext="psd"):
        """Asks where, then writes the file. Returns the path, or None when cancelled."""
        import base64
        types = {"psd": ("Photoshop (*.psd)",), "png": ("PNG (*.png)",)}.get(ext, ("All files (*.*)",))
        picked = self._app.window.create_file_dialog(webview.SAVE_DIALOG, save_filename=name, file_types=types)
        if not picked:
            return None
        dest = picked if isinstance(picked, str) else picked[0]
        if not dest.lower().endswith("." + ext):
            dest += "." + ext
        try:
            with open(dest, "wb") as fh:
                fh.write(base64.b64decode(b64))
            return dest
        except Exception as exc:
            log.warning("couldn't save %s: %s", dest, exc)
            return None

    def studio_flatten(self, path, spec):
        """The picture as it looks with its Studio layers, flattened at full size
        (for Upscale, Photoshop, the board…). Saved next to the sketches."""
        try:
            from .studio_jobs import flatten_layers, load_rgb
            st = self._app.studio
            src = st.real_path(path)
            out = flatten_layers(load_rgb(src), spec or {})
            folder = os.path.join(st.home_dir(), "Sketches")
            os.makedirs(folder, exist_ok=True)
            stem = os.path.splitext(os.path.basename(src))[0]
            dest = os.path.join(folder, "%s · flat.png" % stem)
            out.save(dest, "PNG")
            return _image_info(dest)
        except Exception as exc:
            log.warning("couldn't flatten the layers: %s", exc)
            return None

    def studio_freeze(self, path, name=""):
        """A still copy of the Live picture to sketch on (Photoshop stays as it is)."""
        try:
            return _image_info(self._app.studio.freeze(path, name))
        except Exception as exc:
            log.warning("couldn't copy the live picture: %s", exc)
            return None

    def studio_magic_warm(self):
        try:
            return self._app.studio.magic_warm()
        except Exception:
            return False

    def studio_magic_erase(self, image, mask):
        try:
            return {"patch": self._app.studio.magic_erase(image, mask)}
        except Exception as exc:
            log.exception("magic eraser failed")
            return {"error": "The magic eraser couldn't run: %s" % exc}

    def studio_phone(self, on=True):
        """Upload from phone: start (or stop) the little page and give its QR code."""
        from . import phonedrop, segno
        st = self._app.studio
        if not hasattr(self, "_phone"):
            def got(path, token=""):
                info = _image_info(path)
                if info or token:
                    st.emit("studio-dropped", {"target": "board", "images": [info] if info else [], "from": "phone",
                                               "token": token})

            def going(token, name, fraction, failed=False):
                st.emit("studio-uploading", {"target": "board", "token": token, "names": [name],
                                             "fraction": fraction, "failed": failed, "from": "phone"})
            self._phone = phonedrop.PhoneDrop(os.path.join(data_dir(), "pasted"), got, going)
        if not on:
            self._phone.stop()
            return {"on": False}
        try:
            url = self._phone.start()
        except Exception as exc:
            return {"error": str(exc)}
        return {"on": True, "url": url, "qr": segno.make(url, error="m").svg_data_uri(scale=6, border=2)}

    def studio_region(self, path, u0, v0, u1, v1, out_w, look=False):
        """A sharp piece of a picture (fractions of its width/height), at most out_w pixels wide: what's on screen
        when zoomed in past the preview's resolution."""
        try:
            from PIL import Image, ImageOps
            import base64, io
            src = self._app.studio.real_path(path)
            flat = os.path.join(self._doc_dir(path), "flat.jpg") if look else ""
            if flat and os.path.isfile(flat):      # the board shows a picture with layers as it looks with them
                src = flat
            im = Image.open(src)
            im = ImageOps.exif_transpose(im)
            W, H = im.size
            box = (max(0, int(u0 * W)), max(0, int(v0 * H)), min(W, int(round(u1 * W))), min(H, int(round(v1 * H))))
            if box[2] - box[0] < 2 or box[3] - box[1] < 2:
                return None
            im = im.crop(box).convert("RGB")
            ow = max(16, min(int(out_w or 2000), 4096))
            if im.width > ow:
                im = im.resize((ow, max(1, round(im.height * ow / im.width))), Image.LANCZOS)
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=90)
            return {"src": "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii"),
                    "u0": box[0] / W, "v0": box[1] / H, "u1": box[2] / W, "v1": box[3] / H}
        except Exception as exc:
            log.info("region: %s", exc)
            return None

    def studio_month(self):
        """Pictures made on this computer this month (files in Outputs, not online ones), for the usage panel."""
        try:
            from . import studio as _st
            root = _st.outputs_dir(self._app.settings)
            t = time.localtime()
            start = time.mktime((t.tm_year, t.tm_mon, 1, 0, 0, 0, 0, 0, -1))
            n = 0
            for d, _dirs, files in os.walk(root):
                for f in files:
                    if f.lower().endswith((".png", ".jpg", ".jpeg", ".webp")) and "NanoBanana" not in f:
                        try:
                            if os.path.getmtime(os.path.join(d, f)) >= start:
                                n += 1
                        except OSError:
                            pass
            return {"local": n}
        except Exception as exc:
            log.info("month: %s", exc)
            return {"local": 0}

    def studio_stats(self):
        """Graphics card, processor and memory, for the little bar under the canvas."""
        try:
            from .sysmon import monitor
            return monitor.read()
        except Exception as exc:
            log.info("stats: %s", exc)
            return None

    def studio_blank(self, w=1240, h=1754):
        """A blank white canvas (default A4 at 150 DPI) saved in Vistiq Studio/Sketches."""
        from PIL import Image
        w = max(64, min(8192, int(w))); h = max(64, min(8192, int(h)))
        folder = os.path.join(self._app.studio.home_dir(), "Sketches")
        os.makedirs(folder, exist_ok=True)
        n = 1
        while os.path.exists(os.path.join(folder, "Sketch %d.png" % n)):
            n += 1
        path = os.path.join(folder, "Sketch %d.png" % n)
        Image.new("RGB", (w, h), (255, 255, 255)).save(path, "PNG", dpi=(150, 150))
        return _image_info(path)

    def studio_paste(self):
        try:
            from PIL import ImageGrab
            grabbed = ImageGrab.grabclipboard()
        except Exception:
            grabbed = None
        if grabbed is None:
            return None
        if isinstance(grabbed, list):
            paths = [p for p in grabbed if imaging.is_image(p)]
            from . import studio
            return _image_info(studio.keep_copy(paths[0], self._app.settings)) if paths else None
        folder = os.path.join(data_dir(), "pasted")
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, "pasted_%s.png" % time.strftime("%Y%m%d_%H%M%S"))
        grabbed.save(path, "PNG")
        return _image_info(path)

    # -- the board: one infinite canvas of tiles, saved next to the settings --

    # -- projects (Nov 2026): each project is one board of tiles, plus its Photoshop / Affinity tab.
    # Kept in <data>/projects/index.json and <data>/projects/<id>/board.json. The old single
    # board.json becomes the first project, "My board".

    def _projects_dir(self):
        return os.path.join(data_dir(), "projects")

    def _projects(self):
        d = self._projects_dir()
        idx = os.path.join(d, "index.json")
        try:
            with open(idx, encoding="utf-8") as fh:
                data = json.load(fh)
            if data.get("projects") or data.get("migrated"):
                data.setdefault("projects", []); data.setdefault("trash", [])
                return data
        except Exception:
            pass
        # The old single board becomes "My board", only if it had pictures: a fresh
        # install starts with no projects (Nov 2026).
        old = os.path.join(data_dir(), "board.json")
        new = os.path.join(d, "myboard", "board.json")
        had = False
        try:
            with open(old, encoding="utf-8") as fh:
                had = any(t.get("path") for t in (json.load(fh).get("tiles") or []))
        except Exception:
            pass
        now = time.time()
        data = {"migrated": True, "trash": [], "projects": []}
        if had:
            os.makedirs(os.path.join(d, "myboard"), exist_ok=True)
            if not os.path.isfile(new):
                shutil.copyfile(old, new)
            data["projects"].append({"id": "myboard", "name": "My board", "created": now, "edited": now,
                                     "cover": "", "cover_set": False})
        self._projects_save(data)
        return data

    def _projects_save(self, data):
        d = self._projects_dir()
        os.makedirs(d, exist_ok=True)
        tmp = os.path.join(d, "index.json.tmp")
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(data, fh)
        os.replace(tmp, os.path.join(d, "index.json"))

    def _project(self, data, pid):
        for pr in data["projects"]:
            if pr["id"] == pid:
                return pr
        return None

    def _board_path(self, pid):
        safe = "".join(c for c in str(pid or "myboard") if c.isalnum() or c in "-_") or "myboard"
        return os.path.join(self._projects_dir(), safe, "board.json")

    def _board_read(self, pid):
        try:
            with open(self._board_path(pid), encoding="utf-8") as fh:
                return json.load(fh)
        except Exception:
            return None

    def _board_write(self, pid, board):
        path = self._board_path(pid)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(board, fh)
        os.replace(tmp, path)

    def studio_clip_seq(self):
        """Windows' clipboard change counter: a picture copied elsewhere after a tile copy wins Ctrl V."""
        try:
            if sys.platform == "win32":
                import ctypes
                return int(ctypes.windll.user32.GetClipboardSequenceNumber())
        except Exception:
            pass
        return 0

    def studio_projects(self):
        """All projects, newest edit first, with how many pictures each has and its cover."""
        try:
            data = self._projects()
            out = []
            for pr in data["projects"]:
                b = self._board_read(pr["id"]) or {}
                tiles = [t for t in b.get("tiles", []) if t.get("path")]
                out.append(dict(pr, count=len(tiles), covers=[t["path"] for t in sorted(tiles, key=lambda t: -(t.get("made") or 0))[:3]]))
            return out
        except Exception as exc:
            log.warning("projects: %s", exc)
            return []

    def studio_project_new(self, name):
        data = self._projects()
        import uuid as _u
        pid = "p" + _u.uuid4().hex[:10]
        now = time.time()
        pr = {"id": pid, "name": (name or "").strip() or "New project", "created": now, "edited": now, "cover": "", "cover_set": False}
        data["projects"].append(pr)
        self._projects_save(data)
        self._board_write(pid, {"tiles": [], "view": {"x": 60, "y": 40, "z": 0.8}})
        return pr

    def studio_project_rename(self, pid, name):
        data = self._projects()
        pr = self._project(data, pid)
        if pr and (name or "").strip():
            pr["name"] = name.strip()
            self._projects_save(data)
        return pr

    def _trash_dir(self, pid=""):
        return os.path.join(self._projects_dir(), "_trash", pid)

    def studio_project_delete(self, pid):
        """Into the Trash: the project and its board can come back from there for 30 days. The
        pictures themselves always stay in the Library."""
        data = self._projects()
        pr = self._project(data, pid)
        if not pr:
            return False
        data["projects"] = [p for p in data["projects"] if p["id"] != pid]
        src = os.path.dirname(self._board_path(pid))
        if os.path.isdir(src):
            os.makedirs(self._trash_dir(), exist_ok=True)
            shutil.rmtree(self._trash_dir(pid), ignore_errors=True)
            shutil.move(src, self._trash_dir(pid))
        data["trash"] = [t for t in data.get("trash", []) if t["id"] != pid] + [dict(pr, deleted=time.time())]
        self._projects_save(data)
        return True

    def studio_trash(self):
        """Deleted projects, newest first (ones older than 30 days are emptied out first)."""
        try:
            data = self._projects()
            keep, now = [], time.time()
            for t in data.get("trash", []):
                if now - (t.get("deleted") or now) > 30 * 86400:
                    shutil.rmtree(self._trash_dir(t["id"]), ignore_errors=True)
                else:
                    keep.append(t)
            if len(keep) != len(data.get("trash", [])):
                data["trash"] = keep
                self._projects_save(data)
            out = []
            for t in sorted(keep, key=lambda t: -(t.get("deleted") or 0)):
                b = {}
                try:
                    with open(os.path.join(self._trash_dir(t["id"]), "board.json"), encoding="utf-8") as fh:
                        b = json.load(fh)
                except Exception:
                    pass
                tiles = [k for k in b.get("tiles", []) if k.get("path")]
                out.append(dict(t, count=len(tiles), covers=[k["path"] for k in sorted(tiles, key=lambda k: -(k.get("made") or 0))[:3]],
                                days_left=max(0, 30 - int((now - (t.get("deleted") or now)) / 86400))))
            return out
        except Exception as exc:
            log.warning("trash: %s", exc)
            return []

    def studio_trash_restore(self, pid):
        data = self._projects()
        t = next((x for x in data.get("trash", []) if x["id"] == pid), None)
        if not t:
            return False
        dst = os.path.dirname(self._board_path(pid))
        if os.path.isdir(self._trash_dir(pid)) and not os.path.isdir(dst):
            shutil.move(self._trash_dir(pid), dst)
        data["trash"] = [x for x in data["trash"] if x["id"] != pid]
        pr = {k: v for k, v in t.items() if k != "deleted"}
        pr["edited"] = time.time()
        data["projects"].append(pr)
        self._projects_save(data)
        return pr

    def _unused_imports(self):
        """Studio's own copies of pictures brought in that no project (or the trash) uses any more."""
        from . import studio
        d = studio.imported_dir(self._app.settings)
        if not os.path.isdir(d):
            return []
        used = ""
        root = self._projects_dir()
        for dp, _dn, fn in os.walk(root):
            for f in fn:
                if f.endswith(".json"):
                    try:
                        with open(os.path.join(dp, f), encoding="utf-8") as fh:
                            used += fh.read().replace("\\\\", "/").replace("\\", "/").lower()
                    except Exception:
                        pass
        out = []
        for f in os.listdir(d):
            full = os.path.join(d, f)
            # copies from the last day stay: the picture may be open right now without being on a board
            if os.path.isfile(full) and f.lower() not in used and time.time() - os.path.getmtime(full) > 86400:
                out.append(full)
        return out

    def studio_cleanup_scan(self):
        files = self._unused_imports()
        return {"count": len(files), "bytes": sum(os.path.getsize(f) for f in files if os.path.isfile(f))}

    def studio_cleanup_run(self):
        """Moves the unused copies to the Recycle Bin when it can, otherwise deletes them."""
        files, n, size = self._unused_imports(), 0, 0
        send2trash = _recycle_fn()
        for f in files:
            try:
                b = os.path.getsize(f)
                if send2trash:
                    send2trash(f)
                else:
                    os.remove(f)
                n += 1; size += b
            except Exception as exc:
                log.warning("couldn't clean %s: %s", f, exc)
        return {"count": n, "bytes": size, "bin": bool(send2trash)}

    def studio_wipe_list(self):
        """What 'Delete everything' would remove (shown in the first warning)."""
        from . import wipe
        return {"paths": wipe.targets(self._app.settings), "word": wipe.WORD}

    def studio_wipe_all(self, word=""):
        """Delete all downloaded models, made files, projects and settings, then close.
        Needs the confirm word typed exactly."""
        from . import wipe
        if (word or "").strip() != wipe.WORD:
            return {"ok": False, "error": "Type %s to confirm." % wipe.WORD}
        app = self._app
        if app._worker and app._worker.is_alive() or app.installer:
            return {"ok": False, "error": "Wait until the current job or download has finished, or stop it first."}
        paths = wipe.targets(app.settings)
        log.warning("deleting everything: %s", paths)
        for eng in (getattr(app, "engine", None), getattr(getattr(app, "studio", None), "engine", None)):
            try:
                if eng:
                    getattr(eng, "stop_own", eng.stop)()   # stop the engines too (before shutdown lets go of them)
            except Exception:
                log.exception("couldn't stop an engine")
        app.shutdown()
        try:
            wipe.start(paths)
        except Exception as exc:
            log.exception("couldn't start the delete")
            return {"ok": False, "error": "Couldn't start: %s" % exc}
        threading.Timer(0.5, lambda: app.window.destroy()).start()
        return {"ok": True}

    def studio_trash_forget(self, pid=""):
        """Delete for good: one project, or the whole Trash when pid is empty."""
        data = self._projects()
        gone = [x for x in data.get("trash", []) if not pid or x["id"] == pid]
        for x in gone:
            shutil.rmtree(self._trash_dir(x["id"]), ignore_errors=True)
        data["trash"] = [x for x in data.get("trash", []) if x not in gone]
        self._projects_save(data)
        return True

    def studio_project_cover(self, pid, path):
        data = self._projects()
        pr = self._project(data, pid)
        if pr:
            pr["cover"], pr["cover_set"] = path or "", bool(path)
            self._projects_save(data)
        return pr

    def studio_board_get(self, pid="myboard"):
        self._projects()
        return self._board_read(pid or "myboard")

    def studio_board_save(self, board, pid="myboard"):
        try:
            self._board_write(pid or "myboard", board)
            data = self._projects()
            pr = self._project(data, pid or "myboard")
            if not pr and any(t.get("path") for t in board.get("tiles", [])) and not any(x["id"] == (pid or "myboard") for x in data.get("trash", [])):
                now = time.time()          # a picture added with no project open: it gets one
                pr = {"id": pid or "myboard", "name": "My board", "created": now, "edited": now, "cover": "", "cover_set": False}
                data["projects"].append(pr)
            if pr:
                pr["edited"] = time.time()
                if not pr.get("cover_set"):      # the newest picture is the cover, until you pick one
                    tiles = [t for t in board.get("tiles", []) if t.get("path")]
                    pr["cover"] = max(tiles, key=lambda t: t.get("made") or 0)["path"] if tiles else ""
                self._projects_save(data)
            return True
        except Exception as exc:
            log.warning("couldn't save the board: %s", exc)
            return False

    def studio_board_append(self, pid, tiles, nodes=None):
        """Tiles copied or moved into another project: they land on its board, to the right."""
        try:
            b = self._board_read(pid) or {"tiles": [], "view": {"x": 60, "y": 40, "z": 0.8}}
            have = [t for t in b.get("tiles", []) if t.get("path")]
            x0 = max([t.get("x", 0) for t in have] or [-390]) + 390
            y0 = min([t.get("y", 0) for t in have] or [0])
            nodes = nodes or []
            xs = [t.get("x", 0) for t in tiles + nodes] or [0]
            ys = [t.get("y", 0) for t in tiles + nodes] or [0]
            for t in tiles + nodes:
                t["x"] = x0 + t.get("x", 0) - min(xs)
                t["y"] = y0 + t.get("y", 0) - min(ys)
            b.setdefault("tiles", []).extend(tiles)
            if nodes:
                b.setdefault("nodes", []).extend(nodes)
            self.studio_board_save(b, pid)
            return True
        except Exception as exc:
            log.warning("couldn't add tiles to %s: %s", pid, exc)
            return False

    def studio_strip_get(self):
        """The results strips of Create and Reference, as they were when the app closed."""
        try:
            with open(os.path.join(data_dir(), "strip.json"), encoding="utf-8") as fh:
                return json.load(fh)
        except Exception:
            return None

    def studio_strip_save(self, strip):
        path = os.path.join(data_dir(), "strip.json")
        tmp = path + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(strip, fh)
            os.replace(tmp, path)
            return True
        except Exception as exc:
            log.warning("couldn't save the results strip: %s", exc)
            return False

    # -- the layers of each picture, kept between sessions ----------------------------
    def _doc_dir(self, path):
        import hashlib
        return os.path.join(data_dir(), "docs", hashlib.sha1(os.path.normcase(str(path)).encode("utf-8")).hexdigest()[:20])

    def studio_doc_save(self, path, data):
        """Layers as PNGs plus a flattened look for the board. An empty picture clears it."""
        import base64
        d = self._doc_dir(path)
        try:
            layers = data.get("layers") or []
            if not any(L.get("png") or L.get("three") for L in layers) and not data.get("flat"):
                shutil.rmtree(d, ignore_errors=True)
                return True
            os.makedirs(d, exist_ok=True)
            for f in os.listdir(d):
                if f.startswith("L_"):
                    os.remove(os.path.join(d, f))
            meta = {"path": path, "w": data.get("w"), "h": data.get("h"), "active": data.get("active"), "layers": []}
            for L in layers:
                png, item = L.get("png") or "", {k: L.get(k) for k in ("id", "kind", "name", "visible", "opacity", "blend", "locked", "three", "image", "group", "adj")}
                if png:
                    item["file"] = "L_%s.png" % "".join(c for c in str(L.get("id")) if c.isalnum())
                    with open(os.path.join(d, item["file"]), "wb") as fh:
                        fh.write(base64.b64decode(png.split(",", 1)[1]))
                meta["layers"].append(item)
            flat = os.path.join(d, "flat.jpg")
            if data.get("flat"):
                with open(flat, "wb") as fh:
                    fh.write(base64.b64decode(data["flat"].split(",", 1)[1]))
            elif os.path.isfile(flat):
                os.remove(flat)
            tmp = os.path.join(d, "doc.json.tmp")
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(meta, fh)
            os.replace(tmp, os.path.join(d, "doc.json"))
            return True
        except Exception as exc:
            log.warning("couldn't keep the layers: %s", exc)
            return False

    def studio_result_counts(self, paths):
        try:
            return self._app.studio.counts(paths)
        except Exception:
            return {}

    def studio_results_for(self, name, path=None):
        try:
            return self._app.studio.results_for(name, path)
        except Exception as exc:
            log.warning("results for %s: %s", name, exc)
            return []

    def studio_doc_get(self, path):
        import base64
        d = self._doc_dir(path)
        try:
            with open(os.path.join(d, "doc.json"), encoding="utf-8") as fh:
                meta = json.load(fh)
        except Exception:
            return None
        for L in meta.get("layers", []):
            f = L.pop("file", None)
            if f and os.path.isfile(os.path.join(d, f)):
                with open(os.path.join(d, f), "rb") as fh:
                    L["png"] = "data:image/png;base64," + base64.b64encode(fh.read()).decode("ascii")
        return meta

    def studio_thumb(self, path):
        """A small picture for a board tile (a full preview is too big for many tiles).
        A picture with Studio layers shows as it looks with them."""
        flat = os.path.join(self._doc_dir(path), "flat.jpg")
        if os.path.isfile(flat):
            try:
                return imaging.preview_small(flat)
            except Exception:
                pass
        try:
            path = self._app.studio.real_path(path)
            if path.lower().endswith(".mp4"):          # a video tile shows its first frame (saved beside it)
                path = path + ".jpg"
            if not os.path.isfile(path):
                return None
            return imaging.preview_small(path)
        except Exception:
            return None

    def studio_save_copy(self, path):
        """Save a copy of a picture where the user picks (board → Save a copy)."""
        path = self._app.studio.real_path(path)
        picked = self._app.window.create_file_dialog(webview.SAVE_DIALOG, save_filename=os.path.basename(path))
        if not picked:
            return None
        dest = picked if isinstance(picked, str) else picked[0]
        shutil.copyfile(path, dest)
        return os.path.basename(dest)

    def studio_save_copies(self, paths):
        """Save copies of several pictures into a folder the user picks (board → Download)."""
        picked = self._app.window.create_file_dialog(webview.FOLDER_DIALOG)
        if not picked:
            return None
        folder = picked if isinstance(picked, str) else picked[0]
        n = 0
        for p in (paths or [])[:200]:
            try:
                src = self._app.studio.real_path(p)
                base, ext = os.path.splitext(os.path.basename(src))
                dest, i = os.path.join(folder, base + ext), 1
                while os.path.exists(dest):
                    dest, i = os.path.join(folder, "%s (%d)%s" % (base, i, ext)), i + 1
                shutil.copyfile(src, dest)
                n += 1
            except Exception:
                pass
        return {"n": n, "dir": os.path.basename(folder.rstrip("/\\")) or folder}

    def studio_export(self, path, fmt="png"):
        """Save a picture as PNG or JPEG where the user picks."""
        from PIL import Image
        path = self._app.studio.real_path(path)
        fmt = str(fmt).lower()
        fmt = "jpg" if fmt in ("jpg", "jpeg") else "webp" if fmt == "webp" else "png"
        stem = os.path.splitext(os.path.basename(path))[0]
        types = {"jpg": ("JPEG (*.jpg;*.jpeg)",), "webp": ("WebP (*.webp)",)}.get(fmt, ("PNG (*.png)",))
        picked = self._app.window.create_file_dialog(webview.SAVE_DIALOG, save_filename=stem + "." + fmt, file_types=types)
        if not picked:
            return None
        dest = picked if isinstance(picked, str) else picked[0]
        if not os.path.splitext(dest)[1]:
            dest += "." + fmt
        im = Image.open(path)
        if fmt == "jpg":
            im.convert("RGB").save(dest, "JPEG", quality=95, subsampling=0)
        elif fmt == "webp":
            im.save(dest, "WEBP", quality=95, method=4)
        else:
            im.save(dest, "PNG")
        return os.path.basename(dest)

    def studio_drop_target(self, target):
        self._app.drop_target = target or ""

    def studio_medium(self, path):
        """Sketch or render, read from the picture itself (not its file name)."""
        try:
            return self._app.studio.medium(path)
        except Exception as exc:
            log.warning("medium: %s", exc)
            return ""

    def studio_run(self, job):
        return self._app.studio.run(job)

    # -- Animate (Dec 2026): video online through MuAPI ------------------------------------------

    def studio_video_key(self, key):
        """Add (or, with "", remove) the MuAPI key used for Animate."""
        st = self._app.settings
        key = (key or "").strip()
        st.set("mu_key", key)
        if key and not st.get("nb_key"):
            st.set("img_provider", "muapi"); st.set("nb_on", True)     # the only key: it makes the pictures too
        if not key and st.get("img_provider") == "muapi":
            st.set("img_provider", "google")
        return {"ok": True}

    def studio_img_provider(self, which):
        self._app.settings.set("img_provider", "muapi" if which == "muapi" else "google")
        return {"ok": True}

    def studio_video_info(self):
        from . import video
        return {"key": bool(self._app.settings.get("mu_key")), "models": video.models(), "opts": video.options()}

    def studio_video_data(self, path):
        from . import video
        try:
            return video.data_url(self._app.studio.real_path(path))
        except Exception as exc:
            log.warning("video read failed: %s", exc)
            return None

    def _video_dir(self):
        """Videos stay inside the app (not in Outputs) until downloaded; kept a week (Dec 2026)."""
        from . import studio
        d = os.path.join(studio.home(self._app.settings), ".videos")
        os.makedirs(d, exist_ok=True)
        try:
            cut = time.time() - 7 * 86400
            for f in os.listdir(d):
                fp = os.path.join(d, f)
                if os.path.isfile(fp) and os.path.getmtime(fp) < cut:
                    os.remove(fp)
        except Exception:
            pass
        return d

    def studio_video_save(self, path):
        """Download: the video saved where the person picks."""
        try:
            src = self._app.studio.real_path(path)
            if not os.path.isfile(src):
                return {"ok": False, "error": "This video is gone (videos are kept a week)"}
            picked = self._app.window.create_file_dialog(webview.SAVE_DIALOG, save_filename=os.path.basename(src).split("_anim_")[0] + ".mp4",
                                                         file_types=("Video (*.mp4)",))
            if not picked:
                return {"ok": False}
            dest = picked if isinstance(picked, str) else picked[0]
            if not dest.lower().endswith(".mp4"):
                dest += ".mp4"
            shutil.copyfile(src, dest)
            return {"ok": True, "path": dest}
        except Exception as exc:
            log.exception("video save failed")
            return {"ok": False, "error": str(exc)}

    def studio_animate(self, spec):
        """spec: id, start, end, text, model, duration, aspect, sound. Events: studio-anim {id, state, frac, ...}."""
        from . import video, studio
        st = self._app.settings
        key = st.get("mu_key") or ""
        jid = spec.get("id") or uuid.uuid4().hex[:8]
        emit = self._app.studio.emit
        if not key:
            return {"ok": False, "error": "Add your MuAPI key in Settings to animate"}

        def run():
            try:
                rp = self._app.studio.real_path
                start = rp(spec["start"]) if spec.get("start") else None
                end = rp(spec["end"]) if spec.get("end") else None
                keys = [rp(x) for x in (spec.get("keys") or []) if x]
                refs = [rp(x) for x in (spec.get("refs") or []) if x][:5]
                first = start or (refs[0] if refs else None)
                if not first:
                    raise RuntimeError("Connect a picture first")
                stem = os.path.splitext(os.path.basename(first))[0][:40]
                out = os.path.join(self._video_dir(), "%s_animate_%s.mp4" % (stem, time.strftime("%Y%m%d_%H%M%S")))
                video.run(key, dict(spec, start=start, end=end, keys=keys, refs=refs), out,
                          lambda f, m: emit("studio-anim", {"id": jid, "state": "run", "frac": f, "message": m}))
                from PIL import Image, ImageOps
                im = ImageOps.exif_transpose(Image.open(first)).convert("RGB")
                im.thumbnail((1600, 1600)); im.save(out + ".jpg", "JPEG", quality=90)
                w, h = im.size
                ar = spec.get("aspect")
                if ar in video.ASPECTS:
                    a, b = [int(x) for x in ar.split(":")]; h = round(w * b / a)
                emit("studio-anim", {"id": jid, "state": "done", "path": out, "name": os.path.basename(out), "w": w, "h": h,
                                     "engine": spec.get("engine"), "duration": spec.get("duration")})
            except Exception as exc:
                log.exception("animate failed")
                emit("studio-anim", {"id": jid, "state": "error", "message": str(exc)})
        threading.Thread(target=run, daemon=True).start()
        return {"ok": True, "id": jid}

    def studio_snap(self, path, shape, out_w, out_h):
        """A drawn selection snapped to the object it covers, or {"mask": None} to keep it as drawn."""
        try:
            return {"mask": self._app.studio.snap(path, shape, out_w, out_h)}
        except Exception as exc:
            log.exception("snap failed")
            return {"mask": None, "error": str(exc)}

    def studio_select(self, path, points, out_w, out_h):
        try:
            return {"mask": self._app.studio.select(path, points, out_w, out_h)}
        except ImportError:
            return {"error": "Select needs the newest Vistiq Studio.exe. Download it once from the "
                             "latest Studio release; after that it updates by itself."}
        except Exception as exc:
            log.exception("select failed")
            return {"error": str(exc)}

    def studio_live(self, on, app="photoshop"):
        st = self._app.studio
        b, a = st.bridge, st.affinity
        # The Photoshop link always listens (it costs nothing and works like a
        # navigator); only Affinity's link is switched on and off.
        if not on:
            a.stop()
            return {"on": False}
        if app == "affinity":
            return {"on": a.start(), "error": ""}
        a.stop()
        ok = b.start()
        if ok:
            b.poke()            # the panel sends the picture right away
        if ok:
            return {"on": True, "error": ""}
        if b.busy_reason == "studio":
            return {"on": False, "error": "Another Vistiq Studio window is already connected. Close it, then try again."}
        return {"on": False, "error": "Another program is using the Photoshop link's port (38393). "
                                      "Restart the computer if this keeps happening."}

    def js_log(self, text):
        log.warning("window: %s", str(text)[:2000])

    def studio_send(self, path, app="photoshop"):
        """Put a picture into the open Photoshop file as a new layer."""
        st = self._app.studio
        path = st.real_path(path)
        if not path or not os.path.isfile(path):
            return {"ok": False, "error": "That picture isn't there any more."}
        name = "Vistiq · " + os.path.splitext(os.path.basename(path))[0].replace("Vistiq_", "")
        if st.bridge.send(path, name):
            return {"ok": True, "how": "layer"}
        # Not connected through the panel: open the picture in Photoshop as its own file.
        exe = find_photoshop()
        if not exe:
            return {"ok": False, "error": "Photoshop isn't installed here, or Studio can't find it."}
        try:
            import subprocess
            subprocess.Popen([exe, path], close_fds=True)
            return {"ok": True, "how": "opened"}
        except Exception as exc:
            log.warning("couldn't open Photoshop: %s", exc)
            return {"ok": False, "error": "Couldn't open Photoshop."}

    def studio_install_panel(self):
        from . import bridge
        ok, msg = bridge.install_panel(self._app.app_dir, os.path.join(data_dir(), "photoshop"))
        if ok:
            self._app.settings.set("ps_panel", True)
        return {"ok": ok, "message": msg}

    # -- 3D models (Dec 2026): a live 3D layer, drawn in the window with three.js -----------------
    def studio_model_pick(self):
        """Pick a 3D file for a new 3D layer: Studio's copy of it, and its name."""
        from . import model3d
        picked = self._app.window.create_file_dialog(
            webview.OPEN_DIALOG, allow_multiple=False,
            file_types=("3D models (*.glb;*.gltf;*.obj;*.fbx;*.stl;*.blend)", "All files (*.*)"))
        if not picked or not model3d.is_model(picked[0]):
            return None
        try:
            m = model3d.prepare(picked[0], self._app.studio.home_dir())
        except Exception as exc:
            return {"error": str(exc)}
        return {"path": m, "name": os.path.basename(picked[0])}

    def studio_model_scene(self):
        """File > Import 3D model: pick a 3D file, get a board picture with it as a live 3D layer."""
        from . import model3d
        picked = self._app.window.create_file_dialog(
            webview.OPEN_DIALOG, allow_multiple=False,
            file_types=("3D models (*.glb;*.gltf;*.obj;*.fbx;*.stl;*.blend)", "All files (*.*)"))
        if not picked or not model3d.is_model(picked[0]):
            return None
        try:
            return _image_info(model3d.new_scene(picked[0], self._app.studio.home_dir(), data_dir()))
        except Exception as exc:
            return {"error": str(exc)}

    # -- Make 3D (Dec 2026): pictures to a 3D model on MuAPI ---------------------------------------
    def studio_make3d_price(self, job, n_views=1):
        from . import mesh3d
        if not getattr(self, "_m3d_swept", False):
            self._m3d_swept = True
            try:
                self._m3d_dir()
            except Exception:
                pass
        usd, cr = mesh3d.price(job or {}, int(n_views or 1))
        eng = mesh3d.engine_of(job or {}, int(n_views or 1))
        return {"usd": usd, "credits": cr, "engine": eng, "name": mesh3d.NAMES[eng], "choices": list(mesh3d.choices(job or {}))}

    def studio_make3d(self, job):
        """Start a 3D model. job: {id, views: {front, right, back, left: path}, goal, fine, engine}.
        Sends 'make3d' events: {id, state: running/done/error, frac, stage, image, error}."""
        from . import mesh3d, model3d, online
        key = self._app.settings.get("mu_key") or ""
        if not key:
            return {"error": "Make 3D needs a MuAPI key (Settings · Online)."}
        jid = str(job.get("id") or int(time.time() * 1000))
        views = job.get("views") or {}
        paths = [views[k] for k in mesh3d.ORDER if views.get(k)]
        if not paths:
            return {"error": "Add a picture first."}
        stop = threading.Event()
        self._m3d_stop = getattr(self, "_m3d_stop", {}); self._m3d_stop[jid] = stop
        app_ = self._app

        def say(stage, f):
            app_.emit("make3d", {"id": jid, "state": "running", "stage": stage, "frac": f})

        def work():
            try:
                from PIL import Image
                imgs = [Image.open(p).convert("RGB") for p in paths]
                stem = os.path.splitext(os.path.basename(paths[0]))[0][:40]
                out = os.path.join(self._m3d_dir(), "%s · 3D %s.glb" % (stem, time.strftime("%H%M%S")))
                mesh3d.make(key, job, imgs, out, say, stop.is_set)
                usd, cr = mesh3d.price(job, len(paths))
                try:
                    online.add_usage(app_.settings, usd, cr, "3d")
                except Exception:
                    pass
                pic = model3d.new_scene(out, app_.studio.home_dir(), data_dir())
                # the tile shows a picture of the model straight away: MuAPI's own render when it sends one
                import glob as _g
                pv = (_g.glob(os.path.splitext(out)[0] + ".preview.*") or [None])[0]
                if pv:
                    try:
                        bg = Image.open(pic).convert("RGB"); im = Image.open(pv).convert("RGBA")
                        im.thumbnail((int(bg.width * 0.8), int(bg.height * 0.9)))
                        bg.paste(im, ((bg.width - im.width) // 2, (bg.height - im.height) // 2), im)
                        bg.save(pic, "PNG")
                    except Exception as exc:
                        log.info("no model preview: %s", exc)
                info = _image_info(pic); info["model"] = out
                app_.emit("make3d", {"id": jid, "state": "done", "frac": 1, "image": info, "model": out, "engine": mesh3d.engine_of(job, len(paths))})
            except Exception as exc:
                log.warning("make3d failed: %s", exc)
                app_.emit("make3d", {"id": jid, "state": "error", "error": str(exc)})
        threading.Thread(target=work, daemon=True).start()
        return {"id": jid}

    def studio_make3d_cancel(self, jid):
        ev = (getattr(self, "_m3d_stop", {}) or {}).get(str(jid))
        if ev:
            ev.set()
        return True

    def _m3d_dir(self):
        """Models made with Make 3D stay inside the app for a week (like videos), then go,
        with their board picture; exporting keeps a copy (Dec 2026)."""
        from . import model3d
        home = self._app.studio.home_dir()
        d = os.path.join(home, ".models3d")
        os.makedirs(d, exist_ok=True)
        try:
            cut = time.time() - 7 * 86400
            for f in os.listdir(d):
                fp = os.path.join(d, f)
                if not (os.path.isfile(fp) and os.path.getmtime(fp) < cut):
                    continue
                os.remove(fp)
                if f.endswith(".glb"):
                    stem = f[:-4]
                    for pic in glob.glob(os.path.join(glob.escape(model3d.models_dir(home)), glob.escape(stem) + " · 3D*.png")):
                        try:
                            shutil.rmtree(model3d.doc_dir(data_dir(), pic), ignore_errors=True)
                            os.remove(pic)
                        except Exception:
                            pass
        except Exception:
            pass
        return d

    def studio_model_of(self, pic):
        """The 3D model behind a picture (its live 3D layer), if it has one."""
        from . import model3d
        try:
            with open(os.path.join(model3d.doc_dir(data_dir(), pic), "doc.json"), encoding="utf-8") as fh:
                for L in json.load(fh).get("layers", []):
                    m = (L.get("three") or {}).get("model")
                    if m and os.path.isfile(m):
                        return m
        except Exception:
            pass
        return None

    def studio_make3d_export(self, model, fmt):
        """Save the model as GLB / FBX / OBJ / IGES (mesh)."""
        from . import mesh3d
        fmt = (fmt or "glb").lower()
        stem = os.path.splitext(os.path.basename(model))[0]
        picked = self._app.window.create_file_dialog(webview.SAVE_DIALOG, save_filename=stem + "." + ("igs" if fmt == "iges" else fmt))
        if not picked:
            return None
        out = picked if isinstance(picked, str) else picked[0]
        try:
            mesh3d.export(model, fmt, out)
            return {"path": out}
        except Exception as exc:
            return {"error": str(exc)}

    def studio_model_read(self, path, offset=None, size=None):
        from . import model3d
        try:
            if offset is None:
                return model3d.read(path)
            return model3d.read_part(path, offset, size)
        except Exception as exc:
            log.warning("couldn't read the 3D model %s: %s", path, exc)
            return "" if offset is None else {"b64": "", "total": 0, "error": str(exc)}

    def studio_save_layer(self, png, name=""):
        """One layer of a picture as its own PNG (for the board): saved with the sketches."""
        try:
            import base64
            st = self._app.studio
            folder = os.path.join(st.home_dir(), "Sketches")
            os.makedirs(folder, exist_ok=True)
            raw = base64.b64decode(png.split(",", 1)[1] if "," in png else png)
            safe = "".join(c if c.isalnum() or c in " -_." else "_" for c in (name or "layer")).strip() or "layer"
            dest = os.path.join(folder, "%s · %s.png" % (safe, time.strftime("%Y%m%d_%H%M%S")))
            with open(dest, "wb") as fh:
                fh.write(raw)
            return _image_info(dest)
        except Exception as exc:
            log.warning("couldn't save the layer: %s", exc)
            return None

    def studio_get_helper(self):
        return self._app.studio.get_helper()

    def studio_get_qwenedit(self):
        return self._app.studio.get_qwenedit()

    def studio_get_workflow(self):
        return self._app.studio.get_workflow()

    def studio_get_fibo(self):
        return self._app.studio.get_fibo()

    def studio_get_qwen21(self):
        return self._app.studio.get_qwen21()

    def studio_get_metaview(self):
        return self._app.studio.get_metaview()

    def studio_set_engine(self, which):
        if which in ("flux3", "qwenedit", "qwen21"):
            self._app.settings.set("studio_engine", which)
        from . import studio
        return studio.status(self._app.settings)

    def studio_get_reader_xl(self):
        return self._app.studio.get_reader_xl()

    def studio_get_mac_model(self, key):
        return self._app.studio.get_mac_model(key if key in ("mage", "klein") else "klein")

    def studio_mac_engine(self, key):
        """Create's render model on a Mac: "mage" or "klein"."""
        if key in ("mage", "klein"):
            self._app.settings.set("mac_engine", key)
        return self._app.studio.status()

    def studio_smart_read(self, on):
        self._app.settings.set("smart_read", bool(on))
        return self._app.studio.status()

    def studio_get_reader(self):
        return self._app.studio.get_reader()

    def studio_describe(self, path, use):
        try:
            return {"text": self._app.studio.describe(path, use)}
        except Exception as exc:
            log.exception("picture reader failed")
            return {"error": str(exc)}

    def studio_meta(self, path):
        try:
            return self._app.studio.meta(path)
        except Exception:
            return {}

    def studio_improve(self, preset, text):
        try:
            return {"text": self._app.studio.improve(preset or "", text or "")}
        except Exception as exc:
            log.exception("prompt helper failed")
            return {"error": str(exc)}

    def studio_get_all(self):
        return self._app.studio.get_all()

    def studio_get_select(self):
        return self._app.studio.get_select()

    def studio_set_tier(self, tier):
        if tier in ("light", "studio", "pro"):
            self._app.settings.set("mac_tier", tier)      # a Mac setup (Settings › This Mac)
        if tier in ("best", "good"):
            self._app.settings.set("studio_tier", tier)
        return self._app.studio.status()

    # -- Assets (Nov 2026): Documents\Vistiq Studio\Assets, one folder per category, plus prompts ------------
    ASSET_CATS = ("Interior", "Exterior", "Details", "CMF", "Lighting", "Design", "Architecture", "Furniture", "Products")
    _asset_thumbs = {}

    def _assets_dir(self):
        d = os.path.join(self._app.studio.home_dir(), "Assets")
        if not os.path.isdir(d):
            for c in self.ASSET_CATS:
                os.makedirs(os.path.join(d, c), exist_ok=True)
        return d

    @staticmethod
    def _read_prompts(path, mine):
        out = []
        try:
            with open(path, encoding="utf-8") as f:
                blocks = [b.strip() for b in f.read().replace("\r", "").split("\n\n") if b.strip()]
        except OSError:
            return out
        for b in blocks:
            head, _, text = b.partition("\n")
            cat, _, name = head.partition("·") if "·" in head else ("", "", head)
            if not text.strip():
                continue
            out.append({"cat": (cat.strip() or ("Mine" if mine else "Prompts")), "name": name.strip() or head.strip(),
                        "text": " ".join(text.split()), "mine": mine})
        return out

    def studio_assets(self):
        """The Assets folder: pictures by category (sub-folders) and prompts (Prompts.txt, My prompts.txt)."""
        from . import imaging
        d = self._assets_dir()
        cats = []
        for name in sorted(os.listdir(d), key=str.lower):
            sub = os.path.join(d, name)
            if not os.path.isdir(sub):
                continue
            items = []
            for f in sorted(os.listdir(sub), key=str.lower):
                fp = os.path.join(sub, f)
                if not f.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
                    continue
                try:
                    st = os.stat(fp)
                    if st.st_size > 40 * 1024 * 1024:
                        continue
                    th, tw, tht = self._app.studio.thumb_info(fp, st.st_mtime, quick=True)      # the rest load after
                    title = os.path.splitext(f)[0]
                    nm, _, desc = title.partition(" - ")
                    items.append({"path": fp, "name": nm.strip(), "desc": desc.strip(), "thumb": th, "w": tw, "h": tht})
                except Exception as exc:
                    log.info("asset %s: %s", f, exc)
            cats.append({"name": name, "items": items})
        prompts = self._read_prompts(os.path.join(d, "Prompts.txt"), False) + self._read_prompts(os.path.join(d, "My prompts.txt"), True)
        return {"dir": d, "cats": cats, "prompts": prompts}

    def studio_prompt_save(self, name, text, cat="Mine"):
        text = " ".join((text or "").split())
        if not text:
            return False
        name = " ".join((name or "").split())[:60] or " ".join(text.split()[:5])
        path = os.path.join(self._assets_dir(), "My prompts.txt")
        with open(path, "a", encoding="utf-8") as f:
            f.write("%s · %s\n%s\n\n" % (cat or "Mine", name, text))
        return True

    def studio_open_assets(self):
        _open(self._assets_dir())

    def studio_library(self):
        return self._app.studio.library()

    def studio_exists(self, paths):
        """For each picture on a board: is its file still there?"""
        out = []
        for p in paths or []:
            try:
                out.append(os.path.isfile(self._app.studio.real_path(p)))
            except Exception:
                out.append(True)          # unsure: don't mark it
        return out

    def studio_thumbs(self, paths):
        return self._app.studio.thumbs(paths)

    def studio_upscale_peek(self, path, u, v, scale):
        """Dec 2026 (12th): Upscale's zoomed-in check: a small spot of the picture (around u, v, 0–1), as it is
        now and upscaled with the Local upscaler. Free; only that spot is made."""
        return self._app.upscale_peek(path, u, v, scale)

    def studio_to_upscale(self, path):
        path = self._app.studio.real_path(path)
        added = self._app.add([path])
        if not added:
            added = [self._app.public(i) for i in self._app.items if i["path"] == path]
        self._app.emit("added", added)
        return added

    def studio_open_outputs(self):
        from . import studio
        folder = studio.outputs_dir(self._app.settings)
        os.makedirs(folder, exist_ok=True)
        _open(folder)

    def studio_open_models(self):
        from . import studio
        folder = studio.models_dir(self._app.settings)
        for sub in studio.SUBFOLDERS:
            os.makedirs(os.path.join(folder, sub), exist_ok=True)
        _open(folder)

    def open_url(self, url):
        if url.startswith("https://"):
            import webbrowser
            webbrowser.open(url)


class App:
    def __init__(self, app_dir, version, notice=""):
        self.app_dir = app_dir
        self.version = version
        self.notice = notice
        self.settings = Settings()
        if sys.platform == "darwin":
            from . import macos, studio as _studio
            self.engine = macos.ClassicEngine(self.settings, lambda: _studio.models_dir(self.settings))
            self.settings.set("two_pass", False)
        else:
            self.engine = Engine(self.settings, os.path.join(data_dir(), "logs"))
        self.items = []
        self.window = None
        self.installer = None
        self.updater = updater.Updater(version, lambda info: self.emit("update", info))
        self.downloads = models.Downloads(self._on_model_download)
        self._model_in_use = None
        if not self.settings.get("auto_migrated"):
            # Everyone starts on Auto once; picking a model by hand sticks.
            self.settings.set("model", models.AUTO)
            self.settings.set("auto_migrated", True)
        self._worker = None
        self._cancel = threading.Event()
        self._lens = imaging.Lens()
        self._lens_lock = threading.Lock()
        self._restarting = threading.Event()
        self._restarting.set()
        self._emit_lock = threading.Lock()
        self.drop_target = ""
        self.studio = None
        if flavor.STUDIO:
            from .studio_jobs import Studio
            self.studio = Studio(self)

    # talking to the page

    def emit(self, kind, payload):
        if not self.window:
            return
        script = "window.vistiq && vistiq.event(%s, %s)" % (json.dumps(kind), json.dumps(payload))
        with self._emit_lock:
            try:
                self.window.evaluate_js(script)
            except Exception:
                log.exception("emit failed")

    def public(self, item):
        return {k: v for k, v in item.items() if not k.startswith("_")}

    def update(self, item, **changes):
        item.update(changes)
        self.emit("item", self.public(item))

    # images

    def add(self, paths):
        added = []
        known = {i["path"] for i in self.items}
        for path in imaging.expand(paths):
            if path in known:
                continue
            try:
                w, h = imaging.size_of(path)
                item = {"id": uuid.uuid4().hex[:10], "path": path,
                        "name": os.path.basename(path), "w": w, "h": h,
                        "status": "ready", "progress": 0, "stage": "",
                        "preview": imaging.preview(path)}
            except Exception as exc:
                log.warning("can't read %s: %s", path, exc)
                continue
            self.items.append(item)
            added.append(self.public(item))
        return added

    # the engine

    def connect_async(self):
        def run():
            t0 = time.time()
            self.engine.connect(on_state=lambda s, m: self.emit(
                "engine", {"state": s, "message": m, "models": self.engine.models}))
            self.emit("engine", {"state": self.engine.state, "message": self.engine.message,
                                 "models": self.engine.models})
            log.info("engine %s after %.1f s", self.engine.state, time.time() - t0)
            self.emit("models", self.model_info())
            if self.engine.state == "setup" and engine_setup.needs_update():
                # Replace an older engine build on its own; the models stay.
                m = engine_setup.model_by_file(self.settings.get("model")) or \
                    next((engine_setup.model_by_file(f) for f in engine_setup.local_models()
                          if engine_setup.model_by_file(f)), None)
                if m:
                    self.install(m["key"])
        threading.Thread(target=run, daemon=True).start()

    def _on_model_download(self, info):
        self.emit("model-dl", info)
        if info.get("state") == "done":
            self.engine.refresh_models()
            self.emit("models", self.model_info())

    def model_info(self):
        info = models.catalog() if self.engine.own or engine_setup.installed() else None
        return {"catalog": info, "engine_models": self.engine.models,
                "download": self.downloads.job}

    def install(self, model_key):
        if self.installer:
            return False
        upgrade = engine_setup.needs_update()

        def progress(step, label, fraction, detail):
            self.emit("setup", {"state": "running", "step": step, "label": label,
                                "fraction": fraction, "detail": detail, "upgrade": upgrade})

        def done(ok, message):
            self.installer = None
            if ok:
                self.settings.set("model", engine_setup.model_by_key(model_key)["file"])
                self.emit("setup", {"state": "done"})
                self.connect_async()
            else:
                self.emit("setup", {"state": "cancelled" if message == "cancelled" else "error",
                                    "message": message})

        self.installer = engine_setup.Installer(model_key, progress, done)
        self.installer.start()
        return True

    def start(self):
        if self._worker and self._worker.is_alive():
            return False
        if not any(i["status"] in ("ready", "error") for i in self.items):
            return False
        self._cancel.clear()
        for i in self.items:
            if i["status"] in ("ready", "error"):
                self.update(i, status="queued", error="", progress=0, stage="Waiting")
        self._worker = threading.Thread(target=self._run_queue, daemon=True)
        self._worker.start()
        return True

    def cancel(self):
        self._cancel.set()
        self.engine.drop_queue()
        self.engine.interrupt()
        if self.engine.own:
            threading.Thread(target=self._release_after_cancel, daemon=True).start()

    def _release_after_cancel(self):
        """The upscaler only notices a stop between its phases, which can be
        minutes away; meanwhile the card stays full and the next image waits.
        So Vistiq's own engine is stopped at once, which frees the card
        instantly, and started again in the background (about 15 seconds)."""
        self._restarting.clear()
        try:
            if not self.engine.busy():
                return
            log.info("cancelled while the upscaler was working; restarting the engine")
            say = lambda st, m: self.emit("engine", {"state": st, "message": m,
                                                     "models": self.engine.models})
            self.engine.stop_own()
            say("starting", "Getting the engine ready again")
            self.engine.connect(on_state=say)
            say(self.engine.state, self.engine.message)
        finally:
            self._restarting.set()

    def free_upscaler(self):
        """Let the upscaler's engine give back the graphics card (Studio:
        before the image engine runs)."""
        if self._worker and self._worker.is_alive():
            raise RuntimeError("The upscaler is busy. Wait for it to finish, or cancel it.")
        if self.engine.url and self.engine.state == "ready" and sys.platform != "darwin":
            try:
                _local.post(self.engine.url + "/free", json={"unload_models": True, "free_memory": True},
                            timeout=10)
            except Exception:
                pass

    def enqueue(self, item_id):
        """Add one picture to the upscales: it runs after the one going now (or now, if none is), at the
        scale chosen when it was added. Dec 2026."""
        item = next((i for i in self.items if i["id"] == item_id), None)
        if not item or item["status"] in ("running", "queued"):
            return False
        item["scale_want"] = self.settings.get("scale")
        self.update(item, status="queued", error="", progress=0, stage="Waiting")
        if not (self._worker and self._worker.is_alive()):
            self._cancel.clear()
            self._worker = threading.Thread(target=self._run_queue, daemon=True)
            self._worker.start()
        return True

    def _run_queue(self):
        s = self.settings
        self._restarting.wait(90)     # a cancel may still be freeing the card
        if self.studio:
            if self.studio._job and self.studio._job.is_alive():
                self.emit("batch", {"state": "idle"})
                for i in self.items:
                    if i["status"] == "queued":
                        self.update(i, status="ready", stage="",
                                    error="Image generation is running. Upscale when it is done.")
                return
            self.studio.engine.free()
        self.emit("batch", {"state": "running"})
        while not self._cancel.is_set():
            item = next((i for i in self.items if i["status"] == "queued"), None)
            if not item:
                break
            if self.engine.state != "ready" or not self.engine.alive():
                self.engine.connect(on_state=lambda st, m: self.emit(
                    "engine", {"state": st, "message": m, "models": self.engine.models}))
                if self.engine.state != "ready":
                    self.update(item, status="error", error=self.engine.message)
                    break
            started = time.time()
            scale = item.pop("scale_want", None) or s.get("scale")
            max_res = s.max_side()
            # The upscaler reports little progress for a single image, so the
            # bar is driven by an estimate from how long earlier jobs took
            # with the same model, per megapixel of output.
            ow, oh = wf.output_size(item["w"], item["h"], "max" if scale == "max" else float(scale), max_res)
            item["scale_used"] = scale
            mp = max(0.1, ow * oh / 1e6)
            tuning = retry = part_mp = None
            if self.engine.own:
                model = models.resolve(s.get("model"))
                bias = (s.get("swap_bias") or {}).get(model, 0)
                part_mp = tiles.part_limit(models._vram(), (s.get("part_mp") or {}).get(model))
                tuning = models.tuning(model, megapixels=min(mp, part_mp), extra_swap=bias)
                retry = models.tuning(model, retry=True)
            else:
                model = s.get("model")
                if model == models.AUTO or (self.engine.models and model not in self.engine.models):
                    model = wf.DEFAULT_DIT if wf.DEFAULT_DIT in self.engine.models else self.engine.models[0]
            if not model:
                self.update(item, status="error", error="No model is installed. Download one from the Model list.")
                break
            self._model_in_use = model
            # Dec 2026: a hover preview may be using the upscaler: let it finish first (two at once
            # left the real upscale stuck part way)
            with self._peek_guard():          # waits for a preview already running; new ones now say busy
                pass
            rate = (s.get("speeds") or {}).get(model)
            phase_hist = (s.get("phase_speeds") or {}).get(model)
            self.update(item, status="running", stage="Starting", progress=0,
                        started=time.time() * 1000, fine=bool(self.engine.own),
                        estimate=round(rate * mp, 1) if rate else 0)
            log.info("upscale %s with %s, tuning %s", item["name"], model, tuning)
            try:
                report = lambda stage, frac, left, it=item: self.update(
                    it, stage=stage, progress=frac if frac is not None else it.get("progress", 0),
                    left=round(left, 1) if left is not None else None)
                # Noise-based "detail" levels were tried (0.2.8) and only
                # added a mottled texture, so the original settings stay.
                detail = "faithful"
                passes = wf.passes(item["w"], ow, s.get("two_pass") is not False)
                log.info("detail %s, %d pass(es)", detail, len(passes))
                data = self._passes(item, passes, ow, max_res, model, report, tuning, retry,
                                    phase_hist, part_mp, detail)
                tag = "max" if scale == "max" else "%sx" % scale
                pre = ""
                if self.studio is not None:              # Studio: numbered so the newest sorts first
                    try:
                        from . import studio as _st
                        pre = _st.newest_first(self.studio._next_seq())
                    except Exception:
                        pre = ""
                path, w, h = imaging.save(data, item["path"], s.get("out_dir"), s.get("format"), tag, limit=max_res, prefix=pre)
                took = time.time() - started
                self._learn_from_engine(model)
                if self.engine.failed_tuning:
                    # The lighter settings crashed the card for this size:
                    # swap more with this model from now on.
                    sb = dict(s.get("swap_bias") or {})
                    sb[model] = min(36, int(sb.get(model, 0)) + 10)
                    s.set("swap_bias", sb)
                    log.info("raised swap for %s to +%d", model, sb[model])
                speeds = dict(s.get("speeds") or {})
                old = speeds.get(model)
                new = took / max(0.1, sum(_pass_mps(item["w"], item["h"], ow, oh,
                                                    s.get("two_pass") is not False)))
                speeds[model] = round(new if not old else old * 0.6 + new * 0.4, 3)
                s.set("speeds", speeds)
                if self.engine.last_timings:
                    from . import progress as prog_mod
                    ph = dict(s.get("phase_speeds") or {})
                    ph[model] = prog_mod.merge(ph.get(model), self.engine.last_timings)
                    s.set("phase_speeds", ph)
                self.update(item, status="done", progress=1, stage="Saved",
                            out_path=path, out_w=w, out_h=h,
                            seconds=round(took, 1),
                            out_preview=imaging.preview(data))
            except EngineError as exc:
                text = str(exc)
                self.update(item, status="ready" if text == "Cancelled" else "error",
                            error="" if text == "Cancelled" else text, stage="", progress=0)
            except Exception as exc:
                log.exception("job failed")
                self.update(item, status="error", error="Something went wrong: %s" % exc,
                            stage="", progress=0)
        self._model_in_use = None
        for i in self.items:
            if i["status"] == "queued":
                self.update(i, status="ready", stage="")
        self.emit("batch", {"state": "idle"})

    def _peek_guard(self):
        lk = getattr(self, "_peek_lk", None)
        if lk is None:
            lk = self._peek_lk = threading.Lock()
        return lk

    def upscale_peek(self, path, u, v, scale):
        import base64, io
        from PIL import Image
        try:
            lk = self._peek_guard()
            if self._model_in_use or not lk.acquire(blocking=False):     # one preview at a time, never beside an upscale
                return {"error": "The upscaler is busy: try again in a moment."}
            try:
                return self._peek(path, u, v, scale)
            finally:
                lk.release()
        except Exception as exc:
            log.exception("upscale peek failed")
            return {"error": "Couldn't make the preview: %s" % exc}

    def _peek(self, path, u, v, scale):
        import base64, io
        from PIL import Image
        try:
            if self._model_in_use:
                return {"error": "The upscaler is busy: try again in a moment."}
            eng = self.engine
            if not eng or eng.state != "ready":
                return {"error": "The Local upscaler isn't ready yet."}
            im = Image.open(path).convert("RGB")
            W, H = im.size
            k = 4 if str(scale).lower() in ("4", "4x", "max") else 2
            side = max(48, min(W, H, 384 // k * 1))      # a spot that comes out about 384 px wide
            cx, cy = int(float(u) * W), int(float(v) * H)
            x0 = max(0, min(W - side, cx - side // 2)); y0 = max(0, min(H - side, cy - side // 2))
            crop = im.crop((x0, y0, x0 + side, y0 + side))
            folder = tempfile.mkdtemp(prefix="vistiq_peek_")
            self._peek_busy = True
            try:
                cp = os.path.join(folder, "spot.png"); crop.save(cp)
                model = models.resolve(self.settings.get("model"))
                data = eng.upscale(cp, side, side, k, model, wf.CEILING)
            finally:
                self._peek_busy = False
                shutil.rmtree(folder, ignore_errors=True)
            after = Image.open(io.BytesIO(data)).convert("RGB")
            before = crop.resize(after.size, Image.BICUBIC)

            def url(img):
                b = io.BytesIO(); img.save(b, "JPEG", quality=90)
                return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()
            return {"before": url(before), "after": url(after), "scale": k}
        except EngineError as exc:
            return {"error": str(exc)}
        except Exception as exc:
            log.exception("upscale peek failed")
            return {"error": "Couldn't make the preview: %s" % exc}

    def _passes(self, item, passes, out_w, max_res, model, report, tuning, retry,
                history, part_mp, detail):
        """Upscale in one step, or in two (3x and more): a first step to the
        middle size, then from there to the final size. The upscaler adds
        more detail over two smaller steps than one big jump."""
        if len(passes) == 1:
            return self.engine.upscale(
                item["path"], item["w"], item["h"], item["scale_used"], model, max_res,
                on_progress=report, cancelled=self._cancel.is_set, tuning=tuning,
                retry_tuning=retry, history=history, part_mp=part_mp, detail=detail)
        folder = tempfile.mkdtemp(prefix="vistiq_pass_")
        try:
            path, w, h = item["path"], item["w"], item["h"]
            weights = [f * f for f in passes]
            weights = [x / sum(weights) for x in weights]
            done = 0.0
            data = None
            for n, f in enumerate(passes):
                last = n == len(passes) - 1
                share, base = weights[n], done

                def step(stage, frac, left, n=n, share=share, base=base):
                    report("%s · pass %d of %d" % (stage, n + 1, len(passes)),
                           None if frac is None else base + share * frac,
                           None if left is None or not last else left)

                target = out_w / float(w) if last else f
                data = self.engine.upscale(
                    path, w, h, target, model, max_res if last else wf.CEILING,
                    on_progress=step, cancelled=self._cancel.is_set, tuning=tuning,
                    retry_tuning=retry, history=history, part_mp=part_mp, detail=detail)
                self._learn_from_engine(model)
                done += share
                if not last:
                    path = os.path.join(folder, "pass%d.png" % (n + 1))
                    with open(path, "wb") as fh:
                        fh.write(data)
                    w, h = imaging.size_of(path)
            return data
        finally:
            shutil.rmtree(folder, ignore_errors=True)

    def _model_for_estimate(self):
        s = self.settings
        if self.engine.own or engine_setup.installed():
            return models.resolve(s.get("model"))
        m = s.get("model")
        if m == models.AUTO or (self.engine.models and m not in self.engine.models):
            return wf.DEFAULT_DIT if wf.DEFAULT_DIT in self.engine.models else (self.engine.models or [None])[0]
        return m

    def estimate(self, item, model=None):
        s = self.settings
        model = model or self._model_for_estimate()
        if not model:
            return 0
        scale = s.get("scale")
        max_res = s.max_side()
        ow, oh = wf.output_size(item["w"], item["h"], "max" if scale == "max" else float(scale), max_res)
        mps = _pass_mps(item["w"], item["h"], ow, oh, s.get("two_pass") is not False)
        hist = (s.get("phase_speeds") or {}).get(model) or {}
        per_mp = [hist.get(p) for p in ("encode", "upscale", "decode", "post")]
        if all(v is not None for v in per_mp):
            return round(sum(hist.get("load", 0) + mp * sum(per_mp) for mp in mps))
        speeds = s.get("speeds") or {}
        rate = speeds.get(model)
        if not rate and speeds:
            # A model not used on this PC yet: go by the slowest one that was (a safe guess,
            # replaced by the real speed after its first run).
            rate = max(v for v in speeds.values() if v) if any(speeds.values()) else 0
        return round(rate * sum(mps)) if rate else 0

    def estimates(self):
        model = self._model_for_estimate()
        return {i["id"]: self.estimate(i, model) for i in self.items
                if i["status"] in ("ready", "error", "queued")}

    def _learn_from_engine(self, model):
        s = self.settings
        if getattr(self.engine, "learned_part_mp", None):
            pm = dict(s.get("part_mp") or {})
            pm[model] = self.engine.learned_part_mp
            s.set("part_mp", pm)

    def restart(self):
        if self._worker and self._worker.is_alive():
            return "busy"
        if self.installer:
            return "busy"
        log.info("restarting for an update")
        self.shutdown()
        try:
            updater.relaunch()
        except Exception as exc:
            log.exception("relaunch failed")
            return "Couldn't restart: %s" % exc
        threading.Timer(0.3, lambda: self.window.destroy()).start()
        if sys.platform == "darwin":       # a Mac keeps the old copy (and its Dock icon) alive otherwise
            threading.Timer(1.5, lambda: os._exit(0)).start()
        return "ok"

    def shutdown(self):
        self._cancel.set()
        if self.studio:
            self.studio.shutdown()
        if self.installer:
            self.installer.cancel()
        if not self.settings.get("keep_engine", True) or not self.engine.own:
            self.engine.stop()
        elif self.engine.process:
            # Leave it running for next time: let go of it without stopping it.
            self.engine.process = None


def _open(path):
    if sys.platform == "win32":
        os.startfile(path)  # noqa
    elif sys.platform == "darwin":
        subprocess.Popen(["open", path])
    else:
        subprocess.Popen(["xdg-open", path])


def _on_drop(app):
    def handler(event):
        files = ((event or {}).get("dataTransfer") or {}).get("files") or []
        paths = [f.get("pywebviewFullPath") for f in files if f.get("pywebviewFullPath")]
        app.emit("dropped", {})
        if app.studio and app.drop_target and app.drop_target != "upscale":
            from . import studio
            from . import model3d
            m3d = [p for p in paths if p and model3d.is_model(p)]
            if m3d and app.drop_target == "create":       # a 3D file dropped in Focus view: a new 3D layer there
                def work3():
                    for p in m3d[:2]:
                        try:
                            m = model3d.prepare(p, app.studio.home_dir())
                            app.emit("studio-model", {"path": m, "name": os.path.basename(p)})
                        except Exception as exc:
                            app.emit("studio-model", {"error": str(exc), "name": os.path.basename(p)})
                threading.Thread(target=work3, daemon=True).start()
                paths = [p for p in paths if p not in m3d]
                m3d = []
            if app.drop_target != "board":
                m3d = []
            src = (m3d + list(imaging.expand(paths)))[:20 if app.drop_target == "board" else 2]     # the board takes many at once
            if src:
                token = "d%d" % int(time.time() * 1000)
                # Dec 2026: tell the window first (it already shows the picture), then copy and read.
                app.emit("studio-uploading", {"target": app.drop_target, "token": token,
                                              "names": [os.path.basename(p) for p in src]})
                target = app.drop_target

                def work():
                    imgs, errs = [], []
                    for k, p in enumerate(src):
                        if p in m3d:        # a 3D file: a plain picture with the model as its live 3D layer
                            def prog(f, k=k):
                                app.emit("studio-uploading", {"target": target, "token": token, "names": [os.path.basename(x) for x in src],
                                                              "fraction": (k + min(1.0, f) * 0.95) / len(src)})
                            try:
                                imgs.append(model3d.new_scene(p, app.studio.home_dir(), data_dir(), prog))
                            except Exception as exc:
                                log.warning("couldn't bring in the 3D model %s: %s", p, exc)
                                errs.append(str(exc))
                        else:
                            imgs.append(studio.keep_copy(p, app.settings))
                    app.emit("studio-dropped", {"target": target, "token": token, "images": [_image_info(p) for p in imgs], "errors": errs})
                threading.Thread(target=work, daemon=True).start()
            return
        if paths:
            added = app.add(paths)
            app.emit("added", added)
    return handler


def _recycle_fn():
    """Moves a file to the Recycle Bin (Windows) or the Trash (macOS); None when it can't."""
    import sys
    if sys.platform == "win32":
        def win(path):
            import ctypes
            from ctypes import wintypes

            class SHFILEOPSTRUCTW(ctypes.Structure):
                _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", wintypes.LPCWSTR), ("pTo", wintypes.LPCWSTR),
                            ("fFlags", ctypes.c_uint16), ("fAnyOperationsAborted", wintypes.BOOL), ("hNameMappings", ctypes.c_void_p),
                            ("lpszProgressTitle", wintypes.LPCWSTR)]
            op = SHFILEOPSTRUCTW(None, 3, os.path.abspath(path) + "\0", None, 0x0040 | 0x0010 | 0x0004 | 0x0400, False, None, None)
            if ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op)) != 0:
                raise OSError("recycle failed")
        return win
    if sys.platform == "darwin":
        def mac(path):
            import shutil
            trash = os.path.expanduser("~/.Trash")
            dest = os.path.join(trash, os.path.basename(path))
            if os.path.exists(dest):
                base, ext = os.path.splitext(dest); dest = "%s %d%s" % (base, int(time.time()), ext)
            shutil.move(path, dest)
        return mac
    return None


def _image_info(path):
    try:
        w, h = imaging.size_of(path)
        return {"path": path, "name": os.path.basename(path), "w": w, "h": h,
                "preview": imaging.preview(path)}
    except Exception as exc:
        log.warning("can't read %s: %s", path, exc)
        return None


def _pass_mps(w, h, out_w, out_h, two_pass):
    """Megapixels each pass produces."""
    steps = wf.passes(w, out_w, two_pass)
    mps, f = [], 1.0
    for n, k in enumerate(steps):
        f *= k
        mps.append(out_w * out_h / 1e6 if n == len(steps) - 1 else w * h * f * f / 1e6)
    return mps


def _free_port():
    import socket
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _one_copy():
    """Mac (Dec 2026): an older copy of Vistiq left running in the background (a second Dock icon
    with a grey dot) is closed when Vistiq starts, so only one copy ever runs."""
    import signal
    lock = os.path.join(data_dir(), "running.pid")
    try:
        old = int(open(lock).read().strip() or 0)
    except Exception:
        old = 0
    if old and old != os.getpid():
        try:
            out = subprocess.run(["ps", "-p", str(old), "-o", "comm="], capture_output=True, text=True, timeout=3).stdout
            if out.strip() and os.path.basename(out.strip()) == os.path.basename(sys.executable):
                log.info("closing an older copy left running (pid %s)", old)
                os.kill(old, signal.SIGTERM)
                time.sleep(0.8)
                try:
                    os.kill(old, signal.SIGKILL)
                except Exception:
                    pass
        except Exception:
            log.exception("checking for an older copy")
    try:
        with open(lock, "w") as f:
            f.write(str(os.getpid()))
    except Exception:
        pass


def run(app_dir, version, notice=""):
    logs = os.path.join(data_dir(), "logs")
    os.makedirs(logs, exist_ok=True)
    logging.basicConfig(filename=os.path.join(logs, "vistiq.log"), level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")
    log.info("%s %s starting from %s", flavor.NAME, version, app_dir)
    if sys.platform == "darwin":
        _one_copy()
    app = App(app_dir, version, notice)
    index = os.path.join(app_dir, "ui", "index.html")
    win_args = dict(url=index, js_api=Api(app), width=1280 if flavor.STUDIO else 1200, height=800 if flavor.STUDIO else 780,
                    min_size=(980, 640), background_color="#FFFFFF", text_select=False)
    if flavor.STUDIO:
        win_args["maximized"] = True        # Studio opens full screen
    try:
        app.window = webview.create_window(flavor.NAME, **win_args)
    except TypeError:                        # an older pywebview without "maximized"
        win_args.pop("maximized", None)
        app.window = webview.create_window(flavor.NAME, **win_args)

    def on_loaded():
        try:
            from webview.dom import DOMEventHandler
            app.window.dom.document.events.drop += DOMEventHandler(_on_drop(app), prevent_default=True, stop_propagation=False)
        except Exception:
            log.exception("drag and drop unavailable")

    app.window.events.loaded += on_loaded
    def on_closed():
        app.shutdown()
        # Dec 2026: on a Mac the app kept running without a window ("Running in Background", a second Dock icon
        # next time): closing the window quits it for good.
        if sys.platform == "darwin":
            os._exit(0)
    app.window.events.closed += on_closed
    app.connect_async()
    app.updater.watch()
    # A port of its own each run: with a fixed one, the window could be
    # handed the previous version's page after an update.
    webview.start(private_mode=False, storage_path=os.path.join(data_dir(), "webview"),
                  http_port=_free_port())
    app.shutdown()
    if sys.platform == "darwin":
        os._exit(0)
