"""Path Warp's Clean up keeps the bent shape (Dec 2026)."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))
from PIL import Image, ImageDraw
import numpy as np


def test_shape_lock_keeps_outlines_and_takes_new_surfaces():
    from vistiq.studio_jobs import shape_lock
    w = Image.new("RGB", (400, 300), (200, 200, 200)); d = ImageDraw.Draw(w); d.rectangle((100, 80, 300, 220), fill=(40, 40, 40))
    r = Image.new("RGB", (400, 300), (200, 200, 200)); d = ImageDraw.Draw(r); d.rectangle((100, 100, 300, 220), fill=(52, 52, 64))  # roof pulled back down, new colour
    m = Image.new("L", (400, 300), 255)
    out = np.asarray(shape_lock(w, r, m), dtype=int)
    assert all(abs(out[y, 200] - np.array([40, 40, 40])).sum() < 30 for y in (84, 90, 96))   # the lifted roof stays (the render pulled it back)
    assert abs(out[160, 200] - np.array([52, 52, 64])).sum() < 6          # inside the surface: the new render (new reflections)
    out2 = np.asarray(shape_lock(w, r, Image.new("L", (400, 300), 0)), dtype=int)
    assert abs(out2 - np.asarray(w, dtype=int)).max() < 3                 # nothing marked: the warped picture as it is
