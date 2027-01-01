# Deployment guide — Dhaka Smart Traffic AI

The project ships a [Render](https://render.com) Blueprint (`render.yaml`) that
creates both services on the **free tier**:

| Service | Type | Expected URL |
|---|---|---|
| `dhaka-traffic-api` | Python web service (FastAPI) | https://dhaka-traffic-api.onrender.com |
| `dhaka-traffic-web` | Static site (React build) | https://dhaka-traffic-web.onrender.com |

## Deploy on Render (free)

1. Push this repository to GitHub.
2. In the Render dashboard: **New → Blueprint**, connect GitHub, and select
   this repository. Render reads `render.yaml` automatically.
3. When prompted for environment variables, fill in:
   - `VITE_API_URL` (web service) = `https://dhaka-traffic-api.onrender.com`
   - `CORS_ORIGINS` (API service) = `https://dhaka-traffic-web.onrender.com`
   - `TRAFFIC_API_KEY` = leave **blank** for the public demo (the dashboard
     does not send an API key; setting one would block its POST actions).
4. Click **Apply**. Both services build and deploy.
5. Verify:
   - `https://dhaka-traffic-api.onrender.com/healthz` returns
     `{"status":"ok", ...}` with model metrics.
   - The dashboard loads and the badge switches from DEMO to LIVE.

> If Render assigns different URLs (name already taken), update
> `VITE_API_URL` and `CORS_ORIGINS` to the actual URLs. `VITE_API_URL` is a
> build-time variable, so the web service must be redeployed after changing it.

## Free-tier caveats

- The API instance spins down after inactivity; the first request then takes
  ~50 seconds. The dashboard shows a local demo feed in the meantime.
- No persistent disk: the ML model retrains at startup (a few seconds).

## Environment variables

### API (`backend/`)

| Variable | Default | Purpose |
|---|---|---|
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated allowed origins |
| `TRAFFIC_ENV` | `development` | `production` disables `/docs` |
| `TRAFFIC_API_KEY` | _(unset)_ | If set, POST endpoints require `X-API-Key` |
| `LOG_LEVEL` | `INFO` | Log verbosity |
| `PORT` | `8000` | Set automatically by Render |

### Frontend (`frontend/`, build-time)

| Variable | Default | Purpose |
|---|---|---|
| `VITE_API_URL` | `http://localhost:8000` | Public API origin; WebSocket URL is derived from it |

## Alternative: Docker anywhere

```bash
docker compose up --build
# dashboard http://localhost:8080 · API http://localhost:8000/healthz
```

The same two images run on any container host (Railway, Fly.io, a VPS).
For a split deployment, host the static frontend on Vercel/Netlify with
`VITE_API_URL` pointing at the API host, and set `CORS_ORIGINS` accordingly.
