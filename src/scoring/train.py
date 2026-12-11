import json
from datetime import date
from pathlib import Path

import joblib
import pandas as pd
from optbinning import BinningProcess
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.pipeline import Pipeline

from src.scoring.psi import build_reference, save_reference

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data"
MODELS_DIR = ROOT / "models"
TARGET = "SeriousDlqin2yrs"

PAST_DUE = [
    "NumberOfTime30-59DaysPastDueNotWorse",
    "NumberOfTime60-89DaysPastDueNotWorse",
    "NumberOfTimes90DaysLate",
]

DB_TO_FEATURE = {
    "revolving_utilization": "RevolvingUtilizationOfUnsecuredLines",
    "age": "age",
    "late_30_59": "NumberOfTime30-59DaysPastDueNotWorse",
    "debt_ratio": "DebtRatio",
    "monthly_income": "MonthlyIncome",
    "open_credit_lines": "NumberOfOpenCreditLinesAndLoans",
    "late_90": "NumberOfTimes90DaysLate",
    "real_estate_loans": "NumberRealEstateLoansOrLines",
    "late_60_89": "NumberOfTime60-89DaysPastDueNotWorse",
    "dependents": "NumberOfDependents",
}


def make_pipeline(features: list[str]) -> Pipeline:
    special = {"special_codes": [96, 98]}
    return Pipeline([
        ("binning", BinningProcess(
            variable_names=features,
            selection_criteria={"iv": {"min": 0.02}},
            min_prebin_size=0.02,
            max_n_bins=10,
            binning_fit_params={col: special for col in PAST_DUE},
        )),
        ("lr", LogisticRegression(max_iter=1000)),
    ])


def retrain(labeled: pd.DataFrame, champion, holdout_days: int = 2, min_gain: float = 0.005) -> dict:
    features = champion.features
    labeled = labeled.rename(columns={**DB_TO_FEATURE, "defaulted": TARGET})

    days = sorted(labeled["day"].unique())
    if len(days) <= holdout_days:
        return {"status": "skipped", "reason": f"need more than {holdout_days} labeled days, have {len(days)}"}

    holdout_set = days[-holdout_days:]
    is_holdout = labeled["day"].isin(holdout_set)
    holdout, fresh = labeled[is_holdout], labeled[~is_holdout]

    base = pd.read_csv(DATA_DIR / "model_data.csv", index_col=0)
    train = pd.concat([base[features + [TARGET]], fresh[features + [TARGET]]], ignore_index=True)
    X_train, y_train = train[features].astype(float), train[TARGET].astype(int)

    challenger = make_pipeline(features).fit(X_train, y_train)

    X_hold, y_hold = holdout[features].astype(float), holdout[TARGET].astype(int)
    champion_auc = roc_auc_score(y_hold, champion.model.predict_proba(X_hold)[:, 1])
    challenger_auc = roc_auc_score(y_hold, challenger.predict_proba(X_hold)[:, 1])

    result = {
        "holdout_days": [str(d) for d in holdout_set],
        "holdout_size": len(holdout),
        "train_size": len(train),
        "new_rows_used": len(fresh),
        "champion_version": champion.version,
        "champion_auc": round(champion_auc, 4),
        "challenger_auc": round(challenger_auc, 4),
    }

    if challenger_auc < champion_auc + min_gain:
        return {**result, "status": "kept"}

    version = f"v{int(champion.version.lstrip('v')) + 1}"
    joblib.dump(
        {
            "model": challenger,
            "threshold": champion.threshold,
            "features": features,
            "version": version,
            "trained_at": str(date.today()),
            "metrics": {
                "holdout_roc_auc": round(challenger_auc, 4),
                "champion_holdout_roc_auc": round(champion_auc, 4),
                "train_size": len(train),
            },
        },
        MODELS_DIR / f"model_{version}.joblib",
    )

    train["probability_of_default"] = challenger.predict_proba(X_train)[:, 1]
    save_reference(build_reference(train), version)
    (MODELS_DIR / "current.json").write_text(json.dumps({"version": version}))

    return {**result, "status": "promoted", "new_version": version}