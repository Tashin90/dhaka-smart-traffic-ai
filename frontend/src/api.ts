// API client for the contract in the task brief. Every call falls back to
// the local demo engine (same response shapes) when the backend is
// unreachable, so the dashboard works fully offline in DEMO mode.
import {
  demoCarbon,
  demoCopilot,
  demoIncidents,
  demoPredict,
  demoRoute,
  demoSignal,
  demoWhatIf,
} from './demo'
import type {
  CarbonResult,
  CopilotResult,
  Incident,
  PredictResult,
  RouteResult,
  SignalResult,
  TrafficEvent,
  TrafficPayload,
  WhatIfResult,
} from './types'

export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || 'http://localhost:8000'

export function wsUrl(): string {
  return `${API_BASE.replace(/^http/, 'ws')}/ws/traffic`
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = 4000): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })

/** Throws if unreachable — caller decides LIVE vs DEMO. */
export function fetchIntersections(): Promise<TrafficPayload> {
  return request<TrafficPayload>('/api/intersections')
}

export async function predict(snapshot: TrafficPayload, intersectionId: string, hour: number, rainMm: number, event: TrafficEvent): Promise<PredictResult> {
  try {
    return await request<PredictResult>('/api/predict', post({ intersection_id: intersectionId, hour, rain_mm: rainMm, event }))
  } catch {
    return demoPredict(snapshot, intersectionId, hour, rainMm, event)
  }
}

export async function optimizeSignal(snapshot: TrafficPayload, intersectionId: string): Promise<SignalResult> {
  try {
    return await request<SignalResult>('/api/signal/optimize', post({ intersection_id: intersectionId }))
  } catch {
    return demoSignal(snapshot, intersectionId)
  }
}

export async function planRoute(snapshot: TrafficPayload, fromArea: string, toArea: string): Promise<RouteResult> {
  // UI selection is by area name; the backend route API expects intersection
  // ids, so translate name -> id for the request and back for the result.
  const byName = (name: string) =>
    snapshot.intersections.find((i) => i.name === name || i.area === name || i.id === name)
  const from = byName(fromArea)
  const to = byName(toArea)
  try {
    if (!from || !to) throw new Error('Unknown area')
    const result = await request<RouteResult>('/api/route', post({ from_area: from.id, to_area: to.id }))
    return { ...result, from_area: from.name, to_area: to.name }
  } catch {
    return demoRoute(snapshot, fromArea, toArea)
  }
}

export async function fetchIncidents(): Promise<Incident[]> {
  try {
    const data = await request<{ incidents: Incident[] }>('/api/incidents')
    return data.incidents
  } catch {
    return demoIncidents()
  }
}

export async function whatIf(snapshot: TrafficPayload, rainMm: number, event: TrafficEvent, rushMultiplier: number): Promise<WhatIfResult> {
  try {
    return await request<WhatIfResult>('/api/what-if', post({ rain_mm: rainMm, event, rush_multiplier: rushMultiplier }))
  } catch {
    return demoWhatIf(snapshot, rainMm, event, rushMultiplier)
  }
}

export async function copilot(snapshot: TrafficPayload, message: string): Promise<CopilotResult> {
  try {
    return await request<CopilotResult>('/api/copilot', post({ message }), 6000)
  } catch {
    return demoCopilot(snapshot, message)
  }
}

export async function fetchCarbon(snapshot: TrafficPayload): Promise<CarbonResult> {
  try {
    return await request<CarbonResult>('/api/carbon')
  } catch {
    return demoCarbon(snapshot)
  }
}
