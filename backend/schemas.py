from pydantic import BaseModel, Field
from datetime import date, datetime

class Application(BaseModel):
    revolving_utilization: float = Field(ge=0)
    age: int = Field(ge=18, le=120)
    late_30_59: int = Field(ge=0)
    debt_ratio: float = Field(ge=0)
    monthly_income: float | None = Field(default=None, ge=0)
    open_credit_lines: int = Field(ge=0)
    late_90: int = Field(ge=0)
    real_estate_loans: int = Field(ge=0)
    late_60_89: int = Field(ge=0)
    dependents: int | None = Field(default=None, ge=0)

    def to_model_input(self) -> dict:
        return {
            "RevolvingUtilizationOfUnsecuredLines": self.revolving_utilization,
            "age": self.age,
            "NumberOfTime30-59DaysPastDueNotWorse": self.late_30_59,
            "DebtRatio": self.debt_ratio,
            "MonthlyIncome": self.monthly_income,
            "NumberOfOpenCreditLinesAndLoans": self.open_credit_lines,
            "NumberOfTimes90DaysLate": self.late_90,
            "NumberRealEstateLoansOrLines": self.real_estate_loans,
            "NumberOfTime60-89DaysPastDueNotWorse": self.late_60_89,
            "NumberOfDependents": self.dependents,
        }

class ScoreResponse(BaseModel):
    probability_of_default: float
    decision: str
    threshold: float
    model_version: str

class ApplicationOut(BaseModel):
    id: int
    created_at: datetime
    application_date: date
    source: str
    age: int
    monthly_income: float | None
    late_90: int
    probability_of_default: float
    decision: str
    model_version: str

    model_config = {"from_attributes": True}

class DailyStats(BaseModel):
    day: date
    total: int
    approved: int
    approval_rate: float


class StatsOut(BaseModel):
    total: int
    approved: int
    rejected: int
    approval_rate: float
    avg_probability: float | None
    model_version: str
    threshold: float
    daily: list[DailyStats]

class BatchItem(Application):
    external_id: int

class BatchRequest(BaseModel):
    application_date: date
    items: list[BatchItem]

class BatchResponse(BaseModel):
    received: int
    scored: int
    skipped: int

class OutcomeItem(BaseModel):
    external_id: int
    defaulted: int = Field(ge=0, le=1)


class OutcomeRequest(BaseModel):
    items: list[OutcomeItem]


class OutcomeResponse(BaseModel):
    received: int
    updated: int


class MonitoringDay(BaseModel):
    day: date
    scored: int
    with_outcome: int
    avg_pd: float
    approval_rate: float
    default_rate: float | None
    bad_rate_approved: float | None
    roc_auc: float | None

class PsiDay(BaseModel):
    day: date
    n: int
    psi: dict[str, float]
    max_psi: float
    status: str