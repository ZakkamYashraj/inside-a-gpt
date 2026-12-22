import pytest
import torch

from export import model_source, tolerances
from export.prompts import prompts
from export.wrapper import OUTPUT_NAMES, TraceModel

KINDS = ["float32", "float16"]


def test_wrapper_is_exactly_your_model():
    """The wrapper must not change a single value compared with GPT.forward."""
    model, tok, _ = model_source.load()
    traced = TraceModel(model)
    for text in prompts(tok.chars):
        idx = torch.tensor([tok.encode(text)])
        logits, attention, *_ = traced(idx)
        with torch.no_grad():
            assert torch.equal(logits, model(idx)[0])
            assert torch.equal(attention, torch.stack(model.attention_maps(idx)))


@pytest.mark.parametrize("name", OUTPUT_NAMES)
@pytest.mark.parametrize("kind", KINDS)
def test_within_tolerance(results, kind, name):
    assert results[kind]["worst"][name] <= tolerances.LIMITS[kind][name]


def test_float16_probabilities(results):
    assert results["float16"]["worst"]["probabilities"] <= tolerances.LIMITS["float16"]["probabilities"]


@pytest.mark.parametrize("kind", KINDS)
def test_attention_is_causal_and_normalised(results, kind):
    assert results[kind]["future_weight"] == 0.0
    assert results[kind]["row_sum_error"] <= 1e-5


@pytest.mark.parametrize("kind", KINDS)
def test_top_choice(results, kind):
    assert results[kind]["top_choice_failures"] == []


def test_comparison_is_sensitive_enough_to_fail(results):
    """Rounding to float16 must be visible to the strict float32 limit."""
    assert results["float16"]["worst"]["logits"] > tolerances.LIMITS["float32"]["logits"]


def test_download_size(exported):
    assert exported["float16"].stat().st_size < 25_000_000


@pytest.mark.parametrize("kind", KINDS)
def test_no_local_paths_in_model_file(exported, kind):
    data = exported[kind].read_bytes()
    for needle in (b"site-packages", b"Users\\", b"Users/", b"Projects\\", b"Projects/", b".py\""):
        assert needle not in data, needle
