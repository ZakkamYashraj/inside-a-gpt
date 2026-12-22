"""Compare ONNX Runtime with PyTorch and report the worst error for every output.

Run: python -m export.compare
"""

from __future__ import annotations

import argparse
import tempfile

import numpy as np
import onnxruntime as ort
import torch

from export import model_source, tolerances
from export.export_onnx import export
from export.prompts import prompts
from export.wrapper import OUTPUT_NAMES, TraceModel


def session(path) -> ort.InferenceSession:
    return ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])


@torch.no_grad()
def compare(sess: ort.InferenceSession) -> dict:
    """Worst absolute difference per output over all prompts, at every position."""
    model, tok, _ = model_source.load()
    reference = TraceModel(model)
    worst = {name: 0.0 for name in OUTPUT_NAMES + ["probabilities"]}
    extra = {"future_weight": 0.0, "row_sum_error": 0.0, "top_choice_failures": [], "values": 0}
    for text in prompts(tok.chars):
        idx = torch.tensor([tok.encode(text)])
        expected = [t.numpy() for t in reference(idx)]
        actual = sess.run(OUTPUT_NAMES, {"idx": idx.numpy()})
        for name, a, b in zip(OUTPUT_NAMES, expected, actual):
            assert a.shape == b.shape, (name, a.shape, b.shape)
            assert np.isfinite(b).all(), name
            worst[name] = max(worst[name], float(np.abs(a.astype(np.float64) - b).max()))
            extra["values"] += a.size

        p = torch.from_numpy(expected[0]).double().softmax(-1)
        q = torch.from_numpy(actual[0]).double().softmax(-1)
        worst["probabilities"] = max(worst["probabilities"], (p - q).abs().max().item())
        # The top choice must agree, unless PyTorch's own top two are a near tie.
        top2 = p[0, -1].topk(2).values
        if (top2[0] - top2[1]) > tolerances.PROBABILITY_TIE and p[0, -1].argmax() != q[0, -1].argmax():
            extra["top_choice_failures"].append(text)

        attention = actual[1]
        T = attention.shape[-1]
        future = np.triu(np.ones((T, T), dtype=bool), k=1)
        extra["future_weight"] = max(extra["future_weight"], float(np.abs(attention[..., future]).max(initial=0)))
        extra["row_sum_error"] = max(extra["row_sum_error"], float(np.abs(attention.sum(-1) - 1).max()))
    return {"worst": worst, **extra}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--attention", choices=["original", "learner"], default="original")
    attention = parser.parse_args().attention
    with tempfile.TemporaryDirectory() as tmp:
        paths = export(tmp, attention=attention)
        for kind, path in paths.items():
            result = compare(session(path))
            print(f"\n{kind}  ({path.stat().st_size / 1e6:.2f} MB, {result['values']:,} values compared)")
            print(f"  {'output':<14}{'worst error':>13}{'tolerance':>12}{'used':>8}")
            for name, error in result["worst"].items():
                limit = tolerances.LIMITS[kind].get(name)
                if limit is None:
                    print(f"  {name:<14}{error:>13.2e}{'-':>12}")
                    continue
                verdict = "" if error <= limit else "  FAIL"
                print(f"  {name:<14}{error:>13.2e}{limit:>12.1e}{error / limit:>8.0%}{verdict}")
            print(f"  future weight {result['future_weight']:.1e}, row sum error {result['row_sum_error']:.1e}, "
                  f"top-choice failures {len(result['top_choice_failures'])}")
            del result
        import gc

        gc.collect()


if __name__ == "__main__":
    main()
