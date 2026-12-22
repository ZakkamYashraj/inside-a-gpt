"""Checks your functions against what your trained model actually computes.

Nothing here contains the answer: the expected values are recorded from the
model while it runs.
"""

from unittest.mock import patch

import pytest
import torch
import torch.nn.functional as F

from export import model_source
from export.wrapper import TraceModel
from learn import attention as yours

TEXT = "To be, or not to be, that is the question"
HEADS = [(0, 0), (2, 3), (5, 5)]  # (block, head)
ATOL = 1e-5


def close(actual, expected, what):
    assert actual.shape == expected.shape, f"{what}: shape {tuple(actual.shape)}, expected {tuple(expected.shape)}"
    worst = (actual - expected).abs().max().item()
    assert worst <= ATOL, f"{what}: differs from the model by up to {worst:.3g}"


@pytest.fixture(scope="module")
def loaded():
    model, tok, _ = model_source.load()
    return model, torch.tensor([tok.encode(TEXT)])


@pytest.fixture(scope="module", params=HEADS, ids=lambda p: f"block{p[0]}-head{p[1]}")
def real(request, loaded):
    """Record one head's inputs and outputs while the real model runs."""
    model, idx = loaded
    block, number = request.param
    head = model.blocks[block].attn.heads[number]
    seen = {}

    def keep(name):
        return lambda module, inputs, output: seen.__setitem__(name, output[0].detach())

    def head_hook(module, inputs, output):
        seen["x"] = inputs[0][0].detach()
        seen["out"], seen["weights"] = output[0][0].detach(), output[1][0].detach()

    hooks = [
        head.query.register_forward_hook(keep("q")),
        head.key.register_forward_hook(keep("k")),
        head.value.register_forward_hook(keep("v")),
        head.register_forward_hook(head_hook),
    ]
    softmax_inputs, real_softmax = [], F.softmax

    def spy(scores, *args, **kwargs):
        softmax_inputs.append(scores.detach())
        return real_softmax(scores, *args, **kwargs)

    with torch.no_grad(), patch.object(F, "softmax", spy):
        model(idx)
    for hook in hooks:
        hook.remove()
    # Heads run block by block, so this head's scores are at this place in the list.
    seen["masked"] = softmax_inputs[block * model.cfg.n_head + number][0]
    seen["w"] = [head.query.weight.detach(), head.key.weight.detach(), head.value.weight.detach()]
    return seen


def test_1_project(real):
    for name, actual in zip("qkv", yours.project(real["x"], *real["w"])):
        close(actual, real[name], name)


def test_2_scaled_scores(real):
    actual = yours.scaled_scores(real["q"], real["k"])
    assert actual.shape == real["masked"].shape
    assert torch.isfinite(actual).all(), "do not mask yet: that is the next function"
    seen = torch.tril(torch.ones_like(actual, dtype=torch.bool))
    close(actual[seen], real["masked"][seen], "scores (past and present positions)")


def test_3_causal_mask(real):
    expected = real["masked"]
    future = ~torch.isfinite(expected)
    before = expected.masked_fill(future, 5.0)  # put ordinary numbers where the mask must act
    actual = yours.causal_mask(before.clone())
    assert torch.equal(actual, expected), "future positions must be -inf and everything else unchanged"


def test_4_softmax(real):
    close(yours.softmax(real["masked"].clone()), real["weights"], "weights")


def test_5_attention(real):
    out, weights = yours.attention(real["x"], *real["w"])
    close(weights, real["weights"], "weights")
    close(out, real["out"], "out")


def test_6_works_on_a_batch(real):
    out, weights = yours.attention(torch.stack([real["x"], real["x"]]), *real["w"])
    close(weights, torch.stack([real["weights"]] * 2), "batched weights")
    close(out, torch.stack([real["out"]] * 2), "batched out")


def test_7_inside_the_whole_model(loaded):
    """All 36 heads replaced by your function: the next-character scores must not change."""
    model, idx = loaded
    heads = [h for b in model.blocks for h in b.attn.heads]
    masks = [h.mask for h in heads]
    try:
        logits = TraceModel(model, attention="learner")(idx)[0]
        with torch.no_grad():
            expected = model(idx)[0]
    finally:
        for head, mask in zip(heads, masks):
            head.mask = mask
    assert (logits - expected).abs().max().item() <= 1e-4
