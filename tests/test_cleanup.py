import json, os, sys, tempfile, unittest
from unittest import mock
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))
sys.modules.setdefault("webview", mock.MagicMock())
from vistiq import app as vapp, studio


class CleanUp(unittest.TestCase):
    """Dec 2026: missing pictures are found; unused copies are found and removed, used ones kept."""
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.imp = os.path.join(self.d, "Imported"); os.makedirs(self.imp)
        self.proj = os.path.join(self.d, "Projects", "myboard"); os.makedirs(self.proj)
        for n in ("used.png", "old.png"):
            open(os.path.join(self.imp, n), "wb").write(b"x" * 100); os.utime(os.path.join(self.imp, n), (1, 1))
        json.dump({"tiles": [{"path": os.path.join(self.imp, "used.png")}]}, open(os.path.join(self.proj, "board.json"), "w"))
        self.api = vapp.Api.__new__(vapp.Api)
        self.api._app = mock.Mock(); self.api._app.studio.real_path = lambda p: p
        self.api._projects_dir = lambda: os.path.join(self.d, "Projects")
        self.p = mock.patch.object(studio, "imported_dir", lambda s=None: self.imp); self.p.start()

    def tearDown(self):
        self.p.stop()

    def test_exists(self):
        self.assertEqual(self.api.studio_exists([os.path.join(self.imp, "used.png"), os.path.join(self.imp, "gone.png")]), [True, False])

    def test_cleanup_keeps_used(self):
        self.assertEqual(self.api.studio_cleanup_scan(), {"count": 1, "bytes": 100})
        with mock.patch.object(vapp, "_recycle_fn", lambda: None):
            r = self.api.studio_cleanup_run()
        self.assertEqual(r["count"], 1)
        self.assertTrue(os.path.isfile(os.path.join(self.imp, "used.png")))
        self.assertFalse(os.path.isfile(os.path.join(self.imp, "old.png")))


if __name__ == "__main__":
    unittest.main()
