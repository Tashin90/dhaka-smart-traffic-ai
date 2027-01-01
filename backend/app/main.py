"""Dhaka Smart Traffic AI backend.

Synthetic telemetry for 32 Dhaka intersections/areas, an ML congestion
forecaster trained on generated data, signal-timing optimisation, a
congestion-weighted route planner, a what-if simulator, a rule-based
Banglish/English copilot, and a carbon (idling) estimate.

All traffic data is simulated and labelled ``synthetic: true`` where the
contract allows; there are no external services or LLM calls.
"""

from __future__ import annotations

import asyncio
import hashlib
import heapq
import json
import logging
import math
import os
import random
import re
import secrets
import time
import uuid
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import joblib
import numpy as np
from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sklearn.ensemble import GradientBoostingClassifier, GradientBoostingRegressor
from sklearn.metrics import accuracy_score, roc_auc_score
from sklearn.model_selection import train_test_split

from app.data import ALIASES, EDGES, INTERSECTIONS, ZONES

APP_VERSION = "0.1.0"
ENVIRONMENT = os.getenv("TRAFFIC_ENV", "development").strip().lower() or "development"
MODEL_PATH = Path(
    os.getenv("TRAFFIC_MODEL_PATH", Path(__file__).parent.parent / "data" / "traffic_model.joblib")
)
STARTED_AT = time.monotonic()
DHAKA_TZ = timezone(timedelta(hours=6))  # Asia/Dhaka is UTC+6 year-round
EVENT_EFFECTS = {"none": 0.0, "hartal": -18.0, "match": 15.0, "closure": 25.0}
EVENTS = list(EVENT_EFFECTS)
# Idling emission factor: ~0.8 L petrol/hour at idle x 2.31 kg CO2/L.
IDLING_CO2_KG_PER_VEHICLE_HOUR = 1.85
# A mature tree absorbs roughly 21 kg CO2/year ~= 0.0575 kg/day.
TREE_CO2_KG_PER_DAY = 0.0575

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("dhaka-traffic")

_rng = random.Random(20270101)
_RATE_LIMIT_STATE: dict[str, deque[float]] = defaultdict(deque)
MODEL: dict[str, Any] | None = None
MODEL_METRICS: dict[str, Any] = {"accuracy": 0.0, "roc_auc": 0.0, "test_samples": 0}


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    try:
        return max(minimum, int(os.getenv(name, str(default))))
    except ValueError:
        logger.warning("Invalid integer for %s; using default %s", name, default)
        return default


def _cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def _dhaka_now() -> datetime:
    return datetime.now(DHAKA_TZ)


def _level(congestion_pct: float) -> str:
    if congestion_pct >= 75:
        return "severe"
    if congestion_pct >= 55:
        return "heavy"
    if congestion_pct >= 35:
        return "moderate"
    return "free"


def _speed_for(congestion_pct: float) -> float:
    """Average speed inversely related to congestion (km/h)."""
    return round(max(4.0, 38.0 * (1.0 - congestion_pct / 100.0) ** 1.15 + 3.0), 1)


def _time_factor(hour: float) -> float:
    """Demand multiplier by hour (Asia/Dhaka): rush peaks 8-10 and 17-20."""
    return (
        0.30
        + 0.78 * math.exp(-(((hour - 9.0) / 1.8) ** 2))
        + 0.88 * math.exp(-(((hour - 18.5) / 2.0) ** 2))
        + 0.28 * math.exp(-(((hour - 13.0) / 3.0) ** 2))
    )


# ---------------------------------------------------------------------------
# Simulated incidents (deterministic per 15-minute window so the
# intersections payload and /api/incidents always agree)
# ---------------------------------------------------------------------------

_INCIDENT_KINDS = [
    ("accident", "high", "Two vehicles collided; one lane blocked, traffic police on site."),
    ("waterlogging", "moderate", "Waterlogged stretch slowing traffic; rickshaws diverting."),
    ("roadwork", "moderate", "Road repair crew occupying one lane."),
    ("vehicle_breakdown", "moderate", "Broken-down bus partially blocking the approach."),
    ("rally", "high", "Procession passing through; expect intermittent closures."),
]


def _current_incidents(now: datetime | None = None) -> list[dict[str, Any]]:
    now = now or _dhaka_now()
    window = int(now.timestamp()) // 900  # 15-minute buckets
    rng = random.Random(window)
    ids = sorted(INTERSECTIONS)
    chosen = rng.sample(ids, k=rng.randint(3, 5))
    incidents = []
    for index, intersection_id in enumerate(chosen):
        kind, severity, description = _INCIDENT_KINDS[rng.randrange(len(_INCIDENT_KINDS))]
        incidents.append(
            {
                "id": f"inc-{window}-{index}",
                "intersection_id": intersection_id,
                "intersection_name": INTERSECTIONS[intersection_id]["name"],
                "type": kind,
                "severity": severity,
                "description": description,
                "started_min_ago": rng.randint(4, 55),
                "eta_clear_min": rng.randint(10, 75),
            }
        )
    return incidents


# ---------------------------------------------------------------------------
# Telemetry simulation: smooth random walk toward a time-of-day target
# ---------------------------------------------------------------------------

_STATE: dict[str, float] = {}
_LAST_TICK = 0.0


def _target_congestion(meta: dict[str, Any], hour: float, incident_bump: float) -> float:
    target = meta["base_load"] * 100.0 * _time_factor(hour) + incident_bump
    return min(97.0, max(4.0, target))


def _tick(force: bool = False) -> None:
    global _LAST_TICK
    now_mono = time.monotonic()
    if not force and now_mono - _LAST_TICK < 1.5:
        return
    _LAST_TICK = now_mono
    now = _dhaka_now()
    hour = now.hour + now.minute / 60.0
    incident_ids = {inc["intersection_id"] for inc in _current_incidents(now)}
    for intersection_id, meta in INTERSECTIONS.items():
        bump = 12.0 if intersection_id in incident_ids else 0.0
        target = _target_congestion(meta, hour, bump)
        current = _STATE.get(intersection_id)
        if current is None:
            current = target + _rng.uniform(-6, 6)
        # Mean-reverting walk: pull 18% toward target plus small noise.
        current += (target - current) * 0.18 + _rng.uniform(-1.6, 1.6)
        _STATE[intersection_id] = min(97.0, max(3.0, current))


def _snapshot() -> dict[str, Any]:
    _tick()
    now = _dhaka_now()
    incidents = {inc["intersection_id"]: inc for inc in _current_incidents(now)}
    rows: list[dict[str, Any]] = []
    for intersection_id, meta in INTERSECTIONS.items():
        congestion = round(_STATE[intersection_id], 1)
        vehicle_count = int(meta["capacity_vehicles"] * (0.25 + 0.75 * congestion / 100.0))
        queue = int(vehicle_count * (congestion / 100.0) * 0.38)
        incident = incidents.get(intersection_id)
        rows.append(
            {
                "id": intersection_id,
                "name": meta["name"],
                "area": meta["area"],
                "zone": meta["zone"],
                "lat": meta["lat"],
                "lng": meta["lng"],
                "x": meta["x"],
                "y": meta["y"],
                "vehicle_count": vehicle_count,
                "avg_speed_kmh": _speed_for(congestion),
                "congestion_pct": congestion,
                "level": _level(congestion),
                "queue_vehicles": queue,
                "signal_cycle_sec": int(min(120, 60 + congestion * 0.6)),
                "incident": (
                    {
                        "type": incident["type"],
                        "severity": incident["severity"],
                        "description": incident["description"],
                    }
                    if incident
                    else None
                ),
            }
        )
    worst = max(rows, key=lambda row: row["congestion_pct"])
    zone_summaries = []
    for zone in ZONES:
        members = [row for row in rows if row["zone"] == zone]
        zone_worst = max(members, key=lambda row: row["congestion_pct"])
        zone_summaries.append(
            {
                "zone": zone,
                "avg_congestion_pct": round(
                    sum(row["congestion_pct"] for row in members) / len(members), 1
                ),
                "avg_speed_kmh": round(
                    sum(row["avg_speed_kmh"] for row in members) / len(members), 1
                ),
                "worst": {
                    "id": zone_worst["id"],
                    "name": zone_worst["name"],
                    "congestion_pct": zone_worst["congestion_pct"],
                },
                "intersections": len(members),
            }
        )
    congested = sum(1 for row in rows if row["level"] in ("heavy", "severe"))
    return {
        "generated_at": now.isoformat(),
        "synthetic": True,
        "intersections": rows,
        "summary": {
            "avg_congestion_pct": round(
                sum(row["congestion_pct"] for row in rows) / len(rows), 1
            ),
            "avg_speed_kmh": round(sum(row["avg_speed_kmh"] for row in rows) / len(rows), 1),
            "total_vehicles": sum(row["vehicle_count"] for row in rows),
            "worst": {
                "id": worst["id"],
                "name": worst["name"],
                "congestion_pct": worst["congestion_pct"],
            },
            "active_incidents": len(incidents),
            "pct_roads_congested": round(congested / len(rows) * 100, 1),
            "zones": zone_summaries,
        },
    }


def _row(snapshot: dict[str, Any], intersection_id: str) -> dict[str, Any]:
    for row in snapshot["intersections"]:
        if row["id"] == intersection_id:
            return row
    raise HTTPException(status_code=404, detail=f"Unknown intersection: {intersection_id}")


# ---------------------------------------------------------------------------
# ML model: gradient boosting regressor (congestion %) + classifier
# (heavy/severe vs not) for confidence and holdout accuracy/ROC-AUC.
# Trained at startup on ~6,000 synthetic samples; artifact cached atomically.
# ---------------------------------------------------------------------------


def _features(hour: float, rain_mm: float, event: str, base_load: float) -> list[float]:
    return [
        math.sin(2 * math.pi * hour / 24),
        math.cos(2 * math.pi * hour / 24),
        _time_factor(hour),
        rain_mm,
        base_load,
        *[1.0 if event == name else 0.0 for name in EVENTS],
    ]


def _train_model() -> tuple[dict[str, Any], dict[str, Any]]:
    rng = np.random.default_rng(42)
    count = 6000
    metas = list(INTERSECTIONS.values())
    base_loads = np.array([meta["base_load"] for meta in metas])
    hours = rng.integers(0, 24, count).astype(float)
    rain = np.where(rng.random(count) < 0.55, 0.0, rng.gamma(2.0, 9.0, count)).clip(0, 100)
    event_idx = rng.choice(len(EVENTS), count, p=[0.62, 0.08, 0.15, 0.15])
    loads = base_loads[rng.integers(0, len(metas), count)]
    time_factors = np.array([_time_factor(hour) for hour in hours])
    event_effects = np.array([EVENT_EFFECTS[EVENTS[i]] for i in event_idx])
    congestion = (
        loads * 100.0 * time_factors
        + rain * 0.32
        + event_effects
        + rng.normal(0, 6.5, count)
    ).clip(2, 98)
    heavy = (congestion >= 55).astype(int)
    features = np.array(
        [
            _features(hours[i], rain[i], EVENTS[event_idx[i]], loads[i])
            for i in range(count)
        ]
    )
    x_train, x_test, y_train, y_test, h_train, h_test = train_test_split(
        features, congestion, heavy, test_size=0.2, random_state=42, stratify=heavy
    )
    regressor = GradientBoostingRegressor(random_state=42)
    regressor.fit(x_train, y_train)
    classifier = GradientBoostingClassifier(random_state=42)
    classifier.fit(x_train, h_train)
    probabilities = classifier.predict_proba(x_test)[:, 1]
    metrics = {
        "accuracy": round(float(accuracy_score(h_test, classifier.predict(x_test))), 3),
        "roc_auc": round(float(roc_auc_score(h_test, probabilities)), 3),
        "test_samples": int(len(y_test)),
    }
    return {"regressor": regressor, "classifier": classifier, "version": APP_VERSION}, metrics


def _load_model() -> None:
    global MODEL, MODEL_METRICS
    if MODEL_PATH.exists():
        try:
            saved = joblib.load(MODEL_PATH)
            if saved["model"].get("version") == APP_VERSION:
                MODEL, MODEL_METRICS = saved["model"], saved["metrics"]
                logger.info("Loaded persisted model from %s", MODEL_PATH)
                return
            logger.info("Persisted model version mismatch; retraining")
        except Exception:  # corrupt/incompatible artifact: retrain instead of crashing
            logger.exception("Persisted model at %s could not be loaded; retraining", MODEL_PATH)
    MODEL, MODEL_METRICS = _train_model()
    try:
        MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = MODEL_PATH.with_suffix(MODEL_PATH.suffix + ".tmp")
        joblib.dump({"model": MODEL, "metrics": MODEL_METRICS}, tmp_path)
        tmp_path.replace(MODEL_PATH)  # atomic: a crash mid-save cannot corrupt it
    except OSError:
        logger.exception("Could not persist model artifact; continuing in memory")
    logger.info("Trained synthetic traffic model; metrics=%s", MODEL_METRICS)


def _predict_congestion(
    intersection_id: str, hour: int, rain_mm: float, event: str
) -> tuple[float, float]:
    meta = INTERSECTIONS[intersection_id]
    features = np.array([_features(hour, rain_mm, event, meta["base_load"])])
    if MODEL is None:  # pragma: no cover - lifespan always loads it
        _load_model()
    assert MODEL is not None
    predicted = float(MODEL["regressor"].predict(features)[0])
    heavy_probability = float(MODEL["classifier"].predict_proba(features)[0, 1])
    confidence = heavy_probability if predicted >= 55 else 1.0 - heavy_probability
    return min(98.0, max(2.0, predicted)), round(min(0.98, max(0.5, confidence)), 3)


# ---------------------------------------------------------------------------
# App, middleware, guards
# ---------------------------------------------------------------------------


class ConnectionManager:
    def __init__(self) -> None:
        self.connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket) -> bool:
        if len(self.connections) >= _env_int("TRAFFIC_MAX_WEBSOCKETS", 50):
            await websocket.close(code=1013)  # try again later
            return False
        await websocket.accept()
        self.connections.append(websocket)
        return True

    def disconnect(self, websocket: WebSocket) -> None:
        if websocket in self.connections:
            self.connections.remove(websocket)


manager = ConnectionManager()


@asynccontextmanager
async def lifespan(application: FastAPI):
    if ENVIRONMENT == "production" and not os.getenv("TRAFFIC_API_KEY"):
        logger.warning("TRAFFIC_API_KEY is not set; POST endpoints are unauthenticated")
    _load_model()
    _tick(force=True)
    yield


app = FastAPI(
    title="Dhaka Smart Traffic AI API",
    version=APP_VERSION,
    description=(
        "Synthetic traffic telemetry, congestion forecasting, signal "
        "optimisation and route planning for 32 Dhaka areas."
    ),
    lifespan=lifespan,
    docs_url=None if ENVIRONMENT == "production" else "/docs",
    redoc_url=None if ENVIRONMENT == "production" else "/redoc",
)
_CORS_ORIGINS = _cors_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    # Credentialed CORS must never be combined with a wildcard origin.
    allow_credentials="*" not in _CORS_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-API-Key", "X-Request-ID"],
)


@app.middleware("http")
async def security_headers_and_logging(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
    started = time.monotonic()
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    logger.info(
        json.dumps(
            {
                "event": "request",
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "duration_ms": round((time.monotonic() - started) * 1000, 1),
            }
        )
    )
    return response


def require_api_key(request: Request) -> None:
    """Require X-API-Key on POST endpoints when TRAFFIC_API_KEY is set."""
    expected = os.getenv("TRAFFIC_API_KEY")
    if expected and not secrets.compare_digest(request.headers.get("x-api-key", ""), expected):
        raise HTTPException(status_code=401, detail="Missing or invalid X-API-Key header")


def rate_limit(request: Request) -> None:
    """Small in-process per-IP sliding-window limiter for POST endpoints.

    Suitable for a single instance; use a gateway/Redis limiter when scaling
    to multiple replicas.
    """
    limit = _env_int("TRAFFIC_RATE_LIMIT_PER_MINUTE", 60)
    client = request.client.host if request.client else "unknown"
    key = f"{client}:{request.url.path}"
    now = time.monotonic()
    window = _RATE_LIMIT_STATE[key]
    while window and now - window[0] >= 60:
        window.popleft()
    if len(window) >= limit:
        raise HTTPException(status_code=429, detail="Rate limit exceeded; retry in a minute")
    window.append(now)


_POST_GUARDS = [Depends(require_api_key), Depends(rate_limit)]

# ---------------------------------------------------------------------------
# Request schemas (strict: unknown fields rejected)
# ---------------------------------------------------------------------------

EventName = Literal["none", "hartal", "match", "closure"]
_ID_PATTERN = r"^[a-z0-9_-]+$"


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PredictInput(_StrictModel):
    intersection_id: str = Field(min_length=1, max_length=40, pattern=_ID_PATTERN)
    hour: int = Field(ge=0, le=23)
    rain_mm: float = Field(default=0, ge=0, le=100)
    event: EventName = "none"


class SignalInput(_StrictModel):
    intersection_id: str = Field(min_length=1, max_length=40, pattern=_ID_PATTERN)


class RouteInput(_StrictModel):
    from_area: str = Field(min_length=1, max_length=40, pattern=_ID_PATTERN)
    to_area: str = Field(min_length=1, max_length=40, pattern=_ID_PATTERN)


class WhatIfInput(_StrictModel):
    rain_mm: float = Field(default=0, ge=0, le=100)
    event: EventName = "none"
    rush_multiplier: float = Field(default=1.0, ge=0.5, le=2.0)


class CopilotInput(_StrictModel):
    message: str = Field(min_length=1, max_length=500)

    @field_validator("message", mode="before")
    @classmethod
    def _strip_message(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


# ---------------------------------------------------------------------------
# Health + telemetry
# ---------------------------------------------------------------------------


def _health() -> dict[str, Any]:
    return {
        "status": "ok",
        "version": APP_VERSION,
        "environment": ENVIRONMENT,
        "uptime_seconds": round(time.monotonic() - STARTED_AT, 1),
        "model_loaded": MODEL is not None,
        "model_metrics": MODEL_METRICS,
    }


@app.get("/healthz", include_in_schema=False)
def healthz() -> dict[str, Any]:
    return _health()


@app.get("/api/health")
def api_health() -> dict[str, Any]:
    return {
        **_health(),
        "intersections": len(INTERSECTIONS),
        "intersections_count": len(INTERSECTIONS),
        "zones": ZONES,
        "synthetic": True,
    }


@app.get("/api/intersections")
def intersections() -> dict[str, Any]:
    return _snapshot()


@app.websocket("/ws/traffic")
async def traffic_socket(websocket: WebSocket) -> None:
    if not await manager.connect(websocket):
        return
    try:
        while True:
            await websocket.send_json(_snapshot())
            try:
                # Wake early on client messages/disconnect; otherwise push
                # a fresh snapshot every 2 seconds.
                await asyncio.wait_for(websocket.receive_text(), timeout=2.0)
            except TimeoutError:
                continue
    except WebSocketDisconnect:
        pass
    except Exception:  # send to a vanished client
        logger.debug("WebSocket client dropped", exc_info=True)
    finally:
        manager.disconnect(websocket)


@app.get("/api/incidents")
def incidents() -> dict[str, Any]:
    return {"incidents": _current_incidents(), "synthetic": True}


# ---------------------------------------------------------------------------
# Prediction
# ---------------------------------------------------------------------------


@app.post("/api/predict", dependencies=_POST_GUARDS)
def predict(request: PredictInput) -> dict[str, Any]:
    meta = INTERSECTIONS.get(request.intersection_id)
    if meta is None:
        raise HTTPException(
            status_code=404, detail=f"Unknown intersection: {request.intersection_id}"
        )
    predicted, confidence = _predict_congestion(
        request.intersection_id, request.hour, request.rain_mm, request.event
    )
    factors: list[str] = []
    if 8 <= request.hour <= 10:
        factors.append("Morning rush hour (8-10am) peak demand")
    elif 17 <= request.hour <= 20:
        factors.append("Evening rush hour (5-8pm) peak demand")
    elif request.hour <= 5:
        factors.append("Late-night low demand")
    else:
        factors.append("Off-peak demand")
    if request.rain_mm >= 20:
        factors.append(f"Heavy rain ({request.rain_mm:.0f} mm) slows traffic and risks waterlogging")
    elif request.rain_mm > 0:
        factors.append(f"Rain ({request.rain_mm:.0f} mm) reduces speeds")
    if request.event == "hartal":
        factors.append("Hartal: fewer vehicles overall, but localised disruption possible")
    elif request.event == "match":
        factors.append("Match-day crowds add surge traffic")
    elif request.event == "closure":
        factors.append("Road closure diverts traffic through this area")
    if meta["base_load"] >= 0.85:
        factors.append(f"{meta['name']} is a chronically high-demand corridor")
    return {
        "intersection_id": request.intersection_id,
        "intersection_name": meta["name"],
        "predicted_congestion_pct": round(predicted, 1),
        "level": _level(predicted),
        "confidence": confidence,
        "eta_delay_min": round(max(0.0, predicted - 30.0) * 0.35, 1),
        "factors": factors,
        "synthetic": True,
    }


# ---------------------------------------------------------------------------
# Signal optimisation: green time proportional to approach queues
# ---------------------------------------------------------------------------


def _approach_queues(row: dict[str, Any]) -> list[tuple[str, int]]:
    digest = hashlib.sha256(row["id"].encode()).digest()
    shares = [0.34, 0.28, 0.22, 0.16]
    rotation = digest[0] % 4
    shares = shares[rotation:] + shares[:rotation]
    total_queue = max(40, row["queue_vehicles"])
    return [
        (name, max(3, int(total_queue * share)))
        for name, share in zip(["North", "South", "East", "West"], shares, strict=True)
    ]


def _allocate_green(queues: list[int], available: int, minimum: int = 12, maximum: int = 55) -> list[int]:
    """Proportional allocation with min/max bounds summing to ``available``."""
    greens = [minimum] * len(queues)
    remaining = available - minimum * len(queues)
    active = list(range(len(queues)))
    while remaining > 0 and active:
        total_queue = sum(queues[i] for i in active) or 1
        progressed = False
        for i in list(active):
            share = remaining * queues[i] / total_queue
            grant = min(maximum - greens[i], share)
            if grant > 0:
                greens[i] += grant  # type: ignore[operator]
                progressed = True
            if greens[i] >= maximum:
                active.remove(i)
        new_remaining = available - sum(greens)
        if not progressed or new_remaining == remaining:
            break
        remaining = new_remaining
    # Integer rounding: floor, then hand leftover seconds to largest queues.
    result = [int(green) for green in greens]
    leftover = available - sum(result)
    order = sorted(range(len(queues)), key=lambda i: queues[i], reverse=True)
    index = 0
    while leftover > 0:
        i = order[index % len(order)]
        if result[i] < maximum:
            result[i] += 1
            leftover -= 1
        index += 1
        if index > 1000:  # pragma: no cover - bounds always allow a fit here
            break
    return result


@app.post("/api/signal/optimize", dependencies=_POST_GUARDS)
def optimize_signal(request: SignalInput) -> dict[str, Any]:
    snapshot = _snapshot()
    row = _row(snapshot, request.intersection_id)
    cycle = int(row["signal_cycle_sec"])
    lost_time = 8  # 2s amber/all-red per approach x 4
    available = cycle - lost_time
    queues = _approach_queues(row)
    greens = _allocate_green([queue for _, queue in queues], available)
    approaches = [
        {
            "name": name,
            "queue_vehicles": queue,
            "green_sec": green,
            "share_pct": round(green / available * 100, 1),
        }
        for (name, queue), green in zip(queues, greens, strict=True)
    ]
    queue_values = [queue for _, queue in queues]
    mean_queue = sum(queue_values) / len(queue_values)
    imbalance = (max(queue_values) - min(queue_values)) / mean_queue if mean_queue else 0.0
    reduction = round(min(32.0, 6.0 + imbalance * 14.0 + row["congestion_pct"] * 0.08), 1)
    busiest = max(approaches, key=lambda approach: approach["queue_vehicles"])
    return {
        "intersection_id": row["id"],
        "intersection_name": row["name"],
        "cycle_sec": cycle,
        "approaches": approaches,
        "expected_delay_reduction_pct": reduction,
        "note": (
            f"Green time allocated in proportion to approach queues "
            f"({lost_time}s lost time per cycle); busiest approach is "
            f"{busiest['name']} with {busiest['queue_vehicles']} queued vehicles. "
            "Simulated estimate - validate against field counts before retiming."
        ),
        "synthetic": True,
    }


# ---------------------------------------------------------------------------
# Route planning: Dijkstra over the 32-node graph, congestion-weighted ETA,
# alternatives via edge-penalty re-runs (k-shortest-ish).
# ---------------------------------------------------------------------------

_ADJACENCY: dict[str, list[tuple[str, float]]] = defaultdict(list)
for _from, _to, _distance in EDGES:
    _ADJACENCY[_from].append((_to, _distance))
    _ADJACENCY[_to].append((_from, _distance))


def _edge_eta_min(distance_km: float, congestion_a: float, congestion_b: float) -> float:
    avg_congestion = (congestion_a + congestion_b) / 2.0
    speed = max(6.0, _speed_for(avg_congestion))
    return distance_km / speed * 60.0 + 0.7  # + signal delay per hop


def _dijkstra(
    start: str,
    goal: str,
    congestion: dict[str, float],
    penalties: dict[tuple[str, str], float],
) -> tuple[list[str], float, float] | None:
    """Return (path, eta_min, distance_km) minimising congestion-weighted ETA."""
    best: dict[str, tuple[float, float, list[str]]] = {start: (0.0, 0.0, [start])}
    heap: list[tuple[float, str]] = [(0.0, start)]
    while heap:
        eta, node = heapq.heappop(heap)
        if eta > best[node][0]:
            continue
        if node == goal:
            break
        _, distance, path = best[node]
        for neighbour, edge_distance in _ADJACENCY[node]:
            if neighbour in path:  # simple paths only
                continue
            penalty = penalties.get(tuple(sorted((node, neighbour))), 1.0)  # type: ignore[arg-type]
            new_eta = eta + _edge_eta_min(
                edge_distance, congestion[node], congestion[neighbour]
            ) * penalty
            if neighbour not in best or new_eta < best[neighbour][0]:
                best[neighbour] = (new_eta, distance + edge_distance, [*path, neighbour])
                heapq.heappush(heap, (new_eta, neighbour))
    if goal not in best:
        return None
    eta, distance, path = best[goal]
    # Report the true (unpenalised) ETA for the chosen path.
    true_eta = sum(
        _edge_eta_min(
            next(d for n, d in _ADJACENCY[a] if n == b), congestion[a], congestion[b]
        )
        for a, b in zip(path, path[1:], strict=False)
    )
    return path, true_eta, distance


def _plan_routes(from_area: str, to_area: str) -> list[dict[str, Any]]:
    snapshot = _snapshot()
    congestion = {row["id"]: row["congestion_pct"] for row in snapshot["intersections"]}
    penalties: dict[tuple[str, str], float] = {}
    seen: set[tuple[str, ...]] = set()
    routes: list[dict[str, Any]] = []
    for attempt in range(4):
        found = _dijkstra(from_area, to_area, congestion, penalties)
        if found is None:
            break
        path, eta, distance = found
        if tuple(path) not in seen:
            seen.add(tuple(path))
            avg_congestion = sum(congestion[node] for node in path) / len(path)
            via_names = [INTERSECTIONS[node]["name"] for node in path]
            middle = via_names[1:-1]
            routes.append(
                {
                    "name": (
                        f"Fastest via {middle[len(middle) // 2]}"
                        if attempt == 0 and middle
                        else f"Alternative via {middle[len(middle) // 2]}"
                        if middle
                        else "Direct route"
                    ),
                    "via": via_names,
                    "distance_km": round(distance, 1),
                    "eta_min": round(eta, 1),
                    "congestion_pct": round(avg_congestion, 1),
                    "level": _level(avg_congestion),
                    "recommended": False,
                }
            )
            if len(routes) >= 3:
                break
        # Penalise this path's edges so the next run finds an alternative.
        for a, b in zip(path, path[1:], strict=False):
            key = tuple(sorted((a, b)))
            penalties[key] = penalties.get(key, 1.0) * 1.8  # type: ignore[index]
    routes.sort(key=lambda route: route["eta_min"])
    if routes:
        routes[0]["recommended"] = True
        if routes[0]["name"].startswith("Alternative"):
            routes[0]["name"] = routes[0]["name"].replace("Alternative", "Fastest", 1)
    return routes


@app.post("/api/route", dependencies=_POST_GUARDS)
def plan_route(request: RouteInput) -> dict[str, Any]:
    if request.from_area not in INTERSECTIONS or request.to_area not in INTERSECTIONS:
        raise HTTPException(status_code=422, detail="Unknown from_area or to_area")
    if request.from_area == request.to_area:
        raise HTTPException(status_code=422, detail="from_area and to_area must differ")
    routes = _plan_routes(request.from_area, request.to_area)
    if not routes:  # pragma: no cover - graph is fully connected
        raise HTTPException(status_code=422, detail="No route found")
    return {
        "from_area": request.from_area,
        "to_area": request.to_area,
        "routes": routes,
        "synthetic": True,
    }


# ---------------------------------------------------------------------------
# What-if + carbon
# ---------------------------------------------------------------------------


@app.post("/api/what-if", dependencies=_POST_GUARDS)
def what_if(request: WhatIfInput) -> dict[str, Any]:
    snapshot = _snapshot()
    adjusted = []
    for row in snapshot["intersections"]:
        congestion = min(
            98.0,
            max(
                2.0,
                row["congestion_pct"] * request.rush_multiplier
                + request.rain_mm * 0.32
                + EVENT_EFFECTS[request.event],
            ),
        )
        adjusted.append(
            {
                "id": row["id"],
                "name": row["name"],
                "congestion_pct": round(congestion, 1),
                "avg_speed_kmh": _speed_for(congestion),
            }
        )
    avg_congestion = round(sum(row["congestion_pct"] for row in adjusted) / len(adjusted), 1)
    avg_speed = round(sum(row["avg_speed_kmh"] for row in adjusted) / len(adjusted), 1)
    worst = sorted(adjusted, key=lambda row: row["congestion_pct"], reverse=True)[:3]
    if avg_congestion >= 75:
        verdict = "gridlock risk"
        recommendation = (
            "Deploy traffic police at the worst intersections, extend green time "
            "on main corridors, and advise commuters to delay non-essential trips."
        )
    elif avg_congestion >= 55:
        verdict = "heavy congestion"
        recommendation = (
            "Optimise signals at the worst intersections and push diversion "
            "advice via the copilot and variable message signs."
        )
    elif avg_congestion >= 35:
        verdict = "moderate congestion"
        recommendation = "Normal peak management; monitor the worst intersections."
    else:
        verdict = "free-flowing"
        recommendation = "No intervention needed; use the window for road maintenance."
    return {
        "avg_congestion_pct": avg_congestion,
        "avg_speed_kmh": avg_speed,
        "worst": [
            {"id": row["id"], "name": row["name"], "congestion_pct": row["congestion_pct"]}
            for row in worst
        ],
        "verdict": verdict,
        "recommendation": recommendation,
        "synthetic": True,
    }


@app.get("/api/carbon")
def carbon() -> dict[str, Any]:
    snapshot = _snapshot()
    idling = sum(row["queue_vehicles"] for row in snapshot["intersections"])
    co2_per_hour = idling * IDLING_CO2_KG_PER_VEHICLE_HOUR
    avg_congestion = snapshot["summary"]["avg_congestion_pct"]
    return {
        "idling_vehicles": idling,
        "co2_kg_per_hour": round(co2_per_hour, 1),
        "trees_equivalent_per_day": int(co2_per_hour * 24 / TREE_CO2_KG_PER_DAY),
        "savings_if_optimized_pct": round(min(35.0, avg_congestion * 0.35), 1),
        "note": (
            "Estimate from simulated queues: idling vehicles x "
            f"{IDLING_CO2_KG_PER_VEHICLE_HOUR} kg CO2/vehicle/hour "
            "(~0.8 L petrol/hour at idle x 2.31 kg CO2/L); trees equivalent "
            "assumes ~21 kg CO2 absorbed per tree per year."
        ),
        "synthetic": True,
    }


# ---------------------------------------------------------------------------
# Copilot: deterministic rule-based engine over live simulated data.
# Detects Banglish vs English and replies in the same style. No external LLM.
# ---------------------------------------------------------------------------

_BANGLISH_MARKERS = {
    "keno", "kothay", "ki", "ache", "jam", "rashta", "rasta", "ekhon",
    "kemon", "kon", "shobcheye", "sobcheye", "beshi", "kom", "brishti",
    "hobe", "hocche", "jabo", "jete", "theke", "diye", "bolo", "bolen",
    "ajke", "obostha", "gese", "lagbe", "koto", "area", "te", "e",
}
# Strong markers alone are enough; weak ones ("te", "e", "area") need company.
_BANGLISH_STRONG = _BANGLISH_MARKERS - {"te", "e", "area"}


def _detect_language(text: str) -> str:
    if re.search(r"[ঀ-৿]", text):  # Bengali script -> reply in Banglish
        return "banglish"
    words = set(re.findall(r"[a-z]+", text.lower()))
    if words & _BANGLISH_STRONG:
        return "banglish"
    return "banglish" if len(words & _BANGLISH_MARKERS) >= 2 else "english"


def _mentioned_areas(text: str) -> list[str]:
    """Intersection ids mentioned in free text, in order of appearance."""
    lower = f" {text.lower()} "
    hits: list[tuple[int, int, str]] = []  # (position, -alias length, id)
    for alias, intersection_id in ALIASES.items():
        position = lower.find(alias)
        if position >= 0:
            hits.append((position, -len(alias), intersection_id))
    hits.sort()
    ordered: list[str] = []
    for _, _, intersection_id in hits:
        if intersection_id not in ordered:
            ordered.append(intersection_id)
    return ordered


def _copilot_reply(message: str) -> dict[str, Any]:
    language = _detect_language(message)
    banglish = language == "banglish"
    lower = message.lower()
    snapshot = _snapshot()
    rows = {row["id"]: row for row in snapshot["intersections"]}
    summary = snapshot["summary"]
    mentioned = _mentioned_areas(message)
    suggestions = (
        [
            "Kon area te shobcheye beshi jam?",
            "Mirpur e jam kemon?",
            "Uttara theke Motijheel jabo kivabe?",
            "Brishti hole ki hobe?",
        ]
        if banglish
        else [
            "Which area has the worst traffic?",
            "How is traffic in Mirpur?",
            "Best route from Uttara to Motijheel?",
            "What happens if it rains heavily?",
        ]
    )

    def result(reply: str, intent: str) -> dict[str, Any]:
        return {
            "reply": reply,
            "language": language,
            "intent": intent,
            "suggestions": suggestions,
        }

    # Route advice: two areas mentioned, or explicit route words + two areas.
    route_words = ("route", "rashta", "rasta", "jabo", "jete", "theke", "from", "how to go", "kivabe")
    if len(mentioned) >= 2 and any(word in lower for word in route_words):
        routes = _plan_routes(mentioned[0], mentioned[1])
        best = routes[0]
        from_name = INTERSECTIONS[mentioned[0]]["name"]
        to_name = INTERSECTIONS[mentioned[1]]["name"]
        via = " → ".join(best["via"])
        if banglish:
            return result(
                f"{from_name} theke {to_name} jete best route holo {via}. "
                f"Distance {best['distance_km']} km, ekhonkar jam onujayi pray "
                f"{best['eta_min']:.0f} minute lagbe (congestion {best['congestion_pct']:.0f}%).",
                "route",
            )
        return result(
            f"Best route from {from_name} to {to_name}: {via}. "
            f"That's {best['distance_km']} km and about {best['eta_min']:.0f} minutes "
            f"at current congestion ({best['congestion_pct']:.0f}%).",
            "route",
        )

    if any(word in lower for word in ("signal", "green", "bati")):
        target = rows[mentioned[0]] if mentioned else rows[summary["worst"]["id"]]
        plan = optimize_signal(SignalInput(intersection_id=target["id"]))
        greens = ", ".join(
            f"{approach['name']} {approach['green_sec']}s" for approach in plan["approaches"]
        )
        if banglish:
            return result(
                f"{target['name']} signal cycle {plan['cycle_sec']} second. Queue onujayi "
                f"green time sajale hobe: {greens}. Ete delay pray "
                f"{plan['expected_delay_reduction_pct']:.0f}% komte pare.",
                "signal",
            )
        return result(
            f"{target['name']} runs a {plan['cycle_sec']}s cycle. Queue-proportional "
            f"green times would be: {greens}, cutting delay by about "
            f"{plan['expected_delay_reduction_pct']:.0f}%.",
            "signal",
        )

    if any(word in lower for word in ("carbon", "co2", "emission", "poribesh", "dhowa")):
        data = carbon()
        if banglish:
            return result(
                f"Ekhon pray {data['idling_vehicles']} gari jam e idling korche, "
                f"ghontay pray {data['co2_kg_per_hour']:.0f} kg CO2 ber hocche. "
                f"Signal optimize korle pray {data['savings_if_optimized_pct']:.0f}% bachano jabe.",
                "carbon",
            )
        return result(
            f"About {data['idling_vehicles']} vehicles are idling in queues right now, "
            f"emitting roughly {data['co2_kg_per_hour']:.0f} kg CO2 per hour. "
            f"Signal optimisation could save about {data['savings_if_optimized_pct']:.0f}%.",
            "carbon",
        )

    if any(
        word in lower
        for word in ("rain", "brishti", "hartal", "what if", "what-if", "hole ki", "jodi")
    ):
        rain = 40.0 if any(word in lower for word in ("heavy", "beshi", "onek")) else 20.0
        event: EventName = "hartal" if "hartal" in lower else "none"
        scenario = what_if(WhatIfInput(rain_mm=rain, event=event, rush_multiplier=1.0))
        worst_names = ", ".join(item["name"] for item in scenario["worst"])
        if banglish:
            cause = "Hartal hole" if event == "hartal" else f"{rain:.0f} mm brishti hole"
            return result(
                f"{cause} shohorer avg congestion hobe pray "
                f"{scenario['avg_congestion_pct']:.0f}% (verdict: {scenario['verdict']}). "
                f"Shobcheye kharap hobe: {worst_names}.",
                "what_if",
            )
        cause = "A hartal" if event == "hartal" else f"{rain:.0f} mm of rain"
        return result(
            f"{cause} would push average congestion to about "
            f"{scenario['avg_congestion_pct']:.0f}% ({scenario['verdict']}). "
            f"Worst hit: {worst_names}.",
            "what_if",
        )

    if any(
        word in lower
        for word in ("worst", "shobcheye", "sobcheye", "kon area", "kothay", "highest", "beshi jam")
    ):
        worst = summary["worst"]
        row = rows[worst["id"]]
        if banglish:
            return result(
                f"Ekhon shobcheye beshi jam {worst['name']} te — congestion "
                f"{worst['congestion_pct']:.0f}% ({row['level']}), avg speed matro "
                f"{row['avg_speed_kmh']:.0f} km/h, queue te {row['queue_vehicles']} gari. "
                f"Shohorer avg congestion {summary['avg_congestion_pct']:.0f}%.",
                "worst_congestion",
            )
        return result(
            f"The worst congestion right now is at {worst['name']} — "
            f"{worst['congestion_pct']:.0f}% ({row['level']}), average speed only "
            f"{row['avg_speed_kmh']:.0f} km/h with {row['queue_vehicles']} vehicles queued. "
            f"City-wide average congestion is {summary['avg_congestion_pct']:.0f}%.",
            "worst_congestion",
        )

    if mentioned:
        row = rows[mentioned[0]]
        incident_text = ""
        if row["incident"]:
            incident_text = (
                f" Ekta incident ache: {row['incident']['description']}"
                if banglish
                else f" There is an incident: {row['incident']['description']}"
            )
        if banglish:
            return result(
                f"{row['name']} e ekhon congestion {row['congestion_pct']:.0f}% "
                f"({row['level']}), avg speed {row['avg_speed_kmh']:.0f} km/h, "
                f"queue te {row['queue_vehicles']} gari.{incident_text}",
                "intersection_status",
            )
        return result(
            f"{row['name']} is at {row['congestion_pct']:.0f}% congestion "
            f"({row['level']}), average speed {row['avg_speed_kmh']:.0f} km/h, "
            f"{row['queue_vehicles']} vehicles queued.{incident_text}",
            "intersection_status",
        )

    # Default: city summary.
    zone_lines = ", ".join(
        f"{zone['zone']} {zone['avg_congestion_pct']:.0f}%" for zone in summary["zones"]
    )
    if banglish:
        return result(
            f"Ekhon Dhaka r avg congestion {summary['avg_congestion_pct']:.0f}%, "
            f"avg speed {summary['avg_speed_kmh']:.0f} km/h. Zone onujayi: {zone_lines}. "
            f"Shobcheye beshi jam {summary['worst']['name']} te "
            f"({summary['worst']['congestion_pct']:.0f}%), ar {summary['active_incidents']} ta "
            "incident active ache.",
            "summary",
        )
    return result(
        f"Dhaka's average congestion is {summary['avg_congestion_pct']:.0f}% with an "
        f"average speed of {summary['avg_speed_kmh']:.0f} km/h. By zone: {zone_lines}. "
        f"Worst is {summary['worst']['name']} ({summary['worst']['congestion_pct']:.0f}%) "
        f"and {summary['active_incidents']} incidents are active.",
        "summary",
    )


@app.post("/api/copilot", dependencies=_POST_GUARDS)
def copilot(request: CopilotInput) -> dict[str, Any]:
    return _copilot_reply(request.message)
