import type { City } from '../../../shared/types.ts';

/** City-centre coordinates, used when a user has not shared a location. */
export const CITY_CENTRES: Record<City, { lat: number; lng: number; area: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, area: 'City Centre, Bengaluru' }, Mumbai: { lat: 19.076, lng: 72.8777, area: 'City Centre, Mumbai' },
  Delhi: { lat: 28.6139, lng: 77.209, area: 'City Centre, Delhi' }, Hyderabad: { lat: 17.385, lng: 78.4867, area: 'City Centre, Hyderabad' },
  Chennai: { lat: 13.0827, lng: 80.2707, area: 'City Centre, Chennai' }, Pune: { lat: 18.5204, lng: 73.8567, area: 'City Centre, Pune' },
};

const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const RIDER_KMPH = 25; // average two-wheeler speed in city traffic
export const MAX_DELIVERY_KM = 30;

interface Point { lat: number; lng: number }

export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
/** Travel minutes = straight-line km × road factor ÷ rider speed, rounded up. ETA adds the dish's prep time. */
export const travelMinutes = (a: Point, b: Point): number => Math.ceil((distanceKm(a, b) * ROAD_FACTOR * 60) / RIDER_KMPH);
