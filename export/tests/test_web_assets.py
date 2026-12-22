"""The files actually committed for the website must be true to the checkpoint."""

import json

import numpy as np
import pytest

from export import model_source, tolerances
from export.compare import compare, session
from export.make_web_assets import PICKS, PUBLIC, SAVED_TEXT, newest, run, saved_picks, saved_run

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


def test_saved_picks_are_real_runs():
    """Each file is the new character's part of a full run, and the rest of that run is the saved one."""
    limits = tolerances.LIMITS["float32"]
    model, tok, _ = model_source.load()
    ids = tok.encode(SAVED_TEXT)
    before = run(model, ids)
    files = {int(p.stem): np.fromfile(p, dtype="<f4") for p in (PUBLIC / "saved" / "picks").glob("*.bin")}
    assert set(files) == set(saved_picks()) and len(files) == PICKS
    assert sum(f.nbytes for f in files.values()) < 8e6
    n = len(ids)
    for i, saved in files.items():
        full = run(model, ids + [i])
        for name, array in full.items():
            earlier = array[:n] if name == "logits" else array[:, :, :n, :n] if name == "attention" else array[:, :n]
            assert np.abs(earlier - before[name]).max() <= limits[name], name
        at = 0
        for name, part in newest(full).items():
            assert np.abs(saved[at : at + part.size].reshape(part.shape) - part).max() <= limits[name], name
            at += part.size
        assert at == saved.size


@pytest.mark.skipif(not MODEL.exists(), reason="web model not built")
def test_published_model_within_tolerance():
    info = json.loads((MODEL.parent / "model.json").read_text(encoding="utf-8"))
    assert info["bytes"] == MODEL.stat().st_size and info["sha256"] == model_source.sha256(MODEL)
    worst = compare(session(MODEL))["worst"]
    for name, limit in tolerances.LIMITS["float16"].items():
        assert worst[name] <= limit, name
