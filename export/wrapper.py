"""Run your model and also return everything the website draws."""

from __future__ import annotations

import torch
import torch.nn as nn

OUTPUT_NAMES = ["logits", "attention", "residuals", "attn_out", "mlp_out"]


class TraceModel(nn.Module):
    """Same arithmetic as GPT.forward, keeping the intermediate values.

    Input:  token ids (B, T)
    Output: logits     (B, T, V)
            attention  (n_layer, B, n_head, T, T)
            residuals  (n_layer + 1, B, T, C)  entering block 0, then after each block
            attn_out   (n_layer, B, T, C)      what attention adds in each block
            mlp_out    (n_layer, B, T, C)      what the feed-forward adds in each block
    """

    def __init__(self, gpt: nn.Module) -> None:
        super().__init__()
        self.gpt = gpt
        # Every head holds its own copy of the same causal mask. Sharing one tensor
        # keeps 36 identical copies out of the exported file. Values are unchanged.
        heads = [h for b in gpt.blocks for h in b.attn.heads]
        for head in heads[1:]:
            head.mask = heads[0].mask

    def forward(self, idx: torch.Tensor):
        x = self.gpt.embed(idx)
        residuals, weights, attn_outs, mlp_outs = [x], [], [], []
        for block in self.gpt.blocks:
            attn_out, w = block.attn(block.ln1(x))
            x = x + attn_out
            mlp_out = block.ffwd(block.ln2(x))
            x = x + mlp_out
            weights.append(w)
            attn_outs.append(attn_out)
            mlp_outs.append(mlp_out)
            residuals.append(x)
        logits = self.gpt.lm_head(self.gpt.ln_f(x))
        return (
            logits,
            torch.stack(weights),
            torch.stack(residuals),
            torch.stack(attn_outs),
            torch.stack(mlp_outs),
        )
