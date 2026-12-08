import csv
import os
from datetime import datetime, timedelta

import requests
from airflow.exceptions import AirflowSkipException
from airflow.sdk import dag, task

START = datetime(2026, 12, 1)
OUTCOME_DELAY_DAYS = 3
BATCH_DIR = "/opt/airflow/data/batches"
API_URL = os.environ.get("SCORING_API_URL", "http://api:8000")


@dag(
    dag_id="outcomes_daily",
    schedule="@daily",
    start_date=START,
    catchup=True,
    max_active_runs=1,
    default_args={"retries": 2, "retry_delay": timedelta(minutes=1)},
    tags=["scoring", "monitoring"],
)
def outcomes_daily():

    @task
    def pick_batch(**context):
        today = context["data_interval_start"].date()
        batch_day = today - timedelta(days=OUTCOME_DELAY_DAYS)
        index = (batch_day - START.date()).days
        path = f"{BATCH_DIR}/batch_{index:03d}.csv"

        if index < 0 or not os.path.exists(path):
            raise AirflowSkipException(f"No batch for {batch_day}")

        print(f"{today}: revealing outcomes for {batch_day} -> {path}")
        return path

    @task
    def read_outcomes(path):
        with open(path, newline="") as f:
            items = [
                {
                    "external_id": int(row[""]),
                    "defaulted": int(float(row["SeriousDlqin2yrs"])),
                }
                for row in csv.DictReader(f)
            ]
        print(f"Outcomes read: {len(items)}")
        return items

    @task
    def send(items):
        response = requests.post(
            f"{API_URL}/outcomes",
            json={"items": items},
            timeout=120,
        )
        if response.status_code != 200:
            print(f"API error {response.status_code}: {response.text[:3000]}")
        response.raise_for_status()
        result = response.json()
        print(f"API response: {result}")
        return result

    send(read_outcomes(pick_batch()))


outcomes_daily()