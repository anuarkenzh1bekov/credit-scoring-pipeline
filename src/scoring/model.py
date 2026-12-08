from pathlib import Path
import joblib
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
MODEL_PATH = ROOT / "models" / "model_v1.joblib"

class ScoringModel:
    def __init__(self, path: Path = MODEL_PATH):
        artifact = joblib.load(path)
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