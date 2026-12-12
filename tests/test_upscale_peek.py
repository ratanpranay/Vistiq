import sys
from unittest import mock
sys.modules.setdefault("webview", mock.MagicMock())
import io
from PIL import Image
from app.vistiq import app as appmod


class FakeEngine:
    state = "ready"
    def __init__(self): self.calls = []
    def upscale(self, path, w, h, scale, model, max_res, **kw):
        self.calls.append((w, h, scale))
        im = Image.open(path).resize((w * scale, h * scale)); b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


def test_peek_makes_only_a_spot_and_returns_now_and_after(tmp_path, monkeypatch):
    p = tmp_path / "pic.png"; Image.new("RGB", (1600, 1200), (200, 30, 30)).save(p)
    a = appmod.App.__new__(appmod.App)
    a._model_in_use = None; a.engine = FakeEngine()
    a.settings = type("S", (), {"get": lambda self, k, d=None: None})()
    monkeypatch.setattr(appmod.models, "resolve", lambda m: "m")
    r = a.upscale_peek(str(p), 0.5, 0.5, "4")
    assert r["before"].startswith("data:image/jpeg") and r["after"].startswith("data:image/jpeg") and r["scale"] == 4
    w, h, k = a.engine.calls[0]
    assert w == h <= 384 and k == 4                     # a small spot, never the whole picture
    a._model_in_use = "x"
    assert "busy" in a.upscale_peek(str(p), 0.5, 0.5, "2")["error"]


def test_own_pairs_and_palettes_are_kept_for_every_project():
    a = appmod.Api.__new__(appmod.Api)
    store = {}
    a._app = type("A", (), {"settings": type("S", (), {"get": lambda self, k, d=None: store.get(k), "set": lambda self, k, v: store.__setitem__(k, v)})()})()
    assert a.studio_custom_get() == {"pairs": [[], [], []], "pals": []}
    a.studio_custom_set({"pairs": [[], [], [["Busy", "Calm"]]], "pals": [["Forest Copper", ["#2e4a3a", "#e8e0d0", "#c8642c", "#ffd27a"]]]})
    got = a.studio_custom_get()
    assert got["pairs"][2] == [["Busy", "Calm"]] and got["pals"][0][0] == "Forest Copper"
