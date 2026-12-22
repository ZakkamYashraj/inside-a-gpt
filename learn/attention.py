"""Your part: one head of causal self-attention, written by you.

Run the tests with:   .venv\\Scripts\\python.exe -m pytest learn
Each test checks one function against what your trained model really computes,
so work from top to bottom. Ask for a hint whenever you like.

Shapes
    T = number of tokens, C = 384 (embedding size), H = 64 (head size)
    "..." means there may be extra dimensions in front, such as a batch.

Rules
    Write the maths yourself: no F.softmax, torch.softmax or
    F.scaled_dot_product_attention. Use whole-tensor operations (no Python loop
    over tokens), so the function can also be exported to the browser.
"""

from __future__ import annotations

import torch


def project(x: torch.Tensor, w_q: torch.Tensor, w_k: torch.Tensor, w_v: torch.Tensor):
    """Turn each token vector into a query, a key and a value.

    Args:
        x: (..., T, C) token vectors.
        w_q, w_k, w_v: (H, C) trained weight matrices, stored the way PyTorch's
            nn.Linear stores them: (output size, input size). There is no bias.

    Returns:
        q, k, v, each (..., T, H).
    """
    raise NotImplementedError("project: write me")


def scaled_scores(q: torch.Tensor, k: torch.Tensor) -> torch.Tensor:
    """How well each query matches each key, scaled.

    Args:
        q, k: (..., T, H)

    Returns:
        (..., T, T), where row i, column j compares query i with key j.
    """
    raise NotImplementedError("scaled_scores: write me")


def causal_mask(scores: torch.Tensor) -> torch.Tensor:
    """Stop every token from looking at tokens that come after it.

    Args:
        scores: (..., T, T)

    Returns:
        The same shape, with every "future" position set to negative infinity.
    """
    raise NotImplementedError("causal_mask: write me")


def softmax(scores: torch.Tensor) -> torch.Tensor:
    """Turn each row of scores into positive weights that add up to 1.

    Args:
        scores: (..., T, T), possibly containing negative infinity.

    Returns:
        The same shape.
    """
    raise NotImplementedError("softmax: write me")


def attention(x: torch.Tensor, w_q: torch.Tensor, w_k: torch.Tensor, w_v: torch.Tensor):
    """One complete head, built from the functions above.

    Args:
        x, w_q, w_k, w_v: as in project().

    Returns:
        out: (..., T, H), what each token collects from the tokens it attends to.
        weights: (..., T, T), the attention weights.
    """
    raise NotImplementedError("attention: write me")
