# credit-scoring-pipeline

![Dashboard demo](assets/dashboard-demo.gif)

A pet project about what happens to a credit model after the notebook is done: scoring new applicants every day, noticing when the data drifts, and replacing the model safely.

Data: [Give Me Some Credit](https://www.kaggle.com/c/GiveMeSomeCredit). 70% trains the first model. The other 30% is cut into 45 daily batches of 1000 applicants and plays the role of "the future".

## How it works

Everything runs in Docker Compose: FastAPI, Postgres, a React dashboard, and Airflow with its own Postgres.

| DAG | Schedule | What it does |
|---|---|---|
| `score_daily_batch` | daily | Takes the day's `batch_NNN.csv`, drops applicants under 18, posts the rest to `/score/batch` |
| `outcomes_daily` | daily | Takes the batch from 3 days ago and posts the true default flags to `/outcomes` |
| `monitor_daily` | daily | Reads `/monitoring/psi` and fails if the worst feature goes above 0.25 |
| `retrain_weekly` | weekly | Calls `/model/retrain` |

The API skips any `external_id` it has already scored, so rerunning a DAG doesn't create duplicates.

**Model.** Weight-of-evidence binning ([optbinning](https://gnpalencia.org/optbinning/)) plus logistic regression. Features with IV under 0.02 are dropped, and the special codes 96 and 98 in the past-due columns get their own bin. A probability of default of 0.1 or higher means reject. ROC AUC is 0.863 on the test set and 0.856 in cross-validation.

**Drift.** PSI compares each day against a reference built from the training data: 10 quantile bins plus a bucket for missing values. It covers income, debt ratio, utilization, age and the predicted probability. Under 0.1 is stable, up to 0.25 a warning, above that an alert. `scripts/make_drift.py` halves income and doubles debt ratio in `batch_007` to test it.

**Retraining.** The challenger trains on the original data plus all labeled batch rows, minus the last two labeled days, which are the holdout. If it beats the current model by at least 0.005 AUC, it's saved as `model_v{N+1}.joblib` with its own PSI reference, `models/current.json` is repointed, and the API reloads it. Otherwise nothing changes.

## Run

```bash
docker compose up --build
```

Dashboard on `localhost:5173`, API docs on `localhost:8000/docs`, Airflow on `localhost:8080` (the admin password is in its container logs). Enable the DAGs and let catchup replay the batches.

## What I learned

- Production batches come without labels. Real AUC needs a join between predictions and outcomes that arrive days later, so the tables and DAGs have to be built around that delay.
- PSI details matter: bin edges frozen from training data, a separate bucket for missing values, and a small floor for empty bins so the log doesn't blow up.
- Promoting a model means a version, a matching drift reference, a pointer to the current one, and a reload without downtime.
- Airflow 3 (`airflow.sdk`), catchup, `max_active_runs`, and idempotent DAGs that call an HTTP API.
- Docker Compose with healthchecks, so the API waits for Postgres.

## Known issues

- `GET /applications` is defined twice in `backend/main.py`. The first one wins, so the `source` filter never applies.
- `scripts/build_reference.py` writes an unversioned `reference.json`, but the app reads `reference_vN.json`.
- Demo passwords in `docker-compose.yml`, no auth on the API.
- The holdout is only two days, so the 0.005 AUC threshold is noisy.

## Stack

Python 3.14, FastAPI, SQLAlchemy, PostgreSQL, scikit-learn, optbinning, pandas, Airflow 3.1, React, Vite, Docker Compose.
