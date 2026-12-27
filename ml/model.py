"""Shared model architecture for inference and training."""

from __future__ import annotations

import torch.nn as nn


class SignGRU(nn.Module):
    """GRU over per-frame landmark features -> word classes."""

    def __init__(self, input_size: int, hidden: int, n_classes: int, layers: int = 2, dropout: float = 0.3):
        super().__init__()
        self.gru = nn.GRU(input_size, hidden, num_layers=layers,
                          batch_first=True, dropout=dropout if layers > 1 else 0.0)
        self.classifier = nn.Sequential(
            nn.Linear(hidden, hidden),
            nn.ReLU(),
            nn.Dropout(dropout),
            nn.Linear(hidden, n_classes),
        )

    def forward(self, x):
        out, _ = self.gru(x)
        out = out[:, -1, :]
        return self.classifier(out)