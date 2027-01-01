import type { Intersection } from './types'

/**
 * Google Maps integration.
 *
 * Default mode needs NO API key and no billing account: it uses the public
 * Google Maps embed (output=embed) for directions and the traffic layer.
 *
 * Optional upgrade: set VITE_GOOGLE_MAPS_API_KEY at build time to switch the
 * embeds to the official Maps Embed API (directions / view modes). The rest
 * of the UI does not change.
 */
export const GOOGLE_MAPS_API_KEY: string =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? ''

export const GOOGLE_MAPS_MODE: 'embed-api' | 'embed' = GOOGLE_MAPS_API_KEY ? 'embed-api' : 'embed'

/** "lat,lng" — precise pin for an area (coordinates are approximate). */
export function coordLabel(node: Pick<Intersection, 'lat' | 'lng'>): string {
  return `${node.lat},${node.lng}`
}

/** Human place query, e.g. "Shahbagh, Dhaka, Bangladesh". */
export function placeLabel(name: string): string {
  return `${name}, Dhaka, Bangladesh`
}

function placeQuery(node: Intersection): string {
  // Coordinates pin the exact junction; the name alone can geocode loosely.
  return coordLabel(node)
}

/**
 * Embedded driving-directions map from origin to destination, optionally via
 * waypoint areas (the recommended route's via points).
 */
export function directionsEmbedUrl(
  origin: Intersection,
  destination: Intersection,
  waypoints: Intersection[] = [],
): string {
  const via = waypoints.slice(0, 5)
  if (GOOGLE_MAPS_API_KEY) {
    const params = new URLSearchParams({
      key: GOOGLE_MAPS_API_KEY,
      origin: placeQuery(origin),
      destination: placeQuery(destination),
      mode: 'driving',
      zoom: '12',
    })
    if (via.length > 0) params.set('waypoints', via.map(placeQuery).join('|'))
    return `https://www.google.com/maps/embed/v1/directions?${params.toString()}`
  }
  // Keyless embed: saddr -> daddr, intermediate stops chained with "+to:".
  const stops = [...via.map(placeQuery), placeQuery(destination)]
    .map((stop) => encodeURIComponent(stop))
    .join('+to:')
  return (
    `https://maps.google.com/maps?saddr=${encodeURIComponent(placeQuery(origin))}` +
    `&daddr=${stops}&dirflg=d&output=embed`
  )
}

/** Link that opens the same directions in the full Google Maps app/site. */
export function directionsLinkUrl(
  origin: Intersection,
  destination: Intersection,
  waypoints: Intersection[] = [],
): string {
  const params = new URLSearchParams({
    api: '1',
    origin: placeQuery(origin),
    destination: placeQuery(destination),
    travelmode: 'driving',
  })
  const via = waypoints.slice(0, 5)
  if (via.length > 0) params.set('waypoints', via.map(placeQuery).join('|'))
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

/**
 * Embedded Google Map centred on Dhaka with the live traffic layer
 * (layer=t in the keyless embed; the Embed API view mode has no traffic
 * layer, so the keyless form is kept for this view either way).
 */
export function dhakaTrafficEmbedUrl(): string {
  const params = new URLSearchParams({
    q: 'Dhaka, Bangladesh',
    ll: '23.7806,90.4074',
    z: '11',
    layer: 't', // traffic
    output: 'embed',
  })
  return `https://maps.google.com/maps?${params.toString()}`
}

/** Link that opens Google Maps traffic view for Dhaka. */
export function dhakaTrafficLinkUrl(): string {
  return 'https://www.google.com/maps/@23.7806,90.4074,11z/data=!5m1!1e1'
}
