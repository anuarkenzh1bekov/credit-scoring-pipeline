import pandas as pd
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sklearn.metrics import roc_auc_score
from sqlalchemy import case, func, select, update
from sqlalchemy.orm import Session

from backend.db import Base, engine, get_db
from backend.models import ApplicationRecord
from backend.schemas import (
    Application,
    ApplicationOut,
    BatchRequest,
    BatchResponse,
    DailyStats,
    MonitoringDay,
    OutcomeRequest,
    OutcomeResponse,
    PsiDay,
    ScoreResponse,
    StatsOut,
)
from src.scoring.model import ScoringModel
from src.scoring.psi import load_reference, psi
from src.scoring.train import DB_TO_FEATURE, retrain

Base.metadata.create_all(bind=engine)

app = FastAPI(title="Credit Scoring API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8080",
        "http://127.0.0.1:8080",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)

model = ScoringModel()
reference = load_reference(model.version)

@app.get("/health")
def health():
    return {"status": "ok"}

@app.get("/model/info")
def model_info():
    return {"version": model.version, "threshold": model.threshold, "metrics": model.metrics}

@app.post("/score", response_model=ScoreResponse)
def score(application: Application, db: Session = Depends(get_db)):
    result = model.predict(application.to_model_input())

    record = ApplicationRecord(**application.model_dump(), **result)
    db.add(record)
    db.commit()

    return result

@app.get("/applications", response_model=list[ApplicationOut])
def list_applications(limit: int = 50, decision: str | None = None, db: Session = Depends(get_db)):
    query = select(ApplicationRecord).order_by(ApplicationRecord.id.desc()).limit(limit)
    if decision:
        query = query.where(ApplicationRecord.decision == decision)
    return db.scalars(query).all()

@app.get("/applications/{app_id}", response_model=ApplicationOut)
def get_application(app_id: int, db: Session = Depends(get_db)):
    record = db.get(ApplicationRecord, app_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Application not found")
    return record

@app.get("/stats", response_model=StatsOut)
def stats(source: str | None = None, db: Session = Depends(get_db)):
    filters = [ApplicationRecord.source == source] if source else []
    is_approved = case((ApplicationRecord.decision == "approve", 1), else_=0)

    total, approved, avg_prob = db.execute(
        select(
            func.count(ApplicationRecord.id),
            func.coalesce(func.sum(is_approved), 0),
            func.avg(ApplicationRecord.probability_of_default),
        ).where(*filters)
    ).one()

    day = ApplicationRecord.application_date
    rows = db.execute(
        select(day, func.count(ApplicationRecord.id), func.sum(is_approved))
        .where(*filters)
        .group_by(day)
        .order_by(day)
    ).all()

    daily = [
        DailyStats(day=d, total=t, approved=a, approval_rate=round(a / t, 3))
        for d, t, a in rows
    ]

    return StatsOut(
        total=total,
        approved=approved,
        rejected=total - approved,
        approval_rate=round(approved / total, 3) if total else 0.0,
        avg_probability=round(avg_prob, 4) if avg_prob is not None else None,
        model_version=model.version,
        threshold=model.threshold,
        daily=daily,
    )

@app.post("/score/batch", response_model=BatchResponse)
def score_batch(request: BatchRequest, db: Session = Depends(get_db)):
    ids = [item.external_id for item in request.items]

    existing = set(
        db.scalars(
            select(ApplicationRecord.external_id).where(ApplicationRecord.external_id.in_(ids))
        )
    )
    new_items = [item for item in request.items if item.external_id not in existing]

    if new_items:
        results = model.predict_batch([item.to_model_input() for item in new_items])
        db.add_all([
            ApplicationRecord(
                **item.model_dump(),
                **result,
                source="batch",
                application_date=request.application_date,
            )
            for item, result in zip(new_items, results)
        ])
        db.commit()

    return BatchResponse(
        received=len(request.items),
        scored=len(new_items),
        skipped=len(existing),
    )

@app.get("/applications", response_model=list[ApplicationOut])
def list_applications(
    limit: int = 50,
    decision: str | None = None,
    source: str | None = None,
    db: Session = Depends(get_db),
):
    query = select(ApplicationRecord).order_by(ApplicationRecord.id.desc()).limit(limit)
    if decision:
        query = query.where(ApplicationRecord.decision == decision)
    if source:
        query = query.where(ApplicationRecord.source == source)
    return db.scalars(query).all()

@app.post("/outcomes", response_model=OutcomeResponse)
def save_outcomes(request: OutcomeRequest, db: Session = Depends(get_db)):
    updated = 0
    for item in request.items:
        result = db.execute(
            update(ApplicationRecord)
            .where(ApplicationRecord.external_id == item.external_id)
            .values(defaulted=item.defaulted)
        )
        updated += result.rowcount
    db.commit()
    return OutcomeResponse(received=len(request.items), updated=updated)

@app.get("/monitoring", response_model=list[MonitoringDay])
def monitoring(db: Session = Depends(get_db)):
    rows = db.execute(
        select(
            ApplicationRecord.application_date,
            ApplicationRecord.probability_of_default,
            ApplicationRecord.decision,
            ApplicationRecord.defaulted,
        ).where(ApplicationRecord.source == "batch")
    ).all()

    df = pd.DataFrame(rows, columns=["day", "pd", "decision", "defaulted"])
    report = []

    for day, g in df.groupby("day"):
        known = g.dropna(subset=["defaulted"])
        approved = known[known["decision"] == "approve"]

        auc = None
        if known["defaulted"].nunique() == 2:
            auc = round(roc_auc_score(known["defaulted"], known["pd"]), 4)

        report.append(MonitoringDay(
            day=day,
            scored=len(g),
            with_outcome=len(known),
            avg_pd=round(g["pd"].mean(), 4),
            approval_rate=round((g["decision"] == "approve").mean(), 3),
            default_rate=round(known["defaulted"].mean(), 4) if len(known) else None,
            bad_rate_approved=round(approved["defaulted"].mean(), 4) if len(approved) else None,
            roc_auc=auc,
        ))

    return report

@app.get("/monitoring/psi", response_model=list[PsiDay])
def monitoring_psi(db: Session = Depends(get_db)):
    columns = [getattr(ApplicationRecord, name) for name in reference]
    rows = db.execute(
        select(ApplicationRecord.application_date, *columns)
        .where(ApplicationRecord.source == "batch")
    ).all()

    df = pd.DataFrame(rows, columns=["day", *reference])
    report = []

    for day, g in df.groupby("day"):
        values = {
            name: round(psi(g[name].to_numpy(dtype=float), reference[name]), 4)
            for name in reference
        }
        worst = max(values.values())
        if worst < 0.1:
            status = "stable"
        elif worst < 0.25:
            status = "warning"
        else:
            status = "alert"

        report.append(PsiDay(day=day, n=len(g), psi=values, max_psi=worst, status=status))

    return report

@app.post("/model/retrain")
def retrain_model(holdout_days: int = 2, min_gain: float = 0.005, db: Session = Depends(get_db)):
    global model, reference

    columns = list(DB_TO_FEATURE)
    rows = db.execute(
        select(
            ApplicationRecord.application_date,
            ApplicationRecord.defaulted,
            *[getattr(ApplicationRecord, c) for c in columns],
        )
        .where(ApplicationRecord.source == "batch")
        .where(ApplicationRecord.defaulted.is_not(None))
    ).all()

    labeled = pd.DataFrame(rows, columns=["day", "defaulted", *columns])
    result = retrain(labeled, model, holdout_days, min_gain)

    if result["status"] == "promoted":
        model = ScoringModel()
        reference = load_reference(model.version)

    return result