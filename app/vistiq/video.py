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


# -- Dec 2026 (11th): Standard and Pro, no model names -------------------------------------------------
# Standard = Seedance 2.5 (start, or start → end; or up to 5 reference pictures), Pro = Kling 4.0 (start,
# start → end, or start → keyframes → end; or reference pictures). Each has a proven fallback used when
# MuAPI refuses the first (e.g. an early-access model the account can't use yet).
RES = ("480p", "720p", "1080p")
DURS = (5, 10, 15)
USD_S = {"standard": {"480p": 0.17, "720p": 0.34, "1080p": 0.85}, "pro": {"480p": 0.157, "720p": 0.157, "1080p": 0.235}}


def max_frames(duration):
    """Kling 4.0: 3 s takes 4 frames, one more each second, at most 10 (first + up to 8 middle + last)."""
    return max(2, min(10, int(duration) + 1))


def options():
    """For the Animate window: what each engine offers (no model names)."""
    return {"res": list(RES), "durations": list(DURS), "usd_s": USD_S, "max_refs": 5,
            "max_frames": {str(d): max_frames(d) for d in DURS}}


def cost(engine, res, duration):
    return round(USD_S.get(engine, USD_S["standard"]).get(res, 0.34) * int(duration), 2)


def _refs_words(text, style):
    """@1…@5 in the words → how each model names its reference pictures."""
    import re
    fmt = "@image_%s" if style == "kling" else "@image%s"
    return re.sub(r"@([1-9])\b", lambda m: fmt % m.group(1), text or "")


def attempts(spec, urls):
    """[(slug, body, strip_sound)] in the order to try. urls: start, end, keys[], refs[]."""
    eng = "pro" if spec.get("engine") == "pro" else "standard"
    res = spec.get("resolution") if spec.get("resolution") in RES else "720p"
    dur = int(spec.get("duration") or 5)
    if eng == "pro" and spec.get("mode") != "refs":
        dur = max(3, min(15, dur))                     # Kling 4.0 keyframes: any whole second (3–30)
    else:
        dur = min(DURS, key=lambda d: abs(d - dur))
    sound = bool(spec.get("sound"))
    text = (spec.get("text") or "").strip() or "Smooth cinematic camera motion, realistic"
    ar = spec.get("aspect") or ""
    kres = "720p" if res == "480p" else res          # Kling 4.0 starts at 720p
    out = []
    if spec.get("mode") == "refs":
        refs = urls["refs"][:5]
        k = {"prompt": _refs_words(text, "kling"), "images_list": refs, "aspect_ratio": ar or "auto", "resolution": kres,
             "duration": dur, "dynamic_range": "sdr"}
        sd = {"prompt": _refs_words(text, "seedance"), "images_list": refs, "resolution": res if res != "1080p" else "1080p", "duration": dur,
              "aspect_ratio": ar or "adaptive", "omni_reference_task_type": "reference", "generate_audio": sound}
        out = [("kling-4.0-reference-to-video", k, not sound), ("seedance-2.5-omni-reference", sd, False)] if eng == "pro" else \
              [("seedance-2.5-omni-reference", sd, False), ("kling-4.0-reference-to-video", k, not sound)]
        return out
    start, end, keys = urls["start"], urls.get("end"), urls.get("keys") or []
    if eng == "pro":
        keys = keys[:max(0, max_frames(dur) - 2)] if end else []        # middle frames need both ends
        words = _timeline_words(spec, text, len(keys), bool(end))
        b = {"prompt": words, "image_url": start, "resolution": kres, "duration": dur, "dynamic_range": "sdr"}
        if keys:
            b["keyframe_urls"] = keys
        if end:
            b["last_image"] = end
        fb = {"prompt": text, "image_url": start, "duration": min(dur, 10)}
        if end:
            fb["last_image"] = end
        if keys:        # the backup can't do keyframes: show the real reason instead of quietly dropping them
            return [("kling-4.0-keyframe-to-video", b, not sound)]
        return [("kling-4.0-keyframe-to-video", b, not sound), ("kling-o1-image-to-video", fb, False)]
    b = {"prompt": text, "images_list": [start] + ([end] if end else []), "resolution": res, "duration": dur, "generate_audio": sound}
    if ar:
        b["aspect_ratio"] = ar
    fb = {"prompt": text, "image_url": start, "duration": min(dur, 10), "resolution": "720p" if res == "480p" else res, "generate_audio": sound}
    if end:
        fb["last_image"] = end
    if ar:
        fb["aspect_ratio"] = ar
    return [("seedance-2.5-first-last-frame", b, False), ("seedance-v1.5-pro-i2v-fast", fb, False)]


def _timeline_words(spec, text, nkeys, has_end):
    """The words for Kling's keyframes: each segment of the timeline says what happens between which two frames, and when."""
    tags = ["@first_frame"] + ["@keyframe_%d" % (i + 1) for i in range(nkeys)] + (["@last_frame"] if has_end else [])
    segs = [x for x in (spec.get("segs") or []) if isinstance(x, dict)]
    if len(tags) < 2:
        return text
    if segs and len(segs) == len(tags) - 1:
        parts = []
        for i, x in enumerate(segs):
            w = (x.get("text") or "").strip() or "smooth continuous motion"
            parts.append("%s–%s s, from %s to %s: %s" % (x.get("a", ""), x.get("b", ""), tags[i], tags[i + 1], w.rstrip(".")))
        return ". ".join(parts) + "."
    if nkeys:
        return text + " The shot moves from @first_frame through " + ", ".join(tags[1:-1]) + " to @last_frame."
    return text + " It starts as @first_frame and ends as @last_frame."


def _fallback_ok(r):
    """MuAPI refused this model in a way another model may not (not the key, not the money)."""
    return r.status_code not in (401, 402) and r.status_code >= 400


def strip_sound(path):
    """Removes the sound track from an MP4 in place (Kling always adds sound). Pure Python: the audio 'trak'
    is dropped from 'moov', and when 'moov' sits before 'mdat' the video's chunk offsets are moved to match."""
    import struct
    data = bytearray(open(path, "rb").read())

    def boxes(buf, a, b):
        i = a
        while i + 8 <= b:
            n, t = struct.unpack(">I4s", bytes(buf[i:i + 8]))
            h = 8
            if n == 1:
                n = struct.unpack(">Q", bytes(buf[i + 8:i + 16]))[0]; h = 16
            elif n == 0:
                n = b - i
            if n < h:
                return
            yield i, n, t.decode("latin-1"), h
            i += n
    top = list(boxes(data, 0, len(data)))
    mv = [x for x in top if x[2] == "moov"]
    md = [x for x in top if x[2] == "mdat"]
    if not mv:
        return False
    mi, mn, _, mh = mv[0]
    tracks = [x for x in boxes(data, mi + mh, mi + mn) if x[2] == "trak"]

    def handler(ti, tn, th):
        for a in boxes(data, ti + th, ti + tn):
            if a[2] == "mdia":
                for c in boxes(data, a[0] + a[3], a[0] + a[1]):
                    if c[2] == "hdlr":
                        return bytes(data[c[0] + c[3] + 8:c[0] + c[3] + 12]).decode("latin-1")
        return ""
    snd = [t for t in tracks if handler(t[0], t[1], t[3]) == "soun"]
    if not snd:
        return False
    cut = sum(t[1] for t in snd)
    before = bool(md) and mi < md[0][0]

    def fix_offsets(ti, tn, th):
        def walk(a, b):
            for c in boxes(data, a, b):
                if c[2] in ("mdia", "minf", "stbl"):
                    walk(c[0] + c[3], c[0] + c[1])
                elif c[2] in ("stco", "co64"):
                    p = c[0] + c[3] + 4
                    cnt = struct.unpack(">I", bytes(data[p:p + 4]))[0]; p += 4
                    w = 4 if c[2] == "stco" else 8
                    f = ">I" if w == 4 else ">Q"
                    for k in range(cnt):
                        v = struct.unpack(f, bytes(data[p + k * w:p + k * w + w]))[0]
                        data[p + k * w:p + k * w + w] = struct.pack(f, v - cut)
        walk(ti + th, ti + tn)
    if before:
        for t in tracks:
            if t not in snd:
                fix_offsets(t[0], t[1], t[3])
    for t in sorted(snd, reverse=True):
        del data[t[0]:t[0] + t[1]]
    if mh == 8:
        data[mi:mi + 4] = struct.pack(">I", mn - cut)
    else:
        data[mi + 8:mi + 16] = struct.pack(">Q", mn - cut)
    tmp = path + ".nosound"
    with open(tmp, "wb") as fh:
        fh.write(data)
    os.replace(tmp, path)
    return True


def run(key, spec, out_path, progress=lambda f, msg: None, cancelled=lambda: False):
    """Makes the video; returns out_path. spec: engine, mode (frames | refs), start, end, keys[], refs[], text,
    resolution, duration, aspect, sound. (An older spec with "model" still works.)"""
    s = _session()
    progress(0.03, "Sending the pictures")
    if spec.get("model") in MODELS and not spec.get("engine"):
        start_url = _upload(s, key, spec["start"])
        end_url = _upload(s, key, spec["end"]) if spec.get("end") and MODELS[spec["model"]][3] else None
        tries = [payload(spec, start_url, end_url) + (False,)]
    else:
        up = lambda p: _upload(s, key, p)
        urls = {"start": up(spec["start"]) if spec.get("start") else None, "end": up(spec["end"]) if spec.get("end") else None,
                "keys": [up(p) for p in (spec.get("keys") or [])], "refs": [up(p) for p in (spec.get("refs") or [])]}
        if spec.get("mode") != "refs" and not urls["start"]:
            raise RuntimeError("Connect a start picture")
        if spec.get("mode") == "refs" and not urls["refs"]:
            raise RuntimeError("Add at least one reference picture")
        tries = attempts(spec, urls)
    rid, strip, last = None, False, ""
    for slug, body, strip_it in tries:
        log.info("animate: %s %s", slug, {k: v for k, v in body.items() if "url" not in k and k not in ("last_image", "images_list")})
        r = s.post("%s/%s" % (API, slug), headers={"x-api-key": key, "Content-Type": "application/json"}, json=body, timeout=60)
        if r.status_code >= 400:
            last = _err(r, "MuAPI refused the video")
            log.info("animate: %s refused: %s", slug, last)
            if _fallback_ok(r):
                continue
            raise RuntimeError(last)
        rid = r.json().get("request_id") or r.json().get("id")
        strip = strip_it
        if rid:
            break
    if not rid:
        raise RuntimeError(last or "MuAPI didn't start the video")
    t0, est = time.time(), 60.0 * max(1, int(body.get("duration") or 5) / 5)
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
    if strip:
        try:
            strip_sound(out_path)
        except Exception as exc:
            log.warning("couldn't take the sound out: %s", exc)
    return out_path


def data_url(path):
    with open(path, "rb") as fh:
        return "data:video/mp4;base64," + base64.b64encode(fh.read()).decode("ascii")
