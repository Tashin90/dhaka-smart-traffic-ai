// Local simulated data in the exact API shapes, so every panel keeps
// working when the backend is unreachable (DEMO mode). Full Dhaka:
// 32 areas across Central / North / West / East / South zones.
import {
  levelFor,
  ZONES,
  type CarbonResult,
  type CopilotResult,
  type Incident,
  type Intersection,
  type PredictResult,
  type RouteResult,
  type SignalResult,
  type TrafficEvent,
  type TrafficPayload,
  type WhatIfResult,
  type Zone,
} from './types'

interface Seed {
  id: string
  name: string
  zone: Zone
  lat: number
  lng: number
  x: number
  y: number
  base: number // typical congestion %
  capacity: number // typical vehicle count at base congestion
}

// Schematic x/y (0-100) roughly follows real geography: north = small y.
const SEEDS: Seed[] = [
  // Central
  { id: 'shahbagh', name: 'Shahbagh', zone: 'Central', lat: 23.738, lng: 90.395, x: 49, y: 60, base: 68, capacity: 820 },
  { id: 'farmgate', name: 'Farmgate', zone: 'Central', lat: 23.756, lng: 90.387, x: 42, y: 46, base: 72, capacity: 910 },
  { id: 'karwan-bazar', name: 'Karwan Bazar', zone: 'Central', lat: 23.751, lng: 90.392, x: 45, y: 53, base: 66, capacity: 780 },
  { id: 'tejgaon', name: 'Tejgaon', zone: 'Central', lat: 23.764, lng: 90.395, x: 45, y: 40, base: 58, capacity: 640 },
  { id: 'motijheel', name: 'Motijheel', zone: 'Central', lat: 23.733, lng: 90.417, x: 64, y: 70, base: 70, capacity: 860 },
  { id: 'gulistan', name: 'Gulistan', zone: 'Central', lat: 23.725, lng: 90.409, x: 58, y: 67, base: 74, capacity: 940 },
  { id: 'paltan', name: 'Paltan', zone: 'Central', lat: 23.731, lng: 90.407, x: 55, y: 63, base: 62, capacity: 700 },
  // North
  { id: 'uttara', name: 'Uttara', zone: 'North', lat: 23.875, lng: 90.379, x: 40, y: 6, base: 52, capacity: 720 },
  { id: 'airport', name: 'Airport', zone: 'North', lat: 23.843, lng: 90.403, x: 46, y: 15, base: 48, capacity: 680 },
  { id: 'banani', name: 'Banani', zone: 'North', lat: 23.794, lng: 90.404, x: 54, y: 29, base: 60, capacity: 660 },
  { id: 'gulshan', name: 'Gulshan', zone: 'North', lat: 23.792, lng: 90.415, x: 65, y: 28, base: 56, capacity: 620 },
  { id: 'mohakhali', name: 'Mohakhali', zone: 'North', lat: 23.78, lng: 90.401, x: 52, y: 37, base: 69, capacity: 850 },
  { id: 'bashundhara', name: 'Bashundhara R/A', zone: 'North', lat: 23.819, lng: 90.452, x: 78, y: 19, base: 44, capacity: 540 },
  { id: 'badda', name: 'Badda', zone: 'North', lat: 23.78, lng: 90.426, x: 73, y: 37, base: 64, capacity: 760 },
  // West
  { id: 'dhanmondi', name: 'Dhanmondi', zone: 'West', lat: 23.746, lng: 90.376, x: 30, y: 60, base: 57, capacity: 610 },
  { id: 'mohammadpur', name: 'Mohammadpur', zone: 'West', lat: 23.757, lng: 90.359, x: 23, y: 52, base: 61, capacity: 690 },
  { id: 'mirpur1', name: 'Mirpur-1', zone: 'West', lat: 23.796, lng: 90.354, x: 19, y: 32, base: 63, capacity: 740 },
  { id: 'mirpur10', name: 'Mirpur-10', zone: 'West', lat: 23.807, lng: 90.368, x: 27, y: 24, base: 67, capacity: 800 },
  { id: 'pallabi', name: 'Pallabi', zone: 'West', lat: 23.827, lng: 90.364, x: 24, y: 15, base: 46, capacity: 520 },
  { id: 'shyamoli', name: 'Shyamoli', zone: 'West', lat: 23.775, lng: 90.365, x: 26, y: 42, base: 59, capacity: 630 },
  { id: 'gabtoli', name: 'Gabtoli', zone: 'West', lat: 23.784, lng: 90.342, x: 11, y: 37, base: 55, capacity: 700 },
  // East
  { id: 'rampura', name: 'Rampura', zone: 'East', lat: 23.761, lng: 90.421, x: 81, y: 47, base: 62, capacity: 710 },
  { id: 'khilgaon', name: 'Khilgaon', zone: 'East', lat: 23.75, lng: 90.426, x: 79, y: 61, base: 54, capacity: 580 },
  { id: 'malibagh', name: 'Malibagh', zone: 'East', lat: 23.748, lng: 90.413, x: 70, y: 56, base: 65, capacity: 730 },
  { id: 'jatrabari', name: 'Jatrabari', zone: 'East', lat: 23.71, lng: 90.434, x: 77, y: 82, base: 71, capacity: 880 },
  { id: 'demra', name: 'Demra', zone: 'East', lat: 23.722, lng: 90.485, x: 90, y: 72, base: 42, capacity: 480 },
  // South
  { id: 'lalbagh', name: 'Lalbagh', zone: 'South', lat: 23.719, lng: 90.388, x: 38, y: 73, base: 58, capacity: 560 },
  { id: 'kamrangirchar', name: 'Kamrangirchar', zone: 'South', lat: 23.72, lng: 90.368, x: 27, y: 79, base: 50, capacity: 470 },
  { id: 'keraniganj', name: 'Keraniganj Gateway', zone: 'South', lat: 23.69, lng: 90.39, x: 36, y: 91, base: 45, capacity: 520 },
  { id: 'sadarghat', name: 'Sadarghat', zone: 'South', lat: 23.71, lng: 90.407, x: 50, y: 81, base: 66, capacity: 640 },
  { id: 'wari', name: 'Wari', zone: 'South', lat: 23.718, lng: 90.416, x: 59, y: 77, base: 53, capacity: 510 },
  { id: 'gendaria', name: 'Gendaria', zone: 'South', lat: 23.705, lng: 90.42, x: 63, y: 86, base: 49, capacity: 460 },
]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const round1 = (v: number) => Math.round(v * 10) / 10

function rushFactor(hour: number): number {
  if (hour >= 8 && hour < 11) return 1.22
  if (hour >= 17 && hour < 21) return 1.28
  if (hour >= 11 && hour < 17) return 1.05
  if (hour >= 21 && hour < 23) return 0.82
  return 0.55
}

const EVENT_ADD: Record<TrafficEvent, number> = { none: 0, hartal: 14, match: 11, closure: 18 }

interface DemoIncident extends Incident {
  ticksLeft: number
}

const INCIDENT_POOL: Array<{ type: string; severity: string; description: string }> = [
  { type: 'breakdown', severity: 'medium', description: 'Bus breakdown blocking one lane' },
  { type: 'accident', severity: 'high', description: 'Minor collision, traffic police on site' },
  { type: 'waterlogging', severity: 'medium', description: 'Waterlogging slowing vehicles' },
  { type: 'roadwork', severity: 'low', description: 'Road repair narrowing the carriageway' },
  { type: 'rickshaw surge', severity: 'low', description: 'Heavy rickshaw inflow from side roads' },
]

const state = new Map<string, number>()
let incidents: DemoIncident[] = []
let tick = 0

function seedIncidents() {
  const picks = ['farmgate', 'jatrabari', 'mirpur10']
  incidents = picks.map((id, i) => {
    const seed = SEEDS.find((s) => s.id === id)!
    const pool = INCIDENT_POOL[i % INCIDENT_POOL.length]
    return {
      id: `demo-inc-${id}`,
      intersection_id: id,
      intersection_name: seed.name,
      type: pool.type,
      severity: pool.severity,
      description: pool.description,
      started_min_ago: 8 + i * 11,
      eta_clear_min: 18 + i * 9,
      ticksLeft: 90 + i * 60,
    }
  })
}
seedIncidents()

export function demoSnapshot(): TrafficPayload {
  tick += 1
  const hour = new Date().getHours()
  const rush = rushFactor(hour)

  // Occasionally rotate incidents so the feed feels alive.
  incidents = incidents
    .map((i) => ({ ...i, ticksLeft: i.ticksLeft - 1, started_min_ago: i.started_min_ago + (tick % 30 === 0 ? 1 : 0), eta_clear_min: Math.max(2, i.eta_clear_min - (tick % 30 === 0 ? 1 : 0)) }))
    .filter((i) => i.ticksLeft > 0)
  if (incidents.length < 3 && Math.random() < 0.08) {
    const seed = SEEDS[Math.floor(Math.random() * SEEDS.length)]
    if (!incidents.some((i) => i.intersection_id === seed.id)) {
      const pool = INCIDENT_POOL[Math.floor(Math.random() * INCIDENT_POOL.length)]
      incidents.push({
        id: `demo-inc-${seed.id}-${tick}`,
        intersection_id: seed.id,
        intersection_name: seed.name,
        type: pool.type,
        severity: pool.severity,
        description: pool.description,
        started_min_ago: 1,
        eta_clear_min: 15 + Math.floor(Math.random() * 30),
        ticksLeft: 120,
      })
    }
  }
  const incidentById = new Map(incidents.map((i) => [i.intersection_id, i]))

  const intersections: Intersection[] = SEEDS.map((s) => {
    const target = clamp(s.base * rush + (incidentById.has(s.id) ? 9 : 0), 8, 97)
    const prev = state.get(s.id) ?? target
    const next = clamp(prev + (target - prev) * 0.12 + (Math.random() - 0.5) * 3.2, 5, 98)
    state.set(s.id, next)
    const congestion = round1(next)
    const speed = round1(clamp(42 - congestion * 0.38 + (Math.random() - 0.5) * 2, 4, 45))
    const vehicles = Math.round(s.capacity * (0.45 + congestion / 100))
    return {
      id: s.id,
      name: s.name,
      area: s.name,
      zone: s.zone,
      lat: s.lat,
      lng: s.lng,
      x: s.x,
      y: s.y,
      vehicle_count: vehicles,
      avg_speed_kmh: speed,
      congestion_pct: congestion,
      level: levelFor(congestion),
      queue_vehicles: Math.round(vehicles * (congestion / 100) * 0.22),
      signal_cycle_sec: Math.round(clamp(70 + congestion * 0.8, 70, 150)),
      incident: incidentById.has(s.id)
        ? { type: incidentById.get(s.id)!.type, severity: incidentById.get(s.id)!.severity, description: incidentById.get(s.id)!.description }
        : null,
    }
  })

  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
  const worstOf = (list: Intersection[]) => {
    const w = [...list].sort((a, b) => b.congestion_pct - a.congestion_pct)[0]
    return { id: w.id, name: w.name, congestion_pct: w.congestion_pct }
  }

  return {
    generated_at: new Date().toISOString(),
    synthetic: true,
    intersections,
    summary: {
      avg_congestion_pct: round1(avg(intersections.map((i) => i.congestion_pct))),
      avg_speed_kmh: round1(avg(intersections.map((i) => i.avg_speed_kmh))),
      total_vehicles: intersections.reduce((a, i) => a + i.vehicle_count, 0),
      worst: worstOf(intersections),
      active_incidents: incidents.length,
      pct_roads_congested: round1((intersections.filter((i) => i.congestion_pct >= 55).length / intersections.length) * 100),
      zones: ZONES.map((zone) => {
        const list = intersections.filter((i) => i.zone === zone)
        return {
          zone,
          avg_congestion_pct: round1(avg(list.map((i) => i.congestion_pct))),
          avg_speed_kmh: round1(avg(list.map((i) => i.avg_speed_kmh))),
          worst: worstOf(list),
          intersections: list.length,
        }
      }),
    },
  }
}

export function demoIncidents(): Incident[] {
  return incidents.map(({ ticksLeft: _ticksLeft, ...rest }) => rest)
}

function find(snapshot: TrafficPayload, id: string): Intersection {
  return snapshot.intersections.find((i) => i.id === id) ?? snapshot.intersections[0]
}

export function demoPredict(snapshot: TrafficPayload, id: string, hour: number, rainMm: number, event: TrafficEvent): PredictResult {
  const node = find(snapshot, id)
  const seed = SEEDS.find((s) => s.id === node.id)
  const base = (seed?.base ?? node.congestion_pct) * rushFactor(hour)
  const rainAdd = Math.min(22, rainMm * 1.1)
  const predicted = round1(clamp(base + rainAdd + EVENT_ADD[event], 5, 98))
  const factors: string[] = [`Base demand for ${node.name} (${node.zone} Dhaka)`]
  if (hour >= 8 && hour < 11) factors.push('Morning rush hour (8–11 AM)')
  else if (hour >= 17 && hour < 21) factors.push('Evening rush hour (5–9 PM)')
  else if (hour < 6) factors.push('Late-night low demand')
  if (rainMm > 0) factors.push(`Rain ${rainMm} mm slowing traffic (+${round1(rainAdd)}%)`)
  if (event !== 'none') factors.push(`Event impact: ${event} (+${EVENT_ADD[event]}%)`)
  if (node.incident) factors.push(`Active incident: ${node.incident.description}`)
  return {
    intersection_id: node.id,
    intersection_name: node.name,
    predicted_congestion_pct: predicted,
    level: levelFor(predicted),
    confidence: round1(clamp(0.92 - rainMm * 0.006 - (event !== 'none' ? 0.05 : 0), 0.62, 0.94) * 100) / 100,
    eta_delay_min: Math.round(predicted * 0.32),
    factors,
  }
}

export function demoSignal(snapshot: TrafficPayload, id: string): SignalResult {
  const node = find(snapshot, id)
  const cycle = Math.round(clamp(80 + node.congestion_pct * 0.7, 80, 150))
  const names = ['North approach', 'South approach', 'East approach', 'West approach']
  // Deterministic-ish split seeded by id so re-runs look stable.
  const seedNum = [...node.id].reduce((a, c) => a + c.charCodeAt(0), 0)
  const weights = names.map((_, i) => 0.7 + ((seedNum * (i + 3)) % 10) / 14)
  const totalQ = Math.max(20, node.queue_vehicles)
  const queues = weights.map((w) => Math.round((totalQ * w) / weights.reduce((a, b) => a + b, 0)))
  const usable = cycle - names.length * 4 // amber / all-red allowance
  const approaches = names.map((name, i) => {
    const share = queues[i] / Math.max(1, queues.reduce((a, b) => a + b, 0))
    return {
      name,
      queue_vehicles: queues[i],
      green_sec: Math.max(12, Math.round(usable * share)),
      share_pct: round1(share * 100),
    }
  })
  return {
    intersection_id: node.id,
    intersection_name: node.name,
    cycle_sec: cycle,
    approaches,
    expected_delay_reduction_pct: round1(clamp(8 + node.congestion_pct * 0.22, 8, 30)),
    note: `Green time reallocated by queue length at ${node.name}; longest queue gets the longest green. Re-evaluate every cycle.`,
  }
}

function haversineKm(a: Intersection, b: Intersection): number {
  const R = 6371
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

export function demoRoute(snapshot: TrafficPayload, fromArea: string, toArea: string): RouteResult {
  const from = snapshot.intersections.find((i) => i.name === fromArea || i.area === fromArea || i.id === fromArea) ?? snapshot.intersections[0]
  const to = snapshot.intersections.find((i) => i.name === toArea || i.area === toArea || i.id === toArea) ?? snapshot.intersections[1]
  const straight = Math.max(1.2, haversineKm(from, to))

  // Candidate via-points: areas near the straight line between from/to.
  const scored = snapshot.intersections
    .filter((i) => i.id !== from.id && i.id !== to.id)
    .map((i) => {
      const detour = haversineKm(from, i) + haversineKm(i, to) - straight
      return { node: i, detour }
    })
    .sort((a, b) => a.detour - b.detour)

  const variants: Array<{ name: string; viaNodes: Intersection[]; distFactor: number }> = [
    { name: 'Fastest corridor', viaNodes: scored.slice(0, 2).map((s) => s.node), distFactor: 1.32 },
    { name: 'Balanced route', viaNodes: scored.slice(2, 5).map((s) => s.node), distFactor: 1.45 },
    { name: 'Low-traffic detour', viaNodes: [...scored.slice(0, 8)].sort((a, b) => a.node.congestion_pct - b.node.congestion_pct).slice(0, 3).map((s) => s.node), distFactor: 1.62 },
  ]

  const routes = variants.map((v) => {
    const distance = round1(straight * v.distFactor)
    const nodes = [from, ...v.viaNodes, to]
    const congestion = round1(nodes.reduce((a, n) => a + n.congestion_pct, 0) / nodes.length)
    const speed = clamp(40 - congestion * 0.36, 6, 40)
    return {
      name: v.name,
      via: v.viaNodes.map((n) => n.name),
      distance_km: distance,
      eta_min: Math.round((distance / speed) * 60),
      congestion_pct: congestion,
      level: levelFor(congestion),
      recommended: false,
    }
  })
  const best = routes.reduce((a, b) => (b.eta_min < a.eta_min ? b : a), routes[0])
  best.recommended = true
  return { from_area: from.name, to_area: to.name, routes }
}

export function demoWhatIf(snapshot: TrafficPayload, rainMm: number, event: TrafficEvent, rushMultiplier: number): WhatIfResult {
  const scaled = snapshot.intersections.map((i) => ({
    ...i,
    congestion_pct: round1(clamp(i.congestion_pct * rushMultiplier + Math.min(22, rainMm * 1.1) + EVENT_ADD[event], 5, 98)),
  }))
  const avgCong = round1(scaled.reduce((a, i) => a + i.congestion_pct, 0) / scaled.length)
  const worst = [...scaled]
    .sort((a, b) => b.congestion_pct - a.congestion_pct)
    .slice(0, 5)
    .map((i) => ({ id: i.id, name: i.name, congestion_pct: i.congestion_pct }))
  const verdict =
    avgCong >= 80 ? 'Gridlock risk across Dhaka' : avgCong >= 65 ? 'Severe congestion city-wide' : avgCong >= 50 ? 'Heavy but moving' : avgCong >= 35 ? 'Moderate traffic' : 'Roads mostly free'
  const recommendation =
    avgCong >= 65
      ? `Avoid ${worst[0].name} and ${worst[1]?.name ?? 'central corridors'}; delay non-essential trips, prefer metro / alternate corridors, and extend signal cycles on arterial roads.`
      : avgCong >= 50
        ? 'Allow 20–30 extra minutes; route around the worst junctions listed and stagger departures where possible.'
        : 'Normal travel is fine; keep monitoring rain and incident updates.'
  return {
    avg_congestion_pct: avgCong,
    avg_speed_kmh: round1(clamp(42 - avgCong * 0.38, 4, 45)),
    worst,
    verdict,
    recommendation,
  }
}

export function demoCarbon(snapshot: TrafficPayload): CarbonResult {
  const queue = snapshot.intersections.reduce((a, i) => a + i.queue_vehicles, 0)
  const idling = Math.round(queue * 0.62)
  const co2 = round1(idling * 0.85)
  return {
    idling_vehicles: idling,
    co2_kg_per_hour: co2,
    trees_equivalent_per_day: Math.round((co2 * 24) / 21),
    savings_if_optimized_pct: round1(clamp(10 + snapshot.summary.avg_congestion_pct * 0.18, 10, 28)),
    note: 'Estimate from queued/idling vehicles at signalised junctions across 32 Dhaka areas. Signal optimisation and smoother flow cut idling emissions.',
  }
}

const BANGLISH = ['kothay', 'obostha', 'ekhon', 'jam', 'bristi', 'rasta', 'kivabe', 'kotokhon', 'beshi', 'kom', 'jabo', 'ache', 'ki ', 'er ', 'ta ', 'hobe', 'kemon']

export function demoCopilot(snapshot: TrafficPayload, message: string): CopilotResult {
  const text = message.toLowerCase()
  const banglish = BANGLISH.some((w) => text.includes(w))
  const sorted = [...snapshot.intersections].sort((a, b) => b.congestion_pct - a.congestion_pct)
  const worst = sorted[0]
  const freest = sorted[sorted.length - 1]
  const suggestions = ['Ekhon kothay jam beshi?', 'Shahbagh er obostha ki?', 'Which route is fastest?', 'Bristi hole ki hobe?']

  const matched = snapshot.intersections.find((i) => {
    const name = i.name.toLowerCase()
    return text.includes(name) || text.includes(name.replace(/[-/]/g, ' ')) || text.includes(i.id.replace(/-/g, ' '))
  })

  if (matched && !text.includes('route') && !text.includes('rasta') && !text.includes('jabo')) {
    return {
      reply: banglish
        ? `${matched.name} (${matched.zone} Dhaka) ekhon ${matched.congestion_pct}% congested — level ${matched.level}, avg speed ${matched.avg_speed_kmh} km/h, queue te pray ${matched.queue_vehicles} gari.${matched.incident ? ` Incident ache: ${matched.incident.description}.` : ' Kono incident report nai.'}`
        : `${matched.name} (${matched.zone} Dhaka) is at ${matched.congestion_pct}% congestion (${matched.level}), averaging ${matched.avg_speed_kmh} km/h with about ${matched.queue_vehicles} vehicles queued.${matched.incident ? ` Active incident: ${matched.incident.description}.` : ' No active incident reported.'}`,
      language: banglish ? 'banglish' : 'en',
      intent: 'area_status',
      suggestions,
    }
  }
  if (text.includes('route') || text.includes('fastest') || text.includes('rasta') || text.includes('jabo') || text.includes('kivabe')) {
    return {
      reply: banglish
        ? `Route planner e from/to area select korlei fastest route dekhabe. Ekhon sobcheye free area ${freest.name} (${freest.congestion_pct}%), ar ${worst.name} (${worst.congestion_pct}%) avoid kora valo.`
        : `Use the Route Planner below with your from/to areas for live ETAs. Right now ${freest.name} is freest (${freest.congestion_pct}%) and ${worst.name} (${worst.congestion_pct}%) is best avoided.`,
      language: banglish ? 'banglish' : 'en',
      intent: 'route',
      suggestions,
    }
  }
  if (text.includes('rain') || text.includes('bristi') || text.includes('hartal') || text.includes('what if') || text.includes('hobe')) {
    const w = demoWhatIf(snapshot, 15, text.includes('hartal') ? 'hartal' : 'none', 1.15)
    return {
      reply: banglish
        ? `Bristi/event hole avg congestion pray ${w.avg_congestion_pct}% hote pare, speed neme ${w.avg_speed_kmh} km/h. Verdict: ${w.verdict}. ${w.recommendation}`
        : `Under rain/event stress, average congestion could reach ${w.avg_congestion_pct}% with speeds near ${w.avg_speed_kmh} km/h. Verdict: ${w.verdict}. ${w.recommendation}`,
      language: banglish ? 'banglish' : 'en',
      intent: 'what_if',
      suggestions,
    }
  }
  if (text.includes('signal') || text.includes('green')) {
    const s = demoSignal(snapshot, worst.id)
    return {
      reply: banglish
        ? `${worst.name} e signal optimize korle cycle ${s.cycle_sec}s hobe, delay pray ${s.expected_delay_reduction_pct}% komte pare. Signal Optimizer panel theke jekono area select kore run korun.`
        : `Optimising signals at ${worst.name} gives a ${s.cycle_sec}s cycle and about ${s.expected_delay_reduction_pct}% less delay. Pick any area in the Signal Optimizer panel to run it.`,
      language: banglish ? 'banglish' : 'en',
      intent: 'signal',
      suggestions,
    }
  }
  if (text.includes('carbon') || text.includes('co2') || text.includes('pollution') || text.includes('idling')) {
    const c = demoCarbon(snapshot)
    return {
      reply: banglish
        ? `Ekhon pray ${c.idling_vehicles} gari idling, CO₂ pray ${c.co2_kg_per_hour} kg/hour. Signal optimize korle pray ${c.savings_if_optimized_pct}% save hote pare.`
        : `About ${c.idling_vehicles} vehicles are idling now, emitting roughly ${c.co2_kg_per_hour} kg CO₂/hour. Signal optimisation could save about ${c.savings_if_optimized_pct}%.`,
      language: banglish ? 'banglish' : 'en',
      intent: 'carbon',
      suggestions,
    }
  }
  // Default: worst-jam summary (also covers "kothay jam beshi?")
  return {
    reply: banglish
      ? `Ekhon sobcheye beshi jam ${worst.name} e (${worst.congestion_pct}%, ${worst.level}), tarpor ${sorted[1].name} (${sorted[1].congestion_pct}%) ar ${sorted[2].name} (${sorted[2].congestion_pct}%). Full Dhaka avg congestion ${snapshot.summary.avg_congestion_pct}%, avg speed ${snapshot.summary.avg_speed_kmh} km/h, ${snapshot.summary.active_incidents} ta incident active.`
      : `Worst congestion right now is ${worst.name} (${worst.congestion_pct}%, ${worst.level}), then ${sorted[1].name} (${sorted[1].congestion_pct}%) and ${sorted[2].name} (${sorted[2].congestion_pct}%). Dhaka-wide average is ${snapshot.summary.avg_congestion_pct}% at ${snapshot.summary.avg_speed_kmh} km/h with ${snapshot.summary.active_incidents} active incidents.`,
    language: banglish ? 'banglish' : 'en',
    intent: 'worst_congestion',
    suggestions,
  }
}
