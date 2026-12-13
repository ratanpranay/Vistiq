"""Make 3D (Dec 2026): prices, what is sent to MuAPI, finding the model in the answer, IGES (mesh)."""
import os
import tempfile
import unittest

from vistiq import mesh3d


def _box_glb(path):
    """A 1×1×1 box as a tiny GLB (12 triangles), written by hand."""
    import json, struct
    import numpy as np
    v = np.array([[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)], np.float32)
    f = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]], np.uint16)
    b = v.tobytes() + f.tobytes()
    b += b"\0" * (-len(b) % 4)
    js = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0, "translation": [1, 0, 0]}],
          "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
          "buffers": [{"byteLength": len(b)}],
          "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 96}, {"buffer": 0, "byteOffset": 96, "byteLength": 72}],
          "accessors": [{"bufferView": 0, "componentType": 5126, "count": 8, "type": "VEC3", "min": [0, 0, 0], "max": [1, 1, 1]},
                        {"bufferView": 1, "componentType": 5123, "count": 36, "type": "SCALAR"}]}
    j = json.dumps(js).encode(); j += b" " * (-len(j) % 4)
    out = b"glTF" + struct.pack("<II", 2, 12 + 8 + len(j) + 8 + len(b)) + struct.pack("<II", len(j), 0x4E4F534A) + j + struct.pack("<II", len(b), 0x004E4942) + b
    open(path, "wb").write(out)


class Make3D(unittest.TestCase):
    def test_engine_follows_the_views(self):
        self.assertEqual(mesh3d.engine_of({}, 1), "standard")
        self.assertEqual(mesh3d.engine_of({}, 3), "pro")
        self.assertEqual(mesh3d.engine_of({"engine": "pro"}, 1), "pro")

    def test_prices_follow_muapi(self):
        self.assertEqual(mesh3d.price({"goal": "present"}, 1)[0], 0.30)
        self.assertEqual(mesh3d.price({"goal": "quick"}, 1)[0], 0.20)
        self.assertEqual(mesh3d.price({"goal": "edit"}, 1)[0], 0.35)          # quads +0.05
        self.assertEqual(mesh3d.price({"goal": "print"}, 1)[0], 0.40)         # no texture, detailed shape +0.20
        self.assertEqual(mesh3d.price({"goal": "present", "fine": {"texture": "4k"}}, 1)[0], 0.40)
        self.assertEqual(mesh3d.price({"goal": "edit"}, 4)[0], 0.50)          # Meshy 6 is flat

    def test_bodies(self):
        b = mesh3d.body("standard", ["u1"], {"goal": "edit"})
        self.assertEqual((b["image_url"], b["quad"], b["face_limit"], b["texture"]), ("u1", True, 50000, True))
        p = mesh3d.body("pro", ["a", "b", "c"], {"goal": "print"})
        self.assertEqual(p["images_list"], ["a", "b", "c"])
        self.assertEqual((p["image_urls"], p["should_texture"], p["target_polycount"], p["topology"]), (["a", "b", "c"], False, 200000, "triangle"))

    def test_finds_the_model_link(self):
        self.assertEqual(mesh3d._glb_url({"outputs": ["https://x/y.glb"]}), "https://x/y.glb")
        self.assertEqual(mesh3d._glb_url({"outputs": [{"model_glb": {"url": "https://x/m.glb?t=1"}}]}), "https://x/m.glb?t=1")
        self.assertIsNone(mesh3d._glb_url({"outputs": ["https://x/preview.png"]}))

    def test_iges_mesh(self):
        d = tempfile.mkdtemp()
        glb = os.path.join(d, "box.glb")
        _box_glb(glb)
        out = mesh3d.write_iges_mesh(glb, os.path.join(d, "box.igs"))
        lines = open(out).read().splitlines()
        self.assertTrue(all(len(l) == 80 for l in lines), [len(l) for l in lines if len(l) != 80][:3])
        self.assertEqual(lines[-1][72], "T")
        self.assertEqual(sum(1 for l in lines if l[72] == "D"), 2 * 12)       # a box: 12 faces
        tris = mesh3d.glb_triangles(glb)
        self.assertEqual(tris.shape, (12, 3, 3)); self.assertAlmostEqual(float(tris[:, :, 0].min()), 1.0)   # the node's move applied
        obj = mesh3d.write_obj(glb, os.path.join(d, "box.obj"))
        self.assertEqual(sum(1 for l in open(obj) if l.startswith("f ")), 12)


if __name__ == "__main__":
    unittest.main()


class Preview(unittest.TestCase):
    def test_finds_a_render_but_not_the_sent_pictures(self):
        sent = ["https://cdn/x/in.jpg"]
        self.assertEqual(mesh3d._pic_url({"outputs": ["https://cdn/x/in.jpg", "https://cdn/m.glb", "https://cdn/r.png"]}, sent), "https://cdn/r.png")
        self.assertIsNone(mesh3d._pic_url({"outputs": ["https://cdn/x/in.jpg", "https://cdn/m.glb"]}, sent))
