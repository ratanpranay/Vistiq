import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))
from vistiq import video

def test_payload_start_end_sound():
    slug, b = video.payload({"model": "seedance-fast", "text": "push in", "duration": 10, "aspect": "9:16", "sound": True}, "S", "E")
    assert slug == "seedance-v1.5-pro-i2v-fast"
    assert b == {"prompt": "push in", "image_url": "S", "resolution": "720p", "duration": 10, "aspect_ratio": "9:16", "last_image": "E", "generate_audio": True}

def test_payload_kling_no_end_auto_aspect():
    slug, b = video.payload({"model": "kling-26", "duration": 7, "aspect": "", "sound": False}, "S", "E")
    assert slug == "kling-v2.6-pro-i2v" and b["duration"] == 5 and "aspect_ratio" not in b and "last_image" not in b and b["sound"] is False
    assert b["prompt"]

def test_models_listed():
    assert {m["engine"] for m in video.models()} == {"standard", "pro"}
