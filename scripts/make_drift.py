import shutil
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
path = ROOT / "data" / "batches" / "batch_007.csv"
backup = path.with_suffix(".csv.bak")

if not backup.exists():
    shutil.copy(path, backup)

df = pd.read_csv(backup, index_col=0)
df["MonthlyIncome"] = df["MonthlyIncome"] * 0.5
df["DebtRatio"] = df["DebtRatio"] * 2
df.to_csv(path)

print("Drift applied to", path.name)