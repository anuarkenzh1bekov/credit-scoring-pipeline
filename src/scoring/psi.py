import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
REFERENCE_PATH = ROOT / "models" / "reference.json"
EPS = 1e-4


def load_reference() -> dict:
    return json.loads(REFERENCE_PATH.read_text())


def psi(values, ref: dict) -> float:
    values = np.asarray(values, dtype=float)
    missing = np.isnan(values)
    present = values[~missing]

    edges = np.array(ref["edges"])
    counts = np.bincount(np.searchsorted(edges, present, side="right"), minlength=len(edges) + 1)

    actual = np.append(counts, missing.sum()) / len(values)
    expected = np.append(ref["expected"], ref["missing"])

    actual = np.clip(actual, EPS, None)
    expected = np.clip(expected, EPS, None)
    return float(np.sum((actual - expected) * np.log(actual / expected)))