"""Online image models (Nov 2026): Nano Banana through Google's Gemini API, with the person's own key
(Vistiq Plus, through Vistiq's own service, comes later). Two engines:

    standard  Nano Banana 2.1   1 credit at 1K, 1.5 at 2K
    pro       Nano Banana 3 (falls back to Nano Banana Pro)   4 credits

The key stays on this computer (settings.json). Vistiq counts pictures and their cost each month and stops
online pictures at the person's limit; Google bills the key's owner."""
import base64
import io
import json
import logging
import time

import requests

log = logging.getLogger("vistiq")

API = "https://generativelanguage.googleapis.com/v1beta"
ENGINES = {
    "standard": {"label": "Standard", "model": "gemini-nano-banana-2.1", "fallback": "gemini-3.1-flash-image",
                 "usd": {"1K": 0.0336, "2K": 0.0504}, "credits": {"1K": 1.0, "2K": 1.5}},
    "pro": {"label": "Pro", "model": "gemini-nano-banana-3", "fallback": "gemini-3-pro-image",
            "usd": {"1K": 0.134, "2K": 0.134}, "credits": {"1K": 4.0, "2K": 4.0}},
}
SIZES = ("1K", "2K")          # 4K is left to the free upscaler on this computer
RATIOS = {"1:1": 1.0, "4:3": 4 / 3, "3:4": 3 / 4, "3:2": 1.5, "2:3": 2 / 3, "16:9": 16 / 9, "9:16": 9 / 16,
          "21:9": 21 / 9, "5:4": 1.25, "4:5": 0.8}


class OnlineError(RuntimeError):
    pass


# MuAPI as the picture provider (Dec 2026): picture models with the person's MuAPI key, instead of Google.
# family -> engine -> (name, slugs, fixed params, ratios, USD per picture, resolution param or None)
_R7 = ("1:1", "16:9", "9:16", "4:3", "3:4", "2:3", "3:2")
FAMILIES = {
    "seedream": {"label": "Seedream",
                 "standard": ("Seedream 5.5 · 1K", ("seedream-5.5-edit",), {"resolution": "1K"}, _R7 + ("21:9",), 0.028, None),
                 "pro": ("Seedream 5.5 · 2K", ("seedream-5.5-edit",), {"resolution": "2K"}, _R7 + ("21:9",), 0.028, None)},
    # Nano Banana through MuAPI (Dec 2026): the same Google models when there's no Google key
    "nb_mu": {"label": "Nano Banana",
              "standard": ("Nano Banana 3 Lite", ("nano-banana-3-edit-cheap",), {"resolution": "2K", "_ratio_key": "size"}, _R7 + ("21:9", "5:4", "4:5"), 0.03, None),
              "pro": ("Nano Banana 3", ("nano-banana-3-edit",), {"resolution": "2K", "_ratio_key": "size"}, _R7 + ("21:9", "5:4", "4:5"), 0.045, None)},
    "flux": {"label": "FLUX",
             "standard": ("FLUX Kontext Pro", ("flux-kontext-pro-i2i",), {}, _R7 + ("21:9",), 0.03, None),
             "pro": ("FLUX.2 Pro", ("flux-2-pro-edit",), {"resolution": "2k"}, _R7, 0.05, None)},
}
MU_ENGINES = {e: {"label": e.title(), "name": FAMILIES["seedream"][e][0], "usd": FAMILIES["seedream"][e][4]} for e in ("standard", "pro")}
MODEL_NAMES = {"nb": "Nano Banana", "seedream": "Seedream", "flux": "FLUX"}


def provider(settings):
    """"muapi" when the person picked MuAPI for pictures and has its key, else "google"."""
    return "muapi" if settings.get("img_provider") == "muapi" and settings.get("mu_key") else "google"


def family(settings, want=None):
    """Which picture model a job uses. Nano Banana goes through Google when there's a Google key, else through
    MuAPI; Seedream and FLUX need the MuAPI key. Nothing asked for: Nano Banana."""
    g, m = bool(settings.get("nb_key")), bool(settings.get("mu_key"))
    if want in ("seedream", "flux") and m:
        return want
    if want == "nb_mu" and m:
        return "nb_mu"
    if g and m and GOOGLE_OUT[0]:      # Google's credit ran out this session: MuAPI's Nano Banana
        return "nb_mu"
    return "nb" if g or not m else "nb_mu"


GOOGLE_OUT = [False]
_BILLING = __import__("re").compile(r"prepay|credits? (are )?depleted|billing|quota|RESOURCE_EXHAUSTED|insufficient|exceeded your current", __import__("re").I)


def google_billing(exc):
    """Google refused for money / quota reasons (not a bad picture or words)."""
    return bool(_BILLING.search(str(exc)))


def mu_body(engine, urls, text, size, ratio, fam="seedream"):
    e = FAMILIES[fam][engine]
    ratios = e[3]
    ar = ratio if ratio in ratios else min(ratios, key=lambda k: abs(RATIOS.get(k, 1) - RATIOS.get(ratio, 1)))
    body = {"prompt": text, "images_list": urls, "aspect_ratio": ar}
    body.update(e[2])
    rk = body.pop("_ratio_key", None)
    if rk:
        body[rk] = body.pop("aspect_ratio")
    if e[5]:
        body["resolution"] = "1K" if (fam == "seedream" and ar in ("16:9", "9:16")) else e[5]   # 2K isn't offered for 16:9 / 9:16
    return body


def generate_mu(key, engine, images, text, size="1K", ratio="16:9", cancelled=lambda: False, fam="seedream"):
    """PNG bytes from Seedream on MuAPI: the pictures are uploaded, the edit submitted and waited for."""
    from . import video
    s = video._session()
    urls = []
    for im in images:
        buf = io.BytesIO()
        x = im.convert("RGB")
        if max(x.size) > 2048:
            x = x.copy(); x.thumbnail((2048, 2048))
        x.save(buf, "JPEG", quality=93)
        r = s.post(video.API + "/upload_file", headers={"x-api-key": key}, files={"file": ("in.jpg", buf.getvalue(), "image/jpeg")}, timeout=120)
        if r.status_code >= 400:
            raise OnlineError(video._err(r, "Couldn't send the picture to MuAPI"))
        j = r.json()
        urls.append(j.get("url") or j.get("file_url") or (j.get("data") or {}).get("url"))
    body = mu_body(engine, urls, text, size, ratio, fam)
    rid, last = None, ""
    for slug in FAMILIES[fam][engine][1]:
        r = s.post("%s/%s" % (video.API, slug), headers={"x-api-key": key, "Content-Type": "application/json"}, json=body, timeout=60)
        if r.status_code == 404:
            last = "MuAPI doesn't know %s" % slug
            continue
        if r.status_code >= 400:
            raise OnlineError(video._err(r, "MuAPI refused the picture"))
        rid = r.json().get("request_id") or r.json().get("id")
        break
    if not rid:
        raise OnlineError(last or "MuAPI didn't start the picture")
    t0 = time.time()
    while True:
        if cancelled():
            raise OnlineError("Cancelled")
        time.sleep(2)
        q = s.get("%s/predictions/%s/result" % (video.API, rid), headers={"x-api-key": key}, timeout=60)
        if q.status_code >= 500:
            continue
        if q.status_code >= 400:
            raise OnlineError(video._err(q, "Couldn't check the picture"))
        j = q.json()
        st = (j.get("status") or "").lower()
        if st == "completed":
            out = (j.get("outputs") or [None])[0]
            if isinstance(out, dict):
                out = out.get("url")
            if not out:
                raise OnlineError("MuAPI finished without a picture")
            g = s.get(out, timeout=120)
            g.raise_for_status()
            from PIL import Image
            pb = io.BytesIO()
            Image.open(io.BytesIO(g.content)).convert("RGB").save(pb, "PNG")
            return pb.getvalue()
        if st in ("failed", "cancelled", "error"):
            raise OnlineError("MuAPI couldn't make the picture: " + str(j.get("error") or st))
        if time.time() - t0 > 600:
            raise OnlineError("MuAPI took too long")


def size_of(res):
    """Studio's size choice (512 / 1k / 2k / 4k) as the online size: 1K or 2K."""
    return "2K" if str(res or "").lower() in ("2k", "4k") else "1K"


def price(engine, size, settings=None, fam=None):
    e = ENGINES[engine]
    if settings is not None:
        f = family(settings, fam)
        if f in FAMILIES:
            return FAMILIES[f][engine][4], e["credits"][size]
    return e["usd"][size], e["credits"][size]


def ratio_of(w, h):
    r = float(w) / max(1, h)
    return min(RATIOS, key=lambda k: abs(RATIOS[k] - r))


def _png64(im, side=2048):
    im = im.convert("RGB")
    if max(im.size) > side:
        im = im.copy()
        im.thumbnail((side, side))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _session():
    s = requests.Session()
    return s


def check_key(key):
    """True when Google accepts the key (listing the models is free)."""
    try:
        r = _session().get(API + "/models", headers={"x-goog-api-key": key}, params={"pageSize": 1}, timeout=20)
        if r.status_code == 200:
            return True, ""
        try:
            msg = r.json().get("error", {}).get("message", "")
        except Exception:
            msg = r.text[:200]
        return False, msg or ("Google said %d" % r.status_code)
    except Exception as e:
        return False, "Couldn't reach Google: %s" % e


def _find_image(obj):
    """The first picture anywhere in Google's answer (the interactions answer or generateContent's)."""
    if isinstance(obj, dict):
        d = obj.get("inlineData") or obj.get("inline_data")
        if isinstance(d, dict) and d.get("data"):
            return d["data"]
        if obj.get("type") == "image" and isinstance(obj.get("data"), str) and len(obj["data"]) > 100:
            return obj["data"]
        for v in obj.values():
            got = _find_image(v)
            if got:
                return got
    elif isinstance(obj, list):
        for v in obj:
            got = _find_image(v)
            if got:
                return got
    return None


def _error_text(r):
    try:
        e = r.json().get("error", {})
        return e.get("message") or json.dumps(e)[:300]
    except Exception:
        return r.text[:300]


def generate(key, engine, images, text, size="1K", ratio="16:9", cancelled=lambda: False):
    """PNG bytes of the picture Nano Banana makes from `images` (PIL, the first is the one worked on) and
    `text`. Tries Google's current interactions endpoint, then the older generateContent one."""
    e = ENGINES[engine]
    parts64 = [_png64(im) for im in images]
    s = _session()
    head = {"x-goog-api-key": key, "Content-Type": "application/json"}
    last = ""
    for model in (e["model"], e["fallback"]):
        if cancelled():
            raise OnlineError("Cancelled")
        body = {"model": model,
                "input": [{"type": "text", "text": text}] + [{"type": "image", "mime_type": "image/png", "data": b} for b in parts64],
                "response_format": {"type": "image", "mime_type": "image/png", "aspect_ratio": ratio, "image_size": size}}
        try:
            r = s.post(API + "/interactions", headers=head, json=body, timeout=(20, 150))
        except Exception as ex:
            raise OnlineError("Couldn't reach Google: %s" % ex)
        if r.status_code == 200:
            got = _find_image(r.json())
            if got:
                return base64.b64decode(got)
            last = "Google answered without a picture (it may have declined the request)."
            continue
        last = _error_text(r)
        if r.status_code in (401, 403):
            raise OnlineError("Google didn't accept the key: " + last)
        if r.status_code == 429:
            raise OnlineError("Google's limit for this key was reached: " + last)
        # the older endpoint, same model
        body2 = {"contents": [{"role": "user", "parts": [{"text": text}] + [{"inline_data": {"mime_type": "image/png", "data": b}} for b in parts64]}],
                 "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": ratio, "imageSize": size}}}
        try:
            r2 = s.post(API + "/models/%s:generateContent" % model, headers=head, json=body2, timeout=(20, 150))
        except Exception as ex:
            raise OnlineError("Couldn't reach Google: %s" % ex)
        if r2.status_code == 200:
            got = _find_image(r2.json())
            if got:
                return base64.b64decode(got)
            last = "Google answered without a picture (it may have declined the request)."
            continue
        last = _error_text(r2)
        log.warning("online %s (%s): %s / %s", engine, model, r.status_code, r2.status_code)
    raise OnlineError(last or "Google couldn't make the picture.")


import re as _re

_COLOUR = _re.compile(r"\b(colou?r|recolou?r|paint|red|orange|yellow|green|teal|cyan|blue|navy|purple|violet|pink|"
                      r"black|white|grey|gray|beige|brown|tan|gold|silver|bronze|chrome)\b", _re.I)
_MATERIAL = _re.compile(r"\b(material|leather|fabric|alcantara|suede|wood|metal|aluminium|aluminum|carbon|plastic|"
                        r"glass|matte|gloss|glossy|satin|knit|textile|velvet|stone|marble|finish|texture)\b", _re.I)
_LIGHT = _re.compile(r"\b(light|lighting|lit|sun|sunset|sunrise|golden|night|dusk|dawn|shadow|glow|ambient|bright|"
                     r"dark|moody|studio|overcast|neon)\b", _re.I)
_CAMERA = _re.compile(r"\b(camera|view|angle|side view|top view|rear|front view|zoom|zoom in|close-up|closeup|close up|wide|"
                      r"perspective|rotate|turn|shot|crop|cropped|frame|framing|focus(?:ing|ed)? on|macro|detail(?:ed)? shot|"
                      r"cinematic|portrait|hero shot|composition|reframe)\b", _re.I)
_NEW = _re.compile(r"\b(new|redesign|re-design|imagine|idea|ideas|concept|explore|variation|different|futuristic|"
                   r"reinvent|rethink|sketch)\b", _re.I)


# Only when the words clearly ask for a different shape does the picture stop being the starting design.
FREE_SHAPE = _re.compile(r"\b(ignore (the )?(picture|image|sketch)|from scratch|completely (new|different)|different (shape|design|silhouette|body)|new (shape|silhouette|body))\b", _re.I)
START_TEXT = ("The picture is the design to start from (it may be a sketch or a rough render): keep its silhouette, "
              "proportions, stance, layout and key lines, and turn it into what the words ask for (style, colours, "
              "materials, finish, details). Don't replace it with a different or generic design.")
# Dec 2026 (13th): any subject (a car, an interior, a shoe, a lamp, a garment, a building…): what makes it this design
ANCHOR = ("Picture 1 is the design to render (it may be a sketch or a rough render). Render this exact design: keep its "
          "overall shape and silhouette, proportions, structure, layout, its main parts and where they sit, and its key "
          "lines. Treat the request as styling, detail, materials and finish on this design, and where it describes "
          "shapes, change only those parts and only as far as asked. Never replace it with a different or generic design.")
ANCHOR_CAM = ("Picture 1 is the design to render (it may be a sketch or a rough render). Show this exact design from the "
              "view described: the same overall shape, proportions, structure, layout, main parts and key lines, seen from "
              "the new angle. Treat the rest of the request as styling, detail, materials and finish on this design. Never "
              "replace it with a different or generic design.")
ZOOM = _re.compile(r"\b(zoom(ed)?[- ]?in|close[- ]?up|closeup|macro|detail(ed)? shot|cinematic shot)\b", _re.I)
CLOSE = _re.compile(r"\b(zoom(ed)?[- ]?in|zoomed|close[- ]?up|closeup|macro|detail(ed)? shot|cinematic shot|in shot of)\b", _re.I)
# Dec 2026: a close-up asked for in words (no painted area): Nano Banana kept the framing and only nudged it.
# Spell out that this is a new, much closer shot.
CLOSEUP_TEXT = ("This is a new photograph, not an edit of the framing: move the camera much closer, like a macro or "
                "detail shot, so what the words name fills most of the frame; crop away the rest of the scene. Shallow "
                "depth of field, cinematic light. The picture is the design to show: it must be exactly this design's part as it "
                "appears in the picture (same shape, outline, graphics, light signature, details, materials, colours and "
                "finish), only seen from closer; do not invent, simplify or swap in a different or generic design.")
ZOOM_TEXT = ("This picture is the part of a design that matters. %s. Make a new cinematic close-up photograph of exactly "
             "this part: same design, shapes, materials and colours, only the camera moves closer with shallow depth of "
             "field. The second picture is the whole scene, for its light and surroundings only. Remove any green highlight paint.")


MASK_TEXT = ("Picture 2 is a mask for picture 1: its white area marks a part of picture 1. Instructions: %s. "
             "Do everything the instructions ask. What they say about the marked part, or that has no other place, goes "
             "in the white area; what they say about other parts or the whole picture applies there. Fit every change to "
             "the scene: light, shadows, reflections and perspective. Everything the instructions don't change stays as "
             "it is: the same design, camera and framing. Leave no trace of the mask or of any marker paint.")

ENHANCE_TEXT = ("Re-render this exact picture at higher quality. Keep the design, every shape, the camera, framing, colours, "
                "materials and lighting exactly as they are. Only improve quality: crisp realistic material textures (leather "
                "grain, perforation, fabric weave, brushed metal), clean sharp stitching and edges, cleaner reflections and "
                "light falloff, no blur, no noise, no artefacts. Do not add, remove or move anything.")


REF_PIC = {
    "camera": "Show the design of picture 1 from the camera position, angle and framing of picture {k}.",
    "materials": "Apply the colours and materials of picture {k} to the matching parts of picture 1.",
    "light": "Light picture 1 exactly like picture {k}: time of day, light direction, colour and mood.",
    "style": "Render picture 1 in the rendering style of picture {k}.",
    "design": "Mix the design of picture {k} into picture 1: its shapes, forms and design details, blended with picture 1's design.",
    "describe": "Picture {k} is a reference: use it as the words say.",
}


def refs_text(uses, first=2):
    """One sentence per reference picture (pictures 2, 3… after the one being worked on)."""
    return " ".join(REF_PIC.get(u, REF_PIC["describe"]).format(k=first + i) for i, u in enumerate(uses))


def context_text(words, uses=()):
    """With reference pictures: what each one gives, and what it frees (a camera reference frees the camera...)."""
    w = context_text_words(words, uses)
    return (refs_text(uses) + " " + w).strip() if uses else w


def context_text_words(words, uses=()):
    """Words for Nano Banana that lock only what the request doesn't touch. Nano Banana keeps a picture well by
    itself, so a blanket 'keep everything' line makes it read the request too narrowly (e.g. 'panels' → not
    the seats). Colour or material swaps apply to every matching part."""
    w = (words or "").strip().rstrip(".")
    if not w and uses:
        w = "Make the change the reference pictures describe"
    if not w:
        return "Make this a finished, photorealistic render. Keep the design and camera as they are."
    out = [w + "."]
    close = bool(CLOSE.search(w))
    # Dec 2026 (13th): a long description after a sketch made random cars on every online model: the picture
    # goes first, as the design to render, and the words follow as what to do with it.
    lead = ""
    if "design" not in uses and not close and not FREE_SHAPE.search(w):
        lead = (ANCHOR_CAM if _CAMERA.search(w) else ANCHOR) + " Request: "
    if (_COLOUR.search(w) or _MATERIAL.search(w)) and not close:
        out.append("Apply it to every part that matches, not just the most obvious one.")
    keep = []
    if not _CAMERA.search(w) and "camera" not in uses:
        keep.append("camera")
    if not _LIGHT.search(w) and "light" not in uses:
        keep.append("lighting")
    if not _NEW.search(w) and "design" not in uses:
        keep.append("overall design and shapes")
    if False and _NEW.search(w) and "design" not in uses and not close and not FREE_SHAPE.search(w):
        # Dec 2026 (11th): "imagine a red bike concept…" with a sketch connected made random bikes: the picture is
        # always the design to start from; the words say what to make of it.
        out.append(START_TEXT)
    if close:
        out.append(CLOSEUP_TEXT)
        keep = []
    if keep:
        out.append("Keep the " + ", ".join(keep[:-1]) + (" and " if len(keep) > 1 else "") + keep[-1] + " as they are.")
    return lead + " ".join(out)


# -- the month's count ---------------------------------------------------------------

def month():
    return time.strftime("%Y-%m")


def usage(settings):
    u = dict(settings.get("nb_usage") or {})
    if u.get("month") != month():
        u = {"month": month(), "n": 0, "usd": 0.0, "credits": 0.0}
    return u


def add_usage(settings, usd, credits, engine=None):
    u = usage(settings)
    if engine:
        by = dict(u.get("by") or {})
        e = dict(by.get(engine) or {"n": 0, "usd": 0.0})
        e["n"] = int(e.get("n", 0)) + 1
        e["usd"] = round(float(e.get("usd", 0)) + usd, 4)
        by[engine] = e
        u["by"] = by
    u["n"] = int(u.get("n", 0)) + 1
    u["usd"] = round(float(u.get("usd", 0)) + usd, 4)
    u["credits"] = round(float(u.get("credits", 0)) + credits, 2)
    settings.set("nb_usage", u)
    return u


_BAL = {"key": None, "t": 0.0, "v": None, "busy": False}


def mu_balance(settings, wait=False):
    """The real MuAPI account balance in USD (None if unknown). Cached; refreshed in the background."""
    import threading
    key = settings.get("mu_key") or ""
    if not key:
        return None
    if _BAL["key"] != key:
        _BAL.update(key=key, t=0.0, v=None)

    def fetch():
        try:
            r = requests.get("https://api.muapi.ai/api/v1/account/balance", headers={"x-api-key": key}, timeout=15)
            if r.ok:
                _BAL["v"] = float(r.json().get("balance"))
        except Exception as exc:
            log.info("MuAPI balance: %s", exc)
        finally:
            _BAL["t"] = time.time(); _BAL["busy"] = False

    if time.time() - _BAL["t"] > 60 and not _BAL["busy"]:
        _BAL["busy"] = True
        if wait:
            fetch()
        else:
            threading.Thread(target=fetch, daemon=True).start()
    return _BAL["v"]


def mu_balance_refresh():
    _BAL["t"] = 0.0


def status(settings):
    prov = provider(settings)
    key = settings.get("nb_key") or settings.get("mu_key") or ""
    return {"provider": prov, "img_provider": settings.get("img_provider") or "google", "has_google": bool(settings.get("nb_key")),
            "has_mu": bool(settings.get("mu_key")), "has_key": bool(key),
            "models": [m for m, ok in (("nb", bool(settings.get("nb_key") or settings.get("mu_key"))), ("seedream", bool(settings.get("mu_key"))), ("flux", bool(settings.get("mu_key")))) if ok],
            "default_model": "nb",
            # per picture, for the cost lines: 1 credit = a Nano Banana 2.1 picture at 1K ($0.0336)
            "families": dict({f: {e: {"name": v[e][0], "usd": v[e][4], "credits": round(v[e][4] / 0.0336, 1)} for e in ("standard", "pro")}
                              for f, v in FAMILIES.items() if f != "nb_mu"},
                             **({"nb": {e: {"name": FAMILIES["nb_mu"][e][0], "usd": FAMILIES["nb_mu"][e][4], "credits": round(FAMILIES["nb_mu"][e][4] / 0.0336, 1)} for e in ("standard", "pro")}}
                                if not settings.get("nb_key") and settings.get("mu_key") else {})), "key_hint": (key[:4] + "…" + key[-4:]) if len(key) > 10 else "",
            "on": bool(settings.get("nb_on", True)) and bool(key), "limit": 0, "balance": mu_balance(settings),
            "usage": usage(settings), "ok": bool(settings.get("nb_ok", False)),
            "engines": {k: {"label": v["label"], "usd": v["usd"], "credits": v["credits"]} for k, v in ENGINES.items()}}
