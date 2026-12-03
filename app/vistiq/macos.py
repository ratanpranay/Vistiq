"""Vistiq Studio on a Mac (Apple Silicon).

Image generation, by memory (Settings › This Mac):
- Light: FLUX.2 Klein 4B, 4-bit, on Apple's MLX (the mflux tool), in a private
  Python made with uv.
- Studio / Pro: Microsoft Mage-Flow Edit Turbo (8-bit MLX), run by mlx-serve,
  a small native server that stays in memory between pictures. Upscaling: a classic upscaler
(Real-ESRGAN x4plus) on onnxruntime, using the Mac's CoreML when it can.
Everything lives in ~/Library/Application Support/VistiqStudio and the
Vistiq Studio folder in Documents.
"""
import io
import json
import logging
import math
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import threading
import time

from PIL import Image, ImageFilter, ImageOps

log = logging.getLogger("vistiq")

MAC = sys.platform == "darwin"

UV = "https://github.com/astral-sh/uv/releases/latest/download/uv-aarch64-apple-darwin.tar.gz"
MFLUX = "mflux==0.24.0"
KLEIN_REPO = "Runpod/FLUX.2-klein-4B-mflux-4bit"
UPSCALER = ("https://github.com/ratanpranay/Vistiq/releases/download/studio-assets/"
            "realesrgan-x4plus.onnx")

#: mlx-serve (MIT), pinned: the plain macOS arm64 build, checked by its sha256.
MLXS_VERSION = "26.11.3"
MLXS_URL = ("https://github.com/ddalcu/mlx-serve/releases/download/v%s/mlx-serve-bin-macos-arm64.tar.gz" % MLXS_VERSION)
MLXS_SHA256 = "a45db31a0a670dc551ed2f220719dc991a2ca13aaae9ec7d2a857625da7f32e4"
MLXS_MIN_MACOS = (26, 2)
#: Microsoft Mage-Flow Edit Turbo (MIT), 8-bit for mlx-serve. The folder name
#: must say "mage-flow-edit": that is how mlx-serve knows it may edit.
MAGE_REPO = "ddalcu/Mage-Flow-Edit-Turbo-MLX-Serve-8bit"
MAGE_GB = 9.7

#: The three setups, by memory. A Mac's memory never changes, so the ones
#: above it are shown greyed out and the highest one that fits is suggested.
TIERS = [
    {"key": "light", "name": "Light", "range": "Under 10 GB memory", "min": 0, "engine": "klein",
     "speed": "about 60 s a picture", "gb": 5.1,
     "has": ["Sketch → render (FLUX.2 Klein 4B)", "Material & light changes", "3D views: basic, by prompt", "Upscale"],
     "not": ["Bigger working size"]},
    {"key": "studio", "name": "Studio", "range": "10 – 20 GB memory", "min": 10, "engine": "klein",
     "speed": "about 40 s a picture", "gb": 5.1,
     "has": ["Sketch → render & CGI edits (FLUX.2 Klein 4B)", "Material & light changes",
             "3D views: by prompt", "Upscale up to 4K"],
     "not": ["Bigger working size"]},
    {"key": "pro", "name": "Pro", "range": "Over 20 GB memory", "min": 20.5, "engine": "klein",
     "speed": "about 30 s a picture", "gb": 5.1,
     "has": ["Everything in Studio", "Works at a bigger size (up to 1600 px)", "Upscale up to 8K"],
     "not": []},
]


def tier_by_key(key):
    return next((t for t in TIERS if t["key"] == key), None)


def tier_allowed(key, ram=None):
    ram = ram if ram is not None else ram_gb()
    t = tier_by_key(key)
    return bool(t) and ram >= t["min"]


def recommended_tier(ram=None):
    ram = ram if ram is not None else ram_gb()
    return [t for t in TIERS if ram >= t["min"]][-1]["key"]


def macos_version():
    try:
        v = platform.mac_ver()[0] or "0"
        return tuple(int(x) for x in (v.split(".") + ["0"])[:2])
    except Exception:
        return (0, 0)


def mage_supported():
    return not MAC or macos_version() >= MLXS_MIN_MACOS


def tier(settings=None):
    """The setup in use: the one chosen, else the suggested one. Studio and Pro
    need macOS 26.2 or later (mlx-serve); older Macs stay on Light."""
    chosen = (settings.get("mac_tier") if settings else "") or ""
    t = chosen if tier_allowed(chosen) else recommended_tier()
    if tier_by_key(t)["engine"] == "mage" and not mage_supported():
        t = "light"
    return t


ENGINES = [("mage", "Microsoft Mage-Flow", "Mage"), ("klein", "FLUX.2 Klein 4B", "Klein4B")]


def engine_ready(key, models_dir):
    if key == "mage":
        return os.path.isfile(os.path.join(mlxs_dir(), "ready.txt")) and \
            os.path.isfile(os.path.join(mage_dir(models_dir), "ready.txt"))
    return os.path.isfile(os.path.join(env_dir(), "ready.txt")) and \
        os.path.isfile(os.path.join(model_dir(models_dir), "ready.txt"))


def engine_of(settings=None, models_dir=None):
    """The render model in use: the one picked in Create (when it's downloaded), else the setup's."""
    # Nov 2026: FLUX only on the Mac (Mage-Flow taken out to keep it simple)
    return "klein"


def engine_tag(key):
    return next((t for k, _, t in ENGINES if k == key), key)


def support_dir():
    base = os.path.join(os.path.expanduser("~"), "Library", "Application Support") if MAC else \
        (os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"))
    return os.path.join(base, "VistiqStudio")


def ram_gb():
    try:
        out = subprocess.run(["sysctl", "-n", "hw.memsize"], capture_output=True, text=True, timeout=5).stdout
        return round(int(out.strip()) / 2**30)
    except Exception:
        return 0


def chip():
    try:
        return subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True, text=True,
                              timeout=5).stdout.strip() or platform.machine()
    except Exception:
        return platform.machine()


def max_side(ram=None):
    """Largest upscale result this Mac is allowed to make, in pixels."""
    ram = ram if ram is not None else ram_gb()
    if ram >= 32:
        return 8192
    if ram >= 24:
        return 6144
    if ram >= 16:
        return 4096
    return 2048


def can_generate(ram=None):
    ram = ram if ram is not None else ram_gb()
    return ram >= 16


# -- the private Python with mflux -------------------------------------------------

def env_dir():
    return os.path.join(support_dir(), "mlx")


def python():
    return os.path.join(env_dir(), "venv", "bin", "python")


def model_dir(models_dir):
    return os.path.join(models_dir, "klein-4b-mlx-4bit")


def upscaler_path(models_dir):
    return os.path.join(models_dir, "upscaler", "realesrgan-x4plus.onnx")


def mlxs_dir():
    return os.path.join(support_dir(), "mlx-serve")


def mlxs_bin():
    return os.path.join(mlxs_dir(), "mlx-serve-macos-arm64", "mlx-serve")


def mage_dir(models_dir):
    return os.path.join(models_dir, "Mage-Flow-Edit-Turbo-8bit")


def parts(models_dir, t="light"):
    up = {"key": "upscaler", "label": "Upscaler", "about": "Fast classic upscaler, 2× and 4×.", "gb": 0.07,
          "ready": os.path.isfile(upscaler_path(models_dir))}
    if (tier_by_key(t) or {}).get("engine") == "mage":
        return [
            {"key": "mlxserve", "label": "Engine", "about": "mlx-serve, a small native engine for Apple's MLX.",
             "gb": 0.1, "ready": os.path.isfile(os.path.join(mlxs_dir(), "ready.txt"))},
            {"key": "mageflow", "label": "Image model + prompt reader",
             "about": "Microsoft Mage-Flow Edit Turbo, 8-bit for Mac. Free, no sign-up.", "gb": MAGE_GB,
             "ready": os.path.isfile(os.path.join(mage_dir(models_dir), "ready.txt"))},
            up,
        ]
    m = model_dir(models_dir)
    return [
        {"key": "engine", "label": "Engine", "about": "Apple's MLX and Python, private to Vistiq Studio.",
         "gb": 0.8, "ready": os.path.isfile(os.path.join(env_dir(), "ready.txt"))},
        {"key": "klein4b", "label": "Image model + prompt reader",
         "about": "FLUX.2 Klein 4B, made smaller for Mac (4-bit). Free, no sign-up.", "gb": 5.0,
         "ready": os.path.isfile(os.path.join(m, "ready.txt"))},
        up,
    ]


def _run(cmd, on_line=None, env=None, cancelled=lambda: False, cwd=None):
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, cwd=cwd,
                         text=True, bufsize=1)
    tail = []
    buf = ""
    while True:
        ch = p.stdout.read(1)
        if not ch:
            break
        if ch in "\r\n":
            if buf.strip():
                tail = (tail + [buf])[-30:]
                if on_line:
                    on_line(buf)
            buf = ""
        else:
            buf += ch
        if cancelled():
            p.kill()
            raise RuntimeError("cancelled")
    p.wait()
    if p.returncode != 0:
        raise RuntimeError("\n".join(tail[-6:]) or "failed (%s)" % p.returncode)
    return tail


def _env(models_dir):
    env = dict(os.environ)
    env["HF_HOME"] = os.path.join(models_dir, "hf-cache")
    env["HF_HUB_DISABLE_TELEMETRY"] = "1"
    env["PYTHONUNBUFFERED"] = "1"
    return env


def _sha256(path):
    import hashlib
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(4 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def install_mlxserve(download, on_progress, cancelled=lambda: False):
    d = mlxs_dir()
    if os.path.isfile(os.path.join(d, "ready.txt")):
        return
    os.makedirs(d, exist_ok=True)
    tgz = os.path.join(d, "mlx-serve.tar.gz")
    download(MLXS_URL, tgz, on_progress, "Engine", cancelled)
    if _sha256(tgz) != MLXS_SHA256:
        os.remove(tgz)
        raise RuntimeError("the engine download was damaged; try again")
    with tarfile.open(tgz) as t:
        for m in t.getmembers():
            if m.issym() or m.islnk() or m.name.startswith("/") or ".." in m.name.split("/"):
                continue
            try:
                t.extract(m, d, filter="data")
            except TypeError:          # Python before 3.12
                t.extract(m, d)
    os.remove(tgz)
    os.chmod(mlxs_bin(), 0o755)
    with open(os.path.join(d, "ready.txt"), "w") as fh:
        fh.write(MLXS_VERSION)


def hf_files(repo):
    """[(path, size)] of a Hugging Face model repo."""
    import requests
    r = requests.get("https://huggingface.co/api/models/%s/tree/main?recursive=1" % repo, timeout=60,
                     headers={"User-Agent": "VistiqStudio"})
    r.raise_for_status()
    return [(f["path"], (f.get("lfs") or {}).get("size") or f.get("size") or 0) for f in r.json()
            if f.get("type") == "file" and not f["path"].startswith(".")]


def install_mage(models_dir, download, on_progress, cancelled=lambda: False):
    install_hf(MAGE_REPO, mage_dir(models_dir), download, on_progress, cancelled)


def install_hf(repo, m, download, on_progress, cancelled=lambda: False, label="Image model"):
    """A Hugging Face model, file by file, with real progress (GB) and resume; files already
    complete are kept (Nov 2026: Klein's own downloader showed only whole files and looked stuck)."""
    if os.path.isfile(os.path.join(m, "ready.txt")):
        return
    files = hf_files(repo)
    total = sum(sz for _, sz in files) or 1
    done = 0
    for path, sz in files:
        dest = os.path.join(m, *path.split("/"))
        if not (os.path.isfile(dest) and (not sz or os.path.getsize(dest) == sz)):
            base = done

            def prog(label, frac, base=base, sz=sz):
                got = base + (frac or 0) * sz
                on_progress("%s: %.1f of %.1f GB" % (label, got / 1e9, total / 1e9), got / total)
            download("https://huggingface.co/%s/resolve/main/%s" % (repo, path), dest, prog, label, cancelled)
        done += sz
    with open(os.path.join(m, "ready.txt"), "w") as fh:
        fh.write(repo)


def install(models_dir, download, on_progress, cancelled=lambda: False, want_generate=True, t="light"):
    """Set up what's missing for setup `t`: its engine, its model, the upscaler."""
    if want_generate and (tier_by_key(t) or {}).get("engine") == "mage":
        install_mlxserve(download, on_progress, cancelled)
        install_mage(models_dir, download, on_progress, cancelled)
        want_generate = False
    os.makedirs(env_dir(), exist_ok=True)
    if want_generate and not os.path.isfile(os.path.join(env_dir(), "ready.txt")):
        uv = os.path.join(env_dir(), "uv")
        if not os.path.isfile(uv):
            tgz = os.path.join(env_dir(), "uv.tar.gz")
            download(UV, tgz, on_progress, "Engine tools", cancelled)
            with tarfile.open(tgz) as t:
                for m in t.getmembers():
                    if os.path.basename(m.name) == "uv":
                        with t.extractfile(m) as src, open(uv, "wb") as dst:
                            shutil.copyfileobj(src, dst)
            os.chmod(uv, 0o755)
            os.remove(tgz)
        on_progress("Setting up the engine (Python and MLX)", None)
        venv = os.path.join(env_dir(), "venv")
        _run([uv, "venv", "--python", "3.12", venv], cancelled=cancelled)
        _run([uv, "pip", "install", "--python", python(), MFLUX, "huggingface_hub"],
             on_line=lambda l: on_progress("Setting up the engine · " + l[-60:], None), cancelled=cancelled)
        with open(os.path.join(env_dir(), "ready.txt"), "w") as fh:
            fh.write(MFLUX)
    m = model_dir(models_dir)
    if want_generate and not os.path.isfile(os.path.join(m, "ready.txt")):
        on_progress("Image model: starting download (about 5 GB)", None)
        install_hf(KLEIN_REPO, m, download, on_progress, cancelled)
    up = upscaler_path(models_dir)
    if not os.path.isfile(up):
        download(UPSCALER, up, on_progress, "Upscaler", cancelled)


# -- image generation ------------------------------------------------------------

class MlxEngine:
    """Same few methods as the Windows image engine, run through mflux."""

    def __init__(self, models_dir_fn):
        self.models_dir = models_dir_fn
        self.state, self.message = "idle", ""
        self._proc = None

    def alive(self):
        return os.path.isfile(python())

    def start(self, say=lambda s, m="": None):
        if not self.alive():
            self.state, self.message = "setup", "The image engine isn't set up yet."
            say(self.state, self.message)
            return False
        self.state, self.message = "ready", "Image engine ready"
        return True

    def stop(self):
        self.interrupt()

    def free(self):
        pass

    def interrupt(self):
        p = self._proc
        if p and p.poll() is None:
            p.kill()

    def upload(self, path):
        return path

    # The model stays loaded in one long-running helper process: loading it
    # takes longer than making an image, so it happens once per session,
    # not once per variation.
    def _worker(self):
        p = self._proc
        if p and p.poll() is None:
            return p
        md = self.models_dir()
        script = os.path.join(env_dir(), "vistiq_worker.py")
        with open(script, "w") as fh:
            fh.write(WORKER)
        self._proc = subprocess.Popen([python(), "-u", script, model_dir(md)], stdin=subprocess.PIPE,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1,
                                      env=_env(md))
        self._progress = None
        threading.Thread(target=self._read_err, args=(self._proc,), daemon=True).start()
        return self._proc

    def _read_err(self, p):
        buf = ""
        self._tail = []
        while True:
            ch = p.stderr.read(1)
            if not ch:
                break
            if ch in "\r\n":
                if buf.strip():
                    self._tail = (self._tail + [buf])[-20:]
                    cb = self._progress
                    if cb and "|" in buf and "/" in buf:
                        try:
                            a, b = buf.split("|")[2].strip().split(" ")[0].split("/")
                            cb(int(a) / max(1, int(b)))
                        except Exception:
                            pass
                buf = ""
            else:
                buf += ch

    def run(self, job, on_progress=None, cancelled=lambda: False):
        """job: {image, ref, text, seed, lines} → PNG bytes."""
        out_dir = os.path.join(support_dir(), "work")
        os.makedirs(out_dir, exist_ok=True)
        images = [job["image"]] + ([job["ref"]] if job.get("ref") else [])
        if job.get("lines"):
            images[0] = lines_of(job["image"], out_dir)
        w, h = _work_size(images[0], job.get("side"))
        out = os.path.join(out_dir, "out_%d.png" % int(time.time() * 1000))
        p = self._worker()
        self._progress = on_progress
        msg = {"images": images, "prompt": job["text"], "seed": int(job["seed"]) % 2**31,
               "width": w, "height": h, "output": out}
        strength, steps = start_strength(job)
        if strength:
            msg.update(start=start_image(images[0], job.get("start_mode", "blur"), out_dir),
                       strength=strength, steps=steps)
        p.stdin.write(json.dumps(msg) + "\n")
        p.stdin.flush()
        while True:
            if cancelled():
                self.interrupt()
                raise RuntimeError("Cancelled")
            line = p.stdout.readline()
            if not line:
                tail = "\n".join(getattr(self, "_tail", [])[-5:])
                self._proc = None
                raise RuntimeError("The image engine stopped: " + tail[-300:])
            line = line.strip()
            if line.startswith("{"):
                msg = json.loads(line)
                if msg.get("error"):
                    raise RuntimeError("The image engine failed: " + msg["error"][-300:])
                if msg.get("done"):
                    break
        with open(out, "rb") as fh:
            data = fh.read()
        os.remove(out)
        return data


class MageEngine:
    """Mage-Flow Edit through mlx-serve. The server is started once and keeps the
    model in memory; each picture is one edit request to it."""

    def __init__(self, models_dir_fn):
        self.models_dir = models_dir_fn
        self.state, self.message = "idle", ""
        self._proc, self._port = None, 0
        self._lock = threading.Lock()

    def alive(self):
        return os.path.isfile(mlxs_bin()) and os.path.isfile(os.path.join(mage_dir(self.models_dir()), "ready.txt"))

    def start(self, say=lambda s, m="": None):
        if not self.alive():
            self.state, self.message = "setup", "The image engine isn't set up yet."
            say(self.state, self.message)
            return False
        self.state, self.message = "ready", "Image engine ready"
        return True

    def stop(self):
        p, self._proc = self._proc, None
        if p and p.poll() is None:
            p.terminate()
            try:
                p.wait(10)
            except Exception:
                p.kill()

    def free(self):
        self.stop()      # gives back the ~10 GB the model holds

    def interrupt(self):
        pass             # a running picture finishes on its own; the result is ignored

    def upload(self, path):
        return path

    def _url(self, path):
        return "http://127.0.0.1:%d%s" % (self._port, path)

    def _server(self, cancelled):
        import requests
        import socket
        with self._lock:
            p = self._proc
            if p and p.poll() is None:
                return
            s = socket.socket()
            s.bind(("127.0.0.1", 0))
            self._port = s.getsockname()[1]
            s.close()
            logs = os.path.join(support_dir(), "logs")
            os.makedirs(logs, exist_ok=True)
            self._log = os.path.join(logs, "mlx-serve.log")
            out = open(self._log, "ab")
            self._proc = subprocess.Popen(
                [mlxs_bin(), "--model", mage_dir(self.models_dir()), "--serve", "--host", "127.0.0.1",
                 "--port", str(self._port), "--log-file", self._log,
                 # Its check wants ~11 GB *free*; a 16 GB Mac with a browser open rarely has
                 # that, though the 9 GB model fits (macOS frees and compresses memory).
                 "--skip-mem-preflight"],
                stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, cwd=os.path.dirname(mlxs_bin()))
        t0 = time.time()
        while time.time() - t0 < 300:
            if cancelled():
                raise RuntimeError("Cancelled")
            if self._proc.poll() is not None:
                self._proc = None
                raise RuntimeError(self._why())
            try:
                if requests.get(self._url("/health"), timeout=2).ok:
                    return
            except Exception:
                pass
            time.sleep(0.5)
        raise RuntimeError("The image engine didn't start: " + self._tail())

    def _why(self):
        try:
            text = open(self._log, encoding="utf-8", errors="replace").read()[-6000:]
        except Exception:
            text = ""
        if "Insufficient" in text or "InsufficientMemory" in text or "out of memory" in text.lower():
            return ("Not enough free memory for the image model (about 10 GB). Close other apps "
                    "(browser, Photoshop) and try again.")
        return "The image engine stopped: " + self._tail()

    def _tail(self):
        try:
            with open(self._log, "rb") as fh:
                fh.seek(max(0, os.path.getsize(self._log) - 1500))
                return fh.read().decode("utf-8", "replace").strip().splitlines()[-1][-300:]
        except Exception:
            return ""

    def run(self, job, on_progress=None, cancelled=lambda: False):
        """job: {image, ref, text, seed, lines, side} → PNG bytes."""
        import base64
        import requests
        out_dir = os.path.join(support_dir(), "work")
        os.makedirs(out_dir, exist_ok=True)
        first = lines_of(job["image"], out_dir) if job.get("lines") else job["image"]
        images = [first] + ([job["ref"]] if job.get("ref") else [])
        w, h = _work_size(first, job.get("side"))
        self._server(cancelled)
        # Streamed, so the bar follows the real work (Nov 2026: it sat at 2% and then jumped).
        body = {"mode": "edit", "prompt": job["text"], "seed": int(job["seed"]) % 2**31, "size": "%dx%d" % (w, h),
                "image": base64.b64encode(_png_bytes(images[0])).decode(), "stream": True}
        if len(images) > 1:
            body["ref_images"] = [base64.b64encode(_png_bytes(p)).decode() for p in images[1:]]
        state = {"frac": 0.0, "denoised": False, "png": None, "err": None, "resp": None}
        t0 = time.time()

        def tell(f):
            f = max(state["frac"], min(0.99, f))
            if f > state["frac"]:
                state["frac"] = f
                if on_progress:
                    on_progress(f)

        def read():
            try:
                r = requests.post(self._url("/v1/images/generations"), json=body, stream=True, timeout=1800)
                state["resp"] = r
                if not r.ok:
                    try:
                        msg = r.json().get("error", {})
                        msg = msg.get("message") if isinstance(msg, dict) else msg
                    except Exception:
                        msg = r.text
                    state["err"] = str(msg)
                    return
                for line in r.iter_lines(decode_unicode=True):
                    if not line or not line.startswith("data:"):
                        continue
                    ev = json.loads(line[5:].strip())
                    kind = ev.get("type")
                    if kind == "progress":
                        f = stage_fraction(ev.get("stage", ""), ev.get("step", 0), ev.get("total", 0), state)
                        now = time.time()
                        if state.get("mark_t") and f > state.get("mark", 0):
                            state["gap"] = now - state["mark_t"]        # how long one step takes here
                            state["next"] = min(0.99, f + (f - state["mark"]))
                        state["mark"], state["mark_t"] = f, now
                        tell(f)
                    elif kind == "complete":
                        state["png"] = base64.b64decode(ev["data"][0]["b64_json"])
                        return
                    elif kind == "error":
                        state["err"] = ev.get("message") or "failed"
                        return
            except Exception as exc:
                state["err"] = state["err"] or "lost: %s" % exc
        th = threading.Thread(target=read, daemon=True)
        th.start()
        while th.is_alive():
            if cancelled():
                r = state.get("resp")
                if r is not None:
                    try:
                        r.close()
                    except Exception:
                        pass
                raise RuntimeError("Cancelled")
            if state["frac"] < 0.1:          # loading the model / reading the prompt: creep, never sit still
                tell(min(0.09, 0.09 * (1 - math.exp(-(time.time() - t0) / 20.0))))
            elif state.get("gap") and state.get("next"):   # between steps: glide toward the next one
                k = min(0.9, (time.time() - state["mark_t"]) / state["gap"])
                tell(state["mark"] + (state["next"] - state["mark"]) * k)
            th.join(0.25)
        if state["png"] is not None:
            return state["png"]
        if self._proc is None or self._proc.poll() is not None:
            self._proc = None
            raise RuntimeError(self._why())
        msg = state["err"] or "no picture came back"
        if "memory" in msg.lower():
            raise RuntimeError("Not enough free memory for this picture. Close other apps, or pick a "
                               "smaller size, and try again.")
        raise RuntimeError("The image engine failed: %s" % msg[-300:])


def stage_fraction(stage, step, total, state):
    """mlx-serve's progress (stage, step of total) as 0..1 of the whole picture:
    up to 10% before the denoise (load, encode), 10-90% denoise, 90-99% decode."""
    s = (stage or "").lower()
    part = (float(step) / total) if total else 0.0
    if "generat" in s or "denois" in s or "step" in s or "sampl" in s:
        state["denoised"] = True
        return 0.10 + 0.80 * part
    if state.get("denoised") or "decod" in s or "vae" in s:
        return 0.90 + 0.09 * part
    return 0.02 + 0.08 * part


def _png_bytes(path):
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


class MacEngine:
    """The image engine of the setup in use (Settings › This Mac): Klein or Mage-Flow."""

    def __init__(self, settings, models_dir_fn):
        self.settings = settings
        self.models_dir = models_dir_fn
        self._engines = {"klein": MlxEngine(models_dir_fn), "mage": MageEngine(models_dir_fn)}

    @property
    def current(self):
        want = engine_of(self.settings, self.models_dir())
        for k, e in self._engines.items():
            if k != want:
                e.stop() if k == "mage" else None     # don't keep two models in memory
        return self._engines[want]

    def __getattr__(self, name):
        return getattr(self.current, name)

    def stop(self):
        for e in self._engines.values():
            e.stop()

    def free(self):
        for e in self._engines.values():
            e.free()


WORKER = r"""
import json, sys, traceback
# no second Vistiq icon in the Dock for this background helper (Dec 2026)
try:
    import ctypes
    ctypes.cdll.LoadLibrary("/System/Library/Frameworks/AppKit.framework/AppKit")
    _o = ctypes.cdll.LoadLibrary("/usr/lib/libobjc.dylib")
    _o.objc_getClass.restype = ctypes.c_void_p; _o.sel_registerName.restype = ctypes.c_void_p
    _o.objc_msgSend.restype = ctypes.c_void_p; _o.objc_msgSend.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    _app = _o.objc_msgSend(_o.objc_getClass(b"NSApplication"), _o.sel_registerName(b"sharedApplication"))
    _o.objc_msgSend.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_long]
    _o.objc_msgSend(_app, _o.sel_registerName(b"setActivationPolicy:"), 2)
except Exception:
    pass
from pathlib import Path
model_path = sys.argv[1]
# Same steps as mflux 0.24's own edit command, but the model is loaded once and reused.
from mflux.models.flux2.cli.flux2_edit_generate import build_parser, DEFAULT_MODEL, FAMILY_MODELS
from mflux.cli.parser.parsers import lora_init_kwargs_from_args
from mflux.models.common.compute_precision import ComputePrecision
from mflux.models.common.resolution.config_resolution import ConfigResolution
from mflux.models.common.vae.vae_decode_options import VAEDecodeOptions
from mflux.models.flux2.variants import Flux2KleinEdit
from mflux.models.flux2.variants.edit import flux2_klein_edit as _edit_mod
from mflux.models.flux2.variants.edit.flux2_klein_edit_helpers import _Flux2KleinEditHelpers as H
from mflux.models.flux2.latent_creator.flux2_latent_creator import Flux2LatentCreator
from mflux.models.common.latent_creator.latent_creator import LatentCreator
from mflux.models.common.config.config import Config
from mflux.models.flux2.variants.txt2img.flux2_klein import Flux2Klein

_plain_latents = H.prepare_generation_latents

def _start_from(path, strength, steps):
    # The edit model normally starts from pure noise and only looks at the
    # sketch. Start from the sketch itself instead (img2img), so its shapes stay.
    def make(*, seed, height, width):
        noise, ids, lh, lw = _plain_latents(seed=seed, height=height, width=width)
        enc = LatentCreator.encode_image(vae=model.vae, image_path=path, height=height, width=width,
                                         tiling_config=model.tiling_config)
        enc = H.crop_to_even_spatial(H.ensure_4d_latents(enc))
        enc = Flux2Klein._match_latent_spatial_size(encoded=enc, target_height=lh * 2, target_width=lw * 2)
        enc = H.bn_normalize_vae_encoded_latents(Flux2LatentCreator.patchify_latents(enc), vae=model.vae)
        clean = Flux2LatentCreator.pack_latents(enc)
        cfg = Config(model_config=model.model_config, num_inference_steps=steps, height=height, width=width,
                     guidance=1.0, image_path=path, image_strength=strength,
                     scheduler="flow_match_euler_discrete")
        sigma = cfg.scheduler.sigmas[cfg.init_time_step]
        return LatentCreator.add_noise_by_interpolation(clean=clean, noise=noise, sigma=sigma), ids, lh, lw
    return make

def parse(extra):
    sys.argv = ["mflux-generate-flux2-edit", "--model", model_path, "--base-model", "flux2-klein-4b"] + extra
    return build_parser().parse_args()

args = parse(["--prompt", "x", "--image-paths", "x.png"])
config = ConfigResolution.resolve_restricted(args.model, DEFAULT_MODEL, model_path=args.model_path,
                                             extra_keys=FAMILY_MODELS, base_model=args.base_model)
model = Flux2KleinEdit(model_config=config, quantize=args.quantize, model_path=args.model_path,
                       compute_precision=ComputePrecision.dtype_for(args.compute_precision),
                       small_text_encoder=args.small_text_encoder, small_decoder=args.small_decoder,
                       **lora_init_kwargs_from_args(args))
VAEDecodeOptions.apply(args, model)
print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    try:
        j = json.loads(line)
        steps = int(j.get("steps") or 4)
        strength = j.get("strength")
        H.prepare_generation_latents = (_start_from(j["start"], float(strength), steps)
                                        if strength and j.get("start") else _plain_latents)
        try:
            img = model.generate_image(seed=int(j["seed"]), prompt=j["prompt"], width=int(j["width"]),
                                       height=int(j["height"]), guidance=1.0,
                                       image_paths=[Path(p) for p in j["images"]], num_inference_steps=steps,
                                       image_strength=float(strength) if strength and j.get("start") else None,
                                       scheduler="flow_match_euler_discrete")
        finally:
            H.prepare_generation_latents = _plain_latents
        img.save(path=j["output"], overwrite=True)
        print(json.dumps({"done": True}), flush=True)
    except Exception:
        print(json.dumps({"error": traceback.format_exc()}), flush=True)
"""


def work_side(ram=None):
    """Longest side the image model works at on this Mac (upscale afterwards for more)."""
    ram = ram if ram is not None else ram_gb()
    if ram >= 32:
        return 1600
    if ram >= 24:
        return 1344
    if ram >= 16:
        return 1080
    return 768


def start_image(path, mode, folder):
    """What the model starts from. A raw line drawing makes it copy the lines, so
    soften it first: the big shapes stay, the thin lines don't get traced."""
    if mode == "raw":
        return path
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    r = max(4, max(im.size) // 90)
    if mode == "grey":
        g = im.convert("L").point(lambda v: 40 if v < 128 else 140)
        im = Image.merge("RGB", (g, g, g)).filter(ImageFilter.GaussianBlur(r // 2))
    else:  # blur
        im = im.filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(r))
    p = os.path.join(folder, "start_%d.png" % int(time.time() * 1000))
    im.save(p)
    return p


def start_strength(job):
    """How far from the sketch the model starts: (image_strength, steps), or (None, 4)
    to start from noise. Driven by the "Follow my sketch" slider (keep, 0..1)."""
    if "strength" in job:
        return job["strength"], job.get("steps", 8)
    # Tested on a Mac (Nov 2026): with Klein 4B, starting from the sketch either
    # changes nothing or copies the lines; there is no useful middle. So Create
    # starts from noise and the sketch guides it.
    return None, 4


def _work_size(path, side=None):
    """Longest side capped at `side`, multiples of 16, same shape as the picture."""
    side = side or work_side()
    w, h = Image.open(path).size
    f = float(side) / max(w, h)
    return max(256, int(w * f) // 16 * 16), max(256, int(h * f) // 16 * 16)


def lines_of(path, folder):
    """The picture's lines, black on white (for CMF and style transfer)."""
    im = ImageOps.exif_transpose(Image.open(path)).convert("L")
    edges = im.filter(ImageFilter.GaussianBlur(1)).filter(ImageFilter.FIND_EDGES)
    edges = edges.point(lambda v: 0 if v > 28 else 255)
    p = os.path.join(folder, "lines_%d.png" % int(time.time() * 1000))
    edges.convert("RGB").save(p)
    return p


# -- the classic upscaler ----------------------------------------------------------

TILE = 256
PAD = 16


class ClassicEngine:
    """Stands in for the SeedVR2 engine on a Mac: same methods the upscaler
    page uses, but a fast classic model on onnxruntime."""

    def __init__(self, settings, models_dir_fn):
        self.settings = settings
        self.models_dir = models_dir_fn
        self.state, self.message = "idle", ""
        self.models = ["classic"]
        self.all_models = ["classic"]
        self.own = False
        self.url = "local"
        self.process = None
        self.learned_part_mp = None
        self.failed_tuning = False
        self.last_timings = None
        self._sess = None
        self._stop = False

    # the bits of Engine the app touches
    def connect(self, on_state=lambda s, m: None):
        if os.path.isfile(upscaler_path(self.models_dir())):
            self.state, self.message = "ready", "Upscaler ready"
        else:
            self.state, self.message = "error", "The upscaler isn't downloaded yet. Open Create and click Set up."
        on_state(self.state, self.message)

    def alive(self):
        return self.state == "ready"

    def busy(self):
        return False

    def refresh_models(self):
        pass

    def stop(self):
        pass

    def stop_own(self):
        pass

    def drop_queue(self):
        pass

    def interrupt(self):
        self._stop = True

    def _session(self):
        if self._sess is None:
            import onnxruntime as ort
            prov = [p for p in ("CoreMLExecutionProvider", "CPUExecutionProvider")
                    if p in ort.get_available_providers()]
            self._sess = ort.InferenceSession(upscaler_path(self.models_dir()), providers=prov)
        return self._sess

    def upscale(self, path, width, height, scale, model, max_res, on_progress=None, cancelled=lambda: False,
                **_):
        import numpy as np
        from . import workflow as wf
        self._stop = False
        scale = "max" if str(scale) == "max" else float(scale)
        ow, oh = wf.output_size(width, height, scale, max_res)
        im = ImageOps.exif_transpose(Image.open(path))
        # The model always makes 4×. Keep that intermediate under ~64 MP:
        # shrink the input first when 4× of it would be bigger than needed.
        if im.size[0] * im.size[1] * 16 > 64e6:
            f = max(ow / 4.0 / im.size[0], math.sqrt(64e6 / 16 / (im.size[0] * im.size[1])))
            if f < 1:
                im = im.resize((max(1, round(im.size[0] * f)), max(1, round(im.size[1] * f))), Image.LANCZOS)
        alpha = im.getchannel("A") if im.mode in ("RGBA", "LA") else None
        rgb = np.asarray(im.convert("RGB"), dtype=np.float32) / 255.0
        h, w = rgb.shape[:2]
        sess = self._session()
        name = sess.get_inputs()[0].name
        out = np.zeros((h * 4, w * 4, 3), dtype=np.float32)
        tiles = [(x, y) for y in range(0, h, TILE) for x in range(0, w, TILE)]
        t0 = time.time()
        for i, (x, y) in enumerate(tiles):
            if cancelled() or self._stop:
                from .engine import EngineError
                raise EngineError("Cancelled")
            x0, y0 = max(0, x - PAD), max(0, y - PAD)
            x1, y1 = min(w, x + TILE + PAD), min(h, y + TILE + PAD)
            tile = rgb[y0:y1, x0:x1].transpose(2, 0, 1)[None]
            res = sess.run(None, {name: tile})[0][0].transpose(1, 2, 0)
            ix0, iy0 = (x - x0) * 4, (y - y0) * 4
            tw, th = min(TILE, w - x) * 4, min(TILE, h - y) * 4
            out[y * 4:y * 4 + th, x * 4:x * 4 + tw] = res[iy0:iy0 + th, ix0:ix0 + tw]
            if on_progress:
                done = (i + 1) / len(tiles)
                left = (time.time() - t0) / done * (1 - done)
                on_progress("Upscaling", done, left)
        big = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), "RGB")
        if big.size != (ow, oh):
            big = big.resize((ow, oh), Image.LANCZOS)
        if alpha is not None:
            big.putalpha(alpha.resize((ow, oh), Image.LANCZOS))
        buf = io.BytesIO()
        big.save(buf, "PNG", compress_level=1)
        return buf.getvalue()
