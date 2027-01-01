# 🚦 Dhaka Smart Traffic AI

**Full-Dhaka intelligent traffic decision-support dashboard** — live congestion for **32 areas across 5 zones** of Dhaka, ML congestion prediction, signal-timing optimization, congestion-aware route planning, a what-if simulator, and a Bangla/English AI Copilot.

> ⚠️ Telemetry is **simulated (synthetic)** and labelled as such in the API and UI. This is a decision-support demo/portfolio system built to industry patterns, not an official traffic authority feed.

## 🌐 Live demo

| Service | URL |
|---|---|
| Dashboard | https://dhaka-traffic-web.onrender.com |
| API | https://dhaka-traffic-api.onrender.com |
| Health check | https://dhaka-traffic-api.onrender.com/healthz |

Free-tier note: the API sleeps when idle, so the first request can take ~50 seconds. The dashboard shows a local demo feed until the API wakes up.

![Animated demo: live map, KPIs, AI Copilot, route planner and what-if](docs/demo.svg)

## 🖼️ UI Preview

The dashboard at a glance — live KPIs, per-zone summary cards, the 32-area Dhaka traffic map, congestion chart and live history (UI preview recreating the actual dashboard):

![Dashboard overview UI preview: KPIs, zone cards, live map and congestion chart](docs/ui/dashboard-overview.svg)

| Live map panel | AI Copilot panel |
|---|---|
| ![Live map UI preview](docs/ui/live-map-ui.svg) | ![AI Copilot UI preview](docs/ui/ai-copilot-ui.svg) |
| 32 areas coloured by congestion, click any area for details | Ask in Banglish or English, answers from live city state |

| Route planner + Google direction map | Signal optimizer panel |
|---|---|
| ![Route planner with Google Maps direction map UI preview](docs/ui/route-planner-google-map-ui.svg) | ![Signal optimizer UI preview](docs/ui/signal-optimizer-ui.svg) |
| Shahbagh → Uttara on the embedded Google Map, recommended + alternative routes, Open in Google Maps | Green-time plan per approach + congestion predictor |

| Congestion predictor panel | What-if simulator panel |
|---|---|
| ![Congestion predictor UI preview](docs/ui/predictor-ui.svg) | ![What-if simulator UI preview](docs/ui/what-if-ui.svg) |
| Farmgate 97% severe — confidence, ETA delay, factors and next-hours outlook | Rain / rush / event sliders with instant city-wide impact by zone |

| Incident feed + carbon & idling | Mobile responsive UI |
|---|---|
| ![Incident feed and carbon idling UI preview](docs/ui/incidents-carbon-ui.svg) | ![Mobile responsive dashboard UI preview](docs/ui/mobile-ui.svg) |
| Live incidents plus CO₂ / fuel wasted in queues and optimisation saving | Full dashboard on phone — KPIs, Google direction map and route planner |

## ✨ Features

### 🗺️ Full-Dhaka live map — 32 areas, 5 zones
Every major part of the city is covered, grouped by zone with filter tabs, area search, and a sortable congestion table:

- **Central** — Shahbagh, Farmgate, Karwan Bazar, Tejgaon, Motijheel, Gulistan, Paltan
- **North** — Uttara, Airport, Banani, Gulshan, Mohakhali, Bashundhara R/A, Badda
- **West** — Dhanmondi, Mohammadpur, Mirpur-1, Mirpur-10, Pallabi, Shyamoli, Gabtoli
- **East** — Rampura, Khilgaon, Malibagh, Jatrabari, Demra
- **South / Old Dhaka** — Lalbagh, Kamrangirchar, Keraniganj Gateway, Sadarghat, Wari, Gendaria

Nodes are coloured by congestion level (free → severe), update every 2 seconds over WebSocket, and clicking an area shows vehicles, speed, queue, signal cycle and any incident. City KPIs show average congestion/speed, % roads congested, total vehicles and the worst area, with per-zone summary cards.

The map panel also has a **Traffic Map (Google)** toggle: a real Google Map of Dhaka (traffic layer requested via `layer=t`; Google's keyless embed may or may not render it), next to the schematic simulated Live Map (the default/fallback view).

![Live map UI preview: 32 areas, congestion colours, selected-area detail](docs/ui/live-map-ui.svg)

*Live map panel — nodes coloured free → severe, with the selected area detail card.*

### 🤖 AI Copilot (Banglish + English)
Ask in Romanized Bangla or English — *"Mirpur e jam kemon?"*, *"Kon area te shobcheye beshi jam?"*, *"Which route is fastest?"* — and get an answer computed from the live city state, in the same language style. Rule-based explanation engine (no external LLM key needed), structured so an LLM provider can be plugged in later.

![AI Copilot UI preview: Banglish chat with suggested questions](docs/ui/ai-copilot-ui.svg)

*AI Copilot panel — Banglish/English chat with one-tap suggested questions.*

### 🚥 Signal timing optimizer
For any intersection, green time is re-allocated across the four approaches in proportion to queue length (with min/max bounds), returning a full cycle plan and the expected delay reduction.

![Signal optimizer UI preview: green-time bars and congestion predictor](docs/ui/signal-optimizer-ui.svg)

*Signal optimizer + congestion predictor panel.*

### 🧭 Congestion-aware route planner + Google Maps directions
Pick any two of the 32 areas. Routes are computed on the intersection graph with congestion-weighted travel time (Dijkstra), returning the recommended route plus alternatives with ETA, distance and congestion.

Below the area pickers, an embedded **Google Maps direction map** shows the driving route for the selected origin → destination (using each area's approximate lat/lng), with the recommended route's via areas as waypoints once routes are found. It updates as you change areas, and an **Open in Google Maps** button opens the same directions in the full Google Maps app/site for turn-by-turn navigation.

> 🗺️ **No Google Maps API key or billing account is required.** The maps use Google's keyless embed (`output=embed`) by default. If you later create a Maps Embed API key, set the optional build-time variable `VITE_GOOGLE_MAPS_API_KEY` and the directions embed switches to the official Maps Embed API — no code change needed.

![Route planner UI preview: Google Maps direction map with recommended and alternative routes](docs/ui/route-planner-google-map-ui.svg)

*Route planner panel — embedded Google direction map (Shahbagh → Uttara), recommended route highlighted with ETA, distance and via areas, plus Open in Google Maps.*

### 🔮 ML congestion prediction
A scikit-learn model trained at startup on ~6,000 synthetic samples predicts congestion for an area/hour given rain and events (hartal, match day, road closure), with confidence, expected delay and the main contributing factors. Holdout metrics are exposed on `/healthz`.

### 🎛️ What-if simulator
Rain, event type and rush-hour multiplier sliders instantly recompute city-wide congestion, the worst areas, and a plain-language verdict ("leave 35 min early").

### 🚨 Incidents + 🌱 carbon/idling
Simulated incident feed (accident, waterlogging, road work…) consistent with the map, plus an idling-emissions estimate: vehicles stuck in queues, kg CO₂/hour, tree equivalent, and savings if signals were optimized.

## 🏗️ How it works

![Architecture](docs/architecture.svg)

1. **Simulated telemetry** generates per-intersection vehicle count, speed and queue, shaped by time of day (Asia/Dhaka rush peaks) with smooth random variation.
2. **FastAPI backend** serves REST + a WebSocket live feed, with security headers, request IDs, rate limiting, optional API key and structured logging.
3. **ML model** predicts congestion from hour, rain, event and area base load.
4. **Decision engines** optimize signal timing, plan routes, simulate scenarios and answer Copilot questions from the same live state.
5. **React dashboard** renders the map, charts and panels; if the API is asleep it falls back to a local demo feed so the UI never looks broken.

## 🔌 API

| Method | Path | Description |
|---|---|---|
| GET | `/healthz` | Health, version, model metrics |
| GET | `/api/health` | Health + intersection count |
| GET | `/api/intersections` | All 32 areas, summary KPIs, zone summaries |
| WS | `/ws/traffic` | Live payload every 2 s |
| POST | `/api/predict` | Congestion prediction for area/hour/rain/event |
| POST | `/api/signal/optimize` | Green-time plan for an intersection |
| POST | `/api/route` | Routes between two areas with ETA |
| GET | `/api/incidents` | Active incidents |
| POST | `/api/what-if` | Rain/event/rush scenario simulation |
| POST | `/api/copilot` | Banglish/English Q&A over live data |
| GET | `/api/carbon` | Idling emissions estimate |

Interactive docs at `/docs` (disabled in production mode).

## 🧰 Tech stack

| Layer | Tech |
|---|---|
| Backend | Python 3.12, FastAPI, Uvicorn, scikit-learn, NumPy |
| Frontend | React 18, TypeScript, Vite, Recharts, Lucide icons |
| Realtime | WebSocket (2 s cadence) |
| Deployment | Docker / Docker Compose, Render Blueprint (free tier) |
| Quality | pytest, Ruff, TypeScript strict typecheck |

## ▶️ Run locally

Backend:
```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Frontend (new terminal):
```bash
cd frontend
npm install
npm run dev   # http://localhost:5173
```

Or everything with Docker:
```bash
docker compose up --build   # dashboard http://localhost:8080, API http://localhost:8000
```

Tests:
```bash
cd backend && pip install -r requirements-dev.txt && pytest -q && ruff check app tests
cd frontend && npm run typecheck && npm run build
```

## 🚀 Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) — one-click Render Blueprint (free tier), plus environment-variable reference.

## ⚙️ Configuration

| Variable | Where | Purpose |
|---|---|---|
| `CORS_ORIGINS` | API | Comma-separated allowed frontend origins |
| `TRAFFIC_ENV` | API | `production` disables API docs |
| `TRAFFIC_API_KEY` | API | Optional; if set, POSTs need `X-API-Key` |
| `VITE_API_URL` | Frontend (build-time) | Public API origin |
| `VITE_GOOGLE_MAPS_API_KEY` | Frontend (build-time) | Optional; blank = keyless Google Maps embed (default, no billing). Set to use the official Maps Embed API for directions |

## ⚠️ Limitations

- All traffic data is synthetic; area coordinates are approximate. Do not use for real navigation.
- Google Maps embeds (directions + traffic layer) are real Google data, but they use the keyless embed by default — no API key/billing. The embedded route is Google's own driving route between the approximate area coordinates, so it can differ from the simulated ETA/congestion shown in the route cards.
- The Copilot is a deterministic rule-based engine, not an LLM.
- Signal/route/carbon outputs are estimates from the simulated state, clearly labelled in API responses.
- Free-tier hosting cold-starts after inactivity.
