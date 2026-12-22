"""Write golden data: PyTorch's answers, which the browser test will compare against.

Run: python -m export.make_golden

Each prompt gets one .bin file of little-endian float32 values:
  logits          every position
  attention_lower every weight on or below the diagonal (the rest must be exactly 0),
                  as (layers, heads, T*(T+1)/2), rows in order
  residuals, attn_out, mlp_out   only at the positions listed in the manifest,
                  to keep the repository small
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import torch

from export import model_source
from export.prompts import prompts
from export.wrapper import TraceModel

GOLDEN_DIR = model_source.ROOT / "fixtures" / "golden"
TOKENIZER_FILE = model_source.ROOT / "fixtures" / "tokenizer.json"


def sample_positions(T: int) -> list[int]:
    return sorted({p for p in (0, 1, T // 4, T // 2, 3 * T // 4, T - 2, T - 1) if 0 <= p < T})


@torch.no_grad()
def golden_arrays(model: TraceModel, ids: list[int]) -> dict[str, np.ndarray]:
    logits, attention, residuals, attn_out, mlp_out = model(torch.tensor([ids]))
    T = len(ids)
    rows, cols = torch.tril_indices(T, T)
    at = sample_positions(T)
    return {
        "logits": logits[0].numpy(),
        "attention_lower": attention[:, 0][..., rows, cols].numpy(),
        "residuals": residuals[:, 0][:, at].numpy(),
        "attn_out": attn_out[:, 0][:, at].numpy(),
        "mlp_out": mlp_out[:, 0][:, at].numpy(),
    }


def main(out_dir: Path = GOLDEN_DIR) -> None:
    torch.set_num_threads(1)  # one thread gives the same bytes on every run
    model, tok, cfg = model_source.load()
    traced = TraceModel(model)
    out_dir.mkdir(parents=True, exist_ok=True)
    entries = []
    for number, text in enumerate(prompts(tok.chars)):
        ids = tok.encode(text)
        offset, layout, chunks = 0, {}, []
        for name, array in golden_arrays(traced, ids).items():
            layout[name] = {"offset": offset, "shape": list(array.shape)}
            chunks.append(np.ascontiguousarray(array, dtype="<f4").tobytes())
            offset += array.size
        file = f"prompt{number:02d}.bin"
        (out_dir / file).write_bytes(b"".join(chunks))
        entries.append({"file": file, "text": text, "ids": ids, "positions": sample_positions(len(ids)), "arrays": layout})
    manifest = {
        "checkpoint_sha256": model_source.sha256(model_source.CHECKPOINT),
        "model": {k: getattr(cfg.model, k) for k in ("vocab_size", "block_size", "n_layer", "n_head", "n_embd")},
        "dtype": "float32 little-endian, offsets counted in values",
        "prompts": entries,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8", newline="\n")
    TOKENIZER_FILE.write_text(json.dumps(tok.to_dict()), encoding="utf-8", newline="\n")
    total = sum(f.stat().st_size for f in out_dir.iterdir())
    print(f"{len(entries)} prompts, {total / 1e6:.2f} MB in {out_dir.relative_to(model_source.ROOT)}")


if __name__ == "__main__":
    main()
