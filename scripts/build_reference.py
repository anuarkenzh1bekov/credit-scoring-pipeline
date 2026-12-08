import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]

FEATURES = {
    "RevolvingUtilizationOfUnsecuredLines": "revolving_utilization",
    "age": "age",
    "DebtRatio": "debt_ratio",
    "MonthlyIncome": "monthly_income",
    "probability_of_default": "probability_of_default",
}


def build(values, n_bins=10):
    present = values.dropna()
    edges = np.unique(np.quantile(present, np.linspace(0, 1, n_bins + 1)[1:-1]))
    counts = np.bincount(np.searchsorted(edges, present, side="right"), minlength=len(edges) + 1)
    return {
        "edges": edges.tolist(),
        "expected": (counts / len(values)).tolist(),
        "missing": float(values.isna().mean()),
    }


df = pd.read_csv(ROOT / "data" / "model_data.csv", index_col=0)
artifact = joblib.load(ROOT / "models" / "model_v1.joblib")
df["probability_of_default"] = artifact["model"].predict_proba(df[artifact["features"]])[:, 1]

reference = {name: build(df[col]) for col, name in FEATURES.items()}

with open(ROOT / "models" / "reference.json", "w") as f:
    json.dump(reference, f, indent=2)

print("Saved:", list(reference))