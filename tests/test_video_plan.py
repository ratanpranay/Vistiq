import os
import struct
import tempfile
import unittest

import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'app'))
from vistiq import video  # noqa: E402


def box(t, payload):
    return struct.pack(">I4s", 8 + len(payload), t.encode()) + payload


def trak(handler, offsets):
    hdlr = box("hdlr", b"\0\0\0\0" + b"\0\0\0\0" + handler.encode() + b"\0" * 12)
    stco = box("stco", b"\0\0\0\0" + struct.pack(">I", len(offsets)) + b"".join(struct.pack(">I", o) for o in offsets))
    return box("trak", box("mdia", hdlr + box("minf", box("stbl", stco))))


class Plan(unittest.TestCase):
    U = {"start": "S", "end": "E", "keys": ["K1", "K2", "K3", "K4", "K5"], "refs": ["R1", "R2"]}

    def test_standard_start_end(self):
        t = video.attempts({"engine": "standard", "mode": "frames", "resolution": "480p", "duration": 15, "sound": True}, dict(self.U, keys=[]))
        self.assertEqual(t[0][0], "seedance-2.5-first-last-frame")
        self.assertEqual(t[0][1]["images_list"], ["S", "E"])
        self.assertEqual((t[0][1]["resolution"], t[0][1]["duration"], t[0][1]["generate_audio"]), ("480p", 15, True))
        self.assertEqual(t[1][0], "seedance-v1.5-pro-i2v-fast")         # the proven fallback
        self.assertEqual(t[1][1]["duration"], 10)

    def test_standard_start_only(self):
        t = video.attempts({"engine": "standard", "mode": "frames"}, {"start": "S", "end": None, "keys": [], "refs": []})
        self.assertEqual(t[0][1]["images_list"], ["S"])

    def test_pro_keyframes_capped_by_length(self):
        t = video.attempts({"engine": "pro", "mode": "frames", "duration": 5, "resolution": "480p", "sound": False}, self.U)
        slug, b, strip = t[0]
        self.assertEqual(slug, "kling-4.0-keyframe-to-video")
        self.assertEqual(b["keyframe_urls"], ["K1", "K2", "K3", "K4"])     # 5 s: 6 frames = first + 4 + last
        self.assertEqual(b["last_image"], "E")
        self.assertEqual(b["resolution"], "720p")                           # Kling starts at 720p
        self.assertIn("@keyframe_4", b["prompt"])
        self.assertTrue(strip)                                              # sound off: taken out after
        b10 = video.attempts({"engine": "pro", "mode": "frames", "duration": 10}, self.U)[0][1]
        self.assertEqual(len(b10["keyframe_urls"]), 5)
        nokeys = video.attempts({"engine": "pro", "mode": "frames", "duration": 10}, dict(self.U, end=None))[0][1]
        self.assertNotIn("keyframe_urls", nokeys)                           # middle frames need both ends

    def test_refs(self):
        t = video.attempts({"engine": "standard", "mode": "refs", "text": "@1 walks past @2", "sound": True}, self.U)
        self.assertEqual(t[0][0], "seedance-2.5-omni-reference")
        self.assertIn("@image1", t[0][1]["prompt"])
        p = video.attempts({"engine": "pro", "mode": "refs", "text": "@1 walks past @2"}, self.U)
        self.assertEqual(p[0][0], "kling-4.0-reference-to-video")
        self.assertIn("@image_2", p[0][1]["prompt"])
        self.assertEqual(p[0][1]["images_list"], ["R1", "R2"])

    def test_cost(self):
        self.assertEqual(video.cost("pro", "1080p", 5), 1.17)


class StripSound(unittest.TestCase):
    def test_audio_track_removed_and_offsets_fixed(self):
        vid, aud = trak("vide", [0]), trak("soun", [0])
        moov_len = len(box("moov", b"x" * 0 + vid + aud))
        ftyp = box("ftyp", b"isom\0\0\0\0")
        mdat_at = len(ftyp) + moov_len
        vid, aud = trak("vide", [mdat_at + 8]), trak("soun", [mdat_at + 20])
        data = ftyp + box("moov", vid + aud) + box("mdat", b"V" * 12 + b"A" * 12)
        with tempfile.TemporaryDirectory() as t:
            p = os.path.join(t, "v.mp4")
            open(p, "wb").write(data)
            self.assertTrue(video.strip_sound(p))
            out = open(p, "rb").read()
            self.assertNotIn(b"soun", out)
            new_mdat = out.index(b"mdat") - 4
            off = struct.unpack(">I", out[out.index(b"stco") + 12:out.index(b"stco") + 16])[0]
            self.assertEqual(out[off:off + 4], b"VVVV")                    # the video's chunk still points at its data
            self.assertFalse(video.strip_sound(p))                          # nothing left to take out


def test_timeline_segments_go_into_the_words_and_keys_never_fall_back():
    from app.vistiq import video
    spec = {"engine": "pro", "mode": "frames", "duration": 10, "resolution": "720p", "text": "x",
            "segs": [{"a": 0, "b": 3, "text": "man walks up"}, {"a": 3, "b": 10, "text": "he rides off"}]}
    t = video.attempts(spec, {"start": "s", "end": "e", "keys": ["k"], "refs": []})
    assert len(t) == 1 and t[0][0] == "kling-4.0-keyframe-to-video"
    w = t[0][1]["prompt"]
    assert "0–3 s, from @first_frame to @keyframe_1: man walks up" in w and "@keyframe_1 to @last_frame: he rides off" in w
    assert t[0][1]["duration"] == 10 and t[0][1]["keyframe_urls"] == ["k"]
    assert video.attempts(dict(spec, duration=7), {"start": "s", "end": "e", "keys": ["k"], "refs": []})[0][1]["duration"] == 7
    assert video.attempts(dict(spec, engine="standard", duration=7), {"start": "s", "end": "e", "keys": [], "refs": []})[0][1]["duration"] == 5
