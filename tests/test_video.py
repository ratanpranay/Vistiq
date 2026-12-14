import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))
from vistiq import video

def test_payload_start_end_sound():
    slug, b = video.payload({"model": "seedance-fast", "text": "push in", "duration": 10, "aspect": "9:16", "sound": True}, "S", "E")
    assert slug == "seedance-v1.5-pro-i2v-fast"
    assert b == {"prompt": "push in", "image_url": "S", "resolution": "720p", "duration": 10, "aspect_ratio": "9:16", "last_image": "E", "generate_audio": True}
    _, b2 = video.payload({"model": "seedance-1", "resolution": "480p"}, "S", None)
    assert b2["resolution"] == "480p" and "last_image" not in b2

def test_payload_kling_no_end_auto_aspect():
    slug, b = video.payload({"model": "kling-26", "duration": 7, "aspect": "", "sound": False}, "S", "E")
    assert slug == "kling-v2.6-pro-i2v" and b["duration"] == 5 and "aspect_ratio" not in b and "last_image" not in b and b["sound"] is False
    assert b["prompt"]

def test_models_listed():
    assert {m["engine"] for m in video.models()} == {"standard", "pro"}


def test_mu_pictures():
    from vistiq import online
    b = online.mu_body("pro", ["u1", "u2"], "red seats", "2K", "16:9")
    assert b["images_list"] == ["u1", "u2"] and b["aspect_ratio"] == "16:9" and b["resolution"] == "2K"
    b = online.mu_body("pro", ["u"], "x", "2K", "4:3", "nb_mu")
    assert b["size"] == "4:3" and "aspect_ratio" not in b and b["resolution"] == "2K" and "_ratio_key" not in b
    b = online.mu_body("standard", ["u"], "x", "2K", "5:4")
    assert b["aspect_ratio"] in online.FAMILIES["seedream"]["standard"][3] and b["resolution"] == "1K"
    b = online.mu_body("pro", ["u"], "x", "2K", "4:3", "flux")
    assert b["resolution"] == "2k" and b["aspect_ratio"] == "4:3"

def test_provider_and_keys_are_settings():
    from vistiq import settings, online
    assert "mu_key" in settings.DEFAULTS and "img_provider" in settings.DEFAULTS
    class S(dict):
        def get(self, k, d=None): return dict.get(self, k, d)
    assert online.provider(S(img_provider="muapi", mu_key="k")) == "muapi"
    assert online.provider(S(img_provider="muapi")) == "google"


def test_family_follows_keys():
    from vistiq import online
    class S(dict):
        def get(self, k, d=None): return dict.get(self, k, d)
    assert online.family(S(nb_key="g"), "flux") == "nb"            # no MuAPI key: Nano Banana
    assert online.family(S(nb_key="g", mu_key="m"), "flux") == "flux"
    assert online.family(S(mu_key="m"), None) == "nb_mu"           # Nano Banana through MuAPI
    assert online.family(S(mu_key="m"), "nb") == "nb_mu"
    assert online.family(S(nb_key="g", mu_key="m"), None) == "nb"
