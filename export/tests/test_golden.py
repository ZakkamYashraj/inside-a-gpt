import json

import numpy as np

from export import model_source, tolerances
from export.make_golden import GOLDEN_DIR, TOKENIZER_FILE, golden_arrays
from export.wrapper import TraceModel

MANIFEST = json.loads((GOLDEN_DIR / "manifest.json").read_text(encoding="utf-8"))


def test_size_cap():
    assert sum(f.stat().st_size for f in GOLDEN_DIR.rglob("*") if f.is_file()) <= 20_000_000


def test_made_from_this_checkpoint():
    assert MANIFEST["checkpoint_sha256"] == model_source.sha256(model_source.CHECKPOINT)


def test_matches_live_pytorch():
    model, tok, _ = model_source.load()
    traced = TraceModel(model)
    assert json.loads(TOKENIZER_FILE.read_text(encoding="utf-8")) == tok.to_dict()
    limits = tolerances.LIMITS["float32"]
    for entry in MANIFEST["prompts"]:
        assert entry["ids"] == tok.encode(entry["text"])
        stored = np.fromfile(GOLDEN_DIR / entry["file"], dtype="<f4")
        live = golden_arrays(traced, entry["ids"])
        assert stored.size == sum(a.size for a in live.values())
        for name, array in live.items():
            where = entry["arrays"][name]
            assert where["shape"] == list(array.shape)
            saved = stored[where["offset"] : where["offset"] + array.size].reshape(array.shape)
            limit = limits["attention" if name == "attention_lower" else name]
            assert np.abs(saved - array).max() <= limit, (entry["file"], name)
