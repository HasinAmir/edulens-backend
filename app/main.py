from fastapi import FastAPI

from app.schemas import HealthResponse
from app.service import get_health_status

app = FastAPI(title="EduLens Backend", version="0.1.0")


@app.get("/health", response_model=HealthResponse, tags=["health"])
def health_check() -> HealthResponse:
    return get_health_status()
