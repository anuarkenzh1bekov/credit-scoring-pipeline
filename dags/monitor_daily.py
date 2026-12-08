import os
from datetime import datetime, timedelta

import requests
from airflow.sdk import dag, task

API_URL = os.environ.get("SCORING_API_URL", "http://api:8000")


@dag(
    dag_id="monitor_daily",
    schedule="@daily",
    start_date=datetime(2026, 12, 1),
    catchup=False,
    default_args={"retries": 0, "retry_delay": timedelta(minutes=1)},
    tags=["monitoring"],
)
def monitor_daily():

    @task
    def check_psi(**context):
        day = context["data_interval_start"].date().isoformat()
        response = requests.get(f"{API_URL}/monitoring/psi", timeout=60)
        response.raise_for_status()

        report = {row["day"]: row for row in response.json()}
        if day not in report:
            print(f"{day}: no batch data yet")
            return

        row = report[day]
        print(f"{day}: status={row['status']}, max_psi={row['max_psi']}")
        for feature, value in sorted(row["psi"].items(), key=lambda x: -x[1]):
            print(f"  {feature}: {value}")

        if row["status"] == "alert":
            raise ValueError(f"Data drift detected on {day}: max PSI {row['max_psi']}")

    check_psi()


monitor_daily()