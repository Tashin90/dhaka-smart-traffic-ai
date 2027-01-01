import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Bot,
  Car,
  CloudRain,
  Gauge,
  Leaf,
  MapPin,
  Route as RouteIcon,
  Search,
  Send,
  Signal,
  SlidersHorizontal,
  Timer,
  TrafficCone,
  TrendingUp,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { copilot, fetchCarbon, fetchIncidents, fetchIntersections, optimizeSignal, planRoute, predict, whatIf, wsUrl } from './api'
import { demoSnapshot } from './demo'
import { GoogleDirectionsMap, GoogleTrafficMap } from './GoogleMap'
import {
  LEVEL_COLORS,
  ZONES,
  type CarbonResult,
  type Incident,
  type Intersection,
  type Level,
  type PredictResult,
  type RouteResult,
  type SignalResult,
  type TrafficEvent,
  type TrafficPayload,
  type WhatIfResult,
  type Zone,
} from './types'

type Mode = 'connecting' | 'live' | 'demo'
type ZoneFilter = 'All' | Zone
type SortKey = 'name' | 'zone' | 'congestion_pct' | 'avg_speed_kmh' | 'vehicle_count' | 'level'

const LEVEL_ORDER: Record<Level, number> = { free: 0, moderate: 1, heavy: 2, severe: 3 }
const CHIPS = ['Ekhon kothay jam beshi?', 'Shahbagh er obostha ki?', 'Which route is fastest?', 'Bristi hole ki hobe?']

interface ChatMsg {
  role: 'user' | 'bot'
  text: string
}

function pct(v: number) {
  return `${Math.round(v)}%`
}

export default function App() {
  const [snapshot, setSnapshot] = useState<TrafficPayload>(() => demoSnapshot())
  const [mode, setMode] = useState<Mode>('connecting')
  const [updatedAt, setUpdatedAt] = useState<Date>(new Date())
  const [history, setHistory] = useState<Array<{ time: string; congestion: number; speed: number }>>([])
  const [selectedId, setSelectedId] = useState('shahbagh')
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [zoneFilter, setZoneFilter] = useState<ZoneFilter>('All')
  const [mapView, setMapView] = useState<'live' | 'google'>('live')
  const [search, setSearch] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('congestion_pct')
  const [sortDir, setSortDir] = useState<1 | -1>(-1)
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [carbon, setCarbon] = useState<CarbonResult | null>(null)

  // Signal optimizer (lifted so the map detail card can trigger it)
  const [signalId, setSignalId] = useState('shahbagh')
  const [signalResult, setSignalResult] = useState<SignalResult | null>(null)
  const [signalBusy, setSignalBusy] = useState(false)

  // Predictor
  const [predId, setPredId] = useState('farmgate')
  const [predHour, setPredHour] = useState(18)
  const [predRain, setPredRain] = useState(0)
  const [predEvent, setPredEvent] = useState<TrafficEvent>('none')
  const [predResult, setPredResult] = useState<PredictResult | null>(null)

  // Route planner
  const [fromArea, setFromArea] = useState('Mirpur-10')
  const [toArea, setToArea] = useState('Motijheel')
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null)
  const [routeBusy, setRouteBusy] = useState(false)

  // What-if
  const [wiRain, setWiRain] = useState(10)
  const [wiEvent, setWiEvent] = useState<TrafficEvent>('none')
  const [wiRush, setWiRush] = useState(1.15)
  const [wiResult, setWiResult] = useState<WhatIfResult | null>(null)

  // Copilot
  const [chat, setChat] = useState<ChatMsg[]>([
    { role: 'bot', text: 'Assalamu alaikum! Ami Dhaka Traffic Copilot. Jam, route, signal ba bristi niye jekono proshno korun — Banglish ba English e.' },
  ])
  const [chatInput, setChatInput] = useState('')
  const [chatBusy, setChatBusy] = useState(false)
  const [chips, setChips] = useState<string[]>(CHIPS)
  const chatEndRef = useRef<HTMLDivElement>(null)

  const snapshotRef = useRef(snapshot)
  snapshotRef.current = snapshot

  const applySnapshot = useCallback((payload: TrafficPayload) => {
    setSnapshot(payload)
    setUpdatedAt(new Date())
    setHistory((h) => {
      const point = {
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        congestion: payload.summary.avg_congestion_pct,
        speed: payload.summary.avg_speed_kmh,
      }
      return [...h.slice(-29), point]
    })
  }, [])

  // Live feed: REST probe -> WebSocket; any failure -> local DEMO simulation,
  // with periodic retries so it upgrades to LIVE when the backend appears.
  useEffect(() => {
    let cancelled = false
    let ws: WebSocket | null = null
    let demoTimer: ReturnType<typeof setInterval> | undefined
    let retryTimer: ReturnType<typeof setInterval> | undefined
    let pollTimer: ReturnType<typeof setInterval> | undefined

    const startDemo = () => {
      if (cancelled || demoTimer) return
      setMode('demo')
      applySnapshot(demoSnapshot())
      demoTimer = setInterval(() => applySnapshot(demoSnapshot()), 2000)
      retryTimer = setInterval(async () => {
        try {
          const payload = await fetchIntersections()
          if (cancelled) return
          clearInterval(demoTimer)
          clearInterval(retryTimer)
          demoTimer = undefined
          retryTimer = undefined
          goLive(payload)
        } catch {
          /* stay in demo */
        }
      }, 20000)
    }

    const startPolling = () => {
      if (pollTimer) return
      pollTimer = setInterval(async () => {
        try {
          applySnapshot(await fetchIntersections())
        } catch {
          clearInterval(pollTimer)
          pollTimer = undefined
          startDemo()
        }
      }, 5000)
    }

    const goLive = (payload: TrafficPayload) => {
      if (cancelled) return
      setMode('live')
      applySnapshot(payload)
      try {
        ws = new WebSocket(wsUrl())
        ws.onmessage = (ev) => {
          try {
            applySnapshot(JSON.parse(ev.data as string) as TrafficPayload)
          } catch {
            /* ignore malformed frame */
          }
        }
        ws.onerror = () => ws?.close()
        ws.onclose = () => {
          if (!cancelled) startPolling()
        }
      } catch {
        startPolling()
      }
    }

    fetchIntersections()
      .then(goLive)
      .catch(() => startDemo())

    return () => {
      cancelled = true
      ws?.close()
      clearInterval(demoTimer)
      clearInterval(retryTimer)
      clearInterval(pollTimer)
    }
  }, [applySnapshot])

  // Incidents + carbon refresh (API with demo fallback inside api.ts)
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      const [inc, carb] = await Promise.all([fetchIncidents(), fetchCarbon(snapshotRef.current)])
      if (!cancelled) {
        setIncidents(inc)
        setCarbon(carb)
      }
    }
    load()
    const t = setInterval(load, 15000)
    return () => {
      cancelled = true
      clearInterval(t)
    }
  }, [mode])

  const runSignal = useCallback(async (id: string) => {
    setSignalBusy(true)
    try {
      setSignalResult(await optimizeSignal(snapshotRef.current, id))
    } finally {
      setSignalBusy(false)
    }
  }, [])

  useEffect(() => {
    runSignal('shahbagh')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Predictor + what-if: debounced auto-run
  useEffect(() => {
    const t = setTimeout(async () => {
      setPredResult(await predict(snapshotRef.current, predId, predHour, predRain, predEvent))
    }, 350)
    return () => clearTimeout(t)
  }, [predId, predHour, predRain, predEvent])

  useEffect(() => {
    const t = setTimeout(async () => {
      setWiResult(await whatIf(snapshotRef.current, wiRain, wiEvent, wiRush))
    }, 350)
    return () => clearTimeout(t)
  }, [wiRain, wiEvent, wiRush])

  const runRoute = useCallback(async (from: string, to: string) => {
    setRouteBusy(true)
    try {
      setRouteResult(await planRoute(snapshotRef.current, from, to))
    } finally {
      setRouteBusy(false)
    }
  }, [])

  useEffect(() => {
    runRoute('Mirpur-10', 'Motijheel')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [chat])

  const sendChat = async (raw: string) => {
    const message = raw.trim()
    if (!message || chatBusy) return
    setChat((c) => [...c, { role: 'user', text: message }])
    setChatInput('')
    setChatBusy(true)
    try {
      const res = await copilot(snapshotRef.current, message)
      setChat((c) => [...c, { role: 'bot', text: res.reply }])
      if (res.suggestions?.length) setChips(res.suggestions.slice(0, 4))
    } catch {
      setChat((c) => [...c, { role: 'bot', text: 'Sorry, copilot ekhon unreachable. Ektu pore abar try korun.' }])
    } finally {
      setChatBusy(false)
    }
  }

  const { summary, intersections } = snapshot
  const selected = intersections.find((i) => i.id === selectedId) ?? intersections[0]

  const filtered = useMemo(
    () =>
      intersections.filter(
        (i) =>
          (zoneFilter === 'All' || i.zone === zoneFilter) &&
          (search.trim() === '' || i.name.toLowerCase().includes(search.trim().toLowerCase()) || i.area.toLowerCase().includes(search.trim().toLowerCase())),
      ),
    [intersections, zoneFilter, search],
  )

  const tableRows = useMemo(() => {
    const rows = [...filtered]
    rows.sort((a, b) => {
      let cmp = 0
      if (sortKey === 'name' || sortKey === 'zone') cmp = a[sortKey].localeCompare(b[sortKey])
      else if (sortKey === 'level') cmp = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]
      else cmp = a[sortKey] - b[sortKey]
      return cmp * sortDir
    })
    return rows
  }, [filtered, sortKey, sortDir])

  const chartData = useMemo(
    () =>
      [...filtered]
        .sort((a, b) => b.congestion_pct - a.congestion_pct)
        .map((i) => ({ name: i.name, congestion: i.congestion_pct, level: i.level })),
    [filtered],
  )

  const worstIds = useMemo(
    () => new Set([...filtered].sort((a, b) => b.congestion_pct - a.congestion_pct).slice(0, 3).map((i) => i.id)),
    [filtered],
  )

  const mapLinks = useMemo(() => {
    const seen = new Set<string>()
    const links: Array<[Intersection, Intersection]> = []
    for (const a of filtered) {
      const near = filtered
        .filter((b) => b.id !== a.id)
        .map((b) => ({ b, d: Math.hypot(a.x - b.x, a.y - b.y) }))
        .sort((p, q) => p.d - q.d)
        .slice(0, 2)
      for (const { b, d } of near) {
        if (d > 30) continue
        const key = [a.id, b.id].sort().join('|')
        if (!seen.has(key)) {
          seen.add(key)
          links.push([a, b])
        }
      }
    }
    return links
  }, [filtered])

  const areasByZone = useMemo(
    () => ZONES.map((zone) => ({ zone, areas: intersections.filter((i) => i.zone === zone) })).filter((g) => g.areas.length > 0),
    [intersections],
  )

  // Google Maps directions follow the Route Planner selection; when a fresh
  // route result matches the selection, its recommended via areas become
  // waypoints on the map.
  const routeOrigin = intersections.find((i) => i.name === fromArea || i.area === fromArea)
  const routeDestination = intersections.find((i) => i.name === toArea || i.area === toArea)
  const routeWaypoints = useMemo(() => {
    if (!routeResult || routeResult.from_area !== fromArea || routeResult.to_area !== toArea) return []
    const recommended = routeResult.routes.find((r) => r.recommended) ?? routeResult.routes[0]
    if (!recommended) return []
    return recommended.via
      .map((name) => intersections.find((i) => i.name === name || i.area === name))
      .filter((i): i is Intersection => i !== undefined && i.name !== fromArea && i.name !== toArea)
      .slice(0, 5)
  }, [routeResult, fromArea, toArea, intersections])

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setSortDir((d) => (d === 1 ? -1 : 1))
    else {
      setSortKey(key)
      setSortDir(key === 'name' || key === 'zone' ? 1 : -1)
    }
  }

  const selectNode = (node: Intersection) => {
    setSelectedId(node.id)
    setSignalId(node.id)
    setPredId(node.id)
  }

  const kpis = [
    { icon: Activity, label: 'Avg congestion', value: pct(summary.avg_congestion_pct), sub: `${intersections.length} areas · 5 zones`, color: LEVEL_COLORS[summary.avg_congestion_pct >= 75 ? 'severe' : summary.avg_congestion_pct >= 55 ? 'heavy' : summary.avg_congestion_pct >= 35 ? 'moderate' : 'free'] },
    { icon: Gauge, label: 'Avg speed', value: `${summary.avg_speed_kmh} km/h`, sub: 'city-wide mean', color: '#38bdf8' },
    { icon: Car, label: 'Total vehicles', value: summary.total_vehicles.toLocaleString(), sub: 'tracked at junctions', color: '#a78bfa' },
    { icon: TrafficCone, label: 'Roads congested', value: pct(summary.pct_roads_congested ?? 0), sub: 'heavy + severe areas', color: '#f97316' },
    { icon: AlertTriangle, label: 'Active incidents', value: String(summary.active_incidents), sub: 'accidents / breakdowns', color: '#ef4444' },
    { icon: MapPin, label: 'Worst intersection', value: summary.worst.name, sub: `${pct(summary.worst.congestion_pct)} congested`, color: '#ef4444' },
  ]

  return (
    <div className="app">
      <header className="header">
        <div className="header-title">
          <div className="logo"><TrafficCone size={22} /></div>
          <div>
            <h1>Dhaka Smart Traffic AI</h1>
            <p>Full-Dhaka congestion intelligence · 32 areas · 5 zones</p>
          </div>
        </div>
        <div className="header-meta">
          <span className={`badge ${mode}`}>{mode === 'live' ? '● LIVE' : mode === 'demo' ? '● DEMO' : '● CONNECTING'}</span>
          <span className="updated">Updated {updatedAt.toLocaleTimeString()}</span>
        </div>
      </header>

      <section className="kpis">
        {kpis.map((k) => (
          <div className="kpi" key={k.label}>
            <div className="kpi-icon" style={{ color: k.color }}><k.icon size={18} /></div>
            <div>
              <div className="kpi-value">{k.value}</div>
              <div className="kpi-label">{k.label}</div>
              <div className="kpi-sub">{k.sub}</div>
            </div>
          </div>
        ))}
      </section>

      <section className="zone-cards">
        {(summary.zones ?? []).map((z) => (
          <button
            key={z.zone}
            className={`zone-card ${zoneFilter === z.zone ? 'active' : ''}`}
            onClick={() => setZoneFilter(zoneFilter === z.zone ? 'All' : z.zone)}
          >
            <div className="zone-head"><span>{z.zone} Dhaka</span><span className="zone-count">{z.intersections} areas</span></div>
            <div className="zone-cong" style={{ color: LEVEL_COLORS[z.avg_congestion_pct >= 75 ? 'severe' : z.avg_congestion_pct >= 55 ? 'heavy' : z.avg_congestion_pct >= 35 ? 'moderate' : 'free'] }}>
              {pct(z.avg_congestion_pct)}
            </div>
            <div className="zone-sub">{z.avg_speed_kmh} km/h · worst {z.worst.name} ({pct(z.worst.congestion_pct)})</div>
            <div className="bar-track"><div className="bar-fill" style={{ width: `${z.avg_congestion_pct}%`, background: LEVEL_COLORS[z.avg_congestion_pct >= 75 ? 'severe' : z.avg_congestion_pct >= 55 ? 'heavy' : z.avg_congestion_pct >= 35 ? 'moderate' : 'free'] }} /></div>
          </button>
        ))}
      </section>

      <div className="toolbar">
        <div className="tabs">
          {(['All', ...ZONES] as ZoneFilter[]).map((z) => (
            <button key={z} className={zoneFilter === z ? 'tab active' : 'tab'} onClick={() => setZoneFilter(z)}>{z}</button>
          ))}
        </div>
        <label className="search">
          <Search size={15} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search area… e.g. Mirpur" />
        </label>
        <span className="toolbar-count">{filtered.length} / {intersections.length} areas</span>
      </div>

      <main className="grid">
        <section className="panel map-panel">
          <div className="panel-head">
            <h2><MapPin size={16} /> Dhaka Traffic Map</h2>
            <div className="tabs map-tabs" role="tablist" aria-label="Map view">
              <button
                className={mapView === 'live' ? 'tab active' : 'tab'}
                onClick={() => setMapView('live')}
                role="tab"
                aria-selected={mapView === 'live'}
              >
                Live Map
              </button>
              <button
                className={mapView === 'google' ? 'tab active' : 'tab'}
                onClick={() => setMapView('google')}
                role="tab"
                aria-selected={mapView === 'google'}
              >
                Traffic Map (Google)
              </button>
            </div>
          </div>
          {mapView === 'google' ? (
            <GoogleTrafficMap />
          ) : (
            <>
              <div className="legend">
                {(Object.keys(LEVEL_COLORS) as Level[]).map((l) => (
                  <span key={l}><i style={{ background: LEVEL_COLORS[l] }} />{l}</span>
                ))}
              </div>
              <svg className="map" viewBox="0 0 100 100" role="img" aria-label="Schematic map of Dhaka traffic">
            <path d="M0,88 C18,84 30,92 46,90 C62,88 74,96 100,92 L100,100 L0,100 Z" className="river" />
            <path d="M88,0 C92,22 86,40 92,58 C96,70 94,84 100,92 L100,0 Z" className="river" />
            <text x="30" y="97" className="river-label">Buriganga River</text>
            {mapLinks.map(([a, b]) => (
              <line key={`${a.id}-${b.id}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="map-link" />
            ))}
            {filtered.map((node) => {
              const showLabel = node.id === selectedId || node.id === hoveredId || worstIds.has(node.id)
              const r = 1.15 + Math.min(1.5, node.vehicle_count / 900)
              return (
                <g
                  key={node.id}
                  className="map-node"
                  onClick={() => selectNode(node)}
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId(null)}
                >
                  <title>{`${node.name} — ${pct(node.congestion_pct)} (${node.level}), ${node.avg_speed_kmh} km/h`}</title>
                  {node.level === 'severe' && <circle cx={node.x} cy={node.y} r={r + 1.6} className="pulse" style={{ fill: LEVEL_COLORS.severe }} />}
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={r}
                    style={{ fill: LEVEL_COLORS[node.level] }}
                    className={node.id === selectedId ? 'node selected' : 'node'}
                  />
                  {showLabel && (
                    <text x={node.x} y={node.y - r - 1.2} textAnchor="middle" className="node-label">
                      {node.name} {pct(node.congestion_pct)}
                    </text>
                  )}
                </g>
              )
            })}
              </svg>
            </>
          )}

          {selected && (
            <div className="detail">
              <div className="detail-head">
                <div>
                  <strong>{selected.name}</strong>
                  <span className="detail-zone">{selected.zone} Dhaka</span>
                </div>
                <span className="level-pill" style={{ background: LEVEL_COLORS[selected.level] }}>{selected.level} · {pct(selected.congestion_pct)}</span>
              </div>
              <div className="detail-grid">
                <div><span>Vehicles</span><strong>{selected.vehicle_count.toLocaleString()}</strong></div>
                <div><span>Avg speed</span><strong>{selected.avg_speed_kmh} km/h</strong></div>
                <div><span>Queue</span><strong>{selected.queue_vehicles} veh</strong></div>
                <div><span>Signal cycle</span><strong>{selected.signal_cycle_sec}s</strong></div>
              </div>
              {selected.incident && (
                <p className="incident-note"><AlertTriangle size={14} /> {selected.incident.type} ({selected.incident.severity}): {selected.incident.description}</p>
              )}
              <button className="btn" onClick={() => { setSignalId(selected.id); runSignal(selected.id) }} disabled={signalBusy}>
                <Signal size={15} /> Optimize signals for {selected.name}
              </button>
            </div>
          )}
        </section>

        <section className="panel">
          <h2><Activity size={16} /> Congestion by Area</h2>
          <div className="chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 42 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 9 }} interval={0} angle={-38} textAnchor="end" />
                <YAxis domain={[0, 100]} tick={{ fill: '#94a3b8', fontSize: 11 }} unit="%" />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', color: '#e2e8f0' }} formatter={(v: number) => [`${v}%`, 'Congestion']} />
                <Bar dataKey="congestion" radius={[3, 3, 0, 0]}>
                  {chartData.map((d) => (
                    <Cell key={d.name} fill={LEVEL_COLORS[d.level]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <h3 className="subhead"><TrendingUp size={14} /> Avg congestion & speed (live history)</h3>
          <div className="chart small">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="time" tick={{ fill: '#64748b', fontSize: 9 }} interval="preserveStartEnd" />
                <YAxis domain={[0, 100]} tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', color: '#e2e8f0' }} />
                <Line type="monotone" dataKey="congestion" name="Congestion %" stroke="#f97316" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="speed" name="Speed km/h" stroke="#38bdf8" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="panel table-panel">
          <h2><ArrowUpDown size={16} /> All Areas {zoneFilter !== 'All' && `— ${zoneFilter} Dhaka`}</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {([
                    ['name', 'Area'],
                    ['zone', 'Zone'],
                    ['congestion_pct', 'Congestion'],
                    ['avg_speed_kmh', 'Speed'],
                    ['vehicle_count', 'Vehicles'],
                    ['level', 'Level'],
                  ] as Array<[SortKey, string]>).map(([key, label]) => (
                    <th key={key} onClick={() => toggleSort(key)} className="sortable">
                      {label}{sortKey === key ? (sortDir === 1 ? ' ↑' : ' ↓') : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tableRows.map((row) => (
                  <tr key={row.id} className={row.id === selectedId ? 'selected-row' : ''} onClick={() => selectNode(row)}>
                    <td>{row.name}{row.incident && <AlertTriangle size={12} className="row-incident" />}</td>
                    <td className="muted">{row.zone}</td>
                    <td>
                      <span className="cong-cell">
                        <span className="bar-track mini"><span className="bar-fill" style={{ width: `${row.congestion_pct}%`, background: LEVEL_COLORS[row.level] }} /></span>
                        {pct(row.congestion_pct)}
                      </span>
                    </td>
                    <td>{row.avg_speed_kmh} km/h</td>
                    <td>{row.vehicle_count.toLocaleString()}</td>
                    <td><span className="level-pill small" style={{ background: LEVEL_COLORS[row.level] }}>{row.level}</span></td>
                  </tr>
                ))}
                {tableRows.length === 0 && (
                  <tr><td colSpan={6} className="muted">No areas match “{search}”.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <h2><Signal size={16} /> Signal Optimizer</h2>
          <div className="controls">
            <select value={signalId} onChange={(e) => setSignalId(e.target.value)} aria-label="Signal intersection">
              {areasByZone.map((g) => (
                <optgroup key={g.zone} label={`${g.zone} Dhaka`}>
                  {g.areas.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </optgroup>
              ))}
            </select>
            <button className="btn" onClick={() => runSignal(signalId)} disabled={signalBusy}>{signalBusy ? 'Optimizing…' : 'Optimize'}</button>
          </div>
          {signalResult && (
            <>
              <p className="result-line">
                <strong>{signalResult.intersection_name}</strong> · cycle <strong>{signalResult.cycle_sec}s</strong> · expected delay
                reduction <strong className="good">−{signalResult.expected_delay_reduction_pct}%</strong>
              </p>
              {signalResult.approaches.map((a) => (
                <div className="approach" key={a.name}>
                  <span className="approach-name">{a.name}</span>
                  <span className="bar-track grow"><span className="bar-fill green" style={{ width: `${a.share_pct}%` }} /></span>
                  <span className="approach-val">{a.green_sec}s green · queue {a.queue_vehicles}</span>
                </div>
              ))}
              <p className="note">{signalResult.note}</p>
            </>
          )}

          <h3 className="subhead"><TrendingUp size={14} /> Congestion Predictor</h3>
          <div className="controls">
            <select value={predId} onChange={(e) => setPredId(e.target.value)} aria-label="Predict intersection">
              {areasByZone.map((g) => (
                <optgroup key={g.zone} label={`${g.zone} Dhaka`}>
                  {g.areas.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </optgroup>
              ))}
            </select>
            <select value={predEvent} onChange={(e) => setPredEvent(e.target.value as TrafficEvent)} aria-label="Predict event">
              <option value="none">No event</option>
              <option value="hartal">Hartal</option>
              <option value="match">Match day</option>
              <option value="closure">Road closure</option>
            </select>
          </div>
          <label className="slider">Hour: <strong>{predHour}:00</strong>
            <input type="range" min={0} max={23} value={predHour} onChange={(e) => setPredHour(Number(e.target.value))} />
          </label>
          <label className="slider"><CloudRain size={14} /> Rain: <strong>{predRain} mm</strong>
            <input type="range" min={0} max={40} value={predRain} onChange={(e) => setPredRain(Number(e.target.value))} />
          </label>
          {predResult && (
            <div className="predict-result">
              <span className="level-pill" style={{ background: LEVEL_COLORS[predResult.level] }}>
                {predResult.intersection_name}: {pct(predResult.predicted_congestion_pct)} · {predResult.level}
              </span>
              <span className="muted">
                confidence {pct(predResult.confidence <= 1 ? predResult.confidence * 100 : predResult.confidence)} · ETA delay +{predResult.eta_delay_min} min
              </span>
              <ul className="factors">{predResult.factors.map((f) => <li key={f}>{f}</li>)}</ul>
            </div>
          )}
        </section>

        <section className="panel">
          <h2><RouteIcon size={16} /> Route Planner</h2>
          <div className="controls">
            <select value={fromArea} onChange={(e) => setFromArea(e.target.value)} aria-label="From area">
              {areasByZone.map((g) => (
                <optgroup key={g.zone} label={`${g.zone} Dhaka`}>
                  {g.areas.map((i) => <option key={i.id} value={i.name}>{i.name}</option>)}
                </optgroup>
              ))}
            </select>
            <span className="arrow">→</span>
            <select value={toArea} onChange={(e) => setToArea(e.target.value)} aria-label="To area">
              {areasByZone.map((g) => (
                <optgroup key={g.zone} label={`${g.zone} Dhaka`}>
                  {g.areas.map((i) => <option key={i.id} value={i.name}>{i.name}</option>)}
                </optgroup>
              ))}
            </select>
            <button className="btn" onClick={() => runRoute(fromArea, toArea)} disabled={routeBusy || fromArea === toArea}>
              {routeBusy ? 'Planning…' : 'Find routes'}
            </button>
          </div>
          {fromArea === toArea && <p className="note">Pick two different areas.</p>}
          {routeOrigin && routeDestination && fromArea !== toArea && (
            <GoogleDirectionsMap
              origin={routeOrigin}
              destination={routeDestination}
              waypoints={routeWaypoints}
            />
          )}
          {routeResult?.routes.map((r) => (
            <div key={r.name} className={`route-card ${r.recommended ? 'recommended' : ''}`}>
              <div className="route-head">
                <strong>{r.name}</strong>
                {r.recommended && <span className="rec-badge">Recommended</span>}
                <span className="level-pill small" style={{ background: LEVEL_COLORS[r.level] }}>{r.level} · {pct(r.congestion_pct)}</span>
              </div>
              <div className="route-meta">
                <span><Timer size={13} /> {r.eta_min} min</span>
                <span>{r.distance_km} km</span>
                <span className="muted">via {r.via.join(' → ') || 'direct'}</span>
              </div>
            </div>
          ))}
        </section>

        <section className="panel">
          <h2><SlidersHorizontal size={16} /> What-If Simulator</h2>
          <label className="slider"><CloudRain size={14} /> Rain: <strong>{wiRain} mm</strong>
            <input type="range" min={0} max={50} value={wiRain} onChange={(e) => setWiRain(Number(e.target.value))} />
          </label>
          <label className="slider">Rush multiplier: <strong>{wiRush.toFixed(2)}×</strong>
            <input type="range" min={0.6} max={1.6} step={0.05} value={wiRush} onChange={(e) => setWiRush(Number(e.target.value))} />
          </label>
          <div className="controls">
            <select value={wiEvent} onChange={(e) => setWiEvent(e.target.value as TrafficEvent)} aria-label="What-if event">
              <option value="none">No event</option>
              <option value="hartal">Hartal</option>
              <option value="match">Match day</option>
              <option value="closure">Road closure</option>
            </select>
          </div>
          {wiResult && (
            <>
              <p className="result-line">
                Avg congestion <strong>{pct(wiResult.avg_congestion_pct)}</strong> · avg speed <strong>{wiResult.avg_speed_kmh} km/h</strong>
              </p>
              <p className="verdict">{wiResult.verdict}</p>
              <div className="worst-list">
                {wiResult.worst.map((w) => (
                  <button key={w.id} className="worst-chip" onClick={() => { setSelectedId(w.id); setSignalId(w.id) }}>
                    {w.name} · {pct(w.congestion_pct)}
                  </button>
                ))}
              </div>
              <p className="note">{wiResult.recommendation}</p>
            </>
          )}
        </section>

        <section className="panel chat-panel">
          <h2><Bot size={16} /> AI Traffic Copilot</h2>
          <div className="chat">
            {chat.map((m, i) => (
              <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
            ))}
            {chatBusy && <div className="bubble bot typing">Bhabchi…</div>}
            <div ref={chatEndRef} />
          </div>
          <div className="chips">
            {chips.map((c) => (
              <button key={c} className="chip" onClick={() => sendChat(c)} disabled={chatBusy}>{c}</button>
            ))}
          </div>
          <form
            className="chat-input"
            onSubmit={(e) => {
              e.preventDefault()
              sendChat(chatInput)
            }}
          >
            <input value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder="Ask in Banglish or English…" aria-label="Copilot message" />
            <button className="btn" type="submit" disabled={chatBusy || !chatInput.trim()}><Send size={15} /></button>
          </form>
        </section>

        <section className="panel">
          <h2><AlertTriangle size={16} /> Incident Feed</h2>
          {incidents.length === 0 && <p className="muted">No active incidents reported.</p>}
          {incidents.map((inc) => (
            <button key={inc.id} className="incident" onClick={() => { setSelectedId(inc.intersection_id); setSignalId(inc.intersection_id) }}>
              <span className={`severity ${inc.severity}`}>{inc.severity}</span>
              <span className="incident-body">
                <strong>{inc.intersection_name}</strong> — {inc.type}
                <small>{inc.description} · started {inc.started_min_ago} min ago · clears in ~{inc.eta_clear_min} min</small>
              </span>
            </button>
          ))}

          <h3 className="subhead"><Leaf size={14} /> Carbon & Idling</h3>
          {carbon ? (
            <>
              <div className="carbon-grid">
                <div><span>Idling vehicles</span><strong>{carbon.idling_vehicles.toLocaleString()}</strong></div>
                <div><span>CO₂ / hour</span><strong>{carbon.co2_kg_per_hour.toLocaleString()} kg</strong></div>
                <div><span>Tree-equivalent / day</span><strong>{carbon.trees_equivalent_per_day.toLocaleString()} 🌳</strong></div>
                <div><span>Savings if optimized</span><strong className="good">−{carbon.savings_if_optimized_pct}%</strong></div>
              </div>
              <p className="note">{carbon.note}</p>
            </>
          ) : (
            <p className="muted">Loading carbon estimate…</p>
          )}
        </section>
      </main>

      <footer className="footer">
        Synthetic data for decision-support demonstration only — not an official traffic source. Dhaka Smart Traffic AI · 32 areas across Central, North, West, East & South Dhaka.
      </footer>
    </div>
  )
}
