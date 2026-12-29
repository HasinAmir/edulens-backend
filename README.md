# EduLens Backend

A small FastAPI starter with SQLAlchemy database-session wiring and a health endpoint.

## Setup

Use Python 3.10 or newer:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

`DATABASE_URL` defaults to a local SQLite database. Set it in the environment before starting the app to use another SQLAlchemy-supported database.

## Run

```powershell
uvicorn app.main:app --reload
```

The health endpoint is available at `http://127.0.0.1:8000/health`; interactive API documentation is at `http://127.0.0.1:8000/docs`.

## Test

```powershell
pytest
```

The `extractor` module currently provides a small UTF-8 plain-text decoding helper. Add domain-specific extraction and API routes as requirements are defined.
