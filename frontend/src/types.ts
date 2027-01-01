export type Level = 'free' | 'moderate' | 'heavy' | 'severe'
export type Zone = 'Central' | 'North' | 'West' | 'East' | 'South'
export type TrafficEvent = 'none' | 'hartal' | 'match' | 'closure'

export interface IncidentInfo {
  type: string
  severity: string
  description: string
}

export interface Intersection {
  id: string
  name: string
  area: string
  zone: Zone
  lat: number
  lng: number
  x: number
  y: number
  vehicle_count: number
  avg_speed_kmh: number
  congestion_pct: number
  level: Level
  queue_vehicles: number
  signal_cycle_sec: number
  incident: IncidentInfo | null
}

export interface WorstRef {
  id: string
  name: string
  congestion_pct: number
}

export interface ZoneSummary {
  zone: Zone
  avg_congestion_pct: number
  avg_speed_kmh: number
  worst: WorstRef
  intersections: number
}

export interface TrafficSummary {
  avg_congestion_pct: number
  avg_speed_kmh: number
  total_vehicles: number
  worst: WorstRef
  active_incidents: number
  pct_roads_congested: number
  zones: ZoneSummary[]
}

export interface TrafficPayload {
  generated_at: string
  synthetic: boolean
  intersections: Intersection[]
  summary: TrafficSummary
}

export interface PredictResult {
  intersection_id: string
  intersection_name: string
  predicted_congestion_pct: number
  level: Level
  confidence: number
  eta_delay_min: number
  factors: string[]
}

export interface SignalApproach {
  name: string
  queue_vehicles: number
  green_sec: number
  share_pct: number
}

export interface SignalResult {
  intersection_id: string
  intersection_name: string
  cycle_sec: number
  approaches: SignalApproach[]
  expected_delay_reduction_pct: number
  note: string
}

export interface RouteOption {
  name: string
  via: string[]
  distance_km: number
  eta_min: number
  congestion_pct: number
  level: Level
  recommended: boolean
}

export interface RouteResult {
  from_area: string
  to_area: string
  routes: RouteOption[]
}

export interface Incident {
  id: string
  intersection_id: string
  intersection_name: string
  type: string
  severity: string
  description: string
  started_min_ago: number
  eta_clear_min: number
}

export interface WhatIfResult {
  avg_congestion_pct: number
  avg_speed_kmh: number
  worst: WorstRef[]
  verdict: string
  recommendation: string
}

export interface CopilotResult {
  reply: string
  language: string
  intent: string
  suggestions: string[]
}

export interface CarbonResult {
  idling_vehicles: number
  co2_kg_per_hour: number
  trees_equivalent_per_day: number
  savings_if_optimized_pct: number
  note: string
}

export const ZONES: Zone[] = ['Central', 'North', 'West', 'East', 'South']

export const LEVEL_COLORS: Record<Level, string> = {
  free: '#22c55e',
  moderate: '#f59e0b',
  heavy: '#f97316',
  severe: '#ef4444',
}

export function levelFor(pct: number): Level {
  if (pct < 35) return 'free'
  if (pct < 55) return 'moderate'
  if (pct < 75) return 'heavy'
  return 'severe'
}
