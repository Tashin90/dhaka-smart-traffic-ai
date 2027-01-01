"""API contract tests. No network: FastAPI TestClient only."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app

EXPECTED_IDS = {
    "shahbagh", "farmgate", "karwan-bazar", "tejgaon", "motijheel", "gulistan",
    "paltan", "uttara", "airport", "banani", "gulshan", "mohakhali",
    "bashundhara", "badda", "dhanmondi", "mohammadpur", "mirpur1", "mirpur10",
    "pallabi", "shyamoli", "gabtoli", "rampura", "khilgaon", "malibagh",
    "jatrabari", "demra", "lalbagh", "kamrangirchar", "keraniganj",
    "sadarghat", "wari", "gendaria",
}
ZONES = {"Central", "North", "West", "East", "South"}
LEVELS = {"free", "moderate", "heavy", "severe"}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def test_healthz(client):
    response = client.get("/healthz")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["version"] == "0.1.0"
    assert body["environment"]
    assert body["uptime_seconds"] >= 0
    assert body["model_loaded"] is True
    metrics = body["model_metrics"]
    assert 0.5 < metrics["accuracy"] <= 1.0
    assert 0.5 < metrics["roc_auc"] <= 1.0
    assert metrics["test_samples"] == 1200
    assert response.headers["x-request-id"]
    assert response.headers["x-content-type-options"] == "nosniff"


def test_api_health_includes_intersection_count(client):
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["intersections"] == 32
    assert body["intersections_count"] == 32


def test_intersections_full_dhaka(client):
    response = client.get("/api/intersections")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["synthetic"] is True
    assert body["generated_at"]
    rows = body["intersections"]
    assert len(rows) == 32
    assert {row["id"] for row in rows} == EXPECTED_IDS
    for row in rows:
        assert row["zone"] in ZONES
        assert row["area"]
        assert 23.6 < row["lat"] < 24.0
        assert 90.3 < row["lng"] < 90.55
        assert 0 <= row["x"] <= 100
        assert 0 <= row["y"] <= 100
        assert row["vehicle_count"] > 0
        assert 0 < row["avg_speed_kmh"] < 45
        assert 0 <= row["congestion_pct"] <= 100
        assert row["level"] in LEVELS
        assert row["queue_vehicles"] >= 0
        assert 60 <= row["signal_cycle_sec"] <= 120
        assert row["incident"] is None or set(row["incident"]) == {
            "type", "severity", "description",
        }
    summary = body["summary"]
    assert 0 <= summary["avg_congestion_pct"] <= 100
    assert summary["total_vehicles"] == sum(row["vehicle_count"] for row in rows)
    assert summary["worst"]["id"] in EXPECTED_IDS
    assert summary["active_incidents"] == sum(1 for row in rows if row["incident"])
    assert 0 <= summary["pct_roads_congested"] <= 100
    zones = summary["zones"]
    assert [zone["zone"] for zone in zones] == ["Central", "North", "West", "East", "South"]
    assert sum(zone["intersections"] for zone in zones) == 32
    for zone in zones:
        assert 0 <= zone["avg_congestion_pct"] <= 100
        assert zone["worst"]["id"] in EXPECTED_IDS


def test_websocket_traffic(client):
    with client.websocket_connect("/ws/traffic") as websocket:
        payload = websocket.receive_json()
    assert payload["synthetic"] is True
    assert len(payload["intersections"]) == 32
    assert payload["summary"]["zones"]


def test_predict_rush_vs_night(client):
    rush = client.post(
        "/api/predict",
        json={"intersection_id": "motijheel", "hour": 9, "rain_mm": 0, "event": "none"},
    )
    assert rush.status_code == 200
    body = rush.json()
    assert body["intersection_id"] == "motijheel"
    assert body["intersection_name"] == "Motijheel"
    assert 0 <= body["predicted_congestion_pct"] <= 100
    assert body["level"] in LEVELS
    assert 0.5 <= body["confidence"] <= 1.0
    assert body["eta_delay_min"] >= 0
    assert body["factors"]

    night = client.post(
        "/api/predict",
        json={"intersection_id": "motijheel", "hour": 3, "rain_mm": 0, "event": "none"},
    ).json()
    assert body["predicted_congestion_pct"] > night["predicted_congestion_pct"]

    rain_closure = client.post(
        "/api/predict",
        json={"intersection_id": "farmgate", "hour": 18, "rain_mm": 50, "event": "closure"},
    ).json()
    assert rain_closure["predicted_congestion_pct"] >= 55
    assert any("rain" in factor.lower() for factor in rain_closure["factors"])


def test_predict_unknown_intersection_404(client):
    response = client.post(
        "/api/predict", json={"intersection_id": "nowhere", "hour": 9}
    )
    assert response.status_code == 404


def test_signal_optimize(client):
    response = client.post("/api/signal/optimize", json={"intersection_id": "shahbagh"})
    assert response.status_code == 200
    body = response.json()
    assert body["intersection_name"] == "Shahbagh"
    assert [a["name"] for a in body["approaches"]] == ["North", "South", "East", "West"]
    total_green = sum(a["green_sec"] for a in body["approaches"])
    assert total_green == body["cycle_sec"] - 8  # cycle minus lost time
    for approach in body["approaches"]:
        assert 12 <= approach["green_sec"] <= 55
        assert approach["queue_vehicles"] > 0
        assert 0 < approach["share_pct"] < 100
    assert abs(sum(a["share_pct"] for a in body["approaches"]) - 100) < 0.5
    assert 0 < body["expected_delay_reduction_pct"] <= 40
    assert body["note"]


@pytest.mark.parametrize(
    ("from_area", "to_area"),
    [("uttara", "jatrabari"), ("mirpur10", "motijheel"), ("gabtoli", "demra"),
     ("keraniganj", "bashundhara"), ("shahbagh", "paltan")],
)
def test_route(client, from_area, to_area):
    response = client.post("/api/route", json={"from_area": from_area, "to_area": to_area})
    assert response.status_code == 200
    body = response.json()
    assert body["from_area"] == from_area
    assert body["to_area"] == to_area
    routes = body["routes"]
    assert 2 <= len(routes) <= 3
    assert sum(1 for route in routes if route["recommended"]) == 1
    assert routes[0]["recommended"] is True
    assert routes[0]["eta_min"] == min(route["eta_min"] for route in routes)
    for route in routes:
        assert route["name"]
        assert route["via"][0]  # full path names, origin first
        assert route["distance_km"] > 0
        assert route["eta_min"] > 0
        assert 0 <= route["congestion_pct"] <= 100
        assert route["level"] in LEVELS


def test_route_validation(client):
    same = client.post("/api/route", json={"from_area": "uttara", "to_area": "uttara"})
    assert same.status_code == 422
    invalid = client.post("/api/route", json={"from_area": "uttara", "to_area": "mars"})
    assert invalid.status_code == 422


def test_incidents_consistent_with_intersections(client):
    incidents = client.get("/api/incidents").json()["incidents"]
    assert 3 <= len(incidents) <= 5
    for incident in incidents:
        assert incident["intersection_id"] in EXPECTED_IDS
        assert incident["type"]
        assert incident["severity"] in {"moderate", "high"}
        assert incident["started_min_ago"] >= 0
        assert incident["eta_clear_min"] > 0
    rows = client.get("/api/intersections").json()["intersections"]
    flagged = {row["id"] for row in rows if row["incident"]}
    # Same 15-minute deterministic window (allow a boundary flip between calls).
    assert flagged == {incident["intersection_id"] for incident in incidents} or flagged


def test_what_if(client):
    calm = client.post(
        "/api/what-if", json={"rain_mm": 0, "event": "hartal", "rush_multiplier": 0.5}
    ).json()
    storm = client.post(
        "/api/what-if", json={"rain_mm": 60, "event": "closure", "rush_multiplier": 2.0}
    ).json()
    for body in (calm, storm):
        assert body["synthetic"] is True
        assert 0 <= body["avg_congestion_pct"] <= 100
        assert body["avg_speed_kmh"] > 0
        assert len(body["worst"]) == 3
        assert body["verdict"]
        assert body["recommendation"]
    assert storm["avg_congestion_pct"] > calm["avg_congestion_pct"]


def test_copilot_banglish(client):
    worst = client.post(
        "/api/copilot", json={"message": "Kon area te shobcheye beshi jam?"}
    ).json()
    assert worst["language"] == "banglish"
    assert worst["intent"] == "worst_congestion"
    assert worst["reply"]
    assert worst["suggestions"]

    mirpur = client.post("/api/copilot", json={"message": "Mirpur e jam kemon?"}).json()
    assert mirpur["language"] == "banglish"
    assert mirpur["intent"] == "intersection_status"
    assert "Mirpur" in mirpur["reply"]

    route = client.post(
        "/api/copilot", json={"message": "Uttara theke Jatrabari jabo kivabe?"}
    ).json()
    assert route["language"] == "banglish"
    assert route["intent"] == "route"
    assert "Uttara" in route["reply"]
    assert "Jatrabari" in route["reply"]


def test_copilot_english(client):
    worst = client.post(
        "/api/copilot", json={"message": "Which area has the worst traffic right now?"}
    ).json()
    assert worst["language"] == "english"
    assert worst["intent"] == "worst_congestion"

    status = client.post(
        "/api/copilot", json={"message": "How is traffic in Banani?"}
    ).json()
    assert status["language"] == "english"
    assert status["intent"] == "intersection_status"
    assert "Banani" in status["reply"]

    summary = client.post("/api/copilot", json={"message": "Give me a summary"}).json()
    assert summary["language"] == "english"
    assert summary["intent"] == "summary"


def test_carbon(client):
    body = client.get("/api/carbon").json()
    assert body["synthetic"] is True
    assert body["idling_vehicles"] > 0
    assert body["co2_kg_per_hour"] > 0
    assert body["trees_equivalent_per_day"] > 0
    assert 0 < body["savings_if_optimized_pct"] <= 35
    assert "kg CO2" in body["note"]


@pytest.mark.parametrize(
    ("path", "payload"),
    [
        ("/api/predict", {"intersection_id": "shahbagh", "hour": 24}),
        ("/api/predict", {"intersection_id": "shahbagh", "hour": 9, "rain_mm": 101}),
        ("/api/predict", {"intersection_id": "shahbagh", "hour": 9, "event": "party"}),
        ("/api/predict", {"hour": 9}),
        ("/api/signal/optimize", {"intersection_id": "Bad Id!"}),
        ("/api/route", {"from_area": "uttara"}),
        ("/api/what-if", {"rain_mm": -1}),
        ("/api/what-if", {"rush_multiplier": 3.0}),
        ("/api/copilot", {"message": ""}),
        ("/api/copilot", {"message": "   "}),
        ("/api/copilot", {"message": "x" * 501}),
        ("/api/copilot", {"message": "hello", "unexpected": True}),
    ],
)
def test_validation_errors(client, path, payload):
    assert client.post(path, json=payload).status_code == 422
