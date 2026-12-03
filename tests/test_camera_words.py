import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))
from vistiq.studio_jobs import CAMERA_WORDS as W, CAMERA_KEEP as K

def wants_new_camera(t):
    return bool(W.search(t)) and not K.search(t)

def test_change_camera_unlocks():
    assert wants_new_camera("change camera angle of @1 to exactly match with @5")
    assert wants_new_camera("match the perspective of @2")

def test_keep_camera_stays_locked():
    for t in ["keep the camera as it is, use materials of @5", "lock camera view", "make the seats red, same view",
              "don't change the angle, relight like @5", "seats in red leather"]:
        assert not wants_new_camera(t), t
