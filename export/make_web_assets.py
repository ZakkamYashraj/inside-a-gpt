"""Put the files the website needs into web/public/.

Run: python -m export.make_web_assets

  model/model.fp16.onnx + model.json   the model the browser downloads on request
  tokenizer.json                       the 65 characters
  saved/trace.json + trace.bin         one real run, shown before any download
  saved/picks/<id>.bin                 the run after each of its ten likeliest characters
"""

from __future__ import annotations

import json
import shutil

import numpy as np
import torch

from export import model_source
from export.export_onnx import BUILD_DIR, export
from export.wrapper import OUTPUT_NAMES, TraceModel

PUBLIC = model_source.ROOT / "web" / "public"
SAVED_TEXT = "To be, or not to be, that is the "
# Axis holding the batch in each output; the saved run has a batch of one.
BATCH_AXIS = {"logits": 0, "attention": 1, "residuals": 1, "attn_out": 1, "mlp_out": 1}


PICKS = 10


@torch.no_grad()
def run(model, ids: list[int]) -> dict[str, np.ndarray]:
    torch.set_num_threads(1)  # one thread gives the same bytes on every run
    outputs = zip(OUTPUT_NAMES, TraceModel(model)(torch.tensor([ids])))
    return {name: np.ascontiguousarray(t.squeeze(BATCH_AXIS[name]).numpy(), dtype="<f4") for name, t in outputs}


def newest(outputs: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """Only the last character's values. Earlier characters cannot look at it, so theirs do not change."""
    return {name: array[-1] if name == "logits" else array[..., -1, :] for name, array in outputs.items()}


def saved_picks() -> dict[int, bytes]:
    """The run after each likeliest next character, as the values that character adds."""
    model, tok, _ = model_source.load()
    ids = tok.encode(SAVED_TEXT)
    best = np.argsort(-run(model, ids)["logits"][-1], kind="stable")[:PICKS]
    return {int(i): b"".join(a.tobytes() for a in newest(run(model, ids + [int(i)])).values()) for i in best}


def saved_run() -> tuple[dict, bytes]:
    model, tok, _ = model_source.load()
    ids = tok.encode(SAVED_TEXT)
    offset, layout, chunks = 0, {}, []
    for name, array in run(model, ids).items():
        layout[name] = {"offset": offset, "shape": list(array.shape)}
        chunks.append(array.tobytes())
        offset += array.size
    header = {
        "text": SAVED_TEXT,
        "ids": ids,
        "computedBy": "PyTorch, float32",
        "checkpoint_sha256": model_source.sha256(model_source.CHECKPOINT),
        "arrays": layout,
    }
    return header, b"".join(chunks)


def write_picks(picks: dict[int, bytes]) -> None:
    folder = PUBLIC / "saved" / "picks"
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    for i, data in picks.items():
        (folder / f"{i}.bin").write_bytes(data)


def main() -> None:
    _, tok, _ = model_source.load()
    (PUBLIC / "model").mkdir(parents=True, exist_ok=True)
    (PUBLIC / "saved").mkdir(parents=True, exist_ok=True)

    export(BUILD_DIR)
    model_file = PUBLIC / "model" / "model.fp16.onnx"
    shutil.copyfile(BUILD_DIR / "model.fp16.onnx", model_file)
    info = {
        "file": model_file.name,
        "bytes": model_file.stat().st_size,
        "sha256": model_source.sha256(model_file),
        "checkpoint_sha256": model_source.sha256(model_source.CHECKPOINT),
    }
    (PUBLIC / "model" / "model.json").write_text(json.dumps(info, indent=1), encoding="utf-8", newline="\n")
    (PUBLIC / "tokenizer.json").write_text(json.dumps(tok.to_dict()), encoding="utf-8", newline="\n")

    header, data = saved_run()
    (PUBLIC / "saved" / "trace.json").write_text(json.dumps(header, indent=1), encoding="utf-8", newline="\n")
    (PUBLIC / "saved" / "trace.bin").write_bytes(data)
    picks = saved_picks()
    write_picks(picks)
    print(f"ten first picks {sum(map(len, picks.values())) / 1e6:.2f} MB")
    print(f"model {info['bytes'] / 1e6:.2f} MB, saved run {len(data) / 1e6:.2f} MB ({len(header['ids'])} characters)")


if __name__ == "__main__":
    main()
