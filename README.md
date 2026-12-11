# credit-scoring-pipeline

![Dashboard demo](assets/dashboard-demo.gif)

A pet project where I wanted to see what happens to a credit model after the notebook is finished. Training it was the easy part. The interesting questions came later: how do you score new applicants every day, find out the model has gone stale, and replace it without breaking anything?

The data is the public [Give Me Some Credit](https://www.kaggle.com/c/GiveMeSomeCredit) dataset. I split it 70/30. The 70% trains the first model. The other 30% is cut into 45 daily batches of 1000 applicants and plays the role of "the future".

## What it does

- Scores applicants one at a time (`POST /score`) or as a daily batch (`POST /score/batch`) and stores every decision in Postgres.
- Reveals real outcomes three days after each batch, the way a bank only learns about a default months later.
- Tracks ROC AUC, approval rate and bad rate per day, plus feature drift measured with PSI.
- Retrains a challenger on fresh labels every week and promotes it only if it beats the current model on a holdout.
- Shows all of it in a small React dashboard.

## Architecture

```mermaid
flowchart LR
    csv[Daily CSV batches] --> af[Airflow]
    af -->|score_daily_batch| api[FastAPI + model]
    af -->|outcomes_daily| api
    api <--> db[(PostgreSQL)]
    db --> ui[React dashboard]
    af -->|monitor_daily| api
    api -->|PSI per feature| af
    af -->|retrain_weekly| api
    api -->|current.json + model_vN.joblib| models[(models/)]
```

Everything runs in Docker Compose: the API, Postgres, the React app, and Airflow with its own Postgres.

### Airflow DAGs

| DAG | Schedule | What it does |
|---|---|---|
| `score_daily_batch` | daily, catchup | Picks `batch_NNN.csv` for the day, drops applicants under 18, posts the rest to `/score/batch` |
| `outcomes_daily` | daily, catchup | Takes the batch from 3 days ago and posts the true `defaulted` flags to `/outcomes` |
| `monitor_daily` | daily | Reads `/monitoring/psi` and fails the task if the worst feature crosses 0.25 |
| `retrain_weekly` | weekly | Calls `/model/retrain` |

Scoring is idempotent. The API skips any `external_id` it has already seen, so a rerun of a DAG doesn't create duplicates.

### The model

Weight-of-evidence binning with [optbinning](https://gnpalencia.org/optbinning/), then a plain logistic regression. Features with information value under 0.02 are dropped. The special codes 96 and 98 in the past-due columns get their own bin, since in this dataset they mean "data error" and not "96 late payments". The approve/reject threshold is a probability of default of 0.1.

The first model reaches 0.863 ROC AUC on the test set (0.856 in cross-validation). I picked a scorecard-style model over gradient boosting on purpose: it's easy to explain, and that's what a credit risk team would expect.

### Drift monitoring

PSI compares each day's feature distribution against a reference built from the training data: 10 quantile bins plus a separate bucket for missing values. It runs on income, debt ratio, utilization, age and the predicted probability itself. Under 0.1 counts as stable, 0.1 to 0.25 as a warning, above 0.25 as an alert.

To test it I wrote `scripts/make_drift.py`. It halves `MonthlyIncome` and doubles `DebtRatio` in `batch_007`, so `monitor_daily` has something to catch on that day.

### Champion and challenger retraining

`/model/retrain` takes the original training data plus every labeled batch row, except the last two labeled days, which become the holdout. It fits a challenger and compares both models on that holdout. If the challenger gains at least 0.005 AUC, it's saved as `model_v{N+1}.joblib`, gets its own PSI reference file, and `models/current.json` is repointed. The API then reloads the model in place. If not, the response says `kept` and nothing changes.

## Running it

```bash
docker compose up --build
```

| Service | URL |
|---|---|
| Dashboard | http://localhost:5173 |
| API docs | http://localhost:8000/docs |
| Airflow | http://localhost:8080 |
| Postgres | localhost:55433 |

Airflow runs in `standalone` mode with the simple auth manager, so the admin password is printed in its container logs. Enable the DAGs in the UI and let catchup replay the batches.

To rebuild the data split from the raw CSV: `python scripts/split_data.py`.

## Layout

```
backend/    FastAPI app, SQLAlchemy models, Pydantic schemas
src/scoring/  model wrapper, PSI, training and retraining
dags/       Airflow DAGs
scripts/    data split, reference builder, drift injection
web/        React + Vite dashboard
models/     versioned artifacts and current.json
data/       raw data and daily batches
notebooks/  EDA and first model
```

## What I learned

Most of it was about the parts around the model.

- Batch data arrives without labels. Getting a real AUC out of production needs a join between predictions and outcomes that show up days later, and I had to design the tables and DAGs around that delay. Before this project I had always evaluated on a CSV that already had the answers in it.
- PSI is simple, but the details matter. Bin edges have to be frozen from the training data, missing values need their own bucket, and empty bins need a small floor or the log blows up.
- The input distribution can shift while AUC still looks fine, and the other way round. Keeping both charts side by side showed me why people monitor both.
- Promoting a model means more than saving a file. It needs a version, a matching reference for drift, a pointer to the current one, and a reload without downtime. Rollback is just changing `current.json` back.
- Airflow 3 with the new `airflow.sdk` decorators, catchup and `max_active_runs`, and why a DAG that calls an HTTP API should be idempotent.
- Writing the Dockerfiles and wiring five containers together, including healthchecks so the API waits for Postgres.

## Known rough edges

- `GET /applications` is defined twice in `backend/main.py`. The first definition wins, so the `source` filter on the second one never applies.
- `scripts/build_reference.py` still writes an unversioned `reference.json`. The app now reads `reference_vN.json`, which comes from `src/scoring/psi.py`.
- Passwords in `docker-compose.yml` are demo values, and the API has no auth.
- The holdout is only two days of data, so the 0.005 AUC gain threshold is noisy.

## Stack

Python 3.14, FastAPI, SQLAlchemy, PostgreSQL, scikit-learn, optbinning, pandas, Apache Airflow 3.1, React, Vite, Docker Compose.
