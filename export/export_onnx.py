"""Export your model to ONNX, twice: float32 (for checking) and float16 (for the website).

Run: python -m export.export_onnx            (your model's attention)
     python -m export.export_onnx --attention learner
"""

from __future__ import annotations

import argparse
import warnings
from pathlib import Path

import numpy as np
import onnx
import torch
from onnx import TensorProto, helper, numpy_helper

from export import model_source
from export.wrapper import OUTPUT_NAMES, TraceModel

BUILD_DIR = Path(__file__).resolve().parent / "build"


def _scrub(message) -> None:
    """Remove notes the exporter adds, which include file paths on this computer."""
    for field, value in message.ListFields():
        if field.name in ("metadata_props", "doc_string"):
            message.ClearField(field.name)
        elif field.type == field.TYPE_MESSAGE:
            for item in [value] if hasattr(value, "ListFields") else value:
                if hasattr(item, "ListFields"):
                    _scrub(item)


def _to_float16(graph) -> None:
    """Store large weight tables as float16 and convert them back to float32 on load."""
    casts = []
    for tensor in list(graph.initializer):
        if tensor.data_type != TensorProto.FLOAT or int(np.prod(tensor.dims)) < 64:
            continue
        name = tensor.name
        small = numpy_helper.from_array(numpy_helper.to_array(tensor).astype(np.float16), name + "_f16")
        tensor.CopyFrom(small)
        casts.append(helper.make_node("Cast", [small.name], [name], to=TensorProto.FLOAT))
    nodes = casts + list(graph.node)
    del graph.node[:]
    graph.node.extend(nodes)


def export(out_dir: Path = BUILD_DIR, attention: str = "original") -> dict[str, Path]:
    model, _, _ = model_source.load()
    traced = TraceModel(model, attention=attention).eval()
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = {"float32": out_dir / "model.fp32.onnx", "float16": out_dir / "model.fp16.onnx"}

    example = torch.zeros((2, 8), dtype=torch.long)
    with torch.no_grad(), warnings.catch_warnings():
        warnings.simplefilter("ignore", DeprecationWarning)
        torch.onnx.export(
            traced,
            (example,),
            paths["float32"],
            input_names=["idx"],
            output_names=OUTPUT_NAMES,
            dynamic_shapes=({0: torch.export.Dim("batch"), 1: torch.export.Dim("tokens", max=256)},),
            opset_version=20,
            dynamo=True,
            external_data=False,
            verbose=False,
        )

    graph_model = onnx.load(paths["float32"])
    _scrub(graph_model)
    checkpoint_hash = model_source.sha256(model_source.CHECKPOINT)
    helper.set_model_props(graph_model, {"checkpoint_sha256": checkpoint_hash, "attention": attention})
    onnx.save(graph_model, paths["float32"])

    _to_float16(graph_model.graph)
    onnx.checker.check_model(graph_model)
    onnx.save(graph_model, paths["float16"])
    return paths


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--attention", choices=["original", "learner"], default="original")
    for kind, path in export(attention=parser.parse_args().attention).items():
        print(f"{kind}: {path.name}  {path.stat().st_size / 1e6:.2f} MB")
