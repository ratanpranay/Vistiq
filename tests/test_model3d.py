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
