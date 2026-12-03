"""Animate (Dec 2026): a picture (or a start and an end picture) to a short video, online through MuAPI
(Seedance, Kling). There is no local video model. Submit, poll, download the mp4 next to the other outputs."""
import base64
import io
import logging
import os
import time

log = logging.getLogger("vistiq.video")

API = "https://api.muapi.ai/api/v1"

# key: (engine, label, MuAPI slug, end-frame field, sound field, fixed extra params, rough USD per 5 s at 720p, resolutions)
MODELS = {
    "seedance-fast": ("standard", "Seedance 1.5 Fast", "seedance-v1.5-pro-i2v-fast", "last_image", "generate_audio", {}, 0.26, ("720p", "1080p")),
    "seedance-1": ("standard", "Seedance 1 Pro", "seedance-pro-i2v", None, None, {}, 0.25, ("480p", "720p", "1080p")),
    "kling-o1": ("pro", "Kling O1", "kling-o1-image-to-video", "last_image", None, {}, 0.6, ()),
    "kling-26": ("pro", "Kling 2.6 Pro", "kling-v2.6-pro-i2v", None, "sound", {}, 0.7, ()),
}
RES_COST = {"480p": 0.5, "720p": 1.0, "1080p": 2.0}
DURATIONS = (5, 10)
ASPECTS = ("16:9", "9:16", "1:1")


def models():
    """For the board: what each model can do."""
    return [{"id": k, "engine": v[0], "label": v[1], "end": bool(v[3]), "sound": bool(v[4]), "usd5": v[6], "res": list(v[7])}
            for k, v in MODELS.items()]


def _session():
    import requests
    s = requests.Session()
    s.headers.update({"User-Agent": "VistiqStudio"})
    return s


def _upload(s, key, path):
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    if max(im.size) > 2048:
        im.thumbnail((2048, 2048), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=92)
    r = s.post(API + "/upload_file", headers={"x-api-key": key},
               files={"file": ("frame.jpg", buf.getvalue(), "image/jpeg")}, timeout=120)
    if r.status_code >= 400:
        raise RuntimeError(_err(r, "couldn't upload the picture"))
    j = r.json()
    url = j.get("url") or j.get("file_url") or (j.get("data") or {}).get("url")
    if not url:
        raise RuntimeError("MuAPI didn't return a picture address")
    return url


def _err(r, what):
    try:
        j = r.json()
        msg = j.get("detail") or j.get("error") or j.get("message") or ""
        if isinstance(msg, (list, dict)):
            msg = str(msg)
    except Exception:
        msg = (r.text or "")[:200]
    if r.status_code in (401, 403):
        return "MuAPI didn't accept the key (check it in Settings)"
    if r.status_code == 402:
        return "Not enough MuAPI credit: top up at muapi.ai"
    return "%s (%s%s)" % (what, r.status_code, ": " + msg if msg else "")


def payload(spec, start_url, end_url):
    m = MODELS[spec["model"]]
    body = {"prompt": (spec.get("text") or "").strip() or "Smooth cinematic camera motion, realistic", "image_url": start_url}
    body.update(m[5])
    d = int(spec.get("duration") or 5)
    body["duration"] = d if d in DURATIONS else 5
    ar = spec.get("aspect") or ""
    if ar in ASPECTS:
        body["aspect_ratio"] = ar
    if m[7]:
        r = spec.get("resolution")
        body["resolution"] = r if r in m[7] else ("720p" if "720p" in m[7] else m[7][0])
    if m[3] and end_url:
        body[m[3]] = end_url
    if m[4]:
        body[m[4]] = bool(spec.get("sound"))
    return m[2], body


def run(key, spec, out_path, progress=lambda f, msg: None, cancelled=lambda: False):
    """Makes the video; returns out_path. spec: start, end (optional), text, model, duration, aspect, sound."""
    if spec.get("model") not in MODELS:
        raise RuntimeError("Unknown video model")
    s = _session()
    progress(0.03, "Sending the pictures")
    start_url = _upload(s, key, spec["start"])
    end_url = _upload(s, key, spec["end"]) if spec.get("end") and MODELS[spec["model"]][3] else None
    slug, body = payload(spec, start_url, end_url)
    log.info("animate: %s %s", slug, {k: v for k, v in body.items() if "url" not in k and k != "last_image"})
    r = s.post("%s/%s" % (API, slug), headers={"x-api-key": key, "Content-Type": "application/json"}, json=body, timeout=60)
    if r.status_code >= 400:
        raise RuntimeError(_err(r, "MuAPI refused the video"))
    rid = r.json().get("request_id") or r.json().get("id")
    if not rid:
        raise RuntimeError("MuAPI didn't start the video")
    t0, est = time.time(), 60.0 * (2 if body["duration"] > 5 else 1)
    while True:
        if cancelled():
            raise RuntimeError("Stopped")
        time.sleep(4)
        q = s.get("%s/predictions/%s/result" % (API, rid), headers={"x-api-key": key}, timeout=60)
        if q.status_code >= 400:
            if q.status_code >= 500:
                continue
            raise RuntimeError(_err(q, "Couldn't check the video"))
        j = q.json()
        st = (j.get("status") or "").lower()
        if st == "completed":
            outs = j.get("outputs") or []
            url = outs[0] if outs else None
            if isinstance(url, dict):
                url = url.get("url")
            if not url:
                raise RuntimeError("MuAPI finished without a video")
            break
        if st in ("failed", "cancelled", "error"):
            raise RuntimeError("The video failed: " + str(j.get("error") or st))
        el = time.time() - t0
        progress(min(0.92, 0.08 + 0.84 * el / (el + est)), "Making the video")
        if el > 1800:
            raise RuntimeError("The video took too long")
    progress(0.95, "Downloading")
    v = s.get(url, timeout=300)
    v.raise_for_status()
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    tmp = out_path + ".part"
    with open(tmp, "wb") as fh:
        fh.write(v.content)
    os.replace(tmp, out_path)
    return out_path


def data_url(path):
    with open(path, "rb") as fh:
        return "data:video/mp4;base64," + base64.b64encode(fh.read()).decode("ascii")
