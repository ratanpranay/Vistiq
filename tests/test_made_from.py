import os, json, types
from app.vistiq import studio_jobs as sj

def test_results_only_from_this_picture(tmp_path, monkeypatch):
    sketch = tmp_path / "pasted_1.png"; sketch.write_bytes(b"x")
    a = tmp_path / "999707_pasted_1_create.png"; a.write_bytes(b"x")
    b = tmp_path / "999700_pasted_1_create.png"; b.write_bytes(b"x")
    c = tmp_path / "999600_pasted_1_create.png"; c.write_bytes(b"x")   # made from a (in Focus)
    metas = {str(a): {"source": str(sketch)}, str(b): {"source": str(sketch)}, str(c): {"source": str(a)}}
    o = sj.Studio.__new__(sj.Studio)
    o._outputs = lambda: [(1, str(a)), (2, str(b)), (3, str(c))]
    o._as_seen = lambda p: p
    o.thumb = lambda p, m: ""
    monkeypatch.setattr(sj, "_read_meta", lambda p: metas.get(p, {}))
    monkeypatch.setattr(sj, "kind_of", lambda p: "create")
    import app.vistiq.imaging as im
    monkeypatch.setattr(im, "size_of", lambda p: (10, 10))
    got = [r["path"] for r in o.results_for(a.name, str(a))]
    assert got == [str(c)]                      # not its board siblings, not itself
    assert o.counts([str(sketch), str(a), str(b)]) == {str(sketch): 2, str(a): 1, str(b): 0}
