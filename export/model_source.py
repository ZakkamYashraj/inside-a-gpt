"""Load your trained GPT from ../Mini-GPT without changing anything in that folder."""

from __future__ import annotations

import hashlib
import os
import sys
from pathlib import Path

import torch

ROOT = Path(__file__).resolve().parents[1]
MODEL_REPO = Path(os.environ.get("MINI_GPT_DIR", ROOT.parent / "Mini-GPT")).resolve()
CHECKPOINT = MODEL_REPO / "checkpoints" / "small" / "best.pt"
VAL_DATA = MODEL_REPO / "data" / "processed" / "tinyshakespeare_char" / "val.npy"

# Importing Python files normally writes __pycache__ folders next to them.
# The model repo is read-only, so switch that off before importing from it.
sys.dont_write_bytecode = True
sys.path.insert(0, str(MODEL_REPO))

from mini_gpt.config import Config  # noqa: E402
from mini_gpt.model import GPT  # noqa: E402
from mini_gpt.tokenizer import tokenizer_from_dict  # noqa: E402


def load():
    """Return (model in evaluation mode on the CPU, tokenizer, config)."""
    if not CHECKPOINT.exists():
        raise FileNotFoundError(f"Checkpoint not found: {CHECKPOINT} (set MINI_GPT_DIR)")
    ckpt = torch.load(CHECKPOINT, map_location="cpu", weights_only=True)
    cfg = Config.from_dict(ckpt["config"])
    model = GPT(cfg.model)
    model.load_state_dict(ckpt["model_state"])
    model.eval()
    return model, tokenizer_from_dict(ckpt["tokenizer"]), cfg


def sha256(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()
