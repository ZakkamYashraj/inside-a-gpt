"""Largest allowed difference, for any single value, between ONNX Runtime and PyTorch.

The numbers live in tolerances.json so the Python tests and the browser test share them.
Each was fixed from measurements made in PyTorch alone (export/measure_noise.py),
before ONNX Runtime was run:
  float32: about 10 x ordinary float32 rounding noise
           (noise: 1.2e-5 logits, 3.3e-6 attention, 1.7e-5 residuals,
            3.2e-6 attn_out, 9.0e-6 mlp_out, 2.8e-6 probabilities)
  float16: about  3 x the change caused by rounding the weights to float16
           (5.8e-3, 8.8e-4, 7.5e-3, 1.5e-3, 4.4e-3, 9.7e-4)
PROBABILITY_TIE: if PyTorch's two most likely characters are closer than this,
either may come first.
Do not raise a limit to make a test pass.
"""

import json
from pathlib import Path

_DATA = json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))
LIMITS = _DATA["LIMITS"]
PROBABILITY_TIE = _DATA["PROBABILITY_TIE"]
