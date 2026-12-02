import os, sys, threading, unittest
from unittest import mock
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))
sys.modules.setdefault("webview", mock.MagicMock())
from vistiq import app as vapp


class Enqueue(unittest.TestCase):
    """Dec 2026: one more picture can join the upscales while one is running."""
    def setUp(self):
        A = next(c for c in vars(vapp).values() if isinstance(c, type) and hasattr(c, "enqueue") and hasattr(c, "_run_queue"))
        self.a = A.__new__(A)
        self.a.items = [{"id": "a", "status": "running"}, {"id": "b", "status": "ready"}, {"id": "c", "status": "ready"}]
        self.a.settings = mock.Mock(); self.a.settings.get.return_value = "4"
        self.a._cancel = threading.Event()
        self.a.update = lambda it, **kw: it.update(kw)

    def test_joins_while_running(self):
        gate = threading.Event()
        self.a._worker = threading.Thread(target=gate.wait); self.a._worker.start()
        with mock.patch.object(type(self.a), "_run_queue") as rq:
            self.assertTrue(self.a.enqueue("b"))
            rq.assert_not_called()                      # the running worker picks it up
        gate.set()
        self.assertEqual(self.a.items[1]["status"], "queued")
        self.assertEqual(self.a.items[1]["scale_want"], "4")
        self.assertEqual(self.a.items[2]["status"], "ready")   # only that one
        self.assertFalse(self.a.enqueue("a"))                  # running already

    def test_starts_when_idle(self):
        self.a._worker = None
        ran = threading.Event()
        with mock.patch.object(type(self.a), "_run_queue", lambda self: ran.set()):
            self.assertTrue(self.a.enqueue("c"))
            self.assertTrue(ran.wait(2))


if __name__ == "__main__":
    unittest.main()
