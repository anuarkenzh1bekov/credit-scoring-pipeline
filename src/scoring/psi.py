import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
MODELS_DIR = ROOT / "models"
EPS = 1e-4

REFERENCE_FEATURES = {
    "revolving_utilization": "RevolvingUtilizationOfUnsecuredLines",
    "age": "age",
    "debt_ratio": "DebtRatio",
    "monthly_income": "MonthlyIncome",
    "probability_of_default": "probability_of_default",
}


def build(values, n_bins=10) -> dict:
    present = values.dropna()
    edges = np.unique(np.quantile(present, np.linspace(0, 1, n_bins + 1)[1:-1]))
    counts = np.bincount(np.searchsorted(edges, present, side="right"), minlength=len(edges) + 1)
    return {
        "edges": edges.tolist(),
        "expected": (counts / len(values)).tolist(),
        "missing": float(values.isna().mean()),
    }


def build_reference(df) -> dict:
    return {name: build(df[col]) for name, col in REFERENCE_FEATURES.items()}


def save_reference(reference: dict, version: str) -> None:
    (MODELS_DIR / f"reference_{version}.json").write_text(json.dumps(reference, indent=2))


def load_reference(version: str) -> dict:
    return json.loads((MODELS_DIR / f"reference_{version}.json").read_text())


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