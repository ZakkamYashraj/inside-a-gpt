"""Measure, in PyTorch only, how much the values move for harmless reasons.

The tolerances in export/tolerances.py are based on this output.
Run: python -m export.measure_noise
"""

from __future__ import annotations

import copy

import numpy as np
import torch

from export import model_source
from export.wrapper import OUTPUT_NAMES, TraceModel


def val_passages(count: int = 48, length: int = 256) -> torch.Tensor:
    val = torch.from_numpy(np.load(model_source.VAL_DATA).astype(np.int64))
    starts = torch.randint(len(val) - length, (count,), generator=torch.Generator().manual_seed(0))
    return torch.stack([val[s : s + length] for s in starts])


@torch.no_grad()
def main() -> None:
    model, _, _ = model_source.load()
    half = copy.deepcopy(model)
    for p in half.parameters():
        p.copy_(p.half().float())
    traced = TraceModel(model)
    traced_half = TraceModel(half)
    traced_double = TraceModel(copy.deepcopy(model).double())

    worst = {kind: {n: 0.0 for n in OUTPUT_NAMES + ["probabilities"]} for kind in ("float32 noise", "float16 weights")}
    for batch in val_passages().split(8):
        ref = traced(batch)
        for kind, other in (("float32 noise", traced_double(batch)), ("float16 weights", traced_half(batch))):
            for name, a, b in zip(OUTPUT_NAMES, ref, other):
                worst[kind][name] = max(worst[kind][name], (a.double() - b.double()).abs().max().item())
            p, q = ref[0].double().softmax(-1), other[0].double().softmax(-1)
            worst[kind]["probabilities"] = max(worst[kind]["probabilities"], (p - q).abs().max().item())
    for kind, values in worst.items():
        print(kind, {n: f"{v:.2e}" for n, v in values.items()})


if __name__ == "__main__":
    main()
