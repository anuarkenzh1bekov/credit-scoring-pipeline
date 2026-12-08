import csv
import os
from datetime import datetime, timedelta

import requests
from airflow.exceptions import AirflowSkipException
from airflow.sdk import dag, task

START = datetime(2026, 12, 1)
BATCH_DIR = "/opt/airflow/data/batches"
API_URL = os.environ.get("SCORING_API_URL", "http://api:8000")

COLUMNS = {
    "RevolvingUtilizationOfUnsecuredLines": ("revolving_utilization", float),
    "age": ("age", int),
    "NumberOfTime30-59DaysPastDueNotWorse": ("late_30_59", int),
    "DebtRatio": ("debt_ratio", float),
    "MonthlyIncome": ("monthly_income", float),
    "NumberOfOpenCreditLinesAndLoans": ("open_credit_lines", int),
    "NumberOfTimes90DaysLate": ("late_90", int),
    "NumberRealEstateLoansOrLines": ("real_estate_loans", int),
    "NumberOfTime60-89DaysPastDueNotWorse": ("late_60_89", int),
    "NumberOfDependents": ("dependents", int),
}


@dag(
    dag_id="score_daily_batch",
    schedule="@daily",
    start_date=START,
    catchup=True,
    max_active_runs=1,
    default_args={"retries": 2, "retry_delay": timedelta(minutes=1)},
    tags=["scoring"],
)
def score_daily_batch():

    @task
    def pick_batch(**context):
        day = context["data_interval_start"].date()
        index = (day - START.date()).days
        path = f"{BATCH_DIR}/batch_{index:03d}.csv"

        if index < 0 or not os.path.exists(path):
            raise AirflowSkipException(f"No batch for {day}")

        print(f"{day} -> {path}")
        return path

    @task
    def prepare(path):
        items, skipped = [], 0

        with open(path, newline="") as f:
            for row in csv.DictReader(f):
                item = {"external_id": int(row[""])}
                for col, (field, kind) in COLUMNS.items():
                    value = row[col]
                    item[field] = None if value == "" else kind(float(value))

                if item["age"] < 18:
                    skipped += 1
                    continue
                items.append(item)

        print(f"Ready to send: {len(items)}, skipped (age < 18): {skipped}")
        return items

    @task
    def send(items, **context):
        day = context["data_interval_start"].date().isoformat()
        response = requests.post(
            f"{API_URL}/score/batch",
            json={"application_date": day, "items": items},
            timeout=120,
        )
        if response.status_code != 200:
            print(f"API error {response.status_code}: {response.text[:3000]}")
        response.raise_for_status()
        result = response.json()
        print(f"{day}: {result}")
        return result

    send(prepare(pick_batch()))


score_daily_batch()