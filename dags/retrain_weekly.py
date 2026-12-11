import json
import os
from datetime import datetime

import requests
from airflow.sdk import dag, task

API_URL = os.environ.get("SCORING_API_URL", "http://api:8000")


@dag(
    dag_id="retrain_weekly",
    schedule="@weekly",
    start_date=datetime(2026, 12, 1),
    catchup=False,
    tags=["training"],
)
def retrain_weekly():

    @task
    def retrain():
        response = requests.post(f"{API_URL}/model/retrain", timeout=1800)
        if response.status_code != 200:
            print(f"API error {response.status_code}: {response.text[:3000]}")
        response.raise_for_status()
        result = response.json()
        print(json.dumps(result, indent=2))
        return result

    retrain()


retrain_weekly()