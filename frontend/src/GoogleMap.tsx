import { useEffect, useState } from 'react'
import { ExternalLink, MapPin } from 'lucide-react'
import {
  GOOGLE_MAPS_MODE,
  dhakaTrafficEmbedUrl,
  dhakaTrafficLinkUrl,
  directionsEmbedUrl,
  directionsLinkUrl,
} from './googleMaps'
import type { Intersection } from './types'

interface EmbedFrameProps {
  src: string
  title: string
  className?: string
}

/** Lazy-loaded Google Maps iframe with a loading overlay. */
function EmbedFrame({ src, title, className }: EmbedFrameProps) {
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    setLoaded(false)
  }, [src])

  return (
    <div className={`gmap-wrap ${className ?? ''}`}>
      {!loaded && (
        <div className="gmap-loading" role="status">
          <MapPin size={18} />
          <span>Loading Google Map…</span>
        </div>
      )}
      <iframe
        key={src}
        className="gmap-frame"
        src={src}
        title={title}
        loading="lazy"
        referrerPolicy="no-referrer-when-downgrade"
        allowFullScreen
        onLoad={() => setLoaded(true)}
      />
    </div>
  )
}

interface DirectionsMapProps {
  origin: Intersection
  destination: Intersection
  waypoints?: Intersection[]
}

/**
 * Google Maps driving directions for the Route Planner selection.
 * Updates automatically when the origin/destination (or recommended
 * route waypoints) change.
 */
export function GoogleDirectionsMap({ origin, destination, waypoints = [] }: DirectionsMapProps) {
  const src = directionsEmbedUrl(origin, destination, waypoints)
  const link = directionsLinkUrl(origin, destination, waypoints)
  return (
    <div className="gmap-block">
      <EmbedFrame
        src={src}
        title={`Google Maps driving directions from ${origin.name} to ${destination.name}, Dhaka`}
        className="gmap-directions"
      />
      <div className="gmap-actions">
        <span className="note">
          {origin.name} → {destination.name}
          {waypoints.length > 0 && <> via {waypoints.map((w) => w.name).join(' → ')}</>} · Google
          Maps directions ({GOOGLE_MAPS_MODE === 'embed-api' ? 'Maps Embed API' : 'keyless embed, no API key needed'})
        </span>
        <a className="btn btn-ghost" href={link} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={14} /> Open in Google Maps
        </a>
      </div>
    </div>
  )
}

/** Google Map of Dhaka with the live traffic layer. */
export function GoogleTrafficMap() {
  return (
    <div className="gmap-block">
      <EmbedFrame
        src={dhakaTrafficEmbedUrl()}
        title="Google Maps live traffic layer for Dhaka, Bangladesh"
        className="gmap-traffic"
      />
      <div className="gmap-actions">
        <span className="note">
          Real Google Map of Dhaka with traffic layer requested (keyless embed). The schematic Live Map keeps
          the simulated 32-area congestion view.
        </span>
        <a
          className="btn btn-ghost"
          href={dhakaTrafficLinkUrl()}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={14} /> Open in Google Maps
        </a>
      </div>
    </div>
  )
}
