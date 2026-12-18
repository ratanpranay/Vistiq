import json
import os
import tempfile
import unittest

from vistiq import model3d


class Model3D(unittest.TestCase):
    def test_new_scene(self):
        with tempfile.TemporaryDirectory() as t:
            src = os.path.join(t, "car.glb")
            with open(src, "wb") as fh:
                fh.write(b"glTF" + b"\0" * 40)
            home, data = os.path.join(t, "home"), os.path.join(t, "data")
            self.assertTrue(model3d.is_model(src))
            self.assertFalse(model3d.is_model(os.path.join(t, "nope.png")))
            pic = model3d.new_scene(src, home, data)
            self.assertTrue(os.path.isfile(pic) and pic.endswith(".png"))
            with open(os.path.join(model3d.doc_dir(data, pic), "doc.json"), encoding="utf-8") as fh:
                meta = json.load(fh)
            L = meta["layers"][-1]
            self.assertEqual(meta["active"], L["id"])
            self.assertTrue(os.path.isfile(L["three"]["model"]))          # Studio's own copy of the model
            self.assertNotEqual(os.path.dirname(L["three"]["model"]), t)
            self.assertTrue(model3d.read(L["three"]["model"]))
            # the same file twice: one copy, two pictures
            pic2 = model3d.new_scene(src, home, data)
            self.assertNotEqual(pic, pic2)
            self.assertEqual(len([f for f in os.listdir(model3d.models_dir(home)) if f.endswith(".glb")]), 1)


class AsSeen(unittest.TestCase):
    def test_flat_used_when_layers_kept(self):
        from unittest import mock
        from vistiq import studio_jobs
        with tempfile.TemporaryDirectory() as t:
            pic = os.path.join(t, "scene.png")
            open(pic, "wb").write(b"x")
            with mock.patch("vistiq.settings.data_dir", lambda: t):
                obj = studio_jobs.Studio.__new__(studio_jobs.Studio)
                self.assertEqual(obj._as_seen(pic), pic)
                d = model3d.doc_dir(t, pic); os.makedirs(d)
                open(os.path.join(d, "flat.jpg"), "wb").write(b"y")
                self.assertEqual(obj._as_seen(pic), os.path.join(d, "flat.jpg"))
                self.assertEqual(obj._as_seen("live://x"), "live://x")


class ImagineKeepsThePicture(unittest.TestCase):
    def test_imagine_starts_from_the_picture(self):
        from vistiq import online
        t = online.context_text_words("imagine a red bike concept from Ferrari")
        self.assertTrue(t.startswith("Picture 1 is the design to render"))
        self.assertNotIn("design to render", online.context_text_words("ignore the sketch, imagine a new bike from scratch"))
        # Dec 2026 (13th): a long description with a new angle still renders the drawn car, and says so first
        long = ("image a dynamic low front 3/4 view of concept car picture 1. Extremely low nose. Cabin extremely forward. "
                "Large intake integrated into the top surface of the rear fender. Vertical front lights.")
        t = online.context_text_words(long)
        self.assertTrue(t.startswith("Picture 1 is the design to render") and "from the view described" in t)
        self.assertLess(t.index("same overall shape"), t.index("Extremely low nose"))


class GoogleOutOfCredit(unittest.TestCase):
    def test_falls_back_to_muapi(self):
        from vistiq import online
        self.assertTrue(online.google_billing(Exception("Your prepayment credits are depleted. Please go to AI Studio")))
        self.assertTrue(online.google_billing(Exception("429 RESOURCE_EXHAUSTED: quota")))
        self.assertFalse(online.google_billing(Exception("The picture was blocked")))
        try:
            self.assertEqual(online.family({"nb_key": "g", "mu_key": "m"}), "nb")
            online.GOOGLE_OUT[0] = True
            self.assertEqual(online.family({"nb_key": "g", "mu_key": "m"}), "nb_mu")
            self.assertEqual(online.family({"nb_key": "g"}), "nb")          # no MuAPI key: stays on Google
        finally:
            online.GOOGLE_OUT[0] = False


def test_night_is_a_soft_glow_never_led_lines_for_anything():
    from app.vistiq import studio
    for kind in ("interior", "exterior", "product", "architecture", "any"):
        for t in studio.light_texts("night", kind, 5):
            low = t.lower().replace("never draw glowing led lines, neon strips, light lines", "")
            assert "light lines" not in low and "light strips" not in low and "street lamp" not in low
            assert "soft ambient glow" in t
    assert "strips" not in studio.LIGHT_NIGHT.replace("neon strips", "")


def test_relight_keeps_white_background_unless_asked():
    from vistiq import studio
    for key in ("studio", "airy", "golden", "overcast", "sunset", "city", "night", "juicy"):
        t = studio.light_texts(key, "", 2)[0]
        assert "white" in t.lower() and "surroundings:" not in t, key
    t = studio.light_texts("golden", "", 1, more="on a mountain road at the coast")[0]
    assert "seamless white studio background" not in t


def test_relight_light_always_falls_on_the_design():
    from vistiq import studio
    for key in ("studio", "airy", "golden", "overcast", "sunset", "city", "night", "juicy"):
        for more in ("", "on a beach at sunset"):
            t = studio.light_texts(key, "", 1, more=more)[0]
            assert "fall on the design itself" in t or "show on the design itself" in t, (key, more)
