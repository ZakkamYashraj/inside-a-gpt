"""The files actually committed for the website must be true to the checkpoint."""

import json

import numpy as np
import pytest

from export import model_source, tolerances
from export.compare import compare, session
from export.make_web_assets import PUBLIC, saved_run

MODEL = PUBLIC / "model" / "model.fp16.onnx"


def test_saved_run_is_the_real_model():
    header, live = saved_run()
    assert json.loads((PUBLIC / "saved" / "trace.json").read_text(encoding="utf-8")) == header
    saved = np.fromfile(PUBLIC / "saved" / "trace.bin", dtype="<f4")
    live = np.frombuffer(live, dtype="<f4")
    assert saved.shape == live.shape
    for name, where in header["arrays"].items():
        part = slice(where["offset"], where["offset"] + int(np.prod(where["shape"])))
        assert np.abs(saved[part] - live[part]).max() <= tolerances.LIMITS["float32"][name], name


@pytest.mark.skipif(not MODEL.exists(), reason="web model not built")
def test_published_model_within_tolerance():
    info = json.loads((MODEL.parent / "model.json").read_text(encoding="utf-8"))
    assert info["bytes"] == MODEL.stat().st_size and info["sha256"] == model_source.sha256(MODEL)
    worst = compare(session(MODEL))["worst"]
    for name, limit in tolerances.LIMITS["float16"].items():
        assert worst[name] <= limit, name
