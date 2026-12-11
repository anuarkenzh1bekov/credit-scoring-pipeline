import json
from pathlib import Path

import joblib
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
MODELS_DIR = ROOT / "models"


def current_version() -> str:
    path = MODELS_DIR / "current.json"
    if path.exists():
        return json.loads(path.read_text())["version"]
    return "v1"


class ScoringModel:
    def __init__(self, version: str | None = None):
        version = version or current_version()
        artifact = joblib.load(MODELS_DIR / f"model_{version}.joblib")
        self.model = artifact["model"]
        self.threshold = artifact["threshold"]
        self.features = artifact["features"]
        self.version = artifact["version"]
        self.metrics = artifact["metrics"]

    def predict(self, data: dict) -> dict:
        df = pd.DataFrame([data])[self.features].astype(float)
        proba = float(self.model.predict_proba(df)[0, 1])
        return {
            "probability_of_default": round(proba, 4),
            "decision": "reject" if proba >= self.threshold else "approve",
            "threshold": self.threshold,
            "model_version": self.version,
        }

    def predict_batch(self, rows: List[dict]) -> list[dict]:
        df = pd.DataFrame(rows)[self.features].astype(float)
        probas = self.model.predict_proba(df)[:, 1]
        return [
            {
                "probability_of_default": round(float(p), 4),
                "decision": "reject" if p >= self.threshold else "approve",
                "threshold": self.threshold,
                "model_version": self.version,
            }
            for p in probas
        ]